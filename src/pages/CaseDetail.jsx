import { useEffect, useRef, useState } from 'react'
import { sb, fetchAll, money, pct, fmtDate, fmtMD, todayISO, replaceQuery, pgText } from '../lib.js'
import { Loading, LoadError, useLoad, ItemStatus, useAsk, H1, Toast, BackLink } from '../ui.jsx'
import { settled, isPaidUp, openAmount, planDate, siteSlip, modeLabel, unitsOf, canMergeMode } from '../rules.js'
import { rememberCase } from './recent.js'
import { AddItemDialog, SupplementDialog, InvoiceVoidDialog, VoidLog, SplitDialog, ExcludeDialog, MergedView, UnitSummary, samePeriodCandidates } from './caseParts.jsx'
import { isOther } from './caseCalc.js'
import { isMirror } from '../pz.js'
import BatchDialog from './BatchDialog.jsx'
import EntryDialog from './EntryDialog.jsx'
import CaseSettings from './CaseSettings.jsx'

async function load(id) {
  const { data: c, error } = await sb.from('cases').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  if (!c) {
    // 案號改過：用舊案號的網址也能開，直接轉到新案號
    const { data: moved } = await sb.from('cases').select('id').contains('old_ids', [id]).limit(1)
    if (moved?.length) { location.replace(`#/case/${encodeURIComponent(moved[0].id)}`); return new Promise(() => {}) }
    throw new Error('找不到這個案件')
  }
  const { data: blocks, error: e2 } = await sb.from('blocks').select('*').eq('case_id', id).order('seq').order('id')
  if (e2) throw e2
  const items = await fetchAll(() => sb.from('v_items').select('*').eq('case_id', id).order('block_seq').order('seq').order('id'))
  const ids = items.map((i) => i.id)
  const receipts = ids.length ? await fetchAll(() => sb.from('receipts').select('*').in('item_id', ids).order('receipt_date').order('id')) : []
  const voids = ids.length ? await fetchAll(() => sb.from('invoice_voids').select('*').in('item_id', ids).order('void_date').order('id')) : []
  return { c, blocks, items, receipts, voids }
}

