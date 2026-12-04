import { gzipSync } from "node:zlib";

/**
 * Minimal deterministic tar.gz writer (POSIX ustar) for embedding a generated
 * stack in cloud-init user data. No dependencies; mtimes are fixed at 0 so the
 * same stack always produces the same archive.
 */

const BLOCK = 512;

function writeString(buf: Buffer, value: string, offset: number, length: number): void {
	buf.write(value.slice(0, length), offset, length, "utf8");
}

function writeOctal(buf: Buffer, value: number, offset: number, length: number): void {
	// length - 1 digits, NUL terminated.
	writeString(buf, `${value.toString(8).padStart(length - 1, "0")}\0`, offset, length);
}

function header(path: string, size: number, mode: number): Buffer {
	const h = Buffer.alloc(BLOCK, 0);
	let name = path;
	let prefix = "";
	if (Buffer.byteLength(path) > 100) {
		const cut = path.lastIndexOf("/", 155);
		if (cut <= 0 || Buffer.byteLength(path.slice(cut + 1)) > 100) {
			throw new Error(`Path too long for tar archive: ${path}`);
		}
		prefix = path.slice(0, cut);
		name = path.slice(cut + 1);
	}
	writeString(h, name, 0, 100);
	writeOctal(h, mode, 100, 8);
	writeOctal(h, 0, 108, 8); // uid
	writeOctal(h, 0, 116, 8); // gid
	writeOctal(h, size, 124, 12);
	writeOctal(h, 0, 136, 12); // mtime
	h.fill(" ", 148, 156); // checksum placeholder
	writeString(h, "0", 156, 1); // regular file
	writeString(h, "ustar\0", 257, 6);
	writeString(h, "00", 263, 2);
	writeString(h, prefix, 345, 155);
	let sum = 0;
	for (const byte of h) sum += byte;
	writeString(h, `${sum.toString(8).padStart(6, "0")}\0 `, 148, 8);
	return h;
}

/** File mode for a generated file: scripts executable, secrets owner-only. */
export function fileMode(path: string): number {
	const base = path.split("/").pop() ?? path;
	if (base === ".env" || base.startsWith(".env.")) return base === ".env.example" ? 0o644 : 0o600;
	if (base.endsWith(".sh")) return 0o755;
	return 0o644;
}

/** Build a gzipped tar of the given files (sorted for determinism). */
export function createTarGz(files: Record<string, string>): Buffer {
	const parts: Buffer[] = [];
	for (const path of Object.keys(files).sort()) {
		const body = Buffer.from(files[path] ?? "", "utf8");
		parts.push(header(path, body.length, fileMode(path)), body);
		const pad = (BLOCK - (body.length % BLOCK)) % BLOCK;
		if (pad) parts.push(Buffer.alloc(pad, 0));
	}
	parts.push(Buffer.alloc(BLOCK * 2, 0));
	return gzipSync(Buffer.concat(parts), { level: 9 });
}
