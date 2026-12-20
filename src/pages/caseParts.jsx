import { useMemo, useState } from 'react'
import { sb, money, pct, newOpId, runOp, checkOp, pgText } from '../lib.js'
import { Dialog, DateField, MoneyField, TextField } from '../ui.jsx'
import { settled, isPaidUp } from '../rules.js'

// 有比例表的區塊：可用比例或金額新增；追加減、其它：只填金額
const RATIO_KINDS = ['主約', '平轉', '附約', '變更設計']
const PROGRESS_KINDS = ['主約', '追加減', '平轉']

export function OpError({ err }) {
  return err ? <p className="err" role="alert">{err}</p> : null
}

// 把「12.5」「12.5%」轉成 0.125；空白回 null；不合法回 undefined
function parsePct(t) {
  const s = String(t ?? '').replace(/[%％\s]/g, '')
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n * 1e6) / 1e8 : undefined
}
const pctText = (r) => (r == null ? '' : String(Math.round(r * 1e8) / 1e6))

function useOp() {
  const [op] = useState(newOpId)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [unknown, setUnknown] = useState(false)
  const run = async (fn, args, onOk) => {
    setBusy(true); setErr(''); setUnknown(false)
    const r = await runOp(fn, args, op)
    setBusy(false)
    if (r.ok) onOk(r.data); else { setErr(r.error); setUnknown(!!r.unknown) }
  }
  const recheck = async (onOk) => {
    setBusy(true)
    const r = await checkOp(op)
    setBusy(false)
    if (r.ok) onOk(r.data); else { setErr(r.error); setUnknown(!!r.unknown) }
  }
  return { busy, err, setErr, unknown, run, recheck }
}

function SaveButtons({ o, closeIt, label, onSave, onOk }) {
  return <>
    <button type="button" className="cz-btn" onClick={closeIt}>取消</button>
    {o.unknown
      ? <button type="button" className="cz-btn cz-btn--primary" disabled={o.busy} onClick={() => o.recheck(onOk)}>{o.busy ? '查詢中…' : '查詢儲存結果'}</button>
      : <button type="button" className="cz-btn cz-btn--primary" disabled={o.busy} onClick={onSave}>{o.busy ? '儲存中…' : label}</button>}
  </>
}

