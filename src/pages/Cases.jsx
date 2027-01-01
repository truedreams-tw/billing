import { useEffect, useRef, useState } from 'react'
import { sb, fetchAll, money, pct, pct0, fmtDate, todayISO, replaceQuery } from '../lib.js'
import { Loading, LoadError, useLoad, H1, Icon, More } from '../ui.jsx'
import { isUnbilled, planDate, isLateUnpaid, modeLabel, MODES, BILL_FILTERS } from '../rules.js'
import { byCaseNo } from '../progress.js'
import { summarize } from './caseParts.jsx'
import ProgressExport from './ProgressExport.jsx'
import { recentCases } from './recent.js'

async function load() {
  const [cs, bs] = await Promise.all([
    sb.from('cases').select('id,name,company,mode,category,closed').order('sort').order('id'),
    sb.from('blocks').select('id,case_id,unit,kind,contract_amount,pz_of').order('id'),
  ])
  if (cs.error) throw cs.error
  if (bs.error) throw bs.error
  const items = await fetchAll(() => sb.from('v_items')
    .select('id,case_id,block_id,forecast_date,site_forecast_date,bill_date,expected_receipt_date,latest_receipt_date,invoice_amount,prepay_deduct,retention_deduct,received,pz_shadow,excluded,closed')
    .order('id'))
  return { cases: cs.data, blocks: bs.data, items }
}

// 篩選判斷寫在（rules.js BILL_FILTERS）
const TABS = [['', '進行中'], ...BILL_FILTERS.map((x) => [x.k, x.t]), ['unpaid', '有過期未收'], ['closed', '已結案']]
// 類型：合約分法加上自建、修繕；系統裡沒有的類型不列
const KINDS = [...MODES.map(([k, t]) => [k, t, (c) => modeLabel(c.mode) === t]), ['自建', '自建案', (c) => c.category === '自建'], ['修繕', '修繕', (c) => c.category === '修繕']]
const SORTS = { next: '下次預估請款日', open: '已請未收', billed: '已請比例', no: '案號' }

// 電腦寫到小數兩位；手機一行要放兩個比例和日期，只寫整數
const Pc = ({ v }) => <><span className="mob-hide">{pct(v)}</span><span className="mob-only">{pct0(v)}</span></>

