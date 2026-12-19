import { useState } from 'react'
import { sb, SUPABASE_URL, SUPABASE_KEY, USER_DOMAIN } from '../lib.js'
import { TextField, ThemeSwitch } from '../ui.jsx'

export default function SetPassword({ params }) {
  const u = params.get('u') || ''
  const c = params.get('c') || ''
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    setErr('')
    if (p1.length < 8) return setErr('密碼至少 8 個字元')
    if (p1 !== p2) return setErr('兩次輸入的密碼不一樣')
    setBusy(true)
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
        body: JSON.stringify({ action: 'setup', username: u, code: c, password: p1 }),
      })
      const j = await r.json().catch(() => ({ error: '伺服器錯誤' }))
      if (!r.ok || j.error) throw new Error(j.error || '伺服器錯誤')
      const { error } = await sb.auth.signInWithPassword({ email: `${u}@${USER_DOMAIN}`, password: p1 })
      if (error) throw error
      location.hash = '#/'
    } catch (e2) { setErr(e2.message) } finally { setBusy(false) }
  }
  return (
    <>
      <header className="cz-header"><span className="brand">請收款系統</span><div className="hdr-right" style={{ marginLeft: 'auto' }}><ThemeSwitch /></div></header>
      <main className="wrap" style={{ maxWidth: 440 }}>
        <h1>設定密碼</h1>
        {!u || !c ? <p>連結不完整，請向管理者重新索取。</p> : (
          <form onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
            <p>帳號：<b>{u}</b>（之後用這個帳號登入）</p>
            <TextField label="新密碼（至少 8 個字元）" type="password" value={p1} onChange={setP1} autoComplete="new-password" />
            <TextField label="再輸入一次" type="password" value={p2} onChange={setP2} autoComplete="new-password" />
            {err && <p className="err" role="alert">{err}</p>}
            <div className="cz-actions"><button className="cz-btn cz-btn--primary" disabled={busy}>{busy ? '設定中…' : '設定並登入'}</button></div>
          </form>
        )}
      </main>
    </>
  )
}
