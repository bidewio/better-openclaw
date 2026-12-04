---
name: metabase-query
description: "Run saved questions and SQL against connected databases through Metabase at {{METABASE_HOST}}:{{METABASE_PORT}}."
metadata:
  openclaw:
    emoji: "📊"
---

# Metabase: BI Queries

Metabase is at `http://{{METABASE_HOST}}:{{METABASE_PORT}}`. Create an API key in
Admin → Settings → Authentication → API Keys and export it as `METABASE_API_KEY`.

```bash
MB="http://{{METABASE_HOST}}:{{METABASE_PORT}}"
H=(-H "x-api-key: $METABASE_API_KEY" -H "Content-Type: application/json")

# Databases Metabase can query
curl -s "${H[@]}" "$MB/api/database"

# Run a saved question (card)
curl -s "${H[@]}" -X POST "$MB/api/card/<cardId>/query"

# Ad hoc SQL against database 1
curl -s "${H[@]}" -X POST "$MB/api/dataset" \
  -d '{"database": 1, "type": "native", "native": {"query": "SELECT count(*) FROM orders"}}'

# Search dashboards and questions
curl -s "${H[@]}" "$MB/api/search?q=revenue"
```

## Tips
- Prefer existing saved questions; they encode the team's agreed metric definitions.
- Results are capped (2,000 rows by default for ad hoc queries); aggregate in SQL.
