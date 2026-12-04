---
name: mautic-campaign
description: "Manage marketing contacts, segments and campaigns in Mautic at http://mautic."
metadata:
  openclaw:
    emoji: "📬"
---

# Mautic: Marketing Automation

Mautic runs at `http://mautic` (port 80). Enable the API in Configuration → API Settings
(with HTTP basic auth) and use a Mautic user's credentials as `MAUTIC_USER` / `MAUTIC_PASSWORD`.

## Contacts

```bash
# Search contacts
curl -s -u "$MAUTIC_USER:$MAUTIC_PASSWORD" "http://mautic/api/contacts?search=email:ada@example.com"

# Create or update a contact (matched on unique fields such as email)
curl -s -u "$MAUTIC_USER:$MAUTIC_PASSWORD" -X POST http://mautic/api/contacts/new \
  -d "email=ada@example.com" -d "firstname=Ada" -d "tags[]=newsletter"
```

## Segments and campaigns

```bash
# Add a contact to a segment
curl -s -u "$MAUTIC_USER:$MAUTIC_PASSWORD" -X POST "http://mautic/api/segments/<segmentId>/contact/<contactId>/add"

# Add a contact to a campaign
curl -s -u "$MAUTIC_USER:$MAUTIC_PASSWORD" -X POST "http://mautic/api/campaigns/<campaignId>/contact/<contactId>/add"

# List campaigns
curl -s -u "$MAUTIC_USER:$MAUTIC_PASSWORD" "http://mautic/api/campaigns?limit=20"
```

## Tips
- Respect consent: never add contacts to email campaigns without an opt-in field set.
- Campaign actions run on Mautic's cron; changes are not instant.
