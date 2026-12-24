import type { ServiceDefinition } from "../../types.js";

export const mailpitDefinition: ServiceDefinition = {
	id: "mailpit",
	name: "Mailpit",
	description:
		"Email testing server: accepts mail over SMTP, keeps it, and shows it in a web inbox with a search and send API. Agents can send and read mail without touching a real mailbox.",
	category: "communication",
	icon: "📬",

	image: "axllent/mailpit",
	imageTag: "v1.35.1",
	ports: [
		{
			host: 8025,
			container: 8025,
			description: "Web inbox and REST API",
			exposed: true,
		},
		{
			host: 1025,
			container: 1025,
			description: "SMTP (no auth, no TLS: for agents and test stacks)",
			exposed: false,
		},
	],
	volumes: [
		{
			name: "mailpit-data",
			containerPath: "/data",
			description: "Stored messages",
		},
	],
	environment: [
		{
			key: "MP_DATABASE",
			defaultValue: "/data/mailpit.db",
			secret: false,
			description: "Where messages are kept",
			required: false,
		},
		{
			key: "MP_MAX_MESSAGES",
			defaultValue: "5000",
			secret: false,
			description: "Oldest messages are deleted past this many",
			required: false,
		},
	],
	healthcheck: {
		test: "/mailpit readyz",
		interval: "15s",
		timeout: "5s",
		retries: 5,
		startPeriod: "10s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [
		{
			key: "MAILPIT_SMTP",
			defaultValue: "mailpit:1025",
			secret: false,
			description: "SMTP server the agent sends mail through",
			required: false,
		},
		{
			key: "MAILPIT_API_URL",
			defaultValue: "http://mailpit:8025/api/v1",
			secret: false,
			description: "Mailpit REST API (search, read and send mail)",
			required: false,
		},
	],

	docsUrl: "https://mailpit.axllent.org/docs/",
	tags: ["email", "smtp", "testing", "inbox"],
	maturity: "stable",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 64,
	gpuRequired: false,
	proxyPath: "/mailpit",
};
