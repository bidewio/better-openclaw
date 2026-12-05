---
name: saleor-commerce
description: "Manage products, orders and stock through the Saleor GraphQL API at http://saleor:8000/graphql/."
metadata:
  openclaw:
    emoji: "🛒"
---

# Saleor Commerce

Saleor runs at `http://saleor:8000/graphql/`. Every call is a GraphQL POST. Staff
operations need a JWT from a staff account; public product queries do not.

## Authenticate (staff)

```bash
TOKEN=$(curl -s http://saleor:8000/graphql/ -H "Content-Type: application/json" \
  -d '{"query":"mutation($e:String!,$p:String!){tokenCreate(email:$e,password:$p){token errors{message}}}","variables":{"e":"'"$SALEOR_STAFF_EMAIL"'","p":"'"$SALEOR_STAFF_PASSWORD"'"}}' \
  | jq -r .data.tokenCreate.token)
```

## Read

```bash
# Products in a channel
curl -s http://saleor:8000/graphql/ -H "Content-Type: application/json" \
  -d '{"query":"{ products(first: 20, channel: \"default-channel\") { edges { node { id name } } } }"}'

# Recent orders (staff)
curl -s http://saleor:8000/graphql/ -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"{ orders(first: 20, sortBy:{field: CREATED_AT, direction: DESC}) { edges { node { number status total { gross { amount currency } } } } } }"}'
```

## Write

```bash
curl -s http://saleor:8000/graphql/ -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"mutation($id:ID!){productUpdate(id:$id,input:{name:\"New name\"}){product{id name} errors{field message}}}","variables":{"id":"<product-id>"}}'
```

## Tips
- Check `errors` in every mutation result; Saleor returns HTTP 200 even when a mutation fails.
- Prices and stock are per channel and per warehouse. Name the channel in every product query.
- Never cancel, refund or fulfil orders without explicit confirmation.
