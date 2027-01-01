import { useEffect, useRef, useState } from 'react'
import { sb } from '../lib.js'
import { Icon } from '../ui.jsx'
import { findCases } from '../findCases.js'
import { recentCases } from './recent.js'

// 頂部找案件：打案名或案號直接跳到那一案。寬螢幕是輸入框，其他是放大鏡；電腦可按「/」
export default function CaseFinder() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [cases, setCases] = useState(null)
  const [err, setErr] = useState('')
  const [at, setAt] = useState(0)
  const wrap = useRef(null)
  const input = useRef(null)
  const show = () => {
    if (open) return
    setOpen(true); setErr('')
    sb.from('cases').select('id,name,company,closed,old_ids').order('sort').order('id')
      .then(({ data, error }) => { if (error) setErr('讀不到案件，請關閉後再試一次'); else setCases(data) })
  }
  const close = () => { setOpen(false); setQ(''); setAt(0) }
  useEffect(() => { if (open) input.current?.focus() }, [open])
  useEffect(() => {
    const k = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      if (e.target.closest?.('input,textarea,select,[contenteditable]') || document.body.classList.contains('dlg-open')) return
      e.preventDefault(); show()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  useEffect(() => {
    if (!open) return undefined
    const down = (e) => { if (!wrap.current?.contains(e.target)) close() }
    document.addEventListener('pointerdown', down)
    return () => document.removeEventListener('pointerdown', down)
  }, [open])
  const typed = q.trim() !== ''
  const list = !cases ? [] : typed ? findCases(cases, q) : recentCases().map((id) => cases.find((c) => c.id === id)).filter(Boolean)
  const go = (c) => { close(); input.current?.blur(); location.hash = `#/case/${encodeURIComponent(c.id)}` }
  const onKey = (e) => {
    if (e.nativeEvent.isComposing) return // 注音選字時的 Enter 不算
    if (e.key === 'Escape') { close(); input.current?.blur() }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.length) setAt((at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length) }
    else if (e.key === 'Enter' && list[at]) { e.preventDefault(); go(list[at]) }
  }
  return (
    <div className={`find${open ? ' open' : ''}`} ref={wrap} onBlur={(e) => { if (e.relatedTarget && !wrap.current.contains(e.relatedTarget)) close() }}>
      <button type="button" className="iconbtn find-btn" aria-label="找案件" aria-expanded={open} onClick={() => (open ? close() : show())}>
        <Icon><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></Icon>
      </button>
      <div className="find-box">
        <span className="find-ic"><Icon><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></Icon></span>
        <input ref={input} type="search" role="combobox" aria-label="找案件" aria-expanded={open} aria-controls="find-list" aria-activedescendant={open && list[at] ? `find-${at}` : undefined}
          placeholder={window.matchMedia('(min-width: 1200px)').matches ? '找案件（按 / ）' : '輸入案名或案號'} autoComplete="off" spellCheck={false} value={q} onFocus={show} onKeyDown={onKey} onChange={(e) => { setQ(e.target.value); setAt(0) }} />
        {open && (
          <div className="find-pop">
            {err ? <p className="err">{err}</p> : !cases ? <p className="muted">讀取案件中…</p>
              : list.length === 0 ? <p className="muted">{typed ? '找不到符合的案件' : '輸入案名或案號'}</p> : <>
                {!typed && <p className="muted">最近看過</p>}
                <ul id="find-list" role="listbox" aria-label="案件">
                  {list.map((c, i) => (
                    <li key={c.id} id={`find-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => go(c)}>
                      <b>{c.name}</b><span className="muted">{c.id}・{c.company}{c.closed ? '・已結案' : ''}</span>
                    </li>))}
                </ul></>}
          </div>)}
      </div>
    </div>
  )
}
