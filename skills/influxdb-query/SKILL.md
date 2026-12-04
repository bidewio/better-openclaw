---
name: influxdb-query
description: "Write and query time-series data with InfluxDB 2 at {{INFLUXDB_HOST}}:{{INFLUXDB_PORT}}."
metadata:
  openclaw:
    emoji: "📈"
---

# InfluxDB 2: Time Series

InfluxDB is at `http://{{INFLUXDB_HOST}}:{{INFLUXDB_PORT}}`. The org and bucket come from
`DOCKER_INFLUXDB_INIT_ORG` / `DOCKER_INFLUXDB_INIT_BUCKET` in `.env`. Create an API token in
the UI (Load Data → API Tokens) and export it as `INFLUX_TOKEN`.

## Write (line protocol)

```bash
curl -s -X POST "http://{{INFLUXDB_HOST}}:{{INFLUXDB_PORT}}/api/v2/write?org=$DOCKER_INFLUXDB_INIT_ORG&bucket=$DOCKER_INFLUXDB_INIT_BUCKET&precision=s" \
  -H "Authorization: Token $INFLUX_TOKEN" \
  --data-binary "cpu,host=web1 usage=42.5 $(date +%s)"
```

## Query (Flux)

```bash
curl -s -X POST "http://{{INFLUXDB_HOST}}:{{INFLUXDB_PORT}}/api/v2/query?org=$DOCKER_INFLUXDB_INIT_ORG" \
  -H "Authorization: Token $INFLUX_TOKEN" -H "Content-Type: application/vnd.flux" -H "Accept: application/csv" \
  --data 'from(bucket: "'"$DOCKER_INFLUXDB_INIT_BUCKET"'")
  |> range(start: -1h)
  |> filter(fn: (r) => r._measurement == "cpu")
  |> aggregateWindow(every: 5m, fn: mean)'
```

## Tips
- Tags are indexed, fields are not: filter on tags, store measurements as fields.
- Keep tag cardinality low (no user IDs or UUIDs as tags).
