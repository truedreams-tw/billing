import { replaceHash } from './nav.js'
import { clearCache, isWrite, kindOf, readAll } from './cache.js'
import { createClient } from '@supabase/supabase-js'
import { iso, addDays } from './dates.js'

export { iso, addDays }

// 顧問／測試環境可用 .env.local 的 VITE_SUPABASE_URL、VITE_SUPABASE_KEY 改連自己的 Supabase 專案
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://urzdvqychatmxxevxspj.supabase.co'
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY || 'sb_publishable_1k8JWk2Wk9Lp36ZnEiWqUg_JxsdwpBX'
export const USER_DOMAIN = 'billing.truedreams.tw'
export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  global: { fetch: apiFetch },
})

// 存檔前後各清一次：存檔途中讀到的也可能是舊的
async function apiFetch(url, opt = {}) {
  const w = isWrite(String(url), opt.method)
  if (w) clearCache()
  try { return await fetchWithTimeout(url, opt, 15000) } finally { if (w) clearCache() }
}

export function fetchWithTimeout(url, opt, ms) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  return fetch(url, { ...opt, signal: opt.signal || ctl.signal }).finally(() => clearTimeout(t))
}

export const SERVER_ERR = '伺服器暫時無法回應，請稍後再試；若一直出現請洽管理者'

export function errText(e) {
  if (!e) return ''
  const m = e.message || String(e)
  if (/abort/i.test(m)) return '連線逾時，請確認網路後重試'
  if (/Failed to fetch|NetworkError/i.test(m)) return '無法連線到伺服器，請確認網路後重試'
  if (/Invalid login credentials/i.test(m)) return '帳號或密碼不正確'
  return m
}

// 分頁取回全部資料（PostgREST 每次最多 1000 筆）
// 呼叫端的排序最後一定要加上唯一的 id，否則同日、同序的資料跨頁時可能漏列或重複
export async function fetchAll(build) {
  const u = build().url
  return readAll(async (from, to) => {
    const { data, error } = await build().range(from, to)
    if (error) throw error
    return data
  }, u && kindOf(u))
}

const nf = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 })
export const money = (v) => (v === null || v === undefined || v === '' ? '' : nf.format(Math.round(Number(v))))
export const pct = (v) => (v === null || v === undefined ? '' : `${(Number(v) * 100).toFixed(2).replace(/\.?0+$/, '')}%`)
// 手機清單用的整數百分比：還沒到 100% 不寫 100%，有金額不寫 0%
export const pct0 = (v) => { const n = Number(v) * 100; return `${n > 0 && n < 100 ? Math.min(99, Math.max(1, Math.round(n))) : Math.round(n)}%` }
// 畫面與匯出一律顯示民國年（Elvis 12/20 定）：2026-12-20 → 115/12/20
export const rocY = (y) => Number(y) - 1911
export const fmtDate = (d) => (d ? `${rocY(d.slice(0, 4))}/${d.slice(5, 7)}/${d.slice(8, 10)}` : '')
// 只顯示月/日：12/20
export const fmtMD = (d) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : '')
// 日期範圍：同一年只寫月/日；跨年兩邊都寫年份，才不會看成同一年。full＝同一年時開頭也寫年份
export const fmtRange = (a, b, full) => (a.slice(0, 4) !== b.slice(0, 4) ? `${fmtDate(a)}～${fmtDate(b)}` : `${full ? fmtDate(a) : fmtMD(a)}～${fmtMD(b)}`)
// 年月：115/12
export const fmtYM = (ym) => (ym ? `${rocY(ym.slice(0, 4))}/${ym.slice(5, 7)}` : '')

export function todayISO() {
  const d = new Date()
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate())
}
export function mondayOf(s) {
  const d = new Date(s + 'T00:00:00')
  const k = (d.getDay() + 6) % 7
  return addDays(s, -k)
}

