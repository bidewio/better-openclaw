import type { ServiceDefinition } from "../../types.js";
import { chatwootDefinition } from "./chatwoot.js";

/**
 * Prepares Chatwoot's database (schema load on first run, migrations after),
 * then exits. Upstream leaves this as a manual step; without it Rails and
 * Sidekiq crash on missing tables.
 */
export const chatwootPrepareDefinition: ServiceDefinition = {
	id: "chatwoot-prepare",
	name: "Chatwoot database setup",
	description: "One-shot job that runs Chatwoot's db:chatwoot_prepare (idempotent), then exits.",
	category: "database",
	icon: "🧭",
	image: chatwootDefinition.image,
	imageTag: chatwootDefinition.imageTag,
	ports: [],
	volumes: [],
	environment: chatwootDefinition.environment,
	command: "bundle exec rails db:chatwoot_prepare",
	dependsOn: ["chatwoot-postgres", "redis"],
	restartPolicy: "no",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://developers.chatwoot.com/self-hosted/deployment/docker",
	tags: ["chatwoot", "support"],
	maturity: chatwootDefinition.maturity,
	requires: ["chatwoot-postgres", "redis"],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 512,
	gpuRequired: false,
};
