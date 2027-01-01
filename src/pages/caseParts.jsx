import { useMemo, useState } from 'react'
import { sb, money, pct, newOpId, runOp, checkOp, pgText, todayISO, fmtDate } from '../lib.js'
import { opIds } from '../opId.js'
import { Dialog, DateField, MoneyField, TextField, useAsk, useErrs } from '../ui.jsx'
import { settled, isPaidUp, openAmount } from '../rules.js'
import { invoiceView, isMirror, entryMepBlock, mirrorOf } from '../pz.js'
import { billedOf } from './caseCalc.js'

// 有比例表的區塊：可用比例或金額新增；追加減、其它：只填金額
const RATIO_KINDS = ['主約', '平轉', '附約', '變更設計']
const PROGRESS_KINDS = ['主約', '追加減', '平轉']

// 把「12.5」「12.5%」轉成 0.125；空白回 null；不合法回 undefined
export function parsePct(t) {
  const s = String(t ?? '').replace(/[%％\s]/g, '')
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n * 1e6) / 1e8 : undefined
}
export const pctText = (r) => (r == null ? '' : String(Math.round(r * 1e8) / 1e6))

export function useOp() {
  // 每存好一次就換新的作業編號；同一個表單連續存第二筆時，才不會被當成重複送出而沒存進去
  const [ids] = useState(() => opIds(newOpId))
  const [busy, setBusy] = useState(false)
  const { err, at, setErr, fail } = useErrs()
  const [unknown, setUnknown] = useState(false)
  // before：同一個動作要先存的其他筆（土機合併的另一邊）。內容相同，中途失敗時直接再按一次儲存就好
  const run = async (fn, args, onOk, before = []) => {
    setBusy(true); setErr(''); setUnknown(false)
    for (const a of before) {
      const b = await runOp(fn, a, newOpId())
      if (!b.ok) { setBusy(false); setErr(b.error); return }
    }
    const r = await runOp(fn, args, ids.cur())
    setBusy(false)
    if (r.ok) { ids.next(); onOk(r.data) } else { setErr(r.error); setUnknown(!!r.unknown) }
  }
  const recheck = async (onOk) => {
    setBusy(true)
    const r = await checkOp(ids.cur())
    setBusy(false)
    if (r.ok) { ids.next(); onOk(r.data) } else { setErr(r.error); setUnknown(!!r.unknown) }
  }
  // 使用者一改內容就清掉上一次的錯誤（結果不明時保留，才能重新確認）
  const clear = () => { if (!unknown) setErr('') }
  return { busy, err, at, setErr, fail, unknown, run, recheck, clear }
}

