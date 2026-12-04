---
name: airflow-dag
description: "List, trigger and monitor Apache Airflow 2 DAG runs at http://airflow:8080."
metadata:
  openclaw:
    emoji: "🌪️"
---

# Apache Airflow

Airflow 2.10 runs at `http://airflow:8080`. The stable REST API uses basic auth with the
web user from the stack's `.env` (`_AIRFLOW_WWW_USER_USERNAME` / `_AIRFLOW_WWW_USER_PASSWORD`).

## DAGs

```bash
AUTH="$_AIRFLOW_WWW_USER_USERNAME:$_AIRFLOW_WWW_USER_PASSWORD"

# List DAGs
curl -s -u "$AUTH" "http://airflow:8080/api/v1/dags?limit=50"

# Unpause a DAG
curl -s -u "$AUTH" -X PATCH -H "Content-Type: application/json" \
  "http://airflow:8080/api/v1/dags/<dag_id>" -d '{"is_paused": false}'
```

## Trigger and monitor a run

```bash
# Trigger with run configuration
curl -s -u "$AUTH" -X POST -H "Content-Type: application/json" \
  "http://airflow:8080/api/v1/dags/<dag_id>/dagRuns" -d '{"conf": {"date": "2026-01-01"}}'

# Run state
curl -s -u "$AUTH" "http://airflow:8080/api/v1/dags/<dag_id>/dagRuns/<dag_run_id>"

# Task logs (try number starts at 1)
curl -s -u "$AUTH" "http://airflow:8080/api/v1/dags/<dag_id>/dagRuns/<dag_run_id>/taskInstances/<task_id>/logs/1"
```

## Tips
- The basic-auth API backend must be enabled (`AIRFLOW__API__AUTH_BACKENDS=airflow.api.auth.backend.basic_auth`).
- Airflow 3 moved to `/api/v2` with token auth; these calls are for Airflow 2.
