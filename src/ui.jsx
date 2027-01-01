import { statusOf } from './rules.js'
import { useEffect, useRef, useState } from 'react'
import { parseDateInput, fmtDate } from './lib.js'
import { backLink, keep, navKey } from './nav.js'
import { cached, remember, stamp } from './cache.js'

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

// key：有給的話，再次打開時先顯示上次的資料，背後重新讀取
export function useLoad(fn, deps, key) {
  const [st, setSt] = useState(() => ({ loading: true, error: '', data: cached(key) }))
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    setSt((s) => ({ ...s, loading: true, error: '' }))
    const g = stamp()
    fn().then((data) => { remember(key, data, g); if (alive) setSt({ loading: false, error: '', data }) })
      .catch((e) => alive && setSt({ loading: false, error: e.message === 'abort' ? '連線逾時' : (e.message || String(e)), data: null }))
    return () => { alive = false }
    // eslint-disable-next-line
  }, [...deps, n])
  // 先顯示舊資料的期間，畫面下方註明更新中（列印不出現）
  useEffect(() => {
    if (!st.loading || !st.data) return undefined
    const t = setTimeout(() => document.body.classList.add('refreshing'), 300)
    return () => { clearTimeout(t); document.body.classList.remove('refreshing') }
  }, [st.loading, st.data])
  return [st, () => setN((x) => x + 1)]
}

let idSeq = 0
const newId = () => `f${++idSeq}`

// 欄位錯誤：err＝按鈕旁的提示，at＝各欄位的紅字 { 欄位代號: 訊息 }
const NO_ERR = { msg: '', at: {} }
export function useErrs() {
  const [st, setSt] = useState(NO_ERR)
  const setErr = (msg) => setSt(msg ? { msg, at: {} } : NO_ERR)
  // list：[[欄位代號, 訊息], …]，照畫面由上到下排；同一欄只留第一個訊息
  const fail = (list) => {
    const at = {}
    list.forEach(([k, m]) => { if (!at[k]) at[k] = m })
    const more = Object.keys(at).length - 1
    setSt({ msg: list[0][1] + (more > 0 ? `（另有 ${more} 個欄位也要修正）` : ''), at })
  }
  return { err: st.msg, at: st.at, setErr, fail }
}
// 捲到並聚焦第一個紅字欄位
export function jumpToError(root = document) {
  const el = root.querySelector('[aria-invalid="true"], [data-bad="true"] button, .nc-probs.bad')
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.focus({ preventScroll: true })
}

// 日期欄：可直接打 12/6，也可用日期選擇器
export function DateField({ label, value, onChange, hint, required, error }) {
  const [text, setText] = useState(fmtDate(value))
  const [msg, setMsg] = useState('')
  const [bad, setBad] = useState(false)
  const [typing, setTyping] = useState(false) // 開始修改就先收起舊的紅字
  const id = useRef(newId()).current
  const pick = useRef(null)
  // 格式不對時（undefined）保留使用者打的字，才看得到錯在哪
  useEffect(() => { if (value !== undefined) setText(fmtDate(value)) }, [value])
  const commit = (t) => {
    setTyping(false)
    const r = parseDateInput(t)
    if (r.error) { setBad(true); setMsg(r.error); onChange(undefined); return }
    setBad(false); setMsg(r.note || '')
    setText(fmtDate(r.date)); onChange(r.date)
  }
  const openPick = () => { try { pick.current.showPicker() } catch { pick.current.focus() } }
  const shown = typing ? '' : bad ? msg : error
  return (
    <div className="cz-field">
      <label htmlFor={id}>{label}{required ? '' : ''}</label>
      <div className="inline">
        <input id={id} value={text} inputMode="decimal" enterKeyHint="next" placeholder="例如 12/20 或 1220" aria-invalid={!!shown} aria-describedby={shown ? `${id}-e` : undefined}
          onChange={(e) => { setText(e.target.value); setTyping(true) }} onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget.value) } }} />
        {/* iPhone 不接受由程式打開日曆（showPicker 沒反應也不報錯），所以透明的日期欄直接蓋在按鈕上，讓手指點到它本身；鍵盤仍用按鈕 */}
        <span className="cal-wrap">
          <button type="button" className="cz-btn cal-btn" aria-label={`${label}：用日曆選`} onClick={openPick}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true"><rect x="3" y="5" width="18" height="16" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
          </button>
          <input ref={pick} type="date" tabIndex={-1} aria-hidden="true" value={value || ''} className="date-pick" onClick={openPick}
            onChange={(e) => { setBad(false); setMsg(''); setTyping(false); onChange(e.target.value || null) }} />
        </span>
      </div>
      {shown ? <p className="cz-error" id={`${id}-e`}>{shown}</p> : msg && !bad ? <p className="cz-hint cz-hint-warn">{msg}</p> : hint ? <p className="cz-hint">{hint}</p> : null}
    </div>
  )
}

