import { useState } from 'react'
import { sb, fetchAll, todayISO } from '../lib.js'
import { Dialog, Loading, LoadError, useLoad } from '../ui.jsx'
import { progressCases, byCaseNo } from '../progress.js'
import { downloadProgress } from '../progressXlsx.js'

// 匯出各案進度明細：案件頁（登打人員、管理者）與總覽頁共用
async function loadCases() {
  const { data, error } = await sb.from('cases').select('id,name,mode,category,closed,has_prepay').order('id')
  if (error) throw error
  return data.sort(byCaseNo)
}
// 按下匯出才讀明細，拿到的一定是當下最新資料
async function loadDetail() {
  const [{ data: blocks, error }, items] = await Promise.all([
    sb.from('blocks').select('id,case_id,seq,title,unit,kind,contract_amount').order('id'),
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,block_id,seq,code,name,ratio,calc_amount,invoice_amount,prepay_deduct,retention_deduct,bill_date,expected_receipt_date,latest_receipt_date,received,last_receipt_date,note,void_kind')
      .order('id')),
  ])
  if (error) throw error
  return { blocks, items }
}
const GROUPS = [['進行中', (c) => !c.closed && c.category === '一般'], ['自建、修繕', (c) => !c.closed && c.category !== '一般'], ['已結案', (c) => c.closed]]

export function ProgressExportButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="cz-btn" onClick={() => setOpen(true)}>匯出各案進度明細</button>
      {open && <ProgressExport onClose={() => setOpen(false)} />}
    </>
  )
}

function ProgressExport({ onClose }) {
  const [st, reload] = useLoad(loadCases, [])
  const [picked, setPicked] = useState(null) // null＝還沒改過，用預設（進行中的一般案件）
  const [amounts, setAmounts] = useState(true)
  const [notes, setNotes] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cases = st.data || []
  const sel = picked || new Set(cases.filter(GROUPS[0][1]).map((c) => c.id))
  const set = (xs, on) => { const s = new Set(sel); xs.forEach((c) => (on ? s.add(c.id) : s.delete(c.id))); setPicked(s) }
  const go = async () => {
    setBusy(true); setErr('')
    try {
      const list = progressCases({ cases: cases.filter((c) => sel.has(c.id)), ...(await loadDetail()), amounts, notes })
      await downloadProgress({ list, amounts, notes, today: todayISO() })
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
        <label className="check"><input type="checkbox" checked={amounts} onChange={(e) => setAmounts(e.target.checked)} /> 含金額</label>
        <label className="check"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> 含備註</label>
      </div>
      {notes && <p className="cz-hint cz-hint-warn">備註可能有內部紀錄（例如發票被退、作廢），給其他部門前請先看過。</p>}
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
