// 月報要的資料：月報頁（管理者）與「匯出各案進度明細」的年度月表（登打人員也能用）共用
import { sb, fetchAll, loadRevAdj } from './lib.js'

export async function loadMonthly() {
  const [items, receipts, history, { data: s, error: e1 }, { data: targets, error: e2 }, { data: cases, error: e3 }, adj] = await Promise.all([
    fetchAll(() => sb.from('v_items')
      .select('id,case_id,case_name,unit,block_title,name,bill_date,invoice_date,invoice_amount,expected_receipt_date,latest_receipt_date,received,counts_revenue,excluded')
      .order('id')),
    fetchAll(() => sb.from('receipts').select('id,item_id,receipt_date,amount,pay_method,due_date').order('receipt_date').order('id')),
    fetchAll(() => sb.from('monthly_history').select('ym,unit,billed,received,note').order('ym')),
    sb.from('settings').select('*'), sb.from('annual_targets').select('*'), sb.from('cases').select('id,sort'), loadRevAdj(),
  ])
  if (e1) throw new Error(`讀不到營業額認列設定（${e1.message}），暫停計算`)
  if (e2) throw new Error(`讀不到年度目標（${e2.message}），暫停計算`)
  if (e3) throw e3
  const basis = (s || []).find((x) => x.key === 'revenue_date_basis')?.value || '請款日'
  return { items: [...items, ...adj.map((a) => ({ ...a, received: 0, expected_receipt_date: null }))], receipts, history, basis, targets: targets || [], caseSort: new Map((cases || []).map((c) => [c.id, c.sort])) }
}
