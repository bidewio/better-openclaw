import type { ServiceDefinition } from "../../types.js";

export const stableDiffusionDefinition: ServiceDefinition = {
	id: "stable-diffusion",
	name: "Stable Diffusion WebUI",
	description: "Local AI image generation with a web interface. Generate images from text prompts.",
	category: "ai",
	icon: "🎨",

	// AUTOMATIC1111 publishes no image. jim60105's build tracks its releases,
	// runs as a non-root user and needs the NVIDIA Container Toolkit on the host.
	image: "ghcr.io/jim60105/stable-diffusion-webui",
	imageTag: "v1.10.1",
	ports: [
		{
			host: 7860,
			container: 7860,
			description: "Stable Diffusion WebUI",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "sd-data",
			containerPath: "/data",
			description: "Models, settings and generated images (outputs land in /data/output)",
		},
	],
	environment: [],
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [],

	docsUrl: "https://github.com/AUTOMATIC1111/stable-diffusion-webui",
	tags: ["image-generation", "ai-art", "stable-diffusion", "text-to-image"],
	maturity: "experimental",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 4096,
	gpuRequired: true,
};