export default function CaseDetail({ id, profile, focus, params }) {
  const [msg, setMsg] = useState('')
  const [st, reload] = useLoad(() => load(id), [id], `case:${id}`)
  const [edit, setEdit] = useState(null)
  const opened = useRef(false)
  const [unit0, setUnit0] = useState(() => params?.get('u') || '')
  const [hide, setHide0] = useState(() => params?.get('hide') !== '0')
  const [sel, setSel] = useState(() => new Set((params?.get('sel') || '').split(',').filter(Boolean).map(Number))) // 從每週追蹤來的先勾好
  const [batch, setBatch] = useState('')
  const [adding, setAdding] = useState(null)
  const [splitting, setSplitting] = useState(null)
  const [excluding, setExcluding] = useState(null)
  const [voiding, setVoiding] = useState(null)
  const [hl, setHl] = useState(() => new Set())
  const [askEl, ask] = useAsk()
  const [bErr, setBErr] = useState('')
  const isAdmin = profile.role === 'admin'
  const canEdit = isAdmin || profile.role === 'staff'
  useEffect(() => {
    // 等最新資料讀回來才開登打視窗，而且只開一次（存好後不會再跳出來）
    if (focus && st.data && !st.loading && !opened.current) {
      opened.current = true
      const it = st.data.items.find((i) => String(i.id) === focus)
      // 平轉由系統帶入，連到平轉的網址改開對應的機電項目
      if (it) setEdit(isMirror(it) ? st.data.items.find((i) => i.id === it.pz_of) : it)
    }
  }, [focus, st.data, st.loading])
  useEffect(() => { rememberCase(id) }, [id])
  // 剛存好的項目短暫標色，方便接續登打
  useEffect(() => { if (!hl.size) return undefined; const t = setTimeout(() => setHl(new Set()), 4000); return () => clearTimeout(t) }, [hl])
  if (st.loading && !st.data) return <Loading what="案件資料" />
  if (st.error && !st.data) return <LoadError error={st.error} onRetry={reload} />
  const { c, blocks, items, receipts, voids } = st.data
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
  const saved = (ids) => { setMsg('已存好'); setHl(new Set([...ids, ...items.filter((i) => ids.includes(i.pz_of)).map((i) => i.id)])); reload() }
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
  const canVoidInv = selItems.length > 0 && selItems.every((i) => i.bill_date && !receipts.some((r) => r.item_id === i.id))
  const selTotal = selItems.reduce((s, i) => s + (i.bill_date ? openAmount(i) : Number(i.calc_amount || 0)), 0)
  const restore = async () => {
    if (!await ask({ title: `恢復追蹤 ${selItems.length} 個項目？`, body: '恢復後會重新出現在每週追蹤、未收帳款與帳齡中。', ok: '恢復追蹤', safe: true })) return
    const { error } = await sb.from('items').update({ excluded: false, excluded_note: null }).in('id', selItems.filter((i) => !i.void_kind).map((i) => i.id))
    if (error) { setBErr(pgText(error)); return }
    setBErr(''); setSel(new Set()); saved(selItems.map((i) => i.id))
  }

  const shown = unit === '合併' ? units : [unit]
  const shownIds = new Set(blocks.filter((b) => shown.includes(b.unit || units[0])).map((b) => b.id))
  const doneCount = items.filter((i) => shownIds.has(i.block_id) && settled(i)).length
  const row = { c, today, canEdit, sel, hl, hide, receipts, onEdit: setEdit, onToggle: toggle }
  return (
    <>
      <Toast msg={msg} onClose={() => setMsg('')} />
      <BackLink />
      <H1 doc={c.name}>{c.name} <span className="muted">{c.id}・{c.company}・{c.category !== '一般' ? `${c.category}・` : ''}{modeLabel(c.mode)}{c.closed ? '・已結案' : ''}</span></H1>
      {c.payment_terms && <p className="muted">付款條件：{c.payment_terms}</p>}
      {isAdmin && <CaseSettings c={c} onSaved={reload} canDelete={!voids.length && !receipts.length && items.every((i) => !i.bill_date)} itemCount={items.length} />}
      {st.error && <p className="err" role="alert">重新讀取失敗：{st.error} <button type="button" className="linkbtn" onClick={reload}>重試</button></p>}
      <div className="case-bar">
        {units.length > 1 && (
          <div className="seg" role="group" aria-label="切換土建／機電">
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
          {canEdit && !blocks.some((b) => (b.unit || units[0]) === unit && b.kind === '追加減') && (
            <div className="blk">
              <div className="blk-hd">
                <h3>{unit}-追加減</h3>
                <span className="muted">這個案件還沒有{unit}補充合約</span>
                <button type="button" className="cz-btn cz-btn--sm blk-add" onClick={() => setAdding({ id: null, case_id: c.id, unit, kind: '追加減', title: `${unit}-追加減工程付款期款表`, contract_amount: 0 })}>＋新增補充合約</button>
              </div>
            </div>
          )}
          {canEdit && !blocks.some((b) => (b.unit || units[0]) === unit && b.kind === '其它') && (
            <div className="blk">
              <div className="blk-hd">
                <h3>{unit}-其它</h3>
                <span className="muted">空汙費、台水台電等合約外款項</span>
                <button type="button" className="cz-btn cz-btn--sm blk-add" onClick={() => setAdding({ id: null, case_id: c.id, unit, kind: '其它', title: `${unit}-其它`, contract_amount: null })}>＋新增其它款項</button>
              </div>
            </div>
          )}
        </section>
      )}
      {isAdmin && (
        <div className="blk">
          <div className="blk-hd">
            <h3>變更設計、附約、平轉合約</h3>
            <span className="muted">另有付款比例表的合約，限管理者新增</span>
            <a className="cz-btn cz-btn--sm blk-add" href={`#/add-table?case=${encodeURIComponent(c.id)}`}>＋新增合約表</a>
          </div>
        </div>
      )}
      {voids.length > 0 && <VoidLog voids={voids} items={items} />}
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
          {canVoidInv && <button type="button" className="cz-btn" onClick={() => setVoiding(selItems)}>發票作廢</button>}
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
        onClose={close} onSaved={() => { close(); saved([edit.id]) }} onSplit={() => { setSplitting(edit); close() }} onVoidInv={() => { setVoiding([edit]); close() }} />}
      {voiding && <InvoiceVoidDialog items={voiding} onClose={() => setVoiding(null)} onSaved={(ids) => { setVoiding(null); setSel(new Set()); saved(ids) }} />}
      {adding && adding.kind === '追加減' && <SupplementDialog block={adding} items={items.filter((i) => i.block_id === adding.id)} onClose={() => setAdding(null)} onSaved={(ids) => { setAdding(null); saved(ids) }} />}
      {adding && adding.kind !== '追加減' && <AddItemDialog block={adding} items={items.filter((i) => i.block_id === adding.id)} onClose={() => setAdding(null)} onSaved={(nid) => { setAdding(null); saved([nid]) }} />}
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
  // 預付款另計、逐期扣回的案件，合計會是 100%＋預付款比例，屬正常
  const prepayExtra = row.c?.has_prepay && row.c.prepay_rate && Math.abs(rsum - 1 - Number(row.c.prepay_rate)) <= 0.0001
  const ratioOver = hasRatio && rsum > 1.0001 && !prepayExtra
  const ratioLeft = hasRatio && rsum < 0.9999
  return (
    <div className="blk">
      <div className="blk-hd">
        <h3>{unitTag && b.unit ? `${b.unit}｜` : ''}{b.title}</h3>
        <span className="muted">{b.kind}・合約 {money(b.contract_amount)}{bc ? `・已請 ${pct(bBilled / bc)}・已收 ${pct(bRecv / bc)}` : ''}{b.tax_type ? `・${b.tax_type}` : ''}{!b.counts_revenue ? '・不計營業額' : ''}</span>
        {onAdd && !isMirror(b) && <button type="button" className="cz-btn cz-btn--sm blk-add" onClick={onAdd}>{b.kind === '追加減' ? '＋新增補充合約' : '＋新增項目'}</button>}
      </div>
      {isMirror(b) && <p className="muted">這張表不用登打：登打機電合約後，同一期的請款、收款會自動帶入，金額按平轉合約換算。</p>}
      {ratioOver && <p className="warn-line">比例合計 {pct(rsum)}，超過 100%，請確認是否多列項目。</p>}
      {ratioLeft && <p className="muted">比例合計 {pct(rsum)}，還有 {pct(1 - rsum)} 尚未列項目{onAdd && !isMirror(b) ? '，可用「＋新增項目」補上' : ''}。</p>}
      {bi.length === 0 ? <p className="muted none">{all.length ? '✓ 這個區塊的項目都已收齊。' : '還沒有項目。'}</p> : (
        <div className="cz-tablewrap stack">
          <table className="cz-table items-t">
            <thead><tr>{row.canEdit && <th className="ck"><span className="sr-only">勾選</span></th>}<th className="lead">項目</th><th className="num">比例</th><th className="num">金額</th><th className="dcol">預估請款</th><th className="dcol">請款日</th><th className="dcol">收款日</th><th className="num">發票金額</th><th className="num">已收</th><th>狀態</th></tr></thead>
            <tbody>{bi.map((i) => <ItemRow key={i.id} i={i} row={row} />)}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ItemRow({ i, row }) {
  const { today, sel, hl, receipts } = row
  const canEdit = row.canEdit && !isMirror(i)
  const rs = receipts.filter((r) => r.item_id === i.id)
  const e = (v) => (v === '' || v == null ? ' empty' : '')
  return (
    <tr className={`${canEdit ? 'click' : ''}${sel.has(i.id) ? ' picked' : ''}${hl.has(i.id) ? ' just' : ''}`} onClick={() => canEdit && row.onEdit(i)}>
      {row.canEdit && <td className="ck o0" onClick={(ev) => ev.stopPropagation()}>{canEdit && <input type="checkbox" aria-label={`勾選 ${i.name}`} checked={sel.has(i.id)} onChange={() => row.onToggle([i.id])} />}</td>}
      <td className="wrap-txt lead o1">{canEdit ? <button type="button" className="linkbtn" onClick={(ev) => { ev.stopPropagation(); row.onEdit(i) }}>{i.name}</button> : i.name}
        {i.note && <div className="muted">{i.note}</div>}
        {i.excluded && <div className="muted">排除追蹤{i.excluded_note ? `：${i.excluded_note}` : ''}{i.excluded_at ? `（${i.excluded_by_name || ''} ${fmtDate(i.excluded_at.slice(0, 10))}）` : ''}</div>}</td>
      <td className={`num half o6${isOther(i) ? ' empty' : e(i.ratio)}`} data-l="比例">{!isOther(i) && i.ratio != null ? pct(i.ratio) : ''}</td>
      <td className={`num half o3${e(i.calc_amount)}`} data-l="金額">{money(i.calc_amount)}</td>
      <DateCells i={i} rs={rs} today={today} />
      <td className={`num half o3${i.bill_date ? '' : ' empty'}`} data-l="發票金額">{i.bill_date ? money(i.invoice_amount) : ''}</td>
      <td className={`num half o5${i.received ? '' : ' empty'}`} data-l="已收">{i.received ? money(i.received) : ''}</td>
      <td className="dt o2"><ItemStatus i={i} today={today} /></td>
    </tr>
  )
}
export { ItemRow }

// 預估、請款、收款各一欄（表格自己對齊，不會重疊）。今年的日期只顯示月/日
const md = (d, y) => (d ? (d.slice(0, 4) === y ? fmtMD(d) : fmtDate(d)) : '')
function DateCells({ i, rs, today }) {
  const y = today.slice(0, 4)
  const pd = planDate(i)
  const late = !i.bill_date && pd && pd < today
  const slip = siteSlip(i)
  const lastR = rs.length ? rs[rs.length - 1] : null
  const last = lastR?.receipt_date || null
  return <>
    <td className={`dcol half o4${pd ? '' : ' empty'}${late ? ' late' : ''}`} data-l="預估請款"
      title={i.site_forecast_date ? `內控 ${fmtDate(i.forecast_date) || '未填'}・工地 ${fmtDate(i.site_forecast_date)}` : '內控預估'}>
      {md(pd, y) || '—'}
      {i.site_forecast_date && <small className="dsub">工地{slip ? <b className={slip > 0 ? 'slip-late' : 'slip-early'}>・{slip > 0 ? `晚 ${slip} 天` : `早 ${-slip} 天`}</b> : ''}</small>}
    </td>
    <td className={`dcol half o4${i.bill_date ? '' : ' empty'}`} data-l="請款日">{md(i.bill_date, y) || '—'}</td>
    <td className={`dcol half o4${last ? '' : ' empty'}`} data-l="收款日">{md(last, y) || '—'}{lastR?.pay_method === '支票' && <small className="dsub">支票・到期 {md(lastR.due_date, y)}</small>}{rs.length > 1 && <small className="dsub">共 {rs.length} 次</small>}</td>
  </>
}
