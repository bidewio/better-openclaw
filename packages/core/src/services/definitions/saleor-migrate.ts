import type { ServiceDefinition } from "../../types.js";
import { saleorDefinition } from "./saleor.js";

/** Applies Saleor's database migrations, then exits; Saleor starts after it. */
export const saleorMigrateDefinition: ServiceDefinition = {
	id: "saleor-migrate",
	name: "Saleor migrations",
	description:
		"One-shot job that applies Saleor's database migrations (the image doesn't at start), then exits.",
	category: "database",
	icon: "🧭",
	image: saleorDefinition.image,
	imageTag: saleorDefinition.imageTag,
	ports: [],
	volumes: [],
	// Saleor's own settings: Django needs them to load before it can migrate.
	environment: saleorDefinition.environment,
	command: "python3 manage.py migrate --noinput",
	dependsOn: ["postgresql", "redis"],
	restartPolicy: "no",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://docs.saleor.io/setup/docker-compose",
	tags: ["saleor", "e-commerce"],
	maturity: saleorDefinition.maturity,
	requires: ["postgresql", "redis"],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 256,
	gpuRequired: false,
};
