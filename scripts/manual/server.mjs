// 截圖用的假後台：登入用示範帳號，資料走本機 PostgREST（真的資料庫結構、真的權限），不會連到正式環境
import http from 'node:http'
import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { USERS } from './seed.mjs'

export const SECRET = 'manual-demo-secret-only-for-local-use-0000'
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
export function sessionOf(who) {
  const u = USERS[who]
  const exp = 4070908800 // 2099 年：瀏覽器時間是固定的，不讓登入過期
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', aud: 'authenticated', exp })}`
  const token = `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`
  return { access_token: token, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: { id: u.id, aud: 'authenticated', role: 'authenticated', email: `${u.username}@billing.truedreams.tw`, app_metadata: {}, user_metadata: {} } }
}
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.mjs': 'text/javascript', '.pdf': 'application/pdf' }

export function startServer({ dist, port, rest }) {
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname.startsWith('/rest/v1/')) {
      const headers = { ...req.headers }
      delete headers.apikey; delete headers.host
      // 未登入時 supabase-js 會把公開金鑰當成 Bearer，PostgREST 看不懂，拿掉就是未登入
      if (headers.authorization && headers.authorization.split('.').length !== 3) delete headers.authorization
      const up = http.request({ host: '127.0.0.1', port: rest, method: req.method, path: req.url.replace('/rest/v1', ''), headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
      up.on('error', (e) => { res.writeHead(502); res.end(String(e)) })
      req.pipe(up)
      return
    }
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (url.pathname === '/functions/v1/admin-users') return json({ ok: true, username: USERS.pending.username, code: 'demo23code' })
    if (url.pathname.startsWith('/auth/v1/')) return json({})
    try {
      const f = join(dist, normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
      const data = await readFile(f)
      res.writeHead(200, { 'Content-Type': TYPE[extname(f)] || 'application/octet-stream' }); res.end(data)
    } catch { res.writeHead(404); res.end() }
    return undefined
  })
  return new Promise((ok) => { srv.listen(port, '127.0.0.1', () => ok(srv)) })
}
