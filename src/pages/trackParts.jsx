import { useEffect, useState } from 'react'
import { sb, money, fmtDate, todayISO } from '../lib.js'
import { DateField, TextField, Dialog } from '../ui.jsx'
import { useOp, SaveButtons } from './caseParts.jsx'
import { ownerUnit, ownNote } from '../track.js'

// 承辦問完工地的結果：還沒好有新日期／已可請款／已送件審核中／還沒好日期未定（要寫原因）。畫面分兩種「還沒好」，只看工地給不給得出日期
const KINDS = [['改日期', '還沒好，有新日期'], ['可請款', '已可請款'], ['已送件', '已送件審核中'], ['暫時無法', '還沒好，日期未定']]
const EMPTY = { kind: '', date: null, note: null } // note 是 null＝還沒動過
function useReply(rows, me, onSaved) {
  const o = useOp()
  const [f, setF0] = useState(EMPTY)
  const setF = (x) => { setF0((y) => ({ ...y, ...x })); o.clear() }
  // 今天自己寫過的先帶出來：再存只更新自己這一筆，清空才是刪掉
  const own = ownNote(rows, me, todayISO())
  const note = f.note ?? own
  // 存好後清空，接著回覆同一案的下一個項目時，不會帶到上一筆的日期和說明
  const done = () => {
    const t = f.kind === '改日期' ? `新日期 ${fmtDate(f.date)}` : KINDS.find(([k]) => k === f.kind)[1]
    setF0(EMPTY)
    onSaved(`已存好：${rows[0].case_name} ${rows.length > 1 ? `${rows.length} 筆` : rows[0].name}，${t}`)
  }
  const save = () => {
    const p = []
    if (!rows.length) p.push(['kind', '請先勾選項目'])
    if (!f.kind) p.push(['kind', '請選問到的結果'])
    if (f.kind === '改日期' && !f.date) p.push(['date', f.date === undefined ? '日期格式不正確' : '請填新的預估請款日'])
    else if (f.kind === '改日期' && f.date < todayISO()) p.push(['date', '新日期不能早於今天'])
    if (f.kind === '暫時無法' && !note.trim()) p.push(['note', '請填原因'])
    if (p.length) return o.fail(p)
    return o.run('track_reply', { p_ids: rows.flatMap((r) => r.ids), p_kind: f.kind, p_date: f.kind === '改日期' ? f.date : null, p_note: note.trim() || (own ? '' : null) }, done)
  }
  const body = <>
    <div className="grp" role="group" aria-label="問到的結果">{KINDS.map(([k, t]) => <button key={k} type="button" className="cz-btn cz-btn--sm" aria-pressed={f.kind === k} onClick={() => setF({ kind: k })}>{t}</button>)}</div>
    {f.kind === '改日期' && <DateField label="新的預估請款日" value={f.date} onChange={(date) => setF({ date })} error={o.at.date} />}
    {f.kind && <TextField label={f.kind === '暫時無法' ? '原因（必填）' : '備註'} value={note} onChange={(x) => setF({ note: x })} error={o.at.note} hint={own ? '您今天寫過，再存只會更新這一筆' : f.kind === '暫時無法' ? '例如：等業主使照核發。會寫在給老闆的追蹤表備註' : '會寫在給老闆的追蹤表備註，可空白'} />}
  </>
  return { o, f, save, done, body }
}
export function ReplyForm({ rows, me, onSaved }) {
  const { o, f, save, done, body } = useReply(rows, me, onSaved)
  return (
    <div className="ans">
      <p className="lbl">問完工地後，勾選的 {rows.length} 筆是：</p>{body}
      {o.err && <p className="err" role="alert">{o.err}</p>}
      {f.kind && <button type="button" className="cz-btn cz-btn--primary cz-btn--sm" disabled={o.busy} onClick={o.unknown ? () => o.recheck(done) : save}>{o.busy ? '處理中…' : o.unknown ? '查詢儲存結果' : '儲存'}</button>}
    </div>
  )
}
export function ReplyDialog({ rows, me, onClose, onSaved }) {
  const { o, f, save, done, body } = useReply(rows, me, onSaved)
  return (
    <Dialog help="reply" title={`回覆進度：${rows[0].case_name}`} onClose={onClose} dirty={!!f.kind} err={o.err} actions={(close) => <SaveButtons o={o} closeIt={close} label="儲存" onSave={save} onOk={done} />}>
      <p>{rows.map((r) => r.name).join('、')}　{money(rows.reduce((s, r) => s + r.amt, 0))}</p><div className="ans-d">{body}</div>
    </Dialog>
  )
}

