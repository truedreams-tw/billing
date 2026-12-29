import { useState } from 'react'
import WeeklyCasesDialog from './WeeklyCases.jsx'
import { sb, fetchAll, money, fmtDate, fmtMD, fmtYM, todayISO, addDays, mondayOf, replaceQuery, loadRevAdj } from '../lib.js'
import { Loading, LoadError, useLoad, DateField, H1 as PageTitle } from '../ui.jsx'
import { buildWeeklyXlsx } from '../weeklyXlsx.js'
import { isUnbilled, planDate, revDate as revDateOf } from '../rules.js'

async function load() {
  // 互不相關的資料同時讀取。設定或年度目標讀不到時整頁顯示「讀取失敗、重試」，不用預設值硬算
  const [items, receipts, { data: s, error: e1 }, { data: targets, error: e2 }, { data: cases, error: e3 }, adj] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,company,category,unit,block_id,block_title,block_kind,block_counts_revenue,contract_amount,name,in_weekly,case_sort,forecast_date,site_forecast_date,bill_date,invoice_date,invoice_amount,expected_receipt_date,latest_receipt_date,receipt_reason,calc_amount,received,status,counts_revenue,closed,pz_shadow,pz_of,excluded')
      .order('case_id').order('block_seq').order('seq').order('id')),
    fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount,pay_method,due_date').order('receipt_date').order('id')),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'),
    sb.from('cases').select('id,name,company,category,closed,in_weekly,sort').order('sort').order('id'),
    loadRevAdj(),
  ])
  if (e3) throw e3
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items, receipts, adj, basis, targets: targets || [], cases: cases || [] }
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

