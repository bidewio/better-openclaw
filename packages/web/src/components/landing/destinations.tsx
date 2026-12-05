"use client";

import { type KeyboardEvent, useRef, useState } from "react";
import { CopyCommand } from "./copy-command";

const BASE = "npx create-better-openclaw research --preset researcher";

export interface Destination {
	id: string;
	label: string;
	detail: string;
	flags: string;
}

export function Destinations({ destinations }: { destinations: Destination[] }) {
	const [active, setActive] = useState(0);
	const tabs = useRef<Array<HTMLButtonElement | null>>([]);
	const current = destinations[active];

	function onKey(e: KeyboardEvent<HTMLDivElement>) {
		const step =
			e.key === "ArrowRight" || e.key === "ArrowDown"
				? 1
				: e.key === "ArrowLeft" || e.key === "ArrowUp"
					? -1
					: 0;
		if (!step) return;
		e.preventDefault();
		const next = (active + step + destinations.length) % destinations.length;
		setActive(next);
		tabs.current[next]?.focus();
	}

	return (
		<div className="dest">
			<div className="dest-tabs" role="tablist" aria-label="Where to deploy" onKeyDown={onKey}>
				{destinations.map((d, i) => (
					<button
						key={d.id}
						ref={(el) => {
							tabs.current[i] = el;
						}}
						type="button"
						role="tab"
						id={`dest-tab-${d.id}`}
						aria-selected={i === active}
						aria-controls="dest-panel"
						tabIndex={i === active ? 0 : -1}
						className="dest-tab"
						onClick={() => setActive(i)}
					>
						{d.label}
					</button>
				))}
			</div>
			<div
				className="dest-panel"
				id="dest-panel"
				role="tabpanel"
				aria-labelledby={`dest-tab-${current.id}`}
			>
				<p>{current.detail}</p>
				<CopyCommand command={`${BASE}${current.flags} --yes`} block />
			</div>
		</div>
	);
}
