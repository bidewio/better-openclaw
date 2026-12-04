/**
 * Ed25519 device identity for OpenClaw gateway protocol v3 challenge-response.
 *
 * Generates a persistent Ed25519 key pair on first use and signs server nonces
 * during the WebSocket connect handshake. The private key is a non-extractable
 * CryptoKey kept in IndexedDB, so page scripts (including injected ones) can
 * sign with it but can never read or exfiltrate the key material.
 *
 * Older versions stored the private key as base64 in localStorage; it is
 * migrated on first load (same key, so the device stays paired) and removed.
 *
 * Falls back gracefully when Ed25519 is unavailable (older browsers): the
 * handshake proceeds without device identity (auth-token-only mode).
 */

// Legacy localStorage keys (migrated, then removed)
const STORAGE_DEVICE_ID = "mc-device-id";
const STORAGE_PUBKEY = "mc-device-pubkey";
const STORAGE_PRIVKEY = "mc-device-privkey";
const STORAGE_DEVICE_TOKEN = "mc-device-token";

export interface DeviceIdentity {
	deviceId: string;
	publicKeyBase64: string;
	privateKey: CryptoKey;
}

/** Where the identity is persisted. IndexedDB in browsers; injectable for tests. */
export interface IdentityStore {
	load(): Promise<DeviceIdentity | null>;
	save(identity: DeviceIdentity): Promise<void>;
	clear(): Promise<void>;
}

// ── Helpers ──────────────────────────────────────────────────────

