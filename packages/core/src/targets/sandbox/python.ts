import type { IrAgent, StackIR } from "../../ir/types.js";
import { agentMemoryMB, pyStr, pythonPreamble, type SandboxProviderDef } from "./common.js";

/** Image-based providers driven by their official Python SDKs. */

function e2bLauncher(ir: StackIR, agent: IrAgent, opts: { novita: boolean }): string {
	const provider = opts.novita ? "Novita Agent Sandbox (E2B-compatible API)" : "E2B";
	const domain = opts.novita
		? `\n# Route the E2B SDK to Novita.\nos.environ.setdefault("E2B_DOMAIN", "sandbox.novita.ai")\n`
		: "";
	const build = opts.novita
		? `# Novita builds templates with the E2B CLI: see sandbox/novita/e2b.Dockerfile and sandbox/README.md.`
		: `if os.environ.get("SKIP_BUILD") != "1":
    template = Template().from_image(IMAGE).set_envs(ENV)
    Template.build(template, TEMPLATE, cpu_count=2, memory_mb=${agentMemoryMB(ir)}, on_build_logs=default_build_logger())`;
	const imports = opts.novita
		? "from e2b import Sandbox"
		: "from e2b import Sandbox, Template, default_build_logger";
	return `"""Launch ${agent.name} on ${provider}. Requires: pip install e2b, E2B_API_KEY."""
${imports}

${pythonPreamble(ir, agent, { requireCommand: true })}${domain}
TEMPLATE = os.environ.get("E2B_TEMPLATE", NAME)
TIMEOUT_SECONDS = int(os.environ.get("SANDBOX_TIMEOUT", "3600"))

${build}

sandbox = Sandbox.create(template=TEMPLATE, envs={**ENV, **SECRETS}, timeout=TIMEOUT_SECONDS)
sandbox.commands.run(AGENT_CMD, background=True)
print(f"Sandbox {sandbox.sandbox_id} running ${agent.name}")
print(f"Agent URL: https://{sandbox.get_host(PORT)}")
`;
}

export const e2b: SandboxProviderDef = {
	id: "e2b",
	name: "E2B",
	kind: "image",
	files: (ir, agent) => ({ "sandbox/e2b_launch.py": e2bLauncher(ir, agent, { novita: false }) }),
	run: () => "pip install e2b && python sandbox/e2b_launch.py",
	notes: ["Hobby sandboxes run up to 1 hour continuously, Pro up to 24 hours."],
};

export const novita: SandboxProviderDef = {
	id: "novita",
	name: "Novita Agent Sandbox",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/novita_launch.py": e2bLauncher(ir, agent, { novita: true }),
		"sandbox/novita/e2b.Dockerfile": `FROM ${agent.image ?? "ubuntu:24.04"}\n`,
	}),
	run: (ir) =>
		`cd sandbox/novita && E2B_DOMAIN=sandbox.novita.ai e2b template build --name ${ir.projectName} && cd ../.. && python sandbox/novita_launch.py`,
	notes: [
		"Uses the E2B SDK against Novita's compatibility API; set E2B_API_KEY to your Novita key.",
	],
};

