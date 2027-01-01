#!/usr/bin/env bash
# 在本機 PostgreSQL 建一個乾淨的資料庫，套用全部結構後跑測試（只用虛構資料，不會連到正式環境）
# 用法：PGHOST=… PGPORT=… PGUSER=… supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB=billing_test
run() { psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1"; }
export PGOPTIONS='-c client_min_messages=warning'
build() {
  dropdb --if-exists "$DB"; createdb "$DB"
  run tests/stub.sql
  run schema.sql
  # 同一天的 migration 有先後相依，依實際套用順序列出；新增 migration 時加在最後
  for m in 20261220_entry_integrity 20261220_case_mode4 20261220_site_forecast 20261221_receipt_pay_method \
    20261222_reports 20261222_split_amount 20261222_supplement 20261222_invoice_void 20261222_supplement_newblock \
    20261222_new_case 20261222_add_item_newblock 20261222_case_blocks 20261223_pz_sync 20261223_backup_sql 20261223_user_status 20261229_weekly_track 20261229_alert_split 20261229_drop_alert_action 20261230_alert_bill_date 20261230_save_item_site_date 20270101_track_notes 20270101_directory_sync 20270102_bill_together; do run "migrations/$m.sql"; done
}
# 使用手冊截圖要用同一套結構：BUILD_ONLY=資料庫名 時只建資料庫、不跑測試
if [ -n "${BUILD_ONLY:-}" ]; then DB="$BUILD_ONLY"; build; exit; fi
build
for t in tests/*_test.sql; do run "$t"; echo "通過 $t"; done

# 備份還原：把上面測試留下的資料備份出來，還原到另一個空資料庫，兩邊再備份一次必須完全相同
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
backup() { psql -qAt -v ON_ERROR_STOP=1 -d "$DB" -c 'set role service_role' -c 'select backup_sql()' > "$1"; }
backup "$TMP/a.sql"
if psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$TMP/a.sql" >/dev/null 2>&1; then echo '✗ 有資料的資料庫應該拒絕還原'; exit 1; fi
DB=billing_restore_test
build
run "$TMP/a.sql" >/dev/null
backup "$TMP/b.sql"
diff <(tail -n +2 "$TMP/a.sql") <(tail -n +2 "$TMP/b.sql") >/dev/null || { echo '✗ 還原後的資料和備份不同'; exit 1; }
[ "$(psql -At -d "$DB" -c 'select count(*) from items')" -gt 0 ] || { echo '✗ 沒有測到資料'; exit 1; }
echo '通過 備份還原'
