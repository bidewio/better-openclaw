---
name: posthog-analytics
description: "Capture events and query product analytics with HogQL in self-hosted PostHog at {{POSTHOG_HOST}}:{{POSTHOG_PORT}}."
metadata:
  openclaw:
    emoji: "🦔"
---

# PostHog: Product Analytics

PostHog is at `http://{{POSTHOG_HOST}}:{{POSTHOG_PORT}}`. Use the project API key
(`POSTHOG_PROJECT_KEY`, public) to send events and a personal API key
(`POSTHOG_PERSONAL_API_KEY`) to read data. Both are in Project and Account settings.

## Capture an event

```bash
curl -s -X POST "http://{{POSTHOG_HOST}}:{{POSTHOG_PORT}}/capture/" -H "Content-Type: application/json" \
  -d '{"api_key": "'"$POSTHOG_PROJECT_KEY"'", "event": "report_generated", "distinct_id": "agent", "properties": {"rows": 120}}'
```

## Query with HogQL

```bash
curl -s -X POST "http://{{POSTHOG_HOST}}:{{POSTHOG_PORT}}/api/projects/<projectId>/query/" \
  -H "Authorization: Bearer $POSTHOG_PERSONAL_API_KEY" -H "Content-Type: application/json" \
  -d '{"query": {"kind": "HogQLQuery", "query": "SELECT event, count() FROM events WHERE timestamp > now() - INTERVAL 7 DAY GROUP BY event ORDER BY count() DESC LIMIT 20"}}'
```

## Tips
- Never put personal data in event names; use properties and respect the project's data settings.
- Use `distinct_id` consistently so events join to the same person.
