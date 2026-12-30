// 各案請款進度明細（對外）：比例口徑、不外流的欄位、附週表
import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { progressCases } from './progress.js'
import { deductOf } from './pages/caseCalc.js'
import { progressBuffer, sheetNames, progressName } from './progressXlsx.js'

const T = '2026-12-30'
const cases = [{ id: 'A', name: '甲/案', mode: '土機分開' }]
const blocks = [
  { id: 1, case_id: 'A', seq: 1, title: '土建工程付款比例表', unit: '土建', kind: '主約', contract_amount: 1000000 },
  { id: 2, case_id: 'A', seq: 2, title: '機電工程付款比例表', unit: '機電', kind: '主約', contract_amount: 500000 },
  { id: 3, case_id: 'A', seq: 3, title: '平轉合約付款比例表', unit: '機電', kind: '平轉', contract_amount: 444444, pz_of: 2 },
  { id: 4, case_id: 'A', seq: 4, title: '其它', unit: '土建', kind: '其它', contract_amount: null },
  { id: 5, case_id: 'A', seq: 5, title: '空的追加減', unit: '土建', kind: '追加減', contract_amount: null },
]
const it = (id, block_id, o) => ({ id, block_id, case_id: 'A', seq: id, code: String(id), name: `第${id}期`, ratio: 0.1, calc_amount: 100000, invoice_amount: null, prepay_deduct: 0, retention_deduct: 0, received: 0, bill_date: null, ...o })
const items = [
  it(1, 1, { invoice_amount: 95000, retention_deduct: 5000, received: 95000, bill_date: '2026-10-01', expected_receipt_date: '2026-11-01', last_receipt_date: '2026-11-03', note: '內部備註77', invoice_no: 'XX12345678', forecast_date: '2026-09-09', receipt_reason: '內部原因' }),
  it(2, 1, { invoice_amount: 100000, received: 40000, bill_date: '2026-12-01', expected_receipt_date: '2026-12-20', latest_receipt_date: '2027-01-20', last_receipt_date: '2026-12-22' }),
  it(3, 1, { void_kind: '作廢', calc_amount: 99 }),
  it(4, 2, { calc_amount: 50000, invoice_amount: 50000, bill_date: '2026-12-01' }),
  it(5, 3, { calc_amount: 44444, invoice_amount: 44444, bill_date: '2026-12-01' }),
  it(6, 4, { ratio: null, calc_amount: 317839, name: '申報開工空污費$317,824+手續費$15(本工程)' }),
]
const make = (o) => progressCases({ cases, blocks, items, ...o })
const book = async (o) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await progressBuffer({ list: make(o), today: T, ...o })); return wb }
const all = (wb) => { const v = []; wb.eachSheet((w) => w.eachRow((r) => r.eachCell((c) => v.push(c.value?.text ?? c.value)))); return v }

