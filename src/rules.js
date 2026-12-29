// 請收款判定規則：每週追蹤、案件、週表、總覽、Excel 共用同一套，改規則只改這裡
import { addDays } from './dates.js'

const n = (v) => Number(v || 0)
const dayDiff = (a, b) => Math.round((new Date(`${a}T00:00:00`) - new Date(`${b}T00:00:00`)) / 86400000)

// 追減：發票金額是負數，業主付款時和同一次請款一起沖抵，收款也登負數
export const isDeduct = (i) => n(i.invoice_amount) < 0
// 已收齊：已請款且收款達發票金額（容許 1 元尾差）；追減要收到同額負數；發票金額為 0 請款後即視為結清
export const isPaidUp = (i) => !!i.bill_date && (isDeduct(i) ? n(i.received) <= n(i.invoice_amount) + 1 : !n(i.invoice_amount) || n(i.received) >= n(i.invoice_amount) - 1)
// 收款合計超過發票金額（容許 1 元）。追減反過來看，也不能登成正數
export const overReceived = (invoice, total) => (n(invoice) < 0 ? n(total) < n(invoice) - 1 || n(total) > 0 : n(total) > n(invoice) + 1)
// 不必再追的項目：已收齊或排除追蹤
export const settled = (i) => !!i.excluded || isPaidUp(i)
// 要追蹤的項目：不是平轉案未採用的那組、沒有排除追蹤
export const tracked = (i) => !i.pz_shadow && !i.excluded
// 未收帳款：已請款、還沒收齊
export const isOpenAR = (i) => tracked(i) && !!i.bill_date && !isPaidUp(i)
// 還沒收的金額；追減還沒沖抵的是負數，加總時會扣掉
export const openAmount = (i) => (isDeduct(i) ? Math.min(0, n(i.invoice_amount) - n(i.received)) : Math.max(0, n(i.invoice_amount) - n(i.received)))
// 該請款（還沒請）：要追蹤、未結案、沒有請款日
export const isUnbilled = (i) => tracked(i) && !i.closed && !i.bill_date
// 預估請款日有兩種：forecast_date＝內控預估（基準）、site_forecast_date＝工地預估（實際）。
// 「何時可請款」以工地預估為準，沒有才用內控預估
export const planDate = (i) => i.site_forecast_date || i.forecast_date || null
// 工地預估比內控預估晚幾天（正＝晚、負＝早）
export const siteSlip = (i) => (i.site_forecast_date && i.forecast_date ? dayDiff(i.site_forecast_date, i.forecast_date) : null)
// 逾期未請：預估請款日已過還沒請
export const isLateBill = (i, today) => isUnbilled(i) && !!planDate(i) && planDate(i) < today
// 兩週內應請款：預估請款日在今天到 14 天後（含兩端）
export const SOON_DAYS = 14
export const isSoonBill = (i, today) => isUnbilled(i) && !!planDate(i) && planDate(i) >= today && planDate(i) <= addDays(today, SOON_DAYS)
// 待補預估日：還沒請款、也沒有任何預估請款日
export const needsForecast = (i) => isUnbilled(i) && !planDate(i)
// 案件頁的三種請款篩選（同一套判斷）
export const BILL_FILTERS = [
  { k: 'late', t: '逾期未請款', hint: '預估請款日已過，還沒有請款日。', test: isLateBill },
  { k: 'soon', t: '兩週內應請款', hint: '預估請款日在今天起 14 天內（含今天）。', test: isSoonBill },
  { k: 'nofc', t: '待補預估日', hint: '還沒請款，也沒有內控或工地預估請款日。', test: (i) => needsForecast(i) },
]
// 已請款天數
export const billedDays = (i, today) => (i.bill_date ? dayDiff(today, i.bill_date) : null)
export const lateDays = (i, today) => (planDate(i) ? dayDiff(today, planDate(i)) : null)
// 收款日有兩個：expected_receipt_date＝原預定（請款時填，之後不動）、latest_receipt_date＝最新預計（過期後承辦問完業主再填）
// 逾期一律用原預定算；「何時會收到」（週表、當月預估）用最新預計
export const origDue = (i) => i.expected_receipt_date || i.latest_receipt_date || null
export const dueDate = (i) => i.latest_receipt_date || i.expected_receipt_date || null
// 過期未收：過了原預定收款日還沒收齊；以前沒填預定收款日的，請款超過 30 天就算
export const UNPAID_DAYS = 30
// 追減不是要去催的錢：只有同一次請款的其他項目過期時才跟著列（with_bill，見 withBill）
export const isLateUnpaid = (i, today) => isOpenAR(i) && (!isDeduct(i) || !!i.with_bill) && (origDue(i) ? origDue(i) < today : i.bill_date < addDays(today, -UNPAID_DAYS))
// 還沒沖抵的追減，收款日和未收原因跟著同案同一天請款、還沒收的項目（同一張表優先，取最晚收款的那筆）；業主延後付款時才會一起移
export function withBill(items) {
  if (!items.some((i) => isDeduct(i) && isOpenAR(i))) return items
  const open = items.filter((i) => !isDeduct(i) && isOpenAR(i))
  return items.map((i) => {
    if (!isDeduct(i) || !isOpenAR(i)) return i
    const xs = open.filter((x) => x.case_id === i.case_id && x.unit === i.unit && x.bill_date === i.bill_date)
    const same = xs.filter((x) => x.block_id === i.block_id)
    const m = (same.length ? same : xs).sort((a, b) => ((dueDate(a) || '') < (dueDate(b) || '') ? 1 : -1))[0]
    return m ? { ...i, with_bill: true, expected_receipt_date: m.expected_receipt_date, latest_receipt_date: m.latest_receipt_date, receipt_reason: m.receipt_reason } : i
  })
}
export const unpaidLateDays = (i, today) => (origDue(i) ? dayDiff(today, origDue(i)) : null)
// 營業額歸月日期：依設定採發票日期或請款日；缺發票日期時改用請款日
export const revDate = (i, basis) => (basis === '發票日期' ? i.invoice_date || i.bill_date : i.bill_date)
export const usesFallbackDate = (i, basis) => basis === '發票日期' && !!i.bill_date && !i.invoice_date
// 帳齡區間（依請款日起算）
export const AGING = [['0–30 天', 0, 30], ['31–60 天', 31, 60], ['61–90 天', 61, 90], ['90 天以上', 91, Infinity]]
export const agingBucket = (i, today) => {
  const d = billedDays(i, today)
  return AGING.findIndex(([, lo, hi]) => d >= lo && d <= hi)
}
// 顯示用狀態：資料庫狀態＋逾期
export function statusOf(i, today) {
  if (i.void_kind) return { t: i.void_kind === '作廢' ? '已作廢' : '已併入主約', k: 'muted' }
  if (i.excluded) return { t: '排除追蹤', k: 'muted' }
  if (!i.bill_date) return isLateBill(i, today) ? { t: `逾期 ${lateDays(i, today)} 天`, k: 'danger' } : { t: '未請款', k: '' }
  if (isPaidUp(i)) return { t: '已收齊', k: 'done' }
  if (isDeduct(i)) return { t: '待沖抵', k: 'info' }
  if (isLateUnpaid(i, today)) {
    const d = unpaidLateDays(i, today)
    return d ? { t: `過期 ${d} 天未收`, k: 'danger' } : { t: `已請 ${billedDays(i, today)} 天未收`, k: 'warning' }
  }
  return { t: n(i.received) > 0 ? '部分收款' : '已請款未收', k: 'info' }
}

// 案件類別：土機合併（同一付款比例表依比例拆土建／機電）、土機分開（各有付款比例表）、純土建、純機電
// 舊值「合併」視同土機合併
export const MODES = [['土機合併', '土機合併'], ['土機分開', '土機分開'], ['土建', '純土建'], ['機電', '純機電']]
export const modeLabel = (m) => (m === '合併' ? '土機合併' : (MODES.find((x) => x[0] === m) || [m, m])[1])
export const unitsOf = (m) => (m === '土建' || m === '機電' ? [m] : ['土建', '機電'])
export const canMergeMode = (m) => m === '土機合併' || m === '合併'
export const COMPANIES = ['晨禎', '晨睿', '晨祥', '晨詮']
