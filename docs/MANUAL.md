# 使用手冊怎麼改

手冊在系統選單的「使用手冊」，各頁和視窗標題旁的「說明」會跳到對應章節。改功能時，手冊放在同一個 PR 一起改。

## 檔案在哪裡

| 內容 | 位置 |
|---|---|
| 文字，一章一個檔 | `src/manual/chapters/`（`staff-` 承辦篇、`admin-` 管理者篇，數字是順序） |
| 圖怎麼截、號碼標在哪 | `scripts/manual/shots.mjs` |
| 示範資料（全部虛構） | `scripts/manual/seed.mjs` |
| 產生的圖和 PDF（不要手改） | `public/manual/`、`src/manual/shots.json`、`src/manual/pdf-stamp.json` |
| 手冊頁面 | `src/pages/Manual.jsx`、`src/manual/parse.js` |

這個 repo 是公開的，文字和示範資料都不能出現真實案名、人名、金額。

## 只改文字

改 `.md` 檔，再執行 `npm run manual -- --pdf` 更新 PDF。

可以用的寫法：

- `### 小標`、一般段落、`- 條列`、`**粗體**`、`| 表格 |`、`> 提醒`
- `![圖的說明](圖檔代號)`，下一段接 `1. 2. 3.` 步驟，號碼就是圖上的 ①②③，數量要一樣
- `[文字](s:章節代號)` 連到另一章，代號是檔案開頭的 `id`

新增一章：新增一個 `.md` 檔即可，目錄會自動出現。要從某一頁連過去，在該頁的 `H1` 或 `Dialog` 加 `help="章節代號"`。

## 畫面改了，要重做圖

```bash
npm run manual                 # 全部重做，約半分鐘
npm run manual -- reply bill   # 只做這幾張
```

畫面改到找不到要標的欄位時，程式會停下來說是哪一張，改 `shots.mjs` 裡那一張即可。

## 事前準備（一次）

1. 本機 PostgreSQL 15 以上已啟動，目前使用者可以建資料庫（和 `npm run test:db` 相同）。
2. 從 PostgREST 的 GitHub Releases 下載 v12.2.3，放到 PATH，或用環境變數 `POSTGREST` 指定位置。
3. 裝有 Playwright 和 Chromium（`npm i -g playwright && npx playwright install chromium`）。

程式會自己建一個 `billing_manual` 示範資料庫，不會連到正式環境。

## 檢查

`npm test` 會檢查圖有沒有缺、步驟數和圖上號碼是否一致、連結對不對，以及 PDF 是不是用最新內容做的。
