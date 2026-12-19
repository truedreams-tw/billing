import { useEffect, useRef, useState } from 'react'
import { parseDateInput, fmtDate } from './lib.js'

export function Loading({ what }) {
  return <p className="cz-load--wait" role="status">正在載入{what}…</p>
}
export function LoadError({ error, onRetry }) {
  return (
    <div className="cz-load">
      <h2>暫時無法載入</h2>
      <p>{error}</p>
      {onRetry && <button type="button" className="cz-btn cz-btn--primary" onClick={onRetry}>重新載入</button>}
    </div>
  )
}

export function useLoad(fn, deps) {
  const [st, setSt] = useState({ loading: true, error: '', data: null })
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    setSt((s) => ({ ...s, loading: true, error: '' }))
    fn().then((data) => alive && setSt({ loading: false, error: '', data }))
      .catch((e) => alive && setSt({ loading: false, error: e.message === 'abort' ? '連線逾時' : (e.message || String(e)), data: null }))
    return () => { alive = false }
    // eslint-disable-next-line
  }, [...deps, n])
  return [st, () => setN((x) => x + 1)]
}

let idSeq = 0
const newId = () => `f${++idSeq}`

// 日期欄：可直接打 12/6，也可用日期選擇器
export function DateField({ label, value, onChange, hint, required }) {
  const [text, setText] = useState(fmtDate(value))
  const [msg, setMsg] = useState('')
  const [bad, setBad] = useState(false)
  const id = useRef(newId()).current
  const pick = useRef(null)
  useEffect(() => { setText(fmtDate(value)) }, [value])
  const commit = (t) => {
    const r = parseDateInput(t)
    if (r.error) { setBad(true); setMsg(r.error); onChange(undefined); return }
    setBad(false); setMsg(r.warn || '')
    setText(fmtDate(r.date)); onChange(r.date)
  }
  return (
    <div className="cz-field">
      <label htmlFor={id}>{label}{required ? '' : ''}</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <input id={id} value={text} inputMode="numeric" placeholder="例如 12/6" aria-invalid={bad}
          onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget.value) } }} />
        <button type="button" className="cz-btn" style={{ padding: '0 12px' }} aria-label={`${label}：用日曆選`}
          onClick={() => { try { pick.current.showPicker() } catch { pick.current.focus() } }}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true"><rect x="3" y="5" width="18" height="16" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
        </button>
        <input ref={pick} type="date" tabIndex={-1} aria-hidden="true" value={value || ''} style={{ position: 'absolute', opacity: 0, width: 1, height: 1, pointerEvents: 'none' }}
          onChange={(e) => { setBad(false); setMsg(''); onChange(e.target.value || null) }} />
      </div>
      {bad ? <p className="cz-error">{msg}</p> : msg ? <p className="cz-hint">{msg}</p> : hint ? <p className="cz-hint">{hint}</p> : null}
    </div>
  )
}

export function MoneyField({ label, value, onChange, hint, error }) {
  const id = useRef(newId()).current
  const [text, setText] = useState(value ?? '')
  useEffect(() => { setText(value === null || value === undefined ? '' : Number(value).toLocaleString('zh-TW', { maximumFractionDigits: 2 })) }, [value])
  return (
    <div className="cz-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} inputMode="decimal" value={text} aria-invalid={!!error} style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => {
          const t = e.target.value.replace(/[,\s元]/g, '')
          if (t === '') return onChange(null)
          const n = Number(t)
          if (Number.isNaN(n)) { onChange(undefined); return }
          onChange(n)
        }} />
      {error ? <p className="cz-error">{error}</p> : hint ? <p className="cz-hint">{hint}</p> : null}
    </div>
  )
}

export function TextField({ label, value, onChange, multiline, type = 'text', autoComplete, hint }) {
  const id = useRef(newId()).current
  return (
    <div className="cz-field">
      <label htmlFor={id}>{label}</label>
      {multiline
        ? <textarea id={id} value={value || ''} onChange={(e) => onChange(e.target.value)} />
        : <input id={id} type={type} autoComplete={autoComplete} value={value || ''} onChange={(e) => onChange(e.target.value)} />}
      {hint && <p className="cz-hint">{hint}</p>}
    </div>
  )
}

export function Dialog({ title, onClose, children }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="dlg-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}

const TAG = { 未請款: '', 已請款未收: 'cz-tag--warning', 部分收款: 'cz-tag--info', 已收齊: 'cz-tag--done' }
export const StatusTag = ({ s, overdue }) =>
  overdue ? <span className="cz-tag cz-tag--danger">逾期未請</span> : <span className={`cz-tag ${TAG[s] || ''}`}>{s}</span>

const MODES = [
  ['system', '跟隨裝置', <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></>],
  ['light', '淺色', <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>],
  ['dark', '深色', <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />],
]
const Icon = ({ children }) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
function applyTheme(m) {
  const dark = m === 'dark' || (m === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
}
export function ThemeSwitch() {
  const [mode, setMode] = useState(() => { try { return localStorage.getItem('cz-theme') || 'system' } catch { return 'system' } })
  const [open, setOpen] = useState(false)
  useEffect(() => {
    applyTheme(mode)
    if (mode !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const f = () => applyTheme('system')
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [mode])
  const cur = MODES.find((m) => m[0] === mode)
  return (
    <div className="rel">
      <button type="button" className="iconbtn" aria-label={`顯示模式：${cur[1]}`} aria-expanded={open} onClick={() => setOpen(!open)}><Icon>{cur[2]}</Icon></button>
      {open && (
        <div className="pop cz-modes" role="group" aria-label="顯示模式">
          {MODES.map(([k, name, ic]) => (
            <button key={k} type="button" aria-pressed={k === mode} onClick={() => { setMode(k); setOpen(false); try { localStorage.setItem('cz-theme', k) } catch { /* 無法儲存時仍可切換 */ } }}>
              <Icon>{ic}</Icon>{name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
