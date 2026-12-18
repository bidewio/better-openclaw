import { beforeEach, describe, expect, it, vi } from "vitest";

const spawnSync = vi.fn((..._args: unknown[]) => ({ status: 0, stdout: "", stderr: "" }));
vi.mock("node:child_process", async (orig) => ({
	...(await orig<typeof import("node:child_process")>()),
	spawnSync: (...args: unknown[]) => spawnSync(...args),
}));

const { withOpenClawAccess } = await import("./writer.js");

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
