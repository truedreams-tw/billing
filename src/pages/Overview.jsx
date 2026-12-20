import { useState } from 'react'
import * as XLSX from 'xlsx'
import { sb, fetchAll, money, pct, todayISO, addDays, downloadXlsx, replaceQuery } from '../lib.js'
import { Loading, LoadError, useLoad, H1 } from '../ui.jsx'

// 管理者總覽：年度請款／收款、每月趨勢、未收帳款帳齡、逾期未請
async function load() {
  const items = await fetchAll(() => sb.from('v_items')
    .select('id,case_id,case_name,company,unit,block_title,name,bill_date,invoice_date,invoice_amount,calc_amount,forecast_date,received,status,counts_revenue,closed,pz_shadow,excluded,excluded_note,excluded_at,excluded_by_name')
    .order('id'))
  const receipts = await fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount').order('id'))
  // 設定或年度目標讀不到時整頁顯示「讀取失敗、重試」，不用預設值硬算，避免數字錯了卻沒人發現
  const [{ data: s, error: e1 }, { data: targets, error: e2 }] = await Promise.all([sb.from('settings').select('*'), sb.from('annual_targets').select('*')])
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items, receipts, basis, targets: targets || [] }
}

const UNITS = ['土建', '機電']
const AGES = [['30 天內', 0, 30], ['31～60 天', 31, 60], ['61～90 天', 61, 90], ['超過 90 天', 91, 1e9]]
const days = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000)

function Bar({ v, max, label }) {
  const p = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0
  return <div className="bar" role="img" aria-label={label}><u style={{ width: `${p * 100}%` }} /></div>
}

