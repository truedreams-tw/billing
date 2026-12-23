# 每日備份與還原

## 怎麼運作

- Google Apps Script「請收款系統每日備份」（`supabase/backup.gs`，跑在管理者自己的 Google 帳號）每天 20:30～21:00 執行。
- 它帶著密語呼叫 Edge Function `backup`，把兩個檔案存進 Google 雲端的「請收款系統每日備份」資料夾：
  - `請收款備份_日期.xlsx`：可直接打開看的 Excel（請款項目、收款、案件、合約表、發票作廢、工地回報）。
  - `請收款備份_日期_完整資料.sql.gz`：全部資料表，供還原或搬遷。由 `backup_sql()` 一次查詢產生，是同一個時間點的資料。
- 每天的查詢也讓 Supabase 免費專案有使用紀錄，降低因 7 天低活動被暫停的機會。
- 失敗時 Apps Script 會寄信給管理者。舊備份不會自動刪除，每天約 1.4 MB。
- **不含**：登入密碼、設定密碼用的一次性代碼、`app_secrets`。備份檔有合約金額和同仁通訊錄，不要放進這個 repo，也不要開連結分享。

## 還原到新的資料庫

1. 建立空的資料庫（新的 Supabase 專案，或 PostgreSQL 16 以上），依 `supabase/tests/run.sh` 裡 `build` 的順序套用 `schema.sql` 和所有 migration。非 Supabase 的 PostgreSQL 要先套用 `supabase/tests/stub.sql`（補上角色和 `auth.users`）。
2. 解壓縮後執行：
   ```bash
   gunzip 請收款備份_日期_完整資料.sql.gz
   psql "<資料庫連線字串>" -v ON_ERROR_STOP=1 -f 請收款備份_日期_完整資料.sql
   ```
   已經有案件的資料庫會拒絕還原，不會蓋掉現有資料。
3. 核對檔案第 3 行列出的各表筆數。
4. Supabase 專案：用 Auth Admin API 依 `profiles` 重建登入帳號，`id` 要和 `profiles.id` 相同，email 是 `帳號@billing.truedreams.tw`；再部署 `admin-users`，由管理者幫每個人重設密碼。
5. 把前端的 `VITE_SUPABASE_URL`、`VITE_SUPABASE_KEY` 換成新專案，並重新設定下面的備份密語。

只是誤刪幾筆時，不用整份還原：把備份還原到另一個空資料庫，再把需要的資料補回來。

## 換密語

產生一組隨機字串，填進 Apps Script 的 `KEY`，並把它的雜湊存進資料庫：
```sql
insert into public.app_secrets(key, value_hash) values ('backup', encode(sha256(convert_to('新的密語','UTF8')),'hex'))
on conflict (key) do update set value_hash = excluded.value_hash;
```
