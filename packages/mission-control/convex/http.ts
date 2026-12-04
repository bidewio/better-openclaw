import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { checkBearer, jsonResponse } from "./lib/httpAuth";
import { auth } from "./auth";

const http = httpRouter();

auth.addHttpRoutes(http);

// OpenClaw webhook endpoint
http.route({
	path: "/openclaw/event",
	method: "POST",
	handler: httpAction(async (ctx, request) => {
		const auth = checkBearer(request, "MISSION_CONTROL_WEBHOOK_TOKEN");
		if (!auth.ok) return auth.response;
		try {
			await ctx.runMutation(internal.openclaw.receiveAgentEvent, await request.json());
			return jsonResponse({ ok: true });
		} catch (err) {
			return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Invalid event" }, 400);
		}
	}),
});

// Hermes Agent webhook endpoint
http.route({
	path: "/hermes/event",
	method: "POST",
	handler: httpAction(async (ctx, request) => {
		const auth = checkBearer(request, "MISSION_CONTROL_WEBHOOK_TOKEN");
		if (!auth.ok) return auth.response;
		try {
			await ctx.runMutation(internal.hermes.receiveHermesEvent, await request.json());
			return jsonResponse({ ok: true });
		} catch (err) {
			return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Invalid event" }, 400);
		}
	}),
});

// Stack registration endpoint — accepts a stack-manifest.json payload
http.route({
	path: "/stack/register",
	method: "POST",
	handler: httpAction(async (ctx, request) => {
		try {
			const body = await request.json();

			// Parse the manifest and call registerStack mutation
			const stackId = await ctx.runMutation(api.stacks.registerStack, {
				projectName: body.projectName,
				domain: body.domain,
				deployment: body.deployment,
				deploymentType: body.deploymentType,
				platform: body.platform,
				proxy: body.proxy,
				manifestVersion: body.formatVersion ?? "1",
				services: body.services ?? [],
				skills: body.skills ?? [],
			});

			return new Response(JSON.stringify({ ok: true, stackId }), {
				status: 200,
				headers: {
					"Content-Type": "application/json",
					"Access-Control-Allow-Origin": "*",
				},
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : "Unknown error";
			return new Response(JSON.stringify({ ok: false, error: message }), {
				status: 400,
				headers: {
					"Content-Type": "application/json",
					"Access-Control-Allow-Origin": "*",
				},
			});
		}
	}),
});

// CORS preflight for stack registration
http.route({
	path: "/stack/register",
	method: "OPTIONS",
	handler: httpAction(async () => {
		return new Response(null, {
			status: 204,
			headers: {
				"Access-Control-Allow-Origin": "*",
				"Access-Control-Allow-Methods": "POST, OPTIONS",
				"Access-Control-Allow-Headers": "Content-Type",
			},
		});
	}),
});

// ─── Bridge Sidecar Endpoints ───────────────────────────────────────────

import { heartbeat, taskApprove, taskDispatch } from "./bridge";

// Bridge heartbeat — receives periodic status updates from the bridge sidecar
http.route({
	path: "/bridge/heartbeat",
	method: "POST",
	handler: heartbeat,
});

// Bridge task approval relay
http.route({
	path: "/bridge/task-approve",
	method: "POST",
	handler: taskApprove,
});

// Bridge task dispatch relay
http.route({
	path: "/bridge/task-dispatch",
	method: "POST",
	handler: taskDispatch,
});

export default http;