export function MoneyField({ label, value, onChange, hint, error }) {
  const id = useRef(newId()).current
  const [text, setText] = useState(value ?? '')
  const [typing, setTyping] = useState(false)
  useEffect(() => { if (value !== undefined) setText(value === null ? '' : Number(value).toLocaleString('zh-TW', { maximumFractionDigits: 2 })) }, [value])
  const shown = typing ? '' : value === undefined ? '請輸入數字' : error
  return (
    <div className="cz-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} inputMode="numeric" value={text} aria-invalid={!!shown} aria-describedby={shown ? `${id}-e` : undefined} className="money"
        onChange={(e) => { setText(e.target.value); setTyping(true) }}
        onBlur={(e) => {
          setTyping(false)
          const t = e.target.value.replace(/[,\s元]/g, '')
          if (t === '') return onChange(null)
          const n = Number(t)
          if (Number.isNaN(n)) { onChange(undefined); return }
          // 發票、收款金額只到元：有小數就四捨五入
          onChange(Math.round(n))
        }} />
      {shown ? <p className="cz-error" id={`${id}-e`}>{shown}</p> : hint ? <p className="cz-hint">{hint}</p> : null}
    </div>
  )
}

export function TextField({ label, value, onChange, multiline, type = 'text', autoComplete, hint, error, plain, inputRef }) {
  const id = useRef(newId()).current
  return (
    <div className="cz-field">
      <label htmlFor={id}>{label}</label>
      {multiline
        ? <textarea id={id} ref={inputRef} value={value || ''} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} onChange={(e) => onChange(e.target.value)} />
        : <input id={id} ref={inputRef} type={type} autoComplete={autoComplete} value={value || ''} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined}
            {...(plain ? { spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off' } : {})} onChange={(e) => onChange(e.target.value)} />}
      {error ? <p className="cz-error" id={`${id}-e`}>{error}</p> : hint ? <p className="cz-hint">{hint}</p> : null}
    </div>
  )
}

// 登打面板：在輸入框按 Enter 跳到下一格，方便用鍵盤依序登打
function nextOnEnter(e) {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.target.tagName !== 'INPUT') return
  const els = [...e.currentTarget.querySelectorAll('input:not([tabindex="-1"]):not([disabled]), select, textarea')]
  const k = els.indexOf(e.target)
  if (k >= 0 && k < els.length - 1) { e.preventDefault(); els[k + 1].focus() }
}

// 按下按鈕時欄位剛好離開焦點，提示文字出現或消失會讓按鈕位移，瀏覽器就不算點擊；滑鼠沒移動時補上這一下
function keepClick(e) {
  const b = e.target.closest('button')
  if (!b || e.button !== 0) return
  const { clientX: x, clientY: y } = e
  window.addEventListener('mouseup', (u) => {
    if (b.isConnected && !b.contains(u.target) && Math.hypot(u.clientX - x, u.clientY - y) < 5) b.click()
  }, { once: true })
}

// 跳到使用手冊的那一章；開新分頁，正在填的內容才不會不見
export const HelpLink = ({ to }) => <a className="help-link no-print" href={`#/manual?s=${to}`} target="_blank" rel="noreferrer" aria-label="說明（開新分頁）">說明</a>

// 對話框：手機全螢幕、按鈕列固定在底部；點背景不關閉；有修改時關閉前先確認
// err：錯誤提示，固定顯示在按鈕列上方；同時捲到第一個紅字欄位
export function Dialog({ title, onClose, children, actions, dirty, small, side, onEdit, err, help }) {
  const box = useRef(null)
  const closeRef = useRef(onClose)
  const dirtyRef = useRef(dirty)
  closeRef.current = onClose
  dirtyRef.current = dirty
  const [askEl, ask] = useAsk()
  // 錯誤出現時，或錯誤還在又按一次主要按鈕時，都跳到紅字欄位
  const [tries, setTries] = useState(0)
  useEffect(() => { if (err) jumpToError(box.current) }, [err, tries])
  const titleId = useRef(newId()).current
  const requestClose = async () => {
    if (dirtyRef.current && !(await ask({ title: '放棄這次的修改？', body: '剛才填的內容不會儲存。', ok: '放棄修改' }))) return
    closeRef.current()
  }
  const reqRef = useRef(requestClose)
  reqRef.current = requestClose
  useEffect(() => {
    const opener = document.activeElement
    document.body.classList.add('dlg-open')
    const first = box.current?.querySelector('.dlg-body [data-first] input') || box.current?.querySelector('.dlg-body input:not([tabindex="-1"]), .dlg-body select, .dlg-body textarea, .dlg-body button')
    if (first && window.matchMedia('(min-width: 900px)').matches) first.focus()
    else box.current?.focus()
    const k = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.preventDefault(); reqRef.current() } }
    window.addEventListener('keydown', k)
    return () => {
      window.removeEventListener('keydown', k)
      document.body.classList.remove('dlg-open')
      if (opener && opener.focus && document.contains(opener)) opener.focus()
    }
  }, [])
  return (
    <div className={`dlg-back${small ? ' sm' : ''}${side ? ' side' : ''}`}>
      <div className="dlg" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={box} tabIndex={-1}>
        <div className="dlg-hd">
          <h2 id={titleId}>{title}</h2>
          {help && <HelpLink to={help} />}
          <button type="button" className="iconbtn" aria-label="關閉" onClick={requestClose}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="dlg-body" onKeyDown={side ? nextOnEnter : undefined} onInput={onEdit} onClick={onEdit ? (e) => { if (e.target.closest('button:not(.cal-btn), input[type=checkbox], input[type=radio]')) onEdit() } : undefined}>{children}</div>
        {err && <p className="err dlg-err" role="alert">{err}</p>}
        {actions && <div className="cz-actions" onMouseDown={keepClick} onClick={(e) => { if (e.target.closest('.cz-btn--primary')) setTries((n) => n + 1) }}>{typeof actions === 'function' ? actions(requestClose) : actions}</div>}
      </div>
      {askEl}
    </div>
  )
}

