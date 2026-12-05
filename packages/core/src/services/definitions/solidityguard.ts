import type { ServiceDefinition } from "../../types.js";

export const solidityGuardDefinition: ServiceDefinition = {
	id: "solidityguard",
	name: "SolidityGuard",
	description: "7-Phase Deep Audit Smart Contract Security Auditor for EVM/Solidity.",
	category: "security",
	icon: "🛡️",

	// SolidityGuard publishes no image; it ships a Dockerfile for its web UI. Pinned to a release tag.
	gitSource: {
		repoUrl: "https://github.com/alt-research/SolidityGuard.git",
		branch: "v1.3.2",
		postCloneCommands: [],
	},
	buildContext: {
		dockerfile: "docker/Dockerfile.web",
		context: ".",
	},
	ports: [
		{
			host: 8400,
			container: 8000,
			description: "SolidityGuard Web Dashboard",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "solidityguard-data",
			containerPath: "/app/data",
			description: "Audit history and reports",
		},
		{
			name: "./contracts",
			containerPath: "/audit",
			description: "Contracts to audit, mounted read-write from the stack folder",
		},
	],
	environment: [
		{
			key: "PYTHONUNBUFFERED",
			defaultValue: "1",
			secret: false,
			description: "Stream logs without buffering",
			required: false,
		},
	],
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [{ skillId: "solidityguard-audit", autoInstall: true }],
	openclawEnvVars: [],

	docsUrl: "https://github.com/alt-research/SolidityGuard",
	tags: ["security", "web3", "solidity", "evm", "audit"],
	maturity: "beta",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 2048,
	gpuRequired: false,
};
