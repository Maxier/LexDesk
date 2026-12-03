#!/bin/sh
# Executed inside PostgreSQL while the previous API and worker are stopped.
set -eu
oa=$1
workflow=$2
forms=$3
for name in "$oa" "$workflow" "$forms"; do
  case "$name" in ''|*[!a-z0-9_]*) echo "Invalid database name" >&2; exit 1;; esac
done
[ "$oa" != "$workflow" ] && [ "$oa" != "$forms" ] && [ "$forms" != "$workflow" ] || exit 1
tmp=$(mktemp -d)
trap 'rm -f "$tmp"/*; rmdir "$tmp"' EXIT
query() { psql -XqAt -v ON_ERROR_STOP=1 -U lexdesk -d "$1" -c "$2"; }
marked() {
  [ "$(query "$1" "SELECT to_regclass('public.ld_database_origin') IS NOT NULL")" = t ] || return 1
  [ "$(query "$1" "SELECT source FROM public.ld_database_origin")" = "$oa" ] || { echo "Unexpected database origin for $1" >&2; exit 2; }
}
require_empty() {
  [ "$(query "$1" "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" = 0 ] || { echo "Target $1 is not empty; refusing to overwrite it" >&2; exit 2; }
}
recorded=$(query "$oa" "SELECT to_regclass('public.ld_service_split') IS NOT NULL")
if [ "$recorded" = t ]; then
  [ "$(query "$oa" "SELECT count(*) FROM public.ld_service_split WHERE workflow_database='$workflow' AND form_database='$forms'")" = 1 ] || {
    echo "Configured service databases differ from the recorded split for $oa" >&2; exit 2;
  }
  require_existing=t
else
  # Older installations used the archive as their sole business-side completion marker.
  require_existing=$(query "$oa" "SELECT to_regnamespace('legacy_service_storage') IS NOT NULL")
fi
for target in "$workflow" "$forms"; do
  exists=$(query postgres "SELECT EXISTS(SELECT FROM pg_database WHERE datname='$target')")
  if [ "$require_existing" = t ]; then
    if [ "$exists" != t ] || ! marked "$target"; then
      echo "Missing migrated service database or origin marker for $target; restore its backup" >&2; exit 2
    fi
  elif [ "$exists" != t ]; then
    createdb -U lexdesk "$target"
  fi
done
if [ "$recorded" = t ]; then exit 0; fi
marker="SET search_path TO public; CREATE TABLE ld_database_origin(source text primary key); INSERT INTO ld_database_origin VALUES('$oa');"
engine_tables="SELECT tablename FROM pg_tables WHERE schemaname='public' AND (left(tablename,4)='act_' OR left(tablename,4)='flw_') ORDER BY 1"
if ! marked "$workflow"; then
  require_empty "$workflow"
  tables=$(query "$oa" "$engine_tables")
  : > "$tmp/engine"
  if [ -n "$tables" ]; then
    pg_dump -U lexdesk --no-owner --no-privileges -t 'public.act_*' -t 'public.flw_*' "$oa" > "$tmp/engine"
    for tbl in $tables; do
      n=$(query "$oa" "SELECT count(*) FROM public.$tbl")
      echo "DO \$\$ BEGIN IF (SELECT count(*) FROM public.$tbl) <> $n THEN RAISE EXCEPTION 'Copy mismatch $tbl'; END IF; END \$\$;" >> "$tmp/engine"
    done
  elif [ "$(query "$oa" 'SELECT count(*) FROM wf_intake_instance')" != 0 ]; then
    echo "OA has existing instances but no source engine history" >&2; exit 2
  fi
  echo "$marker" >> "$tmp/engine"
  psql -Xq -1 -v ON_ERROR_STOP=1 -U lexdesk -d "$workflow" -f "$tmp/engine" >/dev/null
fi
if ! marked "$forms"; then
  require_empty "$forms"
  cp /tmp/lexdesk-form-schema.sql "$tmp/forms"
  for pair in 'legacy_form_draft wf_form firm_id,id,name,fields,revision,published,dirty' 'wf_bound_form_version wf_form_version firm_id,form_id,version,name,fields,published_by,published_at'; do
    set -- $pair
    echo "COPY $2 ($3) FROM STDIN;" >> "$tmp/forms"
    query "$oa" "COPY (SELECT $3 FROM $1) TO STDOUT" >> "$tmp/forms"
    printf '\\.\n' >> "$tmp/forms"
    n=$(query "$oa" "SELECT count(*) FROM $1")
    echo "DO \$\$ BEGIN IF (SELECT count(*) FROM $2) <> $n THEN RAISE EXCEPTION 'Form copy mismatch'; END IF; END \$\$;" >> "$tmp/forms"
  done
  echo "$marker" >> "$tmp/forms"
  psql -Xq -1 -v ON_ERROR_STOP=1 -U lexdesk -d "$forms" -f "$tmp/forms" >/dev/null
fi
# Record completion atomically with the disposition of any old source tables.
query "$oa" "BEGIN;
DO \$\$ DECLARE item record; archive_drafts boolean := false; BEGIN
  IF to_regclass('public.legacy_form_draft') IS NOT NULL THEN
    LOCK TABLE public.legacy_form_draft IN ACCESS EXCLUSIVE MODE;
    SELECT EXISTS(SELECT FROM public.legacy_form_draft) INTO archive_drafts;
    IF NOT archive_drafts THEN DROP TABLE public.legacy_form_draft RESTRICT; END IF;
  END IF;
  IF archive_drafts OR EXISTS ($engine_tables) THEN
    CREATE SCHEMA IF NOT EXISTS legacy_service_storage;
    FOR item IN $engine_tables LOOP
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy_service_storage',item.tablename);
    END LOOP;
    IF archive_drafts THEN ALTER TABLE public.legacy_form_draft SET SCHEMA legacy_service_storage; END IF;
  END IF;
END \$\$;
CREATE TABLE public.ld_service_split (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  workflow_database text NOT NULL, form_database text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ld_service_split(workflow_database,form_database) VALUES('$workflow','$forms');
COMMIT;"

