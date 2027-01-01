import { useState } from 'react'
import { sb, fetchAll, money, fmtDate, fmtMD, todayISO, replaceQuery, runOp, newOpId } from '../lib.js'
import { Loading, LoadError, useLoad, H1, useAsk, Toast, useKept } from '../ui.jsx'
import { entryItems } from '../pz.js'
import { meetings, trackRows, nextRows, alertRows, alertKey, tsDay, ALERTS } from '../track.js'
import { ReplyForm, ReplyDialog, AlertDialog, TrackersDialog } from './trackParts.jsx'
import TrackReport from './TrackReport.jsx'

async function load() {
  const today = todayISO()
  const { last } = meetings(today)
  const ok = (r) => { if (r.error) throw r.error; return r.data || [] }
  const [items, cases, alerts, refs, reports, receipts] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,case_mode,case_sort,track_civil,track_mep,category,unit,block_id,block_kind,name,ratio,forecast_date,site_forecast_date,site_forecast_at,bill_date,invoice_date,invoice_amount,calc_amount,prepay_deduct,retention_deduct,received,expected_receipt_date,latest_receipt_date,receipt_reason,receipt_updated_at,track_state,track_at,ready_date,tracking_note,pz_shadow,pz_of,excluded,closed')
      .eq('closed', false).order('case_id').order('block_seq').order('seq').order('id')),
    sb.from('cases').select('id,name,mode,site_manager,track_civil,track_mep,has_prepay,prepay_rate,has_retention,retention_rate,sort').eq('closed', false).order('sort').order('id').then(ok),
    sb.from('track_alerts').select('*').order('id').then(ok),
    fetchAll(() => sb.from('site_refs').select('*').order('report_date', { ascending: false }).order('id', { ascending: false })),
    sb.from('site_reports').select('id,item_id,status,new_date,reason,reporter_name,created_at').order('created_at', { ascending: false }).order('id').limit(300).then(ok),
    fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount').gte('receipt_date', last).order('id')),
  ])
  // 平轉案列機電主約（發票金額），平轉由系統帶入
  return { items: entryItems(items), cases, alerts, refs, reports, receipts }
}

