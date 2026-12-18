"use client";

import { Handle, type NodeProps, Position } from "@xyflow/react";
import { Bot } from "lucide-react";
import { memo } from "react";
import { cn } from "@/lib/utils";
import { type CanvasAgentNode, type CanvasServiceNode, NODE_WIDTH } from "./graph";

const ZONE_LABEL = { public: "public", internal: "internal", data: "data" } as const;

function handles() {
	return (
		<>
			<Handle type="target" position={Position.Top} className="!h-2 !w-2 !border-0 !bg-border" />
			{/* Drag from here to another box, or into empty space to see what it connects to. */}
			<Handle
				type="source"
				position={Position.Bottom}
				title="Drag to connect"
				className="!h-3 !w-3 !border-2 !border-background !bg-primary/70 transition-transform hover:!scale-125 hover:!bg-primary"
			/>
		</>
	);
}

export const ServiceNode = memo(function ServiceNode({ data, selected }: NodeProps) {
	const n = data as unknown as CanvasServiceNode;
	const warnings = n.badges.filter((b) => b.tone === "warning");
	return (
		<div
			style={{ width: NODE_WIDTH }}
			className={cn(
				"rounded-lg border bg-background px-3 py-2 text-left shadow-none transition-colors",
				n.chosen ? "border-border" : "border-dashed border-muted-foreground/40 bg-surface",
				selected && "border-primary ring-2 ring-primary/30",
			)}
			title={n.description}
		>
			{handles()}
			<div className="flex items-center gap-2">
				<span className="text-base leading-none" aria-hidden>
					{n.icon}
				</span>
				<span className="truncate text-sm font-semibold text-foreground">{n.name}</span>
			</div>
			<div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
				<span>{n.category}</span>
				<span aria-hidden>·</span>
				<span>{ZONE_LABEL[n.zone]}</span>
				{!n.chosen && (
					<span className="ml-auto rounded border border-dashed border-muted-foreground/40 px-1 leading-4">
						auto
					</span>
				)}
			</div>
			{warnings.length > 0 && (
				<div className="mt-1.5 flex flex-wrap gap-1">
					{warnings.slice(0, 2).map((b) => (
						<span
							key={b.id}
							title={b.detail}
							className="rounded bg-amber-500/10 px-1.5 text-[10.5px] leading-4 text-amber-700 dark:text-amber-400"
						>
							{b.label}
						</span>
					))}
					{warnings.length > 2 && (
						<span className="text-[10.5px] leading-4 text-muted-foreground">
							+{warnings.length - 2}
						</span>
					)}
				</div>
			)}
		</div>
	);
});

export const AgentNode = memo(function AgentNode({ data, selected }: NodeProps) {
	const n = data as unknown as CanvasAgentNode;
	return (
		<div
			style={{ width: NODE_WIDTH }}
			className={cn(
				"rounded-lg border-2 px-3 py-2.5",
				n.companion ? "border-primary/40 bg-primary/5" : "border-primary bg-primary/10",
				selected && "ring-2 ring-primary/40",
			)}
		>
			{handles()}
			<div className="flex items-center gap-2">
				<Bot className="h-4 w-4 text-primary" aria-hidden />
				<span className="truncate text-sm font-semibold text-foreground">{n.name}</span>
			</div>
			<div className="mt-1 text-[11px] text-muted-foreground">
				{n.companion ? "companion agent" : "agent"}
			</div>
		</div>
	);
});
