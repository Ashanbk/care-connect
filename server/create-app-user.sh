#!/bin/sh
# PostgreSQL's initdb runner executes this mounted script directly.
set -eu

psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" \
    --dbname "$POSTGRES_DB" \
    --set=app_password="$APP_DB_PASSWORD" <<'EOSQL'
CREATE ROLE vaccination_app LOGIN PASSWORD :'app_password';
GRANT CONNECT ON DATABASE vaccination TO vaccination_app;
GRANT USAGE ON SCHEMA public TO vaccination_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO vaccination_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vaccination_app;
REVOKE UPDATE, DELETE ON TABLE audit_events FROM vaccination_app;
EOSQL
