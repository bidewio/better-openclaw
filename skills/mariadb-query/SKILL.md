---
name: mariadb-query
description: "Run SQL queries and inspect schemas on the stack's MariaDB 11 at mariadb:3306."
metadata:
  openclaw:
    emoji: "🦭"
---

# MariaDB 11

MariaDB 11 runs at `mariadb:3306` inside the stack network. Credentials are in the stack's
`.env`: `MARIADB_USER`, `MARIADB_PASSWORD`, `MARIADB_DATABASE` (root: `MARIADB_ROOT_PASSWORD`).

## Query

```bash
mariadb -h mariadb -P 3306 -u "$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE" \
  -e "SELECT table_name, table_rows FROM information_schema.tables WHERE table_schema = DATABASE();"
```

From the host instead of the network:

```bash
docker compose exec mariadb mariadb -u "$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE" -e "SHOW TABLES;"
```

## Inspect a table

```sql
SHOW CREATE TABLE orders;
EXPLAIN SELECT * FROM orders WHERE customer_id = 42;
```

## Back up

```bash
docker compose exec mariadb mariadb-dump -u root -p"$MARIADB_ROOT_PASSWORD" --single-transaction "$MARIADB_DATABASE" > backup.sql
```

## Tips
- Use the application user, not root, for routine queries.
- Add `LIMIT` to exploratory queries; wrap data changes in a transaction and confirm before `COMMIT`.
