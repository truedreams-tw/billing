import { useState } from 'react'
import { sb, fetchAll, todayISO, mondayOf, addDays, fmtRange, rocY } from '../lib.js'
import { Dialog, Loading, LoadError, useLoad } from '../ui.jsx'
import { readCases, buildProgress, isDefaultCase } from '../exportData.js'
import { saveProgress } from '../progressXlsx.js'
import { defaultYear } from '../monthly.js'

// 匯出各案進度明細：放在案件頁，登打人員、管理者都能用。讀資料和組檔在 exportData.js，和每週自動寄送共用
const db = { sb, fetchAll }
const loadCases = () => readCases(db)
const GROUPS = [['進行中', isDefaultCase], ['自建、修繕', (c) => !c.closed && c.category !== '一般'], ['已結案', (c) => c.closed]]

export default function ProgressExport({ onClose }) {
  const [st, reload] = useLoad(loadCases, [])
  const [picked, setPicked] = useState(null) // null＝還沒改過，用預設（進行中的一般案件）
  const [notes, setNotes] = useState(false)
  const [week, setWeek] = useState(true)
  const [yearOn, setYearOn] = useState(true) // 登打人員也能附年度月表；報表頁的月報仍只有管理者看得到
  const [year, setYear] = useState(() => defaultYear(todayISO()))
  const thisYear = Number(todayISO().slice(0, 4))
  const mon = mondayOf(todayISO()); const sun = addDays(mon, 6)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cases = st.data || []
  const sel = picked || new Set(cases.filter(GROUPS[0][1]).map((c) => c.id))
  const set = (xs, on) => { const s = new Set(sel); xs.forEach((c) => (on ? s.add(c.id) : s.delete(c.id))); setPicked(s) }
  const go = async () => {
    setBusy(true); setErr('')
    try {
      const today = todayISO()
      saveProgress(await buildProgress(db, { cases: cases.filter((c) => sel.has(c.id)), notes, week, year: yearOn ? year : null, today }), today)
      onClose()
    } catch (e) { setErr(`匯出失敗：${e.message || e}`); setBusy(false) }
  }
  return (
    <Dialog title="匯出各案進度明細" help="progress" err={err} onClose={onClose}
      actions={<>
        <button type="button" className="cz-btn" onClick={onClose}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy || !sel.size} onClick={go}>{busy ? '產生中…' : `匯出 ${sel.size} 案`}</button>
      </>}>
      <p className="muted">給沒有帳號的部門看的 Excel：第一頁是各案進度一覽，之後一案一頁。</p>
      <div className="px-opts">
        <label className="check"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> 含備註</label>
        <label className="check"><input type="checkbox" checked={week} onChange={(e) => setWeek(e.target.checked)} /> 含當週週表（{fmtRange(mon, sun)}）</label>
        <span className="px-year">
          <label className="check"><input type="checkbox" checked={yearOn} onChange={(e) => setYearOn(e.target.checked)} /> 含年度月表</label>
          <select aria-label="月表年度" value={year} disabled={!yearOn} onChange={(e) => setYear(Number(e.target.value))}>
            {[thisYear, thisYear - 1].map((y) => <option key={y} value={y}>{rocY(y)} 年</option>)}
          </select>
        </span>
      </div>
      {notes && <p className="cz-hint cz-hint-warn">備註可能有內部紀錄（例如發票被退、作廢），給其他部門前請先看過。</p>}
      {yearOn && <p className="muted">年度月表列出全公司每月的請款、收款和達成率。不想給對方看，請取消勾選。</p>}
      {week && <p className="muted">週表列出「週表案件與順序」勾選的案件，和下面選的案件無關；逾期原因、平轉金額和年度目標也會一起給對方。</p>}
      {st.loading && !st.data ? <Loading what="案件" /> : st.error ? <LoadError error={st.error} onRetry={reload} /> : GROUPS.map(([t, f]) => {
        const xs = cases.filter(f)
        if (!xs.length) return null
        const all = xs.every((c) => sel.has(c.id))
        return (
          <fieldset key={t} className="px-grp">
            <legend>{t}（{xs.filter((c) => sel.has(c.id)).length}／{xs.length}） <button type="button" className="linkbtn" onClick={() => set(xs, !all)}>{all ? '全部取消' : '全選'}</button></legend>
            {xs.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={sel.has(c.id)} onChange={(e) => set([c], e.target.checked)} /> <span>{c.name} <small className="muted">{c.id}</small></span></label>)}
          </fieldset>
        )
      })}
    </Dialog>
  )
}
