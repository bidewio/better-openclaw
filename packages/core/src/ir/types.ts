/**
 * Stack IR — a target-neutral description of a generated stack.
 *
 * Everything that decides *what* runs (agent, services, ports, env, health)
 * lives here. Targets (Docker Compose, cloud-init VPS, bare metal, sandboxes,
 * later Kubernetes/Nomad) only decide *how* to run it.
 */

export const STACK_IR_VERSION = "1";

export interface IrPort {
	/** Port the process listens on inside its container/host. */
	container: number;
	/** Suggested host port (may be remapped by a target). */
	host?: number;
	description?: string;
	exposed: boolean;
}

export interface IrEnvVar {
	key: string;
	/** Default or example value. Secrets carry an empty string. */
	value: string;
	secret: boolean;
	description?: string;
}

export interface IrHealthCheck {
	/** Shell command; exit 0 means healthy. */
	command: string;
	intervalSeconds: number;
}

export interface IrVolume {
	name: string;
	path: string;
}

export interface IrNativeRecipe {
	platform: string;
	installSteps: string[];
	startCommand: string;
	systemdUnit?: string;
}

export interface IrAgent {
	frameworkId: string;
	name: string;
	runtime: "node" | "python" | "rust" | "go";
	/** Fully expanded OCI image reference, or null when the image must be built locally. */
	image: string | null;
	command?: string;
	ports: IrPort[];
	env: IrEnvVar[];
	healthCheck?: IrHealthCheck;
	/** Env var names for AI provider keys this agent reads. */
	providerEnvKeys: string[];
}

export interface IrService {
	id: string;
	name: string;
	category: string;
	image: string | null;
	ports: IrPort[];
	env: IrEnvVar[];
	volumes: IrVolume[];
	dependsOn: string[];
	healthCheck?: IrHealthCheck;
	gpuRequired: boolean;
	minMemoryMB?: number;
	/** Host-native recipes (bare metal without Docker). */
	native: IrNativeRecipe[];
	addedBy: string;
}

export interface StackIR {
	irVersion: typeof STACK_IR_VERSION;
	projectName: string;
	agent: IrAgent | null;
	companions: IrAgent[];
	services: IrService[];
	aiProviders: string[];
	proxy: { type: string; domain?: string };
	resources: { estimatedMemoryMB: number; gpu: boolean };
	platform: string;
}
