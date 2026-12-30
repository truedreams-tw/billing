// 月報資料：網頁檢視與 Excel 匯出共用同一份計算
// 已結帳月份用 monthly_history 的凍結數字（月表），其餘月份即時從明細算
import { revDate as revDateOf, isPaidUp, dueDate } from './rules.js'

export const UNITS = ['土建', '機電']
const n = (v) => Number(v || 0)
const ymOf = (d) => (d ? d.slice(0, 7) : '')
export const ymAdd = (ym, k) => {
  const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// 票期：支票顯示到期日，匯款顯示「匯款」
export const payTermOf = (r) => (r.pay_method === '支票' ? (r.due_date || '支票') : r.pay_method === '匯款' ? '匯款' : '')

// 最後一個有請款的月份（例如年底請款、隔年開發票會落在未來），至少到這個月
export const lastBilledYm = ({ items, basis }, now) => items.reduce((m, i) => { const d = i.counts_revenue && revDateOf(i, basis); return d && ymOf(d) > m ? ymOf(d) : m }, now)

// 年度彙總：一年 12 個月的請款、收款、累積營業額與年度達成率；還沒到的月份留空
export function yearReport(data, year, unit, nowYm) {
  const r = monthReport({ ...data, ym: `${year}-12`, unit, nowYm: lastBilledYm(data, nowYm) })
  let bill = 0; let rec = 0
  const months = r.series.map((s) => {
    if (s.bill == null) return { ...s, billYtd: null, recYtd: null, rate: null }
    bill += s.bill; rec += s.rec
    return { ...s, billYtd: bill, recYtd: rec, rate: r.yearTarget ? bill / r.yearTarget : null }
  })
  return { unit, year: Number(year), months, yearTarget: r.yearTarget, billSum: bill, recSum: rec, live: months.filter((m) => m.bill != null && !m.frozen).map((m) => m.m) }
}

// 1 月通常在檢討上一年，預設選上一年；其他月份選當年
export const defaultYear = (today) => Number(today.slice(0, 4)) - (today.slice(5, 7) === '01' ? 1 : 0)

export function monthReport({ items, receipts, history, targets, basis, caseSort, ym, unit, nowYm }) {
  const its = items.filter((i) => i.unit === unit && i.counts_revenue)
  const byId = new Map(its.map((i) => [i.id, i]))
  const sortKey = (i) => caseSort.get(i.case_id) ?? 999
  const revD = (i) => revDateOf(i, basis)

  // 當月請款明細
  const bills = its.filter((i) => ymOf(revD(i)) === ym)
    .map((i) => ({ id: i.id, case_id: i.case_id, case_name: i.case_name, amount: n(i.invoice_amount), date: i.bill_date, name: i.name, block: i.block_title,
      expected: dueDate(i), paid: isPaidUp(i) }))
    .sort((a, b) => sortKey(a) - sortKey(b) || String(a.date).localeCompare(String(b.date)))
  // 當月收款明細：綠＝在預定收款日以前收到，橘＝晚於預定收款日
  const recs = receipts.filter((r) => ymOf(r.receipt_date) === ym && byId.has(r.item_id))
    .map((r) => {
      const i = byId.get(r.item_id)
      return { id: r.id, case_id: i.case_id, case_name: i.case_name, billDate: i.bill_date, expected: i.expected_receipt_date, date: r.receipt_date, amount: n(r.amount),
        name: i.name, block: i.block_title, term: payTermOf(r), timing: i.expected_receipt_date ? (r.receipt_date <= i.expected_receipt_date ? 'ok' : 'late') : '',
        lateDays: i.expected_receipt_date ? (Date.parse(r.receipt_date) - Date.parse(i.expected_receipt_date)) / 864e5 : null }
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
  // 近 6 個月與去年同期（可能跨年）：匯出 Excel 的折線圖用，和原月表相同
  const recent = [-5, -4, -3, -2, -1, 0].map((k) => {
    const m = ymAdd(ym, k); const a = monthVal(m); const b = monthVal(ymAdd(m, -12))
    return { label: `${Number(m.slice(0, 4)) - 1911}年${Number(m.slice(5, 7))}月`, bill: a?.bill ?? null, rec: a?.rec ?? null, billPrev: b?.bill ?? null, recPrev: b?.rec ?? null }
  })
  const cur = monthVal(ym) || { bill: 0, rec: 0, frozen: false }
  const tg = targets.filter((t) => t.unit === unit && t.ym.startsWith(String(yr)))
  const yearTarget = tg.reduce((s, t) => s + n(t.target), 0)
  const ytdTarget = tg.filter((t) => t.ym <= ym).reduce((s, t) => s + n(t.target), 0)
  const ytdRev = series.slice(0, M).reduce((s, x) => s + n(x.bill), 0)
  const ytdRec = series.slice(0, M).reduce((s, x) => s + n(x.rec), 0)
  const billSum = bills.reduce((s, x) => s + x.amount, 0)
  const recSum = recs.reduce((s, x) => s + x.amount, 0)
  return { unit, ym, bills, recs, billSum, recSum, monthBill: cur.bill, monthRec: cur.rec, frozen: cur.frozen, series, recent, yearTarget, ytdTarget, ytdRev, ytdRec }
}
