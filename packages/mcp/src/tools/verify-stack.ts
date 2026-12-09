import { parseLockfile, verifyLockfile } from "@better-openclaw/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerVerifyStack(server: McpServer): void {
	server.registerTool(
		"verify-stack",
		{
			title: "Verify Stack",
			description:
				"Check a stack.lock.json: regenerates the stack from the lockfile's recorded input and reports whether it gives the same stack hash, and which files would differ (for example after a better-openclaw upgrade). Pass the file's content.",
			inputSchema: {
				lockfile: z.string().describe("Content of stack.lock.json"),
			},
		},
		async ({ lockfile }) => {
			try {
				const result = verifyLockfile(parseLockfile(lockfile));
				return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
			} catch (err) {
				return {
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
						},
					],
					isError: true,
				};
			}
		},
	);
}
