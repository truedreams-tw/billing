import { useState } from 'react'
import { sb, errText, fmtDate, todayISO } from '../lib.js'
import { Loading, LoadError, useLoad, DateField, TextField, ThemeSwitch } from '../ui.jsx'

async function load(token) {
  const { data, error } = await sb.rpc('site_items', { p_token: token })
  if (error) throw error
  return data
}

function Item({ it, token, name, onDone }) {
  const [status, setStatus] = useState('')
  const [date, setDate] = useState(null)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState('')
  const send = async () => {
    setErr('')
    if (!name.trim()) return setErr('請先在最上面填寫您的姓名')
    if (!status) return setErr('請選擇一個狀況')
    if (status === '改日期' && !date) return setErr('請填新的預估日期')
    setBusy(true)
    const { error } = await sb.rpc('site_report', { p_token: token, p_item: it.item_id, p_status: status, p_date: status === '照預估' ? null : date, p_reason: reason || null, p_name: name })
    setBusy(false)
    if (error) setErr(errText(error)); else { setSent(status === '照預估' ? '已回報：照原預估' : `已回報：${status}${date ? ` ${fmtDate(date)}` : ''}`); onDone() }
  }
  const overdue = it.forecast_date && it.forecast_date < todayISO()
  return (
    <div className="site-item">
      <h3 style={{ marginTop: 0 }}>{it.unit}｜{it.item_name}</h3>
      <p className="muted">{it.block_title}・目前預估請款日：{it.forecast_date ? fmtDate(it.forecast_date) : '未填'}{overdue && <span className="cz-tag cz-tag--danger" style={{ marginLeft: 8 }}>已過預估日</span>}</p>
      {sent ? <p className="ok">{sent}</p> : (
        <>
          <div className="seg" role="group" aria-label="目前狀況">
            {(it.forecast_date ? [['照預估', '照預估日期'], ['改日期', '日期要改'], ['可請款', '已完成，可以請款']] : [['改日期', '填寫預估日期'], ['可請款', '已完成，可以請款']]).map(([k, t]) => (
              <button key={k} type="button" className="cz-btn" aria-pressed={status === k} onClick={() => { setStatus(k); if (k === '可請款') setDate(todayISO()) }}>{t}</button>
            ))}
          </div>
          {status === '改日期' && <DateField label="預估請款日" value={date} onChange={setDate} />}
          {status === '可請款' && <DateField label="完成日期" value={date} onChange={setDate} />}
          {status && status !== '照預估' && <TextField label="原因或說明（選填）" value={reason} onChange={setReason} />}
          {err && <p className="err" role="alert">{err}</p>}
          {status && <div className="cz-actions"><button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={send}>{busy ? '送出中…' : '送出'}</button></div>}
        </>
      )}
    </div>
  )
}

export default function SitePage({ token }) {
  const [st, reload] = useLoad(() => load(token), [token])
  const [name, setName] = useState(() => { try { return localStorage.getItem('site-name') || '' } catch { return '' } })
  const keepName = (v) => { setName(v); try { localStorage.setItem('site-name', v) } catch { /* 無法記住時不影響回報 */ } }
  const [count, setCount] = useState(0)
  let body
  if (st.loading && !st.data) body = <Loading what="請款項目" />
  else if (st.error) body = <LoadError error={st.error} onRetry={reload} />
  else if (!st.data.length) body = <p>這個連結已失效，或這個工地目前沒有待請款的項目。若有疑問請聯絡管理者。</p>
  else body = (
    <>
      <h1>{st.data[0].case_name}：請款預估回報</h1>
      <p>以下是還沒請款的項目。請逐項確認預估請款日，每項選一個狀況後按「送出」。</p>
      <div style={{ maxWidth: 360 }}><TextField label="回報人姓名（必填）" value={name} onChange={keepName} /></div>
      {count > 0 && <p className="ok">本次已回報 {count} 項，謝謝！</p>}
      {st.data.map((it) => <Item key={it.item_id} it={it} token={token} name={name} onDone={() => setCount((n) => n + 1)} />)}
    </>
  )
  return (
    <>
      <header className="cz-header"><span className="brand">晨禎營造｜工地請款回報</span><div className="hdr-right" style={{ marginLeft: 'auto' }}><ThemeSwitch /></div></header>
      <main className="wrap" style={{ maxWidth: 760 }}>{body}</main>
    </>
  )
}
