import { useState } from 'react'
import { sb, fetchAll, money, fmtDate, todayISO, addDays, replaceQuery } from '../lib.js'
import { Loading, LoadError, useLoad, H1 } from '../ui.jsx'
import { entryItems } from '../pz.js'
import { planDate, isLateUnpaid, openAmount, billedDays, lateDays, BILL_FILTERS } from '../rules.js'

async function load() {
  const items = await fetchAll(() => sb.from('v_items')
    .select('id,case_id,case_name,company,unit,block_title,name,forecast_date,site_forecast_date,bill_date,invoice_amount,calc_amount,received,status,pz_shadow,pz_of,excluded,closed,block_kind')
    .eq('closed', false).order('case_id').order('block_seq').order('seq').order('id'))
  const since = addDays(todayISO(), -14)
  const { data: reports, error } = await sb.from('site_reports').select('id,item_id,status,old_date,new_date,reason,reporter_name,created_at')
    .gte('created_at', since).order('created_at', { ascending: false }).order('id')
  if (error) throw error
  // 平轉案列機電主約（發票金額），平轉由系統帶入、不用登打
  return { items: entryItems(items), reports: reports || [] }
}

const BF = Object.fromEntries(BILL_FILTERS.map((x) => [x.k, x]))
const GROUPS = [
  { ...BF.late, kind: 'danger', act: 'bill' },
  { ...BF.soon, kind: 'info', act: 'bill' },
  { ...BF.nofc, kind: 'plain', act: 'fc', onlyPicked: true },
  { k: 'unpaid', t: '請款超過 30 天未收齊', hint: '請款日起算超過 30 天，還沒收齊。', kind: 'warning', act: 'recv' },
  { k: 'rep', t: '工地新回報', hint: '近兩週工地回報的進度與預估日變更。', kind: '', act: 'view' },
]

export default function Todo({ profile, params }) {
  const [st, reload] = useLoad(load, [])
  const [g, setG0] = useState(() => params?.get('g') || '')
  const [unit, setUnit0] = useState(() => params?.get('u') || '')
  const [q, setQ] = useState('')
  if (st.loading && !st.data) return <Loading what="待辦" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const setG = (v) => { setG0(v); replaceQuery('/', { g: v, u: unit }) }
  const setUnit = (v) => { setUnit0(v); replaceQuery('/', { g, u: v }) }
  const { items, reports } = st.data
  const today = todayISO()
  const byId = Object.fromEntries(items.map((r) => [r.id, r]))
  const all = {
    late: items.filter((r) => BF.late.test(r, today)).sort((a, b) => planDate(a).localeCompare(planDate(b))),
    soon: items.filter((r) => BF.soon.test(r, today)).sort((a, b) => planDate(a).localeCompare(planDate(b))),
    nofc: items.filter((r) => BF.nofc.test(r, today)),
    unpaid: items.filter((r) => isLateUnpaid(r, today)).sort((a, b) => a.bill_date.localeCompare(b.bill_date)),
    rep: reports.filter((x) => byId[x.item_id]).map((x) => ({ ...byId[x.item_id], rep: x, key: `r${x.id}` })),
  }
  const qq = q.trim()
  const pass = (r) => (!unit || r.unit === unit) && (!qq || `${r.case_name}${r.case_id}${r.name}${r.block_title}`.includes(qq))
  const rows = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.filter(pass)]))
  const amt = (k, r) => (k === 'unpaid' ? openAmount(r) : Number(r.calc_amount || 0))
  const total = (k) => rows[k].reduce((s, r) => s + amt(k, r), 0)
  const shown = GROUPS.filter((x) => (g ? x.k === g : !x.onlyPicked))
  return (
    <>
      <H1 doc="我的待辦">{profile.name}，你好</H1>
      <p className="muted">今天 {fmtDate(today)}。點上方的數字可以只看那一類；每一列都能直接登打。</p>
      <div className="kpis" role="group" aria-label="待辦分類">
        {GROUPS.map((x) => (
          <button key={x.k} type="button" className={`kpi kpi--${x.kind || 'plain'}`} aria-pressed={g === x.k} onClick={() => setG(g === x.k ? '' : x.k)}>
            <span>{x.t}</span>
            <b>{rows[x.k].length} 筆</b>
            {x.k !== 'rep' && <small>{money(total(x.k))}</small>}
          </button>
        ))}
      </div>
      <div className="filters">
        <div className="unit-sw" role="group" aria-label="土建／機電">
          {['', '土建', '機電'].map((u) => <button key={u} type="button" className="cz-btn cz-btn--sm" aria-pressed={unit === u} onClick={() => setUnit(u)}>{u || '全部'}</button>)}
        </div>
        <input type="search" className="search" placeholder="搜尋案件、項目" aria-label="搜尋案件、項目" value={q} onChange={(e) => setQ(e.target.value)} />
        {g && <button type="button" className="linkbtn" onClick={() => setG('')}>顯示全部分類</button>}
      </div>
      {!g && rows.nofc.length > 0 && <p className="muted">另有 {rows.nofc.length} 筆還沒有預估請款日，點上方「待補預估日」查看。</p>}
      {shown.map((x) => <Group key={x.k} g={x} rows={rows[x.k]} today={today} amt={(r) => amt(x.k, r)} />)}
    </>
  )
}

