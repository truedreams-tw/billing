// 重寫 save_item 時漏帶欄位，畫面會顯示存檔成功、資料卻沒進去（2026-12-21～30 工地預估請款日發生過）
// 這裡對照「登打視窗送出的欄位」和「最新一版 save_item 會寫入的欄位」
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

// run.sh 的清單就是實際套用順序，最後一個定義 save_item 的就是現行版本
const order = [...readFileSync('supabase/tests/run.sh', 'utf8').matchAll(/\b(\d{8}_\w+)\b/g)].map((m) => m[1])
const DEF = /create or replace function (?:public\.)?save_item\([\s\S]*?as (\$\w*\$)([\s\S]*?)\1/gi
const bodies = order.flatMap((m) => [...readFileSync(`supabase/migrations/${m}.sql`, 'utf8').matchAll(DEF)].map((x) => x[2]))

test('migration 都有列進測試的套用清單', () => {
  assert.deepEqual(readdirSync('supabase/migrations').filter((f) => !order.includes(f.replace('.sql', ''))), [])
})

test('登打視窗送出的欄位，save_item 都會存', () => {
  const src = readFileSync('src/pages/EntryDialog.jsx', 'utf8')
  const init = /const init = \{([\s\S]*?)\n  \}/.exec(src)[1]
  const sent = [...new Set([...init.matchAll(/\b([a-z]+(?:_[a-z]+)*):/g)].map((m) => m[1]))]
  assert.ok(sent.includes('site_forecast_date') && sent.includes('note') && sent.length >= 13, `讀到的欄位不對：${sent}`)
  const body = bodies.at(-1)
  const set = /update items set([\s\S]*?)where id = p_id/.exec(body)[1]
  const lost = sent.filter((k) => !body.includes(`f ? '${k}'`) || !new RegExp(`\\b${k} = `).test(set))
  assert.deepEqual(lost, [], '這些欄位畫面會送出，但 save_item 沒有存')
})
