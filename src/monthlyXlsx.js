// 月報 Excel：版面照原「每月明細表」（左邊當月請款、右邊當月收款、下方累積營業額與目標），
// 每個工作表另放兩張 Excel 原生折線圖（每月請款、每月收款，今年 vs 去年），資料在 S～W 欄，可再編輯
import ExcelJS from 'exceljs'
import { addCharts } from './xlsxCharts.js'

const rocY = (y) => Number(y) - 1911
const roc = (d) => (d ? `${rocY(d.slice(0, 4))}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '')
const MONEY = '#,##0;(#,##0)'
const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } }
const border = { top: thin, left: thin, bottom: thin, right: thin }
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const HEAD = fill('FFD9E1F2'); const GREEN = fill('FFC6EFCE'); const ORANGE = fill('FFFCE4D6')
const CHART_TOP = 2; const CHART_BOTTOM = 21 // 圖表放在第 3～21 列
const DATA_COL = 19 // S 欄起放圖表資料

function sheetFor(wb, r) {
  const ws = wb.addWorksheet(r.unit, { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
  ws.columns = [4, 4, 4, 4, 4, 14, 11, 26, 11, 9, 12, 11, 11, 11, 14, 26, 10, 3, 8, 14, 14, 14, 14].map((w) => ({ width: w }))
  const yr = Number(r.ym.slice(0, 4)); const M = Number(r.ym.slice(5, 7))
  const title = `${rocY(yr)}年${M}月份`
  ws.getCell('A1').value = `${r.unit}每月個案請付款明細表　${title}`
  ws.getCell('A1').font = { bold: true, size: 14 }

  // 圖表資料（S～W 欄）
  const dc = (k) => ws.getColumn(DATA_COL + k).letter
  const hd = ['月份', `${rocY(yr)}年請款`, `${rocY(yr - 1)}年請款`, `${rocY(yr)}年收款`, `${rocY(yr - 1)}年收款`]
  hd.forEach((t, k) => { const c = ws.getCell(`${dc(k)}2`); c.value = t; c.font = { bold: true }; c.fill = HEAD; c.border = border })
  r.series.forEach((s, k) => {
    const vals = [`${s.m}月`, s.bill, s.billPrev, s.rec, s.recPrev]
    vals.forEach((v, j) => { const c = ws.getCell(`${dc(j)}${3 + k}`); c.value = v ?? null; c.border = border; if (j) c.numFmt = MONEY })
  })
  ws.getCell(`${dc(0)}16`).value = '圖表資料：已結帳月份為月表凍結數字'
  ws.getCell(`${dc(0)}16`).font = { size: 9, color: { argb: 'FF808080' } }

  // 明細
  let row = CHART_BOTTOM + 2
  ws.getCell(`A${row}`).value = title; ws.getCell(`A${row}`).font = { bold: true, size: 12 }
  row += 1
  const H1 = [['A', '工地別'], ['F', '請款金額'], ['G', '請款日期'], ['H', '請款項目'], ['I', '預定收款日期'], ['J', '備註']]
  const H2 = [['K', '工地別'], ['L', '請款日期'], ['M', '預定收款日期'], ['N', '實際收款日期'], ['O', '收款金額'], ['P', '收款項目'], ['Q', '票期']]
  ws.mergeCells(`A${row}:E${row}`)
  for (const [c, t] of [...H1, ...H2]) {
    const cell = ws.getCell(`${c}${row}`); cell.value = t; cell.font = { bold: true }; cell.fill = HEAD; cell.border = border
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  }
  ws.getRow(row).height = 30
  const first = row + 1
  const n = Math.max(r.bills.length, r.recs.length, 1)
  for (let k = 0; k < n; k++) {
    const rr = first + k
    ws.mergeCells(`A${rr}:E${rr}`)
    const b = r.bills[k]; const x = r.recs[k]
    const put = (c, v, fmt) => { const cell = ws.getCell(`${c}${rr}`); cell.value = v; cell.border = border; if (fmt) cell.numFmt = fmt; cell.alignment = { vertical: 'middle', wrapText: c === 'H' || c === 'P' } }
    put('A', b?.case_name ?? ''); put('F', b ? b.amount : null, MONEY); put('G', roc(b?.date)); put('H', b ? b.name : ''); put('I', roc(b?.expected)); put('J', b?.paid ? '已收款' : '')
    put('K', x?.case_name ?? ''); put('L', roc(x?.billDate)); put('M', roc(x?.expected)); put('N', roc(x?.date)); put('O', x ? x.amount : null, MONEY); put('P', x ? x.name : '')
    put('Q', x ? (/^\d{4}-/.test(x.term) ? roc(x.term) : x.term) : '')
    if (x?.timing) for (const c of ['K', 'L', 'M', 'N', 'O', 'P', 'Q']) ws.getCell(`${c}${rr}`).fill = x.timing === 'ok' ? GREEN : ORANGE
  }
  row = first + n + 1
  ws.getCell(`N${row}`).value = '綠底色表示按時(或提前)收款'; ws.getCell(`N${row}`).fill = GREEN
  ws.getCell(`N${row + 1}`).value = '橘底色表示逾期收款'; ws.getCell(`N${row + 1}`).fill = ORANGE
  row += 2
  const tot = ws.getRow(row)
  tot.getCell('A').value = title
  tot.getCell('F').value = { formula: `SUM(F${first}:F${first + n - 1})`, result: r.billSum }
  tot.getCell('O').value = { formula: `SUM(O${first}:O${first + n - 1})`, result: r.recSum }
  for (const c of ['A', 'F', 'O']) { tot.getCell(c).font = { bold: true }; tot.getCell(c).border = { top: { style: 'thin' }, bottom: { style: 'double' } } }
  tot.getCell('F').numFmt = MONEY; tot.getCell('O').numFmt = MONEY
  row += 2
  const line = (label, v, ratio) => {
    const rw = ws.getRow(row++)
    rw.getCell('A').value = label; rw.getCell('A').font = { bold: true }
    rw.getCell('H').value = v; rw.getCell('H').numFmt = MONEY
    if (ratio != null) { rw.getCell('I').value = ratio; rw.getCell('I').numFmt = '0.0%' }
  }
  line(`${rocY(yr)}年累積營業額(累積開立發票金額)`, r.ytdRev, r.yearTarget ? r.ytdRev / r.yearTarget : null)
  line(`累積目標營業額(至${M}月底)`, r.ytdTarget || '未設定', r.ytdTarget && r.yearTarget ? r.ytdTarget / r.yearTarget : null)
  line(`${rocY(yr)}年總收款金額(累積收款金額)`, r.ytdRec)
  if (r.yearTarget) { const rw = ws.getRow(row++); rw.getCell('A').value = `${rocY(yr)}年度目標營業額`; rw.getCell('H').value = r.yearTarget; rw.getCell('H').numFmt = MONEY }
  if (r.frozen && Math.round(r.billSum - r.monthBill)) {
    ws.getRow(row + 1).getCell('A').value = `註：月表凍結的${M}月請款為 ${Math.round(r.monthBill).toLocaleString()}，與明細合計差 ${Math.round(r.billSum - r.monthBill).toLocaleString()}（明細為目前資料）。`
  }
  ws.pageSetup.printArea = `A1:Q${row + 1}`
  // 圖表：左邊請款、右邊收款
  const cats = r.series.map((x) => `${x.m}月`)
  const chart = (what, cols, vals, from, to) => ({ title: `${r.unit}每月${what}金額（${rocY(yr)}年 vs ${rocY(yr - 1)}年）`, cats, catCol: 'S', head: 2, from, to,
    series: cols.map((col, k) => ({ col, name: `${rocY(yr - k)}年${what}`, vals: r.series.map((x) => x[vals[k]]) })) })
  return { sheet: r.unit, no: ws.id, charts: [chart('請款', ['T', 'U'], ['bill', 'billPrev'], [0, CHART_TOP], [8, CHART_BOTTOM]), chart('收款', ['V', 'W'], ['rec', 'recPrev'], [9, CHART_TOP], [17, CHART_BOTTOM])] }
}

export async function monthlyBuffer({ reps }) {
  const wb = new ExcelJS.Workbook()
  wb.creator = '請收款系統'
  const specs = reps.map((r) => sheetFor(wb, r))
  return addCharts(await wb.xlsx.writeBuffer(), specs)
}

export async function buildMonthlyXlsx(args) {
  const out = await monthlyBuffer(args)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `${rocY(args.ym.slice(0, 4))}${args.ym.slice(5, 7)}月明細表.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
