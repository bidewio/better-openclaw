import { agentPrimaryPort } from "../ir/build.js";
import type { IrAgent, StackIR } from "../ir/types.js";

/**
 * Sandbox target: run the agent itself inside a cloud sandbox.
 *
 * Sandboxes run a single image, so only the agent is launched; companion
 * services (databases, vector stores...) must be reachable elsewhere — e.g. a
 * VPS stack generated with `--deploy-target vps`. Launchers are small Python
 * scripts against each provider's official SDK.
 */

export const SANDBOX_PROVIDERS = ["e2b", "daytona", "modal"] as const;
export type SandboxProvider = (typeof SANDBOX_PROVIDERS)[number];

function pyStr(value: string): string {
	return JSON.stringify(value);
}

function pyDict(entries: [string, string][]): string {
	if (entries.length === 0) return "{}";
	return `{\n${entries.map(([k, v]) => `    ${pyStr(k)}: ${pyStr(v)},`).join("\n")}\n}`;
}

const COMMON = (ir: StackIR, agent: IrAgent) => {
	// Values pointing at compose service hostnames are meaningless inside a sandbox.
	const serviceHosts = new Set(ir.services.map((s) => s.id));
	const endpointKeys = agent.env
		.filter((e) => !e.secret && serviceHosts.has(e.value))
		.map((e) => e.key);
	const plain = agent.env.filter(
		(e) => !e.secret && e.value !== "" && !endpointKeys.includes(e.key),
	);
	const secretKeys = [...new Set([...agent.env.filter((e) => e.secret).map((e) => e.key)])];
	return `import os
import sys

NAME = os.environ.get("SANDBOX_NAME", ${pyStr(ir.projectName)})
IMAGE = os.environ.get("AGENT_IMAGE", ${pyStr(agent.image ?? "")})
AGENT_CMD = os.environ.get("AGENT_CMD", ${pyStr(agent.command ?? "")})
PORT = int(os.environ.get("AGENT_PORT", "${agentPrimaryPort(ir)}"))

# Non-secret defaults from the generated stack.
ENV = ${pyDict(plain.map((e) => [e.key, e.value]))}

# Endpoints of companion services running elsewhere (set them in your shell).
ENDPOINT_KEYS = ${JSON.stringify(endpointKeys)}
ENV.update({k: os.environ[k] for k in ENDPOINT_KEYS if os.environ.get(k)})

# Secrets are read from your shell environment, never written to disk.
SECRET_KEYS = ${JSON.stringify(secretKeys)}
SECRETS = {k: os.environ[k] for k in SECRET_KEYS if os.environ.get(k)}

if not IMAGE:
    sys.exit("This agent has no published image; set AGENT_IMAGE to an image you have pushed.")
if not AGENT_CMD:
    sys.exit("Set AGENT_CMD to the command that starts the agent inside the image.")
`;
};

function e2bLauncher(ir: StackIR, agent: IrAgent): string {
	return `"""Launch ${agent.name} in an E2B sandbox. Requires: pip install e2b, E2B_API_KEY."""
from e2b import Sandbox, Template, default_build_logger

${COMMON(ir, agent)}
TEMPLATE = os.environ.get("E2B_TEMPLATE", NAME)
# Hobby plan sandboxes run up to 1 hour continuously, Pro up to 24 hours.
TIMEOUT_SECONDS = int(os.environ.get("SANDBOX_TIMEOUT", "3600"))

if os.environ.get("SKIP_BUILD") != "1":
    template = Template().from_image(IMAGE).set_envs(ENV)
    Template.build(template, TEMPLATE, cpu_count=2, memory_mb=${Math.max(2048, Math.min(8192, ir.resources.estimatedMemoryMB))}, on_build_logs=default_build_logger())

sandbox = Sandbox.create(template=TEMPLATE, envs={**ENV, **SECRETS}, timeout=TIMEOUT_SECONDS)
sandbox.commands.run(AGENT_CMD, background=True)
print(f"Sandbox {sandbox.sandbox_id} running ${agent.name}")
print(f"Agent URL: https://{sandbox.get_host(PORT)}")
`;
}