// 確認視窗（原生 dialog）：const [askEl, ask] = useAsk(); if (await ask({title, body, ok})) …
export function useAsk() {
  const [st, setSt] = useState(null)
  const ref = useRef(null)
  useEffect(() => { if (st && ref.current && !ref.current.open) ref.current.showModal() }, [st])
  const ask = (o) => new Promise((res) => setSt({ ...o, res }))
  const done = (v) => { if (ref.current?.open) ref.current.close(); st?.res(v); setSt(null) }
  const el = st && (
    <dialog ref={ref} className="ask" aria-labelledby="ask-t" aria-describedby="ask-b" onCancel={(e) => { e.preventDefault(); done(false) }}>
      <h2 id="ask-t">{st.title}</h2>
      <p id="ask-b">{st.body}</p>
      <div className="cz-actions">
        <button type="button" className="cz-btn" onClick={() => done(false)}>{st.cancel || '取消'}</button>
        <button type="button" className={`cz-btn ${st.safe ? 'cz-btn--primary' : 'cz-btn--danger'}`} onClick={() => done(true)}>{st.ok}</button>
      </div>
    </dialog>
  )
  return [el, ask]
}

// 存檔後的提示：固定浮在畫面下方，不管捲到哪裡都看得到。成功 5 秒後消失，失敗要按關閉才會消失
export function Toast({ msg, bad, onClose }) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => { if (!msg || bad) return undefined; const t = setTimeout(() => close.current(), 5000); return () => clearTimeout(t) }, [msg, bad])
  return (
    <div className="toast-at no-print" role={bad ? 'alert' : 'status'}>
      {msg && <div className={`toast${bad ? ' bad' : ''}`}><span>{msg}</span><button type="button" className="linkbtn" onClick={onClose}>關閉</button></div>}
    </div>
  )
}

