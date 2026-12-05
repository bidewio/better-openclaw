#!/usr/bin/env node
/**
 * Resolve container image tags against their registries.
 *
 *   node scripts/pin-images.mjs --resolve   floating tags -> the version tag with the same digest
 *   node scripts/pin-images.mjs --check     pinned tags   -> newer stable versions, if any
 *
 * Reads service definitions from the built core (`pnpm --filter @better-openclaw/core build`).
 * Prints one JSON object per line, then a summary line. Needs network access to the
 * registries, so it runs in CI (.github/workflows/image-pins.yml), not in sandboxes.
 *
 * Works with any OCI registry that issues anonymous pull tokens: Docker Hub, GHCR,
 * Quay, lscr.io and self-hosted ones such as docker.dragonflydb.io.
 */
import { getAllServices } from "../packages/core/dist/index.mjs";

const MODE = process.argv.includes("--check") ? "check" : "resolve";
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const MAX_TAG_PAGES = 100;
const MAX_DIGEST_PROBES = 25;

/** Tags that move. A tag with a date or full version in it is treated as pinned. */
export function isFloating(tag) {
	if (!tag) return false;
	if (tag.includes("@sha256:")) return false;
	if (/^(latest|main|master|stable|nightly|edge|dev|release|lts|beta|rolling)$/.test(tag)) return true;
	if (/\d{4}-\d{2}-\d{2}/.test(tag)) return false;
	return /(^|-)latest($|-)/.test(tag) && !/\d+\.\d+\.\d+/.test(tag);
}