function toBase64Url(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (let i = 0; i < bytes.byteLength; i++) {
		binary += String.fromCharCode(bytes[i] ?? 0);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
	const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
	const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(buffer));
	const bytes = new Uint8Array(digest);
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

// ── IndexedDB store ──────────────────────────────────────────────

const DB_NAME = "mission-control";
const DB_STORE = "device-identity";
const DB_KEY = "current";

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

function idbRequest<T>(
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
	return openDb().then(
		(db) =>
			new Promise<T>((resolve, reject) => {
				const fail = (error: unknown) => {
					db.close();
					reject(error ?? new Error("IndexedDB transaction failed"));
				};
				let tx: IDBTransaction;
				let req: IDBRequest;
				try {
					tx = db.transaction(DB_STORE, mode);
					req = run(tx.objectStore(DB_STORE));
				} catch (error) {
					fail(error);
					return;
				}
				tx.oncomplete = () => {
					db.close();
					resolve(req.result as T);
				};
				// A commit can fail with only an abort event, so handle both.
				tx.onerror = () => fail(tx.error);
				tx.onabort = () => fail(tx.error);
			}),
	);
}

/** CryptoKey objects are structured-cloneable, so IndexedDB stores them without exporting. */
export const indexedDbIdentityStore: IdentityStore = {
	load: () =>
		idbRequest<DeviceIdentity | undefined>("readonly", (s) => s.get(DB_KEY)).then((v) => v ?? null),
	save: (identity) => idbRequest<void>("readwrite", (s) => s.put(identity, DB_KEY)),
	clear: () => idbRequest<void>("readwrite", (s) => s.delete(DB_KEY)),
};

/** A store whose identity lives for this page only. */
function memoryStore(): IdentityStore {
	let current: DeviceIdentity | null = null;
	return {
		load: async () => current,
		save: async (identity) => {
			current = identity;
		},
		clear: async () => {
			current = null;
		},
	};
}

/** One store per page, so repeated calls without IndexedDB return the same identity. */
const pageStore = memoryStore();

function defaultStore(): IdentityStore {
	return typeof indexedDB === "undefined" ? pageStore : indexedDbIdentityStore;
}

/**
 * Identity used for the rest of this page when the store cannot be read or
 * written, so repeated calls agree and the stored identity is never overwritten.
 */
let sessionIdentity: DeviceIdentity | null = null;

async function loadWithRetry(store: IdentityStore): Promise<DeviceIdentity | null> {
	try {
		return await store.load();
	} catch {
		return await store.load();
	}
}

// ── Key management ───────────────────────────────────────────────

async function createNewIdentity(): Promise<DeviceIdentity> {
	// extractable=false: the private key can sign but can never be exported.
	const keyPair = (await crypto.subtle.generateKey("Ed25519", false, [
		"sign",
		"verify",
	])) as CryptoKeyPair;
	// Public keys are always exportable.
	const pubRaw = await crypto.subtle.exportKey("raw", keyPair.publicKey);
	// OpenClaw expects device.id = sha256(rawPublicKey) in lowercase hex.
	return {
		deviceId: await sha256Hex(pubRaw),
		publicKeyBase64: toBase64Url(pubRaw),
		privateKey: keyPair.privateKey,
	};
}

/** Import a legacy localStorage identity as a non-extractable key, then remove the raw key. */
async function migrateLegacyIdentity(): Promise<DeviceIdentity | null> {
	if (typeof localStorage === "undefined") return null;
	const storedId = localStorage.getItem(STORAGE_DEVICE_ID);
	const storedPub = localStorage.getItem(STORAGE_PUBKEY);
	const storedPriv = localStorage.getItem(STORAGE_PRIVKEY);
	if (!storedId || !storedPub || !storedPriv) return null;
	try {
		const privateKey = await crypto.subtle.importKey(
			"pkcs8",
			fromBase64Url(storedPriv) as unknown as BufferSource,
			"Ed25519",
			false,
			["sign"],
		);
		return { deviceId: storedId, publicKeyBase64: storedPub, privateKey };
	} catch {
		console.warn("[DeviceIdentity] Legacy key unreadable, generating a new identity");
		return null;
	} finally {
		localStorage.removeItem(STORAGE_PRIVKEY);
		localStorage.removeItem(STORAGE_PUBKEY);
		localStorage.removeItem(STORAGE_DEVICE_ID);
	}
}

// ── Public API ───────────────────────────────────────────────────

/**
 * Returns the stored device identity, migrating a legacy one if present, or
 * generates a new one. Throws if Ed25519 is not supported by the browser.
 */
export async function getOrCreateDeviceIdentity(
	store: IdentityStore = defaultStore(),
): Promise<DeviceIdentity> {
	let stored: DeviceIdentity | null;
	try {
		stored = await loadWithRetry(store);
	} catch {
		// A failed read is not an empty store: saving now could overwrite a paired
		// identity, and migrating would delete a legacy key we may not be able to keep.
		console.warn("[DeviceIdentity] Identity store unreadable; using a session identity");
		sessionIdentity ??= await createNewIdentity();
		return sessionIdentity;
	}
	if (stored) return stored;
	if (sessionIdentity) return sessionIdentity;

	const identity = (await migrateLegacyIdentity()) ?? (await createNewIdentity());
	try {
		await store.save(identity);
	} catch {
		console.warn("[DeviceIdentity] Could not persist identity; it will last for this session");
		sessionIdentity = identity;
	}
	return identity;
}

/**
 * Signs an auth payload with the Ed25519 private key.
 * Returns base64url signature and signing timestamp.
 */
export async function signPayload(
	privateKey: CryptoKey,
	payload: string,
	signedAt = Date.now(),
): Promise<{ signature: string; signedAt: number }> {
	const encoder = new TextEncoder();
	const payloadBytes = encoder.encode(payload);
	const signatureBuffer = await crypto.subtle.sign("Ed25519", privateKey, payloadBytes);
	return {
		signature: toBase64Url(signatureBuffer),
		signedAt,
	};
}

/** Reads cached device token from localStorage (returned by gateway on successful connect). */
export function getCachedDeviceToken(): string | null {
	return localStorage.getItem(STORAGE_DEVICE_TOKEN);
}

/** Caches the device token returned by the gateway after successful connect. */
export function cacheDeviceToken(token: string): void {
	localStorage.setItem(STORAGE_DEVICE_TOKEN, token);
}

/** Removes all device identity data (for troubleshooting). */
export async function clearDeviceIdentity(store: IdentityStore = defaultStore()): Promise<void> {
	localStorage.removeItem(STORAGE_DEVICE_ID);
	localStorage.removeItem(STORAGE_PUBKEY);
	localStorage.removeItem(STORAGE_PRIVKEY);
	localStorage.removeItem(STORAGE_DEVICE_TOKEN);
	sessionIdentity = null;
	await store.clear();
}
