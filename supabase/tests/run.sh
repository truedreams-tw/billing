#!/usr/bin/env bash
# 在本機 PostgreSQL 建一個乾淨的資料庫，套用全部結構後跑測試（只用虛構資料，不會連到正式環境）
# 用法：PGHOST=… PGPORT=… PGUSER=… supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB=billing_test
dropdb --if-exists "$DB"; createdb "$DB"
run() { psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1"; }
export PGOPTIONS='-c client_min_messages=warning'
run tests/stub.sql
run schema.sql
# 同一天的 migration 有先後相依，依實際套用順序列出；新增 migration 時加在最後
for m in 20261220_entry_integrity 20261220_case_mode4 20261220_site_forecast 20261221_receipt_pay_method \
  20261222_reports 20261222_split_amount 20261222_supplement 20261222_invoice_void 20261222_supplement_newblock \
  20261222_new_case 20261222_add_item_newblock 20261222_case_blocks 20261223_pz_sync 20261223_user_status; do run "migrations/$m.sql"; done
for t in tests/*_test.sql; do run "$t"; echo "通過 $t"; done
