// 帳號管理：建立帳號、重設密碼代碼、同仁用代碼自設密碼
import { createClient } from 'jsr:@supabase/supabase-js@2'

const url = Deno.env.get('SUPABASE_URL')!
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const admin = createClient(url, key, { auth: { persistSession: false } })
const DOMAIN = 'billing.truedreams.tw'
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const fail = (msg: string, status = 400) => json({ error: msg }, status)

async function sha(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
function newCode() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789'
  const r = crypto.getRandomValues(new Uint8Array(10))
  return [...r].map((x) => a[x % a.length]).join('')
}
async function issueCode(userId: string) {
  const code = newCode()
  const { error } = await admin.from('setup_codes').upsert({
    user_id: userId, code_hash: await sha(code), expires_at: new Date(Date.now() + 14 * 86400e3).toISOString(), used_at: null,
  })
  if (error) throw error
  return code
}

async function isAuthorized(req: Request, body: Record<string, string>) {
  if (body.secret) {
    const { data } = await admin.from('app_secrets').select('value_hash').eq('key', 'bootstrap').maybeSingle()
    return !!data && data.value_hash === (await sha(body.secret))
  }
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (!jwt) return false
  const { data: u } = await admin.auth.getUser(jwt)
  if (!u?.user) return false
  const { data: p } = await admin.from('profiles').select('role,active').eq('id', u.user.id).maybeSingle()
  return p?.role === 'admin' && p.active
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return fail('method', 405)
  let body: Record<string, string>
  try { body = await req.json() } catch { return fail('格式錯誤') }
  const username = String(body.username || '').trim().toLowerCase()
  try {
    if (body.action === 'setup') {
      const password = String(body.password || '')
      if (password.length < 8) return fail('密碼至少 8 個字元')
      const { data: p } = await admin.from('profiles').select('id,active').eq('username', username).maybeSingle()
      if (!p || !p.active) return fail('帳號或設定代碼不正確')
      const { data: c } = await admin.from('setup_codes').select('*').eq('user_id', p.id).maybeSingle()
      if (!c || c.used_at || new Date(c.expires_at) < new Date() || c.code_hash !== (await sha(String(body.code || '')))) {
        return fail('設定連結已失效或已使用過，請洽管理者重新產生')
      }
      const { error } = await admin.auth.admin.updateUserById(p.id, { password })
      if (error) throw error
      await admin.from('setup_codes').update({ used_at: new Date().toISOString() }).eq('user_id', p.id)
      return json({ ok: true })
    }

    if (!(await isAuthorized(req, body))) return fail('沒有權限', 403)

    if (body.action === 'create') {
      if (!/^[a-z0-9._-]{2,40}$/.test(username)) return fail('帳號只能是英數字、點、底線或減號')
      const name = String(body.name || '').trim()
      if (!name) return fail('請填姓名')
      const role = ['admin', 'staff', 'viewer'].includes(body.role) ? body.role : 'viewer'
      const { data: ex } = await admin.from('profiles').select('id').eq('username', username).maybeSingle()
      if (ex) return fail(`帳號 ${username} 已存在`)
      const tmp = crypto.randomUUID() + crypto.randomUUID()
      const { data: cu, error } = await admin.auth.admin.createUser({ email: `${username}@${DOMAIN}`, password: tmp, email_confirm: true })
      if (error) throw error
      const { error: e2 } = await admin.from('profiles').insert({ id: cu.user.id, username, name, role, active: true })
      if (e2) { await admin.auth.admin.deleteUser(cu.user.id); throw e2 }
      return json({ ok: true, username, code: await issueCode(cu.user.id) })
    }

    if (body.action === 'reset') {
      const { data: p } = await admin.from('profiles').select('id').eq('username', username).maybeSingle()
      if (!p) return fail('找不到這個帳號')
      return json({ ok: true, username, code: await issueCode(p.id) })
    }
    return fail('未知的動作')
  } catch (e) {
    return fail((e as Error).message || String(e), 500)
  }
})
