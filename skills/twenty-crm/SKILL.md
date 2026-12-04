---
name: twenty-crm
description: "Read and update CRM records (companies, people, opportunities) in Twenty at http://twenty:3000."
metadata:
  openclaw:
    emoji: "📇"
---

# Twenty CRM

Twenty is an open-source CRM at `http://twenty:3000`. Create an API key in
Settings → APIs & Webhooks and export it as `TWENTY_API_KEY`.

## REST API

```bash
# List companies
curl -s -H "Authorization: Bearer $TWENTY_API_KEY" "http://twenty:3000/rest/companies?limit=20"

# Create a person
curl -s -X POST http://twenty:3000/rest/people \
  -H "Authorization: Bearer $TWENTY_API_KEY" -H "Content-Type: application/json" \
  -d '{"name": {"firstName": "Ada", "lastName": "Lovelace"}, "emails": {"primaryEmail": "ada@example.com"}}'

# Update an opportunity stage
curl -s -X PATCH http://twenty:3000/rest/opportunities/<id> \
  -H "Authorization: Bearer $TWENTY_API_KEY" -H "Content-Type: application/json" \
  -d '{"stage": "MEETING"}'
```

A GraphQL endpoint is also available at `http://twenty:3000/graphql`.

## Tips
- Field names follow your workspace's data model; custom objects get their own `/rest/<plural>` routes.
- Use the `filter` query parameter instead of listing everything; the API playground (Settings → APIs) shows the syntax for your schema.
- Confirm before deleting records; deletes are soft but visible to the whole team.
