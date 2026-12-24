/**
 * Port planning: whether to move host ports that are busy on this machine.
 *
 * Moving them makes the stack start here, but it also makes the generated
 * compose file depend on what this machine happens to be running, so the same
 * command produces different stacks on different machines. Two rules keep the
 * output reproducible:
 *
 *  - A stack that will run somewhere else (a VPS, a sandbox, a remote
 *    deployment) is never adjusted to this machine's ports.
 *  - With `reproducible`, busy ports are reported but never moved.
 */

export type PortPlanReason = "reassigned" | "kept-reproducible" | "skipped-remote" | "no-conflicts";

export interface PortPlan {
	/** Overrides to pass to generate(), or undefined to keep every defined port. */
	portOverrides: Record<string, Record<number, number>> | undefined;
	reason: PortPlanReason;
}

/** True when the stack runs on a machine other than the one generating it. */
export function runsElsewhere(deployTarget?: string, deployment?: string): boolean {
	if (
		deployTarget === "vps" ||
		deployTarget === "sandbox" ||
		deployTarget === "kubernetes" ||
		deployTarget === "terraform"
	)
		return true;
	return deployment !== undefined && deployment !== "local";
}

export function planPorts({
	reassignments,
	reproducible,
	remote,
}: {
	reassignments: Map<string, Map<number, number>>;
	reproducible: boolean;
	remote: boolean;
}): PortPlan {
	if (remote) return { portOverrides: undefined, reason: "skipped-remote" };
	if (reassignments.size === 0) return { portOverrides: undefined, reason: "no-conflicts" };
	if (reproducible) return { portOverrides: undefined, reason: "kept-reproducible" };
	const portOverrides: Record<string, Record<number, number>> = {};
	for (const [serviceId, moves] of reassignments)
		portOverrides[serviceId] = Object.fromEntries(moves);
	return { portOverrides, reason: "reassigned" };
}
