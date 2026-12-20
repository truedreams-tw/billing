import { useEffect, useRef, useState } from 'react'
import { sb, fetchAll, money, pct, fmtDate, todayISO, errText, replaceQuery, newOpId, runOp, checkOp, pgText } from '../lib.js'
import { Loading, LoadError, useLoad, ItemStatus, DateField, MoneyField, TextField, Dialog, useAsk, H1 } from '../ui.jsx'
import { settled, isPaidUp, isLateBill, openAmount, MODES, modeLabel, unitsOf, canMergeMode } from '../rules.js'
import { rememberCase } from './Cases.jsx'
import { AddItemDialog, SplitDialog, ExcludeDialog, MergedView, UnitSummary, OpError, samePeriodCandidates } from './caseParts.jsx'

async function load(id) {
  const { data: c, error } = await sb.from('cases').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  if (!c) throw new Error('找不到這個案件')
  const { data: blocks, error: e2 } = await sb.from('blocks').select('*').eq('case_id', id).order('seq').order('id')
  if (e2) throw e2
  const items = await fetchAll(() => sb.from('v_items').select('*').eq('case_id', id).order('block_seq').order('seq').order('id'))
  const ids = items.map((i) => i.id)
  const receipts = ids.length ? await fetchAll(() => sb.from('receipts').select('*').in('item_id', ids).order('receipt_date').order('id')) : []
  return { c, blocks, items, receipts }
}

// 請款進度只看主約＋補充合約（追加減）＋平轉；「其它」「附約」另列
export const PROGRESS_KINDS = ['主約', '追加減', '平轉']
export const isOther = (i) => i.block_kind === '其它'
// 扣預付款／扣保留款：已請款的用登錄值；未請款的依同區塊已請款項目的扣款比例估算（案件設定有勾才扣）
const median = (xs) => { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)] }
export function deductOf(item, all, c) {
  const calc = Number(item.calc_amount || 0)
  if (item.bill_date || isOther(item)) return { pre: Number(item.prepay_deduct || 0), ret: Number(item.retention_deduct || 0) }
  const sib = all.filter((i) => i.block_id === item.block_id && i.bill_date && Number(i.calc_amount) > 0)
  const rate = (k) => median(sib.map((i) => Number(i[k] || 0) / Number(i.calc_amount)).filter((x) => x > 0 && x < 0.5))
  return {
    pre: Number(item.prepay_deduct || 0) || (c?.has_prepay ? Math.round(calc * rate('prepay_deduct')) : 0),
    ret: Number(item.retention_deduct || 0) || (c?.has_retention ? Math.round(calc * rate('retention_deduct')) : 0),
  }
}

