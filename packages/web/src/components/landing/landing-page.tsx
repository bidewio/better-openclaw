import Link from "next/link";
import { GithubIcon } from "@/components/icons/github-icon";
import { ContainerBay } from "./container-bay";
import { CopyCommand } from "./copy-command";
import { type Destination, Destinations } from "./destinations";
import { stack } from "./stack-data";
import "./landing.css";

const GITHUB_URL = "https://github.com/bidewio/better-openclaw";
const CLI = "npx create-better-openclaw";

async function getStars(): Promise<number | null> {
	try {
		const res = await fetch("https://api.github.com/repos/bidewio/better-openclaw", {
			headers: { Accept: "application/vnd.github+json" },
			next: { revalidate: 3600 },
		});
		if (!res.ok) return null;
		const body = (await res.json()) as { stargazers_count?: number };
		return typeof body.stargazers_count === "number" ? body.stargazers_count : null;
	} catch {
		return null;
	}
}

const COMPARISON = [
	{
		work: "Adding a service",
		prompting: "Ask your agent, review what it wrote, pay for the tokens.",
		boc: `Pick it from ${stack.counts.services} tested service definitions.`,
	},
	{
		work: "Wiring it together",
		prompting: "Ports, variables and networks fixed by hand.",
		boc: "Dependencies added, conflicts and port clashes caught.",
	},
	{
		work: "Locking it down",
		prompting: "Whatever you remember to ask for.",
		boc: "Containers drop privileges and every stack gets its own secrets.",
	},
	{
		work: "Doing it again",
		prompting: "A slightly different result every time.",
		boc: "The same choices give the same configuration and the same pinned images.",
	},
	{
		work: "Knowing it works",
		prompting: "You find out when something breaks.",
		boc: "Checked before a file is written, with health checks built in.",
	},
];

const CHECKS = [
	{
		title: "Dependencies",
		text: "Anything a service needs is added; services that conflict are refused.",
	},
	{
		title: "Ports",
		text: "Two services can't claim the same port, on the stack or on your machine.",
	},
	{
		title: "Hardening",
		text: "Containers drop Linux capabilities and can't gain new privileges, except the few that need them on first boot.",
	},
	{
		title: "Output",
		text: "Config is validated before it's written, and snapshot tests guard the generator.",
	},
];

const DESTINATIONS: Destination[] = [
	{
		id: "local",
		label: "Your machine",
		detail: "Docker Compose on your laptop or workstation.",
		flags: "",
	},
	{
		id: "vps",
		label: "A VPS",
		detail:
			"Provisioning scripts for Hetzner, DigitalOcean, Linode or any server you reach over SSH.",
		flags: " --deploy vps --vps-provider hetzner",
	},
	{
		id: "sandbox",
		label: "A sandbox",
		detail: `Launchers for ${stack.counts.sandboxes} sandbox platforms, including E2B, Daytona, Modal and Vercel.`,
		flags: " --deploy sandbox --sandbox-provider e2b",
	},
	{
		id: "bare-metal",
		label: "Bare metal",
		detail: "Redis, PostgreSQL and Qdrant run natively on Linux; everything else stays in Docker.",
		flags: " --deployment-type bare-metal",
	},
];

/** The packing list: the real generated files, grouped the way they land on disk. */
function packingList(files: string[]) {
	const count = (test: (f: string) => boolean) => files.filter(test).length;
	return [
		{ name: "docker-compose.yml", note: "every service, wired and hardened" },
		{ name: ".env", note: "generated secrets, unique to this stack" },
		{ name: "openclaw/config/openclaw.json", note: "your agent's configuration" },
		{
			name: "openclaw/workspace/skills/",
			note: `${count((f) => f.endsWith("/SKILL.md"))} skills matched to the services`,
		},
		{
			name: "scripts/",
			note: `${count((f) => f.startsWith("scripts/"))} start, stop, backup and health scripts`,
		},
		{ name: "stack-manifest.json", note: "what was packed, for the next rebuild" },
	];
}

function StarIcon() {
	return (
		<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
			<path
				fill="currentColor"
				d="M8 1.2l2 4.3 4.7.5-3.5 3.2 1 4.6L8 11.5 3.8 13.8l1-4.6L1.3 6l4.7-.5z"
			/>
		</svg>
	);
}