// ---------- 新增請款項目 ----------
export function AddItemDialog({ block: b, items, onClose, onSaved }) {
  const byRatio = RATIO_KINDS.includes(b.kind)
  const isAdj = b.kind === '追加減'
  const contract = Number(b.contract_amount || 0)
  const [name, setName] = useState('')
  const [mode, setMode] = useState(byRatio && contract ? 'ratio' : 'amount')
  const [ratioT, setRatioT] = useState('')
  const [amount, setAmount] = useState(null)
  const [forecast, setForecast] = useState(null)
  const [note, setNote] = useState('')
  const [after, setAfter] = useState('')
  const o = useOp()
  const rsum = items.reduce((s, i) => s + Number(i.ratio || 0), 0)
  const r = parsePct(ratioT)
  const ratio = !byRatio ? null : mode === 'ratio' ? r : (amount && contract ? amount / contract : null)
  const amt = mode === 'ratio' && byRatio ? (r && contract ? Math.round(r * contract) : null) : amount
  const nm = name.trim()
  const problems = []
  if (nm && items.some((i) => i.name === nm)) problems.push(`這個區塊已經有「${nm}」，請加上期別或 -2 區分`)
  if (mode === 'ratio' && r === undefined) problems.push('比例請填數字，例如 5 或 2.5')
  if (ratio != null && (ratio <= 0 || ratio >= 1)) problems.push('比例要介於 0% 到 100% 之間')
  if (byRatio && ratio != null && rsum + ratio > 1.0001) problems.push(`加上這筆後比例合計 ${pct(rsum + ratio)}，超過 100%。如果是把既有項目分成兩筆，請改用「拆分」`)
  if (amount === undefined) problems.push('金額請填數字')
  if (!isAdj && mode === 'amount' && amount != null && amount <= 0) problems.push('金額要大於 0')
  const save = () => {
    if (!nm) return o.setErr('請填項目名稱')
    if (byRatio && mode === 'ratio' && r == null) return o.setErr('請填比例')
    if ((!byRatio || mode === 'amount') && !amount) return o.setErr(isAdj ? '請填金額（追減請填負數）' : '請填金額')
    if (problems.length) return o.setErr(problems[0])
    return o.run('add_item', {
      p_block: b.id, p_after: after ? Number(after) : null, p_name: nm,
      p_ratio: byRatio && mode === 'ratio' ? r : null, p_amount: byRatio && mode === 'ratio' ? null : amount,
      p_forecast: forecast, p_note: note || null,
    }, (d) => onSaved(d?.id))
  }
  return (
    <Dialog title={`新增項目｜${b.unit}｜${b.title}`} onClose={onClose} dirty={!!(nm || ratioT || amount)}
      actions={(closeIt) => <SaveButtons o={o} closeIt={closeIt} label="新增項目" onSave={save} onOk={(d) => onSaved(d?.id)} />}>
      <p className="muted">{b.kind}・合約 {money(b.contract_amount)}{byRatio ? `・目前比例合計 ${pct(rsum)}` : ''}</p>
      <TextField label="項目名稱" value={name} onChange={setName} hint={isAdj ? '例如：第 2 次補充合約（追加）' : '例如：第八期工程款、驗收款-2'} />
      {byRatio && contract > 0 && (
        <div className="seg" role="group" aria-label="輸入方式">
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={mode === 'ratio'} onClick={() => setMode('ratio')}>依比例</button>
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={mode === 'amount'} onClick={() => setMode('amount')}>依金額</button>
        </div>
      )}
      {byRatio && mode === 'ratio'
        ? <TextField label="比例（%）" value={ratioT} onChange={setRatioT} plain hint={r ? `＝ ${money(amt)} 元` : '例如 5 代表 5%'} />
        : <MoneyField label={isAdj ? '金額（追減請填負數）' : '金額'} value={amount} onChange={setAmount}
          hint={byRatio && amount && contract ? `約佔合約 ${pct(amount / contract)}` : isAdj ? '新增後會一併更新追加減合計' : ''} />}
      <div className="grid2">
        <DateField label="預估請款日" value={forecast} onChange={setForecast} hint="可打 1/15 或 115，不知道可空白" />
        <div className="cz-field">
          <label htmlFor="add-after">放在哪一項後面</label>
          <select id="add-after" value={after} onChange={(e) => setAfter(e.target.value)}>
            <option value="">最後面</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </div>
      </div>
      <TextField label="備註" value={note} onChange={setNote} />
      {problems.length > 0 && <p className="warn-line" role="status">{problems[0]}</p>}
      <OpError err={o.err} />
    </Dialog>
  )
}

