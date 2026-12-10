import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import pc from "picocolors";
import { loadPolicy } from "./policy-cli.js";
import { readLock } from "./stack-record.js";

/** Trivy image used when the trivy CLI is not installed. Pinned. */
export const TRIVY_IMAGE = "aquasec/trivy:0.57.1";
export const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface ImageScan {
	service: string;
	image: string;
	counts: Record<Severity, number>;
	error?: string;
}

type Exec = (args: string[]) => string;

function trivyExec(): Exec {
	try {
		execFileSync("trivy", ["--version"], { stdio: "ignore" });
		return (args) =>
			execFileSync("trivy", args, {
				encoding: "utf8",
				maxBuffer: 256 * 1024 * 1024,
				stdio: ["ignore", "pipe", "pipe"],
			});
	} catch {
		return (args) =>
			execFileSync(
				"docker",
				[
					"run",
					"--rm",
					"-v",
					"/var/run/docker.sock:/var/run/docker.sock",
					"-v",
					"boc-trivy-cache:/root/.cache",
					"-v",
					`${process.cwd()}:/work`,
					"-w",
					"/work",
					TRIVY_IMAGE,
					...args,
				],
				{ encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
			);
	}
}

/** Count findings by severity from Trivy's JSON report. */
export function countSeverities(report: unknown): Record<Severity, number> {
	const counts: Record<Severity, number> = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
	const results =
		(report as { Results?: { Vulnerabilities?: { Severity?: string }[] }[] })?.Results ?? [];
	for (const r of results)
		for (const v of r.Vulnerabilities ?? []) {
			const s = (v.Severity ?? "").toUpperCase() as Severity;
			if (s in counts) counts[s]++;
		}
	return counts;
}

/** Findings above the accepted severity. */
export function exceeds(counts: Record<Severity, number>, maxAccepted: Severity): number {
	const limit = SEVERITIES.indexOf(maxAccepted);
	return SEVERITIES.slice(limit + 1).reduce((n, s) => n + counts[s], 0);
}

export function runScan(
	dirArg: string,
	opts: { failOn?: string; sbom?: boolean; policy?: string; json?: boolean; exec?: Exec },
): void {
	const dir = resolve(dirArg);
	const lock = readLock(dir);
	if (!lock) throw new Error(`No stack.lock.json in "${dir}".`);
	const policy = loadPolicy(dir, opts.policy);
	// --fail-on HIGH means HIGH and above fail, so the accepted maximum is the level below it.
	const failOn = opts.failOn?.toUpperCase() as Severity | undefined;
	const maxAccepted: Severity | "NONE" = failOn
		? ((SEVERITIES[SEVERITIES.indexOf(failOn) - 1] ?? "NONE") as Severity | "NONE")
		: (policy?.images.maxSeverity ?? "CRITICAL");
	const exec = opts.exec ?? trivyExec();
	const sbomDir = join(dir, ".boc/sbom");
	if (opts.sbom) mkdirSync(sbomDir, { recursive: true });

	const scans: ImageScan[] = [];
	for (const s of lock.services) {
		if (s.image.startsWith("build:")) continue;
		try {
			const report = JSON.parse(
				exec(["image", "--quiet", "--format", "json", "--scanners", "vuln", s.image]),
			);
			scans.push({ service: s.id, image: s.image, counts: countSeverities(report) });
			if (opts.sbom) {
				writeFileSync(
					join(sbomDir, `${s.id}.cdx.json`),
					exec(["image", "--quiet", "--format", "cyclonedx", s.image]),
				);
			}
		} catch (err) {
			scans.push({
				service: s.id,
				image: s.image,
				counts: { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 },
				error: err instanceof Error ? err.message.split("\n")[0] : String(err),
			});
		}
	}

	const blocking = scans.filter(
		(s) =>
			s.error ||
			(maxAccepted !== "NONE" && exceeds(s.counts, maxAccepted) > 0) ||
			(maxAccepted === "NONE" && Object.values(s.counts).some((n) => n > 0)),
	);
	const report = { stackHash: lock.stackHash, maxAccepted, scans, passed: blocking.length === 0 };
	mkdirSync(join(dir, ".boc"), { recursive: true });
	writeFileSync(join(dir, ".boc/scan.json"), `${JSON.stringify(report, null, 2)}\n`);

	if (opts.json) console.log(JSON.stringify(report, null, 2));
	else {
		console.log(pc.bold(`\nVulnerability scan (accepting up to ${maxAccepted})\n`));
		for (const s of scans) {
			const c = s.counts;
			const line = s.error
				? pc.red(`error: ${s.error}`)
				: `C ${c.CRITICAL}  H ${c.HIGH}  M ${c.MEDIUM}  L ${c.LOW}`;
			const mark = blocking.includes(s) ? pc.red("FAIL") : pc.green("pass");
			console.log(`  ${mark}  ${s.service.padEnd(22)} ${line}  ${pc.dim(s.image)}`);
		}
		if (opts.sbom) console.log(pc.dim(`\nSBOMs (CycloneDX) written to ${sbomDir}`));
		console.log(
			report.passed
				? pc.green("\nScan passed.\n")
				: pc.red(`\n${blocking.length} image(s) failed the scan.\n`),
		);
	}
	if (!report.passed) process.exit(1);
}