export default function Track({ profile, params }) {
  const [st, reload] = useLoad(load, [], 'track')
  const [f, setF0] = useState(() => ({ g: params?.get('g') || '', u: params?.get('u') || '', o: params?.get('o') || '', v: params?.get('v') || '' }))
  const [q, setQ] = useKept('q', '')
  const [dlg, setDlg] = useState(null)
  const [msg, setMsg] = useState('')
  const [inc, setInc] = useState({}) // 剛勾選的「列入追蹤表」：先顯示，背後存檔，不用每勾一次就重新載入
  const [askEl, ask] = useAsk()
  if (st.loading && !st.data) return <Loading what="每週追蹤" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const setF = (o) => { const n = { ...f, ...o }; setF0(n); replaceQuery('/', n) }
  const { items, cases, alerts, refs, reports, receipts } = st.data
  const today = todayISO()
  const mt = meetings(today)
  const rows = trackRows(items, cases, today)
  const als = alertRows(rows, alerts, today).map((a) => ({ ...a, on: inc[alertKey(a)] ?? a.on }))
  if (f.v === 'report' && profile.role === 'admin') return <TrackReport loading={st.loading} rows={rows} items={items} alerts={als} receipts={receipts} today={today} onBack={() => setF({ v: '' })} />

  const isAdmin = profile.role === 'admin'
  const canEdit = isAdmin || profile.role === 'staff'
  const names = [...new Set(cases.flatMap((c) => [c.track_civil, c.track_mep]).filter(Boolean))].sort()
  // 登打人員預設只看自己的案件；選「全部承辦」後就照選的
  const owner = f.o || (!isAdmin && names.includes(profile.name) ? profile.name : 'all')
  const qq = q.trim()
  const pass = (r) => (!f.u || r.ou === f.u) && (owner === 'all' || (owner === '-' ? !r.owner : r.owner === owner)) && (!qq || `${r.case_name}${r.case_id}${r.name}`.includes(qq))
  const shown = rows.filter(pass)
  const of = (k) => shown.filter((r) => r.k === k).sort((a, b) => (a.case_sort ?? 999) - (b.case_sort ?? 999) || a.case_id.localeCompare(b.case_id) || (a.ou < b.ou ? 1 : a.ou > b.ou ? -1 : 0))
  const A = of('A'); const B = of('B'); const C = of('C'); const F = of('F')
  const nexts = nextRows(shown).sort((a, b) => (a.case_sort ?? 999) - (b.case_sort ?? 999) || (a.ou < b.ou ? 1 : -1))
  const noDate = shown.filter((r) => r.k === 'Z').length
  const total = (xs) => money(xs.reduce((s, r) => s + r.amt, 0))
  const byId = new Map(rows.flatMap((r) => r.ids.map((id) => [id, r])))
  // 土機合併的同一項目，土建、機電各有一筆週報參考時只問一次
  const asks = []
  for (const r of isAdmin ? refs : []) {
    const row = r.ask && !r.answer && byId.get(r.item_id)
    if (!row || row.bill_date) continue
    const same = asks.find((a) => byId.get(a.item_id) === row)
    if (same) same.all.push(r.id); else asks.push({ ...r, all: [r.id] })
  }
  const shownIds = new Set(shown.flatMap((r) => r.ids))
  const al = als.filter((a) => a.ids.some((id) => shownIds.has(id)))
  // 現場參考：這個項目最近的工地回報或週報，沒有就用整案說明
  const refOf = (r) => {
    const s = reports.find((x) => r.ids.includes(x.item_id))
    if (s) return `${fmtMD(tsDay(s.created_at))} 工地回報（${s.reporter_name}）：${s.status}${s.new_date ? ` ${fmtDate(s.new_date)}` : ''}${s.reason ? `，${s.reason}` : ''}`
    const x = refs.find((y) => r.ids.includes(y.item_id)) || refs.find((y) => !y.item_id && y.case_id === r.case_id && (!y.unit || y.unit === r.ou))
    return x ? `${fmtMD(x.report_date)} 週報：${x.note}` : ''
  }
  const answer = async (a, yes, done) => {
    setMsg('')
    for (const id of a.all) {
      const r = await runOp('answer_ref', { p_id: id, p_yes: yes }, newOpId())
      if (!r.ok) { setMsg(`沒有存好：${r.error}`); reload(); return }
    }
    setMsg(done); reload()
  }
  const include = async (list, on) => {
    const mark = (v) => setInc((x) => ({ ...x, ...Object.fromEntries(list.map((a) => [alertKey(a), v])) }))
    mark(on); setMsg('')
    const r = await runOp('include_alerts', { p_meeting: mt.next, p_on: on, p_rows: list.flatMap(({ kind, case_id, item_id, ids }) => (item_id ? ids : [null]).map((id) => ({ kind, case_id, item_id: id }))) }, newOpId())
    if (!r.ok) { mark(!on); setMsg(`沒有存好：${r.error}`) }
  }
  const split = async (a, yes) => {
    setMsg('')
    const ids = yes ? a.ids : als.filter((x) => x.split && x.case_id === a.case_id).flatMap((x) => x.ids)
    const r = await runOp('split_alert', { p_case: a.case_id, p_items: ids, p_on: yes }, newOpId())
    if (r.ok) { setInc({}); setMsg(yes ? `${a.case_name}：已分開，請逐筆填寫` : `${a.case_name}：已改回一起填`); reload() } else setMsg(`沒有存好：${r.error}`)
  }
  const saved = (t) => { setDlg(null); setMsg(t); reload() }
  const sec = (k) => !f.g || f.g === k
  const p = { today, canEdit, refOf, onReply: (r) => setDlg({ t: 'reply', rows: [r] }), onAlert: (r) => setDlg({ t: 'alert', a: als.find((a) => a.kind === '過期未收' && a.ids.includes(r.id)) || sideAlert(r, today) }) }
  const left = C.filter((r) => !r.done)
  return (
    <>
      <H1 help={isAdmin ? 'm-week' : 'week'} doc="每週追蹤">每週追蹤</H1>
      <p className="muted">下次工務會議 {fmtDate(mt.next)}（四）。承辦請在 {mt.ask.slice(0, 4) === mt.next.slice(0, 4) ? fmtMD(mt.ask) : fmtDate(mt.ask)}（三）中午前問完工地。{!isAdmin && names.includes(profile.name) && '先列您承辦的案件；同事請假時，承辦選他的名字就能代填。'}</p>
      <div className="kpis three" role="group" aria-label="追蹤分類">
        {[['A', 'info', '兩週內要請款', A.length, total(A)], ['B', 'danger', '過期未收', B.length, total(B)], ['C', 'warning', '待工地更新日期', left.length, `${groups(left).length} 個案件要問`]].map(([k, c, t, n, s]) => (
          <button key={k} type="button" className={`kpi kpi--${c}`} aria-pressed={f.g === k} onClick={() => setF({ g: f.g === k ? '' : k })}><span>{t}</span><b>{n} 筆</b><small>{s}</small></button>))}
      </div>
      <div className="filters">
        <div className="seg" role="group" aria-label="土建／機電">
          {['', '土建', '機電'].map((u) => <button key={u} type="button" className="cz-btn cz-btn--sm" aria-pressed={f.u === u} onClick={() => setF({ u })}>{u || '全部'}</button>)}
        </div>
        <label className="sort">承辦 <select value={owner} onChange={(e) => setF({ o: e.target.value })}>
          <option value="all">全部承辦</option>{names.map((x) => <option key={x}>{x}</option>)}<option value="-">未指定</option></select></label>
        <input type="search" className="search" placeholder="搜尋案件、項目" aria-label="搜尋案件、項目" value={q} onChange={(e) => setQ(e.target.value)} />
        {isAdmin && <button type="button" className="cz-btn cz-btn--sm" onClick={() => setDlg({ t: 'owners' })}>各案承辦</button>}
        {isAdmin && <button type="button" className="cz-btn cz-btn--primary cz-btn--sm" onClick={() => setF({ v: 'report' })}>業主請款追蹤表</button>}
      </div>

      {!f.g && asks.length > 0 && (
        <section className="askp"><h2>請您確認：從週報看可能已可請款（{asks.length}）</h2><p className="muted">推測的，或比內控提前的項目。按「可請款」就會列進要請款清單。只有管理者看得到。</p>
          {asks.map((a) => { const r = byId.get(a.item_id); return (
            <div className="q" key={a.id}><span><b>{r.case_name}</b> {r.ou}｜{r.name}｜{money(r.amt)} {early(r, a)}<br /><span className="muted">{fmtMD(a.report_date)} 週報：{a.note}</span></span>
              <button type="button" className="cz-btn cz-btn--sm" onClick={() => answer(a, true, `${r.case_name}：已列為可請款`)}>可請款</button>
              <button type="button" className="cz-btn cz-btn--sm" onClick={() => answer(a, false, `${r.case_name}：先不列入`)}>還不行</button></div>) })}
        </section>)}

      {!f.g && <Alerts list={al} isAdmin={isAdmin} canEdit={canEdit} refOf={(a) => refOf(byId.get(a.ids[0]))} onInclude={include} onSplit={split} onFill={(a) => setDlg({ t: 'alert', a })} ask={ask} />}
      {sec('A') && <Section t="兩週內要請款" n={A.length} hint={`${fmtDate(addD(today))} 前到期，或承辦回報已可請款、已送件。`}>{A.length > 0 && <List rows={A} k="A" {...p} />}</Section>}
      {sec('B') && <Section t="過期未收" n={B.length} hint="已過原預定收款日，還沒收到款。問完業主請更新最新預計收款日，週表和當月預估會一起變。">{B.length > 0 && <List rows={B} k="B" {...p} />}</Section>}
      {sec('C') && <Section t="待工地更新日期" n={C.length} hint="原定日期已過。點案件展開，勾選後一次回覆。">
        {C.length > 0 && <div className="cg">{groups(C).map((g) => <CaseGroup key={`${g[0].case_id}|${g[0].ou}`} g={g} manager={cases.find((c) => c.id === g[0].case_id)?.site_manager} today={today} canEdit={canEdit} refOf={refOf} onSaved={saved} />)}</div>}</Section>}
      {!f.g && nexts.length > 0 && (
        <section><details className="wk" key={owner} open={owner !== 'all'}><summary>各案下一期（{nexts.length}）</summary>
          <p className="muted">問工地時順便確認有沒有提前。沒有提前就不用動；有提前再按「回覆進度」，選已可請款或填新日期。</p>
          <NextList rows={nexts} canEdit={canEdit} refOf={refOf} onReply={(r) => setDlg({ t: 'reply', rows: r.items })} /></details></section>)}
      {!f.g && F.length > 0 && <section><details className="wk"><summary>日期剛更新，兩週後才到期（{F.length}）</summary>
        {F.map((r) => <p key={r.id} className="f-line"><b>{r.case_name}</b> {r.both ? '' : r.unit}｜{r.name}｜{fmtDate(r.plan)}｜{money(r.amt)}{r.note && <span className="muted">　{r.note}</span>}</p>)}</details></section>}
      {!f.g && noDate > 0 && <p className="muted">另有 {noDate} 筆還沒有預估請款日，不列在這裡，<a href="#/cases?t=nofc">到案件頁看</a>。</p>}

      <Toast msg={msg} bad={msg.startsWith('沒有')} onClose={() => setMsg('')} />
      {dlg?.t === 'reply' && <ReplyDialog rows={dlg.rows} onClose={() => setDlg(null)} onSaved={saved} />}
      {dlg?.t === 'alert' && <AlertDialog a={dlg.a} item={byId.get(dlg.a.item_id)} today={today} onClose={() => setDlg(null)} onSaved={saved} />}
      {dlg?.t === 'owners' && <TrackersDialog cases={cases} items={items} onClose={() => setDlg(null)} onSaved={saved} />}
      {askEl}
    </>
  )
}
const addD = (d) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + 14); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
// 自建案、修繕的過期未收不列異常，但一樣可以填新日期
const sideAlert = (r, today) => ({ kind: '過期未收', case_id: r.case_id, item_id: r.id, ids: r.ids, case_name: r.case_name, name: r.name, amt: r.amt, days: r.lateDays ?? r.billed, reason: r.receipt_reason || '',
  date: r.latest_receipt_date >= today ? r.latest_receipt_date : null })