export default function CaseDetail({ id, profile, focus, params }) {
  const [st, reload] = useLoad(() => load(id), [id])
  const [edit, setEdit] = useState(null)
  const [unit0, setUnit0] = useState(() => params?.get('u') || '')
  const [hide, setHide0] = useState(() => params?.get('hide') !== '0')
  const [sel, setSel] = useState(() => new Set())
  const [batch, setBatch] = useState('')
  const [adding, setAdding] = useState(null)
  const [splitting, setSplitting] = useState(null)
  const [excluding, setExcluding] = useState(null)
  const [hl, setHl] = useState(() => new Set())
  const [askEl, ask] = useAsk()
  const [bErr, setBErr] = useState('')
  const isAdmin = profile.role === 'admin'
  const canEdit = isAdmin || profile.role === 'staff'
  useEffect(() => {
    if (focus && st.data) {
      const it = st.data.items.find((i) => String(i.id) === focus)
      if (it) setEdit(it)
    }
  }, [focus, st.data])
  useEffect(() => { rememberCase(id) }, [id])
  // 剛存好的項目短暫標色，方便接續登打
  useEffect(() => { if (!hl.size) return undefined; const t = setTimeout(() => setHl(new Set()), 4000); return () => clearTimeout(t) }, [hl])
  if (st.loading && !st.data) return <Loading what="案件資料" />
  if (st.error && !st.data) return <LoadError error={st.error} onRetry={reload} />
  const { c, blocks, items, receipts } = st.data
  const today = todayISO()
  const units = unitsOf(c.mode)
  // 只有「土機合併」（同一付款比例表）的案件提供合併檢視；土機分開的案件兩邊各看
  const canMerge = units.length > 1 && canMergeMode(c.mode)
  const unit = units.includes(unit0) || (unit0 === '合併' && canMerge) ? unit0 : units[0]
  const path = `/case/${encodeURIComponent(id)}`
  const q = (o) => ({ u: unit === units[0] ? '' : unit, hide: hide ? '' : 0, ...o })
  // 切換頁籤時保留勾選，才能把土建、機電（空調）同一期一起批次登打
  const setUnit = (u) => { setUnit0(u); replaceQuery(path, q({ u: u === units[0] ? '' : u })) }
  const setHide = (v) => { setHide0(v); replaceQuery(path, q({ hide: v ? '' : 0 })) }
  const close = () => { setEdit(null); if (focus) replaceQuery(path, q({})) }
  // 存好後：留在原本的頁籤與捲動位置，重新讀資料並標出剛改的項目
  const saved = (ids) => { setHl(new Set(ids)); reload() }
  const toggle = (ids) => setSel((x) => {
    const nx = new Set(x)
    const on = ids.every((i) => nx.has(i))
    ids.forEach((i) => (on ? nx.delete(i) : nx.add(i)))
    return nx
  })
  const selItems = items.filter((i) => sel.has(i.id))
  const more = samePeriodCandidates(selItems, items)
  const shownUnits = unit === '合併' ? units : [unit]
  const elsewhere = selItems.filter((i) => !shownUnits.includes(i.unit)).length
  const notBillable = selItems.filter((i) => i.bill_date || i.excluded)
  const notReceivable = selItems.filter((i) => !i.bill_date || isPaidUp(i) || i.excluded)
  const canBill = selItems.length > 0 && notBillable.length === 0
  const canRecv = selItems.length > 0 && notReceivable.length === 0
  const selTotal = selItems.reduce((s, i) => s + (i.bill_date ? openAmount(i) : Number(i.calc_amount || 0)), 0)
  const restore = async () => {
    if (!await ask({ title: `恢復追蹤 ${selItems.length} 個項目？`, body: '恢復後會重新出現在待辦、未收帳款與帳齡中。', ok: '恢復追蹤', safe: true })) return
    const { error } = await sb.from('items').update({ excluded: false, excluded_note: null }).in('id', selItems.map((i) => i.id))
    if (error) { setBErr(pgText(error)); return }
    setBErr(''); setSel(new Set()); saved(selItems.map((i) => i.id))
  }

  const shown = unit === '合併' ? units : [unit]
  const shownIds = new Set(blocks.filter((b) => shown.includes(b.unit || units[0])).map((b) => b.id))
  const doneCount = items.filter((i) => shownIds.has(i.block_id) && settled(i)).length
  const row = { today, canEdit, sel, hl, hide, receipts, onEdit: setEdit, onToggle: toggle }
  return (
    <>
      <p><a href="#/cases">← 全部案件</a></p>
      <H1 doc={c.name}>{c.name} <span className="muted">{c.id}・{c.company}・{c.category !== '一般' ? `${c.category}・` : ''}{modeLabel(c.mode)}{c.closed ? '・已結案' : ''}</span></H1>
      {c.payment_terms && <p className="muted">付款條件：{c.payment_terms}</p>}
      {isAdmin && <CaseSettings c={c} onSaved={reload} />}
      {st.error && <p className="err" role="alert">重新讀取失敗：{st.error} <button type="button" className="linkbtn" onClick={reload}>重試</button></p>}
      <div className="case-bar">
        {units.length > 1 && (
          <div className="unit-sw" role="group" aria-label="切換土建／機電">
            {[...units, ...(canMerge ? ['合併'] : [])].map((u) => (
              <button key={u} type="button" className="cz-btn" aria-pressed={u === unit} onClick={() => setUnit(u)}>{u === '合併' ? '土建＋機電合併' : u}</button>
            ))}
          </div>
        )}
        <label className="check sw">
          <input type="checkbox" role="switch" checked={hide} onChange={(e) => setHide(e.target.checked)} /> 隱藏已收齊與排除追蹤的項目{doneCount ? `（${doneCount} 項）` : ''}
        </label>
      </div>
      {unit === '合併' ? (
        <MergedView blocks={blocks} items={items} row={row}
          renderBlock={(b) => <Block key={b.id} b={b} unitTag items={items.filter((i) => i.block_id === b.id)} row={row} onAdd={canEdit ? () => setAdding(b) : null} />} />
      ) : (
        <section>
          <UnitSummary title={unit} blocks={blocks.filter((b) => (b.unit || units[0]) === unit)} items={items} />
          {blocks.filter((b) => (b.unit || units[0]) === unit).map((b) => (
            <Block key={b.id} b={b} items={items.filter((i) => i.block_id === b.id)} row={row} onAdd={canEdit ? () => setAdding(b) : null} />
          ))}
          {blocks.every((b) => (b.unit || units[0]) !== unit) && <p className="muted none">沒有{unit}區塊。</p>}
        </section>
      )}
      {canEdit && sel.size > 0 && (
        <div className="batch-bar" role="region" aria-label="批次處理">
          <div className="sel-sum">
            <b>已勾選 {sel.size} 項・合計 {money(selTotal)}</b>
            {elsewhere > 0 && <span className="muted">其中 {elsewhere} 項在其他頁籤</span>}
            {!canBill && !canRecv && <span className="err">
              {notBillable.length && notBillable.length < selItems.length ? `其中 ${notBillable.length} 項已請款或已排除追蹤，不能批次請款；` : ''}
              {notReceivable.length && notReceivable.length < selItems.length ? `${notReceivable.length} 項尚未請款或已收齊，不能批次收款` : ''}
              {notBillable.length === selItems.length && notReceivable.length === selItems.length ? '這些項目已收齊或已排除追蹤' : ''}
            </span>}
          </div>
          <button type="button" className="cz-btn cz-btn--primary" disabled={!canBill} onClick={() => setBatch('bill')}>批次請款</button>
          <button type="button" className="cz-btn" disabled={!canRecv} onClick={() => setBatch('recv')}>批次收款</button>
          {isAdmin && (selItems.every((i) => i.excluded)
            ? <button type="button" className="cz-btn" onClick={restore}>恢復追蹤</button>
            : <button type="button" className="cz-btn" onClick={() => setExcluding(selItems.filter((i) => !i.excluded))}>排除追蹤</button>)}
          {more.length > 0 && <button type="button" className="cz-btn" title={more.map((i) => `${i.block_title}｜${i.name}`).join('\n')}
            onClick={() => setSel((x) => new Set([...x, ...more.map((i) => i.id)]))}>
            {selItems.some((i) => !i.bill_date) ? `加選其他表的同一期（${more.length} 項）` : `加選同一天請款的項目（${more.length} 項）`}</button>}
          <button type="button" className="cz-btn" onClick={() => setSel(new Set())}>清除選取</button>
          {bErr && <span className="err" role="alert">{bErr}</span>}
        </div>
      )}
      {askEl}
      {batch && <BatchDialog mode={batch} c={c} items={selItems} all={items} onClose={() => setBatch('')} onSaved={() => { setBatch(''); setSel(new Set()); saved(selItems.map((i) => i.id)) }} />}
      {edit && <EntryDialog item={edit} all={items} c={c} profile={profile} receipts={receipts.filter((r) => r.item_id === edit.id)} isAdmin={isAdmin}
        onClose={close} onSaved={() => { close(); saved([edit.id]) }} onSplit={() => { setSplitting(edit); close() }} />}
      {adding && <AddItemDialog block={adding} items={items.filter((i) => i.block_id === adding.id)} onClose={() => setAdding(null)} onSaved={(nid) => { setAdding(null); saved([nid]) }} />}
      {splitting && <SplitDialog item={splitting} onClose={() => setSplitting(null)} onSaved={(ids) => { setSplitting(null); saved(ids) }} />}
      {excluding && <ExcludeDialog items={excluding} onClose={() => setExcluding(null)} onSaved={() => { setExcluding(null); setSel(new Set()); saved(excluding.map((i) => i.id)) }} />}
    </>
  )
}