export function SaveButtons({ o, closeIt, label, onSave, onOk }) {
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
  if (nm && items.some((i) => i.name === nm)) problems.push(['name', `這個區塊已經有「${nm}」，請加上期別或 -2 區分`])
  if (mode === 'ratio' && r === undefined) problems.push(['val', '比例請填數字，例如 5 或 2.5'])
  if (ratio != null && (ratio <= 0 || ratio >= 1)) problems.push(['val', '比例要介於 0% 到 100% 之間'])
  if (byRatio && ratio != null && rsum + ratio > 1.0001) problems.push(['val', `加上這筆後比例合計 ${pct(rsum + ratio)}，超過 100%。如果是把既有項目分成兩筆，請改用「拆分」`])
  if (amount === undefined) problems.push(['val', '金額請填數字'])
  if (!isAdj && mode === 'amount' && amount != null && amount <= 0) problems.push(['val', '金額要大於 0'])
  if (forecast === undefined) problems.push(['forecast', '預估請款日格式不正確'])
  const save = () => {
    const p = []
    if (!nm) p.push(['name', '請填項目名稱'])
    if (byRatio && mode === 'ratio' && r === null) p.push(['val', '請填比例'])
    if ((!byRatio || mode === 'amount') && (amount === null || amount === 0)) p.push(['val', isAdj ? '請填金額（追減請填負數）' : '請填金額'])
    p.push(...problems)
    if (p.length) return o.fail(p)
    return o.run('add_item', {
      p_block: b.id, p_case: b.id ? null : b.case_id, p_unit: b.id ? null : b.unit, p_after: after ? Number(after) : null, p_name: nm,
      p_ratio: byRatio && mode === 'ratio' ? r : null, p_amount: byRatio && mode === 'ratio' ? null : amount,
      p_forecast: forecast, p_note: note || null,
    }, (d) => onSaved(d?.id))
  }
  return (
    <Dialog err={o.err} onEdit={o.clear} title={`新增項目｜${b.unit}｜${b.title}`} onClose={onClose} dirty={!!(nm || ratioT || amount)}
      actions={(closeIt) => <SaveButtons o={o} closeIt={closeIt} label="新增項目" onSave={save} onOk={(d) => onSaved(d?.id)} />}>
      <p className="muted">{!b.id ? `這個案件還沒有「${b.title}」，存檔時會自動建立。` : `${b.kind}・合約 ${money(b.contract_amount)}${byRatio ? `・目前比例合計 ${pct(rsum)}` : ''}`}{b.kind === '其它' ? '其它款項預設不計營業額，需要列入時請管理者在單筆登打勾選。' : ''}</p>
      <TextField label="項目名稱" value={name} onChange={setName} error={o.at.name} hint={isAdj ? '例如：第 2 次補充合約（追加）' : b.kind === '其它' ? '例如：開工空汙費、台電外線補助費' : '例如：第八期工程款、驗收款-2'} />
      {byRatio && contract > 0 && (
        <div className="seg" role="group" aria-label="輸入方式">
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={mode === 'ratio'} onClick={() => setMode('ratio')}>依比例</button>
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={mode === 'amount'} onClick={() => setMode('amount')}>依金額</button>
        </div>
      )}
      {byRatio && mode === 'ratio'
        ? <TextField label="比例（%）" value={ratioT} onChange={setRatioT} plain error={o.at.val} hint={r ? `＝ ${money(amt)} 元` : '例如 5 代表 5%'} />
        : <MoneyField label={isAdj ? '金額（追減請填負數）' : '金額'} value={amount} onChange={setAmount} error={o.at.val}
          hint={byRatio && amount && contract ? `約佔合約 ${pct(amount / contract)}` : isAdj ? '新增後會一併更新追加減合計' : ''} />}
      <div className="grid2">
        <DateField label="預估請款日" value={forecast} onChange={setForecast} error={o.at.forecast} hint="可打 1/15 或 115，不知道可空白" />
        {items.length > 0 && (
        <div className="cz-field">
          <label htmlFor="add-after">放在哪一項後面</label>
          <select id="add-after" value={after} onChange={(e) => setAfter(e.target.value)}>
            <option value="">最後面</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </div>
        )}
      </div>
      <TextField label="備註" value={note} onChange={setNote} />
      {problems.length > 0 && !o.err && <p className="warn-line" role="status">{problems[0][1]}</p>}
    </Dialog>
  )
}