const early = (r, a) => {
  if (!r.forecast_date) return <span className="cz-tag">沒有內控日期</span>
  const n = Math.round((new Date(r.forecast_date) - new Date(a.report_date)) / 864e5)
  return n > 0 ? <span className="cz-tag cz-tag--info">比內控提前 {n} 天</span> : null
}
const groups = (xs) => { const m = new Map(); xs.forEach((r) => { const k = `${r.case_id}|${r.ou}`; if (!m.has(k)) m.set(k, []); m.get(k).push(r) }); return [...m.values()] }

const Section = ({ t, n, hint, children }) => <section><h2>{t}（{n}）</h2><p className="muted">{hint}</p>{n ? children : <p className="ok none">✓ 沒有項目</p>}</section>
const Who = ({ r }) => <span className="who">{r.ou !== r.unit || r.case_mode === '土機合併' ? '土建＋機電' : r.ou}・承辦 {r.owner || <span className="none-o">未指定</span>}</span>
// 合成一列的開「土建＋機電合併」頁籤並先勾好，直接按批次請款／收款就能一起登打
const hrefOf = (r) => `#/case/${encodeURIComponent(r.case_id)}?${r.ids.length > 1 ? `u=合併&sel=${r.ids.join(',')}` : `item=${r.id}${r.unit === '機電' ? '&u=機電' : ''}`}`

