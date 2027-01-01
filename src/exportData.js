// 匯出各案進度明細：讀資料＋組成 Excel。網頁的「匯出各案進度明細」和每週自動寄給財務部（supabase/functions/weekly-progress）共用，
// 兩邊內容才會一樣。這裡不能用到瀏覽器的東西；db＝{ sb, fetchAll }，由呼叫的一方給
import { addDays } from './dates.js'
import { progressCases, byCaseNo } from './progress.js'
import { progressBuffer } from './progressXlsx.js'
import { yearReport, defaultYear, UNITS } from './monthly.js'

export const revAdj = ({ sb, fetchAll }) => fetchAll(() => sb.from('v_revenue_adj').select('*').order('id'))
// 星期一（s 為 2026-12-31 這種字串，不受時區影響）
export const weekStart = (s) => addDays(s, -((new Date(`${s}T00:00:00`).getDay() + 6) % 7))
export const isDefaultCase = (c) => !c.closed && c.category === '一般' // 預設勾選：進行中的一般案件

function basisOf([{ data: s, error: e1 }, { data: targets, error: e2 }, { data: cases, error: e3 }]) {
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  if (e3) throw e3
  return { basis: (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日', targets: targets || [], cases: cases || [] }
}
const allReceipts = ({ sb, fetchAll }) => fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount,pay_method,due_date').order('receipt_date').order('id'))

// 週表要的資料。互不相關的資料同時讀取；設定或年度目標讀不到時丟出錯誤，不用預設值硬算
export async function readWeekly(db) {
  const { sb, fetchAll } = db
  const [items, receipts, adj, ...rest] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,company,category,unit,block_id,block_title,block_kind,block_counts_revenue,contract_amount,name,in_weekly,case_sort,forecast_date,site_forecast_date,bill_date,invoice_date,invoice_amount,expected_receipt_date,latest_receipt_date,receipt_reason,calc_amount,received,status,counts_revenue,closed,pz_shadow,pz_of,excluded')
      .order('case_id').order('block_seq').order('seq').order('id')),
    allReceipts(db), revAdj(db),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'),
    sb.from('cases').select('id,name,company,category,closed,in_weekly,sort').order('sort').order('id'),
  ])
  return { items, receipts, adj, ...basisOf(rest) }
}

// 月報要的資料
export async function readMonthly(db) {
  const { sb, fetchAll } = db
  const [items, receipts, history, adj, ...rest] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,unit,block_title,name,bill_date,invoice_date,invoice_amount,expected_receipt_date,latest_receipt_date,received,counts_revenue,excluded')
      .order('id')),
    allReceipts(db),
    fetchAll(() => sb.from('monthly_history').select('ym,unit,billed,received,note').order('ym')),
    revAdj(db),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'), sb.from('cases').select('id,sort'),
  ])
  const { cases, basis, targets } = basisOf(rest)
  return { items: [...items, ...adj.map((a) => ({ ...a, received: 0, expected_receipt_date: null }))], receipts, history, basis, targets, caseSort: new Map(cases.map((c) => [c.id, c.sort])) }
}

export async function readCases({ sb }) {
  const { data, error } = await sb.from('cases').select('id,name,mode,category,closed,has_prepay').order('id')
  if (error) throw error
  return data.sort(byCaseNo)
}

async function readDetail({ sb, fetchAll }) {
  const [{ data: blocks, error }, items] = await Promise.all([
    sb.from('blocks').select('id,case_id,seq,title,unit,kind,contract_amount').order('id'),
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,block_id,seq,code,name,ratio,calc_amount,invoice_amount,prepay_deduct,retention_deduct,bill_date,expected_receipt_date,latest_receipt_date,received,last_receipt_date,note,void_kind')
      .order('id')),
  ])
  if (error) throw error
  return { blocks, items }
}

// 匯出當下才讀明細，拿到的一定是最新資料。year＝年度月表的年度，不給就用預設（1 月是上一年）；不附就給 null
export async function buildProgress(db, { cases, notes = false, week = true, year, today }, ExcelJS) {
  const y = year === undefined ? defaultYear(today) : year
  const [detail, weekly, monthly] = await Promise.all([readDetail(db), week ? readWeekly(db) : null, y ? readMonthly(db) : null])
  const mon = weekStart(today)
  return progressBuffer({ list: progressCases({ cases, ...detail, notes }), notes, today, weekly: weekly && { ...weekly, mon, sun: addDays(mon, 6) },
    yearly: monthly && UNITS.map((u) => yearReport(monthly, y, u, today.slice(0, 7))) }, ExcelJS)
}