test('比例：已請加回保留款、已收照實收；作廢不計；平轉、空的表不列', () => {
  const [c] = make()
  assert.deepEqual(c.tables.map((t) => t.title), ['土建工程付款比例表', '機電工程付款比例表', '其它'])
  assert.deepEqual([c.tables[0].billedPct, c.tables[0].recvPct, c.tables[0].total, c.tables[2].billedPct], [0.2, 0.135, 200000, null])
  assert.deepEqual(c.summary.map((s) => [s.unit, s.contract, s.lastName, s.last]), [['土建', 1000000, '第2期', '2026-12-01'], ['機電', 500000, '第4期', '2026-12-01']])
})
test('付款日期：收齊才填，部分付款另外標；預計付款日期用最新預計', () => {
  const [a, b, v] = make()[0].tables[0].rows
  assert.deepEqual([a.paid, a.st, b.paid, b.part, b.due, b.st], ['2026-11-03', 'paid', null, true, '2027-01-20', 'billed'])
  assert.match(v.name, /（已作廢）$/)
})
test('內部欄位不外流；備註要勾才有', async () => {
  const s = (o) => book(o).then((wb) => all(wb).map(String).join('|'))
  const plain = await s({ notes: false })
  assert.doesNotMatch(plain, /內部|XX12345678|平轉|備註/)
  assert.match(await s({ notes: true }), /內部備註77/)
})
test('保留款案件：三個金額欄、合計只算已請款、核退不算估驗；全數退還或負數的維持一般表格', async () => {
  const c2 = [{ id: 'B2', name: '乙', mode: '土建' }]
  const b2 = [{ id: 9, case_id: 'B2', seq: 1, title: '土建工程付款比例表', unit: '土建', kind: '主約', contract_amount: 300 }]
  const x = (id, o) => it(id, 9, { case_id: 'B2', ratio: 0.5, calc_amount: 150, ...o })
  const its = [x(21, { invoice_amount: 140, retention_deduct: 10, received: 140, bill_date: '2026-10-01' }), x(22, { invoice_amount: 143, retention_deduct: 7 }), x(23, { ratio: null, name: '核退保留款', calc_amount: 17, invoice_amount: 17 })]
  const run = (y) => progressCases({ cases: c2, blocks: b2, items: y })
  const [c] = run(its); const t = c.tables[0]
  assert.deepEqual([c.retention, t.total, t.cut, t.invoiced, t.billedPct], [true, 300, -10, 140, 0.5])
  assert.deepEqual(t.rows.map((r) => [r.amt, r.cut, r.inv]), [[150, -10, 140], [150, null, null], [null, 17, null]])
  const done = run(its.map((i) => ({ ...i, bill_date: '2026-10-01', received: i.invoice_amount })))[0].tables[0]
  assert.deepEqual([done.billedPct, done.recvPct, done.cut, done.invoiced], [1, 1, 0, 300])
  assert.equal(run([{ ...its[0] }, { ...its[1], retention_deduct: -10 }])[0].retention, false)
  assert.equal(run([{ ...its[0], retention_deduct: -10 }])[0].retention, false)
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await progressBuffer({ list: [c], today: T, notes: false }))
  assert.deepEqual(wb.worksheets[1].getRow(7).values.slice(1), ['項次', '估驗項目', '付款比例', '估驗金額', '扣保留款', '發票金額', '請款日期', '預計\n付款日期', '付款日期'])
})
test('扣回預付款：多一欄，已請比例不重複計；兩種扣款都有時兩欄都列', async () => {
  const c2 = [{ id: 'B3', name: '丙', mode: '土建', has_prepay: true }]
  const b2 = [{ id: 8, case_id: 'B3', seq: 1, title: '土建工程付款比例表', unit: '土建', kind: '主約', contract_amount: 1000 }]
  const y = (id, o) => it(id, 8, { case_id: 'B3', bill_date: '2026-10-01', ...o })
  const its = [y(31, { name: '預付款', ratio: 0.3, calc_amount: 300, invoice_amount: 300 }), y(32, { ratio: 1, calc_amount: 1000, prepay_deduct: 300, invoice_amount: 700 })]
  const run = (xs) => progressCases({ cases: c2, blocks: b2, items: xs })[0]
  const c = run(its); const t = c.tables[0]
  assert.deepEqual([c.prepay, c.retention, t.total, t.preCut, t.invoiced, t.billedPct], [true, false, 1300, -300, 1000, 1])
  const head = async (x) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await progressBuffer({ list: [x], today: T, notes: false })); return wb.worksheets[1].getRow(7).values.slice(4, -3) }
  assert.deepEqual(await head(c), ['估驗金額', '扣回預付款', '發票金額'])
  assert.deepEqual(await head(run([its[0], { ...its[1], retention_deduct: 50, invoice_amount: 650 }])), ['估驗金額', '扣回預付款', '扣保留款', '發票金額'])
  assert.deepEqual(await head(run([its[0]])), ['付款金額'])
  // 沒勾「請款時扣回預付款」＝合約減價後一次扣回多領的，不能寫成逐期扣回，也不會拿來估後面各期
  c2[0].has_prepay = false
  const once = run(its); assert.deepEqual(await head(once), ['估驗金額', '扣回多領款', '發票金額'])
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await progressBuffer({ list: [once], today: T, notes: false }))
  assert.match(all(wb).join('|'), /合約變更減價，一次扣回先前多領的 300 元/); assert.doesNotMatch(all(wb).join('|'), /扣回預付款|各期扣回/)
  assert.equal(deductOf(y(33, { bill_date: null, calc_amount: 100 }), its, c2[0]).pre, 0)
})
test('一覽有案號，依案號由小到大', async () => {
  const list = progressCases({ cases: ['CC2', 'AA104', 'AA98'].map((id) => ({ id, name: id, mode: '土建' })), blocks: [], items: [] })
  assert.deepEqual(list.map((c) => c.id), ['AA98', 'AA104', 'CC2'])
  assert.equal((await book({ notes: false })).worksheets[0].getCell('A4').value, 'A')
})
test('分頁名稱合法不重複，一覽可連到各案', async () => {
  assert.deepEqual(sheetNames(['甲/案', '甲:案', '進度一覽']), ['甲-案', '甲-案(2)', '進度一覽(2)'])
  const wb = await book({ notes: false })
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['進度一覽', '甲-案'])
  assert.equal(wb.worksheets[0].getCell('B4').value.hyperlink, "#'甲-案'!A1")
  assert.equal(progressName(T), '各案請款進度明細_115.12.30.xlsx')
})
test('含當週週表：排在一覽後面，註解框照樣顯示；案件叫週表的名稱也不會撞名', async () => {
  const w = { case_id: 'A', case_name: '甲案', case_sort: 1, category: '一般', in_weekly: true, unit: '土建', block_id: 1, block_title: '土建工程付款比例表', block_kind: '主約', contract_amount: 1000000, counts_revenue: true, id: 1, name: '一期', bill_date: '2026-11-01', invoice_amount: 100, expected_receipt_date: '2026-12-01', latest_receipt_date: '2027-01-05', receipt_reason: '簽核中' }
  const weekly = { items: [w], receipts: [], targets: [], basis: '請款日', mon: '2026-12-28', sun: '2027-01-03' }
  const buf = await progressBuffer({ list: make(), today: T, notes: false, weekly })
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf)
  assert.deepEqual(wb.worksheets.map((x) => x.name), ['進度一覽', '總表 (週)', '總表 (週) (機電)', '甲-案'])
  assert.equal(wb.worksheets[1].getCell('A1').value, '統計日期區間 12/28~01/03')
  const zip = await JSZip.loadAsync(buf)
  assert.match(await zip.file('xl/drawings/vmlDrawing2.vml').async('string'), /visibility:visible/)
  assert.match(await zip.file('xl/worksheets/sheet2.xml').async('string'), /cellComments="asDisplayed"/)
  assert.deepEqual(sheetNames(['總表 (週)']), ['總表 (週)(2)'])
})
