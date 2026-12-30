// 週表要的資料：週表頁與「匯出各案進度明細」的當週週表共用
import { sb, fetchAll, loadRevAdj } from './lib.js'

export async function loadWeekly() {
  // 互不相關的資料同時讀取。設定或年度目標讀不到時整頁顯示「讀取失敗、重試」，不用預設值硬算
  const [items, receipts, { data: s, error: e1 }, { data: targets, error: e2 }, { data: cases, error: e3 }, adj] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,company,category,unit,block_id,block_title,block_kind,block_counts_revenue,contract_amount,name,in_weekly,case_sort,forecast_date,site_forecast_date,bill_date,invoice_date,invoice_amount,expected_receipt_date,latest_receipt_date,receipt_reason,calc_amount,received,status,counts_revenue,closed,pz_shadow,pz_of,excluded')
      .order('case_id').order('block_seq').order('seq').order('id')),
    fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount,pay_method,due_date').order('receipt_date').order('id')),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'),
    sb.from('cases').select('id,name,company,category,closed,in_weekly,sort').order('sort').order('id'),
    loadRevAdj(),
  ])
  if (e3) throw e3
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items, receipts, adj, basis, targets: targets || [], cases: cases || [] }
}
