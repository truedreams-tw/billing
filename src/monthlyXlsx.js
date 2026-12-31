// 月報 Excel：版面照人工維護的「每月明細表-新.xlsx」（欄寬、列高、字型、底色、框線、A3 直式列印、頁首頁尾簽名欄都相同），
// 土建、機電各一張工作表；上方請款與收款明細，接著累積營業額與目標，最下方是請款、收款兩張折線圖（近 6 個月，今年 vs 去年同期）
import ExcelJS from 'exceljs'
import { addCharts } from './xlsxCharts.js'
import { finish } from './weeklyXlsx.js'

const F = '微軟正黑體'
const rocY = (y) => Number(y) - 1911
const xdate = (d) => (d ? new Date(`${d}T00:00:00Z`) : null)
const MONEY = '"$"#,##0;[Red]\\-"$"#,##0'; const MD = 'm/d;@'
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const GREY = fill('FFD9D9D9'); const YELLOW = fill('FFFFFF00')
const GREEN = fill('FFD8E4BC'); const LATE = fill('FFFFC000'); const LATE5 = fill('FFFFE89F') // 逾期 5 天以內用淺橘，和原表相同
const COLS = 'ABCDEFGHIJKLM'.split('') // 原表 B～E 是隱藏欄，手機預覽會變成空白欄，所以不放
const WID = [20, 24.22, 10.66, 31.22, 10.66, 13.55, // F 欄比原表寬 3：達成率到 100.0% 時才放得下
  19.22, 10.66, 10.66, 10.66, 24.44, 29.89, 10.66]
const HEADS = ['工地別', '請款金額', '請款日期', '請款項目', '預定收款日期', '備註', '工地別', '請款日期', '預定收款日期', '實際收款日期', '收款金額', '收款項目', '票期']
const CENTER = new Set('CEHIJ'); const RIGHT = new Set('BK')
const DATA = { col: 15, head: 5 } // 圖表資料放在列印範圍外的 O～S 欄
// F 右邊、G 左邊是雙線，隔開請款和收款
const box = (c) => ({ top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: c === 'G' ? 'double' : 'thin' }, right: { style: c === 'F' ? 'double' : 'thin' } })
const wide = (s) => [...s].reduce((k, ch) => k + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0)
const lines = (t, w) => String(t || '').split('\n').reduce((k, s) => k + Math.max(1, Math.ceil(wide(s) / w)), 0)

