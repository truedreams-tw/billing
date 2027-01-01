import test from 'node:test'
import assert from 'node:assert/strict'
import { isBlankTable, mergeTables, importNotice, joinPages } from './ratioTables.js'

const row = (o = {}) => ({ name: '', ratioT: '', amount: null, forecast: null, note: '', ...o })
const blank = (o = {}) => ({ title: '', use: '', tax: '', civ: null, mep: null, pz: null, from: '', warns: [], rows: [row(), row(), row()], ...o })
const imp = (from, sig = from, n = 2) => blank({ from, sig, file: true, rows: Array.from({ length: n }, (_, i) => row({ name: `第${i + 1}期`, ratioT: '50%' })) })

test('前面有土建、機電兩張空白表時，匯入結果會排第一張', () => {
  const r = mergeTables([blank({ use: '土建' }), blank({ use: '機電', tax: '未稅' })], [imp('甲')])
  assert.deepEqual(r.tables.map((t) => t.from), ['甲'])
  assert.equal(r.first, r.tables[0]); assert.equal(r.removed, 2)
  assert.match(importNotice(r), /已帶入 1 張表，共 2 個項目.*2 張空白表已移開/)
})

test('填過任何內容的表都不會被移開', () => {
  const filled = [{ title: '主約' }, { civ: 100 }, { mep: 0 }, { pz: 5 }, { rows: [row({ name: '訂金' })] }, { rows: [row({ ratioT: '10' })] },
    { rows: [row({ amount: 1 })] }, { rows: [row({ forecast: '2027-01-01' })] }, { rows: [row({ dateBad: true })] }].map((o) => blank(o))
  filled.forEach((t) => assert.equal(isBlankTable(t), false))
  const r = mergeTables([filled[0], blank(), ...filled.slice(1)], [imp('甲')])
  assert.deepEqual(r.tables.slice(0, -1), filled); assert.equal(r.removed, 1)
  assert.equal(r.first, r.tables.at(-1))
})

test('一次匯入多張表照檔案順序，先捲到第一張', () => {
  const r = mergeTables([imp('甲')], [imp('乙'), imp('丙')])
  assert.deepEqual(r.tables.map((t) => t.from), ['甲', '乙', '丙']); assert.equal(r.first.from, '乙')
})

test('同一個檔案匯入兩次：內容相同不重複加入，內容不同會提醒', () => {
  const old = { ...imp('甲'), tax: '含稅', rows: [row({ name: '改過' })] }
  const r = mergeTables([old, blank()], [imp('甲')])
  assert.equal(r.tables.length, 2); assert.equal(r.first, old); assert.match(importNotice(r), /沒有重複加入/)
  const r2 = mergeTables([old], [imp('甲', '新內容')])
  assert.equal(r2.tables.length, 2); assert.match(r2.first.warns[0], /已經帶入過，但內容不同/)
  // 同一個檔案裡兩張比例相同的表（土建、機電）不是重複
  assert.equal(mergeTables([], [imp('甲'), imp('甲')]).tables.length, 2)
})

test('貼上相同內容仍會加入，只提醒（土建、機電期別可能一樣）', () => {
  const p = { ...imp('貼上的內容'), file: false }
  const r = mergeTables([p], [{ ...p }])
  assert.equal(r.tables.length, 2); assert.match(r.first.warns[0], /內容相同/)
})

const part = (n, ratio, o = {}) => ({ head: '項次|項目|比例|金額', headText: ['工程付款比例表'], contract: { 全: 1000 }, shared: false, unit: null, tax: null, closed: false, warns: [], skipped: [],
  rows: Array.from({ length: n }, (_, i) => ({ name: `${ratio}-${i}`, ratio })), ...o })
test('PDF 跨頁重印表頭的比例表接成一張', () => {
  const [t, ...rest] = joinPages([part(4, 0.2, { skipped: ['附件 工程付款 比例表', '漏掉的項目'] }), part(2, 0.1, { closed: true })])
  assert.equal(rest.length, 0); assert.equal(t.rows.length, 6); assert.deepEqual(t.skipped, ['漏掉的項目']); assert.match(t.warns[0], /2 頁/)
})
test('不同的比例表不會接在一起', () => {
  assert.equal(joinPages([part(5, 0.2), part(5, 0.2)]).length, 2) // 前一張已滿 100%
  assert.equal(joinPages([part(4, 0.2, { closed: true }), part(1, 0.2)]).length, 2) // 前一張有合計列
  assert.equal(joinPages([part(4, 0.2), part(1, 0.2, { contract: { 全: 900 } })]).length, 2)
  assert.equal(joinPages([part(4, 0.2, { unit: '土建' }), part(1, 0.2, { unit: '機電' })]).length, 2)
})
