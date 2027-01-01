import { useEffect, useState } from 'react'
import { sb, fetchAll } from '../lib.js'
import { TextField, Dialog, useAsk } from '../ui.jsx'
import { MODES, COMPANIES } from '../rules.js'
import { useOp, SaveButtons, parsePct, pctText } from './caseParts.jsx'
import { forgetCase } from './recent.js'

// 案件設定（管理者）。每次打開都是新的一次作業（新的作業編號），連續改兩次才不會被當成重送
export default function CaseSettings(props) {
  const [open, setOpen] = useState(false)
  if (open) return <SettingsDialog {...props} onClose={() => setOpen(false)} />
  return <p className="mob-full"><button type="button" className="cz-btn cz-btn--sm" onClick={() => setOpen(true)}>案件設定（管理者）</button></p>
}

function SettingsDialog({ c, onSaved, onClose, canDelete, itemCount }) {
  const [f, setF] = useState(c)
  const [askEl, ask] = useAsk()
  const o = useOp()
  const del = useOp()
  const { err, at, setErr } = o
  const [preT, setPreT] = useState(pctText(c.prepay_rate))
  const [retT, setRetT] = useState(pctText(c.retention_rate))
  const nid = (f.id || '').trim()
  // 存好後：案號有改就換到新網址，並更新這台電腦的「最近看過」
  const done = (d) => {
    onClose()
    if (d?.id && d.id !== c.id) { forgetCase(c.id); location.hash = `#/case/${encodeURIComponent(d.id)}` } else onSaved()
  }
  const save = async () => {
    const pre = parsePct(preT); const ret = parsePct(retT)
    const badRate = (r) => r === undefined || (r != null && (r <= 0 || r >= 1))
    const p = []
    if (!nid) p.push(['id', '請填案號'])
    if (!(f.name || '').trim()) p.push(['name', '請填案名'])
    if (f.has_prepay && badRate(pre)) p.push(['pre', '扣回預付款比例請填 0 到 100 之間的數字'])
    if (f.has_retention && badRate(ret)) p.push(['ret', '保留款比例請填 0 到 100 之間的數字'])
    if (p.length) return o.fail(p)
    if (nid !== c.id && !(await ask({ title: `案號改成 ${nid}？`, body: `原案號 ${c.id}。請款、收款資料和已發出的工地回報連結都會跟著，不用重發。Excel 裡的案號要另外改。`, ok: '確定改案號', safe: true }))) return
    return o.run('update_case', { p_id: c.id, p_fields: {
      id: nid, name: f.name, company: f.company, site_manager: f.site_manager, site_email: f.site_email, payment_terms: f.payment_terms,
      has_prepay: !!f.has_prepay, prepay_rate: f.has_prepay ? pre : null, has_retention: !!f.has_retention, retention_rate: f.has_retention ? ret : null,
      closed: f.closed, mep_revenue_basis: f.mep_revenue_basis, owner_name: f.owner_name, mode: f.mode, bill_together: f.mode === '土機分開' && !!f.bill_together,
    } }, done)
  }
  const remove = async () => {
    if (!await ask({ title: `刪除「${c.name}」？`, body: `案號 ${c.id}，共 ${itemCount} 個項目，都還沒有請款。刪除後不能復原，要重新匯入。`, ok: '刪除案件' })) return
    del.run('delete_case', { p_id: c.id }, () => { forgetCase(c.id); location.hash = '#/cases' })
  }
  const dirty = JSON.stringify(f) !== JSON.stringify(c) || preT !== pctText(c.prepay_rate) || retT !== pctText(c.retention_rate)
  return (
    <Dialog err={err || del.err} onEdit={() => { if (!o.unknown) setErr(''); del.setErr('') }} help="m-newcase" title={`案件設定：${c.name}`} onClose={onClose} dirty={dirty}
      actions={(close) => <>
        <SaveButtons o={o} closeIt={close} label="儲存" onSave={save} onOk={done} />
      </>}>
      <div className="grid2">
        <TextField label="案號" value={f.id} onChange={(v) => setF({ ...f, id: v })} plain error={at.id} hint={nid !== c.id ? `原案號 ${c.id}；請收款資料和工地連結會跟著改` : ''} />
        <TextField label="案名" value={f.name} onChange={(v) => setF({ ...f, name: v })} error={at.name} />
        <div className="cz-field"><label htmlFor="cco">公司別</label>
          <select id="cco" value={f.company || ''} onChange={(e) => setF({ ...f, company: e.target.value || null })}>
            <option value="">未設定</option>{COMPANIES.map((x) => <option key={x}>{x}</option>)}
          </select>
        </div>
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
      {f.mode === '土機分開' && <><label className="check">
        <input type="checkbox" checked={!!f.bill_together} onChange={(e) => setF({ ...f, bill_together: e.target.checked })} /> 同名項目一起請款
      </label><div className="cz-field"><p className="cz-hint">各表的同名項目同一天一起請款時才勾。每週追蹤會合成一列、回覆一次，由土建承辦處理；案件頁仍分開列。</p></div></>}
      <TextField label="付款條件" multiline value={f.payment_terms} onChange={(v) => setF({ ...f, payment_terms: v })} />
      <label className="check">
        <input type="checkbox" checked={!!f.has_prepay} onChange={(e) => setF({ ...f, has_prepay: e.target.checked })} /> 請款時扣回預付款
      </label>
      {f.has_prepay && <TextField label="扣回預付款比例（%）" value={preT} onChange={setPreT} plain error={at.pre} hint="每期請款金額扣回幾 %；空白＝依已請款項目推估" />}
      <label className="check">
        <input type="checkbox" checked={!!f.has_retention} onChange={(e) => setF({ ...f, has_retention: e.target.checked })} /> 請款時扣保留款
      </label>
      {f.has_retention && <TextField label="保留款比例（%）" value={retT} onChange={setRetT} plain error={at.ret} hint="每期請款金額扣幾 %；空白＝依已請款項目推估" />}
      <label className="check">
        <input type="checkbox" checked={!!f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} /> 已結案
      </label>
      {canDelete && <p><button type="button" className="linkbtn danger-link" disabled={del.busy} onClick={remove}>{del.busy ? '刪除中…' : '建錯了，刪除這個案件'}</button></p>}
      {askEl}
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
    fetchAll(() => sb.from('v_directory').select('username,name,dept,title,area').in('state', ['active', 'leave', 'ask']).order('name').order('username')).then((d) => on && setDir(d)).catch(() => on && setDir([]))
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