// ---------- 拆分未請款項目 ----------
// 最後一筆自動補足，合計一定等於原項目
export function SplitDialog({ item, onClose, onSaved }) {
  const byRatio = item.ratio != null
  const total = byRatio ? Number(item.ratio) : Number(item.est_amount ?? item.calc_amount ?? 0)
  const half = byRatio ? Math.round(total / 2 * 1e8) / 1e8 : Math.round(total / 2)
  const [parts, setParts] = useState([{ name: `${item.name}-1`, v: half }, { name: `${item.name}-2`, v: null }])
  const o = useOp()
  const head = parts.slice(0, -1)
  const used = head.reduce((s, p) => s + Number(p.v || 0), 0)
  const last = byRatio ? Math.round((total - used) * 1e8) / 1e8 : Math.round(total - used)
  const vals = [...head.map((p) => p.v), last]
  const set = (k, patch) => setParts((ps) => ps.map((p, j) => (j === k ? { ...p, ...patch } : p)))
  const names = parts.map((p) => p.name.trim())
  const problem = names.some((n) => !n) ? '每一筆都要有名稱'
    : new Set(names).size < names.length ? '拆分後的名稱不可重複'
      : vals.some((v) => v == null || v === undefined || Number.isNaN(v)) ? '請填每一筆的' + (byRatio ? '比例' : '金額')
        : vals.some((v) => (byRatio ? v <= 0 : v === 0)) ? `最後一筆「${names[names.length - 1]}」會是 ${byRatio ? pct(last) : money(last)}，前面填太多了` : ''
  const save = () => {
    if (problem) return o.setErr(problem)
    return o.run('split_item', {
      p_id: item.id, p_updated_at: item.updated_at,
      p_parts: parts.map((p, k) => (byRatio ? { name: names[k], ratio: vals[k] } : { name: names[k], amount: vals[k] })),
    }, (d) => onSaved(d?.ids || [item.id]))
  }
  const amtOf = (v) => (byRatio && item.contract_amount ? `＝ ${money(Math.round(v * item.contract_amount))} 元` : '')
  return (
    <Dialog title={`拆分｜${item.name}`} onClose={onClose} dirty
      actions={(closeIt) => <SaveButtons o={o} closeIt={closeIt} label={`拆成 ${parts.length} 筆`} onSave={save} onOk={(d) => onSaved(d?.ids || [item.id])} />}>
      <p>原項目{byRatio ? `比例 ${pct(total)}（${money(item.calc_amount)} 元）` : `金額 ${money(total)} 元`}。最後一筆會自動補足差額，合計一定等於原項目。</p>
      {parts.map((p, k) => {
        const isLast = k === parts.length - 1
        return (
          <div key={k} className="split-row">
            <TextField label={`第 ${k + 1} 筆名稱`} value={p.name} onChange={(v) => set(k, { name: v })} />
            {isLast
              ? <div className="cz-field"><span className="lbl">{byRatio ? '比例（自動補足）' : '金額（自動補足）'}</span>
                <p className={`calc${(byRatio ? last <= 0 : last === 0) ? ' err' : ''}`}>{byRatio ? `${pctText(last)}%` : money(last)} <span className="muted">{byRatio ? amtOf(last) : ''}</span></p></div>
              : byRatio
                ? <TextField label="比例（%）" value={p.t ?? pctText(p.v)} plain hint={p.v ? amtOf(p.v) : ''}
                  onChange={(t) => set(k, { t, v: parsePct(t) })} />
                : <MoneyField label="金額" value={p.v} onChange={(v) => set(k, { v })} />}
            {parts.length > 2 && <button type="button" className="linkbtn" onClick={() => setParts((ps) => ps.filter((_, j) => j !== k))}>移除這筆</button>}
          </div>
        )
      })}
      {parts.length < 10 && <button type="button" className="cz-btn cz-btn--sm" onClick={() => setParts((ps) => [...ps.slice(0, -1), { ...ps[ps.length - 1], v: last > 0 ? last : null, t: undefined }, { name: `${item.name}-${ps.length + 1}`, v: null }])}>＋再多拆一筆</button>}
      {problem && <p className="warn-line" role="status">{problem}</p>}
      <OpError err={o.err} />
    </Dialog>
  )
}

// ---------- 排除追蹤（管理者） ----------
export function ExcludeDialog({ items, onClose, onSaved }) {
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    if (!why.trim()) { setErr('請填排除原因，之後才查得到為什麼不追蹤'); return }
    setBusy(true)
    const { error } = await sb.from('items').update({ excluded: true, excluded_note: why.trim() }).in('id', items.map((i) => i.id))
    setBusy(false)
    if (error) setErr(pgText(error)); else onSaved()
  }
  const billed = items.filter((i) => i.bill_date).length
  return (
    <Dialog title={`排除追蹤 ${items.length} 個項目`} onClose={onClose} small dirty={!!why}
      actions={(closeIt) => <>
        <button type="button" className="cz-btn" onClick={closeIt}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '排除追蹤'}</button>
      </>}>
      <p>這些項目不再出現在待辦、未收帳款、帳齡與預估請款中。{billed ? `其中 ${billed} 項已請款，請款與收款紀錄仍留在週表明細並標示「排除追蹤」，` : ''}營業額不受影響，之後可以恢復追蹤。</p>
      <ul className="confirm-list">{items.slice(0, 8).map((i) => <li key={i.id}>{i.unit}｜{i.name}</li>)}{items.length > 8 && <li>…等 {items.length} 項</li>}</ul>
      <TextField label="原因（必填）" value={why} onChange={setWhy} hint="例如：業主確認不付、已併入其他項目" />
      <OpError err={err} />
    </Dialog>
  )
}

