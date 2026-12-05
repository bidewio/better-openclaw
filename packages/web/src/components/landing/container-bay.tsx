"use client";

import { type CSSProperties, useState } from "react";
import type { Container } from "./stack-data";

/* Real container paint colours; light ones take dark stencil. */
const PAINT = [
	{ bg: "#a6452f", ink: "light" },
	{ bg: "#5c656c", ink: "light" },
	{ bg: "#2b5e8c", ink: "light" },
	{ bg: "#8e3b2b", ink: "light" },
	{ bg: "#dcd8cc", ink: "dark" },
	{ bg: "#5e6b3a", ink: "light" },
	{ bg: "#e88f4c", ink: "dark" },
	{ bg: "#3d6b63", ink: "light" },
	{ bg: "#b8b2a3", ink: "dark" },
] as const;

const GATEWAY: Container = {
	id: "openclaw-gateway",
	name: "OpenClaw gateway",
	port: 18789,
	role: "your agent",
};

/** Bottom-up rows: the gateway as the base, pairs above it, then a row of three, then pairs. */
function stackRows(containers: Container[]): Container[][] {
	const rows: Container[][] = [[GATEWAY]];
	const rest = [...containers];
	const shape = [2, 2, 3, 2, 3];
	for (const size of shape) {
		if (!rest.length) break;
		rows.push(rest.splice(0, size));
	}
	while (rest.length) rows.push(rest.splice(0, 3));
	return rows;
}

export function ContainerBay({
	containers,
	hash,
	presetName,
	memoryGB,
	plate,
}: {
	plate: { owner: string; serial: string; check: number };
	containers: Container[];
	hash: string;
	presetName: string;
	memoryGB: number;
}) {
	const rows = stackRows(containers);
	const [run, setRun] = useState(0);
	let order = 0;

	return (
		<div className="bay">
			<ol
				className="bay-yard"
				key={run}
				aria-label={`${presetName} preset, ${containers.length + 1} containers`}
			>
				{rows.map((row, r) => (
					<li
						key={row.map((c) => c.id).join("-")}
						className="bay-row"
						style={{ "--cols": row.length } as CSSProperties}
					>
						{row.map((c) => {
							const paint =
								c.id === GATEWAY.id ? { bg: "#e88f4c", ink: "dark" } : PAINT[order % PAINT.length];
							const style = { "--paint": paint.bg, "--n": order, "--r": r } as CSSProperties;
							order++;
							return (
								<div key={c.id} className="box" data-ink={paint.ink} style={style}>
									<b translate="no">{c.name}</b>
									{c.id === GATEWAY.id ? (
										<span className="box-plate" translate="no">
											{plate.owner} {plate.serial} <span>{plate.check}</span>
										</span>
									) : null}
									<span>
										{c.port ? <span className="box-port">:{c.port}</span> : null}
										{c.role}
									</span>
								</div>
							);
						})}
					</li>
				))}
			</ol>
			<div className="bay-ground" aria-hidden="true" />
			<div className="bay-foot">
				<p>
					<span className="nobreak">
						The {presetName.toLowerCase()} preset: {containers.length + 1} containers,
					</span>{" "}
					<span className="nobreak">about {memoryGB} GB of memory.</span>
					<br />
					<span className="bay-hash">
						docker-compose.yml sha256{" "}
						<code title={hash} translate="no">{`${hash.slice(0, 12)}…${hash.slice(-6)}`}</code>
					</span>
				</p>
				<button type="button" className="bay-again" onClick={() => setRun((n) => n + 1)}>
					Stack it again
				</button>
			</div>
		</div>
	);
}
