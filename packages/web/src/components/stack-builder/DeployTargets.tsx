"use client";

import JSZip from "jszip";
import { Download, FileCode2, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useStackBuilder } from "@/app/new/StackBuilderProvider";
import { generateStackComplete } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { CommandOutput } from "./CommandOutput";
import { filesForTarget, TARGETS, type TargetId, targetCommand } from "./deploy-targets";

const PROVIDERS = [
	{ id: "", label: "All providers" },
	{ id: "hetzner", label: "Hetzner" },
	{ id: "digitalocean", label: "DigitalOcean" },
	{ id: "linode", label: "Linode" },
] as const;

/**
 * Generate the stack for a deploy target (Compose, a Helm chart, Terraform) on the
 * server, browse the files it adds and download them. Secrets stay out of the
 * preview: `.env` is listed but not shown.
 */
export function DeployTargets() {
	const { generationInput } = useStackBuilder();
	const [target, setTarget] = useState<TargetId>("compose");
	const [provider, setProvider] = useState("");
	const [files, setFiles] = useState<Record<string, string> | null>(null);
	/** The request `files` came from, so a changed stack or target shows as stale. */
	const [generatedFor, setGeneratedFor] = useState<string | null>(null);
	const [generatedTarget, setGeneratedTarget] = useState<TargetId | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const request = useMemo(
		() => ({
			...generationInput,
			deployTarget: TARGETS.find((t) => t.id === target)?.deployTarget ?? "local",
			...(target === "terraform" && provider ? { vpsProvider: provider } : {}),
		}),
		[generationInput, target, provider],
	);
	const requestKey = JSON.stringify(request);
	// Files made for another target aren't shown as this one's; a changed stack only marks them stale.
	const sameTarget = generatedTarget === target;
	const stale = files !== null && sameTarget && generatedFor !== requestKey;
	const shown = useMemo(
		() => (files && sameTarget ? filesForTarget(files, target) : []),
		[files, sameTarget, target],
	);
	const current = selected && shown.includes(selected) ? selected : (shown[0] ?? null);

	const generate = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const result = await generateStackComplete(request);
			setFiles(result.files as Record<string, string>);
			setGeneratedFor(requestKey);
			setGeneratedTarget(target);
			setSelected(null);
		} catch (err) {
			setFiles(null);
			setError(err instanceof Error ? err.message : "Generation failed");
		} finally {
			setLoading(false);
		}
	}, [request, requestKey, target]);

	const download = useCallback(async () => {
		if (!files) return;
		const zip = new JSZip();
		const folder = zip.folder(request.projectName);
		for (const [path, content] of Object.entries(files)) folder?.file(path, content);
		const url = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
		const a = document.createElement("a");
		a.href = url;
		a.download = `${request.projectName}-${target}.zip`;
		a.click();
		URL.revokeObjectURL(url);
	}, [files, request.projectName, target]);

	const noServices = generationInput.services.length === 0;
	const info = TARGETS.find((t) => t.id === target);

	return (
		<div className="flex flex-col gap-3">
			<fieldset className="flex flex-wrap gap-2">
				<legend className="sr-only">Deploy target</legend>
				{TARGETS.map((t) => (
					<button
						key={t.id}
						type="button"
						aria-pressed={target === t.id}
						onClick={() => setTarget(t.id)}
						className={cn(
							"rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
							target === t.id
								? "border-primary bg-primary/15 text-primary"
								: "border-border bg-surface text-muted-foreground hover:text-foreground",
						)}
					>
						{t.label}
					</button>
				))}
			</fieldset>

			{info && <p className="text-xs text-muted-foreground">{info.description}</p>}

			{target === "terraform" && (
				<label className="flex items-center gap-2 text-xs text-muted-foreground">
					Provider
					<select
						value={provider}
						onChange={(e) => setProvider(e.target.value)}
						className="rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
					>
						{PROVIDERS.map((p) => (
							<option key={p.id} value={p.id}>
								{p.label}
							</option>
						))}
					</select>
				</label>
			)}

			<div className="flex flex-wrap items-center gap-2">
				<button
					type="button"
					onClick={generate}
					disabled={loading || noServices}
					className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity disabled:opacity-50"
				>
					{loading ? (
						<Loader2 className="h-3.5 w-3.5 animate-spin" />
					) : files ? (
						<RefreshCw className="h-3.5 w-3.5" />
					) : (
						<FileCode2 className="h-3.5 w-3.5" />
					)}
					{files && sameTarget ? "Regenerate" : "Generate files"}
				</button>
				<button
					type="button"
					onClick={download}
					disabled={!files || !sameTarget || stale}
					className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface disabled:opacity-50"
				>
					<Download className="h-3.5 w-3.5" />
					Download .zip
				</button>
				{noServices && (
					<span className="text-xs text-muted-foreground">Add services to generate.</span>
				)}
				{stale && !loading && (
					<span className="text-xs text-yellow-500">
						The stack or target changed since these files were generated.
					</span>
				)}
			</div>

			{error && (
				<p
					role="alert"
					className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-400"
				>
					{error}
				</p>
			)}

			{files && shown.length > 0 && (
				<div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-surface dark:bg-[#0D1117]">
					<div className="flex max-h-32 flex-wrap gap-1 overflow-auto border-b border-border p-2">
						{shown.map((f) => (
							<button
								key={f}
								type="button"
								aria-pressed={current === f}
								onClick={() => setSelected(f)}
								className={cn(
									"rounded px-2 py-1 font-mono text-[11px] transition-colors",
									current === f
										? "bg-accent/15 text-accent"
										: "text-muted-foreground hover:bg-surface/60 hover:text-foreground",
								)}
							>
								{f}
							</button>
						))}
					</div>
					<div className="max-h-[400px] overflow-auto p-4">
						<pre className="whitespace-pre font-mono text-xs leading-relaxed text-foreground/80">
							{current === ".env"
								? "# Generated secrets: in the download, not shown here."
								: current
									? files[current]
									: ""}
						</pre>
					</div>
				</div>
			)}

			<CommandOutput command={targetCommand(request, target)} />
		</div>
	);
}
