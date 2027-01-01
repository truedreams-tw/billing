import { useEffect, useRef, useState } from 'react'
import { sb, fetchAll, money, pct } from '../lib.js'
import { Loading, LoadError, useLoad, useAsk, H1 } from '../ui.jsx'
import { modeLabel, unitsOf, openAmount } from '../rules.js'
import { pzFill } from '../pz.js'
import { useOp, SaveButtons, pctText } from './caseParts.jsx'
import { TableCard, TableSource, emptyTable, toBlocks, tableProblems, useTried, useAddTables, removeAsk } from './NewCase.jsx'

// 既有案件新增變更設計、附約、平轉合約（限管理者）。上傳、含稅／未稅、檢核都沿用新增案件。
// 平轉會改變機電營業額採用哪一組金額，存檔前要看得到影響。
const KINDS = ['變更設計', '附約', '平轉']
let seq = 0
const rk = () => `a${Date.now().toString(36)}${++seq}`

async function load(id) {
  const { data: c, error } = await sb.from('cases').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  if (!c) throw new Error('找不到這個案件，可能已改案號')
  const { data: blocks, error: e2 } = await sb.from('blocks').select('*').eq('case_id', id).order('seq').order('id')
  if (e2) throw e2
  const items = await fetchAll(() => sb.from('v_items').select('*').eq('case_id', id).order('block_seq').order('seq').order('id'))
  return { c, blocks, items }
}

export default function AddTables({ id }) {
  const [st, reload] = useLoad(() => load(id), [id])
  if (st.loading && !st.data) return <Loading what="案件資料" />
  if (st.error && !st.data) return <LoadError error={st.error} onRetry={reload} />
  return <Form {...st.data} />
}

const sumOf = (xs, f) => xs.reduce((s, x) => s + Number(f(x) || 0), 0)
// 機電營業額依某一組金額時，目前資料裡會計入的合約金額、已請款、未收
function mepView(blocks, items, kind) {
  const bs = blocks.filter((b) => b.unit === '機電' && b.kind === kind)
  const its = items.filter((i) => bs.some((b) => b.id === i.block_id) && !i.void_kind)
  const billed = its.filter((i) => i.bill_date)
  return { contract: sumOf(bs, (b) => b.contract_amount), n: billed.length, billed: sumOf(billed, (i) => i.invoice_amount), open: sumOf(billed.filter((i) => !i.excluded), openAmount) }
}