function List({ rows, k, today, canEdit, refOf, onReply, onAlert }) {
  const isA = k === 'A'
  return (
    <div className="cz-tablewrap stack"><table className="cz-table trk">
      <thead><tr><th>項目</th><th>{isA ? '預估請款日' : '最新預計收款日'}</th><th className="num">{isA ? '應請金額' : '未收金額'}</th><th>狀況</th><th>追蹤備註</th><th><span className="sr-only">動作</span></th></tr></thead>
      {groups(rows).map((g) => (
        <tbody key={`${g[0].case_id}|${g[0].ou}`}>
          <tr className="case-h"><td colSpan={6}><b>{g[0].case_name}</b><Who r={g[0]} /><span>{g.length} 筆 {money(g.reduce((s, r) => s + r.amt, 0))}</span></td></tr>
          {g.map((r) => {
            const ref = refOf(r)
            const n = isA && r.plan ? Math.round((new Date(r.plan) - new Date(today)) / 864e5) : null
            return (
              <tr key={r.id}>
                <td className="lead">{r.name}{r.tag && <> <span className="cz-tag">{r.tag}</span></>}</td>
                <td className="half" data-l={isA ? '預估請款日' : '最新預計收款日'}>{isA ? (n < 0 ? <span className="muted">原 {fmtDate(r.plan)}</span> : fmtDate(r.plan) || <span className="muted">未填</span>)
                  : r.due >= today ? fmtDate(r.due) : <span className="none-o">未定</span>}{!isA && <small className="dsub">原定 {fmtDate(r.orig) || '未填'}</small>}</td>
                <td className="num half" data-l={isA ? '應請金額' : '未收金額'}>{money(r.amt)}</td>
                <td data-l="狀況">{!isA ? <span className="cz-tag cz-tag--danger">{r.lateDays != null ? `過期 ${r.lateDays} 天` : `已請 ${r.billed} 天`}</span>
                  : r.st === '兩週內要請款' ? <span className="cz-tag cz-tag--info">{n === 0 ? '今天' : `${n} 天後`}</span>
                    : <span className={`cz-tag cz-tag--${r.st === '可請未請' ? 'danger' : r.st === '業主審核中' ? 'warning' : 'done'}`}>{r.st}{r.ready > 0 ? ` ${r.ready} 天` : ''}</span>}</td>
                <td className="nt" data-l="追蹤備註">{r.note}{ref && <small>現場參考 {ref}</small>}</td>
                <td className="act">{canEdit && (isA || r.amt >= 0) && <button type="button" className="cz-btn cz-btn--sm" onClick={() => (isA ? onReply(r) : onAlert(r))}>{isA ? '回覆進度' : '更新收款日'}</button>}
                  <a className="cz-btn cz-btn--sm" href={hrefOf(r)}>{canEdit ? (isA ? '登打請款' : '登打收款') : '查看'}</a></td>
              </tr>)
          })}
        </tbody>))}
    </table></div>
  )
}

