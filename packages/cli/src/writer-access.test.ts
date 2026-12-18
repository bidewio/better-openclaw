import { beforeEach, describe, expect, it, vi } from "vitest";

const spawnSync = vi.fn((..._args: unknown[]) => ({ status: 0, stdout: "", stderr: "" }));
vi.mock("node:child_process", async (orig) => ({
	...(await orig<typeof import("node:child_process")>()),
	spawnSync: (...args: unknown[]) => spawnSync(...args),
}));

// rmSync goes through a swappable function so a test can make it refuse.
let rmImpl: ((path: string) => void) | undefined;
vi.mock("node:fs", async (orig) => {
	const real = await orig<typeof import("node:fs")>();
	return {
		...real,
		rmSync: (path: string, opts?: unknown) =>
			rmImpl ? rmImpl(path) : real.rmSync(path, opts as Parameters<typeof real.rmSync>[1]),
	};
});

const { withOpenClawAccess } = await import("./writer.js");
// Loaded with the module (it pulls in core), not inside a test's time budget.
const { removeDroppedFiles } = await import("./revisions.js");

const denied = (path: string) => Object.assign(new Error("EACCES"), { code: "EACCES", path });
const owners = () => spawnSync.mock.calls.map((c) => (c[1] as string[]).at(-2));

describe("withOpenClawAccess", () => {
	beforeEach(() => spawnSync.mockClear());

	it("borrows openclaw/, retries, and hands it back to the gateway", async () => {
		let calls = 0;
		const result = await withOpenClawAccess("/stack", () => {
			calls++;
			if (calls === 1) throw denied("/stack/openclaw/config/openclaw.json");
			return "written";
		});
		expect(result).toBe("written");
		const uid = process.getuid?.() ?? 0;
		expect(owners()).toEqual([`${uid}:${process.getgid?.() ?? 0}`, "1000:1000"]);
	});

	it("hands it back even when the retry fails", async () => {
		await expect(
			withOpenClawAccess("/stack", () => {
				throw denied("/stack/openclaw/workspace/x");
			}),
		).rejects.toThrow("EACCES");
		expect(owners().at(-1)).toBe("1000:1000");
	});

	it("leaves other errors and other directories alone", async () => {
		await expect(
			withOpenClawAccess("/stack", () => {
				throw denied("/stack/postgres/init.sh");
			}),
		).rejects.toThrow("EACCES");
		expect(spawnSync).not.toHaveBeenCalled();
	});
});

describe("rollback cleanup", () => {
	beforeEach(() => spawnSync.mockClear());

	it("borrows openclaw/ to delete gateway-owned files, then hands it back", async () => {
		let refuse = true;
		const seen: string[] = [];
		rmImpl = (path) => {
			seen.push(path);
			if (refuse && path.includes("/openclaw/")) {
				refuse = false;
				throw denied(path);
			}
		};
		await removeDroppedFiles(
			"/stack",
			["openclaw/workspace/skills/old/SKILL.md", "docker-compose.yml"],
			{ "docker-compose.yml": "" },
		);
		expect(seen).toEqual([
			"/stack/openclaw/workspace/skills/old/SKILL.md",
			"/stack/openclaw/workspace/skills/old/SKILL.md",
		]);
		expect(owners().at(-1)).toBe("1000:1000");
		rmImpl = undefined;
	});
});
