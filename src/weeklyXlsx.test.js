import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { weeklyBuffer } from './weeklyXlsx.js'

const base = { case_id: 'A', case_name: '甲案', case_sort: 1, category: '一般', closed: false, in_weekly: true, unit: '土建', block_id: 1, block_title: '土建工程付款比例表', block_kind: '主約', contract_amount: 1000000, counts_revenue: true, block_counts_revenue: true, pz_shadow: false, excluded: false }
const own = { ...base, case_id: 'S', case_name: '自建甲', case_sort: 2, category: '自建', counts_revenue: false }
const fix = { ...base, case_id: 'R', case_name: '修繕', case_sort: 3, category: '修繕', block_id: 30, contract_amount: null, counts_revenue: false }
const items = [
  { ...base, id: 1, name: '一期', bill_date: '2026-11-01', invoice_amount: 100000, expected_receipt_date: '2026-12-01', latest_receipt_date: '2026-12-28', receipt_reason: '業主簽核中' },
  { ...base, id: 2, name: '二期', bill_date: '2026-12-15', invoice_amount: 200000, expected_receipt_date: '2027-01-31' },
  { ...base, id: 3, name: '三期', bill_date: '2026-10-01', invoice_amount: 300000 },
  { ...base, id: 4, name: '下週才請', bill_date: '2026-12-22', invoice_amount: 50000 },
  { ...own, id: 5, block_id: 20, block_title: '結構體', contract_amount: 400, name: 'a', bill_date: '2026-05-01', invoice_amount: 400 },
  { ...own, id: 6, block_id: 21, block_title: '裝修', contract_amount: 600, name: 'b' },
  { ...own, id: 7, block_id: 21, block_title: '裝修', contract_amount: 600, name: 'c' },
  { ...fix, id: 8, name: '抓漏', bill_date: '2026-09-01', invoice_amount: 87000, expected_receipt_date: '2026-10-30' },
  { ...fix, id: 9, name: '已收完的修繕', bill_date: '2026-09-01', invoice_amount: 5000 },
  { ...base, unit: '機電', block_id: 40, block_title: '平轉合約付款比例表', block_kind: '平轉', id: 10, name: '一期' },
]
const receipts = [
  { id: 1, item_id: 3, receipt_date: '2026-12-16', amount: 300000, pay_method: '支票', due_date: '2026-12-31' },
  { id: 2, item_id: 5, receipt_date: '2026-05-01', amount: 400 }, { id: 3, item_id: 9, receipt_date: '2026-10-01', amount: 5000 }]
const targets = Array.from({ length: 12 }, (_, k) => ({ unit: '土建', ym: `2026-${String(k + 1).padStart(2, '0')}`, target: 500000000 }))
const wb = new ExcelJS.Workbook()
const buf = await weeklyBuffer({ items, receipts, targets, basis: '請款日', mon: '2026-12-14', sun: '2026-12-20', today: '2026-12-29' })
await wb.xlsx.load(buf)
const ws = wb.getWorksheet('總表 (週)')
const red = (a) => ws.getCell(a).font.color?.argb === 'FFFF0000'

test('一批請款或收款一列；自建合併一列；修繕只列還沒收的', () => {
  assert.deepEqual([3, 4, 5, 6, 7].map((r) => ws.getCell(`B${r}`).value), ['甲案', '甲案', '甲案', '自建甲', '修繕-抓漏'])
  assert.equal(ws.getCell('C6').value, 1000)
  assert.equal(ws.getCell('C7').value, 87000)
  assert.equal(ws.getCell('P6').value, '-')
  assert.equal(ws.getCell('B8').value, null)
})
test('平轉是機電唯一合約時只寫案名', () => assert.equal(wb.getWorksheet('總表 (週) (機電)').getCell('B3').value, '甲案'))
test('本週收款、本週請款：整列粗體，該段紅字', () => {
  assert.ok(ws.getCell('C3').font.bold && red('J3') && red('K3') && !red('G3'))
  assert.ok(ws.getCell('C5').font.bold && red('G5') && red('I5') && !red('J5'))
  assert.ok(!ws.getCell('C4').font.bold)
})
test('逾預定收款日：案別與預定收款日期黃底', () => {
  for (const a of ['B4', 'I4', 'B7', 'I7']) assert.equal(ws.getCell(a).fill.fgColor.argb, 'FFFFFF00')
  assert.equal(ws.getCell('C4').fill?.fgColor, undefined)
  assert.notEqual(ws.getCell('B5').fill?.fgColor?.argb, 'FFFFFF00')
})
test('日期是真的日期、顯示民國年；標楷體；A3 橫式', () => {
  assert.ok(ws.getCell('M3').value instanceof Date)
  assert.equal(ws.getCell('G4').numFmt, '[$-404]e/m/d;@')
  assert.equal(ws.getCell('B3').font.name, '標楷體')
  assert.equal(ws.pageSetup.paperSize, 8)
  assert.equal(ws.columns.some((c) => c.hidden), false)
})
test('下方統計', () => {
  assert.equal(ws.getCell('C11').value, 300000) // 上週收款
  assert.equal(ws.getCell('F11').value, 200000) // 12月請款：不含下週才請的
  assert.equal(ws.getCell('F14').value, 600000)
  assert.equal(ws.getCell('E16').value, '年度目標(60億)\n達成率')
  assert.equal(ws.getCell('F17').value, 1)
})
test('收款日延後：日期欄寫最新預計、註解框寫原定與原因', () => {
  assert.equal(ws.getCell('I4').value.toISOString().slice(0, 10), '2026-12-28')
  assert.equal(ws.getCell('H4').value, '一期')
  assert.equal(ws.getCell('I4').note.texts[0].text, '原定 115/12/1，延至 115/12/28\n業主簽核中')
  assert.equal(ws.getCell('I7').note, undefined) // 沒填原因、也沒有新日期的不放框
  assert.equal(ws.getCell('I7').value.toISOString().slice(0, 10), '2026-10-30')
  assert.equal(ws.getCell('C13').value, 400000) // 預估12月收款：已收 30 萬＋延到 12/28 的 10 萬
  assert.equal(ws.getCell('B14').value, '至目前年度累積收款')
  assert.equal(ws.getCell('B15').value, null) // 統計區跟人工版一樣，左邊只有四列
})
test('註解框直接顯示、會印出來，而且不超出自己那一列', async () => {
  const zip = await JSZip.loadAsync(buf)
  const vml = await zip.file('xl/drawings/vmlDrawing1.vml').async('string')
  assert.equal(vml.match(/<x:Visible\/>/g).length, 1)
  const a = vml.match(/<x:Anchor>([^<]+)</)[1].split(',').map(Number)
  assert.deepEqual([a[0], a[2], a[4], a[6]], [9, 3, 10, 3])
  assert.ok(a[7] <= ws.getRow(4).height * 96 / 72)
  assert.match(await zip.file('xl/worksheets/sheet1.xml').async('string'), /cellComments="asDisplayed"/)
  assert.equal(zip.file('xl/drawings/vmlDrawing2.vml'), null)
})