// 解析使用者打的日期。可打：12/20、12.20、12-20、1220、120（＝1/20）、2026/12/20、20261220、115/12/20、1151220。
// 只打月日時，年份取「離今天最近」的那一年：12 月打 1/20 → 明年；1 月打 12/28 → 去年。
// 回傳 {date, note}（note＝自動判斷年份的說明）或 {error}
export function parseDateInput(text, now = new Date()) {
  const t = (text || '').trim().replace(/[\s.\-年月]/g, '/').replace(/日$/, '').replace(/\/+/g, '/').replace(/^\/|\/$/g, '')
  if (!t) return { date: null }
  let y, m, d
  let p = t.split('/')
  if (p.some((x) => !/^\d+$/.test(x))) return { error: '日期格式看不懂，請打 12/20、1220 或 115/12/20' }
  if (p.length === 1) {
    const n = p[0]
    if (n.length === 8) p = [n.slice(0, 4), n.slice(4, 6), n.slice(6)]
    else if (n.length === 7) p = [n.slice(0, 3), n.slice(3, 5), n.slice(5)]
    else if (n.length === 3 || n.length === 4) p = [n.slice(0, -2), n.slice(-2)]
    else return { error: '日期格式看不懂，請打 12/20、1220 或 115/12/20' }
  }
  let note = ''
  if (p.length === 2) {
    ;[m, d] = p.map(Number)
    const cy = now.getFullYear()
    const today = new Date(cy, now.getMonth(), now.getDate())
    // 三個候選年份中，挑離今天最近的
    y = [cy - 1, cy, cy + 1].map((yy) => [yy, Math.abs(new Date(yy, m - 1, d) - today)]).sort((a, b) => a[1] - b[1])[0][0]
    if (y !== cy) note = `已判斷為${y > cy ? '明年' : '去年'} ${y - 1911}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}；不對請打完整年份`
  } else if (p.length === 3) {
    ;[y, m, d] = p.map(Number)
    if (y < 1000) y += 1911
  } else return { error: '日期格式看不懂，請打 12/20、1220 或 115/12/20' }
  const dt = new Date(y, m - 1, d)
  if (!y || !m || !d || dt.getMonth() !== m - 1 || dt.getDate() !== d) return { error: '沒有這一天，請重新輸入' }
  return { date: iso(y, m, d), note }
}

export function downloadXlsx(XLSX, sheets, filename) {
  const wb = XLSX.utils.book_new()
  for (const [name, rows] of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(rows)
    ws['!cols'] = rows[0].map((_, i) => ({ wch: Math.min(40, Math.max(8, ...rows.map((r) => String(r[i] ?? '').length * 2))) }))
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31))
  }
  XLSX.writeFile(wb, filename)
}

// 把畫面狀態寫進網址（不觸發換頁），例如 #/weekly?d=2026-12-15
export function replaceQuery(path, obj) {
  const q = new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== '' && v != null && v !== false))
  const qs = q.toString()
  replaceHash(`${path}${qs ? `?${qs}` : ''}`)
}

// ---------- 登打作業：資料庫一次存完，帶作業編號防重複 ----------
export const newOpId = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0
  return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
}))
const NET_RX = /abort|Failed to fetch|NetworkError|timeout|Load failed/i
// 送出一次作業。連線中斷時先查這個作業編號是否已存好，避免使用者重送造成重複入帳。
// 回傳 { ok:true, data } 或 { ok:false, error, unknown }（unknown＝不確定有沒有存好）
export async function runOp(fn, args, op) {
  try {
    const { data, error } = await sb.rpc(fn, { p_op: op, ...args })
    if (!error) return { ok: true, data }
    if (!NET_RX.test(error.message || '')) return { ok: false, error: pgText(error) }
  } catch (e) {
    if (!NET_RX.test(e.message || String(e))) return { ok: false, error: errText(e) }
  }
  return checkOp(op)
}
export async function checkOp(op) {
  try {
    const { data, error } = await sb.rpc('op_status', { p_op: op })
    if (error) throw error
    if (data?.saved) return { ok: true, data }
    return { ok: false, error: '連線中斷，這次沒有存進去，請再按一次儲存。' }
  } catch {
    return { ok: false, unknown: true, error: '連線中斷，還不確定有沒有存好。請按「查詢儲存結果」，不要直接重新輸入。' }
  }
}
// 資料庫錯誤訊息：去掉技術前綴，只留給人看的中文
export function pgText(e) {
  const m = errText(e)
  if (/permission denied|row-level security/i.test(m)) return '沒有權限做這個動作，請洽管理者'
  if (/Could not find the function/i.test(m)) return '系統還沒更新完成，請稍後再試或洽管理者'
  return m.replace(/^.*?ERROR:\s*/, '')
}

// 發票作廢的營業額調整列（每次作廢兩列：原請款＋作廢當月扣回），各頁加總營業額時併入
export const loadRevAdj = () => fetchAll(() => sb.from('v_revenue_adj').select('*').order('id'))
