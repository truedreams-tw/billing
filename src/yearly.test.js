// 年度月表彙總：未來月份留空、達成率用年度目標、1 月預設看上一年
import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { yearReport, defaultYear, UNITS } from './monthly.js'
import { progressBuffer } from './progressXlsx.js'
import { monthlyBuffer } from './monthlyXlsx.js'
import { monthReport } from './monthly.js'

const it = (id, bill_date, invoice_amount) => ({ id, case_id: 'A', case_name: '甲', unit: '土建', name: `${id}期`, counts_revenue: true, bill_date, invoice_amount, received: 0 })
const data = { items: [it(1, '2026-02-01', 100), it(2, '2026-11-05', 300), it(3, '2025-11-05', 50)], receipts: [{ id: 1, item_id: 1, receipt_date: '2026-03-01', amount: 100 }],
  history: [{ ym: '2026-01', unit: '土建', billed: 600, received: 40 }], targets: [{ unit: '土建', ym: '2026-01', target: 1000 }, { unit: '土建', ym: '2026-12', target: 1000 }], basis: '請款日', caseSort: new Map() }

test('凍結月份用月表數字，累積與達成率逐月累加，還沒到的月份留空', () => {
  const r = yearReport(data, 2026, '土建', '2026-11')
  assert.deepEqual(r.months.map((m) => m.billYtd), [600, 700, 700, 700, 700, 700, 700, 700, 700, 700, 1000, null])
  assert.deepEqual([r.months[10].rate, r.months[11].bill, r.months[10].billPrev, r.recSum, r.live[0]], [0.5, null, 50, 140, 2])
})
test('隔年 1 月看上一年：12 個月都有', () => {
  assert.deepEqual(['2027-01-05', '2027-02-01', '2026-12-30'].map(defaultYear), [2026, 2027, 2026])
  assert.equal(yearReport(data, 2026, '土建', '2027-01').months[11].billYtd, 1000)
})
test('匯出：排在案件前面，兩張圖對到自己的工作表', async () => {
  const yearly = UNITS.map((u) => yearReport(data, 2026, u, '2026-12'))
  const buf = await progressBuffer({ list: [], notes: false, today: '2026-12-30', yearly })
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf)
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['進度一覽', '115年月表 (土建)', '115年月表 (機電)'])
  assert.deepEqual([wb.worksheets[1].getCell('B16').value, wb.worksheets[1].getCell('D16').value], [1000, 0.5])
  const zip = await JSZip.loadAsync(buf)
  assert.match(await zip.file('xl/charts/chart1.xml').async('string'), /'115年月表 \(土建\)'!\$B\$4:\$B\$15/)
  assert.match(await zip.file('xl/charts/chart4.xml').async('string'), /'115年月表 \(機電\)'!\$H\$4:\$H\$15/)
  assert.match(await zip.file('xl/worksheets/sheet3.xml').async('string'), /<drawing r:id/)
})
test('月報 Excel：版面同原月表，折線圖在合計下方，近 6 個月可跨年', async () => {
  const reps = UNITS.map((unit) => monthReport({ ...data, receipts: [{ id: 1, item_id: 1, receipt_date: '2026-02-20', amount: 100 }], items: [{ ...it(1, '2026-02-01', 100), expected_receipt_date: '2026-02-10' }], ym: '2026-02', unit, nowYm: '2026-12' }))
  assert.deepEqual(reps[0].recent.map((s) => s.label), ['114年9月', '114年10月', '114年11月', '114年12月', '115年1月', '115年2月'])
  const buf = await monthlyBuffer({ reps }); const zip = await JSZip.loadAsync(buf)
  assert.equal(Object.keys(zip.files).filter((f) => /charts\/chart\d/.test(f)).length, 4)
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const ws = wb.getWorksheet('土建')
  assert.deepEqual([ws.getCell('B4').value, ws.getCell('B6').value, ws.getCell('J6').fill.fgColor.argb, ws.getCell('A9').value, ws.getCell('B9').value.result], ['請款金額', 100, 'FFFFC000', '115年2月份', 100])
  assert.deepEqual([ws.pageSetup.paperSize, ws.pageSetup.orientation, ws.columns.some((c) => c.hidden)], [8, 'portrait', false])
  const pct = ws.getCell('E12') // 應達成率：數值套文字格式，12 月 100.0% 也要放得下
  assert.deepEqual([pct.value, pct.alignment.shrinkToFit, pct.alignment.wrapText || false], [0.5, true, false]); assert.match(pct.numFmt, /應.*達.*成.*率.*0\.0%/)
  const top = [...(await zip.file('xl/drawings/drawing1.xml').async('string')).matchAll(/<xdr:from>.*?<xdr:row>(\d+)</g)].map((m) => Number(m[1]))
  assert.ok(top[0] >= 13 && top[1] > top[0])
})
