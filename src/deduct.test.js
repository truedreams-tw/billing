// 追減（負數）請款：業主付款時和同一批請款一起沖抵，收款也登負數。沒沖抵前要算在未收裡
import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { isPaidUp, isOpenAR, openAmount, overReceived, statusOf } from './rules.js'
import { trackRows, alertRows, reportRows, reportTotals } from './track.js'
import { weeklyBuffer } from './weeklyXlsx.js'

const T = '2026-12-29'
const base = { case_id: 'A', case_name: '甲案', case_mode: '土機分開', case_sort: 1, category: '一般', closed: false, in_weekly: true, unit: '機電', block_id: 1, block_title: '機電-追加減', block_kind: '追加減',
  contract_amount: 1000, counts_revenue: true, block_counts_revenue: true, pz_shadow: false, excluded: false, bill_date: '2026-12-29', invoice_date: '2026-12-29', expected_receipt_date: '2027-03-06', received: 0 }
const items = [{ ...base, id: 1, name: '第1次', invoice_amount: 580 }, { ...base, id: 2, name: '第2次', invoice_amount: 573 }, { ...base, id: 3, name: '第3次', invoice_amount: -400 }]
const sum = (xs) => xs.reduce((s, x) => s + x.amt, 0)
const cases = [{ id: 'A' }]

test('追減收到同額負數才結清；金額 0 的請款後就結清', () => {
  const d = items[2]
  assert.deepEqual([isPaidUp(d), isOpenAR(d), openAmount(d), statusOf(d, T).t], [false, true, -400, '待沖抵'])
  assert.deepEqual([isPaidUp({ ...d, received: -100 }), openAmount({ ...d, received: -100 })], [false, -300])
  assert.deepEqual([isPaidUp({ ...d, received: -400 }), openAmount({ ...d, received: -400 }), statusOf({ ...d, received: -400 }, T).t], [true, 0, '已收齊'])
  assert.equal(isPaidUp({ ...d, invoice_amount: 0 }), true)
  assert.equal(openAmount({ ...items[0], received: 600 }), 0)
})
test('收款超過：追減反過來看，而且不能登正數', () => {
  assert.deepEqual([[580, 581], [580, 582], [-400, -400], [-400, -100], [-400, -402], [-400, 100]].map(([inv, r]) => overReceived(inv, r)), [false, true, false, false, true, true])
})
test('每週追蹤：待收合計扣掉追減；到期後跟著同一次請款列，不要承辦填原因', () => {
  const now = trackRows(items, cases, T)
  assert.equal(sum(now), 753)
  assert.equal(reportTotals(now, items, [], T).find((x) => x.t === '已請款待收').amt, 753)
  const later = '2027-03-20'
  const moved = items.map((i) => (i.invoice_amount > 0 ? { ...i, latest_receipt_date: '2027-04-10', receipt_reason: '業主簽核中' } : i))
  const rows = trackRows(moved, cases, later)
  assert.deepEqual(rows.map((r) => [r.k, r.due]), [['B', '2027-04-10'], ['B', '2027-04-10'], ['B', '2027-04-10']])
  assert.match(rows[2].note, /^追減，和同次請款一起沖抵/)
  assert.deepEqual(alertRows(rows, [], later).map((a) => a.amt), [580, 573])
  assert.equal(sum(reportRows(rows, later)), 753)
})
test('單獨一筆追減過了收款日，不算過期未收', () => {
  const [r] = trackRows([items[2]], cases, '2027-05-01')
  assert.deepEqual([r.k, r.st, r.amt], ['R', '已請款待收', -400])
  assert.equal(statusOf(items[2], '2027-05-01').t, '待沖抵')
})
const sheet = async (xs, receipts, mon, sun, today) => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await weeklyBuffer({ items: xs, receipts, targets: [], basis: '請款日', mon, sun, today }))
  return wb.getWorksheet('總表 (週) (機電)')
}
test('週表：請款中扣掉追減、請款項目列出名稱；一起沖抵後就不再列', async () => {
  const ws = await sheet(items, [], '2026-12-28', '2027-01-03', T)
  assert.deepEqual([ws.getCell('F3').value, ws.getCell('H3').value], [753, '第1次、第2次、第3次'])
  const rec = items.map((i) => ({ id: i.id, item_id: i.id, receipt_date: '2027-03-05', amount: i.invoice_amount, pay_method: '匯款' }))
  const w2 = await sheet(items, rec, '2027-03-01', '2027-03-07', '2027-03-06')
  assert.deepEqual([w2.getCell('F3').value, w2.getCell('K3').value, w2.getCell('B4').value], [0, 753, null])
})
test('週表預估當月收款：業主延後付款，追減跟著同次請款移到新的月份；單獨追減不標黃底', async () => {
  const moved = items.map((i) => (i.invoice_amount > 0 ? { ...i, latest_receipt_date: '2027-04-10' } : i))
  const est = (ws) => { for (let r = 1; r < 30; r++) if (/^預估/.test(ws.getCell(`B${r}`).value)) return ws.getCell(`C${r}`).value }
  assert.equal(est(await sheet(moved, [], '2027-03-01', '2027-03-07', '2027-03-02')), 0)
  assert.equal(est(await sheet(moved, [], '2027-04-05', '2027-04-11', '2027-04-06')), 753)
  const ws = await sheet([items[2]], [], '2027-04-05', '2027-04-11', '2027-04-06')
  assert.equal(ws.getCell('F3').value, -400)
  assert.notEqual(ws.getCell('I3').fill?.fgColor?.argb, 'FFFFFF00')
})
