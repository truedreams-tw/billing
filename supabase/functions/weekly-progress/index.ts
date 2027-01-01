// 每週最後一個上班日寄「各案請款進度明細」給財務部，給 supabase/weekly-mail.gs 呼叫（說明在 docs/WEEKLY_MAIL.md）
//   ?f=plan         今天要不要寄、寄給誰；每週一順便更新上班日曆
//   ?f=plan&test=1  試寄用：只給副本那一位，並回報日曆抓不抓得到、匯出程式是不是最新
//   ?f=xlsx         產生 Excel：和案件頁「匯出各案進度明細」預設案件、三個選項全勾的內容相同
// 只接受帶正確密語的請求，密語和每日備份共用（同一支 Google 程式）
import { createClient } from '@supabase/supabase-js'
import ExcelJS from 'exceljs'
import { buildProgress, isDefaultCase, readCases } from 'billing/exportData.js'
import { progressName } from 'billing/progressXlsx.js'
import { dow, lastWorkday, parseCalendar, pickFile, roc } from './workday.js'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const RAW = 'https://raw.githubusercontent.com/truedreams-tw/billing/'

async function allowed(req: Request) {
  const key = req.headers.get('x-backup-key')
  if (!key) return false
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const hash = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
  const { data, error } = await db.from('app_secrets').select('value_hash').eq('key', 'backup').maybeSingle()
  if (error) throw error
  return !!data && data.value_hash === hash
}

// 每次最多 1000 筆，逐頁抓完；排序由 exportData.js 指定，最後一定是 id
// deno-lint-ignore no-explicit-any
async function fetchAll(build: () => any) {
  const out: unknown[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) return out
  }
}

async function get(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) })
  if (!r.ok) throw new Error(`HTTP ${r.status} ${new URL(url).host}`)
  return r
}
async function setting(key: string) {
  const { data, error } = await db.from('settings').select('value').eq('key', key).maybeSingle()
  if (error) throw error
  return data?.value
}
type Cal = Record<string, { off: string[]; work: string[] }>
// 從政府資料開放平臺抓今年、明年的日曆（明年的通常年中公布），有變才存
async function refreshCalendar(cal: Cal, year: number) {
  const meta = await (await get('https://data.gov.tw/api/v2/rest/dataset/14718')).json()
  // deno-lint-ignore no-explicit-any
  const list = (meta.result?.distribution || []).map((x: any) => ({ name: x.resourceDescription || '', url: x.resourceDownloadUrl }))
  const next: Cal = { ...cal }
  for (const y of [year, year + 1]) {
    const f = pickFile(list, y)
    if (!f) continue
    const buf = await (await get(f.url)).arrayBuffer()
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { text = new TextDecoder('big5').decode(buf) }
    next[y] = parseCalendar(text, y)
  }
  if (!next[year]) throw new Error(`找不到 ${year - 1911} 年的日曆`)
  if (JSON.stringify(next) !== JSON.stringify(cal)) {
    const { error } = await db.from('settings').upsert({ key: 'work_calendar', value: next })
    if (error) throw error
  }
  return next
}

// 網站的匯出程式改過、這裡還沒重新部署時，兩邊內容會不同：比對這份用的版本和 main 的檔案
async function isStale() {
  const pin = import.meta.resolve('billing/exportData.js')
  if (!pin.startsWith(RAW)) return false
  const base = pin.slice(0, -'exportData.js'.length)
  const seen = new Set<string>(); const todo = ['exportData.js']
  while (todo.length) {
    const p = todo.pop()!
    if (seen.has(p)) continue
    seen.add(p)
    const [a, b] = await Promise.all([get(base + p), get(`${RAW}main/src/${p}`)].map(async (r) => (await r).text()))
    if (a !== b) return true
    for (const [, x] of a.matchAll(/(?:from |import\()'(\.[^']+)'/g)) todo.push(new URL(x, `http://x/${p}`).pathname.slice(1))
  }
  return false
}

const taipei = () => new Date(Date.now() + 8 * 3600e3).toISOString()

async function plan(test: boolean) {
  const now = taipei(); const today = now.slice(0, 10); const year = Number(today.slice(0, 4))
  const warn: string[] = []
  let cal: Cal = (await setting('work_calendar')) || {}
  if (test || dow(today) === 1 || !cal[year]) {
    try { cal = await refreshCalendar(cal, year) } catch (e) {
      console.error('calendar', e)
      if (!cal[year]) warn.push(`抓不到 ${year - 1911} 年的辦公日曆，先當作星期一到五上班。`)
      else if (test) warn.push(`這次沒抓到官方日曆，先用已存的 ${year - 1911} 年日曆。`)
    }
    if (today.slice(5) >= '11-01' && !cal[year + 1]) warn.push(`還沒有 ${year + 1 - 1911} 年的辦公日曆，請在年底前補上。`)
  }
  const last = lastWorkday(today, cal); const send = last === today
  if (test || send) {
    try { if (await isStale()) warn.push('網站的匯出程式和自動寄送這份的版本不同，內容可能不一樣，請確認是否要重新部署 weekly-progress。') } catch (e) {
      console.error('stale', e)
      if (test) warn.push('這次沒能比對匯出程式的版本。')
    }
  }
  // 還沒正式啟用（live 不是 true）或試寄時，收件人只有 cc（管理者自己），不會寄給財務部
  const mail = (await setting('weekly_mail')) || {}
  const live = mail.live === true && !test
  return { today, send, last, live, to: live ? mail.to : mail.cc, cc: live ? mail.cc : [], warn, name: progressName(today), date: roc(today), time: now.slice(11, 16) }
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'GET') return json({ error: 'method' }, 405)
    if (!(await allowed(req))) return json({ error: '沒有權限' }, 403)
    const q = new URL(req.url).searchParams; const f = q.get('f')
    if (f === 'plan') return json(await plan(q.get('test') === '1'))
    if (f === 'xlsx') {
      const d = { sb: db, fetchAll }
      const cases = (await readCases(d)).filter(isDefaultCase)
      if (!cases.length) throw new Error('沒有進行中的案件')
      const buf = await buildProgress(d, { cases, notes: true, year: undefined, today: taipei().slice(0, 10) }, ExcelJS)
      return new Response(buf, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store' } })
    }
    return json({ error: 'f 要是 plan 或 xlsx' }, 400)
  } catch (e) {
    console.error(e)
    return json({ error: '產生失敗' }, 500)
  }
})
