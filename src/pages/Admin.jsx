import { useState } from 'react'
import { sb, SUPABASE_URL, SUPABASE_KEY, errText, pgText, fmtDate, replaceQuery, SERVER_ERR } from '../lib.js'
import { Loading, LoadError, useLoad, Dialog, useAsk, CopyButton, H1 } from '../ui.jsx'

const base = () => location.origin + location.pathname
const ROLES = { admin: '管理者', staff: '登打人員', viewer: '只能查看' }

async function callFn(body) {
  const { data: s } = await sb.auth.getSession()
  const r = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${s.session?.access_token}` },
    body: JSON.stringify(body),
  })
  const j = await r.json().catch(() => ({ error: `${SERVER_ERR}（${r.status}）` }))
  if (!r.ok || j.error) throw new Error(j.error || `${SERVER_ERR}（${r.status}）`)
  return j
}

function CopyBox({ label, text }) {
  return (
    <div className="cz-field">
      <label htmlFor="cpy">{label}</label>
      <div className="inline">
        <input id="cpy" readOnly value={text} onFocus={(e) => e.target.select()} />
        <CopyButton text={text} />
      </div>
    </div>
  )
}

export default function Admin({ params }) {
  const [tab, setTab0] = useState(() => (['users', 'links', 'settings'].includes(params?.get('tab')) ? params.get('tab') : 'users'))
  const setTab = (k) => { setTab0(k); replaceQuery('/admin', { tab: k === 'users' ? '' : k }) }
  const tabs = [['users', '帳號'], ['links', '工地回報連結'], ['settings', '設定']]
  return (
    <>
      <H1 help="m-users" doc="管理">管理</H1>
      <div className="seg" role="tablist">
        {tabs.map(([k, t]) => <button key={k} role="tab" type="button" className="cz-btn" aria-pressed={tab === k} aria-selected={tab === k} onClick={() => setTab(k)}>{t}</button>)}
      </div>
      {tab === 'users' && <Users />}
      {tab === 'links' && <Links />}
      {tab === 'settings' && <Settings />}
    </>
  )
}

async function loadUsers() {
  const { data, error } = await sb.from('profiles').select('*').order('created_at')
  if (error) throw error
  // 讀不到啟用狀態時，帳號清單照常可用
  const { data: info, error: e2 } = await sb.rpc('user_status')
  const byId = new Map((info || []).map((x) => [x.id, x]))
  // 通訊錄與離職同步：只用來提醒，讀不到時帳號清單照常可用
  const names = data.map((u) => u.username)
  const [hr, asks, ver] = await Promise.all([
    sb.from('v_directory').select('*').in('username', names),
    sb.from('v_directory').select('*').eq('state', 'ask').order('name').order('username'),
    sb.from('v_directory').select('source_date').not('source_date', 'is', null).order('source_date', { ascending: false }).limit(1),
  ])
  const e3 = hr.error || asks.error || ver.error
  const byName = new Map((hr.data || []).map((x) => [x.username, x]))
  return {
    users: data.map((u) => ({ ...u, info: byId.get(u.id), hr: byName.get(u.username) })), infoErr: e2 ? pgText(e2) : '',
    asks: asks.data || [], version: ver.data?.[0]?.source_date, hrErr: e3 ? pgText(e3) : '',
  }
}
const localDate = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const fmtSeen = (ts) => `${fmtDate(localDate(ts))} ${new Date(ts).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`
const linkAlive = (i) => !!i.link_expires_at && new Date(i.link_expires_at) > new Date()

function UserState({ u }) {
  if (!u.active) return <span className="cz-tag cz-tag--danger">停用</span>
  const i = u.info
  if (!i) return '未停用'
  const until = linkAlive(i) ? fmtDate(localDate(i.link_expires_at)) : ''
  if (i.password_set) return <><span className="cz-tag cz-tag--success">已啟用</span>{until && <div className="muted">重設連結尚未使用，{until} 到期</div>}</>
  if (until) return <><span className="cz-tag cz-tag--warning">尚未設定密碼</span><div className="muted">連結 {until} 到期</div></>
  return <><span className="cz-tag cz-tag--danger">連結已過期</span><div className="muted">尚未設定密碼，請產生新連結</div></>
}

// 帳號清單上的離職、留停提醒（不會自動停用）
function HrNote({ u }) {
  const h = u.hr
  if (!h || !u.active) return null
  if (h.state === 'left') return <div><span className="cz-tag cz-tag--danger">已於 {fmtDate(h.hr_date)} 離職</span></div>
  if (h.state === 'gone') return <div><span className="cz-tag cz-tag--warning">新通訊錄沒有這個人</span></div>
  if (h.state === 'leave') return <div className="muted">留停中{h.hr_end && `，到 ${fmtDate(h.hr_end)}`}</div>
  if (h.leaving_on) return <div className="muted">預定 {fmtDate(h.leaving_on)} 離職</div>
  return null
}

// 系統分不出來的離職：同名，或離職後又出現在新通訊錄
function HrAsk({ rows, onDone }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const answer = async (r, isLeft) => {
    setBusy(true); setErr('')
    const { error } = await sb.from('hr_confirms').upsert({ username: r.username, effective_date: r.hr_date, is_left: isLeft })
    setBusy(false)
    if (error) setErr(errText(error)); else onDone()
  }
  return (
    <section className="hr-ask" aria-label="請確認是否在職">
      <h2>請確認是否在職</h2>
      {rows.map((r) => (
        <div key={r.username} className="hr-ask-row">
          <p><b>{r.name}</b>（{[r.dept, r.username].filter(Boolean).join('・')}）{r.hr_same_name
            ? `公司有同名的人，離職通知寫的是「${r.hr_dept || '未註明部門'}」，${fmtDate(r.hr_date)} 離職。離職的是這一位嗎？`
            : `${fmtDate(r.hr_date)} 離職，但之後的通訊錄還有這個人。現在還在職嗎？`}</p>
          <div className="inline">
            <button type="button" className="cz-btn cz-btn--sm" disabled={busy} onClick={() => answer(r, false)}>仍在職</button>
            <button type="button" className="cz-btn cz-btn--sm" disabled={busy} onClick={() => answer(r, true)}>已離職</button>
          </div>
        </div>
      ))}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  )
}

function Users() {
  const [st, reload] = useLoad(loadUsers, [])
  const [adding, setAdding] = useState(false)
  const [link, setLink] = useState(null)
  const [err, setErr] = useState('')
  const [askEl, ask] = useAsk()
  if (st.loading && !st.data) return <Loading what="帳號" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const upd = async (id, patch) => {
    setErr('')
    const { error } = await sb.from('profiles').update(patch).eq('id', id)
    if (error) setErr(errText(error)); else reload()
  }
  const changeRole = async (u, role) => {
    const note = { admin: '管理者可以管理帳號、工地連結與設定。', staff: '登打人員可以登打請款與收款。', viewer: '只能查看，不能修改任何資料。' }[role]
    if (await ask({ title: `把${u.name}改成「${ROLES[role]}」？`, body: note, ok: '確定修改', safe: true })) upd(u.id, { role })
  }
  const toggle = async (u) => {
    if (u.active) { if (!(await ask({ title: `停用${u.name}的帳號？`, body: '停用後無法登入，資料保留，可隨時再啟用。', ok: '停用' }))) return }
    upd(u.id, { active: !u.active })
  }
  const reset = async (u) => {
    setErr('')
    try { const j = await callFn({ action: 'reset', username: u.username }); setLink({ name: u.name, url: `${base()}#/set-password?u=${j.username}&c=${j.code}` }); reload() } catch (e) { setErr(e.message) }
  }
  const gone = st.data.users.filter((u) => u.active && ['left', 'gone'].includes(u.hr?.state))
  return (
    <>
      <p className="muted">新增帳號後，把「設定密碼連結」私訊給同仁，同仁第一次打開時自己設定密碼。連結 14 天內有效、只能用一次。忘記密碼時按「重設密碼」產生新連結。狀態顯示「已啟用」代表同仁已設好密碼。</p>
      <p className="mob-full"><button type="button" className="cz-btn cz-btn--primary" onClick={() => setAdding(true)}>＋從通訊錄新增帳號</button></p>
      {err && <p className="err" role="alert">{err}</p>}
      {st.data.infoErr && <p className="warn-line" role="status">暫時讀不到密碼設定狀態：{st.data.infoErr}</p>}
      {st.data.hrErr && <p className="warn-line" role="status">暫時讀不到離職紀錄：{st.data.hrErr}</p>}
      {gone.length > 0 && <p className="warn-line" role="status">{gone.map((u) => u.name).join('、')}可能已離職，帳號仍可登入。確認後請按「停用」。</p>}
      {st.data.asks.length > 0 && <HrAsk rows={st.data.asks} onDone={reload} />}
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>姓名</th><th>帳號</th><th>權限</th><th>狀態</th><th>最後使用</th><th></th></tr></thead>
          <tbody>
            {st.data.users.map((u) => (
              <tr key={u.id}>
                <td className="lead half">{u.name}</td><td className="half" data-l="帳號">{u.username}</td>
                <td className="half" data-l="權限"><select aria-label={`${u.name} 的權限`} value={u.role} onChange={(e) => changeRole(u, e.target.value)}>
                  {Object.entries(ROLES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
                <td className="half" data-l="狀態"><UserState u={u} /><HrNote u={u} /></td>
                <td className="half" data-l="最後使用">{u.info?.last_seen_at ? fmtSeen(u.info.last_seen_at) : <span className="muted">{u.info ? '尚未登入' : '—'}</span>}</td>
                <td><div className="inline row-acts">
                  <button type="button" className="cz-btn cz-btn--sm" onClick={() => reset(u)}>{u.info && !u.info.password_set ? '產生新連結' : '重設密碼'}</button>
                  <button type="button" className={`cz-btn cz-btn--sm${u.active ? ' cz-btn--danger' : ''}`} onClick={() => toggle(u)}>{u.active ? '停用' : '啟用'}</button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {askEl}
      {adding && <AddUser existing={st.data.users} version={st.data.version} onClose={() => setAdding(false)} onDone={(l) => { setAdding(false); setLink(l); reload() }} />}
      {link && (
        <Dialog title={`${link.name} 的設定密碼連結`} onClose={() => setLink(null)}
          actions={<button type="button" className="cz-btn cz-btn--primary" onClick={() => setLink(null)}>完成</button>}>
          <p>請把這個連結私訊給{link.name}。連結 14 天內有效、只能用一次。</p>
          <CopyBox label="設定密碼連結" text={link.url} />
        </Dialog>
      )}
    </>
  )
}

function AddUser({ existing, version, onClose, onDone }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState([])
  const [pick, setPick] = useState(null)
  const [role, setRole] = useState('staff')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const search = async (v) => {
    setQ(v); setPick(null)
    if (!v.trim()) { setRes([]); return }
    const { data, error } = await sb.from('v_directory').select('*').in('state', ['active', 'leave', 'ask']).or(`name.ilike.%${v.trim()}%,username.ilike.%${v.trim()}%`).limit(20)
    if (error) setErr(errText(error)); else setRes(data)
  }
  const create = async () => {
    setBusy(true); setErr('')
    try {
      const j = await callFn({ action: 'create', username: pick.username, name: pick.name, role })
      onDone({ name: pick.name, url: `${base()}#/set-password?u=${j.username}&c=${j.code}` })
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const has = new Set(existing.map((u) => u.username))
  return (
    <Dialog err={err} onEdit={() => setErr('')} title="從通訊錄新增帳號" onClose={onClose} dirty={!!pick}
      actions={(close) => <>
        <button type="button" className="cz-btn" onClick={close}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={!pick || busy} onClick={create}>{busy ? '建立中…' : '建立帳號'}</button>
      </>}>
      <div className="cz-field"><label htmlFor="dq">搜尋姓名或 email 帳號</label><input id="dq" value={q} spellCheck={false} autoCapitalize="none" autoCorrect="off" onChange={(e) => search(e.target.value)} /></div>
      {res.length > 0 && !pick && (
        <div className="case-list one">
          {res.map((d) => (
            <a key={d.username} href="#" onClick={(e) => { e.preventDefault(); if (!has.has(d.username)) setPick(d) }}>
              <span>{d.name}　<span className="muted">{d.dept || d.area}{d.title ? `・${d.title}` : ''}</span></span>
              <span className="muted">{has.has(d.username) ? '已有帳號' : d.state === 'leave' ? `${d.username}・留停中` : d.state === 'ask' ? `${d.username}・待確認是否在職` : d.leaving_on ? `${d.username}・${fmtDate(d.leaving_on)} 離職` : d.username}</span>
            </a>
          ))}
        </div>
      )}
      {q && res.length === 0 && <p className="muted">通訊錄找不到，請確認姓名。已離職的人不會出現。</p>}
      {version && <p className="muted">名單依 {fmtDate(version)} 的通訊錄，離職生效後自動移除。</p>}
      {pick && (
        <>
          <p>姓名：<b>{pick.name}</b>　帳號：<b>{pick.username}</b></p>
          <div className="cz-field"><label htmlFor="rl">權限</label>
            <select id="rl" value={role} onChange={(e) => setRole(e.target.value)}>
              {Object.entries(ROLES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </div>
        </>
      )}
    </Dialog>
  )
}

async function loadLinks() {
  const { data: cases, error } = await sb.from('cases').select('id,name,site_manager,site_email,closed').eq('closed', false).order('sort').order('id')
  if (error) throw error
  const { data: links, error: e2 } = await sb.from('site_links').select('*').is('revoked_at', null)
  if (e2) throw e2
  const { data: reps } = await sb.from('site_reports').select('item_id,created_at').order('created_at', { ascending: false }).limit(2000)
  return { cases, links, reps: reps || [] }
}
function Links() {
  const [st, reload] = useLoad(loadLinks, [])
  const [err, setErr] = useState('')
  const [askEl, ask] = useAsk()
  if (st.loading && !st.data) return <Loading what="工地連結" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const renew = async (c, old) => {
    setErr('')
    if (old && !(await ask({ title: `換新「${c.name}」的工地連結？`, body: '舊連結會立即失效，工地主任要改用新連結。', ok: '換新連結' }))) return
    if (old) { const { error } = await sb.from('site_links').update({ revoked_at: new Date().toISOString() }).eq('token', old.token); if (error) return setErr(errText(error)) }
    const { error } = await sb.from('site_links').insert({ case_id: c.id })
    if (error) setErr(errText(error)); else reload()
  }
  return (
    <>
      <p className="muted">每個工地一個專屬連結。工地主任打開連結就能回報各項目的預估請款日，不必登入，也看不到金額。換新連結後，舊連結立即失效。</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>案件</th><th>工地主任</th><th>連結</th><th></th></tr></thead>
          <tbody>
            {st.data.cases.map((c) => {
              const l = st.data.links.find((x) => x.case_id === c.id)
              const url = l ? `${base()}#/site/${l.token}` : ''
              const subject = encodeURIComponent(`【請款預估回報】${c.name}`)
              const body = encodeURIComponent(`您好，請於每週五前打開以下連結，確認各請款項目的預估請款日：\n${url}\n謝謝！`)
              return (
                <tr key={c.id}>
                  <td className="lead">{c.name}</td>
                  <td className="half" data-l="工地主任">{c.site_manager || <span className="muted">未設定</span>}</td>
                  <td className="half" data-l="連結">{l ? <span className="muted">建立於 {fmtDate(l.created_at.slice(0, 10))}</span> : <span className="muted">尚未建立</span>}</td>
                  <td><div className="inline">
                    {l && <CopyButton text={url} label="複製連結" className="cz-btn cz-btn--sm" />}
                    {l && c.site_email && <a className="cz-btn cz-btn--sm" href={`mailto:${c.site_email}?subject=${subject}&body=${body}`}>寄信</a>}
                    <button type="button" className="cz-btn cz-btn--sm" onClick={() => renew(c, l)}>{l ? '換新連結' : '建立連結'}</button>
                  </div></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {askEl}
    </>
  )
}

async function loadSettings() {
  const { data, error } = await sb.from('settings').select('*')
  if (error) throw error
  return Object.fromEntries(data.map((x) => [x.key, x.value]))
}
function Settings() {
  const [st, reload] = useLoad(loadSettings, [])
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  if (st.loading && !st.data) return <Loading what="設定" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const save = async (key, value) => {
    setErr(''); setOk('')
    const { error } = await sb.from('settings').upsert({ key, value })
    if (error) setErr(errText(error)); else { reload(); setOk(`已儲存：營業額改依「${value}」歸月（${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}）。總覽、週表、月報重新整理後就會用新的依據。`) }
  }
  const basis = st.data.revenue_date_basis || '請款日'
  return (
    <>
      <div className="cz-field w360">
        <label htmlFor="rdb">營業額歸月依據</label>
        <select id="rdb" value={basis} onChange={(e) => save('revenue_date_basis', e.target.value)}>
          <option value="請款日">請款日</option><option value="發票日期">發票日期</option>
        </select>
        <p className="cz-hint">總覽、週表、月報都依這個日期把請款歸到月份。例如 12/31 請款、隔年 1/5 開發票：依請款日算 12 月，依發票日期算隔年 1 月。</p>
      </div>
      <p className="muted">平轉案的機電營業額依哪個金額，在各案件頁的「案件設定」切換。</p>
      {ok && <p className="ok-line" role="status">{ok}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </>
  )
}
