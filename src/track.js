// 每週追蹤：分類、本週異常、給老闆的「業主請款追蹤表」都從這裡算，畫面與 Excel 共用
import { withBill, isDeduct, tracked, isUnbilled, isOpenAR, isLateUnpaid, unpaidLateDays, billedDays, openAmount, planDate, origDue, dueDate, SOON_DAYS } from './rules.js'
import { deductOf } from './pages/caseCalc.js'
import { addDays } from './dates.js'

export const READY_DAYS = 7 // 承辦標「已可請款」超過 7 天還沒請＝可請未請
export const GAP_DAYS = 90 // 超過內控預定請款日 90 天＝進度落差過大
export const ALERTS = ['可請未請', '進度落差過大', '過期未收']
const dayDiff = (a, b) => Math.round((new Date(`${a}T00:00:00`) - new Date(`${b}T00:00:00`)) / 86400000)
const uniq = (xs) => [...new Set(xs.filter(Boolean))]
const roc = (d) => (d ? `${Number(d.slice(0, 4)) - 1911}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '')
export const tsDay = (ts) => (ts ? new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }) : '')

// 追蹤說明（track_notes）：承辦、工地、週報各存各的，新的排前面
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
const newer = (a, b) => b.note_date.localeCompare(a.note_date) || String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
// 土機合併的同名項目兩邊各有一筆相同的，只留一筆
export const sortLog = (xs) => {
  const seen = new Set()
  return [...xs].sort(newer).filter((n) => { const k = [n.source, n.author, n.note_date, n.status, n.new_date, n.note].join('|'); return !seen.has(k) && seen.add(k) })
}
// 每種來源最新一筆先列，更早的收合
export function splitLog(log) {
  const top = log.filter((n, k) => log.findIndex((x) => x.source === n.source) === k)
  return { top, more: log.filter((n) => !top.includes(n)) }
}
const SAID = { 改日期: '預估', 照預估: '照原預估', 可請款: '已可請款', 已送件: '已送件', 暫時無法: '日期未定' }
export const entryLine = (n) => `${md(n.note_date)} ${n.source}${n.author && n.source === '工地' ? `（${n.author}）` : ''}：${
  [[SAID[n.status] || (n.new_date && '預估'), roc(n.new_date)].filter(Boolean).join(' '), n.note].filter(Boolean).join('，')}`
// 勾選的每一筆都有自己今天寫的、而且內容相同，才帶回輸入框
export const ownNote = (rows, me, today) => {
  const ns = rows.map((r) => r.log?.find((n) => n.source === '承辦' && n.created_by === me && n.note_date === today)?.note || '')
  return ns.length && ns.every((x) => x === ns[0]) ? ns[0] : ''
}
// 給老闆的備註：每種來源最新一筆有寫說明的；發票作廢前的不帶
const lastNotes = (log) => splitLog(log.filter((n) => n.note && !n.past)).top
const noteText = (ns) => uniq(ns.map((n) => `${md(n.note_date)} ${n.source}：${n.note}`)).join('\n')
const noteOf = (log) => noteText(lastNotes(log))

// 工務會議每週四。開會當天算「這次」，隔天起算下一次
export function meetings(today) {
  const next = addDays(today, (4 - new Date(`${today}T00:00:00`).getDay() + 7) % 7)
  return { next, last: addDays(next, -7), ask: addDays(next, -1) }
}
// 土機合併的案件由土建承辦一併處理
const merged = (i) => i.case_mode === '土機合併' || i.case_mode === '合併'
// 案件設定勾「同名項目一起請款」（各有比例表，但同名期別一起請款）：只合主約的同名項目，獨立項目照原本的土建／機電
const together = (i) => !!i.bill_together && i.case_mode === '土機分開' && i.block_kind === '主約'
const part = (i) => (i.unit === '機電' && /空調/.test(i.block_title || '') ? '空調' : i.unit)
export const ownerUnit = (i) => (merged(i) ? '土建' : i.unit)
export const ownerOf = (i) => (ownerUnit(i) === '土建' ? i.track_civil : i.track_mep) || ''
// 自建案、修繕、「其它」區塊：預設不給老闆看，也不列異常
export const isSide = (i) => /自建|修繕/.test(i.category || '') || i.block_kind === '其它'

// items 要先經過 entryItems()。每筆加上：
// k：A 兩週內要請款／B 過期未收／C 待工地更新日期／F 剛改過日期、兩週後才到期／R 其他已請款待收／N 日期還早／Z 沒有預估日
export function trackRows(items0, cases, today, notes = [], voids = []) {
  const items = withBill(items0)
  const { last } = meetings(today)
  const c = new Map(cases.map((x) => [x.id, x]))
  const block = new Map()
  for (const i of items) { if (!block.has(i.block_id)) block.set(i.block_id, []); block.get(i.block_id).push(i) }
  const voided = new Map()
  for (const v of voids) if (!(voided.get(v.item_id) >= v.created_at)) voided.set(v.item_id, v.created_at)
  const logs = new Map()
  for (const n of notes) { if (!logs.has(n.item_id)) logs.set(n.item_id, []); logs.get(n.item_id).push({ ...n, past: n.created_at <= voided.get(n.item_id) }) }
  const out = []
  for (const i of items) {
    if (!tracked(i) || i.closed) continue
    const base = { ...i, name: String(i.name || '').replace(/\s*\n\s*/g, ''), ou: ownerUnit(i), owner: ownerOf(i), side: isSide(i) }
    if (isUnbilled(i)) {
      const d = deductOf(i, block.get(i.block_id), c.get(i.case_id))
      const plan = planDate(i)
      const moved = tsDay(i.site_forecast_at) >= last
      const k = i.track_state === '可請款' || i.track_state === '已送件' ? 'A' : !plan ? 'Z'
        : plan < today ? 'C' : plan <= addDays(today, SOON_DAYS) ? 'A' : moved ? 'F' : 'N'
      const ready = i.track_state === '可請款' ? dayDiff(today, i.ready_date || today) : null
      const st = k === 'C' ? '待工地更新日期' : k === 'F' || k === 'N' ? '兩週後才請款' : i.track_state === '已送件' ? '業主審核中'
        : ready > READY_DAYS ? '可請未請' : ready != null ? '已可請款' : '兩週內要請款'
      const log = sortLog(logs.get(i.id) || [])
      out.push({ ...base, k, st, plan, ready, amt: Number(i.calc_amount || 0) - d.pre - d.ret, log, note: noteOf(log),
        // 本週已回：上次會議之後承辦回過「暫時無法」
        done: k === 'C' && i.track_state === '暫時無法' && tsDay(i.track_at) > last,
        changed: (moved && !!i.site_forecast_date) || (!!i.track_at && tsDay(i.track_at) >= last) })
    } else if (isOpenAR(i)) {
      const late = isLateUnpaid(i, today)
      const orig = origDue(i); const due = dueDate(i)
      const delay = late && orig && due > orig ? `原定 ${roc(orig)}，延至 ${roc(due)}` : ''
      out.push({ ...base, k: late ? 'B' : 'R', st: late ? '過期未收' : '已請款待收', orig, due, lateDays: unpaidLateDays(i, today), billed: billedDays(i, today), amt: openAmount(i),
        note: uniq([isDeduct(i) && (i.with_bill ? '追減，和同次請款一起沖抵' : '追減，待沖抵'), i.invoice_date && i.invoice_date !== i.bill_date && `發票日 ${roc(i.invoice_date)}`, delay, i.receipt_reason]).join('；'),
        changed: i.bill_date >= last || (!!i.receipt_updated_at && tsDay(i.receipt_updated_at) >= last) })
    }
  }
  return joinUnits(out)
}

// 土機合併、或案件勾了「同名項目一起請款」：同名項目的土建、機電（空調）合成一列（ids 是裡面的每一筆），金額相加、一次回覆。
// 日期或狀態不同就合不起來，照樣分開列，並標明是哪一邊
const joinKey = (i) => ((merged(i) && i.block_kind !== '其它') || together(i) ? `${i.case_id}|${i.block_kind === '追加減' ? '追加減' : ''}|${String(i.name || '').replace(/款|\s/g, '')}` : `#${i.id}`)
function joinUnits(rows) {
  const g = new Map()
  for (const r of rows) {
    const told = r.track_state === '可請款' || r.track_state === '已送件' // 已經回報可請款的，不用再看預估日
    const key = [joinKey(r), r.k, r.st, told ? '' : r.plan, r.done, r.bill_date, r.orig, r.due].join('|')
    if (!g.has(key)) g.set(key, [])
    g.get(key).push(r)
  }
  const first = (xs, f) => xs.map((r) => r[f]).filter(Boolean).sort()[0] || null
  return [...g.values()].map((xs) => {
    const units = uniq(xs.map((r) => r.unit))
    const x = xs.find((r) => r.unit === '土建') || xs[0]
    // 一起請款的案件標出這一列包含哪幾張表；只有自己一張表時，空調才標（土建、機電看分組標題就知道）
    const parts = ['土建', '機電', '空調'].filter((p) => xs.some((r) => part(r) === p))
    const tag = together(x) ? (parts.length > 1 || parts[0] === '空調' ? parts.join('＋') : '') : units.length === 1 && merged(x) ? units[0] : ''
    const base = { ...x, ids: [x, ...xs.filter((r) => r !== x)].map((r) => r.id), both: units.length > 1, tag }
    if (xs.length === 1) return base
    const log = x.log && sortLog(xs.flatMap((r) => r.log))
    return { ...base, amt: sum(xs), log, note: log ? noteOf(log) : uniq(xs.flatMap((r) => r.note.split('；'))).join('；'), receipt_reason: uniq(xs.map((r) => r.receipt_reason)).join('；') || null,
      plan: x.plan || first(xs, 'plan'), forecast_date: first(xs, 'forecast_date'), site_forecast_date: first(xs, 'site_forecast_date'),
      ready: x.ready == null ? null : Math.max(...xs.map((r) => r.ready)), changed: xs.some((r) => r.changed) }
  })
}

const short = (nm) => nm.split(/[(（]/)[0]
const listNames = (xs, unit) => {
  const nm = uniq(xs.map((x) => short(x.name)))
  return xs.length === 1 ? nm[0] : `${xs.length} ${unit}：${nm.slice(0, 2).join('、')}${nm.length > 2 ? ' 等' : ''}`
}
const sum = (xs) => xs.reduce((s, x) => s + x.amt, 0)
export const alertKey = (a) => `${a.kind}|${a.case_id}|${a.item_id || 0}`

// 預計請款日：就是工地預估請款日，承辦回覆進度就會帶進來。已經過了或沒有日期的算未定
const dateText = (ds, none) => (!ds.length ? '未定' : `${ds.length > 1 ? `${roc(ds[0])}～${roc(ds.at(-1))}` : roc(ds[0])}${none ? `，${none} 筆未定` : ''}`)

// 本週異常。saved＝track_alerts（承辦填的原因，管理者列入哪次會議）。日期不另外存，直接讀寫項目上的日期。
// 進度落差過大預設每案一列；承辦按「分開填」（整案那列 split）就每筆一列
export function alertRows(rows, saved, today) {
  const { next } = meetings(today)
  const by = new Map(saved.map((a) => [alertKey(a), a]))
  const mk = (kind, xs, days, item) => {
    const x = xs[0]
    const a = { kind, case_id: x.case_id, item_id: item ? x.id : null, case_name: x.case_name, case_sort: x.case_sort, name: listNames(xs, '筆'), n: xs.length, amt: sum(xs), days,
      owner: uniq(xs.map((r) => r.owner)).join('、'), ids: xs.flatMap((r) => r.ids) }
    // 合成一列的項目，存的時候每一筆都寫；讀的時候取第一個有填的
    const ss = (item ? x.ids : [null]).map((id) => by.get(alertKey({ ...a, item_id: id }))).filter(Boolean)
    const saidWhy = ss.map((r) => r.reason).find(Boolean)
    const recv = kind === '過期未收'
    const ds = xs.map((r) => (recv ? r.latest_receipt_date : r.plan)).map((d) => (d >= today ? d : null))
    const known = uniq(ds).sort()
    const multi = !item && xs.length > 1
    const reason = (recv ? x.receipt_reason : saidWhy || uniq(xs.map((r) => lastNotes(r.log || []).find((n) => n.source === '承辦')?.note)).join('；')) || '' // 週報、工地的說明不算承辦填的原因
    // 一起填的只要有原因就算填完；日期由各筆自動帶入
    return { ...a, multi, split: item && kind === '進度落差過大', reason,
      date: multi ? null : ds[0], when: dateText(known, ds.filter((d) => !d).length), full: !!reason && (multi || !!ds[0]), on: ss.some((r) => r.included_for === next) }
  }
  const main = rows.filter((r) => !r.side)
  const ready = main.filter((r) => r.st === '可請未請')
  const gap = new Map()
  for (const r of main) {
    if (r.bill_date || !r.forecast_date || r.st === '可請未請' || dayDiff(today, r.forecast_date) <= GAP_DAYS) continue
    if (!gap.has(r.case_id)) gap.set(r.case_id, [])
    gap.get(r.case_id).push(r)
  }
  const big = (a, b) => b.amt - a.amt
  return [
    ...ready.map((r) => mk('可請未請', [r], r.ready, true)).sort(big),
    ...[...gap.values()].sort((a, b) => sum(b) - sum(a)).flatMap((xs) => {
      const late = (r) => dayDiff(today, r.forecast_date)
      const apart = by.get(alertKey({ kind: '進度落差過大', case_id: xs[0].case_id }))?.split
      return apart ? xs.map((r) => mk('進度落差過大', [r], late(r), true)).sort(big) : [mk('進度落差過大', xs, Math.max(...xs.map(late)), false)]
    }),
    // 追減跟著同次請款沖抵，不用另外填原因
    ...main.filter((r) => r.k === 'B' && r.amt >= 0).map((r) => mk('過期未收', [r], r.lateDays ?? r.billed, true)).sort(big),
  ]
}

// 給老闆的追蹤表明細：依案件排。土機合併的同名項目在 trackRows 已合成一列；待工地更新日期的每案（每位承辦）收成一列
const ORDER = ['過期未收', '已請款待收', '可請未請', '已可請款', '業主審核中', '兩週內要請款', '兩週後才請款', '待工地更新日期']
export function reportRows(rows, today, side = false) {
  const use = rows.filter((r) => 'ABRFC'.includes(r.k) && (side || !r.side))
  const g = new Map()
  for (const r of use) {
    const key = r.k === 'C' ? ['C', r.case_id, r.ou, r.side].join('|') : r.id
    if (!g.has(key)) g.set(key, [])
    g.get(key).push(r)
  }
  const out = [...g.values()].map((xs) => {
    const x = xs[0]
    const f = xs.map((r) => r.forecast_date).filter(Boolean).sort()[0] || null
    const mep = xs.length === 1 && together(x) && x.tag ? `（${x.tag}）` : xs.every((r) => r.unit === '機電') && x.case_mode !== '機電' ? '（機電）' : ''
    return { case_id: x.case_id, case_name: x.case_name, sort: x.case_sort ?? 999, st: x.st, amt: sum(xs), n: xs.length, forecast: f,
      name: (x.k === 'C' && xs.length > 1 ? `${listNames(xs, '項待更新日期')}` : x.name) + mep, site: x.k === 'C' ? null : x.site_forecast_date || null,
      gap: !x.bill_date && f && f < today ? dayDiff(today, f) : null, bill: x.bill_date || null, due: x.due || null, late: x.k === 'B',
      note: x.log ? noteText(sortLog(xs.flatMap((r) => lastNotes(r.log)))) : uniq(xs.map((r) => r.note)).join('；'), bold: x.k !== 'C' && xs.some((r) => r.changed), grey: x.k === 'C' }
  })
  const d = (r) => r.bill || r.site || r.forecast || '9'
  return out.sort((a, b) => a.sort - b.sort || a.case_id.localeCompare(b.case_id) || ORDER.indexOf(a.st) - ORDER.indexOf(b.st) || d(a).localeCompare(d(b)))
}

// 追蹤表最上方六個總數。receipts＝上次會議以來的收款
export function reportTotals(rows, items, receipts, today, side = false) {
  const { last } = meetings(today)
  const xs = rows.filter((r) => side || !r.side)
  const of = (t, list) => ({ t, n: list.length, amt: sum(list) })
  // 已請款、已收款的筆數也把土機合併的同名項目算一筆
  const join = (t, list) => ({ t, n: new Set(list.map((x) => x.key)).size, amt: sum(list) })
  const ok = new Map(items.filter((i) => tracked(i) && (side || !isSide(i))).map((i) => [i.id, i]))
  const rec = receipts.filter((r) => r.receipt_date >= last && ok.has(r.item_id)).map((r) => ({ amt: Number(r.amount), key: `${joinKey(ok.get(r.item_id))}|${r.receipt_date}|${merged(ok.get(r.item_id)) || together(ok.get(r.item_id)) ? '' : r.id}` }))
  // 上次會議後請款的也包含已經收齊的
  const billed = [...ok.values()].filter((i) => i.bill_date >= last).map((i) => ({ amt: Number(i.invoice_amount || 0), key: `${joinKey(i)}|${i.bill_date}` }))
  return [of('兩週內預計請款', xs.filter((r) => r.k === 'A')), join('上次會議後已請款', billed), join('上次會議後已收款', rec),
    of('已請款待收', xs.filter((r) => 'BR'.includes(r.k))), { ...of('其中過期未收', xs.filter((r) => r.k === 'B')), red: true }, of('待工地更新日期', xs.filter((r) => r.k === 'C'))]
}
