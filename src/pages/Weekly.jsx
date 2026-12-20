import { useState } from 'react'
import { sb, fetchAll, money, fmtDate, todayISO, addDays, mondayOf, replaceQuery } from '../lib.js'
import { Loading, LoadError, useLoad, DateField, H1 as PageTitle } from '../ui.jsx'
import { buildWeeklyXlsx } from '../weeklyXlsx.js'

async function load() {
  const items = await fetchAll(() => sb.from('v_items')
    .select('id,case_id,case_name,company,category,unit,block_id,block_title,block_kind,block_counts_revenue,contract_amount,name,forecast_date,bill_date,invoice_date,invoice_amount,expected_receipt_date,calc_amount,received,status,counts_revenue,closed,pz_shadow,excluded')
    .order('case_id').order('block_seq').order('seq').order('id'))
  const receipts = await fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount').order('receipt_date').order('id'))
  // 設定或年度目標讀不到時整頁顯示「讀取失敗、重試」，不用預設值硬算，避免數字錯了卻沒人發現
  const [{ data: s, error: e1 }, { data: targets, error: e2 }] = await Promise.all([sb.from('settings').select('*'), sb.from('annual_targets').select('*')])
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items, receipts, basis, targets: targets || [] }
}

const cellCls = (h, v) => [h.num ? 'num' : '', h.wrap ? 'wrap-txt' : 'half', h.lead ? 'lead' : '', v === '' || v == null ? 'empty' : ''].join(' ')
const T = ({ head, rows, total }) => (
  <div className="cz-tablewrap stack">
    <table className="cz-table">
      <thead><tr>{head.map((h, i) => <th key={i} className={h.num ? 'num' : ''}>{h.t}</th>)}</tr></thead>
      <tbody>
        {rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} data-l={j && head[j].t ? head[j].t : undefined} className={cellCls(head[j], v)}>{head[j].num ? money(v) : v}</td>)}</tr>)}
        {total && <tr className="sum">{total.map((v, j) => <td key={j} data-l={j && head[j].num ? head[j].t : undefined} className={cellCls(head[j], v)}>{head[j].num && v !== '' ? money(v) : v}</td>)}</tr>}
      </tbody>
    </table>
  </div>
)

