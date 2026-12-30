import { revDate } from '../rules.js'
import { useState } from 'react'
import { sb, fetchAll, money, pct, fmtDate, fmtYM, rocY, todayISO, replaceQuery, loadRevAdj } from '../lib.js'
import { Loading, LoadError, useLoad, H1 } from '../ui.jsx'
import { monthReport, ymAdd, UNITS } from '../monthly.js'

// 月報（管理者）：當月請款／收款明細、累積營業額與目標、每月請收款折線圖
// 產出方式兩種：網頁檢視後列印（存 PDF），或匯出 Excel（版面同原月表、圖表為 Excel 原生圖表）
async function load() {
  const [items, receipts, history, { data: s, error: e1 }, { data: targets, error: e2 }, { data: cases, error: e3 }, adj] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,unit,block_title,name,bill_date,invoice_date,invoice_amount,expected_receipt_date,latest_receipt_date,received,counts_revenue,excluded')
      .order('id')),
    fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount,pay_method,due_date').order('receipt_date').order('id')),
    fetchAll(() => sb.from('monthly_history').select('ym,unit,billed,received,note').order('ym')),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'), sb.from('cases').select('id,sort'), loadRevAdj(),
  ])
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  if (e3) throw e3
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items: [...items, ...adj.map((a) => ({ ...a, received: 0, expected_receipt_date: null }))], receipts, history, basis, targets: targets || [], caseSort: new Map((cases || []).map((c) => [c.id, c.sort])) }
}

const nowYm = () => todayISO().slice(0, 7)
const ymText = (ym) => `${rocY(ym.slice(0, 4))}年${Number(ym.slice(5, 7))}月`

export default function Monthly({ params }) {
  const [st, reload] = useLoad(load, [])
  const [ym, setYm0] = useState(() => (/^\d{4}-\d{2}$/.test(params?.get('m') || '') ? params.get('m') : ymAdd(nowYm(), -1)))
  const [unit, setUnit0] = useState(() => (params?.get('u') === '機電' ? '機電' : '土建'))
  const [busy, setBusy] = useState(false)
  const [xerr, setXerr] = useState('')
  const setYm = (v) => { setYm0(v); replaceQuery('/reports', { tab: 'monthly', m: v, u: unit }) }
  const setUnit = (v) => { setUnit0(v); replaceQuery('/reports', { tab: 'monthly', m: ym, u: v }) }
  if (st.loading && !st.data) return <Loading what="月報資料" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const data = st.data
  // 已經有請款（例如年底請款、隔年開發票）的未來月份也可以看
  const lastYm = data.items.reduce((m, i) => { const d = i.counts_revenue && revDate(i, data.basis); return d && d.slice(0, 7) > m ? d.slice(0, 7) : m }, nowYm())
  const reps = UNITS.map((unit) => monthReport({ ...data, ym, unit, nowYm: lastYm }))
  const exportX = async () => {
    setBusy(true); setXerr('')
    try {
      const { buildMonthlyXlsx } = await import('../monthlyXlsx.js')
      await buildMonthlyXlsx({ reps, ym, basis: data.basis })
    } catch (e) { setXerr(`匯出失敗：${e.message || e}`) } finally { setBusy(false) }
  }
  const years = [...new Set([Number(lastYm.slice(0, 4)), Number(nowYm().slice(0, 4)), Number(nowYm().slice(0, 4)) - 1, Number(nowYm().slice(0, 4)) - 2])]
  return (
    <div className="monthly">
      <H1 help="m-monthly" doc="月報">月報 {ymText(ym)}</H1>
      <div className="toolbar no-print">
        <div className="cz-field"><label htmlFor="m-yr">年</label>
          <select id="m-yr" value={ym.slice(0, 4)} onChange={(e) => setYm(`${e.target.value}-${ym.slice(5, 7)}`)}>
            {years.map((y) => <option key={y} value={y}>{rocY(y)} 年</option>)}
          </select>
        </div>
        <div className="cz-field"><label htmlFor="m-mo">月</label>
          <select id="m-mo" value={ym.slice(5, 7)} onChange={(e) => setYm(`${ym.slice(0, 4)}-${e.target.value}`)}>
            {Array.from({ length: 12 }, (_, k) => String(k + 1).padStart(2, '0')).map((m) => <option key={m} value={m}>{Number(m)} 月</option>)}
          </select>
        </div>
        <button type="button" className="cz-btn" onClick={() => setYm(ymAdd(ym, -1))}>上個月</button>
        <button type="button" className="cz-btn" disabled={ym >= lastYm} onClick={() => setYm(ymAdd(ym, 1))}>下個月</button>
        <button type="button" className="cz-btn tb-wide" onClick={() => window.print()}>列印／存成 PDF</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={exportX}>{busy ? '產生中…' : '匯出 Excel'}</button>
      </div>
      {xerr && <p className="err" role="alert">{xerr}</p>}
      <p className="muted no-print">兩種產出擇一：「列印／存成 PDF」會印土建和機電兩份；「匯出 Excel」版面同原月表、圖表是 Excel 圖表可再編輯。已結帳月份用月表凍結數字，{ymText(nowYm())}起即時計算；請款依{data.basis}歸月，自建案與不計營業額的「其它」不列入。</p>
      <div className="tabs m-tabs no-print" role="tablist" aria-label="土建或機電">
        {UNITS.map((u) => <button key={u} type="button" role="tab" id={`m-tab-${u}`} aria-controls={`m-${u}`} className="cz-btn cz-btn--sm" aria-selected={unit === u} aria-pressed={unit === u} onClick={() => setUnit(u)}>{u}</button>)}
      </div>
      {/* 兩個都畫出來：畫面只顯示選到的，列印時土建、機電都印 */}
      {reps.map((r) => <UnitReport key={r.unit} r={r} on={r.unit === unit} />)}
    </div>
  )
}