export async function LandingPage() {
	const stars = await getStars();
	const list = packingList(stack.files);

	return (
		<div className="yard">
			<a className="skip" href="#main">
				Skip to content
			</a>
			<header className="nav">
				<div className="wrap nav-inner">
					<Link href="/" className="wordmark" translate="no">
						better-openclaw
					</Link>
					<nav className="nav-links" aria-label="Main">
						<a href="#how-it-works">How it works</a>
						<a href="#checks">Checks</a>
						<Link href="/docs">Docs</Link>
						<a href={GITHUB_URL} className="nav-stars">
							<GithubIcon width={16} height={16} />
							{stars === null ? "GitHub" : <span>{stars}</span>}
							{stars === null ? null : <StarIcon />}
						</a>
					</nav>
				</div>
			</header>

			<main id="main">
				<section className="hero" aria-labelledby="hero-title">
					<div className="wrap hero-grid">
						<div className="hero-copy">
							<h1 id="hero-title" className="stencil hero-title">
								<span>Build your agent stack.</span>
								<span className="signal">Ship it anywhere.</span>
								<span>Get the same stack.</span>
							</h1>
							<p className="lede">
								Hosting tools get OpenClaw, Hermes or Claude Code running. Adding services, wiring
								them up and locking them down still costs tokens, every time.{" "}
								<strong>
									<span className="nobreak" translate="no">
										better-openclaw
									</span>{" "}
									packs the whole stack to one standard
								</strong>
								, so the same choices give you the same configuration.
							</p>
							<div className="actions">
								<Link href="/new" className="btn btn-signal">
									Open the stack builder
								</Link>
								<CopyCommand command={CLI} />
							</div>
						</div>
						<ContainerBay
							plate={stack.plate}
							containers={stack.containers}
							hash={stack.composeHash}
							presetName={stack.presetName}
							memoryGB={stack.memoryGB}
						/>
					</div>
				</section>

				<section className="section sheet-section" aria-labelledby="work-title">
					<div className="wrap">
						<div className="sheet">
							<div className="sheet-head">
								<h2 id="work-title" className="stencil">
									The services around your agent
								</h2>
								<p>
									Getting an agent running is solved. Adding, wiring and securing what it needs is
									where the tokens go.
								</p>
							</div>
							<table className="ledger">
								<thead>
									<tr>
										<th scope="col">The job</th>
										<th scope="col">Prompting your agent</th>
										<th scope="col">With better-openclaw</th>
									</tr>
								</thead>
								<tbody>
									{COMPARISON.map((row) => (
										<tr key={row.work}>
											<th scope="row">{row.work}</th>
											<td data-label="Prompting your agent">{row.prompting}</td>
											<td data-label="With better-openclaw">{row.boc}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				</section>

				<section id="how-it-works" className="section" aria-labelledby="how-title">
					<div className="wrap split">
						<div>
							<h2 id="how-title" className="stencil">
								Three steps from choices to a running stack
							</h2>
							<ol className="steps">
								<li>
									<h3>Choose the services</h3>
									<p>
										Pick an agent and its services, or start from one of {stack.counts.presets}{" "}
										presets, in the builder, the CLI, the API or over MCP.
									</p>
								</li>
								<li>
									<h3>Generate the files</h3>
									<p>Every file the stack needs is written and checked in one go.</p>
								</li>
								<li>
									<h3>Deploy the stack</h3>
									<p>Start it, or run the same command again for another copy.</p>
								</li>
							</ol>
						</div>
						<div className="placard">
							<h3 className="placard-title">
								Packing list. <span>{stack.files.length} files in the researcher stack.</span>
							</h3>
							<ul>
								{list.map((f) => (
									<li key={f.name}>
										<code translate="no">{f.name}</code>
										<span>{f.note}</span>
									</li>
								))}
							</ul>
						</div>
					</div>
				</section>

				<section id="checks" className="section" aria-labelledby="checks-title">
					<div className="wrap">
						<h2 id="checks-title" className="stencil">
							Four checks on every stack
						</h2>
						<p className="section-lede">
							A broken combination fails on your screen, not on the server. Run{" "}
							<code>create-better-openclaw validate</code> to repeat them on a stack you already
							have.
						</p>
						<div className="sheet record">
							<p className="record-head">
								Inspection record for the {stack.presetName.toLowerCase()} stack
								<span translate="no">docker-compose.yml {stack.composeHash.slice(0, 12)}</span>
							</p>
							<ol className="record-rows">
								{CHECKS.map((c, i) => (
									<li key={c.title}>
										{/* Seal numbers are cut from the real compose hash, so they change when the stack does. */}
										<span className="record-seal" translate="no">
											Seal {stack.composeHash.slice(i * 6, i * 6 + 6).toUpperCase()}
										</span>
										<div>
											<h3>{c.title}</h3>
											<p>{c.text}</p>
										</div>
										<span className="stamp">Passed</span>
									</li>
								))}
							</ol>
						</div>
					</div>
				</section>

				<section className="section close" aria-labelledby="close-title">
					<span className="rod-handle" aria-hidden="true" />
					<span className="rod-handle" aria-hidden="true" />
					<div className="wrap split close-split">
						<div>
							<h2 id="close-title" className="stencil close-title">
								Pack your first stack
							</h2>
							<p className="section-lede">
								{stack.counts.services} services, {stack.counts.presets} presets and{" "}
								{stack.counts.skillPacks} skill packs for {stack.frameworks.join(", ")}. Open source
								under AGPL-3.0.
							</p>
							<div className="actions">
								<Link href="/new" className="btn btn-signal">
									Open the stack builder
								</Link>
								<CopyCommand command={CLI} />
							</div>
						</div>
						<div>
							<h3 className="dest-title">Pick where it lands.</h3>
							<p className="dest-note">The stack stays the same; only the launcher changes.</p>
							<Destinations destinations={DESTINATIONS} />
						</div>
					</div>
				</section>
			</main>

			<footer className="foot">
				<div className="wrap foot-inner">
					<span className="wordmark wordmark--small" translate="no">
						better-openclaw
					</span>
					<nav aria-label="Footer">
						<Link href="/docs">Docs</Link>
						<a href={GITHUB_URL}>GitHub</a>
						<Link href="/changelog">Changelog</Link>
						<Link href="/roadmap">Roadmap</Link>
						<Link href="/cloud">Hosted with Clawexa</Link>
						<Link href="/privacy">Privacy</Link>
						<Link href="/terms">Terms</Link>
					</nav>
				</div>
			</footer>
		</div>
	);
}
