import test from 'node:test'
import assert from 'node:assert/strict'
import { entryItems, entryMepBlock, invoiceView, mirrorOf, pzFill } from './pz.js'

const blocks = [
  { id: 1, unit: '土建', kind: '主約' }, { id: 2, unit: '機電', kind: '主約' }, { id: 3, unit: '機電', kind: '平轉', pz_of: 2 }]
const items = [
  { id: 10, block_id: 1, name: '一' },
  { id: 20, block_id: 2, name: '一', pz_shadow: true, pz_of: null },
  { id: 30, block_id: 3, name: '一', pz_shadow: false, pz_of: 20 }]

test('合併檢視登打機電主約，不是平轉', () => assert.equal(entryMepBlock(blocks, items).id, 2))
test('沒有連動的平轉案，維持營業額採用的那一組', () => {
  assert.equal(entryMepBlock(blocks.map((b) => ({ ...b, pz_of: null })), items.map((i) => ({ ...i, pz_of: null }))).id, 3)
})
test('沒有平轉的案件用機電主約', () => assert.equal(entryMepBlock(blocks.slice(0, 2), [items[0]]).id, 2))
test('待辦列機電主約、不列平轉', () => {
  const xs = entryItems(items)
  assert.deepEqual(xs.map((i) => i.id), [10, 20])
  assert.equal(xs[1].pz_shadow, false)
})
test('未收帳款用機電發票金額，不影響計算營業額的原始資料', () => {
  const xs = [{ ...items[1], invoice_amount: 100, counts_revenue: false }, { ...items[2], invoice_amount: 120, counts_revenue: true }]
  const before = JSON.stringify(xs)
  assert.deepEqual(entryItems(xs).map((i) => i.invoice_amount), [100])
  assert.equal(JSON.stringify(xs), before)
})
test('沒有連動時待辦清單不變', () => {
  const xs = items.map((i) => ({ ...i, pz_of: null }))
  assert.deepEqual(entryItems(xs), xs)
})
test('找出機電項目對應的平轉', () => {
  assert.equal(mirrorOf(items[1], items).id, 30)
  assert.equal(mirrorOf(items[0], items), null)
})
test('新增平轉表：期別比例都相同才會自動帶入，金額按比例', () => {
  const main = [{ id: 1, name: '一', ratio: '0.5', calc_amount: 500, bill_date: '2026-01-01', invoice_amount: 500, received: 200 }, { id: 2, name: '二', ratio: 0.5, calc_amount: 500 }]
  assert.deepEqual(pzFill([{ name: '一', ratio: 0.5 }, { name: '二', ratio: 0.5 }], 2000, main, 1000), { n: 1, billed: 1000, open: 600 })
  assert.equal(pzFill([{ name: '一', ratio: 0.4 }, { name: '二', ratio: 0.6 }], 2000, main, 1000), null)
  assert.equal(pzFill([{ name: '一', ratio: 0.5 }], 2000, main, 1000), null)
  // 沒比例的核退保留款只有一邊有，不影響
  assert.equal(pzFill([{ name: '一', ratio: 0.5 }, { name: '二', ratio: 0.5 }, { name: '核退保留款', amount: 9 }], 2000, main, 1000).n, 1)
})
test('案件進度用發票口徑：合約、已收、未收都取機電主約，平轉表整張不計', () => {
  const extra = { id: 21, block_id: 2, name: '核退保留款', pz_shadow: true, pz_of: null }
  const v = invoiceView(blocks, [...items, extra, { id: 31, block_id: 3, name: '核退保留款', pz_shadow: false, pz_of: null }])
  assert.deepEqual(v.blocks.map((b) => b.id), [1, 2])
  assert.deepEqual(v.items.map((i) => i.id), [10, 20, 21])
  assert.ok(v.items.every((i) => !i.pz_shadow))
})
test('沒有連動的平轉案，案件進度口徑不變', () => {
  const bs = blocks.map((b) => ({ ...b, pz_of: null })); const xs = items.map((i) => ({ ...i, pz_of: null }))
  assert.deepEqual(invoiceView(bs, xs), { blocks: bs, items: xs })
})