function Group({ g, rows, today, amt }) {
  if (!rows.length) return <section><h2>{g.t}</h2><p className="ok none">✓ 沒有{g.t}的項目</p></section>
  return (
    <section>
      <h2>{g.t}（{rows.length}）</h2>
      <p className="muted">{g.hint}</p>
      <div className="cz-tablewrap stack">
        <table className="cz-table todo-t">
          <thead><tr><th className="lead">案件／項目</th><th>{g.k === 'unpaid' ? '請款日' : g.k === 'rep' ? '回報' : g.k === 'nofc' ? '狀態' : '預估請款日'}</th><th className="num">{g.k === 'unpaid' ? '未收金額' : '金額'}</th><th>狀況</th><th><span className="sr-only">動作</span></th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const href = `#/case/${encodeURIComponent(r.case_id)}?item=${r.id}${r.unit === '機電' ? '&u=機電' : ''}`
              return (
                <tr key={r.key || r.id}>
                  <td className="lead wrap-txt"><a href={`#/case/${encodeURIComponent(r.case_id)}${r.unit === '機電' ? '?u=機電' : ''}`}>{r.case_name}</a> <span className="cz-tag">{r.unit}</span>
                    <div className="muted">{r.block_title ? `${r.block_title}｜` : ''}{r.name}</div></td>
                  <td className="dt" data-l={g.k === 'unpaid' ? '請款日' : g.k === 'rep' ? '回報' : '預估請款日'}>
                    {g.k === 'unpaid' ? fmtDate(r.bill_date) : g.k === 'rep' ? `${r.rep.status}（${r.rep.reporter_name}）` : g.k === 'nofc' ? '未填預估日' : fmtDate(planDate(r))}</td>
                  <td className="num" data-l={g.k === 'unpaid' ? '未收金額' : '金額'}>{money(amt(r))}</td>
                  <td data-l="狀況">
                    {g.k === 'late' && <span className="cz-tag cz-tag--danger">逾期 {lateDays(r, today)} 天</span>}
                    {g.k === 'soon' && <span className="cz-tag cz-tag--info">{planDate(r) === today ? '今天' : `${-lateDays(r, today)} 天後`}</span>}
                    {g.k === 'unpaid' && <span className="cz-tag cz-tag--warning">已請 {billedDays(r, today)} 天</span>}
                    {g.k === 'rep' && <span className="muted">{r.rep.old_date !== r.rep.new_date ? `${fmtDate(r.rep.old_date) || '未填'} → ${fmtDate(r.rep.new_date) || '未填'}` : ''}{r.rep.reason ? ` ${r.rep.reason}` : ''}</span>}
                  </td>
                  <td className="act"><a className="cz-btn cz-btn--sm" href={href}>{g.act === 'bill' ? '登打請款' : g.act === 'recv' ? '登打收款' : g.act === 'fc' ? '補預估日' : '查看'}</a></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
