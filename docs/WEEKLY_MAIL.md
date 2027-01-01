# 每週自動寄各案請款進度明細給財務部

- 每週最後一個上班日（行政院人事行政總處辦公日曆）早上 8:30 左右寄出，附 Excel。內容和「案件」頁「匯出各案進度明細」預設案件、含備註、含當週週表、含年度月表相同；年度月表 1 月帶上一年。
- `supabase/weekly-mail.gs`：跑在管理者的 Google 帳號，和每日備份同一個 Apps Script 專案，共用密語 `KEY`。每天 8:30、9:30 各跑一次：不是當週最後上班日就不寄，已經寄過也不重寄；兩次都失敗會寄信通知管理者。
- Edge Function `weekly-progress`：`plan` 判斷今天要不要寄，`xlsx` 產檔。讀資料和組檔用 `src/exportData.js`，和網頁同一份程式。

## 設定（資料表 settings）

- `weekly_mail`：`{ "to": [收件人], "cc": [管理者], "live": false }`。`live` 是 true 才會寄給 `to`；false 時只寄給 `cc`。
- `work_calendar`：上班日曆。每週一自動從政府資料開放平臺（資料集 14718）更新今年和明年；11 月起還沒有明年的日曆，會寄信提醒。颱風假不在日曆裡，當天仍會寄。

## 改了匯出程式之後要重新部署

線上的 Edge Function 固定用某一個 commit 的程式，不會自己更新。改到 `supabase/functions/weekly-progress/`、`src/exportData.js` 或它引用的檔案並合併後，用 main 的 commit 重新部署這兩個檔案（`verify_jwt` 關閉，函式自己驗證密語）：

- `index.ts`：`import 'weekly/index.ts'`
- `deno.json`：repo 裡那份的 `billing/` 換成 `https://raw.githubusercontent.com/truedreams-tw/billing/<commit>/src/`，再加一行 `"weekly/": "https://raw.githubusercontent.com/truedreams-tw/billing/<commit>/supabase/functions/weekly-progress/"`

忘了部署時，寄送當天會寄信提醒管理者。

本機檢查：`deno check --config supabase/functions/weekly-progress/deno.json supabase/functions/weekly-progress/index.ts`
