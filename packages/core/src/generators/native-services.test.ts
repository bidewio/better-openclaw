import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { partitionBareMetal } from "../bare-metal-partition.js";
import { resolve } from "../resolver.js";
import { generateNativeInstallScripts } from "./native-services.js";

function nativeScript(services: string[]): string {
	const resolved = resolve({
		services,
		skillPacks: [],
		proxy: "none",
		gpu: false,
		platform: "linux/amd64",
		monitoring: false,
	});
	const { nativeServices } = partitionBareMetal(resolved, "linux/amd64");
	const files = generateNativeInstallScripts({
		nativeServices,
		platform: "linux",
		projectName: "native-test",
	});
	return files["native/install-linux.sh"] ?? "";
}

describe("native install script (Linux)", () => {
	const script = nativeScript(["redis", "postgresql", "qdrant"]);

	it("is valid bash", () => {
		const dir = mkdtempSync(join(tmpdir(), "boc-native-"));
		const path = join(dir, "install.sh");
		writeFileSync(path, script);
		expect(() => execFileSync("bash", ["-n", path])).not.toThrow();
	});

	it("binds services to localhost and the docker0 address, never all interfaces", () => {
		expect(script).toContain('DOCKER_HOST_IP="${DOCKER_HOST_IP:-172.17.0.1}"');
		expect(script).toContain("bind 127.0.0.1 %s");
		expect(script).toContain("listen_addresses = 'localhost,$DOCKER_HOST_IP'");
		expect(script).toContain("QDRANT__SERVICE__HOST=$DOCKER_HOST_IP");
		expect(script).not.toMatch(/0\.0\.0\.0/);
	});

	it("keeps the distro Redis config and appends an idempotent override block", () => {
		expect(script).toContain('sudo sed -i "/# >>> better-openclaw/,/# <<< better-openclaw/d"');
		expect(script).not.toContain('sudo tee "/etc/redis/redis.conf"');
	});

	it("puts PostgreSQL auth rules first and creates the per-service databases", () => {
		expect(script).toContain('sudo sed -i "1i host all all 172.16.0.0/12 scram-sha-256');
		expect(script).toContain("postgres/init-databases.sh");
	});

	it("pins the Qdrant binary to the Docker image version", () => {
		expect(script).toContain(
			"releases/download/v1.17.1/qdrant-$QDRANT_ARCH-unknown-linux-musl.tar.gz",
		);
	});
});