// 填一列異常；過期未收的日期就是「最新預計收款日」，只填一次，週表、當月預估一起變
export function AlertDialog({ a, item, today, onClose, onSaved }) {
  const o = useOp()
  const recv = a.kind === '過期未收'
  const init = { reason: a.reason || '', date: a.date || null }
  const [f, setF0] = useState(init)
  const setF = (x) => { setF0((y) => ({ ...y, ...x })); o.clear() }
  const done = () => onSaved(`${a.case_name}：已更新`)
  const save = () => {
    const p = []
    if (f.date === undefined) p.push(['date', '日期格式不正確'])
    else if (f.date && f.date < today && f.date !== init.date) p.push(['date', '日期不能早於今天'])
    else if (!recv && !f.date && init.date) p.push(['date', '日期不能清空，請改成新的日期'])
    if (recv && f.date && !f.reason.trim()) p.push(['reason', '改收款日請寫原因'])
    if (p.length) return o.fail(p)
    // 請款日沒改就不送，免得蓋掉別人剛更新的日期；整案那一列只存原因，日期要寫在項目上
    const moved = recv || f.date !== init.date
    const arg = (id) => ({ p_kind: a.kind, p_case: a.case_id, p_item: id, p_reason: f.reason || null, p_date: id && moved ? f.date : null })
    // 土機合併的同名項目，土建、機電一起更新
    return o.run('save_alert', arg(a.item_id), done, (a.item_id || moved ? a.ids : []).filter((id) => id !== a.item_id).map(arg))
  }
  return (
    <Dialog help={a.kind === '過期未收' ? 'late' : 'alerts'} title={`${a.kind}：${a.case_name}`} onClose={onClose} dirty={JSON.stringify(f) !== JSON.stringify(init)} err={o.err} actions={(close) => <SaveButtons o={o} closeIt={close} label="儲存" onSave={save} onOk={done} />}>
      <p>{a.name}　{money(a.amt)}</p>
      {recv && item && <p className="muted">請款日 {fmtDate(item.bill_date)}・原預定收款日 {fmtDate(item.expected_receipt_date) || '未填'}（不會改動，用來算過期天數）</p>}
      {a.multi ? <p>預計請款日　<b>{a.when}</b><br /><span className="muted">自動帶入回覆進度的日期，不用填。要逐筆改日期或寫不同原因，請按「分開填」。</span></p>
        : <DateField label={recv ? '最新預計收款日' : '預計請款日'} value={f.date} onChange={(date) => setF({ date })} error={o.at.date} hint={recv ? '業主還沒給日期就留空，這筆不會算進當月預估收款' : ''} />}
      <TextField label="原因/處理情形" multiline value={f.reason} onChange={(reason) => setF({ reason })} error={o.at.reason} hint="例如：等使照，1/15 核發後請業主付款" />
    </Dialog>
  )
}

// 管理者：各案承辦。土建、機電分開；土機合併由土建承辦一併處理
export function TrackersDialog({ cases, items, onClose, onSaved }) {
  const o = useOp()
  const [v, setV] = useState(() => Object.fromEntries(cases.map((c) => [c.id, { civil: c.track_civil || '', mep: c.track_mep || '' }])))
  const [people, setPeople] = useState([])
  useEffect(() => { sb.from('profiles').select('name').eq('active', true).neq('role', 'viewer').order('name').then(({ data }) => setPeople((data || []).map((x) => x.name))) }, [])
  const has = (c, u) => c.mode === u || items.some((i) => i.case_id === c.id && ownerUnit(i) === u && !i.excluded)
  const list = cases.filter((c) => items.some((i) => i.case_id === c.id))
  const changed = list.filter((c) => v[c.id].civil !== (c.track_civil || '') || v[c.id].mep !== (c.track_mep || ''))
  const done = () => onSaved('各案承辦已更新')
  const opts = (cur) => [...new Set([...people, cur].filter(Boolean))]
  const pick = (c, k, u) => has(c, u) && (
    <label>{c.mode === '土機合併' ? '土建（含機電）' : u}
      <select value={v[c.id][k]} onChange={(e) => { setV((x) => ({ ...x, [c.id]: { ...x[c.id], [k]: e.target.value } })); o.clear() }}><option value="">未指定</option>{opts(v[c.id][k]).map((n) => <option key={n}>{n}</option>)}</select></label>)
  return (
    <Dialog help="m-owners" title="各案承辦" onClose={onClose} dirty={changed.length > 0} err={o.err}
      actions={(close) => <SaveButtons o={o} closeIt={close} label="儲存" onOk={done} onSave={() => (changed.length ? o.run('set_trackers', { p_rows: changed.map((c) => ({ id: c.id, ...v[c.id] })) }, done) : onClose())} />}>
      <p className="muted">承辦負責每週問工地、更新日期。土機合併的案件由土建承辦一併處理。</p>
      <div className="owners">{list.map((c) => <div key={c.id}><b>{c.name}</b>{pick(c, 'civil', '土建')}{pick(c, 'mep', '機電')}</div>)}</div>
    </Dialog>
  )
}
