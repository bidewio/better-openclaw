import { homedir } from "node:os";
import { join } from "node:path";
import { OperationsLogger } from "@better-openclaw/core";
import { FileSink } from "@better-openclaw/core/logger/sinks/file-sink";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as Sentry from "@sentry/node";
import { registerPresetsResource } from "./resources/presets.js";
import { registerServicesResource } from "./resources/services.js";
import { registerSkillsResource } from "./resources/skills.js";
import { registerGenerateStack } from "./tools/generate-stack.js";
import { registerGetPreset } from "./tools/get-preset.js";
import { registerGetService } from "./tools/get-service.js";
import { registerListPresets } from "./tools/list-presets.js";
import { registerListServices } from "./tools/list-services.js";
import { registerListSkillPacks } from "./tools/list-skill-packs.js";
import { registerResolveDeps } from "./tools/resolve-deps.js";
import { registerSearchServices } from "./tools/search-services.js";
import { registerSuggestServices } from "./tools/suggest-services.js";
import { registerValidateStack } from "./tools/validate-stack.js";
import { registerVerifyStack } from "./tools/verify-stack.js";

Sentry.init({
	dsn:
		process.env.SENTRY_DSN ??
		"https://8671296332ea939201cb770ac168f468@o4509132329254912.ingest.us.sentry.io/4509650592399360",
	release: process.env.RELEASE,
	environment: process.env.NODE_ENV,
	tracesSampleRate: 1.0,
	sendDefaultPii: true,
});

export function createServer(): McpServer {
	const server = Sentry.wrapMcpServerWithSentry(
		new McpServer({
			name: "better-openclaw",
			version: "1.0.31",
		}),
	);

	// Create operations logger for MCP tool calls
	const logger = new OperationsLogger({
		source: "mcp",
		sinks: [
			new FileSink({
				logDir: join(homedir(), ".better-openclaw", "logs"),
				filename: "mcp-operations",
			}),
		],
		minLevel: "info",
	});

	// Tools
	registerListServices(server);
	registerGetService(server);
	registerSearchServices(server);
	registerListPresets(server);
	registerGetPreset(server);
	registerListSkillPacks(server);
	registerResolveDeps(server);
	registerValidateStack(server);
	registerGenerateStack(server, logger);
	registerSuggestServices(server);
	registerVerifyStack(server);

	// Resources
	registerServicesResource(server);
	registerPresetsResource(server);
	registerSkillsResource(server);

	return server;
}