export default function Overview({ params }) {
  const [st, reload] = useLoad(load, [])
  const thisYear = Number(todayISO().slice(0, 4))
  const [year, setYear0] = useState(() => Number(params?.get('y')) || thisYear)
  const setYear = (y) => { setYear0(y); replaceQuery('/overview', { y: y === thisYear ? '' : y }) }
  if (st.loading && !st.data) return <Loading what="總覽資料" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const { items, receipts, basis, targets } = st.data
  const today = todayISO()
  const Y = String(year)
  const byId = Object.fromEntries(items.map((i) => [i.id, i]))
  const rev = items.filter((i) => i.counts_revenue)
  const revDate = (i) => (basis === '發票日期' ? i.invoice_date || i.bill_date : i.bill_date)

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

  // 未收帳款帳齡（不含平轉未採用組，避免重複）
  const open = items.filter((i) => !i.pz_shadow && !i.excluded && i.bill_date && i.status !== '已收齊')
    .map((i) => ({ ...i, owe: Number(i.invoice_amount || 0) - Number(i.received || 0), age: days(i.bill_date, today) }))
    .filter((i) => i.owe > 1)
  const owe = open.reduce((s, i) => s + i.owe, 0)
  const aging = AGES.map(([t, a, b]) => { const xs = open.filter((i) => i.age >= a && i.age <= b); return [t, xs.length, xs.reduce((s, i) => s + i.owe, 0)] })
  const maxA = Math.max(1, ...aging.map((a) => a[2]))
  // 未收金額最多的案件
  const byCase = {}
  for (const i of open) { const k = i.case_id; byCase[k] = byCase[k] || { name: i.case_name, id: k, owe: 0, n: 0, old: 0 }; byCase[k].owe += i.owe; byCase[k].n += 1; byCase[k].old = Math.max(byCase[k].old, i.age) }
  const topCases = Object.values(byCase).sort((a, b) => b.owe - a.owe).slice(0, 10)
  // 逾期未請
  const excl = items.filter((i) => i.excluded).sort((a, b) => (a.case_id + (a.bill_date || '')).localeCompare(b.case_id + (b.bill_date || '')))
  const late = items.filter((i) => !i.pz_shadow && !i.excluded && !i.closed && !i.bill_date && i.forecast_date && i.forecast_date < today)
  const soon = items.filter((i) => !i.pz_shadow && !i.excluded && !i.closed && !i.bill_date && i.forecast_date && i.forecast_date >= today && i.forecast_date <= addDays(today, 30))
  const sumEst = (xs) => xs.reduce((s, i) => s + Number(i.invoice_amount ?? i.calc_amount ?? 0), 0)

  const exportX = () => {
    downloadXlsx(XLSX, [
      [`${Y} 每月請收款`, [['月份', '土建目標', '土建請款', '土建收款', '機電目標', '機電請款', '機電收款', '請款合計', '收款合計'],
        ...mRows.map((r) => [r.ym, r.t土建 || '', r.b土建, r.r土建, r.t機電 || '', r.b機電, r.r機電, r.b, r.r]),
        ['合計', mRows.reduce((s, r) => s + r.t土建, 0), mRows.reduce((s, r) => s + r.b土建, 0), mRows.reduce((s, r) => s + r.r土建, 0), mRows.reduce((s, r) => s + r.t機電, 0), mRows.reduce((s, r) => s + r.b機電, 0), mRows.reduce((s, r) => s + r.r機電, 0), yb, yr]]],
      ['未收帳款帳齡', [['天數', '筆數', '未收金額'], ...aging]],
      ['未收金額前十案件', [['案件', '筆數', '未收金額', '最久天數'], ...topCases.map((c) => [c.name, c.n, c.owe, c.old])]],
    ], `請收款總覽-${Y}.xlsx`)
  }
  const years = [thisYear - 2, thisYear - 1, thisYear, thisYear + 1]
  return (
    <>
      <H1 doc="總覽">總覽 {Y} 年</H1>
      <div className="toolbar">
        <div className="cz-field"><label htmlFor="yr">年度</label>
          <select id="yr" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y} 年</option>)}
          </select>
        </div>
        <button type="button" className="cz-btn cz-btn--primary" onClick={exportX}>匯出 Excel</button>
      </div>
      <div className="cz-focus">
        <div className="cz-focus__main"><p>{Y} 年請款合計（依{basis}）</p><b>{money(yb)}</b></div>
        <div><p>{Y} 年收款合計</p><b>{money(yr)}</b></div>
        <div><p>目前未收帳款</p><b>{money(owe)}</b></div>
      </div>
      {yt > 0 ? <p className="muted">土建＋機電年度目標 {money(yt)}，合計達成 {pct(yb / yt)}。</p> : <p className="muted">{Y} 年目標尚未設定，所以不顯示達成率。</p>}

      <p className="muted">只計入算營業額的區塊（自建、修繕與平轉未採用的那組不計）。土建、機電分開看，目標也分開。</p>
      {UNITS.map((u) => {
        const yb_ = mRows.reduce((s, r) => s + r[`b${u}`], 0)
        const yr_ = mRows.reduce((s, r) => s + r[`r${u}`], 0)
        const yt_ = mRows.reduce((s, r) => s + r[`t${u}`], 0)
        const max_ = Math.max(1, ...mRows.map((r) => Math.max(r[`b${u}`], r[`r${u}`], r[`t${u}`])))
        let cb = 0; let ct = 0
        return (
          <section key={u} className="ov-unit">
            <div className="unit-hd"><h2><span aria-hidden="true">{u === '土建' ? '🏗️' : '⚡'} </span>{u}</h2></div>
            <div className="cz-focus">
              <div className="cz-focus__main"><p>{Y} 年{u}請款</p><b>{money(yb_)}</b></div>
              <div><p>{u}年度目標</p><b>{yt_ ? money(yt_) : '未設定'}</b></div>
              <div><p>目標達成</p><b>{yt_ ? pct(yb_ / yt_) : '-'}</b></div>
            </div>
            <p className="muted">{Y} 年{u}收款 {money(yr_)}</p>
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
                        <td className="num half" data-l="請款"><b>{money(r[`b${u}`])}</b></td>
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
          </section>
        )
      })}
      <p className="muted legend"><span className="sw sw-b" />請款　<span className="sw sw-r" />收款</p>

      <h2>未收帳款帳齡</h2>
      <p className="muted">依請款日到今天的天數分組，共 {open.length} 筆、{money(owe)} 元。</p>
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>天數</th><th className="num">筆數</th><th className="num">未收金額</th><th className="mob-hide" /></tr></thead>
          <tbody>
            {aging.map(([t, n, v]) => (
              <tr key={t}><td className="lead">{t}</td><td className="num half" data-l="筆數">{n}</td><td className="num half" data-l="未收金額">{money(v)}</td>
                <td className="mob-hide bars"><Bar v={v} max={maxA} label={`${t} ${money(v)}`} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>未收金額最多的案件</h2>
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
      <p className="muted">明細請看「我的待辦」與「週表」。</p>

      <h2 id="excluded">排除追蹤的項目（{excl.length} 筆）</h2>
      <p className="muted">這些項目不出現在待辦、未收帳款、帳齡與週表的請款中；已請款的營業額照算。要恢復，到該案件勾選項目後按「恢復列入」。</p>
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
                    <td className="half" data-l="請款日">{i.bill_date ? i.bill_date.replaceAll('-', '/') : ''}</td>
                    <td className="num half" data-l="發票金額">{money(i.invoice_amount)}</td>
                    <td className="num half" data-l="未收">{money(Math.max(0, Number(i.invoice_amount || 0) - Number(i.received || 0)))}</td>
                    <td className="wrap-txt" data-l="原因">{i.excluded_note || ''}{i.excluded_at ? <div className="muted">{i.excluded_by_name || ''} {i.excluded_at.slice(0, 10).replaceAll('-', '/')}</div> : null}</td>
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
