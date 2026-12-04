---
name: email-sequence
description: "Write lifecycle email sequences (welcome, onboarding, nurture, win-back) with timing and goals."
metadata:
  openclaw:
    emoji: "📧"
---

# Email Sequences

## Define first
Trigger (what starts it), goal (the one action), exit condition (what ends it early), audience segment.

## Common sequences
- **Welcome (3–5 emails, days 0–7)**: deliver the promise, one quick win, story/why, social proof, the offer.
- **Onboarding**: one email per activation step; stop each email once the user completes the step.
- **Nurture (weekly)**: one useful idea per email; soft CTA.
- **Win-back (2–3 emails)**: what's new, a reason to return, a clear last call.

## Each email
Subject (≤ 45 chars, specific), preview text, one idea, one CTA, plain-text friendly, sender a real person.

## Deliverability
Authenticate the sending domain (SPF, DKIM, DMARC), warm new domains slowly, include an unsubscribe
link and physical address, never send to purchased lists.

## Output
A table: # · send delay · subject · preview · goal · body. Then each email in full.
Load into Listmonk or Mautic if they are in the stack.
