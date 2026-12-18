import type { ServiceDefinition } from "../../types.js";

/**
 * The stack's own OpenTimestamps calendar, anchored to Solana: built from
 * crates/ots-anchor and published by .github/workflows/ots-calendar-image.yml.
 */
export const otsCalendarDefinition: ServiceDefinition = {
	id: "ots-calendar",
	name: "OTS Calendar",
	description:
		"OpenTimestamps calendar anchored to Solana. Batches the digests it's sent and posts each round's Merkle root in one memo transaction, so any file can get a proof of when it existed. Works with every OpenTimestamps client.",
	category: "security",
	icon: "⏱️",

	image: "ghcr.io/bidewio/ots-calendar",
	imageTag: "0.2.0",
	ports: [
		{
			host: 14788,
			container: 14788,
			description: "Calendar API (POST /digest, GET /timestamp/<hex>)",
			exposed: true,
		},
	],
	volumes: [
		{
			name: "ots-calendar-data",
			containerPath: "/data",
			description: "Journal, rounds in progress, finished proofs and the HMAC key",
		},
	],
	environment: [
		{
			key: "OTS_PUBLIC_URL",
			defaultValue: "http://localhost:14788",
			secret: false,
			description:
				"Address clients reach the calendar at; it's written into every proof, so set it to the public URL before stamping",
			required: true,
		},
		{
			key: "OTS_SEED",
			defaultValue: "",
			secret: true,
			generate: { encoding: "hex", bytes: 32 },
			description:
				"Secret seed of the Solana account that pays one fee per round. Its address is logged at start and shown at / — fund it there",
			required: true,
		},
		{
			key: "OTS_RPC",
			defaultValue: "https://api.devnet.solana.com",
			secret: false,
			description: "Solana JSON-RPC endpoint",
			required: true,
		},
		{
			key: "OTS_CLUSTER",
			defaultValue: "devnet",
			secret: false,
			description: "Cluster name written into proofs (mainnet-beta, devnet); must match OTS_RPC",
			required: true,
		},
		{
			key: "OTS_INTERVAL",
			defaultValue: "600",
			secret: false,
			description: "Seconds between anchoring rounds (one transaction fee each)",
			required: false,
		},
	],
	healthcheck: {
		test: "ots-calendar health",
		interval: "30s",
		timeout: "10s",
		retries: 3,
		startPeriod: "10s",
	},
	dependsOn: [],
	restartPolicy: "unless-stopped",
	networks: ["openclaw-network"],

	skills: [],
	openclawEnvVars: [
		{
			key: "OTS_CALENDAR_URL",
			defaultValue: "http://ots-calendar:14788",
			secret: false,
			description: "The stack's OpenTimestamps calendar, for `ots-anchor stamp --calendar`",
			required: true,
		},
	],
	// The seed is exactly 32 bytes; empty or short, the calendar won't start.
	envQuirks: [
		{
			key: "OTS_SEED",
			issue: "min_length",
			fix: { type: "generate_hex", minBytes: 32 },
		},
	],
	proxyPath: "/ots",

	docsUrl: "https://github.com/bidewio/better-openclaw/tree/main/crates/ots-anchor",
	tags: ["opentimestamps", "timestamping", "solana", "provenance", "audit"],
	maturity: "experimental",

	requires: [],
	recommends: [],
	conflictsWith: [],

	minMemoryMB: 32,
	gpuRequired: false,
};
