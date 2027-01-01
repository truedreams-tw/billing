import { useState } from 'react'
import { money, fmtDate } from '../lib.js'
import { H1 } from '../ui.jsx'
import { meetings, reportRows, reportTotals } from '../track.js'
import { HEAD, DATE_HEAD, DAYS_NOTE, downloadTrack } from '../trackXlsx.js'

// 給老闆看的業主請款追蹤表：畫面與 Excel 同一份資料
export default function TrackReport({ loading, rows, items, alerts, receipts, today, onBack }) {
  const [side, setSide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const meeting = meetings(today).next
  const list = reportRows(rows, today, side)
  const totals = reportTotals(rows, items, receipts, today, side)
  const on = alerts.filter((a) => a.on)
  const exportX = async () => {
    setBusy(true); setErr('')
    try { await downloadTrack({ alerts: on, rows: list, totals, meeting, today, side }) } catch (e) { setErr(`匯出失敗：${e.message || e}`) } finally { setBusy(false) }
  }
  return (
    <>
      <p><button type="button" className="linkbtn" onClick={onBack}>‹ 回到每週追蹤</button></p>
      <H1 help="m-report" doc="業主請款追蹤表">業主請款追蹤表</H1>
      <div className="filters">
        <label className="check"><input type="checkbox" checked={side} onChange={(e) => setSide(e.target.checked)} /> 顯示自建案、修繕、其它區塊</label>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy || loading} onClick={exportX}>{busy ? '產生中…' : '匯出 Excel'}</button>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {on.length < alerts.length && <p className="cz-hint cz-hint-warn">本週異常有 {alerts.length} 列，已列入 {on.length} 列。要列入的請管理者回每週追蹤勾選。</p>}
      <div className="paper">
        <div className="rp-hd">晨禎營造股份有限公司-業主請款追蹤表</div>
        <p className="muted">工務會議 {fmtDate(meeting)}（四）。資料截至 {fmtDate(today)}。粗體＝上次會議後有變動，灰底＝日期已過、待工地更新日期。金額含稅{side ? '' : '，不含自建案、修繕、其它區塊'}。</p>
        <div className="rp-k">{totals.map((k) => <span key={k.t} className={k.red ? 'red' : ''}>{k.t} <b>{k.n} 筆　{money(k.amt)}</b></span>)}</div>
        <h2>本週異常（工管提報）</h2>
        <div className="rp-wrap"><table className="rp"><thead><tr>{['工地別', '項目', '金額', '異常', '天數', '負責人', '原因/處理情形', DATE_HEAD].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{on.map((a) => <tr key={`${a.kind}${a.case_id}${a.item_id}`}><td className="c case">{a.case_name}</td><td className="nm">{a.name}</td><td className="r">{money(a.amt)}</td><td className="c red" data-l="異常"><b>{a.kind}</b></td><td className="c red" data-l="天數">{a.days}</td><td className="c" data-l="負責人">{a.owner}</td><td className="note" data-l="原因/處理情形">{a.reason}</td><td className="c" data-l="預計請款／收款日">{a.date ? fmtDate(a.date) : a.when}</td></tr>)}
            {!on.length && <tr><td colSpan={8}>{alerts.length ? '還沒有列入的異常' : '本週沒有異常'}</td></tr>}</tbody></table></div>
        <p className="muted">{DAYS_NOTE}</p>
        <h2>請款明細</h2>
        <div className="rp-wrap"><table className="rp"><thead><tr>{HEAD.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{list.map((r, k) => (
            <tr key={k} className={`${r.bold ? 'b' : ''}${r.grey ? ' w' : ''}`}>
              <td className="c case">{k && list[k - 1].case_id === r.case_id ? '' : r.case_name}</td><td className="nm">{r.name}</td><td className="r">{money(r.amt)}</td>
              <td className="c" data-l="內控預定">{fmtDate(r.forecast)}</td><td className="c" data-l="工地預估">{fmtDate(r.site)}</td>
              <td className={`c${r.gap > 90 ? ' red' : ''}`} data-l="差異天數">{r.gap}</td><td className="c" data-l="實際請款日">{fmtDate(r.bill)}</td><td className={`c${r.late ? ' red' : ''}`} data-l="預定收款日">{fmtDate(r.due)}</td>
              <td className={`c${['過期未收', '可請未請'].includes(r.st) ? ' red' : ''}`} data-l="狀況">{r.st}</td><td className="note" data-l="備註">{r.note}</td></tr>))}</tbody></table></div>
      </div>
    </>
  )
}
