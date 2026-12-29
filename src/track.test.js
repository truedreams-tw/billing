import test from 'node:test'
import assert from 'node:assert/strict'
import { meetings, trackRows, nextRows, alertRows, reportRows, reportTotals } from './track.js'
import { statusOf } from './rules.js'

const T = '2026-12-29'
const cases = [{ id: 'A' }, { id: 'B' }]
const base = { case_id: 'A', case_name: '甲案', case_mode: '土機分開', case_sort: 1, category: '一般', block_kind: '主約', block_id: 1, unit: '土建', track_civil: '王', track_mep: '李', calc_amount: 100, ratio: 0.1 }
const it = (id, o) => ({ ...base, id, name: `第${id}期款`, ...o })
const one = (o) => trackRows([it(1, o)], cases, T)[0]

test('工務會議是週四：週四當天算這次，週五起算下一次', () => {
  assert.deepEqual(meetings(T), { next: '2026-12-31', last: '2026-12-24', ask: '2026-12-30' })
  assert.equal(meetings('2026-12-31').next, '2026-12-31')
  assert.equal(meetings('2027-01-01').next, '2027-01-07')
})
test('未請款的分類', () => {
  assert.equal(one({ forecast_date: T }).k, 'A')
  assert.equal(one({ forecast_date: '2027-01-12' }).k, 'A')
  assert.equal(one({ forecast_date: '2027-01-13' }).k, 'N')
  assert.equal(one({ forecast_date: '2026-12-28' }).k, 'C')
  assert.equal(one({}).k, 'Z')
  assert.equal(one({ forecast_date: '2026-10-01', site_forecast_date: '2027-03-01', site_forecast_at: '2026-12-28T02:00:00Z' }).k, 'F')
  assert.equal(one({ forecast_date: '2026-10-01', track_state: '已送件' }).st, '業主審核中')
  assert.equal(trackRows([it(1, { excluded: true }), it(2, { closed: true }), it(3, { pz_shadow: true })], cases, T).length, 0)
})
test('可請未請：標「已可請款」滿 7 天還不算，超過 7 天才算', () => {
  assert.equal(one({ track_state: '可請款', ready_date: '2026-12-22' }).st, '已可請款')
  assert.equal(one({ track_state: '可請款', ready_date: '2026-12-21' }).st, '可請未請')
})
test('暫時無法：上次會議後回的算本週已回，更早的要重新問', () => {
  const o = { forecast_date: '2026-12-01', track_state: '暫時無法', tracking_note: '等使照' }
  assert.equal(one({ ...o, track_at: '2026-12-28T02:00:00Z' }).done, true)
  assert.equal(one({ ...o, track_at: '2026-12-22T02:00:00Z' }).done, false)
})
test('土機合併由土建承辦處理', () => {
  assert.deepEqual([one({ unit: '機電' }).owner, one({ unit: '機電', case_mode: '土機合併' }).owner], ['李', '王'])
})
test('過期未收：逾期看原預定，延後的寫明原定與延至', () => {
  const b = { bill_date: '2026-11-01', invoice_date: '2026-11-01', invoice_amount: 100, received: 0 }
  const x = one({ ...b, expected_receipt_date: '2026-11-20', latest_receipt_date: '2027-01-05', receipt_reason: '等使照' })
  assert.deepEqual([x.k, x.lateDays, x.note], ['B', 39, '原定 115/11/20，延至 116/1/5；等使照'])
  assert.equal(statusOf(x, T).t, '過期 39 天未收')
  assert.equal(one({ ...b, expected_receipt_date: '2027-01-30' }).k, 'R')
  assert.equal(statusOf({ ...b, expected_receipt_date: '2027-01-30' }, T).t, '已請款未收') // 還沒到期就不催
  assert.equal(one(b).k, 'B') // 沒填預定日、請款超過 30 天
})
const many = [
  it(1, { forecast_date: '2026-01-01' }), it(2, { forecast_date: '2026-09-01' }), it(3, { forecast_date: '2026-11-30' }),
  it(4, { forecast_date: '2025-12-01', track_state: '可請款', ready_date: '2026-10-22' }),
  it(5, { bill_date: '2026-11-01', invoice_date: '2026-11-01', invoice_amount: 50, received: 0, expected_receipt_date: '2026-12-20' }),
  it(6, { case_id: 'B', case_name: '自建', category: '自建', forecast_date: '2026-01-01' }),
  it(7, { bill_date: '2026-12-28', invoice_date: '2027-01-04', invoice_amount: 30, received: 0, expected_receipt_date: '2027-02-01' }),
]
const rows = trackRows(many, cases, T)
test('本週異常：可請未請的不再算進落差；落差每案一列；自建不列；列入只看這次會議', () => {
  const al = alertRows(rows, [{ kind: '進度落差過大', case_id: 'A', item_id: null, reason: '缺工', included_for: '2026-12-31' }, { kind: '可請未請', case_id: 'A', item_id: 4, included_for: '2026-12-24' }], T)
  assert.deepEqual(al.map((a) => [a.kind, a.n, a.amt, a.days, a.on]), [['可請未請', 1, 100, 68, false], ['進度落差過大', 2, 200, 362, true], ['過期未收', 1, 50, 9, false]])
  assert.equal(al[1].reason, '缺工')
})
test('進度落差過大：分開填就每筆一列，各有原因、日期與列入', () => {
  const k = { kind: '進度落差過大', case_id: 'A' }
  assert.equal(alertRows(rows, [], T).find((a) => a.kind === k.kind).multi, true)
  const s = [{ ...k, item_id: null, reason: '整案', split: true }, { ...k, item_id: 2, reason: '缺料', included_for: '2026-12-31' }]
  const moved = trackRows(many.map((i) => (i.id === 2 ? { ...i, site_forecast_date: '2027-01-20' } : i)), cases, T)
  const go = (x) => alertRows(moved, x, T).filter((a) => a.kind === k.kind).map((a) => [a.item_id, a.n, a.days, a.reason, a.date, a.on])
  assert.deepEqual(go(s), [[1, 1, 362, '', null, false], [2, 1, 119, '缺料', '2027-01-20', true]])
  assert.deepEqual(go([{ ...s[0], split: false }, s[1]]), [[null, 2, 362, '整案', null, false]])
  // 日期自動帶入工地預估日；過了或沒有的算未定。一起填有原因就算填完，單筆還要有日期
  const w = (rs, x) => alertRows(rs, x, T).filter((a) => a.kind === k.kind).map((a) => [a.when, a.full])
  assert.deepEqual(w(moved, []), [['116/1/20，1 筆未定', false]])
  assert.deepEqual(w(moved, [{ ...s[0], split: false }]), [['116/1/20，1 筆未定', true]])
  assert.deepEqual(w(moved, [s[0], { ...s[1], item_id: 1 }, s[1]]), [['未定', false], ['116/1/20', true]])
  const both = trackRows(many.map((i) => ({ ...i, site_forecast_date: { 1: '2027-05-15', 2: '2027-01-20' }[i.id] })), cases, T)
  assert.deepEqual(w(both, []), [['116/1/20～116/5/15', false]])
})
test('追蹤表：待更新的每案一列、灰底；預設不含自建；發票日不同寫備註', () => {
  const r = reportRows(rows, T)
  assert.deepEqual(r.map((x) => [x.st, x.amt]), [['過期未收', 50], ['已請款待收', 30], ['可請未請', 100], ['待工地更新日期', 300]])
  assert.equal(r[3].name, '3 項待更新日期：第1期款、第2期款 等')
  assert.equal(r[1].note, '發票日 116/1/4')
  assert.equal(r[1].bold, true)
  assert.equal(reportRows(rows, T, true).length, 5)
})
test('土機合併：同名的土建＋機電合成一列', () => {
  const m = { case_mode: '土機合併', forecast_date: T, name: '一樓版款' }
  const r = reportRows(trackRows([it(1, m), it(2, { ...m, unit: '機電', name: '一樓版' })], cases, T), T)
  assert.deepEqual(r.map((x) => [x.n, x.amt, x.name]), [[1, 200, '一樓版款']])
})
test('土機合併：每週追蹤合成一列，日期或狀態不同才分開並標明哪一邊', () => {
  const m = { case_mode: '土機合併', name: '一樓版款' }; const e = { ...m, unit: '機電', block_id: 2 }
  const go = (a, b) => trackRows([it(1, { ...m, ...a }), it(2, { ...e, ...b })], cases, T).map((r) => [r.k, r.ids, r.amt, r.tag])
  for (const d of ['2026-12-01', T, '2027-06-01']) assert.deepEqual(go({ forecast_date: d }, { forecast_date: d }).map((r) => r.slice(1)), [[[1, 2], 200, '']])
  assert.deepEqual(go({ forecast_date: '2026-12-01' }, { forecast_date: '2026-12-02' }), [['C', [1], 100, '土建'], ['C', [2], 100, '機電']])
  assert.equal(go({ track_state: '可請款', ready_date: T, forecast_date: T }, { track_state: '可請款', ready_date: '2026-12-28' }).length, 1)
  const b = { bill_date: '2026-11-01', invoice_date: '2026-11-01', invoice_amount: 60, received: 0, expected_receipt_date: '2026-12-20' }
  assert.deepEqual(go(b, b), [['B', [1, 2], 120, '']])
  assert.equal(go(b, { ...b, received: 60 }).length, 1) // 一邊收齊就只剩另一邊
  assert.equal(go(b, { ...b, latest_receipt_date: '2027-01-31' }).length, 2)
  assert.equal(trackRows([it(1, { ...m, case_mode: '土機分開', forecast_date: T }), it(2, { ...e, case_mode: '土機分開', forecast_date: T })], cases, T).length, 2)
  assert.equal(trackRows([it(1, { ...m, ...b, receipt_reason: '等使照' }), it(2, { ...e, ...b, invoice_date: '2026-11-05', receipt_reason: '等使照' })], cases, T)[0].note, '等使照；發票日 115/11/5')
  // 異常也是一列；其中一筆存過的列入也讀得到
  const rs = trackRows([it(1, { ...m, ...b }), it(2, { ...e, ...b })], cases, T)
  const al = alertRows(rs, [{ kind: '過期未收', case_id: 'A', item_id: 2, included_for: '2026-12-31' }], T)
  assert.deepEqual(al.map((a) => [a.item_id, a.ids, a.amt, a.on]), [[1, [1, 2], 120, true]])
  const k = reportTotals(rs, [it(1, { ...m, ...b, bill_date: T }), it(2, { ...e, ...b, bill_date: T })], [{ id: 1, item_id: 1, receipt_date: T, amount: 5 }, { id: 2, item_id: 2, receipt_date: T, amount: 6 }], T)
  assert.deepEqual(k.slice(1, 5).map((x) => [x.n, x.amt]), [[1, 120], [1, 11], [1, 120], [1, 120]])
})
test('六個總數', () => {
  const k = reportTotals(rows, many, [{ item_id: 5, receipt_date: '2026-12-25', amount: 7 }, { item_id: 5, receipt_date: '2026-12-01', amount: 9 }], T)
  assert.deepEqual(k.map((x) => [x.n, x.amt]), [[1, 100], [1, 30], [1, 7], [2, 80], [1, 50], [3, 300]])
})
test('各案下一期：取最早有日期的；同名未填日期的一起；都沒日期取第一筆；0 元與已到期的不算', () => {
  const r = nextRows(trackRows([
    it(1, { forecast_date: '2026-11-01' }), it(2, { forecast_date: '2027-05-01' }), it(3, { forecast_date: '2027-03-01', name: '四樓版' }), it(4, { name: '四樓版', block_id: 2 }), it(5, {}),
    it(6, { unit: '機電', calc_amount: 0 }), it(7, { unit: '機電' }), it(8, { unit: '機電' }),
  ], cases, T))
  assert.deepEqual(r.map((x) => [x.ou, x.items.map((i) => i.id), x.amt, x.plan, x.noDate]), [['土建', [3, 4], 200, '2027-03-01', 1], ['機電', [7], 100, null, 1]])
})
