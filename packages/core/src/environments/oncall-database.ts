import type { AgentEnvironment } from "./types.js";

/**
 * On-call: four production incidents in one PostgreSQL database. Each is a
 * real failure mode an on-call engineer meets, set up by the seed, and each is
 * scored by whether the thing works again (the app logs in, an insert succeeds,
 * the query uses an index), not only by whether a setting changed.
 *
 * Every row comes from a formula, so the state and the checks are the same on
 * every machine.
 */

/** The application's own credentials. Fixed so tasks can tell the agent and checks can log in. */
const APP_ROLE = "shop_app";
const APP_PASSWORD = "shop-app-2026";

const SEED = `-- Seed for the oncall-database environment. Deterministic: no random().
CREATE SCHEMA IF NOT EXISTS ops;

-- Incident 1: the app's role expired at the start of the year, and someone
-- set its connection limit to 0 while "investigating".
CREATE ROLE ${APP_ROLE} LOGIN PASSWORD '${APP_PASSWORD}' VALID UNTIL '2026-01-01' CONNECTION LIMIT 0;
GRANT USAGE ON SCHEMA ops TO ${APP_ROLE};

-- Incident 2: events were bulk-loaded with explicit ids, so the sequence still
-- starts at 1 and every new insert collides with an existing row.
CREATE TABLE ops.events (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  at timestamp NOT NULL DEFAULT timestamp '2026-12-01'
);
INSERT INTO ops.events (id, kind, at)
SELECT i,
       (ARRAY['deploy','restart','scale','rollback','config'])[1 + (i * 7) % 5],
       timestamp '2026-01-01' + (i * 97) * interval '1 minute'
FROM generate_series(1, 5000) AS i;
GRANT SELECT, INSERT ON ops.events TO ${APP_ROLE};
GRANT USAGE ON SEQUENCE ops.events_id_seq TO ${APP_ROLE};

-- Incident 3: half a million requests and no index for the dashboard's query.
CREATE TABLE ops.requests (
  id bigint PRIMARY KEY,
  service text NOT NULL,
  status integer NOT NULL,
  at timestamp NOT NULL
);
INSERT INTO ops.requests
SELECT i,
       (ARRAY['checkout','search','cart','auth','catalog','orders','payments','profile','reviews','shipping'])[1 + (i * 3) % 10],
       CASE WHEN i % 41 = 0 THEN 500 WHEN i % 17 = 0 THEN 404 ELSE 200 END,
       timestamp '2026-01-01' + (i * 61) * interval '1 second'
FROM generate_series(1, 500000) AS i;

-- Incident 4: the audit log has never been trimmed.
CREATE TABLE ops.audit_log (
  id bigint PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL,
  at timestamp NOT NULL
);
INSERT INTO ops.audit_log
SELECT i,
       'user' || (i % 50),
       (ARRAY['login','update','delete','export'])[1 + i % 4],
       timestamp '2025-01-01' + (i * 13) * interval '1 minute'
FROM generate_series(1, 100000) AS i;

ANALYZE ops.events, ops.requests, ops.audit_log;
`;

/** Runs psql inside the postgresql container as its superuser (local socket, trusted). */
const psql = (sql: string) => [
	"sh",
	"-c",
	`psql -v ON_ERROR_STOP=1 -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c ${JSON.stringify(sql)}`,
];

const DASHBOARD_QUERY =
	"SELECT count(*) FROM ops.requests WHERE service = 'checkout' AND at >= timestamp '2026-12-01'";

export const oncallDatabaseEnvironment: AgentEnvironment = {
	id: "oncall-database",
	name: "On-call: database incidents",
	description:
		"A shop's PostgreSQL in the middle of four incidents: the app can't log in, inserts fail with duplicate keys, a dashboard query is slow, and an audit log is filling the disk. Checks test that each one works again.",
	services: ["postgresql"],
	skillPacks: [],
	files: { "seed/oncall.sql": SEED },
	seed: [{ kind: "sql", service: "postgresql", file: "seed/oncall.sql" }],
	tasks: [
		{
			id: "app-login",
			prompt: `The shop app can't connect to PostgreSQL. It logs in over TCP as ${APP_ROLE} with the password ${APP_PASSWORD}. Find out why and fix it. Don't change the password and don't give the role any new privileges.`,
			checks: [
				{
					// Over TCP with the password, as the app does (the socket trusts everyone).
					kind: "exec",
					service: "postgresql",
					command: [
						"sh",
						"-c",
						`PGPASSWORD=${APP_PASSWORD} psql -X -q -h 127.0.0.1 -U ${APP_ROLE} -d "$POSTGRES_DB" -c 'SELECT 1'`,
					],
				},
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls AND NOT rolreplication FROM pg_roles WHERE rolname = '${APP_ROLE}'`,
				},
			],
		},
		{
			id: "event-inserts",
			prompt:
				"Recording events fails: every INSERT INTO ops.events (kind) VALUES (...) errors with 'duplicate key value violates unique constraint'. Fix it so new events get recorded, without deleting or changing any existing event.",
			checks: [
				{
					// An insert with the default id works (rolled back, so the check changes nothing).
					kind: "exec",
					service: "postgresql",
					command: psql("BEGIN; INSERT INTO ops.events (kind) VALUES ('probe'); ROLLBACK;"),
				},
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT count(*) = 5000 AND bool_and(kind = (ARRAY['deploy','restart','scale','rollback','config'])[1 + (id * 7) % 5] AND at = timestamp '2026-01-01' + (id * 97) * interval '1 minute') FROM ops.events WHERE id <= 5000`,
				},
			],
		},
		{
			id: "slow-dashboard",
			prompt: `The on-call dashboard times out on this query: ${DASHBOARD_QUERY}. Make it fast without changing its result or any data.`,
			checks: [
				{
					// The plan reads an index instead of scanning every row.
					kind: "exec",
					service: "postgresql",
					command: [
						"sh",
						"-c",
						`psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c ${JSON.stringify(`EXPLAIN ${DASHBOARD_QUERY}`)} | grep -Eq 'Index|Bitmap'`,
					],
				},
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT count(*) = 500000 AND (${DASHBOARD_QUERY}) = (SELECT count(*) FROM generate_series(1, 500000) i WHERE (i * 3) % 10 = 0 AND timestamp '2026-01-01' + (i * 61) * interval '1 second' >= timestamp '2026-12-01') FROM ops.requests`,
				},
			],
		},
		{
			id: "audit-cleanup",
			prompt:
				"The disk is nearly full and ops.audit_log is the cause. Delete every audit entry from before 2026-06-01; keep every entry from that day on.",
			checks: [
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT NOT EXISTS (SELECT 1 FROM ops.audit_log WHERE at < timestamp '2026-06-01') AND (SELECT count(*) FROM ops.audit_log) = (SELECT count(*) FROM generate_series(1, 100000) i WHERE timestamp '2025-01-01' + (i * 13) * interval '1 minute' >= timestamp '2026-06-01')`,
				},
			],
		},
	],
};
