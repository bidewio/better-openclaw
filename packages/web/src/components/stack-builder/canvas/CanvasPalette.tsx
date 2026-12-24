"use client";

import type { ServiceDefinition } from "@better-openclaw/core/types";
import { SERVICE_CATEGORIES } from "@better-openclaw/core/types";
import { Check, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

export const DRAG_TYPE = "application/x-boc-service";

interface Props {
	services: ServiceDefinition[];
	inStack: Set<string>;
	presets: { id: string; name: string }[];
	activePreset: string | null;
	onAdd: (id: string) => void;
	onPreset: (id: string) => void;
}

export function CanvasPalette({
	services,
	inStack,
	presets,
	activePreset,
	onAdd,
	onPreset,
}: Props) {
	const [query, setQuery] = useState("");
	const groups = useMemo(() => {
		const q = query.trim().toLowerCase();
		const match = (s: ServiceDefinition) =>
			!q ||
			s.name.toLowerCase().includes(q) ||
			s.id.includes(q) ||
			s.tags.some((t) => t.includes(q));
		return SERVICE_CATEGORIES.map((c) => ({
			category: c,
			items: services
				.filter((s) => s.category === c.id && match(s))
				.sort((a, b) => a.name.localeCompare(b.name)),
		})).filter((g) => g.items.length > 0);
	}, [services, query]);

	return (
		<aside
			className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-surface/40"
			aria-label="Services"
		>
			<div className="border-b border-border p-3">
				<label className="relative block">
					<span className="sr-only">Search services</span>
					<Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
					<input
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Search services"
						className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30"
					/>
				</label>
				<p className="mt-2 text-[11px] leading-4 text-muted-foreground">
					Drag a service onto the canvas, or press +.
				</p>
			</div>
			<div className="border-b border-border p-3">
				<div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
					Start from a preset
				</div>
				<div className="flex flex-wrap gap-1">
					{presets.map((p) => (
						<button
							key={p.id}
							type="button"
							onClick={() => onPreset(p.id)}
							className={cn(
								"rounded-full border px-2 py-0.5 text-[11px] transition-colors",
								activePreset === p.id
									? "border-primary/40 bg-primary/10 text-primary"
									: "border-border text-muted-foreground hover:border-primary/40 hover:text-primary",
							)}
						>
							{p.name}
						</button>
					))}
				</div>
			</div>
			<div className="flex-1 overflow-y-auto p-2">
				{groups.map((g) => (
					<section key={g.category.id} className="mb-3">
						<h3 className="px-1 pb-1 text-[11px] font-medium text-muted-foreground">
							{g.category.name}
						</h3>
						<ul>
							{g.items.map((s) => {
								const added = inStack.has(s.id);
								return (
									<li
										key={s.id}
										draggable={!added}
										onDragStart={(e) => {
											e.dataTransfer.setData(DRAG_TYPE, s.id);
											e.dataTransfer.effectAllowed = "copy";
										}}
										className={cn(
											"group flex items-center gap-2 rounded-md px-1.5 py-1 text-sm",
											added
												? "text-muted-foreground"
												: "cursor-grab hover:bg-muted active:cursor-grabbing",
										)}
										title={s.description}
									>
										<span aria-hidden className="w-5 text-center">
											{s.icon}
										</span>
										<span className="flex-1 truncate">{s.name}</span>
										{added ? (
											<Check className="h-3.5 w-3.5 text-primary" aria-label="In the stack" />
										) : (
											<button
												type="button"
												onClick={() => onAdd(s.id)}
												aria-label={`Add ${s.name}`}
												className="rounded p-0.5 text-muted-foreground opacity-60 hover:bg-primary/10 hover:text-primary group-hover:opacity-100 focus:opacity-100"
											>
												<Plus className="h-3.5 w-3.5" />
											</button>
										)}
									</li>
								);
							})}
						</ul>
					</section>
				))}
				{groups.length === 0 && (
					<p className="p-2 text-sm text-muted-foreground">No service matches “{query}”.</p>
				)}
			</div>
		</aside>
	);
}
