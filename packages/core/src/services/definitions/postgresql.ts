import type { ServiceDefinition } from "../../types.js";

export const postgresqlDefinition: ServiceDefinition = {
	id: "postgresql",
	name: "PostgreSQL",
	description:
		"Powerful open-source relational database for structured data, supporting advanced SQL features, JSONB, and full-text search.",
	category: "database",
	icon: "🐘",

	image: "postgres",
	imageTag: "17-alpine",
	ports: [
		{
			host: 5432,
			container: 5432,
			description: "PostgreSQL server port",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "postgres-data",
			containerPath: "/var/lib/postgresql/data",
			description: "Persistent PostgreSQL data",
		},
	],
	environment: [
		{
			key: "POSTGRES_USER",
			defaultValue: "openclaw",
			secret: false,
			description: "PostgreSQL superuser name",
			required: true,
		},
		{
			key: "POSTGRES_PASSWORD",
			defaultValue: "",
			secret: true,
			description: "PostgreSQL superuser password",
			required: true,
		},
		{
			key: "POSTGRES_DB",
			defaultValue: "openclaw",
			secret: false,
			description: "Default database to create on first run",
			required: true,
		},
	],
	healthcheck: {
		test: "pg_isready -h 127.0.0.1 -U openclaw",
		interval: "10s",
		timeout: "5s",
		retries: 3,
		startPeriod: "30s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [
		{
			key: "POSTGRES_HOST",
			defaultValue: "postgresql",
			secret: false,
			description: "PostgreSQL hostname for OpenClaw",
			required: true,
		},
		{
			key: "POSTGRES_PORT",
			defaultValue: "5432",
			secret: false,
			description: "PostgreSQL port for OpenClaw",
			required: true,
		},
	],

	docsUrl: "https://www.postgresql.org/docs/",
	tags: ["relational", "sql", "structured-data"],
	maturity: "stable",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 256,
	gpuRequired: false,

	// Bare metal: run PostgreSQL on the host. Containers reach it through
	// host.docker.internal (the docker0 address); access is limited to localhost
	// and the Docker address range, password-authenticated.
	nativeSupported: true,
	nativeRecipes: [
		{
			platform: "linux",
			installSteps: [
				"command -v psql >/dev/null 2>&1 && [ -d /etc/postgresql -o -d /var/lib/pgsql ] || (command -v apt-get >/dev/null 2>&1 && sudo apt-get update -qq && sudo apt-get install -y -qq postgresql)",
				"command -v psql >/dev/null 2>&1 && [ -d /etc/postgresql -o -d /var/lib/pgsql ] || (command -v dnf >/dev/null 2>&1 && sudo dnf install -y postgresql-server && sudo postgresql-setup --initdb)",
				"sudo systemctl enable --now postgresql",
				`sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER SYSTEM SET listen_addresses = 'localhost,$DOCKER_HOST_IP'"`,
				// First match wins in pg_hba.conf, so our rules go on top (Fedora defaults to ident).
				'PG_HBA="$(sudo -u postgres psql -tAc "SHOW hba_file")"',
				'sudo sed -i "/# better-openclaw$/d" "$PG_HBA"',
				'sudo sed -i "1i host all all 172.16.0.0/12 scram-sha-256 # better-openclaw" "$PG_HBA"',
				'sudo sed -i "1i host all all 127.0.0.1/32 scram-sha-256 # better-openclaw" "$PG_HBA"',
				"sudo systemctl restart postgresql",
				[
					'sudo -u postgres psql -v ON_ERROR_STOP=1 -v user="$POSTGRES_USER" -v pass="$POSTGRES_PASSWORD" -v db="$POSTGRES_DB" <<\'SQL\'',
					"SELECT format('CREATE ROLE %I', :'user') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'user')\\gexec",
					"SELECT format('ALTER ROLE %I WITH LOGIN SUPERUSER PASSWORD %L', :'user', :'pass')\\gexec",
					"SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'user') WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db')\\gexec",
					"SQL",
				].join("\n"),
				// Same per-service databases the Docker image creates from postgres/init-databases.sh.
				'[ ! -f postgres/init-databases.sh ] || PGHOST=127.0.0.1 PGPASSWORD="$POSTGRES_PASSWORD" bash postgres/init-databases.sh',
			],
			startCommand: "sudo systemctl start postgresql",
			stopCommand: "sudo systemctl stop postgresql",
			systemdUnit: "postgresql",
		},
	],
};