function NextList({ rows, canEdit, refOf, onReply }) {
  return (
    <div className="cz-tablewrap stack"><table className="cz-table trk">
      <thead><tr><th>案件</th><th>下一期</th><th>預估請款日</th><th className="num">應請金額</th><th>備註</th><th><span className="sr-only">動作</span></th></tr></thead>
      <tbody>{rows.map((r) => { const ref = refOf(r); return (
        <tr key={r.id}>
          <td className="lead">{r.case_name}<Who r={r} /></td>
          <td data-l="下一期">{r.name}</td>
          <td className="half" data-l="預估請款日">{fmtDate(r.plan) || <span className="none-o">未填</span>}</td>
          <td className="num half" data-l="應請金額">{money(r.amt)}</td>
          <td className="nt" data-l="備註">{r.note}{ref && <small>現場參考 {ref}</small>}{r.noDate > 0 && <small>另有 {r.noDate} 筆沒有日期</small>}</td>
          <td className="act">{canEdit && <button type="button" className="cz-btn cz-btn--sm" onClick={() => onReply(r)}>回覆進度</button>}</td>
        </tr>) })}</tbody>
    </table></div>
  )
}

function CaseGroup({ g, manager, today, canEdit, refOf, onSaved }) {
  const [open, setOpen] = useKept(`g|${g[0].case_id}|${g[0].ou}`, false)
  const [sel, setSel] = useState(() => new Set())
  const x = g[0]
  const done = g.filter((r) => r.done).length
  const refs = [...new Set(g.map(refOf).filter(Boolean))]
  const first = g.map((r) => r.plan).sort()[0]
  const pick = (id, on) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })
  const picked = g.filter((r) => sel.has(r.id))
  return (
    <div className="cgrp">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ar" aria-hidden="true">▸</span><span><b>{x.case_name}</b> {x.case_mode === '土機合併' ? '' : x.ou}</span>
        <span className="r">{g.length - done} 筆待更新{done > 0 && <><br /><span className="ok">已回 {done}</span></>}</span>
        <span className="r hp">{money(g.reduce((s, r) => s + r.amt, 0))}</span>
        <span className="hp">承辦 {x.owner || <span className="none-o">未指定</span>}{manager && <><br /><span className="muted">問：{manager}</span></>}</span>
        <span className="hp">{refs.length > 0 && <>{refs[0]}<br /></>}<span className="muted">最早原定 {fmtDate(first)}</span></span>
      </button>
      {open && (
        <div className="cbody">
          {canEdit && <label className="it"><input type="checkbox" checked={sel.size === g.length} onChange={(e) => setSel(new Set(e.target.checked ? g.map((r) => r.id) : []))} /><b>全選</b></label>}
          {g.map((r) => (
            <label className="it" key={r.id}>{canEdit ? <input type="checkbox" checked={sel.has(r.id)} onChange={(e) => pick(r.id, e.target.checked)} /> : <span />}
              <span>{r.name}{r.tag && <> <span className="cz-tag">{r.tag}</span></>}</span><span className="r">{money(r.amt)}</span><span>原定 {fmtDate(r.plan)}</span>
              <span>{r.track_state === '暫時無法' ? <><span className={`cz-tag cz-tag--${r.done ? 'warning' : 'muted'}`}>{r.done ? '本週已回' : `${fmtMD(tsDay(r.track_at))} 回覆`}</span> {r.note}</> : <span className="muted">過期 {Math.round((new Date(today) - new Date(r.plan)) / 864e5)} 天</span>}</span></label>))}
          {canEdit && <ReplyForm rows={picked} onSaved={(t) => { setSel(new Set()); onSaved(t) }} />}
        </div>)}
    </div>
  )
}

