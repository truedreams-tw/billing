// 每日備份：?f=sql 回傳可還原的資料檔（gzip），?f=xlsx 回傳可直接打開的 Excel
// 只接受帶正確密語的請求；密語的雜湊放在 app_secrets 的 backup
import { createClient } from 'jsr:@supabase/supabase-js@2'
import * as XLSX from 'npm:xlsx@0.18.5'
import { SHEETS, toRows } from './sheets.js'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const fail = (msg: string, status: number) => new Response(JSON.stringify({ error: msg }), { status, headers: { 'Content-Type': 'application/json' } })

async function sha(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
async function allowed(req: Request) {
  const key = req.headers.get('x-backup-key')
  if (!key) return false
  const { data, error } = await db.from('app_secrets').select('value_hash').eq('key', 'backup').maybeSingle()
  if (error) throw error
  return !!data && data.value_hash === (await sha(key))
}
// 一次最多 1000 筆，逐頁抓完
async function all(table: string, order: string[]) {
  const out: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select('*').range(from, from + 999)
    for (const o of order) q = q.order(o)
    const { data, error } = await q
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) return out
  }
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'GET') return fail('method', 405)
    if (!(await allowed(req))) return fail('沒有權限', 403)
    const f = new URL(req.url).searchParams.get('f')
    if (f === 'sql') {
      const { data, error } = await db.rpc('backup_sql')
      if (error) throw error
      const gz = new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip')))
      return new Response(await gz.arrayBuffer(), { headers: { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' } })
    }
    if (f === 'xlsx') {
      const src: Record<string, Record<string, unknown>[]> = {}
      for (const [table, order] of [['cases', ['id']], ['blocks', ['case_id', 'seq']], ['v_items', ['case_id', 'block_seq', 'seq', 'id']],
        ['receipts', ['id']], ['invoice_voids', ['id']], ['site_reports', ['id']]] as [string, string[]][]) src[table] = await all(table, order)
      const wb = XLSX.utils.book_new()
      for (const s of SHEETS) {
        const ws = XLSX.utils.aoa_to_sheet(toRows(s, src))
        ws['!cols'] = s.cols.map((c: unknown[]) => ({ wch: c[2] || 12 }))
        ws['!autofilter'] = { ref: ws['!ref']! }
        XLSX.utils.book_append_sheet(wb, ws, s.name)
      }
      const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true })
      return new Response(buf, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store' } })
    }
    return fail('f 要是 sql 或 xlsx', 400)
  } catch (e) {
    console.error(e)
    return fail('備份失敗', 500)
  }
})
