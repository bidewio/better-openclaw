"use client";

import type { ServiceDefinition } from "@better-openclaw/core/types";
import { Check, Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import type { ConnectionOption } from "./connections";

/**
 * Opened by dragging from a service's handle into empty space: what the
 * service can connect to, from its own definition. Picking one adds it.
 */
export function ConnectMenu({
	at,
	source,
	options,
	onAdd,
	onClose,
}: {
	at: { x: number; y: number };
	source: ServiceDefinition;
	options: ConnectionOption[];
	onAdd: (id: string) => void;
	onClose: () => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const needs = options.filter((o) => o.relation === "needs");
	const worksWith = options.filter((o) => o.relation === "works-with");
	// Keep the menu on screen.
	const left = Math.min(at.x, (typeof window === "undefined" ? 1200 : window.innerWidth) - 300);
	const top = Math.min(at.y, (typeof window === "undefined" ? 800 : window.innerHeight) - 340);

	return (
		<div
			ref={ref}
			role="dialog"
			aria-label={`Connect ${source.name}`}
			style={{ left, top }}
			className="fixed z-50 max-h-80 w-72 overflow-y-auto rounded-lg border border-border bg-background p-2 text-sm shadow-lg"
		>
			<p className="px-2 pb-1 pt-0.5 text-xs text-muted-foreground">Connect {source.name} to</p>
			{options.length === 0 && (
				<p className="px-2 py-2 text-xs text-muted-foreground">
					{source.name} declares no integrations in the catalog.
				</p>
			)}
			{worksWith.length > 0 && <Group title="Works with" items={worksWith} onAdd={onAdd} />}
			{needs.length > 0 && <Group title="Needs (added for it)" items={needs} onAdd={onAdd} />}
		</div>
	);
}

function Group({
	title,
	items,
	onAdd,
}: {
	title: string;
	items: ConnectionOption[];
	onAdd: (id: string) => void;
}) {
	return (
		<div className="py-1">
			<p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">{title}</p>
			<ul>
				{items.map((o) => (
					<li key={o.def.id}>
						<button
							type="button"
							disabled={o.present || !!o.blocked}
							onClick={() => onAdd(o.def.id)}
							title={o.blocked ?? o.def.description}
							className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface focus-visible:bg-surface focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
						>
							<span aria-hidden className="mt-0.5 w-4 text-center">
								{o.def.icon}
							</span>
							<span className="min-w-0 flex-1">
								<span className="block truncate text-foreground">{o.def.name}</span>
								{o.blocked && (
									<span className="block text-[11px] text-yellow-600 dark:text-yellow-400">
										Can't add: {o.blocked}
									</span>
								)}
							</span>
							{o.present ? (
								<Check
									aria-label="in the stack"
									className="mt-0.5 h-3.5 w-3.5 text-muted-foreground"
								/>
							) : (
								!o.blocked && <Plus aria-label="add" className="mt-0.5 h-3.5 w-3.5 text-primary" />
							)}
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}
