"use client";

import { getAllFrameworks } from "@better-openclaw/core/frameworks/registry";
import {
	Background,
	Controls,
	type Edge,
	MarkerType,
	type Node,
	ReactFlow,
	ReactFlowProvider,
	useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useTheme } from "next-themes";
import { type DragEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useStackBuilder } from "@/app/new/StackBuilderProvider";
import { CanvasInspector } from "./CanvasInspector";
import { CanvasPalette, DRAG_TYPE } from "./CanvasPalette";
import { buildCanvasGraph, type CanvasNode } from "./graph";
import { AgentNode, ServiceNode } from "./ServiceNode";

const nodeTypes = { service: ServiceNode, agent: AgentNode };

export function StackFlowCanvas() {
	return (
		<ReactFlowProvider>
			<FlowInner />
		</ReactFlowProvider>
	);
}

function FlowInner() {
	const sb = useStackBuilder();
	const { resolvedTheme } = useTheme();
	// The theme is only known in the browser: render light first, as the server does.
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);
	const flow = useReactFlow();
	const frameworks = useMemo(() => getAllFrameworks().map((f) => ({ id: f.id, name: f.name })), []);
	const graph = useMemo(() => {
		const fwName = (id: string) => frameworks.find((f) => f.id === id)?.name ?? id;
		return buildCanvasGraph({
			resolverOutput: sb.resolverOutput,
			chosen: sb.selectedServices,
			primaryFramework: {
				id: sb.selectedPrimaryFramework,
				name: fwName(sb.selectedPrimaryFramework),
			},
			companions: [...sb.selectedCompanionFrameworks].map((id) => ({ id, name: fwName(id) })),
		});
	}, [
		sb.resolverOutput,
		sb.selectedServices,
		sb.selectedPrimaryFramework,
		sb.selectedCompanionFrameworks,
		frameworks,
	]);

	// Positions the user dragged to (or dropped at) win over the computed layout.
	const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
	const [selectedId, setSelectedId] = useState<string | null>(null);

	const nodes: Node[] = useMemo(
		() =>
			graph.nodes.map((n) => ({
				id: n.id,
				type: n.kind,
				position: moved[n.id] ?? graph.positions[n.id] ?? { x: 0, y: 0 },
				data: n as unknown as Record<string, unknown>,
				selected: n.id === selectedId,
				deletable: n.kind === "service" && n.chosen,
			})),
		[graph, moved, selectedId],
	);
	const edges: Edge[] = useMemo(
		() =>
			graph.edges.map((e) => ({
				id: e.id,
				source: e.source,
				target: e.target,
				type: "smoothstep",
				animated: false,
				style:
					e.kind === "uses"
						? { strokeDasharray: "4 4", strokeWidth: 1, stroke: "var(--color-muted-foreground)" }
						: { strokeWidth: 1.25, stroke: "var(--color-primary)" },
				markerEnd:
					e.kind === "needs"
						? { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--color-primary)" }
						: undefined,
			})),
		[graph],
	);

	// Fit the view when the set of nodes changes (preset, add, remove), not on drags.
	const nodeKey = graph.nodes.map((n) => n.id).join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: refit only when membership changes
	useEffect(() => {
		const t = setTimeout(() => flow.fitView({ padding: 0.2, duration: 250, maxZoom: 1.1 }), 30);
		return () => clearTimeout(t);
	}, [nodeKey]);

	const add = useCallback(
		(id: string) => {
			if (!sb.selectedServices.has(id) && !sb.resolvedServiceIds.has(id)) sb.handleToggle(id);
			setSelectedId(id);
		},
		[sb],
	);
	const remove = useCallback(
		(id: string) => {
			if (sb.selectedServices.has(id)) sb.handleToggle(id);
			setSelectedId(null);
		},
		[sb],
	);

	const onDrop = useCallback(
		(e: DragEvent) => {
			e.preventDefault();
			const id = e.dataTransfer.getData(DRAG_TYPE);
			if (!id) return;
			const at = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
			setMoved((m) => ({ ...m, [id]: { x: at.x - 100, y: at.y - 24 } }));
			add(id);
		},
		[flow, add],
	);

	const byId = useMemo(
		() => new Map<string, CanvasNode>(graph.nodes.map((n) => [n.id, n])),
		[graph],
	);
	const selected = selectedId ? (byId.get(selectedId) ?? null) : null;

	return (
		<div className="flex h-[calc(100vh-57px-41px)] w-full">
			<CanvasPalette
				services={sb.allServices}
				inStack={sb.resolvedServiceIds}
				presets={sb.allPresets.map((p) => ({ id: p.id, name: p.name }))}
				activePreset={sb.activePreset}
				onAdd={add}
				onPreset={(id) => {
					setMoved({});
					setSelectedId(null);
					sb.handlePreset(id);
				}}
			/>
			<section
				className="relative flex-1"
				aria-label="Stack canvas"
				onDragOver={(e) => {
					if (e.dataTransfer.types.includes(DRAG_TYPE)) {
						e.preventDefault();
						e.dataTransfer.dropEffect = "copy";
					}
				}}
				onDrop={onDrop}
			>
				<ReactFlow
					nodes={nodes}
					edges={edges}
					nodeTypes={nodeTypes}
					colorMode={mounted && resolvedTheme === "dark" ? "dark" : "light"}
					onNodeClick={(_, n) => setSelectedId(n.id)}
					onPaneClick={() => setSelectedId(null)}
					onNodeDragStop={(_, n) => setMoved((m) => ({ ...m, [n.id]: n.position }))}
					onNodesDelete={(ns) => {
						for (const n of ns) remove(n.id);
					}}
					nodesConnectable={false}
					deleteKeyCode={["Backspace", "Delete"]}
					minZoom={0.2}
					proOptions={{ hideAttribution: false }}
				>
					<Background gap={24} size={1} />
					<Controls showInteractive={false} position="bottom-right" />
				</ReactFlow>
				{graph.nodes.length <= 1 && (
					<div className="pointer-events-none absolute inset-x-0 top-1/3 mx-auto max-w-sm text-center text-sm text-muted-foreground">
						Drag services here from the left. Dependencies they need are added for you, shown
						dashed.
					</div>
				)}
				<Legend />
			</section>
			<CanvasInspector
				node={selected}
				nameOf={(id) => byId.get(id)?.name ?? id}
				frameworks={frameworks}
				primaryFramework={sb.selectedPrimaryFramework}
				onPrimaryFramework={(id) =>
					sb.setSelectedPrimaryFramework(id as typeof sb.selectedPrimaryFramework)
				}
				onRemove={remove}
				onSelect={setSelectedId}
				resolverOutput={sb.resolverOutput}
				composeYaml={sb.composeYaml}
				projectName={sb.projectName}
				selectedServiceIds={Array.from(sb.selectedServices)}
			/>
		</div>
	);
}

function Legend() {
	return (
		<div className="pointer-events-none absolute left-3 top-3 rounded-md border border-border bg-background/90 px-2.5 py-1.5 text-[11px] text-muted-foreground">
			<div className="flex items-center gap-2">
				<svg width="22" height="6" aria-hidden>
					<line x1="0" y1="3" x2="22" y2="3" stroke="var(--color-primary)" strokeWidth="1.5" />
				</svg>
				needs
			</div>
			<div className="flex items-center gap-2">
				<svg width="22" height="6" aria-hidden>
					<line
						x1="0"
						y1="3"
						x2="22"
						y2="3"
						stroke="var(--color-muted-foreground)"
						strokeDasharray="4 4"
					/>
				</svg>
				agent uses
			</div>
			<div className="flex items-center gap-2">
				<span
					className="inline-block h-2.5 w-[22px] rounded-sm border border-dashed border-muted-foreground/50"
					aria-hidden
				/>
				added for a dependency
			</div>
		</div>
	);
}
