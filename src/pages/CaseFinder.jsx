import { useEffect, useRef, useState } from 'react'
import { sb } from '../lib.js'
import { Icon } from '../ui.jsx'
import { findCases, itemWords, pickItems, ITEM_MAX } from '../findCases.js'
import { recentCases } from './recent.js'

// 頂部搜尋：打案名、案號或項目名稱，直接跳到那一案或那一個項目。寬螢幕是輸入框，其他是放大鏡；電腦可按「/」
export default function CaseFinder() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [cases, setCases] = useState(null)
  const [err, setErr] = useState('')
  const [items, setItems] = useState({ q: '', rows: [] })
  const [inCase, setInCase] = useState(null) // 點了某一案的「幾筆」，只看那一案的項目
  const [at, setAt] = useState(0)
  const wrap = useRef(null)
  const input = useRef(null)
  const show = () => {
    if (open) return
    setOpen(true); setErr('')
    sb.from('cases').select('id,name,company,closed,old_ids').order('sort').order('id')
      .then(({ data, error }) => { if (error) setErr('讀不到案件，請關閉後再試一次'); else setCases(data) })
  }
  const close = () => { setOpen(false); setQ(''); setAt(0); setInCase(null) }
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
  // 停下來再查項目，避免每打一個字就查一次
  useEffect(() => {
    const words = itemWords(q)
    if (!open || !words.length) return undefined
    let off = false
    const t = setTimeout(async () => {
      let r = sb.from('v_items').select('id,case_id,case_name,unit,name,bill_date,closed').eq('pz_shadow', false)
      for (const w of words) r = r.or(`name.ilike."%${w}%",case_name.ilike."%${w}%"`)
      const { data, error } = await r.order('closed').order('bill_date', { nullsFirst: true }).order('id').limit(ITEM_MAX)
      if (!off) setItems({ q, rows: error ? [] : data, err: !!error })
    }, 250)
    return () => { off = true; clearTimeout(t) }
  }, [q, open])
  const seek = typed && itemWords(q).length > 0
  const ready = items.q === q
  const hit = seek && ready ? pickItems(items.rows, itemWords(q), inCase?.group) : {}
  const its = hit.items || hit.groups || []
  const found = !cases || inCase ? [] : typed ? findCases(cases, q) : recentCases().map((id) => cases.find((c) => c.id === id)).filter(Boolean)
  const list = [...found, ...its]
  const go = (c) => {
    if (c.group && !c.one) { setInCase(c); setAt(0); return }
    if (c.one) c = c.one
    close(); input.current?.blur()
    location.hash = c.case_id ? `#/case/${encodeURIComponent(c.case_id)}?item=${c.id}${c.unit === '機電' ? '&u=機電' : ''}` : `#/case/${encodeURIComponent(c.id)}`
  }
  const onKey = (e) => {
    if (e.nativeEvent.isComposing) return // 注音選字時的 Enter 不算
    if (e.key === 'Escape') { close(); input.current?.blur() }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.length) setAt((at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length) }
    else if (e.key === 'Enter' && list[at]) { e.preventDefault(); go(list[at]) }
  }
  return (
    <div className={`find${open ? ' open' : ''}`} ref={wrap} onBlur={(e) => { if (e.relatedTarget && !wrap.current.contains(e.relatedTarget)) close() }}>
      <button type="button" className="iconbtn find-btn" aria-label="找案件、項目" aria-expanded={open} onClick={() => (open ? close() : show())}>
        <Icon><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></Icon>
      </button>
      <div className="find-box">
        <span className="find-ic"><Icon><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></Icon></span>
        <input ref={input} type="search" role="combobox" aria-label="找案件、項目" aria-expanded={open} aria-controls="find-list" aria-activedescendant={open && list[at] ? `find-${at}` : undefined}
          placeholder={window.matchMedia('(min-width: 1200px)').matches ? '找案件、項目（按 / ）' : '輸入案名、案號或項目'} autoComplete="off" spellCheck={false} value={q} onFocus={show} onKeyDown={onKey} onChange={(e) => { setQ(e.target.value); setAt(0); setInCase(null) }} />
        {open && (
          <div className="find-pop">
            {err ? <p className="err">{err}</p> : !cases ? <p className="muted">讀取案件中…</p>
              : list.length === 0 ? <p className="muted">{!typed ? '輸入案名、案號或項目' : seek && !ready ? '搜尋中…' : '找不到符合的案件或項目'}</p> : <>
                {!typed && <p className="muted">最近看過</p>}
                {inCase && <p><button type="button" className="linkbtn" onPointerDown={(e) => e.preventDefault()} onClick={() => { setInCase(null); setAt(0); input.current?.focus() }}>← 其他案件</button></p>}
                <ul id="find-list" role="listbox" aria-label="案件與項目">
                  {list.map((c, i) => (
                    <li key={c.group ? `g${c.group}` : c.case_id ? `i${c.id}` : c.id} className={i === found.length && i > 0 ? 'sep' : undefined} id={`find-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => go(c)}>
                      <b>{c.name}</b><span className="muted">{c.group ? `符合的項目 ${c.n} 筆・${c.unbilled ? `未請款 ${c.unbilled} 筆` : '都已請款'}` : c.case_id ? `${c.case_name}・${c.unit}・${c.bill_date ? '已請款' : '未請款'}` : `${c.id}・${c.company}`}{c.closed ? '・已結案' : ''}</span>
                    </li>))}
                </ul>
                {seek && !ready && <p className="muted">搜尋項目中…</p>}
                {(hit.more > 0 || items.rows.length === ITEM_MAX) && ready && <p className="muted">{hit.groups && hit.more > 0 ? `還有 ${hit.more} 案沒列出。` : '還有沒列出的項目。'}加打案名會更準，例如「案名 屋頂」</p>}
                {seek && ready && items.err && <p className="err">讀不到項目，請再試一次</p>}</>}
          </div>)}
      </div>
    </div>
  )
}
