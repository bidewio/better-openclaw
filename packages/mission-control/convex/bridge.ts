import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { action, httpAction, internalMutation, internalQuery } from "./_generated/server";
import { checkBearer, jsonResponse } from "./lib/httpAuth";
import { requireOwned } from "./lib/tenant";

/** Commands the bridge sidecar exposes; anything else is rejected before any request is made. */
const BRIDGE_COMMAND = /^[a-z][a-z0-9-]{0,63}$/;

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : "Unknown error";
}

// ─── Internal functions (called by the actions below) ───────────────────────

/** Bridge task approval: patches status to "done"; the bridge is a system actor. */
export const bridgeApproveTask = internalMutation({
	args: { taskId: v.id("tasks") },
	handler: async (ctx, args) => {
		const task = await ctx.db.get(args.taskId);
		if (!task) throw new Error(`Task ${args.taskId} not found`);
		await ctx.db.patch(args.taskId, { status: "done", updatedAt: Date.now() });
	},
});

/** Bridge task creation, scoped to the fleet instance's tenant. */
export const bridgeCreateTask = internalMutation({
	args: {
		instanceId: v.id("fleetInstances"),
		title: v.string(),
		description: v.string(),
	},
	handler: async (ctx, args) => {
		const instance = await ctx.db.get(args.instanceId);
		if (!instance) throw new Error(`Fleet instance ${args.instanceId} not found`);
		return await ctx.db.insert("tasks", {
			title: args.title,
			description: args.description,
			status: "inbox",
			assigneeIds: [],
			tags: ["bridge"],
			tenantId: instance.tenantId,
			updatedAt: Date.now(),
		});
	},
});

/** Fleet instance lookup for the signed-in member (actions have no db access). */
export const getOwnedInstance = internalQuery({
	args: { id: v.id("fleetInstances") },
	handler: async (ctx, args): Promise<Doc<"fleetInstances">> => {
		const { doc } = await requireOwned(ctx, args.id, "Fleet instance");
		return doc;
	},
});

// ─── Command relay (MC UI → Convex action → bridge sidecar) ─────────────────

/**
 * Send a command to the bridge sidecar of one of the caller's fleet instances.
 * Requires a signed-in member who owns the instance; the command name is
 * validated so it cannot rewrite the bridge URL path.
 */
export const execBridgeCommand = action({
	args: {
		instanceId: v.id("fleetInstances"),
		command: v.string(),
		payload: v.optional(v.string()),
	},
	handler: async (ctx, args): Promise<unknown> => {
		if (!BRIDGE_COMMAND.test(args.command)) {
			throw new Error(`Invalid bridge command: ${args.command}`);
		}
		const instance: Doc<"fleetInstances"> = await ctx.runQuery(internal.bridge.getOwnedInstance, {
			id: args.instanceId,
		});
		if (!instance.host) {
			throw new Error("Fleet instance has no bridge host configured");
		}
		if (args.payload !== undefined) JSON.parse(args.payload); // reject non-JSON early

		const bridgeUrl = instance.host.replace(/\/$/, "");
		const resp: Response = await fetch(`${bridgeUrl}/commands/${args.command}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${process.env.BRIDGE_TOKEN ?? ""}`,
			},
			body: args.payload ?? "{}",
		});
		if (!resp.ok) {
			throw new Error(`Bridge command failed: ${resp.status} ${await resp.text()}`);
		}
		return (await resp.json()) as unknown;
	},
});

// ─── HTTP actions (called by the bridge sidecar with BRIDGE_TOKEN) ──────────

/** Bridge heartbeat: the sidecar reports stack status every 30s. */
export const heartbeat = httpAction(async (ctx, request) => {
	const auth = checkBearer(request, "BRIDGE_TOKEN");
	if (!auth.ok) return auth.response;
	try {
		const body = await request.json();
		if (typeof body.instanceId !== "string" || typeof body.status !== "string") {
			return jsonResponse({ ok: false, error: "instanceId and status are required" }, 400);
		}
		await ctx.runMutation(internal.fleet.updateInstanceStatus, {
			id: body.instanceId,
			status: body.status,
			serviceStatuses: body.serviceStatuses,
			configHash: body.configHash,
		});
		return jsonResponse({ ok: true });
	} catch (err) {
		return jsonResponse({ ok: false, error: errorMessage(err) }, 400);
	}
});

/** Task approval relay. */
export const taskApprove = httpAction(async (ctx, request) => {
	const auth = checkBearer(request, "BRIDGE_TOKEN");
	if (!auth.ok) return auth.response;
	try {
		const body = await request.json();
		if (typeof body.taskId !== "string") {
			return jsonResponse({ ok: false, error: "taskId is required" }, 400);
		}
		await ctx.runMutation(internal.bridge.bridgeApproveTask, { taskId: body.taskId });
		return jsonResponse({ ok: true });
	} catch (err) {
		return jsonResponse({ ok: false, error: errorMessage(err) }, 400);
	}
});

/** Task dispatch relay: creates a task linked to the fleet instance's tenant. */
export const taskDispatch = httpAction(async (ctx, request) => {
	const auth = checkBearer(request, "BRIDGE_TOKEN");
	if (!auth.ok) return auth.response;
	try {
		const body = await request.json();
		if (typeof body.title !== "string" || typeof body.instanceId !== "string") {
			return jsonResponse({ ok: false, error: "title and instanceId are required" }, 400);
		}
		const taskId = await ctx.runMutation(internal.bridge.bridgeCreateTask, {
			instanceId: body.instanceId,
			title: body.title,
			description: typeof body.description === "string" ? body.description : "",
		});
		return jsonResponse({ ok: true, taskId });
	} catch (err) {
		return jsonResponse({ ok: false, error: errorMessage(err) }, 400);
	}
});