// ---------- 進度摘要：堆疊條＋四個數字 ----------
// blocks：要計入的區塊；只算主約、追加減、平轉，且不含平轉案未採用的那組
export function summarize(blocks, items) {
  const bset = blocks.filter((b) => PROGRESS_KINDS.includes(b.kind))
  const its = items.filter((i) => bset.some((b) => b.id === i.block_id) && !i.pz_shadow)
  const shadowBlock = new Set(items.filter((i) => i.pz_shadow).map((i) => i.block_id))
  const contract = bset.filter((b) => !shadowBlock.has(b.id)).reduce((s, b) => s + Number(b.contract_amount || 0), 0)
  const billed = its.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0) + Number(i.prepay_deduct || 0) + Number(i.retention_deduct || 0), 0)
  const recv = its.reduce((s, i) => s + Number(i.received || 0), 0)
  const invoiced = its.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
  return { contract, billed, recv, open: Math.max(0, invoiced - recv), unbilled: Math.max(0, contract - billed) }
}

export function UnitSummary({ title, blocks, items }) {
  const s = summarize(blocks, items)
  if (!s.contract) return null
  const w = (v) => `${Math.max(0, Math.min(100, (v / s.contract) * 100))}%`
  const recvPart = Math.min(s.recv, s.contract)
  const openPart = Math.min(s.open, Math.max(0, s.contract - recvPart))
  return (
    <div className="unit-sum">
      <h2>{title}</h2>
      <div className="stack-bar" role="img" aria-label={`${title}：已收 ${pct(s.recv / s.contract)}，已請未收 ${pct(s.open / s.contract)}`}>
        <span className="sb-recv" style={{ width: w(recvPart) }} />
        <span className="sb-open" style={{ width: w(openPart) }} />
      </div>
      <dl className="sum4">
        <div><dt>合約（含追加減）</dt><dd>{money(s.contract)}</dd></div>
        <div><dt><i className="dot sb-recv" />已收</dt><dd>{money(s.recv)} <small>{pct(s.recv / s.contract)}</small></dd></div>
        <div><dt><i className="dot sb-open" />已請未收</dt><dd>{money(s.open)}</dd></div>
        <div><dt><i className="dot sb-none" />未請款</dt><dd>{money(s.unbilled)}</dd></div>
      </dl>
    </div>
  )
}

// ---------- 土建＋機電合併 ----------
// 同名項目（去掉空白、括號、「土建／機電」字樣後相同）合併成一列，金額相加。
// 配對率太低（兩邊期別不一致）就不硬合併，改為分列並說明。
export const norm = (s) => String(s || '').replace(/[\s　()（）［］[\]\-－—_:：、，,.。·]/g, '').replace(/土建|機電|水電/g, '')
export function pairItems(a, b) {
  const used = new Set()
  const rows = []
  const key = (list) => {
    const seen = {}
    return list.map((i) => { const k = norm(i.name); seen[k] = (seen[k] || 0) + 1; return `${k}#${seen[k]}` })
  }
  const ka = key(a); const kb = key(b)
  const idx = new Map(kb.map((k, j) => [k, j]))
  a.forEach((i, j) => {
    const m = idx.get(ka[j])
    if (m != null) { used.add(m); rows.push({ name: i.name, civ: i, mep: b[m] }) } else rows.push({ name: i.name, civ: i, mep: null })
  })
  b.forEach((i, j) => { if (!used.has(j)) rows.push({ name: i.name, civ: null, mep: i }) })
  const matched = used.size
  const rate = Math.max(a.length, b.length) ? matched / Math.max(a.length, b.length) : 1
  return { rows, matched, rate }
}

