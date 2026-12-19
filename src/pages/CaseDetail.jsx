import { useEffect, useRef, useState } from 'react'
import { sb, fetchAll, money, pct, fmtDate, todayISO, errText } from '../lib.js'
import { Loading, LoadError, useLoad, StatusTag, DateField, MoneyField, TextField, Dialog, useAsk } from '../ui.jsx'

async function load(id) {
  const { data: c, error } = await sb.from('cases').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  if (!c) throw new Error('找不到這個案件')
  const { data: blocks, error: e2 } = await sb.from('blocks').select('*').eq('case_id', id).order('seq')
  if (e2) throw e2
  const items = await fetchAll(() => sb.from('v_items').select('*').eq('case_id', id).order('block_seq').order('seq'))
  const ids = items.map((i) => i.id)
  const receipts = ids.length ? await fetchAll(() => sb.from('receipts').select('*').in('item_id', ids).order('receipt_date')) : []
  return { c, blocks, items, receipts }
}

export default function CaseDetail({ id, profile, focus }) {
  const [st, reload] = useLoad(() => load(id), [id])
  const [edit, setEdit] = useState(null)
  const isAdmin = profile.role === 'admin'
  const canEdit = isAdmin || profile.role === 'staff'
  useEffect(() => {
    if (focus && st.data) {
      const it = st.data.items.find((i) => String(i.id) === focus)
      if (it) setEdit(it)
    }
  }, [focus, st.data])
  if (st.loading && !st.data) return <Loading what="案件資料" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const { c, blocks, items, receipts } = st.data
  const today = todayISO()
  const units = c.mode === '合併' ? ['土建', '機電'] : [c.mode]
  const close = () => { setEdit(null); if (focus) history.replaceState(null, '', `#/case/${encodeURIComponent(id)}`) }
  return (
    <>
      <p><a href="#/cases">← 全部案件</a></p>
      <h1>{c.name} <span className="muted">{c.id}・{c.company}・{c.category !== '一般' ? `${c.category}・` : ''}{c.mode}{c.closed ? '・已結案' : ''}</span></h1>
      {c.payment_terms && <p className="muted">付款條件：{c.payment_terms}</p>}
      {isAdmin && <CaseSettings c={c} onSaved={reload} />}
      {units.map((u) => {
        const bs = blocks.filter((b) => (b.unit || units[0]) === u)
        const its = items.filter((i) => bs.some((b) => b.id === i.block_id))
        const contract = bs.filter((b) => b.counts_revenue).reduce((s, b) => s + Number(b.contract_amount || 0), 0)
        const billed = its.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
        const recv = its.reduce((s, i) => s + Number(i.received || 0), 0)
        return (
          <section key={u}>
            <div className="unit-hd"><h2>{u}</h2></div>
            <div className="cz-focus unit-focus">
              <div className="cz-focus__main"><p>合約金額</p><b>{money(contract)}</b></div>
              <div><p>已請款</p><b>{money(billed)}</b></div>
              <div><p>已收款</p><b>{money(recv)}</b></div>
            </div>
            {contract > 0 && (
              <div className="meters">
                <div><p className="muted">請款進度</p><Meter v={billed / contract} label={`${u}請款進度`} /></div>
                <div><p className="muted">收款進度</p><Meter v={recv / contract} label={`${u}收款進度`} /></div>
              </div>
            )}
            {bs.length === 0 && <p className="muted none">沒有{u}區塊。</p>}
            {bs.map((b) => {
              const bi = items.filter((i) => i.block_id === b.id)
              return (
                <div className="blk" key={b.id}>
                  <div className="blk-hd">
                    <h3>{b.title}</h3>
                    <span className="muted">{b.kind}・合約 {money(b.contract_amount)}{b.tax_type ? `・${b.tax_type}` : ''}{!b.counts_revenue ? '・不計營業額' : ''}</span>
                  </div>
                  <div className="cz-tablewrap stack">
                    <table className="cz-table items-t">
                      <thead><tr><th>項目</th><th className="num">比例</th><th className="num">金額</th><th>預估請款</th><th>請款日</th><th className="num">發票金額</th><th>收款日</th><th className="num">已收</th><th>狀態</th></tr></thead>
                      <tbody>
                        {bi.map((i) => {
                          const rs = receipts.filter((r) => r.item_id === i.id)
                          const overdue = !i.bill_date && i.forecast_date && i.forecast_date < today
                          const e = (v) => (v === '' || v == null ? ' empty' : '')
                          return (
                            <tr key={i.id} className={canEdit ? 'click' : ''} onClick={() => canEdit && setEdit(i)}>
                              <td className="wrap-txt lead o1">{canEdit ? <button type="button" className="linkbtn" onClick={(ev) => { ev.stopPropagation(); setEdit(i) }}>{i.name}</button> : i.name}{i.note && <div className="muted">{i.note}</div>}</td>
                              <td className={`num half o6${e(i.ratio)}`} data-l="比例">{i.ratio != null ? pct(i.ratio) : ''}</td>
                              <td className={`num half o3${e(i.calc_amount)}`} data-l="金額">{money(i.calc_amount)}</td>
                              <td className={`half o4${e(i.forecast_date)}`} data-l="預估請款">{fmtDate(i.forecast_date)}</td>
                              <td className={`half o4${e(i.bill_date)}`} data-l="請款日">{fmtDate(i.bill_date)}</td>
                              <td className={`num half o3${i.bill_date ? '' : ' empty'}`} data-l="發票金額">{i.bill_date ? money(i.invoice_amount) : ''}</td>
                              <td className={`half o5${rs.length ? '' : ' empty'}`} data-l="收款日">{rs.map((r) => <div key={r.id}>{fmtDate(r.receipt_date)}</div>)}</td>
                              <td className={`num half o5${i.received ? '' : ' empty'}`} data-l="已收">{i.received ? money(i.received) : ''}</td>
                              <td className="o2"><StatusTag s={i.status} overdue={overdue} /></td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            })}
          </section>
        )
      })}
      {edit && <EntryDialog item={edit} receipts={receipts.filter((r) => r.item_id === edit.id)} isAdmin={isAdmin} onClose={close} onSaved={() => { close(); reload() }} />}
    </>
  )
}

function Meter({ v, label }) {
  const p = Math.max(0, Math.min(1, v || 0))
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)}>
      <i><u style={{ width: `${p * 100}%` }} /></i><b>{pct(v || 0)}</b>
    </div>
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
      site_manager: f.site_manager, site_email: f.site_email, payment_terms: f.payment_terms, note: f.note,
      closed: f.closed, mep_revenue_basis: f.mep_revenue_basis, owner_name: f.owner_name,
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
        <TextField label="工地主任" value={f.site_manager} onChange={(v) => setF({ ...f, site_manager: v })} />
        <TextField label="工地 Email" type="email" plain value={f.site_email} onChange={(v) => setF({ ...f, site_email: v })} />
        {c.mep_revenue_basis && (
          <div className="cz-field"><label htmlFor="mrb">機電營業額依</label>
            <select id="mrb" value={f.mep_revenue_basis} onChange={(e) => setF({ ...f, mep_revenue_basis: e.target.value })}>
              <option value="平轉">平轉合約金額</option><option value="原機電">原機電合約金額</option>
            </select>
          </div>
        )}
      </div>
      <TextField label="付款條件" multiline value={f.payment_terms} onChange={(v) => setF({ ...f, payment_terms: v })} />
      <TextField label="備註" multiline value={f.note} onChange={(v) => setF({ ...f, note: v })} />
      <label className="check">
        <input type="checkbox" checked={!!f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} /> 已結案
      </label>
      {err && <p className="err" role="alert">{err}</p>}
    </Dialog>
  )
}

function EntryDialog({ item, receipts, isAdmin, onClose, onSaved }) {
  const init = {
    forecast_date: item.forecast_date, bill_date: item.bill_date, invoice_date: item.invoice_date,
    invoice_amount: item.invoice_amount, invoice_no: item.invoice_no, expected_receipt_date: item.expected_receipt_date,
    diff_reason: item.diff_reason, note: item.note,
  }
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
  const diff = inv != null && inv !== undefined ? Number(inv) - calc : 0
  const needReason = Math.abs(diff) > 100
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
    if (needReason && !(f.diff_reason || '').trim()) return fail(`發票金額與計算金額差 ${money(diff)} 元，請填差額原因`, 'diff_reason')
    const live = rs.filter((r) => !r._del)
    if (live.length && !f.bill_date) return fail('要先有請款日，才能登收款')
    if (live.some((r) => !r.receipt_date || r.amount == null)) return fail('每筆收款都要有收款日和金額', 'receipts')
    if (live.some((r) => r.receipt_date < f.bill_date)) return fail('收款日不可早於請款日', 'receipts')
    if (f.invoice_amount != null && rsum > Number(f.invoice_amount) + 1) return fail(`收款合計 ${money(rsum)} 超過發票金額`, 'receipts')
    setBusy(true)
    try {
      const upd = { ...f }
      if (!isAdmin) delete upd.forecast_date
      if (upd.bill_date && !upd.invoice_date) upd.invoice_date = upd.bill_date
      const { error } = await sb.from('items').update(upd).eq('id', item.id)
      if (error) throw error
      for (const r of rs) {
        if (r._del && r.id) { const { error: e } = await sb.from('receipts').delete().eq('id', r.id); if (e) throw e }
        else if (!r._del && !r.id) { const { error: e } = await sb.from('receipts').insert({ item_id: item.id, receipt_date: r.receipt_date, amount: r.amount, note: r.note || null }); if (e) throw e }
        else if (!r._del && r._dirty) { const { error: e } = await sb.from('receipts').update({ receipt_date: r.receipt_date, amount: r.amount, note: r.note || null }).eq('id', r.id); if (e) throw e }
      }
      onSaved()
    } catch (e) { fail(errText(e)) } finally { setBusy(false) }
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
        <button type="button" className="cz-btn cz-btn--primary" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>
      </>}>
      <p className="muted">{item.block_title}・比例 {item.ratio != null ? pct(item.ratio) : '-'}・計算金額 {money(calc)} 元{item.amount_locked ? '（固定金額）' : ''}</p>
      <div className="grid2">
        <DateField label="請款日" value={f.bill_date} onChange={(v) => setF((x) => ({ ...x, bill_date: v, invoice_date: x.invoice_date && x.invoice_date !== x.bill_date ? x.invoice_date : v }))} hint="可直接打 12/6" />
        <MoneyField label="發票金額（含稅）" value={f.invoice_amount} onChange={set('invoice_amount')}
          error={f.invoice_amount === undefined ? '請輸入數字' : errAt === 'invoice_amount' ? '請填發票金額' : ''}
          hint={inv == null ? `建議 ${money(calc)}` : diff ? `與計算金額差 ${money(diff)} 元` : '與計算金額相同'} />
      </div>
      {inv == null && <p><button type="button" className="cz-btn cz-btn--sm" onClick={() => set('invoice_amount')(Math.round(calc))}>帶入計算金額 {money(calc)}</button></p>}
      {needReason && <TextField label="差額原因（必填）" value={f.diff_reason} onChange={set('diff_reason')} hint="例如：尾數調整、業主扣款" error={errAt === 'diff_reason' ? '請填差額原因' : ''} />}
      <div className="grid2" style={{ marginTop: 16 }}>
        <DateField label="發票日期" value={f.invoice_date} onChange={set('invoice_date')} hint="預設同請款日，跨年開發票時再改" />
        <TextField label="發票號碼" value={f.invoice_no} onChange={set('invoice_no')} plain />
        <DateField label="預計收款日" value={f.expected_receipt_date} onChange={set('expected_receipt_date')} />
        {isAdmin ? <DateField label="預估請款日" value={f.forecast_date} onChange={set('forecast_date')} /> :
          <div className="cz-field"><span className="lbl">預估請款日</span><p>{fmtDate(f.forecast_date) || '未填'}</p><p className="cz-hint">由管理者或工地回報更新</p></div>}
      </div>
      <h3>收款</h3>
      {rs.map((r, idx) => !r._del && (
        <div className="row" key={r.id || `n${idx}`}>
          <DateField label="收款日" value={r.receipt_date} onChange={(v) => setR(idx, 'receipt_date', v)} />
          <MoneyField label="收款金額" value={r.amount} onChange={(v) => setR(idx, 'amount', v)} error={r.amount === undefined ? '請輸入數字' : rBad(r) && r.amount == null ? '請填金額' : ''} />
          <button type="button" className="cz-btn cz-btn--sm" style={{ marginBottom: 4 }} onClick={() => delR(idx)}>刪除這筆</button>
        </div>
      ))}
      <p className="muted" role="status">收款合計 {money(rsum)}{f.invoice_amount != null ? `／發票金額 ${money(f.invoice_amount)}${rsum >= Number(f.invoice_amount) - 1 && rsum > 0 ? '（已收齊）' : ''}` : ''}</p>
      <p><button type="button" className="cz-btn cz-btn--sm" disabled={!f.bill_date}
        onClick={() => setRs((xs) => [...xs, { receipt_date: null, amount: f.invoice_amount != null ? Math.max(0, Number(f.invoice_amount) - rsum) : null }])}>
        ＋新增一筆收款</button>{!f.bill_date && <span className="muted"> 先填請款日才能登收款</span>}</p>
      <TextField label="備註" multiline value={f.note} onChange={set('note')} />
      {err && <p className="err" role="alert" ref={errBox} tabIndex={-1}>{err}</p>}
      {askEl}
    </Dialog>
  )
}
