import { afterEach, describe, expect, it } from "vitest";
import { checkBearer, safeEqual } from "./httpAuth";

const req = (auth?: string) =>
	new Request("https://example.convex.site/x", {
		method: "POST",
		headers: auth ? { Authorization: auth } : {},
	});

afterEach(() => {
	delete process.env.TEST_TOKEN;
	delete process.env.MISSION_CONTROL_ALLOW_UNAUTHENTICATED;
});

describe("checkBearer", () => {
	it("fails closed when the token is not configured", async () => {
		const result = checkBearer(req(), "TEST_TOKEN");
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.response.status).toBe(503);
	});

	it("allows unconfigured access only with the explicit dev opt-in", () => {
		process.env.MISSION_CONTROL_ALLOW_UNAUTHENTICATED = "true";
		expect(checkBearer(req(), "TEST_TOKEN").ok).toBe(true);
	});

	it("requires the matching bearer token", () => {
		process.env.TEST_TOKEN = "s3cret";
		expect(checkBearer(req("Bearer s3cret"), "TEST_TOKEN").ok).toBe(true);
		const wrong = checkBearer(req("Bearer nope"), "TEST_TOKEN");
		expect(wrong.ok).toBe(false);
		if (!wrong.ok) expect(wrong.response.status).toBe(401);
		expect(checkBearer(req("s3cret"), "TEST_TOKEN").ok).toBe(false);
	});
});

describe("safeEqual", () => {
	it("compares without short-circuiting on length", () => {
		expect(safeEqual("abc", "abc")).toBe(true);
		expect(safeEqual("abc", "abcd")).toBe(false);
		expect(safeEqual("", "x")).toBe(false);
	});
});
