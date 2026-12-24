import type { ServiceDefinition } from "../../types.js";

/** Creates Langfuse's bucket in the stack's S3 storage; Langfuse doesn't. */
export const langfuseS3InitDefinition: ServiceDefinition = {
	id: "langfuse-s3-init",
	name: "Langfuse bucket setup",
	description: "One-shot: creates the `langfuse` bucket in the stack's object storage, then exits.",
	category: "storage",
	icon: "🪣",
	// The storage image itself: it has curl, and it's already pulled.
	image: "rustfs/rustfs",
	imageTag: "1.0.7",
	ports: [],
	volumes: [],
	// Keys reach the shell through the environment and are quoted there.
	environment: [
		{
			key: "S3_USER",
			defaultValue: "${MINIO_ROOT_USER}",
			secret: false,
			description: "Storage access key",
			required: true,
		},
		{
			key: "S3_SECRET",
			defaultValue: "${MINIO_ROOT_PASSWORD}",
			secret: false,
			description: "Storage secret key",
			required: true,
		},
	],
	// PUT creates the bucket; when it already exists, HEAD confirms it's there.
	entrypoint:
		'/bin/sh -ec \'s3() { curl -fsS -o /dev/null --aws-sigv4 aws:amz:us-east-1:s3 --user "$$S3_USER:$$S3_SECRET" "$$@"; }; s3 -X PUT http://minio:9000/langfuse || s3 -I http://minio:9000/langfuse\'',
	dependsOn: ["minio"],
	restartPolicy: "no",
	networks: ["openclaw-network"],
	skills: [],
	openclawEnvVars: [],
	docsUrl: "https://langfuse.com/self-hosting/infrastructure/blobstorage",
	tags: ["langfuse", "storage"],
	maturity: "stable",
	requires: ["minio"],
	recommends: [],
	conflictsWith: [],
	minMemoryMB: 32,
	gpuRequired: false,
	capDropCompatible: false,
};
