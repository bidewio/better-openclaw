import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withHostOwner, writeProject } from "./writer.js";

const testDir = join(tmpdir(), `openclaw-writer-test-${Date.now()}`);

afterEach(async () => {
	try {
		await rm(testDir, { recursive: true, force: true });
	} catch {
		// ignore cleanup errors
	}
});

describe("writeProject", () => {
	it("creates files in the project directory", async () => {
		const files = {
			"docker-compose.yml": "version: '3.8'\nservices: {}",
			".env": "KEY=value",
		};

		await writeProject(testDir, files);

		const compose = await readFile(join(testDir, "docker-compose.yml"), "utf-8");
		expect(compose).toContain("version: '3.8'");

		const env = await readFile(join(testDir, ".env"), "utf-8");
		expect(env).toBe("KEY=value");
	});

	it("creates nested subdirectories", async () => {
		const files = {
			"config/grafana/dashboards/main.json": '{"dashboard": true}',
			"scripts/install.sh": "#!/bin/bash\necho hello",
		};

		await writeProject(testDir, files);

		const dashboard = await readFile(join(testDir, "config/grafana/dashboards/main.json"), "utf-8");
		expect(dashboard).toContain("dashboard");

		expect(existsSync(join(testDir, "scripts/install.sh"))).toBe(true);
	});

	it("does not write files in dry-run mode", async () => {
		const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		const files = {
			"docker-compose.yml": "content",
			".env": "content",
		};

		await writeProject(testDir, files, { dryRun: true });

		// Directory should not exist (or be empty)
		expect(existsSync(join(testDir, "docker-compose.yml"))).toBe(false);

		// Should have logged the file paths
		expect(consoleSpy).toHaveBeenCalled();

		consoleSpy.mockRestore();
	});

	it("handles empty file map", async () => {
		await writeProject(testDir, {});
		expect(existsSync(testDir)).toBe(true);
	});
});

describe("withHostOwner", () => {
	const env = "A=1\nPUID=1000\nPGID=1000\n";

	it("puts this user's ids in place of the 1000:1000 default", () => {
		const uid = vi.spyOn(process, "getuid").mockReturnValue(1001);
		const gid = vi.spyOn(process, "getgid").mockReturnValue(121);
		expect(withHostOwner(env)).toBe("A=1\nPUID=1001\nPGID=121\n");
		uid.mockRestore();
		gid.mockRestore();
	});

	it("leaves root and explicit values alone", () => {
		const uid = vi.spyOn(process, "getuid").mockReturnValue(0);
		expect(withHostOwner(env)).toBe(env);
		uid.mockReturnValue(1001);
		expect(withHostOwner("PUID=2000\nPGID=2000\n")).toBe("PUID=2000\nPGID=2000\n");
		expect(withHostOwner("PUID=2000\nPGID=1000\n")).toBe("PUID=2000\nPGID=1000\n");
		expect(withHostOwner("PUID=1000\nPGID=2000\n")).toBe("PUID=1000\nPGID=2000\n");
		uid.mockRestore();
	});
});
