import { useEffect, useState } from 'react'
import { sb, money, pct, fmtDate, todayISO, newOpId, runOp, checkOp, pgText } from '../lib.js'
import { DateField, MoneyField, TextField, Dialog, useAsk, useErrs } from '../ui.jsx'
import { isOther, deductOf, preLabel } from './caseCalc.js'
import { isPaidUp, openAmount, overReceived } from '../rules.js'
import { PzNote } from './caseParts.jsx'

// 單筆登打：請款、發票、收款；項目欄位與多筆收款一次存
export default function EntryDialog({ item, all, c, profile, receipts, isAdmin, onClose, onSaved, onSplit, onVoidInv }) {
  const [op] = useState(newOpId)
  const [unknown, setUnknown] = useState(false)
  const d0 = deductOf(item, all, c)
  const init = {
    prepay_deduct: d0.pre, retention_deduct: d0.ret,
    forecast_date: item.forecast_date, site_forecast_date: item.site_forecast_date, bill_date: item.bill_date, invoice_date: item.invoice_date,
    invoice_amount: item.invoice_amount, invoice_no: item.invoice_no, expected_receipt_date: item.expected_receipt_date,
    latest_receipt_date: item.latest_receipt_date, receipt_reason: item.receipt_reason,
    diff_reason: item.diff_reason, note: item.note,
    ...(isOther(item) ? { revenue_included: !!item.revenue_included } : {}),
  }
  Object.keys(init).forEach((k) => { if (init[k] === undefined) init[k] = null })
  const [f, setF] = useState(init)
  const [rs, setRs] = useState(receipts.map((r) => ({ ...r })))
  const { err, at, setErr, fail } = useErrs()
  const [busy, setBusy] = useState(false)
  const [fcOpen, setFcOpen] = useState(false)
  useEffect(() => { if (fcOpen) document.querySelector('.fc-edit input')?.focus() }, [fcOpen])
  const [askEl, ask] = useAsk()
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }))
  const calc = Number(item.calc_amount || 0)
  const inv = f.invoice_amount
  const net = calc - Number(f.prepay_deduct || 0) - Number(f.retention_deduct || 0)
  const showPre = !isOther(item) && (c?.has_prepay || Number(f.prepay_deduct || 0) !== 0)
  const showRet = !isOther(item) && (c?.has_retention || Number(f.retention_deduct || 0) !== 0)
  const diff = inv != null && inv !== undefined ? Number(inv) - net : 0
  const other = isOther(item)
  // 原預定收款日填過就不動（管理者才能改錯字）；延後付款改填「最新預計收款日」
  const hasDue = !!item.bill_date && !!item.expected_receipt_date
  const lockDue = hasDue && !isAdmin && f.bill_date === item.bill_date
  const needReason = !other && Math.abs(diff) > 100
  const rsum = rs.filter((r) => !r._del).reduce((s, r) => s + Number(r.amount || 0), 0)
  const dirty = JSON.stringify(f) !== JSON.stringify(init) || rs.some((r) => r._del || r._dirty || !r.id)

  // 一次列出所有要修正的欄位（照畫面由上到下）
  const problems = () => {
    const p = []
    const fmt = (k, name) => { if (f[k] === undefined) p.push([k, `${name}格式不正確`]) }
    const live = rs.map((r, idx) => ({ ...r, idx })).filter((r) => !r._del)
    fmt('forecast_date', '內控預估請款日'); fmt('site_forecast_date', '工地預估請款日'); fmt('bill_date', '請款日')
    if (f.site_forecast_date && f.site_forecast_date !== init.site_forecast_date && !f.bill_date && f.site_forecast_date < todayISO()) p.push(['site_forecast_date', '工地預估請款日不能早於今天'])
    if (live.length && !f.bill_date) p.push(['bill_date', '要先有請款日，才能登收款'])
    fmt('invoice_amount', '發票金額')
    if (f.bill_date && f.invoice_amount == null) p.push(['invoice_amount', '有請款日時，請填發票金額'])
    fmt('prepay_deduct', preLabel(c)); fmt('retention_deduct', '扣保留款')
    if (needReason && !(f.diff_reason || '').trim()) p.push(['diff_reason', `發票金額與應請金額差 ${money(diff)} 元，請填差額原因`])
    fmt('invoice_date', '發票日期'); fmt('expected_receipt_date', '預計收款日'); fmt('latest_receipt_date', '最新預計收款日')
    // 新登請款（含發票作廢後重開）一定要填預計收款日；以前請款但沒填的舊項目只提醒
    if (!item.bill_date && f.bill_date && !f.expected_receipt_date) p.push(['expected_receipt_date', '新登請款要填預計收款日'])
    if (f.expected_receipt_date && f.bill_date && f.expected_receipt_date < f.bill_date) p.push(['expected_receipt_date', '預計收款日不可早於請款日'])
    if (f.latest_receipt_date && f.bill_date && f.latest_receipt_date < f.bill_date) p.push(['latest_receipt_date', '最新預計收款日不可早於請款日'])
    live.forEach((r) => {
      if (!r.receipt_date) p.push([`rd${r.idx}`, r.receipt_date === undefined ? '收款日格式不正確' : '請填收款日'])
      else if (f.bill_date && r.receipt_date < f.bill_date) p.push([`rd${r.idx}`, '收款日不可早於請款日'])
      if (r.amount == null) p.push([`ra${r.idx}`, '請填收款金額'])
      if (r.pay_method === '支票' && !r.due_date) p.push([`due${r.idx}`, r.due_date === undefined ? '票據到期日格式不正確' : '支票請填到期日'])
    })
    if (live.length && f.invoice_amount != null && overReceived(f.invoice_amount, rsum)) p.push([`ra${live[live.length - 1].idx}`, Number(f.invoice_amount) < 0 && rsum > 0 ? '這是追減，收款請填負數' : `收款合計 ${money(rsum)} 超過發票金額 ${money(f.invoice_amount)}`])
    return p
  }

  const save = async () => {
    const p = problems()
    if (p.length) return fail(p)
    setErr('')
    if (!item.bill_date && f.bill_date && !other && net > 0 && Number(f.invoice_amount) < net - 1 && canStruct
      && !(await ask({ title: '是否只請部分？', body: `發票金額 ${money(f.invoice_amount)} 比應請金額 ${money(net)} 少 ${money(net - Number(f.invoice_amount))}。如果這次只請一部分，請按「回去拆分」，先用「拆分這個項目」分成兩筆，再登第一筆請款；如果業主就是核這個金額，按「照這個金額存」。`, ok: '照這個金額存', cancel: '回去拆分', safe: true }))) return
    setBusy(true); setUnknown(false)
    const upd = { ...f }
    if (!upd.bill_date) { delete upd.prepay_deduct; delete upd.retention_deduct } else {
      upd.prepay_deduct = Number(upd.prepay_deduct || 0); upd.retention_deduct = Number(upd.retention_deduct || 0)
    }
    if (!isAdmin) { if (lockDue) delete upd.expected_receipt_date; delete upd.forecast_date; delete upd.revenue_included }
    if (upd.bill_date && !upd.invoice_date) upd.invoice_date = upd.bill_date
    const rows = rs.filter((r) => (r._del && r.id) || (!r._del && (!r.id || r._dirty)))
      .map((r) => (r._del ? { id: r.id, del: true } : { id: r.id || null, receipt_date: r.receipt_date, amount: r.amount, note: r.note || null,
        pay_method: r.pay_method || null, due_date: r.pay_method === '支票' ? r.due_date || null : null }))
    // 項目欄位與收款一次存完；中途失敗就整筆不存
    const res = await runOp('save_item', { p_id: item.id, p_updated_at: item.updated_at, p_fields: upd, p_receipts: rows }, op)
    setBusy(false)
    if (res.ok) onSaved(); else { setUnknown(!!res.unknown); setErr(res.error) }
  }
  const recheck = async () => { setBusy(true); const r = await checkOp(op); setBusy(false); if (r.ok) onSaved(); else { setUnknown(!!r.unknown); setErr(r.error) } }
  const canStruct = !item.bill_date && !receipts.length
  const canRemove = canStruct && (isAdmin || (item.created_by && item.created_by === profile.id))
  const remove = async () => {
    if (!await ask({ title: `刪除「${item.name}」？`, body: '只能刪除還沒請款、沒有收款的項目。刪除後無法復原。', ok: '刪除項目' })) return
    setBusy(true)
    const { error } = await sb.rpc('remove_item', { p_id: item.id })
    setBusy(false)
    if (error) setErr(pgText(error)); else onSaved()
  }
  const setR = (idx, k, v) => setRs((xs) => xs.map((r, j) => (j === idx ? { ...r, [k]: v, _dirty: true } : r)))
  const delR = async (idx) => {
    if (await ask({ title: '刪除這筆收款？', body: '按「儲存」後才會真正刪除。', ok: '刪除' })) setRs((xs) => xs.map((x, j) => (j === idx ? { ...x, _del: true } : x)))
  }
  const showFc = fcOpen || !!at.forecast_date || !!at.site_forecast_date
  const gapDays = f.site_forecast_date && f.forecast_date ? Math.round((new Date(f.site_forecast_date) - new Date(f.forecast_date)) / 86400000) : 0
  const gap = gapDays ? `工地比內控${gapDays > 0 ? '晚' : '早'} ${Math.abs(gapDays)} 天` : ''
  return (
    <Dialog err={err} onEdit={() => { if (!unknown) setErr('') }} side help="bill" title={`${item.case_name}｜${item.unit}｜${item.name}`} onClose={onClose} dirty={dirty}
      actions={(close) => <>
        <button type="button" className="cz-btn" onClick={close}>取消</button>
        {unknown ? <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={recheck}>{busy ? '查詢中…' : '查詢儲存結果'}</button>
          : <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>}
      </>}>
      <div className="fc-ref">
        <p><span className="fc-k">預估請款日</span>內控 {fmtDate(f.forecast_date) || '未填'}<span className="sep">｜</span>工地 {fmtDate(f.site_forecast_date) || '未填'}{gap ? <span className="fc-gap">{gap}</span> : null}</p>
        {!showFc && <button type="button" className="linkbtn" onClick={() => setFcOpen(true)}>更改預估日</button>}
      </div>
      {showFc && <div className="fc-edit">
        <div className="grid2">
          {isAdmin ? <DateField label="內控預估請款日" value={f.forecast_date} onChange={set('forecast_date')} error={at.forecast_date} hint="依內控進度表，當作基準" /> :
            <div className="cz-field"><span className="lbl">內控預估請款日</span><p className="fc-v">{fmtDate(f.forecast_date) || '未填'}</p><p className="cz-hint">依內控進度表，由管理者設定</p></div>}
          <DateField label="工地預估請款日" value={f.site_forecast_date} onChange={set('site_forecast_date')} error={at.site_forecast_date}
            hint={item.site_forecast_at ? `${item.site_forecast_by || ''} ${fmtDate(item.site_forecast_at.slice(0, 10))} 更新・每週追蹤與週表以此為準` : '工地回報會自動更新；每週追蹤與週表以此為準'} />
        </div>
        <p className="cz-hint">這裡只改預估日。已經請款的，請填下面的「請款日」。</p>
      </div>}
      <p className="muted">{other ? `${item.block_title}・其它款項，不依比例計算${calc ? `・登錄金額 ${money(calc)} 元` : ''}` : `${item.block_title}・比例 ${item.ratio != null ? pct(item.ratio) : '-'}・計算金額 ${money(calc)} 元${item.amount_locked ? '（固定金額）' : ''}`}</p>
      {other && (isAdmin
        ? <label className="chk-line"><input type="checkbox" checked={!!f.revenue_included} onChange={(e) => set('revenue_included')(e.target.checked)} />
          <span>列入營業額<span className="muted">（「其它」款項原則上不計，金額大或有特殊性才勾）</span></span></label>
        : <p className="muted">{f.revenue_included ? '這筆「其它」款項列入營業額（管理者設定）' : '「其它」款項不計營業額'}</p>)}
      <PzNote its={[item]} items={all} />
      <section className={`en-sec${item.bill_date ? '' : ' now'}`} data-first={item.bill_date ? undefined : ''}><h3 className="sec-h">請款</h3>
      <div className="grid2">
        <DateField label="請款日" value={f.bill_date} onChange={(v) => setF((x) => ({ ...x, bill_date: v, invoice_date: x.invoice_date && x.invoice_date !== x.bill_date ? x.invoice_date : v }))} error={at.bill_date} hint="實際請款的日期，可打 12/20 或 1220" />
        <MoneyField label="發票金額（含稅）" value={f.invoice_amount} onChange={set('invoice_amount')}
          error={at.invoice_amount}
          hint={other ? '依實際開立金額填寫' : inv == null ? `應請 ${money(net)}` : diff ? `與應請金額 ${money(net)} 差 ${money(diff)} 元` : '與應請金額相同'} />
      </div>
      {(showPre || showRet) && (
        <div className="grid2">
          {showPre && <MoneyField label={preLabel(c)} value={f.prepay_deduct} onChange={set('prepay_deduct')} error={at.prepay_deduct} hint={item.bill_date ? '' : (c?.prepay_rate ? `依案件設定 ${pct(c.prepay_rate)} 估算，可修改` : '依同區塊已請款項目的比例預估，可修改')} />}
          {showRet && <MoneyField label="扣保留款" value={f.retention_deduct} onChange={set('retention_deduct')} error={at.retention_deduct} hint={item.bill_date ? '' : (c?.retention_rate ? `依案件設定 ${pct(c.retention_rate)} 估算，可修改` : '依同區塊已請款項目的比例預估，可修改')} />}
        </div>
      )}
      {(showPre || showRet) && <p className="muted">應請金額＝計算金額 {money(calc)}{showPre ? ` − ${preLabel(c)} ${money(f.prepay_deduct || 0)}` : ''}{showRet ? ` − 扣保留款 ${money(f.retention_deduct || 0)}` : ''} ＝ {money(net)}</p>}
      {inv == null && net > 0 && <p><button type="button" className="cz-btn cz-btn--sm" onClick={() => set('invoice_amount')(Math.round(net))}>帶入應請金額 {money(net)}</button></p>}
      {needReason && <TextField label="差額原因（必填）" value={f.diff_reason} onChange={set('diff_reason')} hint="例如：尾數調整、業主扣款" error={at.diff_reason} />}
      <div className="grid2 mt4">
        <DateField label="發票日期" value={f.invoice_date} onChange={set('invoice_date')} error={at.invoice_date} hint="預設同請款日，跨年開發票時再改" />
        <TextField label="發票號碼" value={f.invoice_no} onChange={set('invoice_no')} plain />
      </div>
      </section>
      <section className={`en-sec${item.bill_date && !isPaidUp(item) ? ' now' : ''}`}><h3 className="sec-h">收款</h3>
      <div className="grid2">
        {lockDue ? <div className="cz-field"><span className="lbl">原預定收款日</span><p className="fc-v">{fmtDate(item.expected_receipt_date)}</p><p className="cz-hint">用來算過期天數；打錯請洽管理者改</p></div>
          : <DateField label={hasDue ? '原預定收款日' : f.bill_date ? '預計收款日（必填）' : '預計收款日'} value={f.expected_receipt_date} onChange={set('expected_receipt_date')}
          error={at.expected_receipt_date}
          hint={hasDue ? '用來算過期天數；業主延後付款請改下面的「最新預計收款日」' : item.bill_date && f.bill_date && !f.expected_receipt_date ? '這筆以前請款時沒填，建議補上' : '依合約付款天數估，例如請款後 30 天'} />}
        {hasDue && <DateField label="最新預計收款日" value={f.latest_receipt_date} onChange={set('latest_receipt_date')} error={at.latest_receipt_date} hint="業主延後付款時填；週表、當月預估以此為準" />}
      </div>
      {hasDue && (f.latest_receipt_date || f.receipt_reason) && <TextField label="未收原因" value={f.receipt_reason} onChange={set('receipt_reason')} />}
      {rs.map((r, idx) => !r._del && (
        <div className="rcpt" key={r.id || `n${idx}`}>
          <div className="rcpt-grid">
            <DateField label="收款日" value={r.receipt_date} onChange={(v) => setR(idx, 'receipt_date', v)} error={at[`rd${idx}`]} />
            <MoneyField label="收款金額" value={r.amount} onChange={(v) => setR(idx, 'amount', v)} error={at[`ra${idx}`]} />
            <PayMethod idx={idx} r={r} setR={setR} error={at[`due${idx}`]} />
          </div>
          <div className="rcpt-act"><button type="button" className="cz-btn cz-btn--sm" onClick={() => delR(idx)}>刪除這筆收款</button></div>
        </div>
      ))}
      <p className="muted" role="status">收款合計 {money(rsum)}{f.invoice_amount != null ? `／發票金額 ${money(f.invoice_amount)}${rsum && isPaidUp({ ...f, received: rsum }) ? '（已收齊）' : ''}` : ''}</p>
      <p className="mob-full"><button type="button" className="cz-btn cz-btn--sm" disabled={!f.bill_date}
        onClick={() => setRs((xs) => [...xs, { receipt_date: null, pay_method: '匯款', due_date: null, amount: f.invoice_amount != null ? openAmount({ ...f, received: rsum }) : null }])}>
        ＋新增一筆收款</button>{!f.bill_date && <span className="muted"> 先填請款日才能登收款</span>}</p>
      </section>
      <section className="en-sec"><TextField label="備註" multiline value={f.note} onChange={set('note')} /></section>
      {item.bill_date && !receipts.length && onVoidInv && (
        <div className="struct-acts">
          <button type="button" className="cz-btn cz-btn--sm" onClick={onVoidInv}>發票作廢</button>
          <span className="muted">業主退回、要改時間或金額重開時用。原請款會留在作廢紀錄，項目回到未請款。</span>
        </div>
      )}
      {isAdmin && <VoidMark item={item} hasReceipts={receipts.length > 0} onSaved={onSaved} />}
      {canStruct && (
        <div className="struct-acts">
          <button type="button" className="cz-btn cz-btn--sm" onClick={onSplit}>拆分這個項目</button>
          {canRemove && <button type="button" className="cz-btn cz-btn--sm cz-btn--danger" disabled={busy} onClick={remove}>刪除這個項目</button>}
          <span className="muted">還沒請款的項目可以拆成多筆，例如驗收款 5% 拆成 3%＋2%。</span>
        </div>
      )}
      {askEl}
    </Dialog>
  )
}