function daytonaLauncher(ir: StackIR, agent: IrAgent): string {
	return `"""Launch ${agent.name} in a Daytona sandbox. Requires: pip install daytona, DAYTONA_API_KEY."""
from daytona import Daytona
from daytona.v0 import CreateSandboxFromImageParams, SessionExecuteRequest

${COMMON(ir, agent)}
# Daytona rejects the "latest", "lts" and "stable" tags: pin a version.
if IMAGE.rsplit(":", 1)[-1] in ("latest", "lts", "stable") or ":" not in IMAGE.rsplit("/", 1)[-1]:
    sys.exit(f"Daytona needs a pinned image tag; set AGENT_IMAGE (got {IMAGE}).")

daytona = Daytona()
sandbox = daytona.v0.create(
    CreateSandboxFromImageParams(
        image=IMAGE,
        env_vars={**ENV, **SECRETS},
        # 0 disables auto-stop; background processes do not reset the idle timer.
        auto_stop_interval=int(os.environ.get("AUTO_STOP_MINUTES", "0")),
    )
)
sandbox.process.create_session("agent")
sandbox.process.execute_session_command("agent", SessionExecuteRequest(command=AGENT_CMD, run_async=True))
print(f"Sandbox {sandbox.id} running ${agent.name}")
print(f"Agent URL: {sandbox.get_preview_link(PORT).url}")
`;
}

function modalLauncher(ir: StackIR, agent: IrAgent): string {
	return `"""Launch ${agent.name} in a Modal sandbox. Requires: pip install modal, then modal setup."""
import modal

${COMMON(ir, agent)}
TIMEOUT_SECONDS = int(os.environ.get("SANDBOX_TIMEOUT", "86400"))

app = modal.App.lookup(NAME, create_if_missing=True)
image = modal.Image.from_registry(IMAGE).env(ENV)
sb = modal.Sandbox.create(
    "sh", "-c", AGENT_CMD,
    app=app,
    image=image,
    secrets=[modal.Secret.from_dict(SECRETS)],
    encrypted_ports=[PORT],
    timeout=TIMEOUT_SECONDS,${ir.resources.gpu ? '\n    gpu=os.environ.get("MODAL_GPU", "A10G"),' : ""}
)
sb.wait_until_ready()
print(f"Sandbox {sb.object_id} running ${agent.name}")
print(f"Agent URL: {sb.tunnels()[PORT].url}")
`;
}

/** Emit sandbox launchers. Paths are relative to the project root. */
export function generateSandboxTarget(
	ir: StackIR,
	provider?: SandboxProvider,
): Record<string, string> {
	const agent = ir.agent;
	const files: Record<string, string> = {};
	const chosen = provider ? [provider] : SANDBOX_PROVIDERS;
	if (agent) {
		const launchers: Record<SandboxProvider, () => string> = {
			e2b: () => e2bLauncher(ir, agent),
			daytona: () => daytonaLauncher(ir, agent),
			modal: () => modalLauncher(ir, agent),
		};
		for (const p of chosen) files[`sandbox/${p}_launch.py`] = launchers[p]();
	}
	files["sandbox/README.md"] = sandboxReadme(ir, chosen);
	return files;
}

function sandboxReadme(ir: StackIR, providers: readonly SandboxProvider[]): string {
	const agent = ir.agent;
	const lines = ["# Run the agent in a sandbox", ""];
	if (!agent) {
		lines.push("No primary agent framework is selected, so there is nothing to launch.", "");
		return lines.join("\n");
	}
	lines.push(
		`Launches **${agent.name}** (\`${agent.image ?? "no published image"}\`) on port ${agentPrimaryPort(ir)}.`,
		"",
		"```bash",
		...agent.providerEnvKeys.slice(0, 3).map((k) => `export ${k}=...`),
		...providers.map((p) => `python sandbox/${p}_launch.py`),
		"```",
		"",
		"Overrides: `AGENT_IMAGE`, `AGENT_CMD`, `AGENT_PORT`, `SANDBOX_NAME`, `SANDBOX_TIMEOUT`.",
		"",
	);
	if (!agent.image) {
		lines.push(
			"> This framework is built from source, so there is no public image. Build and push one, then set `AGENT_IMAGE`.",
			"",
		);
	}
	if (!agent.command) {
		lines.push(
			"> The agent's start command comes from its image entrypoint. Set `AGENT_CMD` to that command.",
			"",
		);
	}
	const services = ir.services.filter((s) => s.addedBy !== "mandatory");
	if (services.length > 0) {
		lines.push(
			"## Companion services are not included",
			"",
			"A sandbox runs one image. These services from your stack must run elsewhere (for example a VPS from `--deploy-target vps`) and be reachable from the sandbox:",
			"",
			...services.map((s) => `- ${s.name} (\`${s.id}\`)`),
			"",
		);
	}
	return lines.join("\n");
}
