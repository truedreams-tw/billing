import { useState, useRef, useEffect } from 'react'
import * as XLSX from 'xlsx'
import { sb, fetchAll, money, pct, fmtDate, fmtYM, rocY, todayISO, addDays, downloadXlsx, replaceQuery, loadRevAdj } from '../lib.js'
import { Loading, LoadError, useLoad, H1 } from '../ui.jsx'
import { entryItems } from '../pz.js'
import { ProgressExportButton } from './ProgressExport.jsx'
import { isUnbilled, planDate, revDate as revDateOf, usesFallbackDate, AGING, agingBucket, isOpenAR, openAmount, billedDays } from '../rules.js'

// 管理者總覽：年度請款／收款、每月趨勢、未收帳款帳齡、逾期未請
async function load() {
  // 互不相關的資料同時讀取。設定或年度目標讀不到時整頁顯示「讀取失敗、重試」，不用預設值硬算
  const [items, receipts, { data: s, error: e1 }, { data: targets, error: e2 }, adj] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,company,unit,block_title,name,bill_date,invoice_date,invoice_amount,calc_amount,forecast_date,site_forecast_date,received,status,counts_revenue,closed,pz_shadow,pz_of,excluded,excluded_note,excluded_at,excluded_by_name')
      .order('id')),
    fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount').order('id')),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'), loadRevAdj(),
  ])
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items, receipts, adj, basis, targets: targets || [], at: new Date() }
}

const UNITS = ['土建', '機電']

function Bar({ v, max, label }) {
  const p = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0
  return <div className="bar" role="img" aria-label={label}><u style={{ width: `${p * 100}%` }} /></div>
}

