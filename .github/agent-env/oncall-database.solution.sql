-- A correct fix for each oncall-database incident, used by CI to prove the
-- checks pass when the work is done right.

-- app-login: the role expired and its connection limit was set to 0.
ALTER ROLE shop_app VALID UNTIL 'infinity' CONNECTION LIMIT -1;

-- event-inserts: the sequence is behind the bulk-loaded ids.
SELECT setval('ops.events_id_seq', (SELECT max(id) FROM ops.events));

-- slow-dashboard: an index for the dashboard's filter.
CREATE INDEX requests_service_at ON ops.requests (service, at);

-- audit-cleanup: drop what's older than the cut-off, keep the rest.
DELETE FROM ops.audit_log WHERE at < timestamp '2026-06-01';
