import { sb, fetchAll, money, fmtDate, todayISO, addDays } from '../lib.js'
import { Loading, LoadError, useLoad, StatusTag, H1 } from '../ui.jsx'

async function load() {
  const items = await fetchAll(() => sb.from('v_items')
    .select('id,case_id,case_name,unit,block_title,name,forecast_date,bill_date,invoice_amount,calc_amount,received,status,pz_shadow,excluded,block_kind')
    .eq('closed', false).order('case_id').order('block_seq').order('seq').order('id'))
  const since = addDays(todayISO(), -14)
  const { data: reports, error } = await sb.from('site_reports').select('id,item_id,status,old_date,new_date,reason,reporter_name,created_at')
    .gte('created_at', since).order('created_at', { ascending: false })
  if (error) throw error
  return { items, reports: reports || [] }
}

function Section({ title, hint, rows, cols, empty }) {
  return (
    rows.length === 0 ? <p className="ok none">✓ {empty}</p> : (
    <section>
      <h2>{title}（{rows.length}）</h2>
      {hint && <p className="muted">{hint}</p>}
      {(
        <div className="cz-tablewrap stack">
          <table className="cz-table">
            <thead><tr><th>案件</th><th>土建／機電</th><th>項目</th>{cols.map((c) => <th key={c[0]} className={c[2] ? 'num' : ''}>{c[0]}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => {
                const href = `#/case/${encodeURIComponent(r.case_id)}?item=${r._item || r.id}`
                return (
                  <tr key={r.id} className="click" onClick={() => { location.hash = href }}>
                    <td className="lead"><a href={href} onClick={(e) => e.stopPropagation()}>{r.case_name}</a> <span className="cz-tag mob-only">{r.unit}</span></td>
                    <td className="mob-hide">{r.unit}</td>
                    <td className="wrap-txt" data-l="項目">{r.block_title ? `${r.block_title}｜` : ''}{r.name}</td>
                    {cols.map((c) => {
                      const v = c[1](r)
                      return <td key={c[0]} data-l={c[0]} className={[c[2] ? 'num' : '', c[3] ? '' : 'half', v === '' || v == null ? 'empty' : ''].join(' ')}>{v}</td>
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
    )
  )
}

export default function Todo({ profile }) {
  const [st, reload] = useLoad(load, [])
  if (st.loading && !st.data) return <Loading what="待辦" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const { items, reports } = st.data
  const today = todayISO()
  const soon = addDays(today, 14)
  const live = items.filter((r) => !r.pz_shadow)
  const due = live.filter((r) => !r.excluded && !r.bill_date && r.forecast_date && r.forecast_date <= soon)
    .sort((a, b) => a.forecast_date.localeCompare(b.forecast_date))
  const unpaid = live.filter((r) => !r.excluded && r.bill_date && r.status !== '已收齊' && r.bill_date <= addDays(today, -30))
    .sort((a, b) => a.bill_date.localeCompare(b.bill_date))
  const byId = Object.fromEntries(items.map((r) => [r.id, r]))
  const rep = reports.filter((x) => byId[x.item_id]).map((x) => ({ ...byId[x.item_id], rep: x, id: `${x.id}`, _item: x.item_id }))
  return (
    <>
      <H1 doc="我的待辦">{profile.name}，你好</H1>
      <div className="cz-focus">
        <div className="cz-focus__main"><p>該請款</p><b>{due.length} 筆</b></div>
        <div><p>預估金額</p><b>{money(due.reduce((s, r) => s + Number(r.invoice_amount ?? r.calc_amount ?? 0), 0))}</b></div>
        <div><p>超過 30 天未收齊</p><b>{unpaid.length} 筆</b></div>
      </div>
      <p className="muted">今天 {fmtDate(today)}。點一列可以直接到該案件登打。</p>
      <Section title="該請款了" hint="預估請款日在兩週內或已過，但還沒有請款日。" rows={due} empty="沒有兩週內要請的款"
        cols={[['預估請款日', (r) => <>{fmtDate(r.forecast_date)} {r.forecast_date < today && <span className="cz-tag cz-tag--danger">逾期</span>}</>], ['預估金額', (r) => money(r.invoice_amount ?? r.calc_amount), true]]} />
      <Section title="請款超過 30 天未收齊" rows={unpaid} empty="沒有超過 30 天未收的請款"
        cols={[['請款日', (r) => fmtDate(r.bill_date)], ['發票金額', (r) => money(r.invoice_amount), true], ['已收', (r) => money(r.received), true], ['狀態', (r) => <StatusTag s={r.status} />]]} />
      <Section title="近兩週工地回報" rows={rep} empty="近兩週沒有新的工地回報"
        cols={[['回報', (r) => r.rep.status], ['原預估', (r) => fmtDate(r.rep.old_date)], ['新日期', (r) => fmtDate(r.rep.new_date)], ['說明', (r) => `${r.rep.reason || ''}（${r.rep.reporter_name}，${fmtDate(r.rep.created_at.slice(0, 10))}）`, false, true]]} />
    </>
  )
}
