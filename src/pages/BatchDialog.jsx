import { useState } from 'react'
import { money, fmtDate, todayISO, newOpId, runOp, checkOp } from '../lib.js'
import { DateField, MoneyField, TextField, Dialog, useErrs } from '../ui.jsx'
import { openAmount, isDeduct, overReceived } from '../rules.js'
import { PzNote } from './caseParts.jsx'
import { isOther, deductOf } from './caseCalc.js'

// 批次請款：同一天、同一張發票請多個項目；批次收款：同一天收多項。整批一次存，不會只存一半。
export default function BatchDialog({ mode, c, items, all, onClose, onSaved }) {
  const bill = mode === 'bill'
  const [op] = useState(newOpId)
  const [d, setD] = useState(todayISO())
  const [invDate, setInvDate] = useState(null)
  const [invNo, setInvNo] = useState('')
  const [exp, setExp] = useState(null)
  const [pm, setPm] = useState('匯款')
  const [due, setDue] = useState(null)
  const ded = Object.fromEntries(items.map((i) => [i.id, deductOf(i, all, c)]))
  const net = (i) => Math.round(Number(i.calc_amount || 0) - ded[i.id].pre - ded[i.id].ret)
  const [amt, setAmt] = useState(() => Object.fromEntries(items.map((i) => [i.id, bill ? net(i) : openAmount(i)])))
  const [why, setWhy] = useState({})
  const { err, at, setErr, fail } = useErrs()
  const [unknown, setUnknown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const total = items.reduce((s, i) => s + Number(amt[i.id] || 0), 0)
  const leftAfter = bill ? null : items.reduce((s, i) => s + openAmount(i), 0) - total
  // 一次列出所有要修正的欄位（照畫面由上到下）
  const check = () => {
    const p = []
    const day = bill ? '請款日' : '收款日'
    if (!d) p.push(['d', d === undefined ? `${day}格式不正確` : `請填${day}`])
    if (bill) {
      if (invDate === undefined) p.push(['inv', '發票日期格式不正確'])
      if (!exp) p.push(['exp', exp === undefined ? '預計收款日格式不正確' : '請填預計收款日'])
      else if (d && exp < d) p.push(['exp', '預計收款日不可早於請款日'])
    } else {
      const early = d && items.find((i) => d < i.bill_date)
      if (early) p.push(['d', `收款日不可早於「${early.name}」的請款日 ${fmtDate(early.bill_date)}`])
      if (pm === '支票' && !due) p.push(['due', due === undefined ? '票據到期日格式不正確' : '支票請填到期日'])
    }
    items.forEach((i) => {
      if (amt[i.id] == null) p.push([`amt${i.id}`, `「${i.name}」沒有金額`])
      else if (bill && !isOther(i) && Math.abs(Number(amt[i.id]) - net(i)) > 100 && !(why[i.id] || '').trim()) p.push([`why${i.id}`, `「${i.name}」發票金額與應請金額差超過 100 元，請填差額原因`])
      else if (!bill && overReceived(openAmount(i), amt[i.id])) p.push([`amt${i.id}`, isDeduct(i) && Number(amt[i.id]) > 0 ? `「${i.name}」是追減，收款請填負數` : `「${i.name}」收款 ${money(amt[i.id])} 超過${isDeduct(i) ? '待沖抵' : '未收'} ${money(openAmount(i))}`])
    })
    if (!bill && !p.length && items.every((i) => !Number(amt[i.id]))) p.push([`amt${items[0].id}`, '還沒有填收款金額'])
    if (p.length) { fail(p); return false }
    setErr('')
    return true
  }
  const save = async () => {
    setBusy(true); setErr(''); setUnknown(false)
    const r = bill
      ? await runOp('bill_items', { p_bill_date: d, p_invoice_date: invDate, p_invoice_no: invNo || null, p_expected: exp,
        p_rows: items.map((i) => ({ id: i.id, updated_at: i.updated_at, invoice_amount: amt[i.id], diff_reason: why[i.id] || null, prepay_deduct: ded[i.id].pre, retention_deduct: ded[i.id].ret })) }, op)
      : await runOp('receive_items', { p_date: d, p_rows: items.map((i) => ({ id: i.id, amount: amt[i.id] })), p_method: pm, p_due: pm === '支票' ? due : null }, op)
    setBusy(false)
    if (r.ok) onSaved(); else { setErr(r.error); setUnknown(!!r.unknown); setConfirm(false) }
  }
  const recheck = async () => { setBusy(true); const r = await checkOp(op); setBusy(false); if (r.ok) onSaved(); else { setErr(r.error); setUnknown(!!r.unknown) } }
  return (
    <Dialog err={err} onEdit={() => { if (!unknown) setErr('') }} help={bill ? 'batch' : 'receive'} title={`${bill ? '批次請款' : '批次收款'}（${items.length} 項）`} onClose={onClose} dirty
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
            {!bill && <><dt>收款方式</dt><dd>{pm}{pm === '支票' ? `（到期日 ${fmtDate(due)}）` : ''}</dd></>}
            <dt>項目數</dt><dd>{items.length} 項</dd>
            <dt>{bill ? '發票金額合計' : '收款合計'}</dt><dd><b>{money(total)}</b></dd>
            {!bill && <><dt>收款後這些項目還未收</dt><dd>{money(leftAfter)}</dd></>}
          </dl>
          {bill && (() => {
            const low = items.filter((i) => !isOther(i) && net(i) > 0 && Number(amt[i.id]) < net(i) - 1)
            return low.length > 0 && <p className="warn-line" role="status">有 {low.length} 項發票金額比應請少（{low.map((i) => i.name).join('、')}）。如果只是先請一部分，請按「回去修改」，先到案件頁把這些項目「拆分」，再請第一筆。</p>
          })()}
          <ul className="confirm-list">{items.map((i) => <li key={i.id}>{i.unit}｜{i.block_title}｜{i.name}：{money(amt[i.id])}</li>)}</ul>
        </div>
      ) : (<>
        <div className="grid2">
          <DateField label={bill ? '請款日' : '收款日'} value={d} onChange={setD} error={at.d} hint={bill ? '可打 12/20、12.20 或 1220' : '用財務通知上的日期（公司收到款項或票據）'} />
          {bill && <DateField label="發票日期" value={invDate} onChange={setInvDate} error={at.inv} hint="空白＝同請款日" />}
          {bill && <TextField label="發票號碼" value={invNo} onChange={setInvNo} plain />}
          {bill && <DateField label="預計收款日（必填）" value={exp} onChange={setExp} error={at.exp} hint="依合約付款天數估，例如請款後 30 天" />}
          {!bill && <div className="cz-field">
            <label htmlFor="bpm">收款方式</label>
            <select id="bpm" value={pm} onChange={(e) => setPm(e.target.value)}><option value="匯款">匯款</option><option value="支票">支票</option></select>
          </div>}
          {!bill && pm === '支票' && <DateField label="票據到期日" value={due} onChange={setDue} error={at.due} hint="財務通知上的到期日，可早於收款日" />}
        </div>
        <h3>{bill ? '各項發票金額' : '各項收款金額'}</h3>
        {items.map((i) => {
          const diff = bill ? Number(amt[i.id] || 0) - net(i) : 0
          const dtxt = bill && (ded[i.id].pre || ded[i.id].ret) ? `（已扣${ded[i.id].pre ? `預付款 ${money(ded[i.id].pre)}` : ''}${ded[i.id].pre && ded[i.id].ret ? '、' : ''}${ded[i.id].ret ? `保留款 ${money(ded[i.id].ret)}` : ''}）` : ''
          return (
            <div key={i.id} className="batch-row">
              <MoneyField label={`${i.unit}｜${i.block_title}｜${i.name}`} value={amt[i.id]} onChange={(v) => setAmt((x) => ({ ...x, [i.id]: v }))}
                error={at[`amt${i.id}`]}
                hint={bill ? (isOther(i) ? '其它款項，依實際金額填寫' : diff ? `應請 ${money(net(i))}${dtxt}，差 ${money(diff)}` : `應請 ${money(net(i))}${dtxt}`) : isDeduct(i) ? `追減，待沖抵 ${money(openAmount(i))}，填負數` : `尚未收 ${money(openAmount(i))}`} />
              {bill && !isOther(i) && Math.abs(diff) > 100 && <TextField label="差額原因（必填）" value={why[i.id]} onChange={(v) => setWhy((x) => ({ ...x, [i.id]: v }))} error={at[`why${i.id}`]} hint={ded[i.id].pre || ded[i.id].ret ? '已扣的預付款、保留款不算差額' : '例如：尾數調整、業主扣款'} />}
            </div>
          )
        })}
        <p className="muted" role="status">合計 {money(total)}</p>
        <PzNote its={items} items={all} />
      </>)}
    </Dialog>
  )
}