// ---------- 新增補充合約（追加減區塊）----------
// 12/22 Elvis 定：比照合約項目拆分。合約有分項就一項一列；沒分項就一列全額，要先請一部分時用「拆分」。
// 檢核：各項合計要等於總額（擋下）、金額不可空白或 0（擋下）、同一次已登過（提醒）、可選「已併入主約」。
const CN = '〇一二三四五六七八九十'
function cnNum(n) { if (n <= 10) return CN[n]; if (n < 20) return '十' + CN[n - 10]; if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : ''); return String(n) }
export function sameSupplement(items, no) {
  if (!no) return []
  const keys = [`第${no}次`, `第${cnNum(no)}次`]
  return items.filter((i) => i.supp_no === no || (i.supp_no == null && keys.some((k) => (i.name || '').includes(k))))
}
export function SupplementDialog({ block: b, items, onClose, onSaved }) {
  const used = items.map((i) => i.supp_no || 0)
  const [noT, setNoT] = useState(String(Math.max(0, ...used) + 1 || 1))
  const no = /^\d{1,3}$/.test(noT.trim()) ? Number(noT.trim()) : null
  const [total, setTotal] = useState(null)
  const [merged, setMerged] = useState(false)
  const [split, setSplit] = useState(false)
  const [rows, setRows] = useState([{ name: '', amt: null }, { name: '', amt: null }])
  const [forecast, setForecast] = useState(null)
  const [note, setNote] = useState('')
  const [askEl, ask] = useAsk()
  const o = useOp()
  const base = no ? `第${cnNum(no)}次補充合約` : '補充合約'
  const list = split ? rows.map((r, k) => ({ name: r.name.trim() || `${base}-${k + 1}`, amt: r.amt })) : [{ name: base, amt: total }]
  const sum = list.reduce((t, r) => t + Number(r.amt || 0), 0)
  const names = list.map((r) => r.name)
  const dup = sameSupplement(items, no)
  const problems = []
  if (!no) problems.push(['no', '請填第幾次（數字）'])
  if (!total) problems.push(['total', total === undefined ? '總額請填數字' : total === 0 ? '總額不可為 0' : '請填補充合約總額（追減請填負數）'])
  list.forEach((r, k) => {
    const at = split ? `name${k}` : 'no'
    if (names.indexOf(r.name) !== k) problems.push([at, '分項名稱不可重複'])
    else if (items.some((i) => i.name === r.name)) problems.push([at, `這個區塊已經有「${r.name}」，請改名稱`])
    if (split && !r.amt) problems.push([`amt${k}`, '每個分項都要填金額，不可空白或 0'])
  })
  if (split && total && list.every((r) => r.amt) && sum !== total) problems.push([`amt${list.length - 1}`, `各分項合計 ${money(sum)}，和總額 ${money(total)} 差 ${money(total - sum)}，要相等才能存`])
  if (forecast === undefined) problems.push(['forecast', '預估請款日格式不正確'])
  const setRow = (k, patch) => setRows((rs) => rs.map((r, j) => (j === k ? { ...r, ...patch } : r)))
  const save = async () => {
    if (problems.length) return o.fail(problems)
    if (dup.length && !(await ask({ title: `第 ${no} 次補充合約好像已經登過了`, body: `這個區塊已經有：${dup.map((i) => i.name).join('、')}。確定還要再新增嗎？`, ok: '確定新增', safe: true }))) return
    return o.run('add_supplement', { p_block: b.id, p_case: b.case_id, p_unit: b.unit, p_no: no, p_total: total, p_merged: merged,
      p_rows: list.map((r) => ({ name: r.name, amount: r.amt })), p_forecast: forecast, p_note: note || null }, (d) => onSaved(d?.ids || []))
  }
  return (
    <Dialog err={o.err} onEdit={o.clear} help="supplement" title={`新增補充合約｜${b.unit}｜${b.title}`} onClose={onClose} dirty={total != null || rows.some((r) => r.name || r.amt)}
      actions={(closeIt) => <SaveButtons o={o} closeIt={closeIt} label="新增補充合約" onSave={save} onOk={(d) => onSaved(d?.ids || [])} />}>
      <p className="muted">只登已經製本的補充合約。{b.id ? `目前追加減合計 ${money(b.contract_amount)}。` : `這是這個案件第一次${b.unit}補充合約，存檔時會自動建立「${b.title}」。`}</p>
      <div className="grid2">
        <TextField label="第幾次" value={noT} onChange={setNoT} plain error={o.at.no} hint={no ? `名稱預設「${base}」` : '填數字，例如 3'} />
        <MoneyField label="補充合約總額（含稅）" value={total} onChange={setTotal} error={o.at.total} hint="追減請填負數" />
      </div>
      {dup.length > 0 && <p className="warn-line" role="status">這個區塊已經有第 {no} 次：{dup.map((i) => i.name).join('、')}。請確認不是重複登打。</p>}
      <fieldset className="cz-field">
        <legend>金額怎麼算</legend>
        <div className="seg" role="group" aria-label="金額怎麼算">
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={!merged} onClick={() => setMerged(false)}>金額另計</button>
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={merged} onClick={() => setMerged(true)}>已併入主約</button>
        </div>
        <p className="muted">{merged ? '金額已含在主約：這幾筆只留紀錄，不計營業額、不追蹤請收款，也不加進追加減合計。' : '照一般追加減請款、計營業額。'}</p>
      </fieldset>
      <fieldset className="cz-field">
        <legend>合約上有沒有分項目</legend>
        <div className="seg" role="group" aria-label="合約上有沒有分項目">
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={!split} onClick={() => setSplit(false)}>沒有分項（一筆全額）</button>
          <button type="button" className="cz-btn cz-btn--sm" aria-pressed={split} onClick={() => setSplit(true)}>有分項</button>
        </div>
        {!split && <p className="muted">若業主要先請一部分，新增後用「拆分」分成 -1、-2 再請款。</p>}
      </fieldset>
      {split && <>
        <p className="muted">名稱空白會用「{base}-1」「{base}-2」…</p>
        {rows.map((r, k) => (
          <div className="split-row" key={k}>
            <TextField label={`第 ${k + 1} 項名稱`} value={r.name} onChange={(v) => setRow(k, { name: v })} error={o.at[`name${k}`]} />
            <MoneyField label="金額" value={r.amt} onChange={(v) => setRow(k, { amt: v })} error={o.at[`amt${k}`]} />
            {rows.length > 2 && <button type="button" className="linkbtn" onClick={() => setRows((rs) => rs.filter((_, j) => j !== k))}>移除這項</button>}
          </div>
        ))}
        {rows.length < 30 && <button type="button" className="cz-btn cz-btn--sm mob-wide" onClick={() => setRows((rs) => [...rs, { name: '', amt: null }])}>＋再加一項</button>}
        <p className={total != null && sum !== total ? 'warn-line' : 'muted'} role="status">分項合計 {money(sum)}{total != null ? `／總額 ${money(total)}${sum === total ? '（相符）' : `（差 ${money(total - sum)}）`}` : ''}</p>
      </>}
      <div className="grid2">
        <DateField label="預估請款日" value={forecast} onChange={setForecast} error={o.at.forecast} hint="可打 1/15 或 115，不知道可空白" />
        <TextField label="備註" value={note} onChange={setNote} />
      </div>
      {problems.length > 0 && !o.err && (total != null || split) && <p className="warn-line" role="status">{problems[0][1]}</p>}
      {askEl}
    </Dialog>
  )
}

