import { useEffect, useState } from 'react'
import { sb, errText, fetchAll } from '../lib.js'
import { TextField, Dialog } from '../ui.jsx'
import { MODES } from '../rules.js'

// 案件設定（管理者）
export default function CaseSettings({ c, onSaved }) {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState(c)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => setF(c), [c])
  const save = async () => {
    setBusy(true); setErr('')
    const { error } = await sb.from('cases').update({
      site_manager: f.site_manager, site_email: f.site_email, payment_terms: f.payment_terms, has_prepay: f.has_prepay, has_retention: f.has_retention,
      closed: f.closed, mep_revenue_basis: f.mep_revenue_basis, owner_name: f.owner_name, mode: f.mode,
    }).eq('id', c.id)
    setBusy(false)
    if (error) setErr(errText(error)); else { setOpen(false); onSaved() }
  }
  if (!open) return <p className="mob-full"><button type="button" className="cz-btn cz-btn--sm" onClick={() => setOpen(true)}>案件設定（管理者）</button></p>
  const dirty = JSON.stringify(f) !== JSON.stringify(c)
  return (
    <Dialog onEdit={() => setErr('')} title={`案件設定：${c.name}`} onClose={() => { setF(c); setOpen(false) }} dirty={dirty}
      actions={(close) => <>
        <button type="button" className="cz-btn" onClick={close}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>
      </>}>
      <div className="grid2">
        <TextField label="業主" value={f.owner_name} onChange={(v) => setF({ ...f, owner_name: v })} />
        <ManagerPick c={c} value={f.site_manager} onPick={(name, email) => setF({ ...f, site_manager: name, site_email: email ?? f.site_email })} />
        <TextField label="工地主任 Email（寄工地回報連結用）" type="email" plain value={f.site_email} onChange={(v) => setF({ ...f, site_email: v })} hint="從通訊錄選人會自動帶入" />
        <div className="cz-field"><label htmlFor="cmode">案件類別</label>
          <select id="cmode" value={f.mode === '合併' ? '土機合併' : f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            {MODES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          <p className="cz-hint">土機合併＝同一份付款比例表依比例拆土建、機電；土機分開＝土建、機電各有付款比例表</p>
        </div>
        {c.mep_revenue_basis && (
          <div className="cz-field"><label htmlFor="mrb">機電營業額依</label>
            <select id="mrb" value={f.mep_revenue_basis} onChange={(e) => setF({ ...f, mep_revenue_basis: e.target.value })}>
              <option value="平轉">平轉合約金額</option><option value="原機電">原機電合約金額</option>
            </select>
          </div>
        )}
      </div>
      <TextField label="付款條件" multiline value={f.payment_terms} onChange={(v) => setF({ ...f, payment_terms: v })} />
      <label className="check">
        <input type="checkbox" checked={!!f.has_prepay} onChange={(e) => setF({ ...f, has_prepay: e.target.checked })} /> 請款時扣回預付款
      </label>
      <label className="check">
        <input type="checkbox" checked={!!f.has_retention} onChange={(e) => setF({ ...f, has_retention: e.target.checked })} /> 請款時扣保留款
      </label>
      <label className="check">
        <input type="checkbox" checked={!!f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} /> 已結案
      </label>
      {err && <p className="err" role="alert">{err}</p>}
    </Dialog>
  )
}

// 工地主任：從通訊錄挑人，Email＝帳號@truedreams.com.tw；部門或職稱含案名的人排前面
const MAIL_DOMAIN = 'truedreams.com.tw'
function ManagerPick({ c, value, onPick }) {
  const [q, setQ] = useState(value || '')
  const [dir, setDir] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { setQ(value || '') }, [value])
  useEffect(() => {
    let on = true
    fetchAll(() => sb.from('directory').select('username,name,dept,title,area').order('name').order('username')).then((d) => on && setDir(d)).catch(() => on && setDir([]))
    return () => { on = false }
  }, [])
  const key = c.name.replace(/[()（）].*$/, '').slice(0, 2)
  const hits = (dir || []).filter((p) => !q || p.name.includes(q) || p.username.includes(q.toLowerCase()))
    .map((p) => ({ ...p, score: (`${p.dept || ''}${p.area || ''}`.includes(key) ? 2 : 0) + (/主任|工地/.test(`${p.title || ''}${p.dept || ''}`) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score).slice(0, 8)
  return (
    <div className="cz-field pick">
      <label htmlFor="mgr">工地主任</label>
      <input id="mgr" value={q} autoComplete="off" spellCheck={false} placeholder="打姓名或帳號搜尋通訊錄"
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); onPick(e.target.value, undefined) }} />
      {open && hits.length > 0 && (
        <ul className="pick-list" role="listbox">
          {hits.map((p) => (
            <li key={p.username}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(p.name); setOpen(false); onPick(p.name, `${p.username}@${MAIL_DOMAIN}`) }}>
              <b>{p.name}</b> <span className="muted">{[p.dept, p.title].filter(Boolean).join('・')}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  )
}


