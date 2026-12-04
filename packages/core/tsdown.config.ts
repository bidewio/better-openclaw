import { defineConfig } from "tsdown";

export default defineConfig({
	// Every source file stays an entry so "@better-openclaw/core/<path>" subpath imports keep working;
	// tests are excluded so they are not shipped in dist.
	entry: ["src/**/*.ts", "!src/**/*.test.ts", "!src/**/__tests__/**"],
	format: ["esm", "cjs"],
	sourcemap: true,
	clean: true,
	dts: true,
	inlineOnly: false,
});
