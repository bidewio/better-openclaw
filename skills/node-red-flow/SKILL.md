---
name: node-red-flow
description: "Inspect and deploy Node-RED flows through its Admin API at {{NODERED_HOST}}:{{NODERED_PORT}}."
metadata:
  openclaw:
    emoji: "🔴"
---

# Node-RED Flows

Node-RED is at `http://{{NODERED_HOST}}:{{NODERED_PORT}}`. If `adminAuth` is enabled, get a
token first and send it as `Authorization: Bearer <token>`.

```bash
NR="http://{{NODERED_HOST}}:{{NODERED_PORT}}"

# Token (only when adminAuth is enabled)
curl -s -X POST "$NR/auth/token" -d "client_id=node-red-admin&grant_type=password&scope=*&username=$NODERED_USER&password=$NODERED_PASSWORD"

# Export all flows
curl -s -H "Node-RED-API-Version: v2" "$NR/flows" > flows.json

# Add one flow (tab) without touching the others
curl -s -X POST "$NR/flow" -H "Content-Type: application/json" -d @new-flow.json

# Installed nodes
curl -s -H "Accept: application/json" "$NR/nodes"
```

Flows exposing HTTP-in nodes are reachable at `$NR/<path>`.

## Tips
- `POST /flows` replaces every flow; prefer `POST /flow` for additions and keep a backup.
- Use the `Node-RED-Deployment-Type: nodes` header to restart only changed nodes.