export default function Cases({ params, isAdmin, canExport }) {
  const [st, reload] = useLoad(load, [], 'cases')
  const [tab, setTab0] = useState(params?.get('t') || '')
  const [co, setCo0] = useState(params?.get('co') || '')
  const [kind, setKind0] = useState(params?.get('y') || '')
  const [sort, setSort0] = useState(params?.get('s') || 'next')
  const [more, setMore] = useState(false) // 手機：展開公司、類型、排序
  const [px, setPx] = useState(false)
  const strip = useRef(null)
  // 手機的狀態列可左右滑：選中的那一格要看得到
  const ready = !!st.data
  useEffect(() => { const b = strip.current?.querySelector('[aria-pressed=true]'); if (b) strip.current.scrollLeft = b.offsetLeft - 48 }, [ready, tab])
  const qs = (o) => replaceQuery('/cases', { t: tab, co, y: kind, s: sort === 'next' ? '' : sort, ...o })
  const setKind = (v) => { setKind0(v); qs({ y: v }) }
  const setTab = (v) => { setTab0(v); qs({ t: v }) }
  const setCo = (v) => { setCo0(v); qs({ co: v }) }
  const setSort = (v) => { setSort0(v); qs({ s: v === 'next' ? '' : v }) }
  if (st.loading && !st.data) return <Loading what="案件" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const today = todayISO()
  const { cases, blocks, items } = st.data
  const rows = cases.map((c) => {
    const bs = blocks.filter((b) => b.case_id === c.id)
    const its = items.filter((i) => i.case_id === c.id)
    const s = summarize(bs, its)
    const next = its.filter((i) => isUnbilled(i) && planDate(i)).map((i) => planDate(i)).sort()[0] || null
    const hit = Object.fromEntries(BILL_FILTERS.map((f) => [f.k, its.filter((i) => f.test(i, today)).length]))
    return { ...c, ...s, next, hit, lateBill: hit.late > 0, lateUnpaid: its.filter((i) => isLateUnpaid(i, today)).length }
  })
  const inTab = (c, k) => (k === 'closed' ? c.closed : !c.closed)
    && (!BILL_FILTERS.some((f) => f.k === k) || c.hit[k] > 0)
    && (k !== 'unpaid' || c.lateUnpaid > 0)
  const pool = rows.filter((c) => (!co || c.company === co)
    && (!kind || KINDS.find((x) => x[0] === kind)?.[2](c)))
  const list = pool.filter((c) => inTab(c, tab))
  const cmp = {
    next: (a, b) => (a.next || '9999').localeCompare(b.next || '9999') || b.open - a.open,
    open: (a, b) => b.open - a.open,
    billed: (a, b) => (a.contract ? a.billed / a.contract : 2) - (b.contract ? b.billed / b.contract : 2),
    no: byCaseNo,
  }[sort] || (() => 0)
  list.sort(cmp)
  const rc = recentCases().map((id) => rows.find((c) => c.id === id)).filter(Boolean)
  const used = [kind, co, sort !== 'next'].filter(Boolean).length
  const companies = [...new Set(cases.map((c) => c.company).filter(Boolean))]
  return (
    <>
      <div className="cases-hd">
        <H1 doc="案件">案件</H1>
        <button type="button" className="cz-btn cz-btn--sm mob-only filt-btn" aria-expanded={more} aria-controls="cases-filters" onClick={() => setMore(!more)}>
          <Icon><path d="M4 7h16M7 12h10M10 17h4" /></Icon>篩選{used > 0 && <b className="cnt">{used}</b>}</button>
        {canExport && <More>
          {isAdmin && <a className="cz-btn cz-btn--primary" href="#/new-case">＋新增案件</a>}
          <button type="button" className="cz-btn" onClick={() => setPx(true)}>匯出各案進度明細</button>
        </More>}
      </div>
      {px && <ProgressExport onClose={() => setPx(false)} />}
      {rc.length > 0 && <nav className="recent" aria-label="最近看過的案件"><span className="muted">最近看過</span>{rc.map((c) => <a key={c.id} href={`#/case/${encodeURIComponent(c.id)}`}>{c.name}</a>)}</nav>}
      <div className="seg strip" role="group" aria-label="篩選（數字是案件數）" ref={strip}>
        {TABS.map(([k, t]) => <button key={k} type="button" className="cz-btn cz-btn--sm" aria-pressed={tab === k} onClick={() => setTab(k)}>{t} <span className="n">{pool.filter((c) => inTab(c, k)).length}</span></button>)}
      </div>
      <div className={`filters fold${more ? ' open' : ''}`} id="cases-filters">
        <select aria-label="公司" value={co} onChange={(e) => setCo(e.target.value)}>
          <option value="">全部公司</option>{companies.map((x) => <option key={x}>{x}</option>)}
        </select>
        <select aria-label="類型" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">全部類型</option>{KINDS.filter(([k, , f]) => k === kind || cases.some(f)).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
        <label className="sort">排序
          <select value={sort} onChange={(e) => setSort(e.target.value)}>{Object.entries(SORTS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        </label>
      </div>
      {list.length === 0 ? <p className="muted none">找不到符合的案件。</p> : (
        <div className="cz-tablewrap stack">
          <table className="cz-table cases-t">
            <thead><tr><th className="lead">案件</th><th className="num">合約（含追加減）</th><th>合約收款進度</th><th className="num">已請未收</th><th>下次預估請款</th><th>狀況</th></tr></thead>
            <tbody>{list.map((c) => {
              const href = `#/case/${encodeURIComponent(c.id)}`
              const w = (v) => `${c.contract ? Math.max(0, Math.min(100, (v / c.contract) * 100)) : 0}%`
              return (
                <tr key={c.id} className="click" onClick={() => { location.hash = href }}>
                  <td className="lead wrap-txt"><a href={href} onClick={(e) => e.stopPropagation()}>{c.name}</a>{sort === 'no' && <span className="mob-only case-no"> {c.id}</span>}
                    <div className="muted">{c.id}・{c.company}・{modeLabel(c.mode)}{c.category !== '一般' ? `・${c.category}` : ''}</div></td>
                  <td className="num mob-hide">{money(c.contract)}</td>
                  <td className="pg">{c.contract ? <>
                    <div className="stack-bar sm" aria-hidden="true"><span className="sb-recv" style={{ width: w(Math.min(c.recv, c.contract)) }} /><span className="sb-open" style={{ width: w(Math.min(c.open, Math.max(0, c.contract - c.recv))) }} /></div>
                    <small className="muted pg-k"><span><i className="dot sb-recv" />已收 <Pc v={c.recv / c.contract} /></span>{c.open > 0 && <span><i className="dot sb-open" />已請未收 <Pc v={c.open / c.contract} /></span>}</small></> : <span className="muted">—</span>}</td>
                  <td className="num mob-hide">{c.open ? money(c.open) : ''}</td>
                  <td className="dt nx">{c.next && <span className="mob-only">下次<span className="nx-l">請款</span>&nbsp;</span>}{fmtDate(c.next)}{c.lateBill && <span className="mob-hide"> <span className="cz-tag cz-tag--danger">有逾期</span></span>}</td>
                  <td className="tg">{c.lateBill && tab !== 'late' && <span className="mob-only cz-tag cz-tag--danger">逾期 {c.hit.late} 筆</span>}{c.hit[tab] > 0 && <><span className="cz-tag">{c.hit[tab]} 筆{TABS.find((t) => t[0] === tab)[1]}</span> </>}{c.lateUnpaid > 0 ? <span className="cz-tag cz-tag--warning">{c.lateUnpaid} 筆過期未收</span> : c.closed ? <span className="cz-tag cz-tag--muted">已結案</span> : ''}</td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
      <p className="muted">共 {list.length} 案。進度只算主約＋追加減＋平轉，平轉案的機電以發票金額（機電合約）計；青綠＝已收，橘＝已請未收，灰＝未請款。</p>
    </>
  )
}
