// 同一個表單連續存兩筆時，第二筆沿用舊的作業編號，會顯示成功但沒存進去（2026-12-29～2027-01-01「每週追蹤」展開回覆發生過）
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { opIds } from './opId.js'

// 和資料庫的 _op_begin 一樣：看過的編號不再執行，直接回覆成功
const db = () => { const seen = new Set(); const rows = []; return { rows, save: (op, v) => { if (!seen.has(op)) { seen.add(op); rows.push(v) } return { ok: true } } } }
let n = 0
const make = () => `op${++n}`

test('存好後換新編號，連續第二筆也會存進去', () => {
  const d = db(); const ids = opIds(make)
  for (const v of ['第一筆', '第二筆']) if (d.save(ids.cur(), v).ok) ids.next()
  assert.deepEqual(d.rows, ['第一筆', '第二筆'])
})
test('還沒確認存好前沿用同一個編號，重送不會存兩次', () => {
  const d = db(); const ids = opIds(make)
  d.save(ids.cur(), '同一筆'); d.save(ids.cur(), '同一筆')
  assert.deepEqual(d.rows, ['同一筆'])
})
test('useOp 存檔成功和查詢到已存好，都會換新編號', () => {
  const src = /export function useOp\(\) \{([\s\S]*?)\n\}/.exec(readFileSync('src/pages/caseParts.jsx', 'utf8'))[1]
  assert.equal(src.match(/if \(r\.ok\) \{ ids\.next\(\)/g)?.length, 2)
})
