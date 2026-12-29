import { agentPrimaryPort } from "../../ir/build.js";
import type { IrAgent, StackIR } from "../../ir/types.js";
import { type SandboxProviderDef, SHELL_HEADER } from "./common.js";

/** VM and harness providers driven by their CLIs or REST APIs. */

export const boat: SandboxProviderDef = {
	id: "boat",
	name: "boat",
	kind: "vm",
	files: (ir) => {
		const size = ir.resources.estimatedMemoryMB + 1024 > 8192 ? "large" : "default";
		return {
			"sandbox/boat_launch.sh": `${SHELL_HEADER("boat (persistent Ubuntu VM)", ir.projectName)}command -v boat >/dev/null || { echo "Install the boat CLI: curl -fsSL https://boat.dev/install | sh"; exit 1; }
command -v jq >/dev/null || { echo "jq is required"; exit 1; }
TYPE="\${BOAT_TYPE:-${size}}"
PORT="\${AGENT_PORT:-${agentPrimaryPort(ir)}}"

# A boat sandbox is a full Ubuntu machine with Docker, so the whole stack runs inside it.
ID=$(boat new --type "$TYPE" --no-auto-stop --name "${ir.projectName}" --json | jq -r 'select(.event == "ready") | .id')
echo "Sandbox $ID ready, uploading the stack"
boat scp --recursive . "$ID:/home/user/${ir.projectName}"
boat exec "$ID" --detach "cd /home/user/${ir.projectName} && (docker compose up -d || sudo docker compose up -d)"
boat host "$ID" "$PORT" --public
echo "Stop billing with: boat stop $ID   Delete with: boat delete $ID --yes"
`,
		};
	},
	run: () => "bash sandbox/boat_launch.sh",
	notes: [
		"Runs the whole generated stack (agent and companion services) with Docker inside the VM.",
		"Uploads your .env: the VM is yours, but treat it like any server holding secrets.",
		"Sizes: small, default (4 vCPU, 8 GB), large, xlarge; override with BOAT_TYPE.",
	],
};

const AGENT37_TEMPLATES: Record<string, string> = {
	openclaw: "agent37-openclaw",
	hermes: "agent37-hermes",
	"claude-code": "agent37-claude-code",
	codex: "agent37-codex",
};

export const agent37: SandboxProviderDef = {
	id: "agent37",
	name: "Agent37",
	kind: "harness",
	files: (ir: StackIR, agent: IrAgent) => {
		const system = AGENT37_TEMPLATES[agent.frameworkId];
		const register = system
			? `TEMPLATE="\${AGENT37_TEMPLATE:-${system}}"   # Agent37's managed ${agent.name} harness`
			: `TEMPLATE="\${AGENT37_TEMPLATE:-${ir.projectName}}"
IMAGE="\${AGENT_IMAGE:-${agent.image ?? ""}}"
[ -n "$IMAGE" ] || { echo "Set AGENT_IMAGE to a pushed image of ${agent.name}"; exit 1; }
# Register the agent image as a custom template; its ENTRYPOINT must stay in the foreground.
curl --fail-with-body -sS -X POST "$API/v1/templates" "\${AUTH[@]}" \\
  -d "$(jq -n --arg n "$TEMPLATE" --arg i "$IMAGE" --argjson p ${agentPrimaryPort(ir)} '{name: $n, image_ref: $i, default_port: $p}')" >/dev/null || true`;
		return {
			"sandbox/agent37_launch.sh": `${SHELL_HEADER("Agent37", ir.projectName)}: "\${AGENT37_API_KEY:?Set AGENT37_API_KEY}"
command -v jq >/dev/null || { echo "jq is required"; exit 1; }
API="https://api.agent37.com"
AUTH=(-H "Authorization: Bearer $AGENT37_API_KEY" -H "Content-Type: application/json")

${register}

ID=$(curl --fail-with-body -sS -X POST "$API/v1/instances" "\${AUTH[@]}" \\
  -d "$(jq -n --arg t "$TEMPLATE" '{template: $t}')" | jq -er '.id')
echo "Instance $ID running ${agent.name}"
echo "Agent URL: https://$ID.agent37.app"
echo "Run commands: curl -X POST https://sandbox.agent37.app/v1/instances/$ID/exec -H 'X-Agent37-Key: ...' -H 'Content-Type: application/json' -d '{\\"command\\": \\"...\\"}'"
echo "Delete (ends billing): curl -X DELETE $API/v1/instances/$ID -H 'Authorization: Bearer ...'"
`,
		};
	},
	run: () => "bash sandbox/agent37_launch.sh",
	notes: [
		"OpenClaw, Hermes, Claude Code and Codex use Agent37's managed harness templates; other frameworks register your image as a custom template.",
		"This runs the agent alone. To run the whole stack on Agent37, use `create-better-openclaw deploy --provider agent37`.",
		"Provider keys: add an `env` object to the create call, or use Agent37's managed model proxy.",
	],
};

export const SHELL_PROVIDERS = [boat, agent37];