export default function Weekly({ params, profile }) {
  const isAdmin = profile?.role === 'admin'
  const [picking, setPicking] = useState(false)
  const [st, reload] = useLoad(load, [])
  const [day, setDay0] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(params?.get('d') || '') ? params.get('d') : todayISO()))
  const [busyX, setBusyX] = useState(false)
  const setDay = (v) => { setDay0(v); replaceQuery('/reports', { tab: 'weekly', d: mondayOf(v) }) }
  if (st.loading && !st.data) return <Loading what="週表資料" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const { items, receipts, adj, basis, targets, cases } = st.data
  const mon = mondayOf(day || todayISO())
  const sun = addDays(mon, 6)
  const in4w = addDays(sun, 28)
  const byId = Object.fromEntries(items.map((i) => [i.id, i]))
  const inW = (d) => d && d >= mon && d <= sun

  // 明細只列勾選的案件、依週表順序；下方統計不受勾選影響
  const shownCase = (i) => i.in_weekly !== false
  const bySort = (da, db) => (a, b) => (a.case_sort ?? 999) - (b.case_sort ?? 999) || String(da(a) || '').localeCompare(String(db(b) || ''))
  const billed = items.filter((i) => shownCase(i) && !i.pz_shadow && inW(i.bill_date)).sort(bySort((i) => i.bill_date, (i) => i.bill_date))
  const recv = receipts.filter((r) => inW(r.receipt_date) && byId[r.item_id] && !byId[r.item_id].pz_shadow && shownCase(byId[r.item_id])).map((r) => ({ ...r, i: byId[r.item_id], case_sort: byId[r.item_id].case_sort }))
    .sort(bySort((r) => r.receipt_date, (r) => r.receipt_date))
  // 三段不重疊：所選週週一以前＝尚未請款；所選週內＝尚待請款；之後四週＝預估請款
  const pend = items.filter((i) => shownCase(i) && isUnbilled(i) && planDate(i) && planDate(i) <= in4w)
    .sort(bySort(planDate, planDate))
  const overdue = pend.filter((i) => planDate(i) < mon)
  const thisWeek = pend.filter((i) => inW(planDate(i)))
  const future = pend.filter((i) => planDate(i) > sun)
  const weeks = [1, 2, 3, 4].map((k) => { const a = addDays(mon, 7 * k); const b = addDays(a, 6); return { a, b, xs: future.filter((i) => planDate(i) >= a && planDate(i) <= b) } })
  const isNow = mon === mondayOf(todayISO())
  const hidden = cases.filter((c) => !c.closed && c.in_weekly === false).length

  // 月統計（依營業額日期基準）
  const ym = mon.slice(0, 7)
  const revDate = (i) => revDateOf(i, basis)
  const monthRows = ['土建', '機電'].map((u) => {
    const b = [...items, ...adj].filter((i) => i.unit === u && i.counts_revenue && revDate(i)?.startsWith(ym)).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
    const r = receipts.filter((x) => byId[x.item_id]?.unit === u && byId[x.item_id]?.counts_revenue && x.receipt_date.startsWith(ym)).reduce((s, x) => s + Number(x.amount), 0)
    return [u, b, r]
  })

  const H1 = [{ t: '案件', lead: true }, { t: '土建／機電' }, { t: '項目', wrap: true }, { t: '請款日' }, { t: '發票金額', num: true }]
  const R1 = billed.map((i) => [i.case_name, i.unit, `${i.block_title}｜${i.name}${i.excluded ? '（排除追蹤）' : ''}`, fmtDate(i.bill_date), Number(i.invoice_amount || 0)])
  const H2 = [{ t: '案件', lead: true }, { t: '土建／機電' }, { t: '項目', wrap: true }, { t: '收款日' }, { t: '收款金額', num: true }]
  const R2 = recv.map((r) => [r.i.case_name, r.i.unit, `${r.i.block_title}｜${r.i.name}${r.i.excluded ? '（排除追蹤）' : ''}`, fmtDate(r.receipt_date), Number(r.amount)])
  const H3 = [{ t: '案件', lead: true }, { t: '土建／機電' }, { t: '項目', wrap: true }, { t: '預估請款日' }, { t: '預估金額', num: true }]
  const r3 = (xs) => xs.map((i) => [i.case_name, i.unit, `${i.block_title}｜${i.name}`, fmtDate(planDate(i)), Number(i.calc_amount ?? 0)])
  const R3o = r3(overdue); const R3w = r3(thisWeek); const R3f = r3(future)
  const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0)

  const jump = (id) => (e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const exportX = async () => {
    setBusyX(true)
    try { await buildWeeklyXlsx({ items, receipts, adj, cases, targets, basis, mon, sun, today: todayISO() }) } finally { setBusyX(false) }
  }
  return (
    <>
      <PageTitle help={isAdmin ? 'm-weekly' : undefined} doc="週表">週表 {fmtDate(mon)}～{fmtDate(sun)}</PageTitle>
      <div className="toolbar">
        <DateField label="選擇週內任一天" value={day} onChange={(v) => v && setDay(v)} />
        <button type="button" className="cz-btn" onClick={() => setDay(addDays(mon, -7))}>上一週</button>
        <button type="button" className="cz-btn" onClick={() => setDay(addDays(mon, 7))}>下一週</button>
        {!isNow && <button type="button" className="cz-btn tb-wide" onClick={() => setDay(todayISO())}>回到本週</button>}
        {isAdmin && <button type="button" className="cz-btn tb-wide" onClick={() => setPicking(true)}>週表案件與順序</button>}
        <button type="button" className="cz-btn cz-btn--primary" disabled={busyX} onClick={exportX}>{busyX ? '產生中…' : '匯出 Excel'}</button>
      </div>
      <div className="cz-focus wk-focus">
        <div className="cz-focus__main"><p><a href="#w-bill" onClick={jump('w-bill')}>所選週請款</a></p><b>{money(sum(R1, 4))}</b></div>
        <div><p><a href="#w-recv" onClick={jump('w-recv')}>所選週收款</a></p><b>{money(sum(R2, 4))}</b></div>
      </div>
      <div className="kpis three">
        <a className="kpi kpi--danger" href="#w-over" onClick={jump('w-over')}><span>所選週以前尚未請款（預估日在 {fmtDate(mon)} 以前）</span><b>{R3o.length} 筆</b><small>{money(sum(R3o, 4))}</small></a>
        <a className="kpi kpi--info" href="#w-this" onClick={jump('w-this')}><span>所選週尚待請款（{fmtMD(mon)}～{fmtMD(sun)}）</span><b>{R3w.length} 筆</b><small>{money(sum(R3w, 4))}</small></a>
        <a className="kpi kpi--plain" href="#w-next" onClick={jump('w-next')}><span>所選週後四週預估請款（{fmtMD(addDays(sun, 1))}～{fmtMD(in4w)}）</span><b>{R3f.length} 筆</b><small>{money(sum(R3f, 4))}</small></a>
      </div>
      <p className="muted">三段不重複加總。{hidden > 0 ? `明細不含未勾選的 ${hidden} 個案件；下方月統計照全部計。` : ''}</p>
      {mon < mondayOf(todayISO()) && <p className="cz-hint cz-hint-warn">你在看過去的週：「尚未請款」與「預估請款」是用今天的資料回推，之後已經請款的項目不會再列出，預估日也可能已經改過。</p>}
      <p className="muted">平轉案只列營業額採用的那一組（土建＋平轉或原機電），避免重複計算。</p>
      <h2 id="w-bill">所選週請款（{R1.length} 筆）</h2>
      {R1.length ? <T head={H1} rows={R1} total={['合計', '', '', '', sum(R1, 4)]} /> : <p className="muted">所選週沒有請款。</p>}
      <h2 id="w-recv">所選週收款（{R2.length} 筆）</h2>
      {R2.length ? <T head={H2} rows={R2} total={['合計', '', '', '', sum(R2, 4)]} /> : <p className="muted">所選週沒有收款。</p>}
      <h2 id="w-over">所選週以前尚未請款（{R3o.length} 筆）</h2>
      <p className="muted">預估請款日在所選週的週一（{fmtDate(mon)}）以前、還沒請款。</p>
      {R3o.length ? <T head={H3} rows={R3o} total={['合計', '', '', '', sum(R3o, 4)]} /> : <p className="ok none">✓ 所選週以前沒有尚未請款的項目</p>}
      <h2 id="w-this">所選週尚待請款（{R3w.length} 筆）</h2>
      {R3w.length ? <T head={H3} rows={R3w} total={['合計', '', '', '', sum(R3w, 4)]} /> : <p className="muted">所選週沒有待請款。</p>}
      <h2 id="w-next">所選週後四週預估請款（{R3f.length} 筆）</h2>
      {weeks.map((w, k) => (
        <details key={w.a} className="wk" open={k === 0}>
          <summary>{fmtDate(w.a)}～{fmtMD(w.b)}　{w.xs.length} 筆・{money(w.xs.reduce((s, i) => s + Number(i.calc_amount || 0), 0))}</summary>
          {w.xs.length ? <T head={H3} rows={r3(w.xs)} /> : <p className="muted">這週沒有預估請款。</p>}
        </details>
      ))}
      {picking && <WeeklyCasesDialog cases={cases} items={items} mon={mon} in4w={in4w} onClose={() => setPicking(false)} onSaved={() => { setPicking(false); reload() }} />}
      <h2>{fmtYM(ym)} 月統計</h2>
      <p className="muted">只計入算營業額的區塊；請款依{basis}歸月{basis === '發票日期' ? '（沒填發票日期的改用請款日）' : ''}。{mon.slice(0, 7) !== sun.slice(0, 7) ? `所選週跨月，月統計以週一所屬的 ${Number(mon.slice(5, 7))} 月為準。` : ''}</p>
      <T head={[{ t: '', lead: true, wrap: true }, { t: '請款', num: true }, { t: '收款', num: true }]} rows={monthRows}
        total={['合計', monthRows[0][1] + monthRows[1][1], monthRows[0][2] + monthRows[1][2]]} />
    </>
  )
}
