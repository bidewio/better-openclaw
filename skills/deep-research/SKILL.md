---
name: deep-research
description: "Answer research questions with multiple searches, full-page reading and cited sources, using SearXNG and Browserless."
metadata:
  openclaw:
    emoji: "🔭"
---

# Deep Research

Combine the stack's SearXNG search with Browserless page rendering to answer questions that need
several sources. Every claim in the answer must trace to a page you actually read.

## Method
1. **Plan**: split the question into 3–6 sub-questions; note what would change the answer.
2. **Search** each sub-question (vary wording; add the year for current facts):
   ```bash
   curl -s "http://{{SEARXNG_HOST}}:{{SEARXNG_PORT}}/search?q=<query>&format=json" | jq '.results[:8][] | {title, url, content}'
   ```
3. **Read** the most promising 2–4 results per sub-question in full:
   ```bash
   curl -s -X POST "http://{{BROWSERLESS_HOST}}:{{BROWSERLESS_PORT}}/content?token=$BROWSERLESS_TOKEN" \
     -H "Content-Type: application/json" -d '{"url": "<url>"}'
   ```
4. **Cross-check**: look for disagreement between sources and search specifically to resolve it.
   Prefer primary sources (official docs, filings, papers) over aggregators.
5. **Write**: lead with the answer, then supporting points, each followed by its source URL.
   State uncertainty and anything you could not verify.

## Tips
- Record each source's publication date; discard stale results for fast-moving topics.
- Stop when every part of the question is answered by something you read, not after a fixed number of searches.