// 收款方式：匯款／支票（支票要填到期日＝可兌現日，可能早於收款日）
function PayMethod({ idx, r, setR, error }) {
  return <>
    <div className="cz-field">
      <label htmlFor={`pm${idx}`}>收款方式</label>
      <select id={`pm${idx}`} value={r.pay_method || ''} onChange={(e) => setR(idx, 'pay_method', e.target.value || null)}>
        {!r.pay_method && <option value="">未記錄</option>}
        <option value="匯款">匯款</option>
        <option value="支票">支票</option>
      </select>
    </div>
    {r.pay_method === '支票' && <DateField label="票據到期日" value={r.due_date} onChange={(v) => setR(idx, 'due_date', v)} error={error} hint="財務通知上的到期日" />}
  </>
}

// 管理者：標記「作廢」（合約作廢）或「已併入主約」；標記後不計營業額、不追蹤，追加減合計會扣掉
function VoidMark({ item, hasReceipts, onSaved }) {
  const [op] = useState(newOpId)
  const [kind, setKind] = useState(item.void_kind || '')
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const changed = (kind || null) !== (item.void_kind || null)
  if (hasReceipts && !item.void_kind) return null
  const apply = async () => {
    setBusy(true); setErr('')
    const r = await runOp('set_item_void', { p_id: item.id, p_updated_at: item.updated_at, p_kind: kind || null, p_note: why || null }, op)
    setBusy(false)
    if (r.ok) onSaved(); else setErr(r.error)
  }
  return (
    <div className="void-mark" onInput={() => setErr('')}>
      <div className="cz-field">
        <label htmlFor="void-k">合約狀態（管理者）</label>
        <select id="void-k" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">正常</option>
          <option value="作廢">作廢（合約取消）</option>
          <option value="併入主約">已併入主約</option>
        </select>
        <p className="cz-hint">作廢或併入主約的項目不計營業額、不追蹤，也不算進追加減合計。不用再另外登一筆負數。</p>
      </div>
      {changed && kind && <TextField label="原因" value={why} onChange={setWhy} />}
      {changed && <p className="mob-full"><button type="button" className="cz-btn cz-btn--sm" disabled={busy} onClick={apply}>{busy ? '處理中…' : kind ? `標記為「${kind}」` : '恢復正常'}</button></p>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  )
}