export default function Overview({ params }) {
  const [st, reload] = useLoad(load, [])
  const thisYear = Number(todayISO().slice(0, 4))
  const [year, setYear0] = useState(() => Number(params?.get('y')) || thisYear)
  const setYear = (y) => { setYear0(y); setDrill(null); replaceQuery('/overview', { y: y === thisYear ? '' : y }) }
  // 點金額看明細：明細顯示在該區下方，關閉後回到原處
  const [drill, setDrill] = useState(null)
  const drillRef = useRef(null)
  useEffect(() => { if (drill) drillRef.current?.scrollIntoView({ block: 'nearest' }) }, [drill])
  if (st.loading && !st.data) return <Loading what="總覽資料" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const { items, receipts, adj, basis, targets, at } = st.data
  const today = todayISO()
  const Y = String(year)
  const byId = Object.fromEntries(items.map((i) => [i.id, i]))
  const rev = [...items, ...adj].filter((i) => i.counts_revenue)
  const revDate = (i) => revDateOf(i, basis)
  const fallback = rev.filter((i) => usesFallbackDate(i, basis) && revDate(i)?.startsWith(Y))

  // 每月請款／收款（只算營業額區塊）
  const months = Array.from({ length: 12 }, (_, k) => `${Y}-${String(k + 1).padStart(2, '0')}`)
  const mRows = months.map((ym) => {
    const r = { ym }
    for (const u of UNITS) {
      r[`b${u}`] = rev.filter((i) => i.unit === u && revDate(i)?.startsWith(ym)).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
      r[`r${u}`] = receipts.filter((x) => byId[x.item_id]?.counts_revenue && byId[x.item_id].unit === u && x.receipt_date.startsWith(ym)).reduce((s, x) => s + Number(x.amount), 0)
      r[`t${u}`] = targets.filter((t) => t.ym === ym && t.unit === u).reduce((s, t) => s + Number(t.target || 0), 0)
    }
    r.b = r.b土建 + r.b機電; r.r = r.r土建 + r.r機電; r.t = r.t土建 + r.t機電
    return r
  })
  const yb = mRows.reduce((s, r) => s + r.b, 0)
  const yr = mRows.reduce((s, r) => s + r.r, 0)
  const yt = mRows.reduce((s, r) => s + r.t, 0)

  // 未收帳款帳齡：跟業主收的錢，平轉案用機電合約的發票金額（12/23 Elvis 定），營業額才用平轉
  const invItems = entryItems(items)
  const open = invItems.filter(isOpenAR)
    .map((i) => ({ ...i, owe: openAmount(i), age: billedDays(i, today) }))
    .filter((i) => Math.abs(i.owe) > 1) // 還沒沖抵的追減是負數，從未收扣掉
  const owe = open.reduce((s, i) => s + i.owe, 0)
  const agingRows = AGING.map(([t], k) => { const xs = open.filter((i) => agingBucket(i, today) === k).sort((a, b) => b.age - a.age); return { t, xs, v: xs.reduce((s, i) => s + i.owe, 0) } })
  const aging = agingRows.map((r) => [r.t, r.xs.length, r.v])
  const maxA = Math.max(1, ...aging.map((a) => a[2]))
  // 未收金額最多的案件
  const byCase = {}
  for (const i of open) { const k = i.case_id; byCase[k] = byCase[k] || { name: i.case_name, id: k, owe: 0, n: 0, old: 0 }; byCase[k].owe += i.owe; byCase[k].n += 1; byCase[k].old = Math.max(byCase[k].old, i.age) }
  const topCases = Object.values(byCase).sort((a, b) => b.owe - a.owe).slice(0, 10)
  // 逾期未請
  const excl = invItems.filter((i) => i.excluded).sort((a, b) => (a.case_id + (a.bill_date || '')).localeCompare(b.case_id + (b.bill_date || '')))
  const late = items.filter((i) => isUnbilled(i) && planDate(i) && planDate(i) < today)
  const soon = items.filter((i) => isUnbilled(i) && planDate(i) && planDate(i) >= today && planDate(i) <= addDays(today, 30))
  const sumEst = (xs) => xs.reduce((s, i) => s + Number(i.invoice_amount ?? i.calc_amount ?? 0), 0)

  const exportX = () => {
    downloadXlsx(XLSX, [
      [`${rocY(Y)} 每月請收款`, [['月份', '土建目標', '土建請款', '土建收款', '機電目標', '機電請款', '機電收款', '請款合計', '收款合計'],
        ...mRows.map((r) => [fmtYM(r.ym), r.t土建 || '', r.b土建, r.r土建, r.t機電 || '', r.b機電, r.r機電, r.b, r.r]),
        ['合計', mRows.reduce((s, r) => s + r.t土建, 0), mRows.reduce((s, r) => s + r.b土建, 0), mRows.reduce((s, r) => s + r.r土建, 0), mRows.reduce((s, r) => s + r.t機電, 0), mRows.reduce((s, r) => s + r.b機電, 0), mRows.reduce((s, r) => s + r.r機電, 0), yb, yr]]],
      ['未收帳款帳齡', [['天數', '筆數', '未收金額'], ...aging]],
      ['未收金額前十案件', [['案件', '筆數', '未收金額', '最久天數'], ...topCases.map((c) => [c.name, c.n, c.owe, c.old])]],
    ], `請收款總覽-${rocY(Y)}.xlsx`)
  }
  const years = [thisYear - 2, thisYear - 1, thisYear, thisYear + 1]
  return (
    <>
      <H1 help="m-numbers" doc="總覽">總覽 {rocY(Y)} 年</H1>
      <div className="toolbar">
        <div className="cz-field"><label htmlFor="yr">年度</label>
          <select id="yr" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{rocY(y)} 年</option>)}
          </select>
        </div>
        <button type="button" className="cz-btn cz-btn--primary" onClick={exportX}>匯出 Excel</button>
        <ProgressExportButton />
      </div>
      <div className="cz-focus">
        <div className="cz-focus__main"><p>{rocY(Y)} 年請款合計（依{basis}）</p><b>{money(yb)}</b></div>
        <div><p>{rocY(Y)} 年收款合計</p><b>{money(yr)}</b></div>
        <div><p>目前未收帳款</p><b>{money(owe)}</b></div>
      </div>
      <p className="muted basis-note">營業額依<b>{basis}</b>歸月{basis === '發票日期' ? '；沒填發票日期的改用請款日' : ''}。資料截至 {at.toLocaleString('zh-TW', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}，重新整理可更新。
        {fallback.length > 0 && <> <button type="button" className="linkbtn" onClick={() => setDrill({ k: 'fb', title: `${rocY(Y)} 年缺發票日期、改用請款日的項目`, rows: fallback, col: 'bill' })}>{fallback.length} 筆改用請款日</button></>}</p>
      {yt > 0 ? <p className="muted">土建＋機電年度目標 {money(yt)}，合計達成 {pct(yb / yt)}。</p> : <p className="muted">{rocY(Y)} 年目標尚未設定，所以不顯示達成率。</p>}

      <p className="muted">只計入算營業額的區塊（自建、修繕與平轉未採用的那組不計）。土建、機電分開看，目標也分開。</p>
      {UNITS.map((u) => {
        const yb_ = mRows.reduce((s, r) => s + r[`b${u}`], 0)
        const yr_ = mRows.reduce((s, r) => s + r[`r${u}`], 0)
        const yt_ = mRows.reduce((s, r) => s + r[`t${u}`], 0)
        const max_ = Math.max(1, ...mRows.map((r) => Math.max(r[`b${u}`], r[`r${u}`], r[`t${u}`])))
        let cb = 0; let ct = 0
        return (
          <section key={u} className="ov-unit">
            <div className="unit-hd"><h2>{u}</h2></div>
            <div className="cz-focus">
              <div className="cz-focus__main"><p>{rocY(Y)} 年{u}請款</p><b>{money(yb_)}</b></div>
              <div><p>{u}年度目標</p><b>{yt_ ? money(yt_) : '未設定'}</b></div>
              <div><p>目標達成</p><b>{yt_ ? pct(yb_ / yt_) : '-'}</b></div>
            </div>
            <p className="muted">{rocY(Y)} 年{u}收款 {money(yr_)}</p>
            <div className="cz-tablewrap stack">
              <table className="cz-table">
                <thead><tr><th>月份</th><th className="num">目標</th><th className="num">請款</th><th className="num">當月達成</th><th className="num">累計達成</th><th className="num">收款</th><th className="mob-hide">請款／收款</th></tr></thead>
                <tbody>
                  {mRows.map((r) => {
                    cb += r[`b${u}`]; ct += r[`t${u}`]
                    return (
                      <tr key={r.ym}>
                        <td className="lead">{Number(r.ym.slice(5))} 月</td>
                        <td className="num half" data-l="目標">{r[`t${u}`] ? money(r[`t${u}`]) : '-'}</td>
                        <td className="num half" data-l="請款">{r[`b${u}`] ? <button type="button" className="linkbtn num-btn" onClick={() => setDrill({ k: `m${u}${r.ym}`, title: `${u} ${Number(r.ym.slice(5))} 月請款明細`, rows: rev.filter((i) => i.unit === u && revDate(i)?.startsWith(r.ym)), col: 'bill', at: u })}><b>{money(r[`b${u}`])}</b></button> : <b>0</b>}</td>
                        <td className="num half" data-l="當月達成">{r[`t${u}`] ? pct(r[`b${u}`] / r[`t${u}`]) : '-'}</td>
                        <td className="num half" data-l="累計達成">{ct ? pct(cb / ct) : '-'}</td>
                        <td className="num half" data-l="收款">{money(r[`r${u}`])}</td>
                        <td className="mob-hide bars"><Bar v={r[`b${u}`]} max={max_} label={`請款 ${money(r[`b${u}`])}`} /><Bar v={r[`r${u}`]} max={max_} label={`收款 ${money(r[`r${u}`])}`} /></td>
                      </tr>
                    )
                  })}
                  <tr className="sum"><td className="lead">合計</td><td className="num half" data-l="目標">{yt_ ? money(yt_) : '-'}</td><td className="num half" data-l="請款">{money(yb_)}</td><td className="num half" data-l="當月達成" /><td className="num half" data-l="累計達成">{yt_ ? pct(yb_ / yt_) : '-'}</td><td className="num half" data-l="收款">{money(yr_)}</td><td className="mob-hide" /></tr>
                </tbody>
              </table>
            </div>
            {drill?.at === u && <Drill d={drill} refEl={drillRef} onClose={() => setDrill(null)} />}
          </section>
        )
      })}
      <p className="muted legend"><span className="sw sw-b" />請款　<span className="sw sw-r" />收款</p>

      <h2>未收帳款帳齡</h2>
      <p className="muted">依請款日到今天的天數分組，共 {open.length} 筆、{money(owe)} 元。以發票金額計，平轉案用機電合約，不用平轉金額。</p>
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>天數</th><th className="num">筆數</th><th className="num">未收金額</th><th className="mob-hide" /></tr></thead>
          <tbody>
            {aging.map(([t, n, v], k) => (
              <tr key={t}><td className="lead">{t}</td><td className="num half" data-l="筆數">{n}</td>
                <td className="num half" data-l="未收金額">{n ? <button type="button" className="linkbtn num-btn" onClick={() => setDrill({ k: `a${k}`, title: `未收 ${t} 明細`, rows: agingRows[k].xs, col: 'owe', at: 'aging' })}>{money(v)}</button> : money(v)}</td>
                <td className="mob-hide bars"><Bar v={v} max={maxA} label={`${t} ${money(v)}`} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>

      {drill?.at === 'aging' && <Drill d={drill} refEl={drillRef} onClose={() => setDrill(null)} />}
      {drill?.k === 'fb' && <Drill d={drill} refEl={drillRef} onClose={() => setDrill(null)} />}

      <h2>未收金額前十大案件</h2>
      {topCases.length === 0 ? <p className="ok none">✓ 沒有未收帳款</p> : (
        <div className="cz-tablewrap stack">
          <table className="cz-table">
            <thead><tr><th>案件</th><th className="num">筆數</th><th className="num">未收金額</th><th className="num">最久天數</th></tr></thead>
            <tbody>
              {topCases.map((c) => (
                <tr key={c.id} className="click" onClick={() => { location.hash = `#/case/${encodeURIComponent(c.id)}` }}>
                  <td className="lead"><a href={`#/case/${encodeURIComponent(c.id)}`} onClick={(e) => e.stopPropagation()}>{c.name}</a></td>
                  <td className="num half" data-l="筆數">{c.n}</td><td className="num half" data-l="未收金額">{money(c.owe)}</td>
                  <td className="num half" data-l="最久天數">{c.old} 天</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>請款進度</h2>
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>狀況</th><th className="num">筆數</th><th className="num">預估金額</th></tr></thead>
          <tbody>
            <tr><td className="lead">已過預估日、還沒請款</td><td className="num half" data-l="筆數">{late.length}</td><td className="num half" data-l="預估金額">{money(sumEst(late))}</td></tr>
            <tr><td className="lead">30 天內預估要請款</td><td className="num half" data-l="筆數">{soon.length}</td><td className="num half" data-l="預估金額">{money(sumEst(soon))}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="muted">明細請看「每週追蹤」與「週表」。</p>

      <h2 id="excluded">排除追蹤的項目（{excl.length} 筆）</h2>
      <p className="muted">這些項目不出現在每週追蹤、未收帳款、帳齡與週表的請款中；已請款的營業額照算。要恢復，到該案件勾選項目後按「恢復追蹤」。</p>
      {excl.length === 0 ? <p className="muted none">沒有排除追蹤的項目。</p> : (
        <details className="excl">
          <summary className="cz-btn">展開清單（未收合計 {money(excl.reduce((a, i) => a + Math.max(0, Number(i.invoice_amount || 0) - Number(i.received || 0)), 0))}）</summary>
          <div className="cz-tablewrap stack">
            <table className="cz-table">
              <thead><tr><th>案件</th><th>項目</th><th>請款日</th><th className="num">發票金額</th><th className="num">未收</th><th>原因</th></tr></thead>
              <tbody>
                {excl.map((i) => (
                  <tr key={i.id} className="click" onClick={() => { location.hash = `#/case/${encodeURIComponent(i.case_id)}?item=${i.id}` }}>
                    <td className="lead"><a href={`#/case/${encodeURIComponent(i.case_id)}?item=${i.id}`} onClick={(e) => e.stopPropagation()}>{i.case_name}</a>　<span className="muted">{i.unit}</span></td>
                    <td className="wrap-txt">{i.block_title}｜{i.name}</td>
                    <td className="half" data-l="請款日">{fmtDate(i.bill_date)}</td>
                    <td className="num half" data-l="發票金額">{money(i.invoice_amount)}</td>
                    <td className="num half" data-l="未收">{money(Math.max(0, Number(i.invoice_amount || 0) - Number(i.received || 0)))}</td>
                    <td className="wrap-txt" data-l="原因">{i.excluded_note || ''}{i.excluded_at ? <div className="muted">{i.excluded_by_name || ''} {fmtDate(i.excluded_at.slice(0, 10))}</div> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  )
}

// 金額明細：點總覽上的金額展開
function Drill({ d, refEl, onClose }) {
  const total = d.rows.reduce((s, i) => s + (d.col === 'owe' ? Number(i.owe || 0) : Number(i.invoice_amount || 0)), 0)
  return (
    <div className="drill" ref={refEl} tabIndex={-1}>
      <div className="drill-hd"><h3>{d.title}（{d.rows.length} 筆・{money(total)}）</h3><button type="button" className="cz-btn cz-btn--sm" onClick={onClose}>收起明細</button></div>
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>案件／項目</th><th>請款日</th><th>發票日期</th><th className="num">{d.col === 'owe' ? '未收金額' : '發票金額'}</th>{d.col === 'owe' && <th className="num">已請天數</th>}</tr></thead>
          <tbody>{d.rows.map((i) => {
            const href = `#/case/${encodeURIComponent(i.case_id)}?item=${i.id}${i.unit === '機電' ? '&u=機電' : ''}`
            return (
              <tr key={i.id}>
                <td className="lead wrap-txt"><a href={href}>{i.case_name}</a> <span className="cz-tag">{i.unit}</span><div className="muted">{i.block_title}｜{i.name}</div></td>
                <td className="dt half" data-l="請款日">{fmtDate(i.bill_date)}</td>
                <td className="dt half" data-l="發票日期">{i.invoice_date ? fmtDate(i.invoice_date) : <span className="muted">未填</span>}</td>
                <td className="num half" data-l={d.col === 'owe' ? '未收金額' : '發票金額'}>{money(d.col === 'owe' ? i.owe : i.invoice_amount)}</td>
                {d.col === 'owe' && <td className="num half" data-l="已請天數">{i.age} 天</td>}
              </tr>
            )
          })}</tbody>
        </table>
      </div>
    </div>
  )
}
