---
name: mysql-query
description: "Run SQL queries and inspect schemas on the stack's MySQL 8.4 at mysql:3306."
metadata:
  openclaw:
    emoji: "🐬"
---

# MySQL 8.4

MySQL 8.4 runs at `mysql:3306` inside the stack network. Credentials are in the stack's
`.env`: `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` (root: `MYSQL_ROOT_PASSWORD`).

## Query

```bash
mysql -h mysql -P 3306 -u "$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" \
  -e "SELECT table_name, table_rows FROM information_schema.tables WHERE table_schema = DATABASE();"
```

From the host instead of the network:

```bash
docker compose exec mysql mysql -u "$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SHOW TABLES;"
```

## Inspect a table

```sql
SHOW CREATE TABLE orders;
EXPLAIN SELECT * FROM orders WHERE customer_id = 42;
```

## Back up

```bash
docker compose exec mysql mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" --single-transaction "$MYSQL_DATABASE" > backup.sql
```

## Tips
- Use the application user, not root, for routine queries.
- Add `LIMIT` to exploratory queries; wrap data changes in a transaction and confirm before `COMMIT`.