// ---------- 拆分未請款項目 ----------
// 比例項目可以打比例或金額（兩格連動），最後一筆自動補足，合計一定等於原項目。
// 只要有一筆是打金額（或原項目是固定金額），就整批用金額存，避免比例換算的 1 元尾差。
const r8 = (x) => Math.round(x * 1e8) / 1e8
export function SplitDialog({ item, onClose, onSaved }) {
  const byRatio = item.ratio != null
  const R = byRatio ? Number(item.ratio) : null
  const A = byRatio ? Number(item.calc_amount ?? 0) : Number(item.est_amount ?? item.calc_amount ?? 0)
  const dual = byRatio && A > 0
  const ratioOf = (p) => (p.r != null ? p.r : r8((Number(p.amt || 0) / A) * R))
  const init = dual ? { r: r8(R / 2), amt: Math.round(A / 2 * 1) } : byRatio ? { r: r8(R / 2) } : { amt: Math.round(A / 2) }
  if (dual) init.amt = Math.round((init.r / R) * A)
  const [parts, setParts] = useState([{ name: `${item.name}-1`, ...init }, { name: `${item.name}-2` }])
  const o = useOp()
  const head = parts.slice(0, -1)
  const set = (k, patch) => setParts((ps) => ps.map((p, j) => (j === k ? { ...p, ...patch } : p)))
  const names = parts.map((p) => p.name.trim())
  // 最後一筆＝原項目減前面各筆
  const lastAmt = A - head.reduce((t, p) => t + Number(p.amt || 0), 0)
  const lastR = byRatio ? r8(R - head.reduce((t, p) => t + (dual ? ratioOf(p) : Number(p.r || 0)), 0)) : null
  const useAmt = dual && (!!item.amount_locked || head.some((p) => p.r == null))
  const bad = (v) => v == null || Number.isNaN(v)
  const problems = []
  const unit = byRatio && !dual ? '比例' : dual ? '金額或比例' : '金額'
  parts.forEach((p, k) => {
    if (!names[k]) problems.push([`name${k}`, '每一筆都要有名稱'])
    else if (names.indexOf(names[k]) !== k) problems.push([`name${k}`, '拆分後的名稱不可重複'])
    if (k === parts.length - 1) return
    if (byRatio && !dual ? bad(p.r) : bad(p.amt)) problems.push([`amt${k}`, `請填每一筆的${unit}`])
    else if (dual || !byRatio ? Number(p.amt) <= 0 && A > 0 : p.r <= 0) problems.push([`amt${k}`, '每一筆都要大於 0'])
  })
  const over = !problems.length && ((byRatio ? lastR <= 0 : lastAmt === 0) || (dual && lastAmt <= 0))
  if (over) problems.push([`amt${parts.length - 2}`, `最後一筆「${names[names.length - 1]}」會是 ${byRatio && !dual ? pct(lastR) : money(lastAmt)}，前面填太多了`])
  const save = () => {
    if (problems.length) return o.fail(problems)
    const rows = parts.map((p, k) => {
      const isLast = k === parts.length - 1
      if (!byRatio) return { name: names[k], amount: isLast ? lastAmt : p.amt }
      const ratio = isLast ? lastR : dual ? ratioOf(p) : p.r
      return useAmt ? { name: names[k], ratio, amount: isLast ? lastAmt : p.amt } : { name: names[k], ratio }
    })
    return o.run('split_item', { p_id: item.id, p_updated_at: item.updated_at, p_parts: rows }, (d) => onSaved(d?.ids || [item.id]))
  }
  const addRow = () => setParts((ps) => {
    const last = { ...ps[ps.length - 1] }
    if (dual) { last.amt = lastAmt > 0 ? lastAmt : null; last.r = lastAmt > 0 && !useAmt ? lastR : null } else if (byRatio) last.r = lastR > 0 ? lastR : null; else last.amt = lastAmt || null
    return [...ps.slice(0, -1), last, { name: `${item.name}-${ps.length + 1}` }]
  })
  return (
    <Dialog err={o.err} onEdit={o.clear} help="split" title={`拆分｜${item.name}`} onClose={onClose} dirty
      actions={(closeIt) => <SaveButtons o={o} closeIt={closeIt} label={`拆成 ${parts.length} 筆`} onSave={save} onOk={(d) => onSaved(d?.ids || [item.id])} />}>
      <p>原項目{byRatio ? `比例 ${pct(R)}，金額 ${money(A)} 元` : `金額 ${money(A)} 元`}。{dual ? '每一筆可以打金額或比例，另一格會自動換算；' : ''}最後一筆自動補足差額，合計一定等於原項目。</p>
      {useAmt && <p className="muted">有打金額{item.amount_locked ? '（或原項目是固定金額）' : ''}，存檔後各筆用你打的金額，比例只供參考。</p>}
      {parts.map((p, k) => {
        const isLast = k === parts.length - 1
        return (
          <div key={k} className={`split-row${dual ? ' dual' : ''}`}>
            <TextField label={`第 ${k + 1} 筆名稱`} value={p.name} onChange={(v) => set(k, { name: v })} error={o.at[`name${k}`]} />
            {isLast
              ? <div className="cz-field"><span className="lbl">{dual ? '金額／比例（自動補足）' : byRatio ? '比例（自動補足）' : '金額（自動補足）'}</span>
                <p className={`calc${over ? ' err' : ''}`}>{dual ? <>{money(lastAmt)} <span className="muted">{pctText(lastR)}%</span></> : byRatio ? `${pctText(lastR)}%` : money(lastAmt)}</p></div>
              : dual ? <>
                <MoneyField label="金額" value={p.amt} onChange={(v) => set(k, { amt: v, r: null, t: undefined })} error={o.at[`amt${k}`]} />
                <TextField label="比例（%）" value={p.t ?? pctText(ratioOf(p))} plain
                  onChange={(t) => { const r = parsePct(t); set(k, { t, r, amt: r == null ? null : Math.round((r / R) * A) }) }} />
              </>
                : byRatio
                  ? <TextField label="比例（%）" value={p.t ?? pctText(p.r)} plain onChange={(t) => set(k, { t, r: parsePct(t) })} error={o.at[`amt${k}`]} />
                  : <MoneyField label="金額" value={p.amt} onChange={(v) => set(k, { amt: v })} error={o.at[`amt${k}`]} />}
            {parts.length > 2 && <button type="button" className="linkbtn" onClick={() => setParts((ps) => ps.filter((_, j) => j !== k))}>移除這筆</button>}
          </div>
        )
      })}
      {parts.length < 10 && <button type="button" className="cz-btn cz-btn--sm mob-wide" onClick={addRow}>＋再多拆一筆</button>}
      {problems.length > 0 && !o.err && <p className="warn-line" role="status">{problems[0][1]}</p>}
    </Dialog>
  )
}

