// 重做使用手冊的圖：npm run manual（全部）、npm run manual -- reply bill（只做這幾張）
// 流程：本機 PostgreSQL 建示範資料庫 → PostgREST → 打包前端 → 無頭瀏覽器逐張操作、標號、截圖 → 產生 PDF
// 事前準備見 docs/MANUAL.md。全程只用虛構資料，不會連到正式環境
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { seedSql, TODAY } from './seed.mjs'
import { startServer, sessionOf, SECRET } from './server.mjs'
import { SHOTS } from './shots.mjs'
import { manualHash } from '../../src/manual/hash.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const OUT = join(ROOT, 'public/manual')
const INFO = join(ROOT, 'src/manual/shots.json')
const DB = 'billing_manual'; const REST = 3999; const PORT = 5199
const base = `http://localhost:${PORT}`
const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = createRequire(join(execFileSync('npm', ['root', '-g']).toString().trim(), 'x'))('playwright')) }

const want = process.argv.slice(2).filter((x) => x !== '--pdf')
const pdfOnly = process.argv.includes('--pdf') && !want.length
want.forEach((k) => { if (!SHOTS[k]) throw new Error(`沒有「${k}」這張圖；可用的：${Object.keys(SHOTS).join('、')}`) })
const list = pdfOnly ? [] : want.length ? want : Object.keys(SHOTS)

