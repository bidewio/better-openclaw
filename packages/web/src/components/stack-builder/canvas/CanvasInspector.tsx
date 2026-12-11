"use client";

import type { ResolverOutput } from "@better-openclaw/core/types";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { PreviewPanel } from "@/components/stack-builder/PreviewPanel";
import { cn } from "@/lib/utils";
import type { CanvasNode } from "./graph";

interface Props {
	node: CanvasNode | null;
	nameOf: (id: string) => string;
	frameworks: { id: string; name: string }[];
	primaryFramework: string;
	onPrimaryFramework: (id: string) => void;
	onRemove: (id: string) => void;
	onSelect: (id: string) => void;
	resolverOutput: ResolverOutput | null;
	composeYaml: string;
	projectName: string;
	selectedServiceIds: string[];
}

export function CanvasInspector(p: Props) {
	const [tab, setTab] = useState<"details" | "output">("details");
	return (
		<aside
			className="flex h-full w-[380px] shrink-0 flex-col border-l border-border bg-background"
			aria-label="Inspector"
		>
			<div className="flex border-b border-border" role="tablist">
				{(["details", "output"] as const).map((t) => (
					<button
						key={t}
						type="button"
						role="tab"
						aria-selected={tab === t}
						onClick={() => setTab(t)}
						className={cn(
							"flex-1 py-2.5 text-sm capitalize transition-colors",
							tab === t
								? "border-b-2 border-primary font-medium text-foreground"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{t === "details" ? "Details" : "Output"}
					</button>
				))}
			</div>
			<div className="flex-1 overflow-y-auto p-4">
				{tab === "output" ? (
					<PreviewPanel
						composeYaml={p.composeYaml}
						resolverOutput={p.resolverOutput}
						projectName={p.projectName}
						selectedServiceIds={p.selectedServiceIds}
					/>
				) : (
					<Details {...p} />
				)}
			</div>
		</aside>
	);
}

function Details({
	node,
	nameOf,
	frameworks,
	primaryFramework,
	onPrimaryFramework,
	onRemove,
	onSelect,
	resolverOutput,
}: Props) {
	if (!node) {
		const services = resolverOutput?.services.length ?? 0;
		return (
			<div className="space-y-4 text-sm">
				<div>
					<h2 className="text-base font-semibold text-foreground">Your stack</h2>
					<p className="mt-1 text-muted-foreground">
						{services === 0
							? "Empty for now. Drag services in from the left, or start from a preset."
							: `${services} service${services === 1 ? "" : "s"}, about ${Math.round((resolverOutput?.estimatedMemoryMB ?? 0) / 102.4) / 10} GB of memory.`}
					</p>
				</div>
				{(resolverOutput?.warnings.length ?? 0) > 0 && (
					<ul className="space-y-1.5">
						{resolverOutput?.warnings.map((w) => (
							<li
								key={w.message}
								className="rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[13px] text-amber-800 dark:text-amber-300"
							>
								{w.message}
							</li>
						))}
					</ul>
				)}
				<p className="text-muted-foreground">
					Select a box to see what it does, why it's there, and its ports.
				</p>
			</div>
		);
	}

	if (node.kind === "agent") {
		return (
			<div className="space-y-4 text-sm">
				<div>
					<h2 className="text-base font-semibold text-foreground">{node.name}</h2>
					<p className="mt-1 text-muted-foreground">
						{node.companion
							? "A companion agent running next to the primary one."
							: "The agent every service is wired to."}
					</p>
				</div>
				{!node.companion && (
					<label className="block">
						<span className="text-[13px] font-medium text-foreground">Agent framework</span>
						<select
							value={primaryFramework}
							onChange={(e) => onPrimaryFramework(e.target.value)}
							className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
						>
							{frameworks.map((f) => (
								<option key={f.id} value={f.id}>
									{f.name}
								</option>
							))}
						</select>
					</label>
				)}
			</div>
		);
	}

	return (
		<div className="space-y-4 text-sm">
			<div>
				<div className="flex items-start gap-2">
					<span className="text-xl leading-none" aria-hidden>
						{node.icon}
					</span>
					<div className="min-w-0">
						<h2 className="text-base font-semibold text-foreground">{node.name}</h2>
						<div className="text-[12px] text-muted-foreground">
							{node.category} · {node.zone}
						</div>
					</div>
				</div>
				<p className="mt-2 text-muted-foreground">{node.description}</p>
			</div>

			{!node.chosen && (
				<div className="rounded-md border border-dashed border-muted-foreground/40 px-3 py-2 text-[13px] text-muted-foreground">
					Added because{" "}
					{node.requiredBy.map((id, i) => (
						<span key={id}>
							{i > 0 && ", "}
							<button
								type="button"
								onClick={() => onSelect(id)}
								className="font-medium text-foreground underline-offset-2 hover:underline"
							>
								{nameOf(id)}
							</button>
						</span>
					))}{" "}
					{node.requiredBy.length > 1 ? "need" : "needs"} it. Remove{" "}
					{node.requiredBy.length > 1 ? "them" : "it"} to remove this.
				</div>
			)}

			{node.badges.filter((b) => b.id !== "auto").length > 0 && (
				<ul className="space-y-1.5">
					{node.badges
						.filter((b) => b.id !== "auto")
						.map((b) => (
							<li
								key={b.id}
								className={cn(
									"rounded-md px-2.5 py-1.5 text-[13px]",
									b.tone === "warning"
										? "bg-amber-500/10 text-amber-800 dark:text-amber-300"
										: "bg-muted text-muted-foreground",
								)}
							>
								<span className="font-medium">{b.label}</span>: {b.detail}
							</li>
						))}
				</ul>
			)}

			{node.ports.length > 0 && (
				<div>
					<h3 className="mb-1 text-[13px] font-medium text-foreground">Ports</h3>
					<ul className="space-y-0.5 text-[13px] text-muted-foreground">
						{node.ports.map((port) => (
							<li key={port.container}>
								<span className="font-mono text-foreground">{port.container}</span>
								{port.description ? ` · ${port.description}` : ""}
								{port.exposed ? " · published" : " · inside the stack only"}
							</li>
						))}
					</ul>
				</div>
			)}

			{node.memoryMB ? (
				<p className="text-[13px] text-muted-foreground">
					Needs at least {node.memoryMB} MB of memory.
				</p>
			) : null}

			{node.chosen && (
				<button
					type="button"
					onClick={() => onRemove(node.id)}
					className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-[13px] text-muted-foreground hover:border-destructive/50 hover:text-destructive"
				>
					<Trash2 className="h-3.5 w-3.5" /> Remove {node.name}
				</button>
			)}
		</div>
	);
}
