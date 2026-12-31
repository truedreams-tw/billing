// 各案請款進度明細 Excel：第一頁各案進度一覽，之後一案一頁，版面照原本的「個案請款進度明細表」個表
import { addWeekly, finish, WEEKLY_SHEETS } from './weeklyXlsx.js'
import { addYearly, yearlySheet } from './yearlyXlsx.js'

const F = '微軟正黑體'
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const T = { style: 'thin' }
const BOX = { left: T, right: T, top: T, bottom: T }
const YELLOW = 'FFFFFF99'; const PAID = 'FFA6A6A6'; const BILLED = 'FFD9D9D9' // 和原個表的底色相同
const ROCFMT = '[$-404]e/m/d;@'; const PCT = '0.0#%'; const NUM = '#,##0;[Red]-#,##0'; const CUT = '+#,##0;-#,##0;0'
const xdate = (d) => (d ? new Date(`${d}T00:00:00Z`) : null)
const roc = (d) => `${Number(d.slice(0, 4)) - 1911}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
const wide = (s) => [...s].reduce((k, ch) => k + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0)
const lines = (t, w) => String(t || '').split('\n').reduce((k, s) => k + Math.max(1, Math.ceil(wide(s) / w)), 0)
const LIST = '進度一覽'
export const progressName = (today) => `各案請款進度明細_${roc(today).replace(/\//g, '.')}.xlsx`

// 分頁名稱：Excel 不接受 []:*?/\、最長 31 字、不能重複（不分大小寫）
export function sheetNames(names, taken = []) {
  const used = new Set([LIST, ...WEEKLY_SHEETS, ...taken])
  return names.map((x) => {
    const base = String(x).replace(/[[\]:*?/\\]/g, '-').replace(/^'+|'+$/g, '').slice(0, 31) || '案件'
    let s = base
    for (let k = 2; used.has(s.toLowerCase()); k += 1) s = `${base.slice(0, 28)}(${k})`
    used.add(s.toLowerCase())
    return s
  })
}

export async function progressBuffer({ list, notes, today, weekly, yearly }, ExcelJS) {
  if (!ExcelJS) ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const page = (landscape) => ({ paperSize: landscape ? 9 : 8, orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.6, header: 0.2, footer: 0.3 } })
  const footer = { oddFooter: `&L資料截至 ${roc(today)}&C&A&R第 &P 頁，共 &N 頁` }
  const put = (ws, r, c, v, { size = 12, bold, h, wrap, fmt, fill, box = true, color, link } = {}) => {
    const x = ws.getCell(r, c)
    x.value = v === '' || v === undefined || v === null ? null : link ? { text: v, hyperlink: link } : v
    x.font = { name: F, size, bold: !!bold, ...(color ? { color: { argb: color } } : {}), ...(link ? { underline: true } : {}) }
    const num = !!fmt && typeof v !== 'string' // 數字、日期放不下會變成 ####，改成自動縮小字型
    x.alignment = { vertical: 'middle', horizontal: h, wrapText: !!wrap && !num, shrinkToFit: num }
    if (fmt) x.numFmt = fmt
    if (fill) x.fill = solid(fill)
    if (box) x.border = BOX
  }
  const tabs = sheetNames(list.map((c) => c.name), (yearly || []).map((r) => yearlySheet(r.year, r.unit)))

  // ---------- 第一頁：一覽 ----------
  const L = [['案號', 12], ['案件', 20], ['類別', 9], ['合約金額\n（含追加減）', 20], ['累計\n請款比例', 12], ['累計\n收款比例', 12], ['最近一次請款項目', 62], ['最近\n請款日期', 14]]
  const ws = wb.addWorksheet(LIST, { pageSetup: page(true), headerFooter: footer, views: [{ state: 'frozen', ySplit: 3 }] })
  ws.columns = L.map(([, width]) => ({ width }))
  ws.mergeCells(1, 1, 1, L.length); put(ws, 1, 1, '各案請款進度一覽', { size: 18, bold: true, h: 'center', box: false }); ws.getRow(1).height = 32
  ws.mergeCells(2, 1, 2, L.length); put(ws, 2, 1, `資料截至 ${roc(today)}。點案名可看各期明細。比例只算主約與追加減；收款＝業主已付款。`, { size: 11, box: false }); ws.getRow(2).height = 20
  L.forEach(([t], k) => put(ws, 3, k + 1, t, { bold: true, h: 'center', wrap: true, fill: YELLOW })); ws.getRow(3).height = 36
  let r = 3
  list.forEach((c, k) => {
    for (const s of c.summary.length ? c.summary : [{ unit: '' }]) {
      r += 1
      const v = [[c.id, { h: 'center' }], [c.name, { link: `#'${tabs[k].replace(/'/g, "''")}'!A1`, color: 'FF0563C1' }], [s.unit, { h: 'center' }], [s.contract, { fmt: NUM }],
        [s.billedPct, { h: 'center', fmt: PCT }], [s.recvPct, { h: 'center', fmt: PCT }], [s.lastName, { wrap: true }], [xdate(s.last), { h: 'center', fmt: ROCFMT }]]
      v.forEach(([x, o], j) => put(ws, r, j + 1, x, o))
      ws.getRow(r).height = Math.max(22, 17 * lines(s.lastName, 58) + 5)
    }
  })
  ws.pageSetup.printTitlesRow = '3:3'

  // 當週週表（勾選才放）：和「報表」的週表匯出同一份版面，排在一覽後面
  const boxes = weekly ? addWeekly(wb, { ...weekly, today }) : null

  const charts = yearly ? addYearly(wb, yearly) : null

  // ---------- 一案一頁 ----------
  list.forEach((c, k) => {
    const cuts = c.retention || c.prepay
    const money = cuts ? [['估驗金額', 21], ...(c.prepay ? [[c.preLabel, 18]] : []), ...(c.retention ? [['扣保留款', 18]] : []), ['發票金額', 21]] : [['付款金額', 21]]
    const C = [['項次', 7], ['估驗項目', 48], ['付款比例', 16], ...money, ...(notes ? [['備註', 36]] : []), ['請款日期', 16], ['預計\n付款日期', 16], ['付款日期', 16]]
    const at = Object.fromEntries(C.map(([t], j) => [t.replace('\n', ''), j + 1])); const N = C.length
    const amtCol = cuts ? at.估驗金額 : at.付款金額
    const w = wb.addWorksheet(tabs[k], { pageSetup: page(false), headerFooter: footer })
    w.columns = C.map(([, width]) => ({ width }))
    const full = (row, v, o) => { w.mergeCells(row, 1, row, N); put(w, row, 1, v, { box: false, ...o }) }
    full(1, `工地名稱：${c.name}`, { size: 16, bold: true }); w.getRow(1).height = 30
    put(w, 2, 1, '回進度一覽', { link: `#'${LIST}'!A1`, color: 'FF0563C1', box: false }); w.mergeCells(2, 1, 2, 2)
    w.mergeCells(2, 3, 2, N); put(w, 2, 3, `資料截至 ${roc(today)}　深灰＝業主已付款　淺灰＝請款中`, { size: 11, h: 'right', box: false }); w.getRow(2).height = 20
    let y = 2
    const cutCells = (pre, ret, inv, o) => {
      if (c.prepay) put(w, y, at[c.preLabel], pre, { ...o, size: 13, fmt: CUT })
      if (c.retention) put(w, y, at.扣保留款, ret, { ...o, size: 13, fmt: CUT })
      put(w, y, at.發票金額, inv, { ...o, size: 13, fmt: NUM })
    }
    for (const t of c.tables) {
      y += 2
      full(y, t.title, { size: 18, h: 'center' }); w.getRow(y).height = 32
      const y0 = { bold: true, h: 'center', fill: YELLOW }
      const bar = (cells) => { y += 1; w.getRow(y).height = 24; cells.forEach(([col, v, o]) => put(w, y, col, v, { ...y0, ...o })) }
      const p = t.billedPct != null
      bar([[1, '合約\n金額', { wrap: true, size: 10 }], [2, t.contract, { fmt: NUM }], ...(p ? [[3, '累計付款比例'], [4, t.recvPct, { fmt: PCT }]] : []), [5, '累計付款金額'], [6, Math.round(t.recv), { fmt: NUM }]])
      w.getRow(y).height = 30
      if (p) bar([[3, '累計請款比例'], [4, t.billedPct, { fmt: PCT }]])
      y += 1; C.forEach(([h], j) => put(w, y, j + 1, h, { size: 11, bold: true, h: 'center', wrap: true })); w.getRow(y).height = 34
      for (const x of t.rows) {
        y += 1
        const o = { fill: x.st === 'paid' ? PAID : x.st === 'billed' ? BILLED : undefined, color: x.void ? 'FF7F7F7F' : undefined }; const mid = { ...o, h: 'center' }; const dt = { ...mid, fmt: ROCFMT }
        const code = /^\d+$/.test(x.code) ? Number(x.code) : x.code
        put(w, y, 1, code, mid); put(w, y, 2, x.name, { ...o, size: 13, wrap: true }); put(w, y, 3, x.ratio, { ...mid, size: 13, fmt: '0.####%' })
        put(w, y, amtCol, x.amt, { ...o, size: 13, fmt: NUM })
        if (cuts) cutCells(x.preCut, x.cut, x.inv, o)
        if (notes) put(w, y, at.備註, x.note, { ...o, size: 11, wrap: true })
        put(w, y, at.請款日期, xdate(x.bill), dt); put(w, y, at.預計付款日期, xdate(x.due), dt); put(w, y, at.付款日期, x.part ? '部分付款' : xdate(x.paid), dt)
        w.getRow(y).height = Math.max(28, 19 * lines(x.name, 38) + 6, notes ? 16 * lines(x.note, 34) + 6 : 0)
      }
      y += 1; const o = { bold: true, fill: YELLOW }
      w.mergeCells(y, 1, y, 2); put(w, y, 1, '合計', { ...o, h: 'center' }); put(w, y, 3, t.ratio, { ...o, h: 'center', size: 13, fmt: '0.####%' })
      put(w, y, amtCol, t.total, { ...o, size: 13, fmt: NUM })
      if (cuts) cutCells(t.preCut, t.cut, t.invoiced, o)
      w.getRow(y).height = 28
      if (cuts && t.preCut) { y += 1; full(y, c.preLabel === '扣回預付款' ? '預付款已先付，之後從各期扣回，所以估驗合計會比合約金額多，多出的就是扣回的預付款。'
        : `合約變更減價，一次扣回先前多領的 ${Math.round(-t.preCut).toLocaleString('en-US')} 元，所以估驗合計會比合約金額多這個數。`, { size: 11 }) }
    }
    if (cuts) full(y + 1, '合計的扣款和發票金額只算已請款的。', { size: 11 })
    if (!c.tables.length) full(4, '這個案件還沒有付款比例表。')
  })
  let buf = await wb.xlsx.writeBuffer()
  if (boxes) buf = await finish(buf, boxes)
  return charts ? (await import('./xlsxCharts.js')).addCharts(buf, charts) : buf
}

export async function downloadProgress(args) {
  const buf = await progressBuffer(args)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = progressName(args.today)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
