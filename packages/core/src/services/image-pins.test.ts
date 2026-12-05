import { describe, expect, it } from "vitest";
import { getAllServices } from "./registry.js";

/**
 * Every image a stack pulls must be pinned, so the same definitions give the
 * same images on every machine and every day. Pinned means a version tag, or a
 * floating tag locked to a digest ("latest@sha256:...") for publishers that ship
 * no version tags. `node scripts/pin-images.mjs --resolve` (run in CI by the
 * "Image pins" workflow) finds the version tag that matches what a floating tag
 * serves today.
 */
function isFloating(tag: string | undefined): boolean {
	if (!tag) return false;
	if (tag.includes("@sha256:")) return false;
	if (/^(latest|main|master|stable|nightly|edge|dev|release|lts|beta|rolling)$/.test(tag))
		return true;
	if (/\d{4}-\d{2}-\d{2}/.test(tag)) return false;
	return /(^|-)latest($|-)/.test(tag) && !/\d+\.\d+\.\d+/.test(tag);
}

/**
 * Images that cannot be pinned because the registry has no such public image
 * (anonymous pulls are refused). These services cannot be deployed until their
 * image reference is corrected or published. Remove an entry when you fix it;
 * never add one to silence a new floating tag.
 */
const UNPUBLISHED_IMAGES: Record<string, string> = {
	"stable-diffusion": "ghcr.io/stable-diffusion-webui/stable-diffusion-webui does not exist",
	solidityguard: "altresearch/solidityguard does not exist on Docker Hub",
	airbyte: "airbyte/airbyte-bootloader is not public; Airbyte now installs via abctl",
	dagster: "dagster/dagster-webserver does not exist on Docker Hub",
	medusa: "medusajs/medusa is not a published image",
	jan: "janhq/jan is not a published image",
	plane: "makeplane/plane-app does not exist; Plane ships plane-frontend, plane-backend and others",
	burnlink: "diopisemou/burnlink is not published",
	bridge: "ghcr.io/bidewio/bridge is not published",
};

describe("image pins", () => {
	const services = getAllServices().filter((s) => s.image);

	it("pins every image, apart from the known unpublished ones", () => {
		const floating = services
			.filter((s) => isFloating(s.imageTag) && !(s.id in UNPUBLISHED_IMAGES))
			.map((s) => `${s.id}: ${s.image}:${s.imageTag}`);
		expect(floating).toEqual([]);
	});

	it("keeps the unpublished list honest", () => {
		const ids = new Set(services.map((s) => s.id));
		for (const id of Object.keys(UNPUBLISHED_IMAGES))
			expect(ids.has(id), `${id} is not a service`).toBe(true);
	});

	it("writes digest pins as tag@sha256 with a full digest", () => {
		for (const s of services.filter((x) => x.imageTag?.includes("@"))) {
			expect(s.imageTag, s.id).toMatch(/^[\w.-]+@sha256:[a-f0-9]{64}$/);
		}
	});
});
