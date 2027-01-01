import test from 'node:test'
import assert from 'node:assert/strict'
import { cached, clearCache, isWrite, kindOf, readAll, remember, stamp } from './cache.js'

const server = (total) => { const log = []; let live = 0; let peak = 0; return { log, peak: () => peak, get: async (a, b) => { log.push(a); live += 1; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live -= 1; return Array.from({ length: Math.max(0, Math.min(b + 1, total) - a) }, (_, i) => a + i) } } }

test('分頁讀取：第二次起同時讀，筆數與順序不變；資料變多變少都讀得齊', async () => {
  for (const [first, second] of [[2422, 2422], [2422, 3500], [2422, 800], [2000, 2000], [0, 0], [1000, 1001]]) {
    const k = `t${first}-${second}`
    const a = server(first); assert.deepEqual(await readAll(a.get, k), Array.from({ length: first }, (_, i) => i)); assert.equal(a.peak(), 1)
    const b = server(second); assert.deepEqual(await readAll(b.get, k), Array.from({ length: second }, (_, i) => i))
    if (first === 2422) assert.equal(b.peak(), 3)
  }
})

test('存過資料就不再顯示舊內容，存檔前就開始的讀取也不留', () => {
  const g = stamp(); remember('a', 1, g); assert.equal(cached('a'), 1)
  assert.equal(cached('a', Date.now() + 600001), null)
  clearCache(); assert.equal(cached('a'), null)
  remember('a', 1, g); assert.equal(cached('a'), null)
})

test('會改資料的請求才清掉', () => {
  const b = 'https://x/rest/v1/'
  assert.ok(isWrite(`${b}rpc/save_item`, 'POST')); assert.ok(isWrite(`${b}items?id=eq.1`, 'PATCH')); assert.ok(isWrite('https://x/functions/v1/admin-users', 'POST'))
  assert.ok(!isWrite(`${b}v_items?select=id`)); assert.ok(!isWrite(`${b}rpc/user_status`, 'POST')); assert.ok(!isWrite('https://x/auth/v1/token', 'POST'))
})

test('同一種查詢只看欄位，不看條件的值', () => {
  const u = (s) => new URL(`https://x/rest/v1/v_items?${s}`)
  assert.equal(kindOf(u('select=id&case_id=eq.A')), kindOf(u('select=id&case_id=eq.B')))
  assert.notEqual(kindOf(u('select=id&closed=eq.false')), kindOf(u('select=id')))
})