function UnitReport({ r, on }) {
  const M = Number(r.ym.slice(5, 7))
  const yr = Number(r.ym.slice(0, 4))
  const diff = r.frozen && Math.round(r.billSum - r.monthBill)
  return (
    <section className={`m-unit${on ? '' : ' m-off'}`} id={`m-${r.unit}`} role="tabpanel" aria-labelledby={`m-tab-${r.unit}`}>
      <h2>{r.unit}每月個案請付款明細表</h2>
      <div className="m-charts">
        <LineChart title={`每月請款金額（${rocY(yr)} 年 vs ${rocY(yr - 1)} 年）`} series={[
          { name: `${rocY(yr)} 年`, cls: 'ln-a', vals: r.series.map((x) => x.bill) },
          { name: `${rocY(yr - 1)} 年`, cls: 'ln-b', vals: r.series.map((x) => x.billPrev) }]} />
        <LineChart title={`每月收款金額（${rocY(yr)} 年 vs ${rocY(yr - 1)} 年）`} series={[
          { name: `${rocY(yr)} 年`, cls: 'ln-a', vals: r.series.map((x) => x.rec) },
          { name: `${rocY(yr - 1)} 年`, cls: 'ln-b', vals: r.series.map((x) => x.recPrev) }]} />
      </div>
      <h3>當月請款（{r.bills.length} 筆）</h3>
      <div className="cz-tablewrap stack">
        <table className="cz-table m-t">
          <thead><tr><th className="lead">工地別</th><th className="num">請款金額</th><th>請款日期</th><th>請款項目</th><th>預定收款日</th><th>備註</th></tr></thead>
          <tbody>
            {r.bills.map((b) => <tr key={b.id}><td className="lead">{b.case_name}</td><td className="num" data-l="請款金額">{money(b.amount)}</td><td className="dt" data-l="請款日期">{fmtDate(b.date)}</td>
              <td className="wrap-txt" data-l="請款項目">{b.name}</td><td className="dt" data-l="預定收款日">{fmtDate(b.expected)}</td><td data-l="備註">{b.paid ? '已收款' : ''}</td></tr>)}
            <tr className="sum"><td className="lead">{ymText(r.ym)}合計</td><td className="num" data-l="合計">{money(r.billSum)}</td><td colSpan={4} /></tr>
          </tbody>
        </table>
      </div>
      {diff ? <p className="cz-hint cz-hint-warn">月表凍結的 {M} 月請款是 {money(r.monthBill)}，與上面明細合計差 {money(diff)}（明細是目前資料）。累積數與圖表用凍結數字。</p> : null}
      <h3>當月收款（{r.recs.length} 筆）</h3>
      <div className="cz-tablewrap stack">
        <table className="cz-table m-t">
          <thead><tr><th className="lead">工地別</th><th>請款日期</th><th>預定收款日</th><th>實際收款日</th><th className="num">收款金額</th><th>收款項目</th><th>票期</th></tr></thead>
          <tbody>
            {r.recs.map((x) => <tr key={x.id} className={x.timing ? `tm-${x.timing}` : ''}><td className="lead">{x.case_name}</td><td className="dt" data-l="請款日期">{fmtDate(x.billDate)}</td>
              <td className="dt" data-l="預定收款日">{fmtDate(x.expected)}</td><td className="dt" data-l="實際收款日">{fmtDate(x.date)}{x.timing === 'late' ? '（逾期）' : ''}</td>
              <td className="num" data-l="收款金額">{money(x.amount)}</td><td className="wrap-txt" data-l="收款項目">{x.name}</td>
              <td data-l="票期">{/^\d{4}-/.test(x.term) ? fmtDate(x.term) : x.term}</td></tr>)}
            <tr className="sum"><td className="lead">{ymText(r.ym)}合計</td><td colSpan={3} /><td className="num" data-l="合計">{money(r.recSum)}</td><td colSpan={2} /></tr>
          </tbody>
        </table>
      </div>
      <p className="muted"><span className="lg tm-ok">綠底</span>＝按時或提前收款，<span className="lg tm-late">橘底</span>＝逾期收款（晚於預定收款日）；沒填預定收款日的不標色。</p>
      <dl className="m-sum">
        <div><dt>{rocY(yr)} 年累積營業額（至 {M} 月）</dt><dd>{money(r.ytdRev)}{r.yearTarget ? <small>年度目標 {money(r.yearTarget)}・達成 {pct(r.ytdRev / r.yearTarget)}</small> : <small>未設定年度目標</small>}</dd></div>
        <div><dt>累積目標營業額（至 {M} 月底）</dt><dd>{r.ytdTarget ? money(r.ytdTarget) : '未設定'}{r.ytdTarget && r.yearTarget ? <small>應達成率 {pct(r.ytdTarget / r.yearTarget)}</small> : null}</dd></div>
        <div><dt>{rocY(yr)} 年累積收款（至 {M} 月）</dt><dd>{money(r.ytdRec)}</dd></div>
      </dl>
    </section>
  )
}

