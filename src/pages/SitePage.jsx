import { useRef, useState } from 'react'
import { sb, errText, fmtDate, todayISO } from '../lib.js'
import { Loading, LoadError, useLoad, DateField, TextField, AppHeader, Dialog, H1, useErrs } from '../ui.jsx'

async function load(token) {
  const { data, error } = await sb.rpc('site_items', { p_token: token })
  if (error) throw error
  return data
}

const CHOICES = { 照預估: '照預估日期', 改日期: '日期要改', 可請款: '已完成，可以請款' }

function Item({ it, token, needName, sent, onSent }) {
  const [status, setStatus] = useState('')
  const [date, setDate] = useState(null)
  const [reason, setReason] = useState('')
  const { err, at, setErr, fail } = useErrs()
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const send = async () => {
    setErr('')
    if (!status) return setErr('請選擇一個狀況')
    if (date === undefined && status !== '照預估') return fail([['date', '日期格式不正確']])
    if (status === '改日期' && !date) return fail([['date', '請填預估請款日']])
    const name = await needName()
    if (!name) return
    setBusy(true)
    const { error } = await sb.rpc('site_report', { p_token: token, p_item: it.item_id, p_status: status, p_date: status === '照預估' ? null : date, p_reason: reason || null, p_name: name })
    setBusy(false)
    if (error) setErr(`沒有送出：${errText(error)}。剛填的內容還在，請再按一次「送出」。`)
    else {
      const t = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
      onSent(`${status === '照預估' ? '照原預估' : `${CHOICES[status]}${date ? ` ${fmtDate(date)}` : ''}`}（${t} 送出）`); setEditing(false)
    }
  }
  const overdue = it.forecast_date && it.forecast_date < todayISO()
  const opts = it.forecast_date ? ['照預估', '改日期', '可請款'] : ['改日期', '可請款']
  const title = `${it.unit}｜${it.item_name}`
  if (sent && !editing) {
    return (
      <div className="site-done">
        <span><b>{title}</b><br /><span className="ok" role="status">✓ 已回報：{sent}</span></span>
        <button type="button" className="cz-btn cz-btn--sm" onClick={() => setEditing(true)}>修改</button>
      </div>
    )
  }
  return (
    <div className="site-item" onInput={() => setErr('')} onClick={(e) => { if (e.target.closest('.choice button')) setErr('') }}>
      <h3 className="mt0">{title}</h3>
      <p className="muted">{it.block_title}・目前預估請款日：{it.forecast_date ? fmtDate(it.forecast_date) : '未填'}{overdue && <> <span className="cz-tag cz-tag--danger">已過預估日</span></>}</p>
      <div className="choice" role="group" aria-label={`${title}的目前狀況`}>
        {opts.map((k) => (
          <button key={k} type="button" className="cz-btn" aria-pressed={status === k}
            onClick={() => { setStatus(k); if (k === '可請款') setDate(todayISO()); if (k === '改日期') setDate(null) }}>
            {k === '改日期' && !it.forecast_date ? '填寫預估日期' : CHOICES[k]}
          </button>
        ))}
      </div>
      {status === '改日期' && <DateField label="預估請款日" value={date} onChange={setDate} error={at.date} />}
      {status === '可請款' && <DateField label="完成日期" value={date} onChange={setDate} error={at.date} />}
      {status && status !== '照預估' && <TextField label="原因或說明（選填）" value={reason} onChange={setReason} />}
      {err && !at.date && <p className="err" role="alert">{err}</p>}
      {status && <div className="cz-actions"><button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={send}>{busy ? '送出中…' : '送出'}</button></div>}
    </div>
  )
}

export default function SitePage({ token }) {
  const [st, reload] = useLoad(() => load(token), [token])
  const [name, setName] = useState(() => { try { return localStorage.getItem('site-name') || '' } catch { return '' } })
  const [sent, setSent] = useState({})
  const [asking, setAsking] = useState(false)
  const [draft, setDraft] = useState('')
  const waiter = useRef(null)
  const keepName = (v) => { setName(v); try { localStorage.setItem('site-name', v) } catch { /* 無法記住時不影響回報 */ } }
  // 第一次送出時才問姓名，之後記住
  const needName = () => {
    if (name.trim()) return Promise.resolve(name.trim())
    setDraft(''); setAsking(true)
    return new Promise((res) => { waiter.current = res })
  }
  const finishAsk = (v) => { setAsking(false); if (v) keepName(v); waiter.current?.(v || null); waiter.current = null }
  const changeName = () => { setDraft(name); setAsking(true); waiter.current = null }

  let body
  if (st.loading && !st.data) body = <Loading what="請款項目" />
  else if (st.error) body = <LoadError error={st.error} onRetry={reload} />
  else if (!st.data.length) body = <p>這個連結已失效，或這個工地目前沒有待請款的項目。若有疑問請聯絡管理者。</p>
  else {
    const n = Object.keys(sent).length
    const items = [...st.data].sort((a, b) => (sent[a.item_id] ? 1 : 0) - (sent[b.item_id] ? 1 : 0))
    body = (
      <>
        <H1 doc={st.data[0].case_name}>{st.data[0].case_name}：請款預估回報</H1>
        <p>以下是還沒請款的項目。請逐項選一個狀況後按「送出」。</p>
        <div className="site-bar">
          <span role="status">已回報 <b>{n}／{st.data.length}</b> 項</span>
          <span>{name ? <>回報人：{name}　<button type="button" className="linkbtn" onClick={changeName}>更改</button></> : <span className="muted">第一次送出時會請您填姓名</span>}</span>
        </div>
        {items.map((it) => <Item key={it.item_id} it={it} token={token} needName={needName} sent={sent[it.item_id]}
          onSent={(t) => setSent((x) => ({ ...x, [it.item_id]: t }))} />)}
      </>
    )
  }
  return (
    <>
      <AppHeader name="工地請款回報" />
      <main className="wrap mid">{body}</main>
      {asking && (
        <Dialog small title="請填寫回報人姓名" onClose={() => finishAsk(null)}
          actions={<>
            <button type="button" className="cz-btn" onClick={() => finishAsk(null)}>取消</button>
            <button type="button" className="cz-btn cz-btn--primary" disabled={!draft.trim()} onClick={() => finishAsk(draft.trim())}>確定</button>
          </>}>
          <p>只要填一次，這台手機之後會記住。</p>
          <TextField label="姓名" value={draft} onChange={setDraft} autoComplete="name" />
        </Dialog>
      )}
    </>
  )
}
