---
name: mcp-toolbox
description: "Query the stack's PostgreSQL through Google's MCP Toolbox for Databases at {{MCP_TOOLBOX_URL}}: list tables, inspect schemas and run SQL."
metadata:
  openclaw:
    emoji: "🧮"
---

# MCP Toolbox for Databases Skill

The stack runs Google's MCP Toolbox with its prebuilt PostgreSQL toolset,
connected to the stack's PostgreSQL. Add it to your MCP servers as a
Streamable HTTP server:

```json
{ "mcpServers": { "toolbox": { "url": "{{MCP_TOOLBOX_URL}}" } } }
```

## Tools

- `list_tables`: tables with their columns, constraints and indexes. Start
  here before writing SQL.
- `execute_sql`: run one SQL statement.
- Further prebuilt tools cover active queries, locks, table sizes and
  invalid indexes; list the server's tools to see them all.

## Rules

- Look at the schema before querying; don't guess column names.
- Read first. Before any `INSERT`, `UPDATE`, `DELETE`, `ALTER` or `DROP`, tell
  the user exactly what will change and wait for a yes.
- Add `LIMIT` to exploratory queries on large tables.
- The toolset connects as the stack's database owner. For a narrower role,
  create one in PostgreSQL and set `POSTGRES_USER`/`POSTGRES_PASSWORD` for the
  `mcp-toolbox` service to it.