// 換頁再按上一頁回來時，還原展開、搜尋等狀態
export function useKept(name, init) {
  const k = useRef(navKey()).current
  const [v, set] = useState(() => (keep.has(name) ? keep.get(name) : init))
  useEffect(() => { keep.set(k, name, v) }, [k, name, v])
  return [v, set]
}

// 返回連結：回到來的那一頁，位置和篩選都保留
export function BackLink() {
  const b = useState(backLink)[0]
  const go = (e) => { if (b.back && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); history.back() } }
  return <p className="back no-print"><a href={b.href} onClick={go}>← {b.text}</a></p>
}

// 表格放得下時取消左右捲動框，標題列才能固定在畫面上方；放不下的維持左右捲動
export function useFitTables() {
  const off = useRef(null)
  return useRef((el) => {
    off.current?.(); off.current = null
    if (!el || !window.ResizeObserver) return
    const fit = (x) => x.classList.toggle('fit', x.scrollWidth <= x.clientWidth + 1)
    const ro = new ResizeObserver((es) => es.forEach((e) => fit(e.target.closest('.cz-tablewrap,.rp-wrap'))))
    const seen = new WeakSet()
    const scan = () => el.querySelectorAll('.cz-tablewrap,.rp-wrap').forEach((x) => {
      if (seen.has(x)) return
      seen.add(x); ro.observe(x); if (x.firstElementChild) ro.observe(x.firstElementChild)
    })
    const mo = new MutationObserver(scan)
    mo.observe(el, { childList: true, subtree: true })
    scan()
    off.current = () => { ro.disconnect(); mo.disconnect() }
  }).current
}

// 「更多」：電腦直接把按鈕排開，手機收進選單
export function More({ children }) {
  const [open, setOpen, wrap, btn] = usePopover()
  return (
    <div className="more" ref={wrap}>
      <button type="button" ref={btn} className="cz-btn more-btn" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>更多</button>
      <div className={`more-in${open ? ' open' : ''}`} onClick={() => setOpen(false)}>{children}</div>
    </div>
  )
}

// 上一週／下一週、上個月／下個月：手機只顯示箭頭
export const Step = ({ dir, label, ...p }) => (
  <button type="button" className={`cz-btn step ${dir}`} aria-label={label} {...p}><span className="mob-hide">{label}</span><span className="mob-only" aria-hidden="true">{dir === 'prev' ? '‹' : '›'}</span></button>
)

// 複製按鈕：按下後顯示「已複製」2 秒
export function CopyButton({ text, label = '複製', className = 'cz-btn' }) {
  const [done, setDone] = useState(false)
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 2000); return () => clearTimeout(t) }, [done])
  const copy = async () => {
    try { await navigator.clipboard.writeText(text) } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove()
    }
    setDone(true)
  }
  return <button type="button" className={className} onClick={copy}><span role="status">{done ? '已複製' : label}</span></button>
}

// 頁首：Logo、主選單（手機在底部）、帳號選單、顯示模式
const NAV_ICON = {
  '/': <><path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5" /><path d="M9 15l2 2 4-4" /></>,
  '/cases': <path d="M3 6h7l2 3h9v10H3z" />,
  '/reports': <path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h4" />,
  '/overview': <path d="M4 20h16M7 20v-7M12 20V5M17 20v-10" />,
  '/admin': <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  '/manual': <path d="M12 6c-2-2-5-2-8-2v14c3 0 6 0 8 2 2-2 5-2 8-2V4c-3 0-6 0-8 2zM12 6v14" />,
}
export function AppHeader({ nav = [], cur, user, onLogout, find, name = '請收款系統' }) {
  // 手機底部最多 5 格，多的（手冊）放進「帳號」選單
  const moved = nav.length > 5 ? nav.slice(5) : []
  return (
    <header className="cz-header">
      <a className="hd-brand" href="#/">
        <img src="assets/chenzhen-logo.svg" alt="晨禎營造" width="229" height="32" />
        <span className="hd-name">{name}</span>
      </a>
      {nav.length > 0 && (
        <nav className="hd-nav" aria-label="主選單" style={{ '--nav-n': nav.length - moved.length }}>
          {nav.map(([h, t], i) => <a key={h} className={i >= 5 ? 'mob-hide' : undefined} href={`#${h}`} aria-current={cur === h ? 'page' : undefined}><span className="nav-ic"><Icon>{NAV_ICON[h]}</Icon></span>{t}</a>)}
        </nav>
      )}
      <div className="hdr-right">
        {user && find}
        {user && <AccountMenu user={user} onLogout={onLogout} links={moved} />}
        <ThemeSwitch />
      </div>
    </header>
  )
}

