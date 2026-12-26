#!/usr/bin/env bash
# Throwaway database only. Requires PostgreSQL, PostgREST, libfaketime,
# and a sandbox MP4 supplied by the tester. Does not call external services.
: "${TEST_REEL:?Path to a fictional vertical MP4}"
: "${FAKETIME_LIB:?Path to libfaketime.so.1}"
export TEST_REEL="$(realpath "$TEST_REEL")"
export FAKETIME_LIB="$(realpath "$FAKETIME_LIB")"
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -x "$PG_BIN/initdb" ] || { echo "PostgreSQL server binaries not found; set PG_BIN" >&2; exit 2; }
command -v postgrest >/dev/null || { echo "postgrest not found on PATH" >&2; exit 2; }
if [ "$(uname)" = Darwin ]; then export LC_ALL="${LC_ALL:-en_US.UTF-8}"; fi

WORK="$(mktemp -d)"
PGRST_PID=""
RUN_AS=()
if [ "$(id -u)" = 0 ]; then
  # initdb refuses to run as root (same as test-portal-sandbox.sh).
  id -u pgsandbox >/dev/null 2>&1 || useradd -r -M -s /usr/sbin/nologin pgsandbox
  chown pgsandbox "$WORK"
  RUN_AS=(runuser -u pgsandbox --)
fi
cleanup() {
  [ -n "$PGRST_PID" ] && kill "$PGRST_PID" 2>/dev/null || true
  ${RUN_AS[@]+"${RUN_AS[@]}"} "$PG_BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

${RUN_AS[@]+"${RUN_AS[@]}"} "$PG_BIN/initdb" -D "$WORK/data" -U supabase_admin --auth=trust >/dev/null
${RUN_AS[@]+"${RUN_AS[@]}"} "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-c listen_addresses='127.0.0.1' -k '' -p 55481" -l "$WORK/log" -w start >/dev/null
psql_as() { local role="$1"; shift; "$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 55481 -U "$role" "$@"; }

psql_as supabase_admin -d postgres -c "create database sandbox"
psql_as supabase_admin -d sandbox -f "$ROOT/supabase/tests/sandbox/bootstrap.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  sed -E 's/^create extension if not exists pg_(cron|net);/-- sandbox: pg_\1 stubbed/' "$f" \
    | psql_as postgres -d sandbox --single-transaction -v VERBOSITY=terse -o /dev/null 2>"$WORK/err" \
    || { echo "FAILED applying $(basename "$f")"; cat "$WORK/err"; exit 1; }
done
psql_as postgres -d sandbox -f "$ROOT/supabase/tests/sandbox/fixtures.sql" -o /dev/null
# The UI suites test their own screens with fictional clients that have no core
# keyword list: they run with the recorded exception, as the legacy SQL suites do.
psql_as supabase_admin -d sandbox -f "$ROOT/supabase/tests/sandbox/core_keyword_legacy_exempt.sql" -o /dev/null
psql_as postgres -d sandbox -f "$ROOT/supabase/tests/sandbox/${UI_FIXTURES:-posts_ui_fixtures.sql}" -o /dev/null
digest="$(sha256sum "$TEST_REEL" | cut -d' ' -f1)"
sed -e "s/sha text:=repeat('a',64)/sha text:='$digest'/" -e 's/^rollback;$/commit;/' "$ROOT/supabase/tests/sandbox/authority_v3.test.sql" > "$WORK/fixture.sql"
psql_as supabase_admin -d sandbox -f "$WORK/fixture.sql"
${RUN_AS[@]+"${RUN_AS[@]}"} "$PG_BIN/pg_ctl" -D "$WORK/data" -m fast -w stop
${RUN_AS[@]+"${RUN_AS[@]}"} env LD_PRELOAD="$FAKETIME_LIB" FAKETIME_DONT_FAKE_MONOTONIC=1 FAKETIME="@2027-03-02 10:00:10" TZ=America/Chicago "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-c listen_addresses='127.0.0.1' -k '' -p 55481" -l "$WORK/log" -w start
# Simulate the normal page recheck at the actual scheduled delivery date.
psql_as supabase_admin -d sandbox <<'SQL'
begin;
set local session_replication_role=replica;
insert into owner_page_checks(client_id,requested_url,url_norm,final_url,http_status,verdict,method,source_ref,checked_at)
select client_id,requested_url,url_norm,final_url,200,'live','http','Sandbox recheck',now()
from owner_page_checks where requested_url='https://a.example.test/drains';
commit;
SQL
# PostgREST connects as authenticator and switches to the JWT's role.
# (the bootstrap creates it, as production has it)

JWT_SECRET="$(openssl rand -hex 32)"
PGRST_PORT="${PGRST_PORT:-54330}"
cat > "$WORK/postgrest.conf" <<CONF
db-uri = "postgres://authenticator@/sandbox?host=127.0.0.1&port=55481"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$JWT_SECRET"
server-host = "127.0.0.1"
server-port = $PGRST_PORT
CONF
# PGRST_MAX_ROWS caps every response like a hosted API's db-max-rows, so a
# spec can prove its reads are complete past the cap (citations-ui uses 1000).
if [ -n "${PGRST_MAX_ROWS:-}" ]; then echo "db-max-rows = $PGRST_MAX_ROWS" >> "$WORK/postgrest.conf"; fi
postgrest "$WORK/postgrest.conf" >"$WORK/postgrest.log" 2>&1 &
PGRST_PID=$!
for _ in $(seq 1 50); do curl -sf "http://127.0.0.1:$PGRST_PORT/" >/dev/null && break; sleep 0.2; done

cd "$ROOT"
JWT_SECRET="$JWT_SECRET" PGRST_URL="http://127.0.0.1:$PGRST_PORT" \
  PSQL="$PG_BIN/psql -X -q -t -A -h 127.0.0.1 -p 55481 -U postgres -d sandbox" \
  PSQL_ADMIN="$PG_BIN/psql -X -q -t -A -h 127.0.0.1 -p 55481 -U supabase_admin -d sandbox" \
  node --no-warnings "${UI_SPEC:-tests/authority-retry.mjs}"