export default function Weekly({ params }) {
  const [st, reload] = useLoad(load, [])
  const [day, setDay0] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(params?.get('d') || '') ? params.get('d') : todayISO()))
  const [busyX, setBusyX] = useState(false)
  const setDay = (v) => { setDay0(v); replaceQuery('/weekly', { d: mondayOf(v) }) }
  if (st.loading && !st.data) return <Loading what="週表資料" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const { items, receipts, basis, targets } = st.data
  const mon = mondayOf(day || todayISO())
  const sun = addDays(mon, 6)
  const in4w = addDays(sun, 28)
  const byId = Object.fromEntries(items.map((i) => [i.id, i]))
  const inW = (d) => d && d >= mon && d <= sun

  const billed = items.filter((i) => !i.pz_shadow && inW(i.bill_date))
  const recv = receipts.filter((r) => inW(r.receipt_date) && byId[r.item_id] && !byId[r.item_id].pz_shadow).map((r) => ({ ...r, i: byId[r.item_id] }))
  const upcoming = items.filter((i) => !i.pz_shadow && !i.excluded && !i.closed && !i.bill_date && i.forecast_date && i.forecast_date <= in4w)
    .sort((a, b) => a.forecast_date.localeCompare(b.forecast_date))

  // 月統計（依營業額日期基準）
  const ym = mon.slice(0, 7)
  const revDate = (i) => (basis === '發票日期' ? i.invoice_date || i.bill_date : i.bill_date)
  const monthRows = ['土建', '機電'].map((u) => {
    const b = items.filter((i) => i.unit === u && i.counts_revenue && revDate(i)?.startsWith(ym)).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
    const r = receipts.filter((x) => byId[x.item_id]?.unit === u && byId[x.item_id]?.counts_revenue && x.receipt_date.startsWith(ym)).reduce((s, x) => s + Number(x.amount), 0)
    return [u, b, r]
  })

  const H1 = [{ t: '案件', lead: true }, { t: '土建／機電' }, { t: '項目', wrap: true }, { t: '請款日' }, { t: '發票金額', num: true }]
  const R1 = billed.map((i) => [i.case_name, i.unit, `${i.block_title}｜${i.name}${i.excluded ? '（排除追蹤）' : ''}`, fmtDate(i.bill_date), Number(i.invoice_amount || 0)])
  const H2 = [{ t: '案件', lead: true }, { t: '土建／機電' }, { t: '項目', wrap: true }, { t: '收款日' }, { t: '收款金額', num: true }]
  const R2 = recv.map((r) => [r.i.case_name, r.i.unit, `${r.i.block_title}｜${r.i.name}${r.i.excluded ? '（排除追蹤）' : ''}`, fmtDate(r.receipt_date), Number(r.amount)])
  const H3 = [{ t: '案件', lead: true }, { t: '土建／機電' }, { t: '項目', wrap: true }, { t: '預估請款日' }, { t: '預估金額', num: true }]
  const R3 = upcoming.map((i) => [i.case_name, i.unit, `${i.block_title}｜${i.name}`, fmtDate(i.forecast_date) + (i.forecast_date < todayISO() ? '（逾期）' : ''), Number(i.invoice_amount ?? i.calc_amount ?? 0)])
  const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0)

  const exportX = async () => {
    setBusyX(true)
    try { await buildWeeklyXlsx({ items, receipts, targets, basis, mon, sun, today: todayISO() }) } finally { setBusyX(false) }
  }
  return (
    <>
      <PageTitle doc="週表">週表 {fmtDate(mon)}～{fmtDate(sun)}</PageTitle>
      <div className="toolbar">
        <DateField label="選擇週內任一天" value={day} onChange={(v) => v && setDay(v)} />
        <button type="button" className="cz-btn" onClick={() => setDay(addDays(mon, -7))}>上一週</button>
        <button type="button" className="cz-btn" onClick={() => setDay(addDays(mon, 7))}>下一週</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busyX} onClick={exportX}>{busyX ? '產生中…' : '匯出 Excel'}</button>
      </div>
      <div className="cz-focus">
        <div className="cz-focus__main"><p>本週請款</p><b>{money(sum(R1, 4))}</b></div>
        <div><p>本週收款</p><b>{money(sum(R2, 4))}</b></div>
        <div><p>未來四週預估請款</p><b>{money(sum(R3, 4))}</b></div>
      </div>
      <p className="muted">平轉案只列營業額採用的那一組（土建＋平轉或原機電），避免重複計算。</p>
      <h2>本週請款（{R1.length} 筆）</h2>
      {R1.length ? <T head={H1} rows={R1} total={['合計', '', '', '', sum(R1, 4)]} /> : <p className="muted">本週沒有請款。</p>}
      <h2>本週收款（{R2.length} 筆）</h2>
      {R2.length ? <T head={H2} rows={R2} total={['合計', '', '', '', sum(R2, 4)]} /> : <p className="muted">本週沒有收款。</p>}
      <h2>未來四週預估請款（含逾期，{R3.length} 筆）</h2>
      {R3.length ? <T head={H3} rows={R3} total={['合計', '', '', '', sum(R3, 4)]} /> : <p className="muted">沒有預估請款。</p>}
      <h2>{ym.replace('-', '/')} 月統計</h2>
      <p className="muted">只計入算營業額的區塊；請款依{basis}歸月。</p>
      <T head={[{ t: '', lead: true, wrap: true }, { t: '請款', num: true }, { t: '收款', num: true }]} rows={monthRows}
        total={['合計', monthRows[0][1] + monthRows[1][1], monthRows[0][2] + monthRows[1][2]]} />
    </>
  )
}
