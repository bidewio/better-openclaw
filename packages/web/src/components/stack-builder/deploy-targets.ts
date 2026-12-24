/** Deploy targets the builder can generate for, and which generated files belong to each. */

export type TargetId = "compose" | "kubernetes" | "terraform";

export const TARGETS: { id: TargetId; label: string; deployTarget: string; description: string }[] =
	[
		{
			id: "compose",
			label: "Docker Compose",
			deployTarget: "local",
			description: "The Compose files, .env and generated config. Run with docker compose up -d.",
		},
		{
			id: "kubernetes",
			label: "Kubernetes",
			deployTarget: "kubernetes",
			description:
				"A Helm chart and install.sh, which turns .env into a Secret and installs the chart on any cluster.",
		},
		{
			id: "terraform",
			label: "Terraform",
			deployTarget: "terraform",
			description:
				"Terraform/OpenTofu for a server on Hetzner, DigitalOcean or Linode (booted with cloud-init), and a DigitalOcean Kubernetes cluster running the chart.",
		},
	];

/** The files to show for a target: what it adds, then the files every target shares. */
export function filesForTarget(files: Record<string, string>, target: TargetId): string[] {
	const paths = Object.keys(files);
	const own =
		target === "kubernetes"
			? paths.filter((p) => p.startsWith("kubernetes/"))
			: target === "terraform"
				? paths.filter((p) => p.startsWith("terraform/") || p === "cloud-init.yml")
				: paths.filter((p) => /^docker-compose(\.[a-z-]+)?\.yml$/.test(p));
	const shared = paths.filter((p) => p === ".env.example" || p === ".env");
	const byDepth = (a: string, b: string) =>
		a.split("/").length - b.split("/").length || a.localeCompare(b);
	return [...own.sort(byDepth), ...shared.sort()];
}

/** The CLI command that generates the same stack for the target. */
export function targetCommand(
	input: { projectName: string; services: string[]; skillPacks?: string[]; vpsProvider?: string },
	target: TargetId,
): string {
	const parts = ["npx create-better-openclaw", input.projectName || "my-stack"];
	if (input.services.length) parts.push(`--services ${input.services.join(",")}`);
	if (input.skillPacks?.length) parts.push(`--skills ${input.skillPacks.join(",")}`);
	const deploy = TARGETS.find((t) => t.id === target)?.deployTarget;
	if (deploy && deploy !== "local") parts.push(`--deploy ${deploy}`);
	if (target === "terraform" && input.vpsProvider)
		parts.push(`--vps-provider ${input.vpsProvider}`);
	parts.push("--yes");
	return parts.join(" ");
}