export const daytona: SandboxProviderDef = {
	id: "daytona",
	name: "Daytona",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/daytona_launch.py": `"""Launch ${agent.name} in a Daytona sandbox. Requires: pip install daytona, DAYTONA_API_KEY."""
from daytona import Daytona
from daytona.v0 import CreateSandboxFromImageParams, SessionExecuteRequest

${pythonPreamble(ir, agent, { requireCommand: true })}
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
`,
	}),
	run: () => "pip install daytona && python sandbox/daytona_launch.py",
	notes: ['Rejects the "latest" tag: pin AGENT_IMAGE to a version.'],
};

export const modal: SandboxProviderDef = {
	id: "modal",
	name: "Modal",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/modal_launch.py": `"""Launch ${agent.name} in a Modal sandbox. Requires: pip install modal, then modal setup."""
import modal

${pythonPreamble(ir, agent, { requireCommand: true })}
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
`,
	}),
	run: () => "pip install modal && modal setup && python sandbox/modal_launch.py",
};

export const vercel: SandboxProviderDef = {
	id: "vercel",
	name: "Vercel Sandbox",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/vercel_launch.py": `"""Launch ${agent.name} in a Vercel Sandbox. Requires: pip install vercel-sandbox (Python 3.11+)."""
from vercel.sandbox import SandboxResources
from vercel.sandbox import sync as sandbox

${pythonPreamble(ir, agent, { requireCommand: true })}
# Vercel boots images from Vercel Container Registry: push the agent image there first.
VCPUS = int(os.environ.get("SANDBOX_VCPUS", "${Math.ceil(agentMemoryMB(ir) / 2048)}"))

box = sandbox.create_sandbox(
    name=NAME,
    image=IMAGE,
    ports=[PORT],
    env=ENV,
    resources=SandboxResources(vcpus=VCPUS, memory=VCPUS * 2048),
    execution_time_limit=int(os.environ.get("SANDBOX_TIMEOUT", "2700")),
)
# Secrets go through the command env, never through command arguments.
box.create_command("sh", ["-c", AGENT_CMD], env={**ENV, **SECRETS})
url = next((r.url for r in box.routes if r.port == PORT), None)
print(f"Sandbox {NAME} running ${agent.name}")
print(f"Agent URL: {url}")
`,
	}),
	run: () => "pip install vercel-sandbox && python sandbox/vercel_launch.py",
	notes: [
		"Images must be in Vercel Container Registry; set AGENT_IMAGE to the VCR reference.",
		"Auth: VERCEL_OIDC_TOKEN (vercel link && vercel env pull) or an access token.",
	],
};

export const koyeb: SandboxProviderDef = {
	id: "koyeb",
	name: "Koyeb",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/koyeb_launch.py": `"""Launch ${agent.name} in a Koyeb sandbox. Requires: pip install koyeb-sdk, KOYEB_API_TOKEN."""
from koyeb import Sandbox

${pythonPreamble(ir, agent, { requireCommand: false })}
sandbox = Sandbox.create(
    image=IMAGE,
    name=NAME,
    instance_type=os.environ.get("KOYEB_INSTANCE_TYPE", "large"),
    env={**ENV, **SECRETS},
    wait_ready=True,
)
if AGENT_CMD:
    sandbox.launch_process(AGENT_CMD)
exposed = sandbox.expose_port(PORT)
print(f"Sandbox {NAME} running ${agent.name}")
print(f"Agent URL: {exposed.exposed_at}")
`,
	}),
	run: () => "pip install koyeb-sdk && python sandbox/koyeb_launch.py",
	notes: ["Sandboxes are deleted after 24 hours at most."],
};

export const beam: SandboxProviderDef = {
	id: "beam",
	name: "Beam",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/beam_launch.py": `"""Launch ${agent.name} in a Beam sandbox. Requires: Beam CLI signed in (curl -fsSL https://www.beam.cloud/install | sh)."""
import shlex

from beam import Image, Sandbox

${pythonPreamble(ir, agent, { requireCommand: true })}
# Beam secrets are created once with "beam secret create NAME VALUE" and referenced by name.
# List the ones you created, comma-separated, e.g. BEAM_SECRETS=ANTHROPIC_API_KEY,OPENAI_API_KEY
SECRET_NAMES = [s for s in os.environ.get("BEAM_SECRETS", "").split(",") if s]

sb = Sandbox(
    image=Image(base_image=IMAGE),
    cpu=2,
    memory=${pyStr(`${Math.round(agentMemoryMB(ir) / 1024)}Gi`)},
    env=ENV,
    secrets=SECRET_NAMES,
    keep_warm_seconds=int(os.environ.get("SANDBOX_TIMEOUT", "-1")),
).create()
sb.process.exec(*shlex.split(AGENT_CMD))
print(f"Sandbox running ${agent.name}")
print(f"Agent URL: {sb.expose_port(PORT)}")
`,
	}),
	run: () => "python sandbox/beam_launch.py",
	notes: [
		"Create each provider key once with `beam secret create`, then list them in BEAM_SECRETS. Beam injects secrets only into HTTPS headers sent to approved hosts.",
		"keep_warm_seconds -1 keeps the sandbox until you terminate it.",
	],
};

export const tensorlake: SandboxProviderDef = {
	id: "tensorlake",
	name: "Tensorlake",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/tensorlake_launch.py": `"""Launch ${agent.name} in a Tensorlake sandbox. Requires: pip install tensorlake, TENSORLAKE_API_KEY."""
from tensorlake import import_sandbox_image
from tensorlake.sandbox import Sandbox

${pythonPreamble(ir, agent, { requireCommand: true })}
# Tensorlake boots registered sandbox images, not raw registry references.
if os.environ.get("SKIP_IMPORT") != "1":
    import_sandbox_image(IMAGE, registered_name=NAME)

sandbox = Sandbox.create(
    name=NAME,
    image=NAME,
    cpus=2.0,
    memory_mb=${agentMemoryMB(ir)},
    timeout_secs=int(os.environ.get("SANDBOX_TIMEOUT", "0")),  # 0 = your plan's maximum
    # Keep the container idle; the agent starts below with its env (create has no env field).
    entrypoint=["sleep", "infinity"],
)
sandbox.run("sh", ["-c", f"nohup {AGENT_CMD} >/tmp/agent.log 2>&1 &"], env={**ENV, **SECRETS}, timeout=30)
sandbox.update(exposed_ports=[PORT], allow_unauthenticated_access=True)
print(f"Sandbox {NAME} running ${agent.name}")
print(f"Agent URL: https://{PORT}-{NAME}.sandbox.tensorlake.ai")
`,
	}),
	run: () => "pip install tensorlake && python sandbox/tensorlake_launch.py",
	notes: [
		"The image is imported once as a registered sandbox image; rerun with SKIP_IMPORT=1 to reuse it.",
		"The agent port is exposed publicly; add auth in the agent or drop allow_unauthenticated_access.",
	],
};

export const PYTHON_PROVIDERS = [e2b, novita, daytona, modal, vercel, koyeb, beam, tensorlake];