const ROLE_NAME = { admin: '管理者', staff: '登打人員', viewer: '只能查看' }
function AccountMenu({ user, onLogout, links }) {
  const [open, setOpen, wrap, btn] = usePopover()
  return (
    <div className="rel" ref={wrap}>
      <button type="button" ref={btn} className="iconbtn acct-btn" aria-label="帳號" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></Icon><span className="mob-hide">帳號</span></button>
      {open && (
        <div className="pop acct-menu">
          <p>{user.name}<br /><span className="muted">{user.username}・{ROLE_NAME[user.role] || user.role}</span></p>
          {links.map(([h, t]) => <a key={h} className="mob-only" href={`#${h}`} onClick={() => setOpen(false)}>{t}</a>)}
          <button type="button" className="linkbtn" onClick={onLogout}>登出</button>
        </div>
      )}
    </div>
  )
}

// 彈出選單：點外面或按 Esc 關閉，關閉後焦點回到按鈕
export function usePopover() {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const btn = useRef(null)
  useEffect(() => {
    if (!open) return
    const down = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false) }
    const key = (e) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [open])
  return [open, setOpen, wrap, btn]
}

const TAG = { 未請款: '', 已請款未收: 'cz-tag--info', 部分收款: 'cz-tag--info', 已收齊: 'cz-tag--done', 排除追蹤: 'cz-tag--muted' }
// 項目狀態標籤：一律「顏色＋文字」，逾期會寫出天數
export const ItemStatus = ({ i, today }) => {
  const s = statusOf(i, today)
  return <span className={`cz-tag${s.k ? ` cz-tag--${s.k}` : ''}`}>{s.t}</span>
}
export const StatusTag = ({ s, overdue }) =>
  overdue ? <span className="cz-tag cz-tag--danger">逾期未請</span> : <span className={`cz-tag ${TAG[s] || ''}`}>{s}</span>

const MODES = [
  ['system', '跟隨裝置', <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></>],
  ['light', '淺色', <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>],
  ['dark', '深色', <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />],
]
export const Icon = ({ children }) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
function applyTheme(m) {
  const dark = m === 'dark' || (m === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
}
export function ThemeSwitch() {
  const [mode, setMode] = useState(() => { try { return localStorage.getItem('cz-theme') || 'system' } catch { return 'system' } })
  const [open, setOpen, wrap, btn] = usePopover()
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
    <div className="rel" ref={wrap}>
      <button type="button" ref={btn} className="iconbtn" aria-label={`顯示模式：${cur[1]}`} aria-expanded={open} onClick={() => setOpen(!open)}><Icon>{cur[2]}</Icon></button>
      {open && (
        <div className="pop cz-modes" role="group" aria-label="顯示模式">
          {MODES.map(([k, name, ic]) => (
            <button key={k} type="button" aria-pressed={k === mode} onClick={() => { setMode(k); setOpen(false); btn.current?.focus(); try { localStorage.setItem('cz-theme', k) } catch { /* 無法儲存時仍可切換 */ } }}>
              <Icon>{ic}</Icon>{name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// 頁面標題：設定瀏覽器分頁標題；換頁後把焦點移到標題，螢幕閱讀器會念出新頁名
// help：使用手冊的章節代號，標題旁會多一個「說明」
export function H1({ doc, help, children }) {
  const ref = useRef(null)
  useEffect(() => {
    document.title = `${doc}｜${location.hash.startsWith('#/site/') ? '工地請款回報' : '請收款系統'}｜晨禎營造`
    if (window.__czNavigated) ref.current?.focus({ preventScroll: true })
  }, [doc])
  const h = <h1 ref={ref} tabIndex={-1}>{children}</h1>
  return help ? <div className="h1-row">{h}<HelpLink to={help} /></div> : h
}
