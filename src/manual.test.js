// 使用手冊的檢查：改了畫面或文字後，圖、號碼、連結、PDF 有沒有一起更新
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { figures, parseChapter } from './manual/parse.js'
import { manualHash } from './manual/hash.js'

const DIR = 'src/manual/chapters'
const chapters = readdirSync(DIR).filter((f) => f.endsWith('.md')).sort().map((f) => parseChapter(readFileSync(`${DIR}/${f}`, 'utf8'), f))
const shots = JSON.parse(readFileSync('src/manual/shots.json', 'utf8'))
const part = Object.fromEntries(chapters.map((c) => [c.id, c.part]))

test('每章都有代號和標題，代號不重複', () => {
  chapters.forEach((c) => assert.ok(c.id && c.title, c.file))
  assert.equal(Object.keys(part).length, chapters.length)
})

test('圖都存在，步驟數和圖上的號碼一樣多', () => {
  const used = new Set()
  chapters.forEach((c) => figures(c).forEach((f) => {
    used.add(f.id)
    assert.ok(shots[f.id] && existsSync(`public/manual/${f.id}.webp`), `${c.file}：沒有「${f.id}」這張圖，請執行 npm run manual`)
    assert.equal(f.steps, shots[f.id].n, `${c.file}：圖「${f.id}」有 ${shots[f.id].n} 個號碼，文字有 ${f.steps} 個步驟`)
  }))
  assert.deepEqual(Object.keys(shots).filter((k) => !used.has(k)), [], '有圖沒有用到')
})

test('章節連結都找得到，承辦篇不連到只有管理者看得到的章節', () => {
  chapters.forEach((c) => {
    for (const [, id] of readFileSync(`${DIR}/${c.file}`, 'utf8').matchAll(/\]\(s:([\w-]+)\)/g)) {
      assert.ok(part[id], `${c.file}：沒有「${id}」這一章`)
      if (c.part === 'staff') assert.equal(part[id], 'staff', `${c.file} 連到管理者篇的「${id}」`)
    }
  })
})

test('各頁的「說明」都對得到章節', () => {
  const src = readdirSync('src/pages').map((f) => readFileSync(`src/pages/${f}`, 'utf8')).join('\n')
  const ids = [...src.matchAll(/\bhelp=(?:"([\w-]+)"|\{([^}]*)\})/g)].flatMap((m) => (m[1] ? [m[1]] : [...m[2].matchAll(/[?:]\s*'([\w-]+)'/g)].map((x) => x[1])))
  assert.ok(ids.length > 10)
  ids.forEach((id) => assert.ok(part[id], `沒有「${id}」這一章`))
})

test('PDF 是用最新的文字和圖做的', () => {
  assert.equal(JSON.parse(readFileSync('src/manual/pdf-stamp.json', 'utf8')).hash, manualHash('.'), '手冊內容改過了，請執行 npm run manual -- --pdf')
})
