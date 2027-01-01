# 請收款系統｜外部顧問檢討用說明

這份 repo 是一套營造公司內部使用的「業主請款／收款登打與追蹤」網頁系統。請協助檢討架構、資料庫設計、權限、介面與可維護性，提出可優化的地方。

**你拿到的只有程式碼、資料庫結構和完全虛構的示範資料，沒有任何正式資料。** 請在你自己的 Supabase 免費專案架一份測試環境（約 15 分鐘），不要連到正式環境。

## 1. 系統在做什麼

- 每個「案件」分土建、機電兩邊，各有數個「區塊」：主約（依付款比例表分期）、追加減（補充合約）、平轉合約、其它（規費、代辦等雜項）。
- 每個區塊底下是「請款項目」。主約、追加減、平轉依「比例 × 合約金額」算出金額；「其它」直接用登錄金額。
- 內業同仁登打：請款日、發票金額／日期／號碼、預計收款日、收款（一筆請款可分多次收）。可勾選多項批次請款、批次收款。
- 工地主任透過每個工地一條專屬連結（免登入）回報「預估請款日」。
- 管理者看：每週追蹤（要請款、過期未收、待工地更新日期、各案下一期、本週異常，可匯出工務會議用的「業主請款追蹤表」）、週表（可匯出照人工版「個案請款進度明細表」版面的 Excel）、總覽（年度請收款、目標達成、帳齡、未收前十）。
- 平轉案：機電有「原機電合約」和「平轉合約」兩組，只有其中一組計入營業額（由管理者切換），另一組在報表中排除，避免重複。登打只登機電主約（發票金額）；期別、比例相同的平轉表用 `pz_of` 對應，由資料庫自動帶入同一期的請款、收款、作廢、拆分與新增（`_pz_sync`、`_pz_link`）。
- 管理者可以把個別項目設成「不列入」（例如多年前已收、但沒登收款的雜項），不再出現在未收帳款與每週追蹤裡。

## 2. 架構

| 層 | 技術 | 位置 |
|---|---|---|
| 前端 | React 18 + Vite 6，hash 路由，無 UI 框架（公司自有設計系統 `src/cz.css`、`src/tokens.css`） | `src/` |
| 部署 | GitHub Actions → GitHub Pages | `.github/workflows/deploy.yml` |
| 資料庫／登入 | Supabase（Postgres + Auth），所有存取由 RLS 控管 | `supabase/schema.sql` |
| 帳號管理 | Supabase Edge Function（建帳號、一次性設定密碼連結、重設） | `supabase/functions/admin-users/` |
| Excel | 一般匯出用 SheetJS；週表用 ExcelJS（需要字體、框線、底色與列印設定） | `src/lib.js`、`src/weeklyXlsx.js` |

主要頁面：`src/pages/` 下的 Track（每週追蹤，規則在 `src/track.js`）、Cases、CaseDetail（登打、批次）、Weekly、Overview、Admin（帳號、工地連結、設定）、SitePage（工地回報，免登入）、SetPassword。

### 資料表重點

- `cases` → `blocks` → `items` → `receipts`；`v_items` 檢視把案件、區塊、計算金額、已收、狀態、是否計入營業額、平轉排除（`pz_shadow`）攤平給前端。
- 權限：`profiles.role` 為 admin／staff／viewer，`my_role()` 給 RLS 用。staff 只能改登打欄位，結構欄位（比例、預估請款日、不列入等）由 `items_guard` 觸發程序擋下；收齊超過 30 天的項目鎖定。
- `audit_log` 記錄 cases、blocks、items、receipts 的每次修改。
- 收款日分兩個：`expected_receipt_date` 原預定（請款時填，承辦不能改，用來算逾期）、`latest_receipt_date` 最新預計（週表與當月預估用）。`track_alerts` 存異常的原因與會前確認（異常的「預計請款日」就是 `items.site_forecast_date`，不另外存；`resolve_date` 已停用）（`split`＝同案分開填），`site_refs` 存工地週報的現場參考。
- 追蹤說明在 `track_notes`：承辦（`track_reply`）、工地連結（`site_report`）、週報各存各的。同一人同一天對同一項目只有一筆、只有本人當天能改；其餘不能改也不能刪，由 `track_notes_guard` 觸發程序擋（直接下 SQL 也一樣）。`items.tracking_note` 已凍結，`v_items.tracking_note` 由各筆組成。
- 工地回報走 `site_items(token)`、`site_report(...)` 兩個 security definer 函式，未登入只能呼叫這兩個。
- 登入不用 email：帳號 `xxx` 對應 Auth 的 `xxx@billing.truedreams.tw`（假網域，不收信）。

## 3. 架設測試環境

1. 在 supabase.com 建一個免費專案。
2. SQL Editor 依序貼上執行 `supabase/schema.sql`、`supabase/seed_demo.sql`（12 個虛構案件、約 260 個項目）。
3. 設定第一位管理者的啟動密語（自己取一串隨機字）：
   ```sql
   insert into public.app_secrets(key, value_hash) values ('bootstrap', encode(sha256(convert_to('你的密語','UTF8')),'hex'));
   ```
4. 部署 Edge Function：`supabase functions deploy admin-users --no-verify-jwt`（函式自己驗證身分）。
5. 建立管理者帳號：
   ```bash
   curl -X POST https://<你的專案>.supabase.co/functions/v1/admin-users \
     -H "apikey: <publishable key>" -H "Content-Type: application/json" \
     -d '{"secret":"你的密語","action":"create","username":"admin","name":"測試管理者","role":"admin"}'
   ```
   回傳的 `code` 用在 `http://localhost:5173/#/set-password?u=admin&c=<code>` 設定密碼。
6. 前端：建立 `.env.local`
   ```
   VITE_SUPABASE_URL=https://<你的專案>.supabase.co
   VITE_SUPABASE_KEY=<publishable key>
   ```
   然後 `npm install`、`npm run dev`。
7. 登入後到「管理」→「帳號」，可以從示範通訊錄（demo01～demo30）再開 staff／viewer 帳號測權限；「工地連結」可產生工地回報連結測免登入流程。

## 4. 希望你看的地方

- 資料模型：區塊／項目的設計、平轉的處理方式（`v_items` 的 `pz_shadow`）、「其它」與「不列入」的語意是否清楚。
- 權限與安全：RLS 是否有漏洞、工地回報 token 的設計、Edge Function 的驗證、公開 repo 的風險。
- 效能：前端目前一次抓全部 `v_items`（正式約 2,500 項）再在瀏覽器計算，資料成長後的做法。
- 前端可維護性：頁面元件偏大（CaseDetail）、計算邏輯分散在頁面與 `weeklyXlsx.js`。
- 報表口徑：週表、總覽、每週追蹤的計算是否一致（營業額依請款日或發票日期，可在設定切換）。
- 介面：手機（375px）與電腦的操作流程、批次請款收款、無障礙。

## 5. 已知限制

- 沒有自動化測試；目前以手動與無頭瀏覽器截圖驗證。
- 年度目標、通訊錄由管理者匯入，沒有維護畫面。
- 工地「內控進度表比對預估請款日」尚未做（規劃用 AI 比對 MS Project 匯出的 Excel）。
