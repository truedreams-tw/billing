// 月報資料：網頁檢視與 Excel 匯出共用同一份計算
// 已結帳月份用 monthly_history 的凍結數字（月表），其餘月份即時從明細算
import { revDate as revDateOf, isPaidUp } from './rules.js'

export const UNITS = ['土建', '機電']
const n = (v) => Number(v || 0)
const ymOf = (d) => (d ? d.slice(0, 7) : '')
export const ymAdd = (ym, k) => {
  const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// 票期：支票顯示到期日，匯款顯示「匯款」
export const payTermOf = (r) => (r.pay_method === '支票' ? (r.due_date || '支票') : r.pay_method === '匯款' ? '匯款' : '')

export function monthReport({ items, receipts, history, targets, basis, caseSort, ym, unit, nowYm }) {
  const its = items.filter((i) => i.unit === unit && i.counts_revenue)
  const byId = new Map(its.map((i) => [i.id, i]))
  const sortKey = (i) => caseSort.get(i.case_id) ?? 999
  const revD = (i) => revDateOf(i, basis)

  // 當月請款明細
  const bills = its.filter((i) => ymOf(revD(i)) === ym)
    .map((i) => ({ id: i.id, case_id: i.case_id, case_name: i.case_name, amount: n(i.invoice_amount), date: i.bill_date, name: i.name, block: i.block_title,
      expected: i.expected_receipt_date, paid: isPaidUp(i) }))
    .sort((a, b) => sortKey(a) - sortKey(b) || String(a.date).localeCompare(String(b.date)))
  // 當月收款明細：綠＝在預定收款日以前收到，橘＝晚於預定收款日
  const recs = receipts.filter((r) => ymOf(r.receipt_date) === ym && byId.has(r.item_id))
    .map((r) => {
      const i = byId.get(r.item_id)
      return { id: r.id, case_id: i.case_id, case_name: i.case_name, billDate: i.bill_date, expected: i.expected_receipt_date, date: r.receipt_date, amount: n(r.amount),
        name: i.name, block: i.block_title, term: payTermOf(r), timing: i.expected_receipt_date ? (r.receipt_date <= i.expected_receipt_date ? 'ok' : 'late') : '' }
    })
    .sort((a, b) => sortKey(a) - sortKey(b) || a.date.localeCompare(b.date))

  // 每月數字：凍結優先，其次即時
  const hist = new Map(history.filter((h) => h.unit === unit).map((h) => [h.ym, h]))
  const live = (m) => ({
    bill: its.filter((i) => ymOf(revD(i)) === m).reduce((s, i) => s + n(i.invoice_amount), 0),
    rec: receipts.filter((r) => ymOf(r.receipt_date) === m && byId.has(r.item_id)).reduce((s, r) => s + n(r.amount), 0),
  })
  const monthVal = (m) => {
    if (m > nowYm) return null
    const h = hist.get(m)
    return h ? { bill: n(h.billed), rec: n(h.received), frozen: true } : { ...live(m), frozen: false }
  }
  const yr = Number(ym.slice(0, 4))
  const M = Number(ym.slice(5, 7))
  const series = Array.from({ length: 12 }, (_, k) => {
    const m = `${yr}-${String(k + 1).padStart(2, '0')}`
    const p = `${yr - 1}-${String(k + 1).padStart(2, '0')}`
    const a = k < M ? monthVal(m) : null
    const b = monthVal(p)
    return { m: k + 1, bill: a?.bill ?? null, rec: a?.rec ?? null, frozen: !!a?.frozen, billPrev: b?.bill ?? null, recPrev: b?.rec ?? null }
  })
  const cur = monthVal(ym) || { bill: 0, rec: 0, frozen: false }
  const tg = targets.filter((t) => t.unit === unit && t.ym.startsWith(String(yr)))
  const yearTarget = tg.reduce((s, t) => s + n(t.target), 0)
  const ytdTarget = tg.filter((t) => t.ym <= ym).reduce((s, t) => s + n(t.target), 0)
  const ytdRev = series.slice(0, M).reduce((s, x) => s + n(x.bill), 0)
  const ytdRec = series.slice(0, M).reduce((s, x) => s + n(x.rec), 0)
  const billSum = bills.reduce((s, x) => s + x.amount, 0)
  const recSum = recs.reduce((s, x) => s + x.amount, 0)
  return { unit, ym, bills, recs, billSum, recSum, monthBill: cur.bill, monthRec: cur.rec, frozen: cur.frozen, series, yearTarget, ytdTarget, ytdRev, ytdRec }
}
