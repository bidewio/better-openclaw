---
name: competitor-analysis
description: "Research competitors' positioning, pricing, features and messaging and find gaps to exploit."
metadata:
  openclaw:
    emoji: "🕵️"
---

# Competitor Analysis

Use SearXNG to find competitors and Browserless to read their pages.

```bash
curl -s "http://{{SEARXNG_HOST}}:{{SEARXNG_PORT}}/search?q=<category>+alternatives&format=json" | jq '.results[:10][] | {title, url}'
curl -s -X POST "http://{{BROWSERLESS_HOST}}:{{BROWSERLESS_PORT}}/content?token=$BROWSERLESS_TOKEN" \
  -H "Content-Type: application/json" -d '{"url": "https://competitor.com/pricing"}'
```

## For each competitor capture
Homepage promise · target customer · pricing (tiers, limits, free plan) · key features · proof
(customers, numbers) · channels they rely on · recent launches · reviews (praise and complaints).

## Output
1. Comparison table across competitors and you.
2. Positioning map: where everyone clusters, where there is space.
3. Gaps: complaints in their reviews you solve; segments they ignore.
4. Recommendations: messaging angles, comparison pages, features to prioritize.

## Rules
Use public information only; date every price you record; do not imply affiliation in comparisons.