// 每個案件：土建主約 vs 機電主約（平轉案用採用的那組）
export function mergePlan(blocks, items) {
  const civB = blocks.find((b) => b.unit === '土建' && b.kind === '主約')
  const mepCands = blocks.filter((b) => b.unit === '機電' && ['主約', '平轉'].includes(b.kind))
  const mepB = mepCands.find((b) => !items.some((i) => i.block_id === b.id && i.pz_shadow)) || mepCands[0]
  if (!civB || !mepB) return { civB, mepB, ok: false, rows: [], reason: !civB ? '沒有土建主約' : '沒有機電主約' }
  const a = items.filter((i) => i.block_id === civB.id)
  const b = items.filter((i) => i.block_id === mepB.id)
  const p = pairItems(a, b)
  return { civB, mepB, ...p, ok: p.rate >= 0.6, reason: p.rate >= 0.6 ? '' : `土建 ${a.length} 項、機電 ${b.length} 項，只有 ${p.matched} 項名稱對得上` }
}

const sumOf = (xs, f) => xs.reduce((s, x) => s + (x ? Number(f(x) || 0) : 0), 0)
function mergedStatus(r) {
  const its = [r.civ, r.mep].filter(Boolean)
  if (its.every((i) => i.excluded)) return '排除追蹤'
  if (its.every((i) => settled(i))) return '已收齊'
  if (its.every((i) => !i.bill_date)) return '未請款'
  if (its.some((i) => !i.bill_date)) return '部分請款'
  if (its.every((i) => isPaidUp(i))) return '已收齊'
  return its.some((i) => Number(i.received || 0) > 0) ? '部分收款' : '已請款未收'
}