// ---------- 排除追蹤（管理者） ----------
export function ExcludeDialog({ items, onClose, onSaved }) {
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const { err, at, setErr, fail } = useErrs()
  const save = async () => {
    if (!why.trim()) { fail([['why', '請填排除原因，之後才查得到為什麼不追蹤']]); return }
    setBusy(true)
    const { error } = await sb.from('items').update({ excluded: true, excluded_note: why.trim() }).in('id', items.map((i) => i.id))
    setBusy(false)
    if (error) setErr(pgText(error)); else onSaved()
  }
  const billed = items.filter((i) => i.bill_date).length
  return (
    <Dialog err={err} onEdit={() => setErr('')} help="m-dates" title={`排除追蹤 ${items.length} 個項目`} onClose={onClose} small dirty={!!why}
      actions={(closeIt) => <>
        <button type="button" className="cz-btn" onClick={closeIt}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '排除追蹤'}</button>
      </>}>
      <p>這些項目不再出現在每週追蹤、未收帳款、帳齡與預估請款中。{billed ? `其中 ${billed} 項已請款，請款與收款紀錄仍留在週表明細並標示「排除追蹤」，` : ''}營業額不受影響，之後可以恢復追蹤。</p>
      <ul className="confirm-list">{items.slice(0, 8).map((i) => <li key={i.id}>{i.unit}｜{i.name}</li>)}{items.length > 8 && <li>…等 {items.length} 項</li>}</ul>
      <TextField label="原因（必填）" value={why} onChange={setWhy} error={at.why} hint="例如：業主確認不付、已併入其他項目" />
    </Dialog>
  )
}

