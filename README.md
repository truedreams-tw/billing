# 請收款系統

晨禎營造業主請款、收款登打與追蹤系統。

- 前端：React + Vite，部署在 GitHub Pages（`main` 推送後自動部署）
- 資料庫與登入：Supabase（資料不在這個 repo 裡，由資料庫權限保護）
- 帳號管理函式：`supabase/functions/admin-users`
- 每日備份與還原：見 `docs/BACKUP.md`

本機開發：`npm install`、`npm run dev`。

使用手冊：系統選單「使用手冊」。改功能時手冊要一起改，作法見 `docs/MANUAL.md`。

外部檢討：見 `docs/CONSULTANT.md`。資料庫結構在 `supabase/schema.sql`，虛構示範資料在 `supabase/seed_demo.sql`（沒有任何正式資料）。
