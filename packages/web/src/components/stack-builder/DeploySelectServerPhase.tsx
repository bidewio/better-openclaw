import { CheckCircle, Loader2, Monitor } from "lucide-react";
import type { DeployPlan, PaasServer } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { DeployProviderInfo } from "./use-deploy";

interface DeploySelectServerPhaseProps {
	provider: DeployProviderInfo;
	/** Set for hosted providers: what will be rented, and its price. */
	plan: DeployPlan | null;
	loadingServers: boolean;
	servers: PaasServer[];
	selectedServerId: string;
	setSelectedServerId: (val: string) => void;
}

export function DeploySelectServerPhase({
	provider,
	plan,
	loadingServers,
	servers,
	selectedServerId,
	setSelectedServerId,
}: DeploySelectServerPhaseProps) {
	return (
		<div className="py-2">
			<div className="mb-3 flex items-center gap-2 text-sm font-medium text-emerald-500">
				<CheckCircle className="h-4 w-4" />
				Connected to {provider.name}
			</div>

			{provider.hosted && plan ? (
				<PlanSummary plan={plan} name={provider.name} />
			) : loadingServers ? (
				<div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
					<Loader2 className="h-4 w-4 animate-spin" />
					Fetching servers...
				</div>
			) : servers.length > 0 ? (
				<div className="mb-3">
					<p className="mb-2 block text-sm font-medium text-foreground">Select Server</p>
					<div className="space-y-2">
						{servers.map((s) => (
							<button
								key={s.id}
								type="button"
								onClick={() => setSelectedServerId(s.id)}
								className={cn(
									"w-full rounded-lg border px-3 py-2.5 text-left transition-all flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
									selectedServerId === s.id
										? "border-primary bg-primary/10 text-foreground"
										: "border-border bg-surface/50 text-muted-foreground hover:border-border hover:bg-surface",
								)}
							>
								<Monitor className="h-4 w-4 shrink-0" />
								<div className="flex-1 min-w-0">
									<span className="block text-sm font-semibold truncate">{s.name}</span>
									{s.ip && (
										<span className="block text-xs text-muted-foreground font-mono">{s.ip}</span>
									)}
								</div>
								{selectedServerId === s.id && (
									<CheckCircle className="h-4 w-4 shrink-0 text-primary" />
								)}
							</button>
						))}
					</div>
				</div>
			) : (
				<div className="rounded-lg border border-border bg-surface/30 px-3 py-2 text-xs text-muted-foreground">
					No remote servers found. Your stack will be deployed to the {provider.name} host server.
				</div>
			)}
		</div>
	);
}

function PlanSummary({ plan, name }: { plan: DeployPlan; name: string }) {
	const { cpu, memoryGB, diskGB } = plan.size;
	return (
		<div className="rounded-lg border border-border bg-surface/30 px-4 py-3">
			<p className="text-sm font-semibold text-foreground">
				{plan.createsMachine
					? `New VM: about $${plan.monthlyUsd.toFixed(2)} a month`
					: "This project already has a VM"}
			</p>
			<p className="mt-1 text-sm text-muted-foreground">
				{cpu} vCPU, {memoryGB} GB memory, {diskGB} GB disk
			</p>
			<p className="mt-2 text-xs text-muted-foreground">
				{plan.createsMachine
					? `${name} bills your workspace while the VM runs, until you delete it there. This is an estimate from its published rates.`
					: "Deploying updates the stack on it. Existing passwords and data stay."}
			</p>
		</div>
	);
}