function sheetFor(wb, r) {
  const yr = Number(r.ym.slice(0, 4)); const M = Number(r.ym.slice(5, 7))
  const ws = wb.addWorksheet(r.unit, {
    views: [{ state: 'frozen', ySplit: 5, zoomScale: 70, zoomScaleNormal: 70 }],
    properties: { defaultRowHeight: 15.6 },
    pageSetup: { paperSize: 8, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, margins: { left: 0.197, right: 0.197, top: 0.394, bottom: 0.394, header: 0, footer: 0.276 } },
    headerFooter: { oddHeader: `&R&"${F},標準"&10製表日期:&D`, oddFooter: `&C&"${F},標準"&14總經理:    _____________________________&R&"${F},標準"&14製表人:    ________________________` },
  })
  ws.columns = [...WID, 13.89, 12, 16, 16, 16, 16].map((width) => ({ width }))
  const put = (a, v, { size = 12, bold, h, wrap, fmt, bg } = {}) => {
    const x = ws.getCell(a)
    x.value = v === '' || v === undefined ? null : v
    x.font = { name: F, size, bold: !!bold }
    const num = !!fmt && typeof v !== 'string' // 數字、日期放不下會變成 ####，改成自動縮小字型
    x.alignment = { vertical: 'middle', horizontal: h, wrapText: !!wrap && !num, shrinkToFit: num }
    if (fmt) x.numFmt = fmt
    if (bg) x.fill = bg
    return x
  }

  // 標題與表頭（第 1～5 列）
  ws.mergeCells('A1:M1'); put('A1', `${r.unit}每月個案請付款明細表`, { size: 16, bold: true, h: 'center' }); ws.getRow(1).height = 30
  for (const c of COLS) ws.getCell(`${c}1`).border = { bottom: { style: 'thin' } }
  ws.getRow(2).height = 17.25; for (const k of [3, 4, 5]) ws.getRow(k).height = 20
  const hd = { bold: true, h: 'center', wrap: true, bg: GREY }
  put('A3', null, hd); put('B3', '請款', hd); put('G3', '收款', hd)
  COLS.forEach((c, k) => { put(`${c}4`, HEADS[k], hd); for (const n of [3, 4, 5]) ws.getCell(`${c}${n}`).border = box(c) })
  ws.mergeCells('B3:F3'); ws.mergeCells('G3:M3')
  for (const c of COLS) ws.mergeCells(`${c}4:${c}5`)

  // 明細：左邊請款、右邊收款
  const first = 6
  const n = Math.max(r.bills.length, r.recs.length, 1)
  for (let k = 0; k < n; k++) {
    const b = r.bills[k]; const x = r.recs[k]; const y = first + k
    const v = [b?.case_name, b?.amount, xdate(b?.date), b?.name, xdate(b?.expected), b?.paid ? '已收款' : null,
      x?.case_name, xdate(x?.billDate), xdate(x?.expected), xdate(x?.date), x?.amount, x?.name, x && /^\d{4}-/.test(x.term) ? xdate(x.term) : x?.term]
    COLS.forEach((c, j) => {
      put(`${c}${y}`, v[j], { h: CENTER.has(c) ? 'center' : RIGHT.has(c) ? 'right' : 'left', wrap: true, fmt: RIGHT.has(c) ? MONEY : CENTER.has(c) || c === 'M' ? MD : undefined }).border = box(c)
    })
    if (x?.timing) for (const c of ['I', 'J']) ws.getCell(`${c}${y}`).fill = x.timing === 'ok' ? GREEN : x.lateDays <= 5 ? LATE5 : LATE
    ws.getRow(y).height = Math.max(31.2, 16.5 * Math.max(lines(b?.name, 28), lines(x?.name, 27), lines(b?.case_name, 18), lines(x?.case_name, 17)))
  }
  // 顏色說明兩列、合計列
  let y = first + n
  for (const [bg, t] of [[GREEN, '綠底色表示按時(或提前)收款'], [LATE, '橘底色表示逾期收款']]) {
    for (const c of COLS) ws.getCell(`${c}${y}`).border = box(c)
    ws.getCell(`I${y}`).fill = bg; ws.mergeCells(`J${y}:K${y}`); put(`J${y}`, t, { h: 'left' }); ws.getRow(y).height = 17
    y += 1
  }
  for (const c of COLS) put(`${c}${y}`, null, { size: 16, bold: true, bg: YELLOW }).border = box(c)
  put(`A${y}`, `${rocY(yr)}年${M}月份`, { size: 16, bold: true, h: 'left', bg: YELLOW })
  for (const [c, res] of [['B', r.billSum], ['K', r.recSum]]) put(`${c}${y}`, { formula: `SUM(${c}${first}:${c}${y - 1})`, result: res }, { size: 16, bold: true, h: 'right', fmt: MONEY, bg: YELLOW })
  ws.getRow(y).height = 21.6
  y += 1; ws.getRow(y).height = 15.6

  // 累積營業額、累積目標、累積收款
  const sum = (label, v, ratio, fmt, bg) => {
    y += 1; ws.getRow(y).height = 28
    if (bg) for (const c of 'ABCDEF') ws.getCell(`${c}${y}`).fill = bg
    put(`A${y}`, label, { size: 16, bold: true, bg }); put(`D${y}`, v, { size: 18, bold: true, h: 'right', fmt: '#,##0_ ', bg })
    ws.mergeCells(`E${y}:F${y}`); put(`E${y}`, ratio, { size: 14, h: 'center', fmt, bg })
  }
  const rate = (v) => (r.yearTarget ? v / r.yearTarget : null)
  sum(`${rocY(yr)}年累積營業額(累積開立發票金額)`, r.ytdRev, rate(r.ytdRev), '\\("年""度""目""標"0.0%\\)')
  sum(`累積目標營業額(至${M}月底)`, r.ytdTarget || '未設定', r.ytdTarget ? rate(r.ytdTarget) : null, '\\("應""達""成""率"0.0%\\)', GREY)
  sum(`${rocY(yr)}年總收款金額(累積收款金額)`, r.ytdRec)
  if (r.frozen && Math.round(r.billSum - r.monthBill)) {
    y += 1; put(`A${y}`, `註：月表凍結的${M}月請款為 ${Math.round(r.monthBill).toLocaleString()}，與明細合計差 ${Math.round(r.billSum - r.monthBill).toLocaleString()}（明細為目前資料）。`, { size: 11 })
  }

  // 圖表資料與兩張圖（上請款、下收款，與表格同寬）
  const dc = (k) => ws.getColumn(DATA.col + k).letter
  const names = [`${rocY(yr)}年請款金額`, `${rocY(yr - 1)}年同期金額`, `${rocY(yr)}年收款金額`, `${rocY(yr - 1)}年同期收款`]
  const keys = ['bill', 'billPrev', 'rec', 'recPrev']
  ;['月份', ...names].forEach((t, k) => { put(`${dc(k)}${DATA.head}`, t, { bold: true, bg: GREY, h: 'center' }) })
  r.recent.forEach((s, k) => [s.label, ...keys.map((x) => s[x])].forEach((v, j) => put(`${dc(j)}${DATA.head + 1 + k}`, v, { fmt: j ? '#,##0' : undefined })))
  put(`${dc(0)}${DATA.head - 1}`, '圖表資料：已結帳月份為月表凍結數字', { size: 10 })
  const top = y + 1; const H = 24
  const chart = (what, at, colors, from) => ({
    title: `每月${what}金額（${rocY(yr)}年 vs ${rocY(yr - 1)}年同期）`, cats: r.recent.map((s) => s.label), catCol: dc(0), head: DATA.head, colors, labels: true, axis: '#,##0',
    series: [0, 1].map((k) => ({ col: dc(at + k + 1), name: names[at + k], vals: r.recent.map((s) => s[keys[at + k]]) })), from: [0, from], to: [13, from + H] })
  ws.pageSetup.printArea = `A$1:M$${top + H * 2 + 2}`
  return { sheet: r.unit, no: ws.id, charts: [chart('請款', 0, ['C0504D', 'FF9999'], top), chart('收款', 2, ['4F81BD', '8EB4E3'], top + H + 1)] }
}

export async function monthlyBuffer({ reps }) {
  const wb = new ExcelJS.Workbook()
  wb.creator = '請收款系統'
  const specs = reps.map((r) => sheetFor(wb, r))
  return addCharts(await finish(await wb.xlsx.writeBuffer(), {}), specs)
}

export async function buildMonthlyXlsx(args) {
  const out = await monthlyBuffer(args)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `${rocY(args.ym.slice(0, 4))}${args.ym.slice(5, 7)}月明細表.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