// 一個區塊（付款比例表、追加減、其它…）
function Block({ b, items: all, row, onAdd, unitTag }) {
  const bi = row.hide ? all.filter((i) => !settled(i)) : all
  const bBilled = all.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
  const bRecv = all.reduce((s, i) => s + Number(i.received || 0), 0)
  const bc = Number(b.contract_amount || 0)
  const rsum = all.reduce((s, i) => s + Number(i.ratio || 0), 0)
  const hasRatio = !['其它', '追加減'].includes(b.kind) && all.some((i) => i.ratio != null)
  const ratioOver = hasRatio && rsum > 1.0001
  const ratioLeft = hasRatio && rsum < 0.9999
  return (
    <div className="blk">
      <div className="blk-hd">
        <h3>{unitTag && b.unit ? `${b.unit}｜` : ''}{b.title}</h3>
        <span className="muted">{b.kind}・合約 {money(b.contract_amount)}{bc ? `・已請 ${pct(bBilled / bc)}・已收 ${pct(bRecv / bc)}` : ''}{b.tax_type ? `・${b.tax_type}` : ''}{!b.counts_revenue ? '・不計營業額' : ''}</span>
        {onAdd && <button type="button" className="cz-btn cz-btn--sm blk-add" onClick={onAdd}>＋新增項目</button>}
      </div>
      {ratioOver && <p className="warn-line">比例合計 {pct(rsum)}，超過 100%，請確認是否多列項目。</p>}
      {ratioLeft && <p className="muted">比例合計 {pct(rsum)}，還有 {pct(1 - rsum)} 尚未列項目{onAdd ? '，可用「＋新增項目」補上' : ''}。</p>}
      {bi.length === 0 ? <p className="muted none">{all.length ? '✓ 這個區塊的項目都已收齊。' : '還沒有項目。'}</p> : (
        <div className="cz-tablewrap stack">
          <table className="cz-table items-t">
            <thead><tr>{row.canEdit && <th className="ck"><span className="sr-only">勾選</span></th>}<th className="lead">項目</th><th>比例</th><th>金額</th><th>預估請款</th><th>請款日</th><th>發票金額</th><th>收款日</th><th>已收</th><th>狀態</th></tr></thead>
            <tbody>{bi.map((i) => <ItemRow key={i.id} i={i} row={row} />)}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ItemRow({ i, row }) {
  const { today, canEdit, sel, hl, receipts } = row
  const rs = receipts.filter((r) => r.item_id === i.id)
  const e = (v) => (v === '' || v == null ? ' empty' : '')
  return (
    <tr className={`${canEdit ? 'click' : ''}${sel.has(i.id) ? ' picked' : ''}${hl.has(i.id) ? ' just' : ''}`} onClick={() => canEdit && row.onEdit(i)}>
      {canEdit && <td className="ck o0" onClick={(ev) => ev.stopPropagation()}><input type="checkbox" aria-label={`勾選 ${i.name}`} checked={sel.has(i.id)} onChange={() => row.onToggle([i.id])} /></td>}
      <td className="wrap-txt lead o1">{canEdit ? <button type="button" className="linkbtn" onClick={(ev) => { ev.stopPropagation(); row.onEdit(i) }}>{i.name}</button> : i.name}
        {i.note && <div className="muted">{i.note}</div>}
        {i.excluded && <div className="muted">排除追蹤{i.excluded_note ? `：${i.excluded_note}` : ''}{i.excluded_at ? `（${i.excluded_by_name || ''} ${fmtDate(i.excluded_at.slice(0, 10))}）` : ''}</div>}</td>
      <td className={`num half o6${isOther(i) ? ' empty' : e(i.ratio)}`} data-l="比例">{!isOther(i) && i.ratio != null ? pct(i.ratio) : ''}</td>
      <td className={`num half o3${e(i.calc_amount)}`} data-l="金額">{money(i.calc_amount)}</td>
      <td className={`dt half o4${e(i.forecast_date)}`} data-l="預估請款">{fmtDate(i.forecast_date)}</td>
      <td className={`dt half o4${e(i.bill_date)}`} data-l="請款日">{fmtDate(i.bill_date)}</td>
      <td className={`num half o3${i.bill_date ? '' : ' empty'}`} data-l="發票金額">{i.bill_date ? money(i.invoice_amount) : ''}</td>
      <td className={`dt half o5${rs.length ? '' : ' empty'}`} data-l="收款日">{rs.map((r) => <div key={r.id}>{fmtDate(r.receipt_date)}</div>)}</td>
      <td className={`num half o5${i.received ? '' : ' empty'}`} data-l="已收">{i.received ? money(i.received) : ''}</td>
      <td className="dt o2"><ItemStatus i={i} today={today} /></td>
    </tr>
  )
}
export { ItemRow }

// 批次請款：同一天、同一張發票請多個項目；批次收款：同一天收多項。整批一次存，不會只存一半。
function BatchDialog({ mode, c, items, all, onClose, onSaved }) {
  const bill = mode === 'bill'
  const [op] = useState(newOpId)
  const [d, setD] = useState(todayISO())
  const [invDate, setInvDate] = useState(null)
  const [invNo, setInvNo] = useState('')
  const [exp, setExp] = useState(null)
  const ded = Object.fromEntries(items.map((i) => [i.id, deductOf(i, all, c)]))
  const net = (i) => Math.round(Number(i.calc_amount || 0) - ded[i.id].pre - ded[i.id].ret)
  const [amt, setAmt] = useState(() => Object.fromEntries(items.map((i) => [i.id, bill ? net(i) : openAmount(i)])))
  const [why, setWhy] = useState({})
  const [err, setErr] = useState('')
  const [unknown, setUnknown] = useState(false)
  const [bad, setBad] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const total = items.reduce((s, i) => s + Number(amt[i.id] || 0), 0)
  const leftAfter = bill ? null : items.reduce((s, i) => s + openAmount(i), 0) - total
  const check = () => {
    setErr(''); setBad(null)
    if (!d) return setErr(bill ? '請填請款日' : '請填收款日'), false
    const miss = items.find((i) => amt[i.id] == null)
    if (miss) return setErr(`「${miss.name}」沒有金額`), setBad(miss.id), false
    if (bill) {
      const need = items.find((i) => !isOther(i) && Math.abs(Number(amt[i.id]) - net(i)) > 100 && !(why[i.id] || '').trim())
      if (need) return setErr(`「${need.name}」發票金額與應請金額差超過 100 元，請填差額原因`), setBad(need.id), false
    } else {
      const early = items.find((i) => d < i.bill_date)
      if (early) return setErr(`收款日不可早於「${early.name}」的請款日 ${fmtDate(early.bill_date)}`), setBad(early.id), false
      const over = items.find((i) => Number(amt[i.id]) > openAmount(i) + 1)
      if (over) return setErr(`「${over.name}」收款 ${money(amt[over.id])} 超過未收 ${money(openAmount(over))}`), setBad(over.id), false
      if (!total) return setErr('收款金額合計為 0'), false
    }
    return true
  }
  const save = async () => {
    setBusy(true); setErr(''); setUnknown(false)
    const r = bill
      ? await runOp('bill_items', { p_bill_date: d, p_invoice_date: invDate, p_invoice_no: invNo || null, p_expected: exp,
        p_rows: items.map((i) => ({ id: i.id, updated_at: i.updated_at, invoice_amount: amt[i.id], diff_reason: why[i.id] || null, prepay_deduct: ded[i.id].pre, retention_deduct: ded[i.id].ret })) }, op)
      : await runOp('receive_items', { p_date: d, p_rows: items.map((i) => ({ id: i.id, amount: amt[i.id] })) }, op)
    setBusy(false)
    if (r.ok) onSaved(); else { setErr(r.error); setUnknown(!!r.unknown); setConfirm(false) }
  }
  const recheck = async () => { setBusy(true); const r = await checkOp(op); setBusy(false); if (r.ok) onSaved(); else { setErr(r.error); setUnknown(!!r.unknown) } }
  return (
    <Dialog title={`${bill ? '批次請款' : '批次收款'}（${items.length} 項）`} onClose={onClose} dirty
      actions={(closeIt) => <>
        <button type="button" className="cz-btn" onClick={confirm ? () => setConfirm(false) : closeIt}>{confirm ? '回去修改' : '取消'}</button>
        {unknown ? <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={recheck}>{busy ? '查詢中…' : '查詢儲存結果'}</button>
          : confirm ? <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : `確認儲存 ${items.length} 項`}</button>
            : <button type="button" className="cz-btn cz-btn--primary" onClick={() => check() && setConfirm(true)}>下一步：核對</button>}
      </>}>
      {confirm ? (
        <div className="confirm-box">
          <p>請核對後再儲存：</p>
          <dl className="kv">
            <dt>案件</dt><dd>{c.name}</dd>
            <dt>{bill ? '請款日' : '收款日'}</dt><dd>{fmtDate(d)}</dd>
            {bill && <><dt>發票日期</dt><dd>{fmtDate(invDate || d)}</dd></>}
            {bill && invNo && <><dt>發票號碼</dt><dd>{invNo}</dd></>}
            <dt>項目數</dt><dd>{items.length} 項</dd>
            <dt>{bill ? '發票金額合計' : '收款合計'}</dt><dd><b>{money(total)}</b></dd>
            {!bill && <><dt>收款後這些項目還未收</dt><dd>{money(leftAfter)}</dd></>}
          </dl>
          <ul className="confirm-list">{items.map((i) => <li key={i.id}>{i.unit}｜{i.block_title}｜{i.name}：{money(amt[i.id])}</li>)}</ul>
        </div>
      ) : (<>
        <div className="grid2">
          <DateField label={bill ? '請款日' : '收款日'} value={d} onChange={setD} hint="可直接打 12/6" />
          {bill && <DateField label="發票日期" value={invDate} onChange={setInvDate} hint="空白＝同請款日" />}
          {bill && <TextField label="發票號碼" value={invNo} onChange={setInvNo} plain />}
          {bill && <DateField label="預計收款日" value={exp} onChange={setExp} />}
        </div>
        <h3>{bill ? '各項發票金額' : '各項收款金額'}</h3>
        {items.map((i) => {
          const diff = bill ? Number(amt[i.id] || 0) - net(i) : 0
          const dtxt = bill && (ded[i.id].pre || ded[i.id].ret) ? `（已扣${ded[i.id].pre ? `預付款 ${money(ded[i.id].pre)}` : ''}${ded[i.id].pre && ded[i.id].ret ? '、' : ''}${ded[i.id].ret ? `保留款 ${money(ded[i.id].ret)}` : ''}）` : ''
          return (
            <div key={i.id} className={`batch-row${bad === i.id ? ' is-bad' : ''}`}>
              <MoneyField label={`${i.unit}｜${i.block_title}｜${i.name}`} value={amt[i.id]} onChange={(v) => setAmt((x) => ({ ...x, [i.id]: v }))}
                error={bad === i.id ? err : ''}
                hint={bill ? (isOther(i) ? '其它款項，依實際金額填寫' : diff ? `應請 ${money(net(i))}${dtxt}，差 ${money(diff)}` : `應請 ${money(net(i))}${dtxt}`) : `尚未收 ${money(openAmount(i))}`} />
              {bill && !isOther(i) && Math.abs(diff) > 100 && <TextField label="差額原因（必填）" value={why[i.id]} onChange={(v) => setWhy((x) => ({ ...x, [i.id]: v }))} hint={ded[i.id].pre || ded[i.id].ret ? '已扣的預付款、保留款不算差額' : '例如：尾數調整、業主扣款'} />}
            </div>
          )
        })}
        <p className="muted" role="status">合計 {money(total)}</p>
      </>)}
      <OpError err={err} />
    </Dialog>
  )
}

function EntryDialog({ item, all, c, profile, receipts, isAdmin, onClose, onSaved, onSplit }) {
  const [op] = useState(newOpId)
  const [unknown, setUnknown] = useState(false)
  const d0 = deductOf(item, all, c)
  const init = {
    prepay_deduct: d0.pre, retention_deduct: d0.ret,
    forecast_date: item.forecast_date, bill_date: item.bill_date, invoice_date: item.invoice_date,
    invoice_amount: item.invoice_amount, invoice_no: item.invoice_no, expected_receipt_date: item.expected_receipt_date,
    diff_reason: item.diff_reason, note: item.note,
  }
  Object.keys(init).forEach((k) => { if (init[k] === undefined) init[k] = null })
  const [f, setF] = useState(init)
  const [rs, setRs] = useState(receipts.map((r) => ({ ...r })))
  const [err, setErr] = useState('')
  const [errAt, setErrAt] = useState('')
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [askEl, ask] = useAsk()
  const errBox = useRef(null)
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }))
  const calc = Number(item.calc_amount || 0)
  const inv = f.invoice_amount
  const net = calc - Number(f.prepay_deduct || 0) - Number(f.retention_deduct || 0)
  const showPre = !isOther(item) && (c?.has_prepay || Number(f.prepay_deduct || 0) !== 0)
  const showRet = !isOther(item) && (c?.has_retention || Number(f.retention_deduct || 0) !== 0)
  const diff = inv != null && inv !== undefined ? Number(inv) - net : 0
  const other = isOther(item)
  const needReason = !other && Math.abs(diff) > 100
  const rsum = rs.filter((r) => !r._del).reduce((s, r) => s + Number(r.amount || 0), 0)
  const dirty = JSON.stringify(f) !== JSON.stringify(init) || rs.some((r) => r._del || r._dirty || !r.id)

  // 驗證失敗：焦點移到第一個紅字欄位
  useEffect(() => {
    if (!tick) return
    const bad = document.querySelector('.dlg-body [aria-invalid="true"]')
    const el = bad || errBox.current
    if (el) { el.scrollIntoView({ block: 'center' }); if (bad) bad.focus() }
  }, [tick])
  const fail = (msg, at = '') => { setErr(msg); setErrAt(at); setTick((n) => n + 1) }

  const save = async () => {
    setErr(''); setErrAt('')
    if (Object.values(f).some((v) => v === undefined) || rs.some((r) => !r._del && (r.receipt_date === undefined || r.amount === undefined))) return fail('有欄位格式不正確，請看紅字修正')
    if (f.bill_date && (f.invoice_amount == null)) return fail('有請款日時，請填發票金額', 'invoice_amount')
    if (needReason && !(f.diff_reason || '').trim()) return fail(`發票金額與應請金額差 ${money(diff)} 元，請填差額原因`, 'diff_reason')
    const live = rs.filter((r) => !r._del)
    if (live.length && !f.bill_date) return fail('要先有請款日，才能登收款')
    if (live.some((r) => !r.receipt_date || r.amount == null)) return fail('每筆收款都要有收款日和金額', 'receipts')
    if (live.some((r) => r.receipt_date < f.bill_date)) return fail('收款日不可早於請款日', 'receipts')
    if (f.invoice_amount != null && rsum > Number(f.invoice_amount) + 1) return fail(`收款合計 ${money(rsum)} 超過發票金額`, 'receipts')
    setBusy(true); setUnknown(false)
    const upd = { ...f }
    if (!upd.bill_date) { delete upd.prepay_deduct; delete upd.retention_deduct } else {
      upd.prepay_deduct = Number(upd.prepay_deduct || 0); upd.retention_deduct = Number(upd.retention_deduct || 0)
    }
    if (!isAdmin) delete upd.forecast_date
    if (upd.bill_date && !upd.invoice_date) upd.invoice_date = upd.bill_date
    const rows = rs.filter((r) => (r._del && r.id) || (!r._del && (!r.id || r._dirty)))
      .map((r) => (r._del ? { id: r.id, del: true } : { id: r.id || null, receipt_date: r.receipt_date, amount: r.amount, note: r.note || null }))
    // 項目欄位與收款一次存完；中途失敗就整筆不存
    const res = await runOp('save_item', { p_id: item.id, p_updated_at: item.updated_at, p_fields: upd, p_receipts: rows }, op)
    setBusy(false)
    if (res.ok) onSaved(); else { setUnknown(!!res.unknown); fail(res.error) }
  }
  const recheck = async () => { setBusy(true); const r = await checkOp(op); setBusy(false); if (r.ok) onSaved(); else { setUnknown(!!r.unknown); fail(r.error) } }
  const canStruct = !item.bill_date && !receipts.length
  const canRemove = canStruct && (isAdmin || (item.created_by && item.created_by === profile.id))
  const remove = async () => {
    if (!await ask({ title: `刪除「${item.name}」？`, body: '只能刪除還沒請款、沒有收款的項目。刪除後無法復原。', ok: '刪除項目' })) return
    setBusy(true)
    const { error } = await sb.rpc('remove_item', { p_id: item.id })
    setBusy(false)
    if (error) fail(pgText(error)); else onSaved()
  }
  const setR = (idx, k, v) => setRs((xs) => xs.map((r, j) => (j === idx ? { ...r, [k]: v, _dirty: true } : r)))
  const delR = async (idx) => {
    if (await ask({ title: '刪除這筆收款？', body: '按「儲存」後才會真正刪除。', ok: '刪除' })) setRs((xs) => xs.map((x, j) => (j === idx ? { ...x, _del: true } : x)))
  }
  const rBad = (r) => errAt === 'receipts' && (!r.receipt_date || r.amount == null || (f.bill_date && r.receipt_date < f.bill_date))
  return (
    <Dialog title={`${item.case_name}｜${item.unit}｜${item.name}`} onClose={onClose} dirty={dirty}
      actions={(close) => <>
        <button type="button" className="cz-btn" onClick={close}>取消</button>
        {unknown ? <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={recheck}>{busy ? '查詢中…' : '查詢儲存結果'}</button>
          : <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>}
      </>}>
      <div className="fc-top">
        {isAdmin ? <DateField label="預估請款日" value={f.forecast_date} onChange={set('forecast_date')} hint="依內控進度表；工地回報也會更新" /> :
          <div className="cz-field"><span className="lbl">預估請款日</span><p className="fc-v">{fmtDate(f.forecast_date) || '未填'}</p><p className="cz-hint">由管理者或工地回報更新</p></div>}
      </div>
      <p className="muted">{other ? `${item.block_title}・其它款項，不依比例計算${calc ? `・登錄金額 ${money(calc)} 元` : ''}` : `${item.block_title}・比例 ${item.ratio != null ? pct(item.ratio) : '-'}・計算金額 ${money(calc)} 元${item.amount_locked ? '（固定金額）' : ''}`}</p>
      <div className="grid2">
        <DateField label="請款日" value={f.bill_date} onChange={(v) => setF((x) => ({ ...x, bill_date: v, invoice_date: x.invoice_date && x.invoice_date !== x.bill_date ? x.invoice_date : v }))} hint="可直接打 12/6" />
        <MoneyField label="發票金額（含稅）" value={f.invoice_amount} onChange={set('invoice_amount')}
          error={f.invoice_amount === undefined ? '請輸入數字' : errAt === 'invoice_amount' ? '請填發票金額' : ''}
          hint={other ? '依實際開立金額填寫' : inv == null ? `應請 ${money(net)}` : diff ? `與應請金額 ${money(net)} 差 ${money(diff)} 元` : '與應請金額相同'} />
      </div>
      {(showPre || showRet) && (
        <div className="grid2">
          {showPre && <MoneyField label="扣回預付款" value={f.prepay_deduct} onChange={set('prepay_deduct')} hint={item.bill_date ? '' : '依同區塊已請款項目的比例預估，可修改'} />}
          {showRet && <MoneyField label="扣保留款" value={f.retention_deduct} onChange={set('retention_deduct')} hint={item.bill_date ? '' : '依同區塊已請款項目的比例預估，可修改'} />}
        </div>
      )}
      {(showPre || showRet) && <p className="muted">應請金額＝計算金額 {money(calc)}{showPre ? ` − 扣回預付款 ${money(f.prepay_deduct || 0)}` : ''}{showRet ? ` − 扣保留款 ${money(f.retention_deduct || 0)}` : ''} ＝ {money(net)}</p>}
      {inv == null && net > 0 && <p><button type="button" className="cz-btn cz-btn--sm" onClick={() => set('invoice_amount')(Math.round(net))}>帶入應請金額 {money(net)}</button></p>}
      {needReason && <TextField label="差額原因（必填）" value={f.diff_reason} onChange={set('diff_reason')} hint="例如：尾數調整、業主扣款" error={errAt === 'diff_reason' ? '請填差額原因' : ''} />}
      <div className="grid2 mt4">
        <DateField label="發票日期" value={f.invoice_date} onChange={set('invoice_date')} hint="預設同請款日，跨年開發票時再改" />
        <TextField label="發票號碼" value={f.invoice_no} onChange={set('invoice_no')} plain />
        <DateField label="預計收款日" value={f.expected_receipt_date} onChange={set('expected_receipt_date')} />
      </div>
      <h3>收款</h3>
      {rs.map((r, idx) => !r._del && (
        <div className="row" key={r.id || `n${idx}`}>
          <DateField label="收款日" value={r.receipt_date} onChange={(v) => setR(idx, 'receipt_date', v)} />
          <MoneyField label="收款金額" value={r.amount} onChange={(v) => setR(idx, 'amount', v)} error={r.amount === undefined ? '請輸入數字' : rBad(r) && r.amount == null ? '請填金額' : ''} />
          <button type="button" className="cz-btn cz-btn--sm" onClick={() => delR(idx)}>刪除這筆</button>
        </div>
      ))}
      <p className="muted" role="status">收款合計 {money(rsum)}{f.invoice_amount != null ? `／發票金額 ${money(f.invoice_amount)}${rsum >= Number(f.invoice_amount) - 1 && rsum > 0 ? '（已收齊）' : ''}` : ''}</p>
      <p><button type="button" className="cz-btn cz-btn--sm" disabled={!f.bill_date}
        onClick={() => setRs((xs) => [...xs, { receipt_date: null, amount: f.invoice_amount != null ? Math.max(0, Number(f.invoice_amount) - rsum) : null }])}>
        ＋新增一筆收款</button>{!f.bill_date && <span className="muted"> 先填請款日才能登收款</span>}</p>
      <TextField label="備註" multiline value={f.note} onChange={set('note')} />
      {canStruct && (
        <div className="struct-acts">
          <button type="button" className="cz-btn cz-btn--sm" onClick={onSplit}>拆分這個項目</button>
          {canRemove && <button type="button" className="cz-btn cz-btn--sm cz-btn--danger" disabled={busy} onClick={remove}>刪除這個項目</button>}
          <span className="muted">還沒請款的項目可以拆成多筆，例如驗收款 5% 拆成 3%＋2%。</span>
        </div>
      )}
      {err && <p className="err" role="alert" ref={errBox} tabIndex={-1}>{err}</p>}
      {askEl}
    </Dialog>
  )
}