export function MergedView({ blocks, items, row, renderBlock }) {
  const plan = useMemo(() => mergePlan(blocks, items), [blocks, items])
  const rest = blocks.filter((b) => b !== plan.civB && b !== plan.mepB)
  const { canEdit, sel, hl, hide } = row
  const rows = hide ? plan.rows.filter((r) => ![r.civ, r.mep].filter(Boolean).every((i) => settled(i))) : plan.rows
  return (
    <section>
      <UnitSummary title="土建＋機電合併" blocks={blocks} items={items} />
      {plan.civB && plan.mepB && plan.ok ? (
        <div className="blk">
          <div className="blk-hd">
            <h3>主約（土建＋機電）</h3>
            <span className="muted">合約 {money(Number(plan.civB.contract_amount || 0) + Number(plan.mepB.contract_amount || 0))}（土建 {money(plan.civB.contract_amount)}＋機電 {money(plan.mepB.contract_amount)}）{plan.rows.some((r) => !r.civ || !r.mep) ? '・有些期別只有一邊' : ''}</span>
          </div>
          {rows.length === 0 ? <p className="muted none">✓ 主約項目都已收齊。</p> : (
            <div className="cz-tablewrap stack">
              <table className="cz-table items-t merged-t">
                <thead><tr>{canEdit && <th className="ck"><span className="sr-only">勾選</span></th>}<th className="lead">項目</th><th className="num">土建</th><th className="num">機電</th><th className="num">合計</th><th className="num">已請發票</th><th className="num">已收</th><th>狀態</th></tr></thead>
                <tbody>{rows.map((r) => {
                  const its = [r.civ, r.mep].filter(Boolean)
                  const ids = its.map((i) => i.id)
                  const on = ids.every((i) => sel.has(i))
                  const tag = mergedStatus(r)
                  return (
                    <tr key={ids.join('-')} className={`${on ? 'picked' : ''}${ids.some((i) => hl.has(i)) ? ' just' : ''}`}>
                      {canEdit && <td className="ck o0"><input type="checkbox" aria-label={`勾選 ${r.name}`} checked={on} onChange={() => row.onToggle(ids)} /></td>}
                      <td className="wrap-txt lead o1">{r.name}
                        {canEdit && <div className="pair-edit">
                          {r.civ && <button type="button" className="linkbtn" onClick={() => row.onEdit(r.civ)}>登打土建</button>}
                          {r.mep && <button type="button" className="linkbtn" onClick={() => row.onEdit(r.mep)}>登打機電</button>}
                        </div>}
                        {(!r.civ || !r.mep) && <div className="muted">只有{r.civ ? '土建' : '機電'}</div>}</td>
                      <td className={`num half o3${r.civ ? '' : ' empty'}`} data-l="土建">{r.civ ? money(r.civ.calc_amount) : ''}</td>
                      <td className={`num half o3${r.mep ? '' : ' empty'}`} data-l="機電">{r.mep ? money(r.mep.calc_amount) : ''}</td>
                      <td className="num half o3" data-l="合計"><b>{money(sumOf(its, (i) => i.calc_amount))}</b></td>
                      <td className="num half o5" data-l="已請發票">{its.some((i) => i.bill_date) ? money(sumOf(its.filter((i) => i.bill_date), (i) => i.invoice_amount)) : ''}</td>
                      <td className="num half o5" data-l="已收">{sumOf(its, (i) => i.received) ? money(sumOf(its, (i) => i.received)) : ''}</td>
                      <td className="dt o2"><span className={`cz-tag ${tag === '已收齊' ? 'cz-tag--success' : tag === '排除追蹤' ? 'cz-tag--muted' : tag === '未請款' ? '' : 'cz-tag--info'}`}>{tag}</span></td>
                    </tr>
                  )
                })}</tbody>
                <tfoot><tr>{canEdit && <td />}<th scope="row" className="lead">合計</th>
                  <td className="num">{money(sumOf(plan.rows, (r) => r.civ?.calc_amount))}</td>
                  <td className="num">{money(sumOf(plan.rows, (r) => r.mep?.calc_amount))}</td>
                  <td className="num"><b>{money(sumOf(plan.rows, (r) => Number(r.civ?.calc_amount || 0) + Number(r.mep?.calc_amount || 0)))}</b></td>
                  <td className="num">{money(sumOf(plan.rows.flatMap((r) => [r.civ, r.mep]).filter((i) => i?.bill_date), (i) => i.invoice_amount))}</td>
                  <td className="num">{money(sumOf(plan.rows.flatMap((r) => [r.civ, r.mep]), (i) => i?.received))}</td><td /></tr></tfoot>
              </table>
            </div>
          )}
        </div>
      ) : [plan.civB, plan.mepB].filter(Boolean).map((b) => renderBlock(b))}
      {rest.length > 0 && <h3 className="sub-h">其他區塊（土建、機電分列，金額已計入上方合計）</h3>}
      {rest.map((b) => renderBlock(b))}
    </section>
  )
}

// 同一期在其他付款比例表的項目（例如土建、機電、空調三張表的「8F底版灌漿款」）
// 已勾未請款的項目：每張其他表各找第一個同名、未請款、未排除的項目；
// 已勾已請款的項目：找同一天請款、還沒收齊的項目（同一張發票一起收款）
export function samePeriodCandidates(selItems, items) {
  const picked = new Set(selItems.map((i) => i.id))
  const out = new Map()
  selItems.forEach((s) => {
    if (s.excluded) return
    if (!s.bill_date) {
      const k = norm(s.name)
      const byBlock = {}
      items.forEach((i) => {
        if (i.block_id === s.block_id || picked.has(i.id) || i.excluded || i.bill_date || i.pz_shadow || norm(i.name) !== k) return
        if (!byBlock[i.block_id]) byBlock[i.block_id] = i
      })
      Object.values(byBlock).forEach((i) => out.set(i.id, i))
    } else {
      items.forEach((i) => {
        if (picked.has(i.id) || i.excluded || i.bill_date !== s.bill_date || isPaidUp(i)) return
        out.set(i.id, i)
      })
    }
  })
  return [...out.values()]
}
