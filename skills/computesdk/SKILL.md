---
name: computesdk
description: "Run code in disposable cloud sandboxes through ComputeSDK (Modal, E2B, Daytona and more behind one API). Use for untrusted or heavy code that shouldn't run on this server."
metadata:
  openclaw:
    emoji: "☁️"
---

# ComputeSDK Skill

[ComputeSDK](https://www.computesdk.com) is a hosted router for sandboxes: one
API that creates a sandbox on a provider it picks (or you pick) and falls back
between them. Usage is billed to the `COMPUTE_API_KEY` account. If the key is
empty, tell the user to set `COMPUTE_API_KEY` in `.env` and stop.

## REST

```bash
API=https://platform.computesdk.com/api/v1
AUTH="Authorization: Bearer $COMPUTE_API_KEY"

# create
ID=$(curl -sf "$API/sandboxes" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq -r '.id // .sandbox.id')

# run a command
curl -sf "$API/sandboxes/$ID/commands" -H "$AUTH" \
  -H 'Content-Type: application/json' -H 'Accept: application/json' \
  -d '{"command":"python3 -c \"print(2**64)\""}'

# always destroy it when done
curl -sf -X DELETE "$API/sandboxes/$ID" -H "$AUTH"
```

## TypeScript

```ts
import { compute } from "computesdk"; // npm i computesdk

const sandbox = await compute.instances.create();
try {
	console.log((await sandbox.runCommand("echo hello")).stdout);
} finally {
	await sandbox.destroy();
}
```

## MCP

`https://platform.computesdk.com/mcp`, with the same bearer key.

## Rules

- Destroy every sandbox you create, even after an error: they cost money while
  they run.
- Don't put the stack's own secrets into a sandbox.
- Copy results out before destroying; nothing persists.
