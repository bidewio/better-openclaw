import type { MiddlewareHandler } from "hono";
import { verifyBridgeToken } from "../lib/auth.js";

/**
 * Hono middleware that validates the BRIDGE_TOKEN.
 *
 * The bridge can run Docker commands, so it fails closed: without BRIDGE_TOKEN
 * every request is refused, unless BRIDGE_ALLOW_UNAUTHENTICATED=true is set
 * explicitly for local development. Requests must send `Authorization: Bearer <token>`.
 */
export const bridgeAuth = (): MiddlewareHandler => {
	return async (c, next) => {
		const expected = process.env.BRIDGE_TOKEN;

		if (!expected) {
			if (process.env.BRIDGE_ALLOW_UNAUTHENTICATED === "true") {
				await next();
				return;
			}
			return c.json(
				{ error: { code: "NOT_CONFIGURED", message: "BRIDGE_TOKEN is not set on the bridge" } },
				503,
			);
		}

		const header = c.req.header("Authorization");
		const provided = header?.startsWith("Bearer ") ? header.slice(7) : undefined;

		if (!verifyBridgeToken(provided, expected)) {
			return c.json(
				{ error: { code: "UNAUTHORIZED", message: "Invalid or missing bridge token" } },
				401,
			);
		}

		await next();
		return;
	};
};
