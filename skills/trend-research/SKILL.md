---
name: trend-research
description: "Find what people discussed about a topic in the last 30 days across Reddit, Hacker News, YouTube and the web."
metadata:
  openclaw:
    emoji: "📡"
---

# Trend Research (Last 30 Days)

Use SearXNG's time filter to see what is being said now, then summarize with sources.

```bash
S="http://{{SEARXNG_HOST}}:{{SEARXNG_PORT}}/search"
curl -s "$S?q=<topic>&time_range=month&format=json" | jq '.results[] | {title, url, publishedDate}'
curl -s "$S?q=<topic>+site:reddit.com&time_range=month&format=json"
curl -s "$S?q=<topic>+site:news.ycombinator.com&time_range=month&format=json"
curl -s "$S?q=<topic>&categories=videos&time_range=month&format=json"
```

Hacker News also has a public search API:

```bash
curl -s "https://hn.algolia.com/api/v1/search?query=<topic>&numericFilters=created_at_i>$(date -d '30 days ago' +%s)"
```

## Synthesize
- Themes that recur across sources, with 2–3 links each.
- What changed this month vs before (launches, releases, controversies).
- Sentiment and the strongest arguments on each side.
- Open questions and what to watch next.

For a ready-made tool covering more platforms, see the external `last30days` skill
(`install-external.sh research`).
