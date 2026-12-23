import { useState } from 'react'
import { sb, money, pgText } from '../lib.js'
import { Dialog, useAsk } from '../ui.jsx'
import { entryItems } from '../pz.js'
import { isOpenAR, isUnbilled, planDate, openAmount } from '../rules.js'

// 週表案件勾選與順序（管理者）：勾選只影響週表明細列；順序套用到週表與月報；統計照全部計
export default function WeeklyCasesDialog({ cases, items, in4w, onClose, onSaved }) {
  const open0 = cases.filter((c) => !c.closed)
  const [list, setList] = useState(() => open0.map((c) => ({ ...c, on: c.in_weekly !== false })))
  const [drag, setDrag] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [askEl, ask] = useAsk()
  const dirty = list.some((c, k) => c.on !== (open0[k].in_weekly !== false) || c.id !== open0[k].id)

  const move = (from, to) => {
    if (to < 0 || to >= list.length || from === to) return
    setList((xs) => { const ys = [...xs]; const [x] = ys.splice(from, 1); ys.splice(to, 0, x); return ys })
  }
  const toggle = async (k) => {
    const c = list[k]
    if (c.on) {
      // 取消勾選前提醒：還有已請未收，或所選週到未來四週內預估要請
      const its = items.filter((i) => i.case_id === c.id)
      const ar = entryItems(its).filter(isOpenAR) // 未收用發票金額；預估請款跟週表一致用平轉
      const due = its.filter((i) => isUnbilled(i) && planDate(i) && planDate(i) <= in4w)
      if (ar.length || due.length) {
        const parts = []
        if (ar.length) parts.push(`已請款未收 ${ar.length} 筆，共 ${money(ar.reduce((s, i) => s + openAmount(i), 0))} 元`)
        if (due.length) parts.push(`預估在所選週後四週內（含逾期）要請款 ${due.length} 筆，共 ${money(due.reduce((s, i) => s + Number(i.calc_amount || 0), 0))} 元`)
        const ok = await ask({ title: `「${c.name}」還有要追的款項`, body: `${parts.join('；')}。取消後這些明細不會出現在週表，統計與月報仍會計入。確定取消勾選？`, ok: '取消勾選' })
        if (!ok) return
      }
    }
    setList((xs) => xs.map((x, j) => (j === k ? { ...x, on: !x.on } : x)))
  }
  const save = async () => {
    setBusy(true); setErr('')
    const changed = list.map((c, k) => ({ c, k })).filter(({ c, k }) => c.sort !== k + 1 || (c.in_weekly !== false) !== c.on)
    const res = await Promise.all(changed.map(({ c, k }) => sb.from('cases').update({ sort: k + 1, in_weekly: c.on }).eq('id', c.id)))
    setBusy(false)
    const bad = res.find((r) => r.error)
    if (bad) setErr(`有 ${res.filter((r) => r.error).length} 案沒有存成功：${pgText(bad.error)}。請重新整理後再試一次。`)
    else onSaved()
  }
  const on = list.filter((c) => c.on).length
  // 每案會出現在週表的哪一張（土建／機電）：平轉案未採用的那組與「其它」不算
  const unitsOf = (id) => ['土建', '機電'].filter((u) => items.some((i) => i.case_id === id && i.unit === u && !i.pz_shadow && i.block_kind !== '其它' && i.block_counts_revenue !== false))
  return (
    <Dialog onEdit={() => setErr('')} title="週表案件與順序" onClose={onClose} dirty={dirty}
      actions={(close) => <>
        <button type="button" className="cz-btn" onClick={close}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy || !dirty} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>
      </>}>
      <p className="muted">勾選要列在週表明細的案件（{on}／{list.length}），用上移、下移{window.matchMedia('(pointer: fine)').matches ? '或拖拉' : ''}調整順序；案名下方標示這案出現在週表的土建表、機電表或兩張都有。順序同時套用到週表與月報；月報明細一律全列，下方統計、總覽、待辦都不受勾選影響；已結案的案件不會列入。所有人共用這個設定。</p>
      <ol className="wkc">
        {list.map((c, k) => (
          <li key={c.id} draggable onDragStart={() => setDrag(k)} onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); if (drag != null) move(drag, k); setDrag(null) }} className={drag === k ? 'dragging' : ''}>
            <label className="wkc-name"><input type="checkbox" checked={c.on} onChange={() => toggle(k)} />
              <span className="wkc-t"><span>{k + 1}. {c.name}</span>
                <span className="wkc-tags">{unitsOf(c.id).map((u) => <span key={u} className={`cz-tag ${u === '土建' ? 'cz-tag--info' : 'cz-tag--done'}`}>{u}</span>)}{c.category !== '一般' && <span className="cz-tag">{c.category}</span>}</span></span></label>
            <span className="wkc-btns">
              <button type="button" className="cz-btn cz-btn--sm" aria-label={`${c.name} 上移`} disabled={k === 0} onClick={() => move(k, k - 1)}>上移</button>
              <button type="button" className="cz-btn cz-btn--sm" aria-label={`${c.name} 下移`} disabled={k === list.length - 1} onClick={() => move(k, k + 1)}>下移</button>
            </span>
          </li>
        ))}
      </ol>
      {err && <p className="err" role="alert">{err}</p>}
      {askEl}
    </Dialog>
  )
}