function Form({ c, blocks, items }) {
  const DRAFT = `addTables:${c.id}`
  const [f0, setF] = useState(() => { try { return JSON.parse(sessionStorage.getItem(DRAFT)) || { tables: [], retRow: true, basis: '' } } catch { return { tables: [], retRow: true, basis: '' } } })
  const [tried, markTried] = useTried()
  const [askEl, ask] = useAsk()
  const o = useOp()
  const saved = useRef(false)
  useEffect(() => { try { if (saved.current) return; if (f0.tables.length) sessionStorage.setItem(DRAFT, JSON.stringify(f0)); else sessionStorage.removeItem(DRAFT) } catch { /* 無法暫存就算了 */ } }, [f0, DRAFT])
  // 預付款、保留款沿用案件設定
  const f = { ...f0, prepay: c.has_prepay, preT: pctText(c.prepay_rate), retention: c.has_retention && c.retention_rate != null, retT: pctText(c.retention_rate) }
  const set = (patch) => { o.setErr(''); setF((x) => ({ ...x, ...patch })) }
  const setT = (k, patch) => { o.setErr(''); setF((x) => ({ ...x, tables: x.tables.map((t) => (t.k === k ? { ...t, ...patch } : t)) })) }
  const [addTo, hintOf] = useAddTables(f0.tables, (fn) => { o.setErr(''); setF((x) => ({ ...x, tables: fn(x.tables) })) })
  const add = (ts, errs) => addTo(ts.map((t) => (KINDS.includes(t.kind) ? t : { ...t, kind: '' })), errs)

  const mains = blocks.filter((b) => b.unit === '機電' && b.kind === '主約')
  const had = blocks.some((b) => b.unit === '機電' && b.kind === '平轉')
  // 平轉通常期別、比例和機電主約相同，只有金額不同
  const copyMain = (b) => {
    const src = items.filter((i) => i.block_id === b.id && !i.void_kind && i.ratio != null)
    const sum = sumOf(src, (i) => i.ratio)
    add([{ ...emptyTable(), kind: '平轉', use: '機電', from: `沿用「${b.title}」的期別和比例`, partial: sum < 0.9999,
      rows: src.map((i) => ({ k: rk(), name: i.name, ratioT: pctText(i.ratio), amount: null, forecast: i.bill_date ? null : i.forecast_date, note: '' })) }])
  }

  const tProbs = f.tables.map((t) => [...tableProblems(t, f), ...(t.kind === '平轉' && !mains.length ? [['kind', '這個案件沒有機電主約，不能加平轉合約']] : [])])
  const out = toBlocks(f, blocks.map((b) => b.title))
  const pz = out.filter((b) => b.kind === '平轉')
  const basis = f.basis || (had ? c.mep_revenue_basis : '')
  const probs = pz.length && !basis ? ['請選加了平轉以後，機電營業額依哪一份合約'] : []
  const count = probs.length + tProbs.reduce((s, x) => s + x.length, 0)
  const newMode = unitsOf(c.mode).length === 1 && out.some((b) => !unitsOf(c.mode).includes(b.unit)) ? '土機分開' : ''

  const M = mepView(blocks, items, '主約'); const P = mepView(blocks, items, '平轉')
  const before = had && c.mep_revenue_basis === '平轉' ? P : M
  // 期別、比例和機電主約相同的平轉表，資料庫會把已登的請款、收款自動帶入（每張主約只對應一張平轉表）
  const free = mains.filter((b) => !blocks.some((x) => x.pz_of === b.id))
  const fills = pz.map((b) => {
    for (const m of free) {
      const r = pzFill(b.items, b.contract, items.filter((i) => i.block_id === m.id), m.contract_amount)
      if (r) { free.splice(free.indexOf(m), 1); return r }
    }
    return null
  })
  const add0 = (k) => sumOf(fills.filter(Boolean), (r) => r[k])
  const auto = pz.length > 0 && fills.every(Boolean)
  const after = basis === '平轉' ? { contract: P.contract + sumOf(pz, (b) => b.contract), n: P.n + add0('n'), billed: P.billed + add0('billed'), open: P.open + add0('open') } : M
  // 換一份合約計算時，原本那份已請款的會整筆從營業額消失
  const fromL = before === P ? '平轉合約' : '機電主約'; const toL = basis === '平轉' ? '平轉合約' : '機電主約'
  const drops = basis && fromL !== toL && before.n > 0
  const mainBilled = items.filter((i) => mains.some((b) => b.id === i.block_id) && i.bill_date).length

  const done = () => {
    saved.current = true
    try { sessionStorage.removeItem(DRAFT) } catch { /* 無法清除就算了 */ }
    location.hash = `#/case/${encodeURIComponent(c.id)}${out[0] ? `?u=${encodeURIComponent(out[0].unit)}` : ''}`
  }
  const save = async () => {
    if (count) { markTried(); return o.setErr(`還有 ${count} 個地方要處理，處理完才能新增`) }
    const n = out.reduce((s, b) => s + b.items.length, 0)
    const body = [`${out.map((b) => `${b.kind}「${b.title}」含稅 ${money(b.contract)}`).join('；')}，共 ${n} 個請款項目。`]
    if (pz.length) body.push(`機電營業額依${basis === '平轉' ? '平轉' : '原機電'}合約，合約金額 ${money(before.contract)} → ${money(after.contract)}。`)
    if (drops) body.push(`${fromL}已請款的 ${before.n} 筆（${money(before.billed)}）會從營業額扣掉，包含以前月份，改以${toL}${auto && basis === '平轉' ? `自動帶入的請款（約 ${money(after.billed)}）` : '登錄的請款'}計算。`)
    if (!await ask({ title: `在「${c.name}」新增 ${out.length} 份合約？`, body: body.join(''), ok: '確認新增', cancel: '回去檢查', safe: !drops })) return undefined
    return o.run('add_case_blocks', { p_case: c.id, p_blocks: out, p_basis: pz.length ? basis : null, p_billed: pz.length ? mainBilled : null }, done)
  }
  const back = `#/case/${encodeURIComponent(c.id)}`

  return (
    <>
      <p><a href={back}>← 回到{c.name}</a></p>
      <H1 help="m-tables" doc={`${c.name}新增合約表`}>新增變更設計、附約、平轉合約 <span className="muted">{c.name}・{c.id}・{modeLabel(c.mode)}</span></H1>
      <p className="muted">變更設計和附約會計入營業額，但不列入案件進度百分比。一般追加減請回案件頁用「＋新增補充合約」。</p>
      {c.has_prepay && c.prepay_rate == null && <p className="warn-line">這個案件有扣回預付款，但還沒填比例。如果新的表比例合計超過 100%，請先到案件設定填扣回比例。</p>}
      {c.has_retention && c.retention_rate == null && <p className="warn-line">這個案件有扣保留款，但還沒填比例，所以不會自動加「核退保留款」。需要的話請先到案件設定填比例，或自己加一列。</p>}

      <section className="nc-sec">
        <h2>1. 付款比例表</h2>
        <TableSource onAdd={add}>
          {mains.map((b) => <button key={b.id} type="button" className="cz-btn" onClick={() => copyMain(b)}>平轉：沿用{mains.length > 1 ? `「${b.title}」` : '機電主約'}的期別和比例</button>)}
        </TableSource>
        {f.retention && <label className="check"><input type="checkbox" checked={f.retRow} onChange={(e) => set({ retRow: e.target.checked })} /> 變更設計、平轉表最後加一列「核退保留款」（合約金額 × {pct(c.retention_rate)}）</label>}
        {f.tables.map((t, i) => <TableCard key={t.k} t={t} no={i + 1} f={f} probs={tProbs[i]} tried={tried} kinds={KINDS} hint={hintOf(t.k)}
          set={(p) => setT(t.k, p)} onRemove={async () => { if (await removeAsk(ask, t, i)) set({ tables: f.tables.filter((x) => x.k !== t.k) }) }} />)}
      </section>

      {pz.length > 0 && mains.length > 0 && <section className="nc-sec">
        <h2>2. 平轉對機電營業額的影響</h2>
        <fieldset className="cz-field nc-tax" data-bad={tried && probs.length > 0}>
          <legend>加了平轉以後，機電營業額依哪一份合約</legend>
          <div className="seg" role="group" aria-label="機電營業額依據">
            {[['平轉', '平轉合約'], ['原機電', '原機電合約']].map(([v, l]) => <button key={v} type="button" className="cz-btn cz-btn--sm" aria-pressed={basis === v} onClick={() => set({ basis: v })}>{l}</button>)}
          </div>
          {tried && probs.length > 0 && <p className="cz-error">{probs[0]}</p>}
          <p className="cz-hint">沒選到的那一份仍會留在案件頁，但不計營業額，也不列入每週追蹤和未收帳款。{had ? `目前依${c.mep_revenue_basis === '平轉' ? '平轉' : '原機電'}合約。` : ''}</p>
        </fieldset>
        <p className={auto ? 'ok-line' : 'warn-line'}>{auto
          ? '期別和比例與機電主約相同：以後只要登打機電主約，平轉同一期會自動帶入；已登的請款、收款也會一起帶入。'
          : '找不到期別、比例都相同的機電主約（或那份主約已經有平轉表），系統無法自動帶入平轉，之後機電、平轉兩張表都要登打。要自動帶入，請按上方「平轉：沿用機電主約的期別和比例」。'}</p>
        {basis && <>
          <div className="cz-tablewrap"><table className="cz-table">
            <thead><tr><th>機電（含稅）</th><th className="num">現在</th><th className="num">新增後</th></tr></thead>
            <tbody>
              {[['合約金額', 'contract'], ['已請款，計入營業額', 'billed'], ['已請款未收', 'open']].map(([l, k]) => <tr key={k}><td>{l}</td><td className="num">{money(before[k])}</td><td className="num"><b>{money(after[k])}</b></td></tr>)}
            </tbody>
          </table></div>
          {drops
            ? <p className="warn-line">{fromL}已請款的 {before.n} 筆（{money(before.billed)}）會從營業額扣掉，包含以前月份的報表，改以{toL}{auto && basis === '平轉' ? `自動帶入的請款（約 ${money(after.billed)}）計算。` : `登錄的請款計算。${toL}還沒登的請款和收款要補登，才會算回來。`}</p>
            : before.contract === after.contract && before.billed === after.billed ? <p className="ok-line">機電營業額和未收帳款不變。</p> : null}
        </>}
      </section>}

      {f.tables.length > 0 && <section className="nc-sec">
        <h2>{pz.length > 0 && mains.length > 0 ? 3 : 2}. 確認後新增</h2>
        <div className="cz-tablewrap"><table className="cz-table">
          <thead><tr><th>合約表</th><th>性質</th><th className="num">項目</th><th className="num">合約金額（含稅）</th></tr></thead>
          <tbody>{out.map((b, i) => <tr key={i}><td>{b.unit}｜{b.title}</td><td>{b.kind || '未選'}</td><td className="num">{b.items.length}</td><td className="num">{money(b.contract)}</td></tr>)}</tbody>
        </table></div>
        {newMode && <p className="warn-line">這個案件目前是{modeLabel(c.mode)}，新增後案件類別會改成「{newMode}」，案件頁才看得到兩邊。</p>}
        {probs.length > 0 && <ul className="nc-probs">{probs.map((p) => <li key={p}>{p}</li>)}</ul>}
        {tProbs.map((p, i) => p.length > 0 && <p key={i} className="nc-left">第 {i + 1} 張表還有 {p.length} 個地方要處理：{p[0][1]}{p.length > 1 ? '…' : ''}</p>)}
        {!count && <p className="ok-line">檢核通過，可以新增。</p>}
        {o.err && <p className="err" role="alert">{o.err}</p>}
        <div className="cz-actions"><SaveButtons o={o} closeIt={() => { location.hash = back }} label="新增合約表" onSave={save} onOk={done} /></div>
      </section>}
      {askEl}
    </>
  )
}
