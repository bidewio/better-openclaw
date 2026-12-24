# Firecrawl's queue database (NuQ): ghcr.io/bidewio/firecrawl-nuq-postgres.
# From firecrawl/firecrawl v2.11.900 apps/nuq-postgres, which upstream builds
# from source (no pinned image): PostgreSQL 17 with pg_cron preloaded and the
# NuQ schema. nuq.sql is vendored at that tag; bump it with the Firecrawl image.
ARG PG_MAJOR=17
FROM postgres:${PG_MAJOR}-bookworm
ARG PG_MAJOR

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends "postgresql-${PG_MAJOR}-cron"; \
    rm -rf /var/lib/apt/lists/*

# Preloaded before the first start: init scripts run after it.
RUN set -eux; \
    conf_sample="/usr/share/postgresql/${PG_MAJOR}/postgresql.conf.sample"; \
    sed -ri "s/^#?shared_preload_libraries\s*=.*/shared_preload_libraries = 'pg_cron'/" "$conf_sample"; \
    printf "\n# Added for pg_cron\ncron.database_name = 'postgres'\n" >> "$conf_sample"

COPY nuq.sql /docker-entrypoint-initdb.d/010-nuq.sql