function CaseSettings({ c, onSaved }) {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState(c)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => setF(c), [c])
  const save = async () => {
    setBusy(true); setErr('')
    const { error } = await sb.from('cases').update({
      site_manager: f.site_manager, site_email: f.site_email, payment_terms: f.payment_terms, has_prepay: f.has_prepay, has_retention: f.has_retention,
      closed: f.closed, mep_revenue_basis: f.mep_revenue_basis, owner_name: f.owner_name, mode: f.mode,
    }).eq('id', c.id)
    setBusy(false)
    if (error) setErr(errText(error)); else { setOpen(false); onSaved() }
  }
  if (!open) return <p><button type="button" className="cz-btn cz-btn--sm" onClick={() => setOpen(true)}>案件設定（管理者）</button></p>
  const dirty = JSON.stringify(f) !== JSON.stringify(c)
  return (
    <Dialog title={`案件設定：${c.name}`} onClose={() => { setF(c); setOpen(false) }} dirty={dirty}
      actions={(close) => <>
        <button type="button" className="cz-btn" onClick={close}>取消</button>
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>
      </>}>
      <div className="grid2">
        <TextField label="業主" value={f.owner_name} onChange={(v) => setF({ ...f, owner_name: v })} />
        <ManagerPick c={c} value={f.site_manager} onPick={(name, email) => setF({ ...f, site_manager: name, site_email: email ?? f.site_email })} />
        <TextField label="工地主任 Email（寄工地回報連結用）" type="email" plain value={f.site_email} onChange={(v) => setF({ ...f, site_email: v })} hint="從通訊錄選人會自動帶入" />
        <div className="cz-field"><label htmlFor="cmode">案件類別</label>
          <select id="cmode" value={f.mode === '合併' ? '土機合併' : f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
            {MODES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          <p className="cz-hint">土機合併＝同一份付款比例表依比例拆土建、機電；土機分開＝土建、機電各有付款比例表</p>
        </div>
        {c.mep_revenue_basis && (
          <div className="cz-field"><label htmlFor="mrb">機電營業額依</label>
            <select id="mrb" value={f.mep_revenue_basis} onChange={(e) => setF({ ...f, mep_revenue_basis: e.target.value })}>
              <option value="平轉">平轉合約金額</option><option value="原機電">原機電合約金額</option>
            </select>
          </div>
        )}
      </div>
      <TextField label="付款條件" multiline value={f.payment_terms} onChange={(v) => setF({ ...f, payment_terms: v })} />
      <label className="check">
        <input type="checkbox" checked={!!f.has_prepay} onChange={(e) => setF({ ...f, has_prepay: e.target.checked })} /> 請款時扣回預付款
      </label>
      <label className="check">
        <input type="checkbox" checked={!!f.has_retention} onChange={(e) => setF({ ...f, has_retention: e.target.checked })} /> 請款時扣保留款
      </label>
      <label className="check">
        <input type="checkbox" checked={!!f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} /> 已結案
      </label>
      {err && <p className="err" role="alert">{err}</p>}
    </Dialog>
  )
}

// 工地主任：從通訊錄挑人，Email＝帳號@truedreams.com.tw；部門或職稱含案名的人排前面
const MAIL_DOMAIN = 'truedreams.com.tw'
function ManagerPick({ c, value, onPick }) {
  const [q, setQ] = useState(value || '')
  const [dir, setDir] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { setQ(value || '') }, [value])
  useEffect(() => {
    let on = true
    fetchAll(() => sb.from('directory').select('username,name,dept,title,area').order('name').order('username')).then((d) => on && setDir(d)).catch(() => on && setDir([]))
    return () => { on = false }
  }, [])
  const key = c.name.replace(/[()（）].*$/, '').slice(0, 2)
  const hits = (dir || []).filter((p) => !q || p.name.includes(q) || p.username.includes(q.toLowerCase()))
    .map((p) => ({ ...p, score: (`${p.dept || ''}${p.area || ''}`.includes(key) ? 2 : 0) + (/主任|工地/.test(`${p.title || ''}${p.dept || ''}`) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score).slice(0, 8)
  return (
    <div className="cz-field pick">
      <label htmlFor="mgr">工地主任</label>
      <input id="mgr" value={q} autoComplete="off" spellCheck={false} placeholder="打姓名或帳號搜尋通訊錄"
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); onPick(e.target.value, undefined) }} />
      {open && hits.length > 0 && (
        <ul className="pick-list" role="listbox">
          {hits.map((p) => (
            <li key={p.username}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(p.name); setOpen(false); onPick(p.name, `${p.username}@${MAIL_DOMAIN}`) }}>
              <b>{p.name}</b> <span className="muted">{[p.dept, p.title].filter(Boolean).join('・')}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  )
}

