---
name: seo-audit
description: "Audit a website's technical and on-page SEO and produce a prioritized fix list."
metadata:
  openclaw:
    emoji: "🔍"
---

# SEO Audit

Produce a prioritized list of fixes, each with evidence (URL, what you saw) and the expected impact.

## Crawl basics

```bash
curl -sI https://example.com | head -20                       # status, redirects, caching
curl -s https://example.com/robots.txt
curl -s https://example.com/sitemap.xml | head -50
```

## Per page checks (sample the homepage, top 10 pages and one of each template)
- **Indexability**: 200 status, no `noindex`, canonical points to itself, in the sitemap.
- **Title** (≤ 60 chars, primary keyword first, unique) and **meta description** (≤ 155 chars, a reason to click).
- **One H1** that matches intent; logical H2/H3 structure.
- **Content**: answers the query fully; no thin or duplicate pages; internal links to and from related pages.
- **Images**: descriptive `alt`, modern formats, explicit width/height.
- **Structured data**: valid JSON-LD for the page type (Organization, Product, Article, FAQ, Breadcrumb).
- **Performance**: Core Web Vitals (LCP < 2.5 s, INP < 200 ms, CLS < 0.1), e.g. with `npx lighthouse <url> --only-categories=performance,seo --output=json`.
- **Mobile**: viewport tag, tap targets, no horizontal scroll.

## Report format
| Priority | Issue | Pages | Fix | Effort |
Group by: blockers to indexing → content and intent gaps → technical polish.

## Tips
- Rankings depend on intent match more than tags; check what currently ranks for the target query.
- Do not recommend buying links or keyword stuffing.
