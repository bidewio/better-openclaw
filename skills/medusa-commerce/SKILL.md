---
name: medusa-commerce
description: "Manage products, orders and inventory through the Medusa v2 Admin API at http://medusa:9002."
metadata:
  openclaw:
    emoji: "🛒"
---

# Medusa Commerce

Medusa v2 runs at `http://medusa:9002`. Admin routes need a token from an admin user;
storefront routes need a publishable API key.

## Authenticate (admin)

```bash
TOKEN=$(curl -s -X POST http://medusa:9002/auth/user/emailpass \
  -H "Content-Type: application/json" \
  -d '{"email": "'"$MEDUSA_ADMIN_EMAIL"'", "password": "'"$MEDUSA_ADMIN_PASSWORD"'"}' | jq -r .token)
```

## Admin API

```bash
# Products
curl -s -H "Authorization: Bearer $TOKEN" "http://medusa:9002/admin/products?limit=20"

# Recent orders
curl -s -H "Authorization: Bearer $TOKEN" "http://medusa:9002/admin/orders?limit=20&order=-created_at"

# Update a product
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  http://medusa:9002/admin/products/<id> -d '{"title": "New title"}'
```

## Store API

```bash
curl -s -H "x-publishable-api-key: $MEDUSA_PUBLISHABLE_KEY" "http://medusa:9002/store/products?limit=10"
```

## Tips
- Prices are in the smallest currency unit only on v1; v2 stores decimal amounts. Check before editing.
- Never cancel or refund orders without explicit confirmation.
