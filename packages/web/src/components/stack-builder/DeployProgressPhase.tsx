import { Loader2 } from "lucide-react";
import type { DeployPhase, DeployProviderInfo } from "./use-deploy";

interface DeployProgressPhaseProps {
	phase: DeployPhase;
	provider: DeployProviderInfo;
}

export function DeployProgressPhase({ phase, provider }: DeployProgressPhaseProps) {
	if (phase === "testing") {
		return (
			<div className="flex flex-col items-center gap-3 py-8">
				<Loader2 className="h-8 w-8 animate-spin text-primary" />
				<p className="text-sm text-muted-foreground">Testing connection to {provider.name}...</p>
			</div>
		);
	}

	if (phase === "deploying") {
		return (
			<div className="flex flex-col items-center gap-3 py-8">
				<Loader2 className="h-8 w-8 animate-spin text-primary" />
				<p className="text-sm font-medium text-foreground">Deploying to {provider.name}...</p>
				<p className="text-xs text-muted-foreground text-center">
					{provider.hosted
						? "Creating the VM, uploading the stack, starting it. This can take a few minutes."
						: "Creating project, uploading compose file, setting env vars..."}
				</p>
			</div>
		);
	}

	return null;
}
