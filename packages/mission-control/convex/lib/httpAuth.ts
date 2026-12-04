/**
 * Bearer-token checks for HTTP endpoints called by machines (bridge sidecar,
 * agent webhooks). Fail closed: when the token is not configured, requests are
 * rejected unless MISSION_CONTROL_ALLOW_UNAUTHENTICATED=true is set explicitly
 * for local development.
 */

export type BearerCheck = { ok: true } | { ok: false; response: Response };

const JSON_HEADERS = { "Content-Type": "application/json" };

function deny(status: number, error: string): BearerCheck {
	return {
		ok: false,
		response: new Response(JSON.stringify({ ok: false, error }), { status, headers: JSON_HEADERS }),
	};
}

/** Constant-time string comparison that does not leak the expected length. */
export function safeEqual(provided: string, expected: string): boolean {
	const length = Math.max(provided.length, expected.length);
	let mismatch = provided.length ^ expected.length;
	for (let i = 0; i < length; i++) {
		mismatch |= (provided.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
	}
	return mismatch === 0;
}

export function checkBearer(request: Request, envVar: string): BearerCheck {
	const expected = process.env[envVar];
	if (!expected) {
		if (process.env.MISSION_CONTROL_ALLOW_UNAUTHENTICATED === "true") return { ok: true };
		return deny(503, `${envVar} is not configured on this deployment`);
	}
	const header = request.headers.get("Authorization") ?? "";
	const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
	return safeEqual(provided, expected) ? { ok: true } : deny(401, "Unauthorized");
}

export function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}
