import type { ServiceDefinition } from "../../types.js";

export const lasuiteMeetBackendDefinition: ServiceDefinition = {
	id: "lasuite-meet-backend",
	name: "La Suite Meet (Backend)",
	description:
		"Django backend for La Suite Meet — open-source video conferencing from La Suite numérique. Handles API, auth, and room management.",
	category: "communication",
	icon: "📞",

	image: "lasuite/meet-backend",
	imageTag: "v1.39.0",
	ports: [
		{
			host: 8081,
			container: 8000,
			description: "Django backend API",
			exposed: true,
		},
	],
	volumes: [],
	environment: [
		{
			key: "DB_HOST",
			defaultValue: "postgresql",
			secret: false,
			description: "PostgreSQL host",
			required: true,
		},
		{
			key: "DB_NAME",
			defaultValue: "meet",
			secret: false,
			description: "PostgreSQL database name",
			required: true,
		},
		{
			key: "DB_USER",
			defaultValue: "meet",
			secret: false,
			description: "PostgreSQL user",
			required: true,
		},
		{
			key: "DB_PASSWORD",
			defaultValue: "${LASUITE_MEET_DB_PASSWORD}",
			secret: false,
			description: "PostgreSQL password (resolved from LASUITE_MEET_DB_PASSWORD)",
			required: true,
		},
		{
			key: "DB_PORT",
			defaultValue: "5432",
			secret: false,
			description: "PostgreSQL port",
			required: true,
		},
		{
			key: "DJANGO_SECRET_KEY",
			defaultValue: "",
			secret: true,
			description: "Django secret key",
			required: true,
		},
		{
			key: "DJANGO_CONFIGURATION",
			// Meet's settings classes nearly all derive from Production, which needs S3
			// and enforces HTTPS. Demo is Production with filesystem storage: no S3.
			// Signing in still needs an OIDC provider (OIDC_OP_* settings).
			defaultValue: "Demo",
			secret: false,
			description:
				"Settings class (django-configurations): Demo, or Production with S3 and OIDC configured",
			required: true,
		},
		{
			key: "REDIS_URL",
			defaultValue: "redis://:${REDIS_PASSWORD}@redis:6379/1",
			secret: true,
			description: "Redis for cache and sessions (the redis service, which requires its password)",
			required: true,
		},
		{
			key: "DJANGO_SETTINGS_MODULE",
			defaultValue: "meet.settings",
			secret: false,
			description: "Django settings module",
			required: true,
		},
		{
			key: "DJANGO_ALLOWED_HOSTS",
			defaultValue: "localhost,backend",
			secret: false,
			description: "Comma-separated allowed hosts",
			required: true,
		},
		{
			key: "LIVEKIT_API_URL",
			defaultValue: "http://livekit:7880",
			secret: false,
			description: "LiveKit API URL (internal)",
			required: true,
		},
		{
			key: "LIVEKIT_API_KEY",
			defaultValue: "meet",
			secret: false,
			description: "LiveKit API key",
			required: true,
		},
		{
			key: "LIVEKIT_API_SECRET",
			defaultValue: "",
			secret: true,
			description: "LiveKit API secret",
			required: true,
		},
	],
	healthcheck: {
		test: "python manage.py check",
		interval: "15s",
		timeout: "30s",
		retries: 20,
		startPeriod: "10s",
	},
	dependsOn: ["postgresql", "redis", "livekit"],
	restartPolicy: "always",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://github.com/suitenumerique/meet",
	tags: ["lasuite", "meet", "video", "conferencing", "django"],
	maturity: "stable",

	requires: ["postgresql", "redis", "livekit"],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 512,
	gpuRequired: false,
};
