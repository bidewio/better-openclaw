import { agentPrimaryPort } from "../../ir/build.js";
import type { IrAgent, StackIR } from "../../ir/types.js";
import { type SandboxProviderDef, splitAgentEnv } from "./common.js";

/** Providers driven by their official JavaScript clients. */

function jsPreamble(ir: StackIR, agent: IrAgent): string {
	const { plain, endpointKeys, secretKeys } = splitAgentEnv(ir, agent);
	return `const NAME = process.env.SANDBOX_NAME ?? ${JSON.stringify(ir.projectName)};
const IMAGE = process.env.AGENT_IMAGE ?? ${JSON.stringify(agent.image ?? "")};
const AGENT_CMD = process.env.AGENT_CMD ?? ${JSON.stringify(agent.command ?? "")};
const PORT = Number(process.env.AGENT_PORT ?? ${agentPrimaryPort(ir)});

// Non-secret defaults from the generated stack.
const ENV = ${JSON.stringify(Object.fromEntries(plain.map((e) => [e.key, e.value])), null, 2)};
// Endpoints of companion services running elsewhere (set them in your shell).
for (const k of ${JSON.stringify(endpointKeys)}) if (process.env[k]) ENV[k] = process.env[k];
// Secrets are read from your shell environment, never written to disk.
const SECRETS = Object.fromEntries(
  ${JSON.stringify(secretKeys)}.filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
);

if (!IMAGE) {
  console.error("This agent has no published image; set AGENT_IMAGE to an image you have pushed.");
  process.exit(1);
}
`;
}

export const northflank: SandboxProviderDef = {
	id: "northflank",
	name: "Northflank",
	kind: "image",
	files: (ir, agent) => ({
		"sandbox/northflank_launch.mjs": `// Launch ${agent.name} on Northflank.
// Requires: npm i @northflank/js-client, NORTHFLANK_API_TOKEN and NORTHFLANK_PROJECT_ID.
import { ApiClient, ApiClientInMemoryContextProvider } from "@northflank/js-client";

${jsPreamble(ir, agent)}
const projectId = process.env.NORTHFLANK_PROJECT_ID;
if (!projectId || !process.env.NORTHFLANK_API_TOKEN) {
  console.error("Set NORTHFLANK_API_TOKEN and NORTHFLANK_PROJECT_ID.");
  process.exit(1);
}

const contextProvider = new ApiClientInMemoryContextProvider();
await contextProvider.addContext({ name: "default", token: process.env.NORTHFLANK_API_TOKEN });
const apiClient = new ApiClient(contextProvider, { throwErrorOnHttpErrorCode: true });

await apiClient.create.service.deployment({
  parameters: { projectId },
  data: {
    name: NAME,
    billing: { deploymentPlan: process.env.NORTHFLANK_PLAN ?? "nf-compute-200" },
    deployment: {
      instances: 1,
      external: { imagePath: IMAGE },
      docker: AGENT_CMD ? { configType: "customCommand", customCommand: AGENT_CMD } : { configType: "default" },
    },
    ports: [{ name: "agent", internalPort: PORT, public: true, protocol: "HTTP" }],
    runtimeEnvironment: { ...ENV, ...SECRETS },
  },
});

const ports = await apiClient.get.service.ports({ parameters: { projectId, serviceId: NAME } });
const dns = ports.data.ports.find((p) => p.internalPort === PORT)?.dns;
console.log(\`Service \${NAME} running ${agent.name}\`);
console.log(\`Agent URL: https://\${dns}\`);
`,
	}),
	run: () => "npm i @northflank/js-client && node sandbox/northflank_launch.mjs",
	notes: [
		"Northflank recommends secret groups for credentials; this launcher passes keys from your shell as runtime environment.",
		"List plans with the API's list.plans and override with NORTHFLANK_PLAN.",
	],
};

export const NODE_PROVIDERS = [northflank];
