import { agentPrimaryPort } from "../../ir/build.js";
import type { StackIR } from "../../ir/types.js";
import type { SandboxProvider } from "../../types.js";
import type { SandboxProviderDef } from "./common.js";
import { NODE_PROVIDERS } from "./node.js";
import { PYTHON_PROVIDERS } from "./python.js";
import { SHELL_PROVIDERS } from "./shell.js";

/**
 * Sandbox target: run the agent (or, on VM providers, the whole stack) in a
 * cloud sandbox. Providers are verified against each vendor's current docs.
 */

const REGISTRY = new Map<string, SandboxProviderDef>(
	[...PYTHON_PROVIDERS, ...NODE_PROVIDERS, ...SHELL_PROVIDERS].map((p) => [p.id, p]),
);

export function getSandboxProviders(): SandboxProviderDef[] {
	return [...REGISTRY.values()];
}

/**
 * Platforms reviewed but not generated yet, with the reason. Kept in the
 * README so users know the gap is deliberate.
 */
export const UNSUPPORTED_SANDBOXES: { name: string; reason: string }[] = [
	{
		name: "Tensorlake",
		reason: "images must be imported first; env and port APIs still being mapped",
	},
	{ name: "Northflank", reason: "planned via its REST API" },
	{ name: "Blaxel", reason: "needs a Dockerfile embedding Blaxel's binary, not a stock image" },
	{ name: "Cloudflare Sandbox", reason: "TypeScript SDK inside a Worker only" },
	{ name: "Fly Sprites", reason: "fixed Ubuntu image; public port routing not documented" },
	{ name: "Upstash Box", reason: "no custom images yet" },
	{ name: "Freestyle", reason: "custom snapshots only, no Docker image base" },
	{ name: "Namespace", reason: "Dockerfile builds only; planned" },
	{ name: "Runloop", reason: "winding down" },
];

/** Emit sandbox launchers. Paths are relative to the project root. */
export function generateSandboxTarget(
	ir: StackIR,
	provider?: SandboxProvider,
): Record<string, string> {
	const chosen = provider
		? [REGISTRY.get(provider)].filter((p): p is SandboxProviderDef => !!p)
		: getSandboxProviders();
	const files: Record<string, string> = {};
	if (ir.agent) {
		for (const p of chosen) Object.assign(files, p.files(ir, ir.agent));
	}
	files["sandbox/README.md"] = sandboxReadme(ir, chosen);
	return files;
}

const KIND_LABEL = {
	image: "agent image",
	vm: "whole stack in a VM",
	harness: "managed harness",
} as const;

function sandboxReadme(ir: StackIR, providers: SandboxProviderDef[]): string {
	const agent = ir.agent;
	const lines = ["# Run in a sandbox", ""];
	if (!agent) {
		lines.push("No primary agent framework is selected, so there is nothing to launch.", "");
		return lines.join("\n");
	}
	lines.push(
		`Agent: **${agent.name}** (\`${agent.image ?? "no published image"}\`), port ${agentPrimaryPort(ir)}.`,
		"Export your provider keys first; launchers read secrets from your shell and never write them to disk.",
		"",
		"| Provider | Runs | Command |",
		"|---|---|---|",
		...providers.map((p) => `| ${p.name} | ${KIND_LABEL[p.kind]} | \`${p.run(ir)}\` |`),
		"",
		"Common overrides: `AGENT_IMAGE`, `AGENT_CMD`, `AGENT_PORT`, `SANDBOX_NAME`, `SANDBOX_TIMEOUT`.",
		"",
	);
	if (!agent.image) {
		lines.push(
			"> This framework is built from source, so there is no public image. Build and push one, then set `AGENT_IMAGE`, or use a VM provider.",
			"",
		);
	}
	if (!agent.command) {
		lines.push(
			"> The agent's start command comes from its image entrypoint. Providers that start a process explicitly need `AGENT_CMD`.",
			"",
		);
	}
	const notes = providers.filter((p) => p.notes?.length);
	if (notes.length > 0) {
		lines.push("## Provider notes", "");
		for (const p of notes) {
			lines.push(`**${p.name}**`, ...(p.notes ?? []).map((n) => `- ${n}`), "");
		}
	}
	const services = ir.services.filter((s) => s.addedBy !== "mandatory");
	if (services.length > 0 && providers.some((p) => p.kind !== "vm")) {
		lines.push(
			"## Companion services",
			"",
			"Image and harness providers run only the agent. These services must run elsewhere (for example a VPS from `--deploy vps`, or a VM provider) and be reachable from the sandbox:",
			"",
			...services.map((s) => `- ${s.name} (\`${s.id}\`)`),
			"",
		);
	}
	lines.push(
		"## Not generated yet",
		"",
		...UNSUPPORTED_SANDBOXES.map((u) => `- ${u.name}: ${u.reason}`),
		"",
	);
	return lines.join("\n");
}

export type { SandboxKind, SandboxProviderDef } from "./common.js";
