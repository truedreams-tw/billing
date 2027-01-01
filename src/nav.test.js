import test from 'node:test'
import assert from 'node:assert/strict'
import { backTo } from './nav.js'
import { findCases, itemWords, pickItems } from './findCases.js'
import { byCaseNo } from './progress.js'

test('返回連結：從清單來保留篩選，從每週追蹤來回每週追蹤，其他回案件清單', () => {
  assert.deepEqual(backTo('/cases?t=late&co=甲', ''), { href: '#/cases?t=late&co=甲', text: '全部案件', back: true })
  assert.equal(backTo('/', '').text, '回到每週追蹤')
  assert.deepEqual(backTo('/case/A1', '/cases?t=soon'), { href: '#/cases?t=soon', text: '全部案件', back: false })
  assert.equal(backTo('', '').href, '#/cases')
})

test('找案件：案名、案號、舊案號都找得到，進行中排前面', () => {
  const cs = [{ id: 'A1', name: '甲案', closed: true, old_ids: null }, { id: 'B2', name: '乙案', closed: false, old_ids: ['A9'] }, { id: 'A3', name: '丙案', closed: false, old_ids: [] }]
  assert.deepEqual(findCases(cs, 'a').map((c) => c.id), ['A3', 'B2', 'A1'])
  assert.deepEqual(findCases(cs, '丙').map((c) => c.id), ['A3'])
  assert.deepEqual(findCases(cs, '  ').length, 0)
})

test('搜尋項目：空白分開多個詞、去掉查詢符號，只對到案名的不列，未請款排前面', () => {
  assert.deepEqual(itemWords(' 甲案  屋頂% '), ['甲案', '屋頂'])
  assert.deepEqual(itemWords('款'), [])
  assert.deepEqual(itemWords('",()*'), [])
  const rows = [{ id: 1, name: '屋頂版', bill_date: '2026-01-01' }, { id: 2, name: '屋頂版', bill_date: null }, { id: 3, name: '基礎', bill_date: null }]
  assert.deepEqual(pickItems(rows, ['甲案', '屋頂']).items.map((x) => x.id), [2, 1])
})

test('搜尋項目：同名很多時先列案件與未請款筆數，點了案件才列項目', () => {
  const rows = ['A', 'B', 'C'].flatMap((c, k) => [1, 2].map((n) => ({ id: k * 2 + n, case_id: c, case_name: c, closed: c === 'A', name: '外牆', bill_date: c === 'B' || n === 1 ? '2026-01-01' : null })))
  const r = pickItems(rows, ['外牆'])
  assert.deepEqual(r.groups.map((g) => [g.group, g.n, g.unbilled]), [['C', 2, 1], ['B', 2, 0], ['A', 2, 1]])
  assert.deepEqual(pickItems(rows, ['外牆'], 'C').items.map((x) => x.id), [6, 5])
})

test('照案號排：數字照大小、分案跟在主案後面，沒有正式案號的在最後', () => {
  const ids = ['REPAIR', 'OLD-甲', 'EE02', 'AA124W', 'AA108-01', 'AA125', 'CC48', 'AA98', 'AA124', 'AA109', 'AA108', 'DD9']
  assert.deepEqual(ids.map((id) => ({ id })).sort(byCaseNo).map((c) => c.id),
    ['AA98', 'AA108', 'AA108-01', 'AA109', 'AA124', 'AA124W', 'AA125', 'CC48', 'DD9', 'EE02', 'OLD-甲', 'REPAIR'])
})

test('找案件：結果照案號排，已結案的在後面', () => {
  const c = (id, closed = false) => ({ id, name: '案', closed })
  assert.deepEqual(findCases([c('AA104'), c('AA99', true), c('AA98'), c('AA100')], 'aa').map((x) => x.id), ['AA98', 'AA100', 'AA104', 'AA99'])
})
