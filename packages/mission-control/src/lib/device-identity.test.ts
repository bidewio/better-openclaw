// @vitest-environment node
import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
	type DeviceIdentity,
	getOrCreateDeviceIdentity,
	type IdentityStore,
	signPayload,
} from "./device-identity";

function memory(): IdentityStore & { value: DeviceIdentity | null } {
	const s = {
		value: null as DeviceIdentity | null,
		load: async () => s.value,
		save: async (v: DeviceIdentity) => {
			s.value = v;
		},
		clear: async () => {
			s.value = null;
		},
	};
	return s;
}

const local = new Map<string, string>();
beforeEach(() => {
	local.clear();
	Object.assign(globalThis, {
		localStorage: {
			getItem: (k: string) => local.get(k) ?? null,
			setItem: (k: string, v: string) => local.set(k, v),
			removeItem: (k: string) => local.delete(k),
		},
	});
});

const b64url = (buf: ArrayBuffer) => Buffer.from(buf).toString("base64url");

describe("device identity", () => {
	it("creates a non-extractable signing key and reuses it", async () => {
		const store = memory();
		const id = await getOrCreateDeviceIdentity(store);
		expect(id.privateKey.extractable).toBe(false);
		await expect(webcrypto.subtle.exportKey("pkcs8", id.privateKey as never)).rejects.toThrow();
		expect(id.deviceId).toMatch(/^[0-9a-f]{64}$/);
		expect((await getOrCreateDeviceIdentity(store)).deviceId).toBe(id.deviceId);

		const { signature } = await signPayload(id.privateKey, "nonce-123");
		const pub = await webcrypto.subtle.importKey(
			"raw",
			Buffer.from(id.publicKeyBase64, "base64url"),
			"Ed25519",
			true,
			["verify"],
		);
		const ok = await webcrypto.subtle.verify(
			"Ed25519",
			pub,
			Buffer.from(signature, "base64url"),
			new TextEncoder().encode("nonce-123"),
		);
		expect(ok).toBe(true);
	});

	it("migrates a legacy localStorage key, keeps the device id and deletes the raw key", async () => {
		const pair = (await webcrypto.subtle.generateKey("Ed25519", true, [
			"sign",
			"verify",
		])) as CryptoKeyPair;
		local.set("mc-device-id", "legacy-device-id");
		local.set("mc-device-pubkey", b64url(await webcrypto.subtle.exportKey("raw", pair.publicKey)));
		local.set(
			"mc-device-privkey",
			b64url(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)),
		);

		const store = memory();
		const id = await getOrCreateDeviceIdentity(store);
		expect(id.deviceId).toBe("legacy-device-id");
		expect(id.privateKey.extractable).toBe(false);
		expect(local.has("mc-device-privkey")).toBe(false);
		expect(store.value?.deviceId).toBe("legacy-device-id");
	});
});
