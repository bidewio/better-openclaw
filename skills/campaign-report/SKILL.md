---
name: campaign-report
description: "Build a weekly or campaign marketing report from web analytics with insights and next actions."
metadata:
  openclaw:
    emoji: "📈"
---

# Marketing Campaign Report

Pull numbers from whichever analytics the stack runs (Plausible, Umami, PostHog, Matomo,
OpenPanel) and turn them into decisions.

## Structure
1. **Headline**: one sentence on what changed and why it matters.
2. **KPIs vs target and previous period**: visitors, signups/leads, conversion rate, revenue, CAC where available.
3. **By channel**: source/medium (UTM) table with visits, conversions, conversion rate.
4. **Top content**: pages and posts driving conversions, not just traffic.
5. **What worked / what didn't**, each with evidence.
6. **Next actions**: 3–5 specific changes with owner and expected effect.

## Rules
- Compare like-for-like periods; note seasonality and tracking changes.
- Distinguish correlation from causation; flag small sample sizes.
- Never report a number you could not trace to a query.
