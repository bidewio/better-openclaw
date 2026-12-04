import { getAuthUserId } from "@convex-dev/auth/server";
import type { GenericMutationCtx, GenericQueryCtx } from "convex/server";
import type { DataModel, Doc, Id, TableNames } from "../_generated/dataModel";

const DEFAULT_TENANT_ID = "default";

type Ctx = GenericQueryCtx<DataModel> | GenericMutationCtx<DataModel>;

/**
 * Mission Control is a single-workspace dashboard: every signed-in member and
 * every authenticated webhook shares the "default" tenant.
 *
 * Previously the tenant was the JWT subject, which with Convex Auth is
 * "<userId>|<sessionId>": each new login got a fresh, empty tenant and
 * webhook data (always "default") was invisible to signed-in users.
 */
export { DEFAULT_TENANT_ID };

/** Comma-separated allowlist of member emails; empty means any signed-in user. */
function allowedEmails(): Set<string> {
	return new Set(
		(process.env.MISSION_CONTROL_ALLOWED_EMAILS ?? "")
			.split(",")
			.map((e) => e.trim().toLowerCase())
			.filter(Boolean),
	);
}

/**
 * Tenant for the current caller, or "default" for unauthenticated calls.
 * Prefer requireAuthTenantId for anything user-facing.
 */
export async function getTenantId(ctx: Ctx): Promise<string> {
	const identity = await ctx.auth.getUserIdentity();
	if (!identity) return DEFAULT_TENANT_ID;
	return requireAuthTenantId(ctx);
}

/**
 * Require a signed-in member and return the workspace tenant ID.
 * When MISSION_CONTROL_ALLOWED_EMAILS is set, the user's email must be on it;
 * Password sign-up is otherwise open to anyone who can reach the deployment.
 */
export async function requireAuthTenantId(ctx: Ctx): Promise<string> {
	const identity = await ctx.auth.getUserIdentity();
	if (!identity) {
		throw new Error("Authentication required");
	}
	const allowed = allowedEmails();
	if (allowed.size > 0) {
		const userId = await getAuthUserId(ctx);
		const user = userId ? await ctx.db.get(userId) : null;
		const email = (user?.email ?? "").toLowerCase();
		if (!email || !allowed.has(email)) {
			throw new Error("Not a member of this workspace");
		}
	}
	return DEFAULT_TENANT_ID;
}

/**
 * Load a document by ID for the signed-in member, throwing "not found" when it
 * belongs to another tenant (so IDs from elsewhere cannot be probed or edited).
 */
export async function requireOwned<T extends TableNames>(
	ctx: Ctx,
	id: Id<T>,
	entityName: string,
): Promise<{ tenantId: string; doc: Doc<T> }> {
	const tenantId = await requireAuthTenantId(ctx);
	const doc = (await ctx.db.get(id)) as (Doc<T> & { tenantId?: string }) | null;
	assertTenant(doc, tenantId, entityName);
	return { tenantId, doc };
}

/**
 * Assert that a record belongs to the given tenant.
 * Throws a generic "not found" error to avoid leaking existence info.
 */
export function assertTenant<T extends { tenantId?: string }>(
	record: T | null,
	tenantId: string,
	entityName: string,
): asserts record is T & { tenantId: string } {
	if (!record || record.tenantId !== tenantId) {
		throw new Error(`${entityName} not found`);
	}
}

/**
 * Assert that a record belongs to the given tenant and return it.
 */
export function requireTenant<T extends { tenantId?: string }>(
	record: T | null,
	tenantId: string,
	entityName: string,
): T {
	if (!record || record.tenantId !== tenantId) {
		throw new Error(`${entityName} not found`);
	}
	return record;
}