// ---------- 進度摘要：堆疊條＋四個數字 ----------
// blocks：要計入的區塊；只算主約、追加減、平轉。平轉案用機電合約（發票金額，12/23 定）；沒連動的平轉案不含未採用的那組
export function summarize(allBlocks, allItems) {
  const { blocks, items } = invoiceView(allBlocks, allItems)
  const bset = blocks.filter((b) => PROGRESS_KINDS.includes(b.kind))
  const its = items.filter((i) => bset.some((b) => b.id === i.block_id) && !i.pz_shadow)
  const shadowBlock = new Set(items.filter((i) => i.pz_shadow).map((i) => i.block_id))
  const contract = bset.filter((b) => !shadowBlock.has(b.id)).reduce((s, b) => s + Number(b.contract_amount || 0), 0)
  const billed = its.filter((i) => i.bill_date).reduce((s, i) => s + billedOf(i), 0)
  const recv = its.reduce((s, i) => s + Number(i.received || 0), 0)
  const invoiced = its.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
  return { contract, billed, recv, open: Math.max(0, invoiced - recv), unbilled: Math.max(0, contract - billed) }
}

export function UnitSummary({ title, blocks, items }) {
  const s = summarize(blocks, items)
  if (!s.contract) return null
  const pz = items.find((i) => i.pz_shadow && blocks.some((b) => b.id === i.block_id))
  const linked = blocks.some(isMirror)
  const pzCase = linked ? '機電合約（發票金額）' : pz ? (pz.block_kind === '主約' ? '平轉合約' : '原機電合約') : ''
  const w = (v) => `${Math.max(0, Math.min(100, (v / s.contract) * 100))}%`
  const recvPart = Math.min(s.recv, s.contract)
  const openPart = Math.min(s.open, Math.max(0, s.contract - recvPart))
  // 「其它」不算進合約進度，另外提醒還有未收
  const otherIds = new Set(blocks.filter((b) => b.kind === '其它').map((b) => b.id))
  const otherOpen = items.filter((i) => otherIds.has(i.block_id) && i.bill_date && !i.excluded)
    .reduce((t, i) => t + openAmount(i), 0)
  return (
    <div className="unit-sum">
      <h2>{title}</h2>
      <p className="muted sb-cap">合約收款進度（主約＋追加減＋平轉）{pzCase ? `；機電以${pzCase}計` : ''}{linked ? '，營業額另以平轉計' : ''}</p>
      <div className="stack-bar" role="img" aria-label={`${title}：已收 ${pct(s.recv / s.contract)}，已請未收 ${pct(s.open / s.contract)}`}>
        <span className="sb-recv" style={{ width: w(recvPart) }} />
        <span className="sb-open" style={{ width: w(openPart) }} />
      </div>
      <dl className="sum4">
        <div><dt>合約（含追加減）</dt><dd>{money(s.contract)}</dd></div>
        <div><dt><i className="dot sb-recv" />已收</dt><dd>{money(s.recv)} <small>{pct(s.recv / s.contract)}</small></dd></div>
        <div><dt><i className="dot sb-open" />已請未收</dt><dd>{money(s.open)} <small>{pct(s.open / s.contract)}</small></dd></div>
        <div><dt><i className="dot sb-none" />未請款</dt><dd>{money(s.unbilled)} <small>{pct(s.unbilled / s.contract)}</small></dd></div>
      </dl>
      {otherOpen > 0 && <p className="cz-hint cz-hint-warn">「其它」款項另有 {money(otherOpen)} 元已請未收，不在上面的進度內。</p>}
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

// 自動帶入平轉的提示：登打機電主約時，讓同事知道平轉不用另外登
export function PzNote({ its, items }) {
  const ms = its.map((i) => mirrorOf(i, items)).filter(Boolean)
  if (!ms.length) return null
  return <p className="ok-line">平轉不用登：存檔後，{ms.length > 1 ? `這 ${ms.length} 期` : '同一期'}的平轉會自動帶入相同日期，金額按平轉合約換算（全額為 {money(sumOf(ms, (i) => i.calc_amount))}）。</p>
}

// 每個案件：土建主約 vs 機電主約（和發票金額一致；平轉由系統帶入）
export function mergePlan(blocks, items) {
  const civB = blocks.find((b) => b.unit === '土建' && b.kind === '主約')
  const mepB = entryMepBlock(blocks, items)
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
      {rest.length > 0 && <h3 className="sub-h">其他區塊（土建、機電分列，金額已計入上方進度）</h3>}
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
        if (i.block_id === s.block_id || picked.has(i.id) || i.excluded || i.bill_date || isMirror(i) || (i.pz_shadow && !mirrorOf(i, items)) || norm(i.name) !== k) return
        if (!byBlock[i.block_id]) byBlock[i.block_id] = i
      })
      Object.values(byBlock).forEach((i) => out.set(i.id, i))
    } else {
      items.forEach((i) => {
        if (picked.has(i.id) || i.excluded || isMirror(i) || i.bill_date !== s.bill_date || isPaidUp(i)) return
        out.set(i.id, i)
      })
    }
  })
  return [...out.values()]
}

