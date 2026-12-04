---
name: langfuse-trace
description: "Inspect LLM traces, costs and scores in the stack's Langfuse at http://langfuse:3000."
metadata:
  openclaw:
    emoji: "📊"
---

# Langfuse: LLM Tracing

Langfuse records traces, generations, costs and evaluation scores for LLM calls.
It runs at `http://langfuse:3000`. API keys are created per project in the Langfuse UI
(Settings → API Keys); export them as `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`.

## Read traces (public API, basic auth = public key : secret key)

```bash
curl -s -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" \
  "http://langfuse:3000/api/public/traces?limit=20&orderBy=timestamp.desc"
```

Fetch one trace with all observations:

```bash
curl -s -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" "http://langfuse:3000/api/public/traces/<traceId>"
```

## Score a trace (evaluation, user feedback)

```bash
curl -s -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" -H "Content-Type: application/json" \
  -X POST http://langfuse:3000/api/public/scores \
  -d '{"traceId": "<traceId>", "name": "helpfulness", "value": 0.9}'
```

## Instrument code

Set `LANGFUSE_HOST=http://langfuse:3000` plus the two keys, then use the Langfuse SDK
(`pip install langfuse` / `npm i langfuse`) or its OpenTelemetry integration.

## Tips
- Filter traces by `userId`, `sessionId`, `name` or `tags` query parameters.
- Costs come from model prices configured in Langfuse; check them before reporting spend.