const DAY = { 可請未請: '達成後', 進度落差過大: '超過內控日最久', 過期未收: '過期' }
function Alerts({ list, isAdmin, canEdit, refOf, onInclude, onSplit, onFill, ask }) {
  const [open, setOpen] = useKept('alerts', false)
  const on = list.filter((a) => a.on)
  const blank = list.filter((a) => !a.full).length
  if (!list.length) return <Section t="本週異常" n={0} hint="可請未請、進度落差過大、過期未收。" />
  const all = async () => {
    if (blank && !(await ask({ title: `全部列入 ${list.length} 列？`, body: `其中 ${blank} 列還沒填原因或日期。`, ok: '全部列入', safe: true }))) return
    onInclude(list.filter((a) => !a.on), true)
  }
  return (
    <section><h2>本週異常（{list.length}）</h2>
      <p className="muted">{ALERTS.map((k) => `${k} ${list.filter((a) => a.kind === k).length}`).join('、')} 列。承辦填原因/處理情形；預計請款日會自動帶入回覆進度的日期。管理者會前勾選的才會列入追蹤表。已列入 {on.length} 列{blank > 0 && `，${blank} 列還沒填完`}。</p>
      <details className="wk" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>展開填寫與確認</summary>
        {isAdmin && on.length < list.length && <p><button type="button" className="cz-btn cz-btn--sm" onClick={all}>全部列入</button></p>}
        {list.map((a, k) => { const ref = refOf(a); const first = a.split && !(list[k - 1]?.split && list[k - 1].case_id === a.case_id); return (
          <div className={`al${a.on ? ' on' : ''}`} key={alertKey(a)}>
            <div><span className={`cz-tag cz-tag--${a.kind === '可請未請' ? 'warning' : 'danger'}`}>{a.kind}</span> <b>{a.case_name}</b>　{money(a.amt)}　{a.split ? '超過內控日' : DAY[a.kind]} {a.days} 天　承辦 {a.owner || <span className="none-o">未指定</span>}
              <div>{a.name}</div>
              <dl><dt>原因/處理情形</dt><dd>{a.reason || <span className="muted">待填</span>}</dd><dt>{a.kind === '過期未收' ? '最新預計收款日' : '預計請款日'}</dt><dd>{a.when === '未定' ? <span className="muted">未定</span> : a.date ? fmtDate(a.date) : a.when}</dd></dl>
              {ref && <span className="muted">現場參考（不列入追蹤表）：{ref}</span>}</div>
            <div className="al-act">
              {isAdmin ? <label className="check"><input type="checkbox" checked={a.on} onChange={(e) => onInclude([a], e.target.checked)} /> 列入追蹤表</label> : a.on && <span className="cz-tag cz-tag--done">已列入追蹤表</span>}
              {canEdit && <button type="button" className="cz-btn cz-btn--sm" onClick={() => onFill(a)}>{a.multi ? '一起填' : '填寫'}</button>}
              {canEdit && a.multi && <button type="button" className="cz-btn cz-btn--sm" onClick={() => onSplit(a, true)}>分開填</button>}
              {canEdit && first && <button type="button" className="linkbtn" onClick={() => onSplit(a, false)}>改回一起填</button>}</div>
          </div>) })}
      </details></section>
  )
}
