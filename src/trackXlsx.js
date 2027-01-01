// 業主請款追蹤表 Excel（工務會議提報用）：第一頁本週異常，第二頁起依案件的請款明細
const F = '微軟正黑體'
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const S = { style: 'thin', color: { argb: 'FFBFBFBF' } }
const BOX = { left: S, right: S, top: S, bottom: S }
const RED = 'FFB42318'
const ROCFMT = '[$-404]e/m/d;@'
const xdate = (d) => (d ? new Date(`${d}T00:00:00Z`) : null)
const roc = (d) => `${Number(d.slice(0, 4)) - 1911}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
const lines = (t, w) => String(t || '').split('\n').reduce((n, s) => n + Math.max(1, Math.ceil([...s].reduce((k, ch) => k + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0) / w)), 0)
export const HEAD = ['工地別', '估驗項目', '付款金額', '預定請款日\n(依內控預估)', '工地預估\n請款日', '差異天數', '實際請款日', '預定收款日', '狀況', '備註']
export const DATE_HEAD = '預計請款／\n收款日'
export const DAYS_NOTE = '天數：可請未請＝達成後未請款天數；進度落差過大＝已超過內控預定請款日的天數（同案取最久）；過期未收＝超過原預定收款日的天數（沒填的算請款後天數）'

export async function trackBuffer({ alerts, rows, totals, meeting, today, side }, ExcelJS) {
  if (!ExcelJS) ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('業主請款追蹤表', { pageSetup: { paperSize: 8, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 } },
    headerFooter: { oddFooter: '&C第 &P 頁，共 &N 頁' } })
  ws.columns = [15, 46, 18, 16, 14, 13, 17, 14, 18, 56].map((width) => ({ width }))
  const put = (r, c, v, { size = 12, bold, color = 'FF000000', h, wrap, fmt, fill, box = true } = {}) => {
    const x = ws.getCell(r, c)
    x.value = v === '' || v === undefined ? null : v
    x.font = { name: F, size, bold: !!bold, color: { argb: color } }
    x.alignment = { vertical: 'middle', horizontal: h, wrapText: !!wrap }
    if (fmt) x.numFmt = fmt
    if (fill) x.fill = solid(fill)
    if (box) x.border = BOX
    return x
  }
  const wide = (r, v, o) => { ws.mergeCells(r, 1, r, 10); put(r, 1, v, { box: false, ...o }) }
  wide(1, '晨禎營造股份有限公司-業主請款追蹤表', { size: 16, bold: true, color: 'FFFFFFFF', h: 'center', fill: 'FF0B5394' }); ws.getRow(1).height = 28
  wide(2, `工務會議 ${roc(meeting)}（四）　資料截至 ${roc(today)}　粗體＝上次會議後有變動　灰底＝日期已過、待工地更新日期　金額含稅${side ? '' : '　不含自建案、修繕、其它區塊'}`, { size: 11, color: 'FF595959' })
  totals.forEach((k, i) => {
    const r = 3 + Math.floor(i / 3); const [a, b] = [[1, 2], [3, 7], [8, 10]][i % 3]
    ws.mergeCells(r, a, r, b); ws.getRow(r).height = 24
    put(r, a, `${k.t}：${k.n} 筆　${Math.round(k.amt).toLocaleString('en-US')} 元`, { size: 13, bold: true, color: k.red ? RED : 'FF2B2B2E', box: false })
  })
  const head = (r, hs) => { hs.forEach((t, k) => put(r, k + 1, t, { bold: true, color: 'FFFFFFFF', h: 'center', wrap: true, fill: 'FF0B5394' })); ws.getRow(r).height = 36 }
  const title = (r, t) => { wide(r, t, { size: 14, bold: true }); ws.getRow(r).height = 28 }

  title(5, '本週異常（工管提報）')
  head(6, ['工地別', '項目', '金額', '異常', '天數', '負責人', DATE_HEAD, '原因/處理情形', '', '']); ws.mergeCells('H6:J6')
  let r = 7
  if (!alerts.length) { wide(r, '本週沒有異常'); r++ }
  for (const a of alerts) {
    const c = { h: 'center', wrap: true }
    put(r, 1, a.case_name, c); put(r, 2, a.name, { wrap: true }); put(r, 3, Math.round(a.amt), { fmt: '#,##0' })
    put(r, 4, a.kind, { ...c, bold: true, color: RED }); put(r, 5, a.days, { ...c, color: RED }); put(r, 6, a.owner, c)
    put(r, 7, a.date ? xdate(a.date) : a.when, a.date ? { ...c, fmt: ROCFMT } : c); put(r, 8, a.reason, { wrap: true }); put(r, 9, null); put(r, 10, null); ws.mergeCells(r, 8, r, 10)
    ws.getRow(r).height = 17 * Math.max(lines(a.name, 44), lines(a.owner, 11), a.date ? 1 : lines(a.when, 11), lines(a.reason, 84)) + 8
    r++
  }
  wide(r, DAYS_NOTE, { size: 11, color: 'FF595959' })
  ws.getRow(r).addPageBreak()
  r++; title(r, '請款明細'); r++; head(r, HEAD)
  ws.pageSetup.printTitlesRow = `${r}:${r}`
  for (const x of rows) {
    r++
    const o = { bold: x.bold, fill: x.grey ? 'FFF2F2F2' : undefined }; const c = { ...o, h: 'center' }; const dt = { ...c, fmt: ROCFMT }
    put(r, 1, x.case_name, { ...c, wrap: true }); put(r, 2, x.name, { ...o, wrap: true }); put(r, 3, Math.round(x.amt), { ...o, fmt: '#,##0' })
    put(r, 4, xdate(x.forecast), dt); put(r, 5, xdate(x.site), dt); put(r, 6, x.gap, { ...c, color: x.gap > 90 ? RED : undefined })
    put(r, 7, xdate(x.bill), dt); put(r, 8, xdate(x.due), { ...dt, color: x.late ? RED : undefined })
    put(r, 9, x.st, { ...c, color: ['過期未收', '可請未請'].includes(x.st) ? RED : undefined }); put(r, 10, x.note, { ...o, wrap: true })
    ws.getRow(r).height = 17 * Math.max(lines(x.name, 44), lines(x.note, 54)) + 3
  }
  return wb.xlsx.writeBuffer()
}

export async function downloadTrack(args) {
  const buf = await trackBuffer(args)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `業主請款追蹤表_${roc(args.meeting).replace(/\//g, '.')}.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
