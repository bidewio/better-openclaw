---
name: airbyte-sync
description: "Trigger and monitor Airbyte data syncs between sources and destinations at http://airbyte:8000."
metadata:
  openclaw:
    emoji: "🔗"
---

# Airbyte: Data Integration

Airbyte runs at `http://airbyte:8000`. The public API lives under `/api/public/v1`.
Create an application in Settings → Applications, exchange its client credentials for a
token, and export it as `AIRBYTE_TOKEN`.

```bash
curl -s -X POST http://airbyte:8000/api/public/v1/applications/token \
  -H "Content-Type: application/json" \
  -d '{"client_id": "'"$AIRBYTE_CLIENT_ID"'", "client_secret": "'"$AIRBYTE_CLIENT_SECRET"'"}'
```

## Connections and syncs

```bash
# List connections
curl -s -H "Authorization: Bearer $AIRBYTE_TOKEN" http://airbyte:8000/api/public/v1/connections

# Start a sync
curl -s -X POST http://airbyte:8000/api/public/v1/jobs \
  -H "Authorization: Bearer $AIRBYTE_TOKEN" -H "Content-Type: application/json" \
  -d '{"connectionId": "<connectionId>", "jobType": "sync"}'

# Job status
curl -s -H "Authorization: Bearer $AIRBYTE_TOKEN" http://airbyte:8000/api/public/v1/jobs/<jobId>
```

## Tips
- Tokens are short-lived; request a new one when calls return 401.
- `jobType: "reset"` clears destination data; confirm with the user first.
