"use client";

import { useEffect, useRef, useState } from "react";

function CopyIcon({ done }: { done: boolean }) {
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
			{done ? (
				<path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
			) : (
				<>
					<rect x="5.5" y="5.5" width="8" height="8" stroke="currentColor" strokeWidth="1.5" />
					<path d="M10.5 3.5v-1h-8v8h1" stroke="currentColor" strokeWidth="1.5" />
				</>
			)}
		</svg>
	);
}

/** A command the visitor copies. `block` sets it as a full-width code line instead of a button. */
export function CopyCommand({ command, block = false }: { command: string; block?: boolean }) {
	const [copied, setCopied] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);

	async function copy() {
		try {
			await navigator.clipboard.writeText(command);
			setCopied(true);
			clearTimeout(timer.current);
			timer.current = setTimeout(() => setCopied(false), 1800);
		} catch {
			// Clipboard blocked (insecure context or permissions): the command stays selectable.
		}
	}

	return (
		<div className={block ? "cmd cmd--block" : "cmd"}>
			<code translate="no">{command}</code>
			<button
				type="button"
				className="cmd-copy"
				onClick={copy}
				aria-label={copied ? "Copied" : `Copy ${command}`}
			>
				<CopyIcon done={copied} />
				<span aria-hidden="true">{copied ? "Copied" : "Copy"}</span>
			</button>
			<span className="sr-only" aria-live="polite">
				{copied ? "Command copied" : ""}
			</span>
		</div>
	);
}
