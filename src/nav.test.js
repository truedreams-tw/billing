import test from 'node:test'
import assert from 'node:assert/strict'
import { backTo } from './nav.js'
import { findCases } from './findCases.js'

test('返回連結：從清單來保留篩選，從每週追蹤來回每週追蹤，其他回案件清單', () => {
  assert.deepEqual(backTo('/cases?t=late&co=甲', ''), { href: '#/cases?t=late&co=甲', text: '全部案件', back: true })
  assert.equal(backTo('/', '').text, '回到每週追蹤')
  assert.deepEqual(backTo('/case/A1', '/cases?t=soon'), { href: '#/cases?t=soon', text: '全部案件', back: false })
  assert.equal(backTo('', '').href, '#/cases')
})

test('找案件：案名、案號、舊案號都找得到，進行中排前面', () => {
  const cs = [{ id: 'A1', name: '甲案', closed: true, old_ids: null }, { id: 'B2', name: '乙案', closed: false, old_ids: ['A9'] }, { id: 'A3', name: '丙案', closed: false, old_ids: [] }]
  assert.deepEqual(findCases(cs, 'a').map((c) => c.id), ['B2', 'A3', 'A1'])
  assert.deepEqual(findCases(cs, '丙').map((c) => c.id), ['A3'])
  assert.deepEqual(findCases(cs, '  ').length, 0)
})