// 簡單折線圖（SVG）：12 個月，兩條線
function LineChart({ title, series }) {
  const W = 560; const H = 220; const L = 64; const R = 12; const T = 16; const B = 28
  const all = series.flatMap((s) => s.vals).filter((v) => v != null)
  const max = Math.max(1, ...all) * 1.1
  const x = (k) => L + ((W - L - R) * k) / 11
  const y = (v) => T + (H - T - B) * (1 - v / max)
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f)
  const fmtM = (v) => `${Math.round(v / 1e6).toLocaleString('zh-TW')}M`
  return (
    <figure className="lc">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 6} y={y(t) + 4} textAnchor="end">{fmtM(t)}</text></g>)}
        {Array.from({ length: 12 }, (_, k) => <text key={k} x={x(k)} y={H - 8} textAnchor="middle">{k + 1}月</text>)}
        {series.map((s) => {
          const pts = s.vals.map((v, k) => (v == null ? null : [x(k), y(v)]))
          const d = pts.reduce((acc, p, k) => (p ? `${acc}${acc && pts[k - 1] ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}` : acc), '')
          return <g key={s.name} className={s.cls}><path d={d} fill="none" />{pts.map((p, k) => p && <circle key={k} cx={p[0]} cy={p[1]} r="3"><title>{`${k + 1}月 ${money(s.vals[k])}`}</title></circle>)}</g>
        })}
      </svg>
      <div className="lc-legend">{series.map((s) => <span key={s.name} className={s.cls}><i />{s.name}</span>)}</div>
    </figure>
  )
}