const MANIFEST_ACCEPT = [
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

function parseRef(image) {
	const parts = image.split("/");
	let registry = "registry-1.docker.io";
	if (parts.length > 1 && /[.:]/.test(parts[0])) registry = parts.shift();
	if (registry === "docker.io") registry = "registry-1.docker.io";
	let name = parts.join("/");
	if (registry === "registry-1.docker.io" && !name.includes("/")) name = `library/${name}`;
	return { registry, name };
}

const tokens = new Map();
async function authedFetch(registry, name, path, init = {}) {
	const url = `https://${registry}/v2/${name}/${path}`;
	const key = `${registry}/${name}`;
	const headers = { ...(init.headers ?? {}) };
	if (tokens.has(key)) headers.Authorization = `Bearer ${tokens.get(key)}`;
	let res = await fetch(url, { ...init, headers });
	if (res.status === 401) {
		const challenge = res.headers.get("www-authenticate") ?? "";
		const params = Object.fromEntries([...challenge.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
		if (!params.realm) return res;
		const q = new URLSearchParams({ service: params.service ?? "", scope: params.scope ?? `repository:${name}:pull` });
		const t = await fetch(`${params.realm}?${q}`);
		if (!t.ok) return res;
		const body = await t.json();
		tokens.set(key, body.token ?? body.access_token);
		headers.Authorization = `Bearer ${tokens.get(key)}`;
		res = await fetch(url, { ...init, headers });
	}
	return res;
}

async function digestOf(registry, name, tag) {
	const res = await authedFetch(registry, name, `manifests/${encodeURIComponent(tag)}`, {
		method: "HEAD",
		headers: { Accept: MANIFEST_ACCEPT },
	});
	if (!res.ok) return null;
	return res.headers.get("docker-content-digest");
}

async function listTags(registry, name) {
	const tags = [];
	let path = "tags/list?n=1000";
	for (let page = 0; page < MAX_TAG_PAGES && path; page++) {
		const res = await authedFetch(registry, name, path);
		if (!res.ok) break;
		const body = await res.json();
		tags.push(...(body.tags ?? []));
		const link = res.headers.get("link");
		const next = link?.match(/<([^>]+)>/)?.[1];
		path = next ? next.replace(/^.*\/v2\/.+?\/tags\//, "tags/") : null;
	}
	return tags;
}

const PRERELEASE = /(alpha|beta|rc|dev|nightly|snapshot|preview|canary|test|pr-|sha-|unstable|edge)/i;

/** Numeric version parts of a tag, or null when it has none. */
function versionOf(tag) {
	const m = tag.match(/(\d+)\.(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
	return m ? m.slice(1).map((n) => Number(n ?? 0)) : null;
}
function compare(a, b) {
	for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return b[i] - a[i];
	return 0;
}

/** The variant a floating tag selects ("latest-cuda" -> "cuda"), kept on the pin. */
function variantOf(tag) {
	const rest = tag
		.replace(/(^|-)latest($|-)/, "$1$2")
		.replace(/^-|-$/g, "")
		.replace(/^(main|stable|lts)$/, "");
	return rest || null;
}

function candidates(tags, floatingTag, currentTag) {
	const variant = variantOf(floatingTag);
	return tags
		.filter((t) => t !== floatingTag && versionOf(t) && !PRERELEASE.test(t))
		.filter((t) => (variant ? t.includes(variant) : !/[a-z]{3,}/i.test(t.replace(/^v/, ""))))
		.filter((t) => (currentTag ? compare(versionOf(t), versionOf(currentTag) ?? [0, 0, 0, 0]) < 0 : true))
		.sort((a, b) => compare(versionOf(a), versionOf(b)) || a.length - b.length);
}

/**
 * Docker Hub's own API lists tags newest first with each tag's digest, so a
 * floating tag can be matched without probing manifests one by one, and huge
 * repositories don't get cut off alphabetically the way /v2/tags/list does.
 */
async function hubTags(name, pages = 5) {
	const out = [];
	let url = `https://hub.docker.com/v2/repositories/${name}/tags?page_size=100&ordering=last_updated`;
	for (let i = 0; i < pages && url; i++) {
		const res = await fetch(url);
		if (!res.ok) return { status: res.status, tags: out };
		const body = await res.json();
		for (const t of body.results ?? []) out.push({ name: t.name, digest: t.digest ?? null });
		url = body.next;
	}
	return { status: 200, tags: out };
}

/** HTTP status of the tag's manifest and of the tag list, for diagnosing an image that can't be found. */
async function diagnose(registry, name, tag) {
	const m = await authedFetch(registry, name, `manifests/${encodeURIComponent(tag)}`, {
		method: "HEAD",
		headers: { Accept: MANIFEST_ACCEPT },
	});
	const l = await authedFetch(registry, name, "tags/list?n=50");
	let sample = [];
	if (l.ok) sample = ((await l.json()).tags ?? []).slice(-15);
	return { manifestStatus: m.status, listStatus: l.status, sampleTags: sample };
}

async function resolveOne(svc) {
	const { registry, name } = parseRef(svc.image);
	const out = { id: svc.id, image: svc.image, from: svc.imageTag };
	try {
		const digest = await digestOf(registry, name, svc.imageTag);
		if (!digest) {
			const why = await diagnose(registry, name, svc.imageTag);
			// The repository exists but the floating tag doesn't: offer the newest stable version.
			if (why.manifestStatus === 404 && why.listStatus === 200) {
				const all = (await listTags(registry, name)).filter((t) => versionOf(t) && !PRERELEASE.test(t));
				all.sort((a, b) => compare(versionOf(a), versionOf(b)) || a.length - b.length);
				if (all.length) return { ...out, status: "no-floating-tag", to: all[0], ...why, sampleTags: undefined };
			}
			return { ...out, status: "unreachable", ...why };
		}
		if (registry === "registry-1.docker.io") {
			const hub = await hubTags(name);
			const same = hub.tags.filter((t) => t.digest === digest && t.name !== svc.imageTag && versionOf(t.name));
			const stable = same.filter((t) => !PRERELEASE.test(t.name));
			const pick = (stable.length ? stable : same).sort(
				(a, b) => compare(versionOf(a.name), versionOf(b.name)) || b.name.length - a.name.length,
			)[0];
			if (pick) return { ...out, status: "exact", to: pick.name, digest, via: "hub" };
			out.hubNewest = hub.tags
				.filter((t) => versionOf(t.name) && !PRERELEASE.test(t.name))
				.slice(0, 6)
				.map((t) => t.name);
		}
		const tags = await listTags(registry, name);
		out.tagsSeen = tags.length;
		const cands = candidates(tags, svc.imageTag);
		const probed = new Set();
		for (const t of cands.slice(0, MAX_DIGEST_PROBES)) {
			probed.add(t);
			if ((await digestOf(registry, name, t)) === digest) return { ...out, status: "exact", to: t, digest };
		}
		// Relaxed pass: some projects only publish suffixed versions ("1.2.3-alpine").
		const relaxed = tags
			.filter((t) => !probed.has(t) && t !== svc.imageTag && versionOf(t) && !PRERELEASE.test(t))
			.sort((a, b) => compare(versionOf(a), versionOf(b)) || a.length - b.length);
		for (const t of relaxed.slice(0, MAX_DIGEST_PROBES)) {
			if ((await digestOf(registry, name, t)) === digest) return { ...out, status: "exact", to: t, digest };
		}
		return cands.length
			? { ...out, status: "nearest", to: cands[0], digest }
			: { ...out, status: "no-version-tags", digest };
	} catch (error) {
		return { ...out, status: "error", error: String(error) };
	}
}

async function checkOne(svc) {
	const { registry, name } = parseRef(svc.image);
	try {
		const tags = await listTags(registry, name);
		const variant = /-([a-z][a-z0-9]+)$/i.exec(svc.imageTag)?.[1] ?? null;
		const newer = candidates(tags, variant ? `latest-${variant}` : "latest", svc.imageTag);
		return { id: svc.id, image: svc.image, current: svc.imageTag, newest: newer[0] ?? null };
	} catch (error) {
		return { id: svc.id, image: svc.image, current: svc.imageTag, error: String(error) };
	}
}

async function pool(items, size, fn) {
	const results = [];
	let i = 0;
	await Promise.all(
		Array.from({ length: size }, async () => {
			while (i < items.length) {
				const item = items[i++];
				const r = await fn(item);
				results.push(r);
				console.log(JSON.stringify(r));
			}
		}),
	);
	return results;
}

const services = getAllServices().filter((s) => s.image && (!ONLY || ONLY.includes(s.id)));
if (MODE === "resolve") {
	const floating = services.filter((s) => isFloating(s.imageTag));
	const r = await pool(floating, 6, resolveOne);
	const count = (s) => r.filter((x) => x.status === s).length;
	console.log(
		`SUMMARY floating=${floating.length} exact=${count("exact")} nearest=${count("nearest")} no-version-tags=${count("no-version-tags")} unreachable=${count("unreachable")} error=${count("error")}`,
	);
} else {
	const pinned = services.filter((s) => !isFloating(s.imageTag) && versionOf(s.imageTag ?? ""));
	const r = await pool(pinned, 6, checkOne);
	console.log(`SUMMARY pinned=${pinned.length} with-newer=${r.filter((x) => x.newest).length}`);
}