// ---------- 請款發票作廢（業主退回、改時間重開）----------
// 12/22 Elvis 定：項目保留、只作廢那次請款；營業額原月份不動、作廢當月扣回、重開再計入（方案 A）
export function InvoiceVoidDialog({ items, onClose, onSaved }) {
  const [date, setDate] = useState(todayISO())
  const [doc, setDoc] = useState('作廢')
  const [reason, setReason] = useState('')
  const o = useOp()
  const total = items.reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
  const save = () => {
    const p = []
    if (!date) p.push(['date', date === undefined ? '作廢日期格式不正確' : '請填作廢日期'])
    if (!reason.trim()) p.push(['reason', '請填作廢原因'])
    if (p.length) return o.fail(p)
    return o.run('void_invoices', { p_rows: items.map((i) => ({ id: i.id, updated_at: i.updated_at })), p_void_date: date, p_doc: doc, p_reason: reason.trim() },
      (d) => onSaved(d?.ids || items.map((i) => i.id)))
  }
  return (
    <Dialog err={o.err} onEdit={o.clear} help="void" title={`發票作廢（${items.length} 項）`} onClose={onClose} dirty={!!reason}
      actions={(closeIt) => <SaveButtons o={o} closeIt={closeIt} label="確認作廢" onSave={save} onOk={(d) => onSaved(d?.ids || [])} />}>
      <ul className="confirm-list">{items.map((i) => <li key={i.id}>{i.unit}｜{i.block_title}｜{i.name}：{money(i.invoice_amount)}（請款日 {fmtDate(i.bill_date)}）</li>)}</ul>
      <p>合計 <b>{money(total)}</b>。作廢後這些項目回到「未請款」，請款資料會留在下方「發票作廢紀錄」。重開時照一般請款登打即可。</p>
      <p className="muted">營業額：原請款月份不變，作廢日期那個月扣回，重開時再算進重開的月份。</p>
      <div className="grid2">
        <DateField label="作廢日期" value={date} onChange={setDate} error={o.at.date} hint="財務收回發票或開立折讓單的日期" />
        <div className="cz-field">
          <label htmlFor="iv-doc">方式</label>
          <select id="iv-doc" value={doc} onChange={(e) => setDoc(e.target.value)}>
            <option value="作廢">作廢發票（營業稅還沒申報）</option>
            <option value="折讓證明單">銷貨退回／折讓證明單（已申報）</option>
          </select>
          <p className="cz-hint">實際開哪一種以財務或會計師為準</p>
        </div>
      </div>
      <TextField label="原因（必填）" value={reason} onChange={setReason} error={o.at.reason} hint="例如：業主退回、改 1 月開立、金額錯誤" />
    </Dialog>
  )
}

export function VoidLog({ voids, items }) {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (
    <section>
      <h2>發票作廢紀錄（{voids.length}）</h2>
      <div className="cz-tablewrap stack">
        <table className="cz-table">
          <thead><tr><th>項目</th><th>原請款日</th><th className="num">原發票金額</th><th>作廢日期</th><th>方式</th><th>原因</th></tr></thead>
          <tbody>
            {voids.map((v) => {
              const i = byId.get(v.item_id)
              return (
                <tr key={v.id}>
                  <td className="lead wrap-txt">{i ? `${i.unit}｜${i.block_title}｜${i.name}` : `項目 ${v.item_id}`}</td>
                  <td className="half" data-l="原請款日">{fmtDate(v.bill_date)}</td>
                  <td className="num half" data-l="原發票金額">{money(v.invoice_amount)}</td>
                  <td className="half" data-l="作廢日期">{fmtDate(v.void_date)}</td>
                  <td className="half" data-l="方式">{v.doc_type}</td>
                  <td className="wrap-txt" data-l="原因">{v.reason}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
