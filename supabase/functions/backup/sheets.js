// 備份 Excel 的分頁與欄位：[標題, 取值, 欄寬]。金額保留數字，日期用民國年（與系統畫面一致）
const d = (s) => (s ? `${Number(s.slice(0, 4)) - 1911}/${s.slice(5, 7)}/${s.slice(8, 10)}` : '')
const yes = (b) => (b ? '是' : '')
const ITEM = [
  ['案號', (r) => r.case_id, 10], ['案名', (r) => r.case_name, 22], ['合約表', (r) => r.block_title, 24],
  ['土建／機電', (r) => r.unit, 10], ['項目', (r) => r.name, 30],
]
const viaItem = (get) => (r, x) => get(x.item.get(r.item_id) || {})
const itemCols = ITEM.map(([h, get, w]) => [h, viaItem(get), w])

export const SHEETS = [
  { name: '請款項目', from: 'v_items', cols: [
    ...ITEM, ['類別', (r) => r.block_kind], ['比例', (r) => r.ratio], ['計算金額', (r) => r.calc_amount, 14],
    ['預付款扣回', (r) => r.prepay_deduct], ['保留款扣款', (r) => r.retention_deduct],
    ['預估請款日（內控）', (r) => d(r.forecast_date), 16], ['預估請款日（工地）', (r) => d(r.site_forecast_date), 16],
    ['請款日', (r) => d(r.bill_date)], ['發票日期', (r) => d(r.invoice_date)], ['發票號碼', (r) => r.invoice_no, 14],
    ['發票金額', (r) => r.invoice_amount, 14], ['預計收款日', (r) => d(r.expected_receipt_date)],
    ['已收金額', (r) => r.received, 14], ['最後收款日', (r) => d(r.last_receipt_date)], ['狀態', (r) => r.status],
    ['計入營業額', (r) => yes(r.counts_revenue)], ['排除追蹤', (r) => yes(r.excluded)], ['作廢／併入', (r) => r.void_kind],
    ['差異原因', (r) => r.diff_reason, 20], ['備註', (r) => r.note, 30], ['追蹤備註', (r) => r.tracking_note, 30], ['編號', (r) => r.id, 8]] },
  { name: '收款紀錄', from: 'receipts', cols: [
    ...itemCols, ['收款日', (r) => d(r.receipt_date)], ['收款金額', (r) => r.amount, 14], ['收款方式', (r) => r.pay_method],
    ['票據到期日', (r) => d(r.due_date)], ['備註', (r) => r.note, 30], ['項目編號', (r) => r.item_id, 10]] },
  { name: '案件', from: 'cases', cols: [
    ['案號', (r) => r.id, 10], ['案名', (r) => r.name, 24], ['公司', (r) => r.company], ['土建／機電', (r) => r.mode], ['類別', (r) => r.category],
    ['業主', (r) => r.owner_name, 24], ['工地主管', (r) => r.site_manager], ['已結案', (r) => yes(r.closed)],
    ['付款條件', (r) => r.payment_terms, 40], ['備註', (r) => r.note, 40]] },
  { name: '合約表', from: 'blocks', cols: [
    ['案號', (r) => r.case_id, 10], ['案名', (r, x) => x.case.get(r.case_id)?.name, 22], ['順序', (r) => r.seq, 6], ['合約表', (r) => r.title, 28],
    ['土建／機電', (r) => r.unit], ['類別', (r) => r.kind], ['合約金額', (r) => r.contract_amount, 16], ['備註', (r) => r.note, 40]] },
  { name: '發票作廢', from: 'invoice_voids', cols: [
    ...itemCols, ['作廢日', (r) => d(r.void_date)], ['方式', (r) => r.doc_type], ['原請款日', (r) => d(r.bill_date)], ['原發票日期', (r) => d(r.invoice_date)],
    ['原發票號碼', (r) => r.invoice_no, 14], ['原發票金額', (r) => r.invoice_amount, 14], ['原因', (r) => r.reason, 30]] },
  { name: '工地回報', from: 'site_reports', cols: [
    ...itemCols, ['回報', (r) => r.status], ['原日期', (r) => d(r.old_date)], ['新日期', (r) => d(r.new_date)], ['原因', (r) => r.reason, 30],
    ['回報人', (r) => r.reporter_name], ['回報時間（UTC）', (r) => r.created_at?.slice(0, 16).replace('T', ' '), 18]] },
]

export function toRows(sheet, src) {
  const x = { item: new Map(src.v_items.map((i) => [i.id, i])), case: new Map(src.cases.map((c) => [c.id, c])) }
  return [sheet.cols.map((c) => c[0]), ...src[sheet.from].map((r) => sheet.cols.map((c) => c[1](r, x) ?? ''))]
}
