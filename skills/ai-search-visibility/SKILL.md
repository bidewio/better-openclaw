---
name: ai-search-visibility
description: "Improve how often AI assistants (ChatGPT, Claude, Gemini, Perplexity, AI Overviews) find and cite a site."
metadata:
  openclaw:
    emoji: "🤖"
---

# AI Search Visibility (GEO/AEO)

AI assistants answer from pages they can fetch, parse and trust. Optimize for being quoted, not
just ranked.

## Access
- `robots.txt` allows the assistant crawlers you want (e.g. `GPTBot`, `OAI-SearchBot`, `ClaudeBot`,
  `Claude-SearchBot`, `PerplexityBot`, `Google-Extended`); decide deliberately which to block.
- Key content renders without JavaScript: `curl -s <url> | grep -c "<key phrase>"` should be > 0.
- Publish `/llms.txt`: a short Markdown index of your most important pages with one-line descriptions.

## Content that gets cited
- Lead each page with a direct 1–2 sentence answer, then detail.
- Use explicit, checkable facts: numbers, dates, prices, comparisons, named sources.
- One question per section with the question as the heading; add FAQ JSON-LD where it fits.
- Keep pages current and dated; stale pages lose citations.

## Presence beyond your site
Assistants lean on third-party sources: be accurately listed on review sites, directories,
Wikipedia/Wikidata (if notable), GitHub, and in community discussions.

## Measure
Ask the main assistants your top 20 buyer questions monthly; record whether you are mentioned,
cited (linked) and described correctly. Track referral traffic from assistant domains in analytics.