const tmp = mkdtempSync(join(tmpdir(), 'manual-'))
const buildApp = () => execFileSync('npx', ['vite', 'build', '--outDir', join(tmp, 'dist'), '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: base, VITE_SUPABASE_KEY: 'demo' } })
let rest; let srv; let browser
try {
  console.log('建示範資料庫、打包前端…')
  execFileSync('bash', [join(ROOT, 'supabase/tests/run.sh')], { env: { ...process.env, BUILD_ONLY: DB }, stdio: 'inherit' })
  execFileSync('psql', ['-q', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-o', '/dev/null'], { input: seedSql() })
  buildApp()
  writeFileSync(join(tmp, 'rest.conf'), `db-uri = "postgresql:///${DB}"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-host = "127.0.0.1"\nserver-port = ${REST}\n`)
  const bin = process.env.POSTGREST || 'postgrest'
  rest = spawn(bin, [join(tmp, 'rest.conf')], { stdio: 'ignore', env: { ...process.env, PGHOST: process.env.PGHOST || '/var/run/postgresql' } })
  rest.on('error', () => { console.error(`找不到 PostgREST（${bin}），請看 docs/MANUAL.md`); process.exit(1) })
  srv = await startServer({ dist: join(tmp, 'dist'), port: PORT, rest: REST })
  for (let k = 0; k < 40; k += 1) { if (await fetch(`http://127.0.0.1:${REST}/`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 250)) }
  browser = await chromium.launch()
  mkdirSync(OUT, { recursive: true })

  const open = async (who, url, width, height) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, timezoneId: 'Asia/Taipei', locale: 'zh-TW', colorScheme: 'light', reducedMotion: 'reduce' })
    const p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => { throw e })
    await p.clock.setFixedTime(new Date(`${TODAY}T10:00:00+08:00`))
    if (who) await p.addInitScript((s) => localStorage.setItem('sb-localhost-auth-token', s), JSON.stringify(sessionOf(who)))
    await p.goto(`${base}/#${url}`)
    await p.locator('h1').first().waitFor()
    await p.waitForLoadState('networkidle')
    await p.evaluate(() => document.fonts.ready)
    return p
  }

  const info = existsSync(INFO) ? JSON.parse(readFileSync(INFO, 'utf8')) : {}
  const fails = []
  const shoot = async (id) => {
    const s = SHOTS[id]
    const p = await open(s.who, s.url, s.width || 1100, s.height || 1700)
    try {
      const r = await s.run(p)
      await p.mouse.move(0, 0)
      await p.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0) })
      await p.waitForTimeout(150)
      const box = async (l) => { const b = await l.first().boundingBox(); if (!b) throw new Error(`看不到 ${l}`); return b }
      // 找不到要標的地方會在這裡停下來，不會默默產生標錯的圖
      const marks = await Promise.all((r.marks || []).map(box))
      const bs = [...await Promise.all([...r.clip, ...(r.extra || [])].map(box)), ...marks]
      let x0 = Math.min(...bs.map((b) => b.x)); let x1 = Math.max(...bs.map((b) => b.x + b.width))
      let y0 = Math.min(...bs.map((b) => b.y)); let y1 = Math.max(...bs.map((b) => b.y + b.height))
      if (r.full) { const f = await box(r.full); x0 = f.x; x1 = f.x + f.width }
      if (r.top) y0 = (await box(r.top)).y
      if (r.bottom) { const b = await box(r.bottom); y1 = b.y + b.height }
      // 視窗只留一點邊，不把後面的頁面拍進來
      const pad = await r.clip[0].first().getAttribute('role') === 'dialog' ? 4 : 26
      const vp = p.viewportSize()
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(vp.width, x1 + pad)
      if (y1 > vp.height + 1) throw new Error(`畫面比視窗高（要 ${Math.ceil(y1)}），請把 height 調大`)
      y1 = Math.min(vp.height, y1 + pad)
      await p.evaluate(([ms, edge]) => {
        const L = document.createElement('div')
        L.style.cssText = 'position:fixed;inset:0;z-index:99999;pointer-events:none'
        ms.forEach((b, i) => {
          const o = 5
          b.x = Math.max(b.x, 9); b.width = Math.min(b.width, innerWidth - 9 - b.x)
          const e = document.createElement('div')
          e.style.cssText = `position:absolute;left:${b.x - o}px;top:${b.y - o}px;width:${b.width + o * 2}px;height:${b.height + o * 2}px;border:3px solid #d9480f;border-radius:6px`
          const n = document.createElement('div')
          n.textContent = i + 1
          n.style.cssText = `position:absolute;left:${Math.max(edge + 2, b.x - o - 14)}px;top:${Math.max(2, b.y - o - 22)}px;width:28px;height:28px;border-radius:50%;background:#d9480f;color:#fff;font:700 17px/28px Arial,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff`
          L.append(e, n)
        })
        document.body.append(L)
      }, [marks, x0])
      const png = await p.screenshot({ clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } })
      // 轉成 webp，檔案約為 png 的三分之一
      const url = await p.evaluate(async (b64) => {
        const im = new Image(); im.src = `data:image/png;base64,${b64}`; await im.decode()
        const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0)
        return c.toDataURL('image/webp', 0.86)
      }, png.toString('base64'))
      writeFileSync(join(OUT, `${id}.webp`), Buffer.from(url.split(',')[1], 'base64'))
      info[id] = { w: Math.round(x1 - x0), h: Math.round(y1 - y0), n: marks.length }
      console.log(`✓ ${id}`)
    } catch (e) { fails.push(id); console.error(`✗ ${id}：${String(e.message).split('\n').slice(0, 3).join(' ')}`); if (process.env.DEBUG_SHOTS) await p.screenshot({ path: join(process.env.DEBUG_SHOTS, `${id}.png`) }) } finally { await p.context().close() }
  }
  // 四張一起做；有寫 after 的，等前一張做完才開始
  const done = {}
  const todo = [...list]
  todo.forEach((id) => { const a = SHOTS[id].after; if (a && !todo.includes(a)) todo.splice(todo.indexOf(id), 0, a) })
  const queue = [...todo]
  const gate = Object.fromEntries(todo.map((id) => [id, new Promise((ok) => { done[id] = ok })]))
  await Promise.all([1, 2, 3, 4].map(async () => { for (let id = queue.shift(); id; id = queue.shift()) { if (SHOTS[id].after) await gate[SHOTS[id].after]; await shoot(id); done[id]() } }))
  if (fails.length) throw new Error(`有 ${fails.length} 張沒有做好：${fails.join('、')}`)
  const keep = Object.fromEntries(Object.keys(SHOTS).filter((k) => info[k]).map((k) => [k, info[k]]))
  writeFileSync(INFO, `${JSON.stringify(keep, null, 1)}\n`)
  readdirSync(OUT).filter((f) => f.endsWith('.webp') && !SHOTS[f.slice(0, -5)]).forEach((f) => rmSync(join(OUT, f)))

  // PDF 直接印系統裡的手冊頁，內容和畫面上一定相同
  if (existsSync(join(ROOT, 'src/pages/Manual.jsx'))) {
    if (list.length) buildApp()
    const hash = manualHash(ROOT)
    for (const [who, part] of [['staff', 'staff'], ['admin', 'admin']]) {
      const p = await open(who, `/manual?all=${part}`, 1100, 1400)
      // 換成 jpg 再印：瀏覽器會把 webp 展開存進 PDF，檔案大好幾倍
      await p.evaluate(() => Promise.all([...document.querySelectorAll('.mn-fig img')].map(async (i) => {
        i.loading = 'eager'; await i.decode()
        const c = document.createElement('canvas'); c.width = i.naturalWidth * 0.8; c.height = i.naturalHeight * 0.8
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height)
        i.src = c.toDataURL('image/jpeg', 0.82); await i.decode()
      })))
      await p.pdf({ path: join(OUT, `${part}.pdf`), format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '14mm', right: '14mm' }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;font-size:9px;text-align:center;color:#666"><span class="pageNumber"></span>／<span class="totalPages"></span></div>' })
      await p.context().close()
      console.log(`✓ ${part}.pdf`)
    }
    writeFileSync(join(ROOT, 'src/manual/pdf-stamp.json'), `${JSON.stringify({ hash })}\n`)
  }
} finally {
  await browser?.close(); srv?.close(); rest?.kill(); rmSync(tmp, { recursive: true, force: true })
}
