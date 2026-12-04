---
name: clickhouse-query
description: "Run fast analytical SQL on ClickHouse over HTTP at {{CLICKHOUSE_HOST}}:{{CLICKHOUSE_HTTP_PORT}}."
metadata:
  openclaw:
    emoji: "🟡"
---

# ClickHouse: Analytics SQL

ClickHouse is at `{{CLICKHOUSE_HOST}}`, HTTP port `{{CLICKHOUSE_HTTP_PORT}}`, native port
`{{CLICKHOUSE_TCP_PORT}}`. Credentials: `CLICKHOUSE_USER` / `CLICKHOUSE_PASSWORD` in `.env`.

## Query over HTTP

```bash
curl -s "http://{{CLICKHOUSE_HOST}}:{{CLICKHOUSE_HTTP_PORT}}/" \
  --user "$CLICKHOUSE_USER:$CLICKHOUSE_PASSWORD" \
  --data-binary "SELECT count() FROM system.tables FORMAT JSON"
```

## Create a table and insert

```bash
Q() { curl -s "http://{{CLICKHOUSE_HOST}}:{{CLICKHOUSE_HTTP_PORT}}/" --user "$CLICKHOUSE_USER:$CLICKHOUSE_PASSWORD" --data-binary "$1"; }
Q "CREATE TABLE IF NOT EXISTS events (ts DateTime, user_id UInt64, name String) ENGINE = MergeTree ORDER BY (name, ts)"
Q "INSERT INTO events FORMAT JSONEachRow {\"ts\":\"2026-01-01 00:00:00\",\"user_id\":1,\"name\":\"signup\"}"
Q "SELECT name, count() FROM events GROUP BY name ORDER BY count() DESC FORMAT PrettyCompact"
```

## Tips
- Choose `ORDER BY` to match your most common filters; it is the primary index.
- Insert in batches (thousands of rows), not row by row.
- `FORMAT JSON` or `JSONEachRow` output is easiest to parse.
