import type { ServiceDefinition } from "../../types.js";

export const omnaraBlobsInitDefinition: ServiceDefinition = {
	id: "omnara-blobs-init",
	name: "Omnara bucket setup",
	description: "One-shot job that creates Omnara's buckets, then exits.",
	category: "storage",
	icon: "🪣",
	image: "rustfs/rustfs",
	imageTag: "1.0.7",
	ports: [],
	volumes: [],
	// The secret reaches the shell through the environment and is quoted there,
	// so a value with spaces stays one argument.
	environment: [
		{
			key: "BLOB_SECRET",
			defaultValue: "${OMNARA_BLOB_SECRET}",
			secret: false,
			description: "Omnara blob store secret (from OMNARA_BLOB_SECRET)",
			required: true,
		},
	],
	entrypoint:
		'/bin/sh -ec \'for b in omnara omnara-test; do curl -fsS -o /dev/null -X PUT --aws-sigv4 aws:amz:us-east-1:s3 --user "omnara:$$BLOB_SECRET" http://omnara-blobs:9000/$$b || curl -fsS -o /dev/null --aws-sigv4 aws:amz:us-east-1:s3 --user "omnara:$$BLOB_SECRET" -I http://omnara-blobs:9000/$$b; done\'',
	dependsOn: ["omnara-blobs"],
	restartPolicy: "no",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://docs.omnara.com/self-hosting/deployment",
	tags: ["omnara", "managed-agents"],
	maturity: "experimental",
	requires: ["omnara-blobs"],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 64,
	gpuRequired: false,
	capDropCompatible: false,
};
