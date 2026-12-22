// 案件頁共用計算：哪些區塊算進度、「其它」區塊、扣預付款／保留款估算
// 請款進度只看主約＋補充合約（追加減）＋平轉；「其它」「附約」另列
export const PROGRESS_KINDS = ['主約', '追加減', '平轉']
export const isOther = (i) => i.block_kind === '其它'
// 扣預付款／扣保留款：已請款的用登錄值；未請款的依同區塊已請款項目的扣款比例估算（案件設定有勾才扣）
const median = (xs) => { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)] }
export function deductOf(item, all, c) {
  const calc = Number(item.calc_amount || 0)
  if (item.bill_date || isOther(item)) return { pre: Number(item.prepay_deduct || 0), ret: Number(item.retention_deduct || 0) }
  // 沒有比例的「核退保留款／尾款」本身就是退還扣款，不再估算扣回預付款、保留款
  if (item.ratio == null && /保留款|尾款/.test(item.name || '')) return { pre: Number(item.prepay_deduct || 0), ret: Number(item.retention_deduct || 0) }
  const sib = all.filter((i) => i.block_id === item.block_id && i.bill_date && Number(i.calc_amount) > 0)
  const rate = (k) => median(sib.map((i) => Number(i[k] || 0) / Number(i.calc_amount)).filter((x) => x > 0 && x < 0.5))
  return {
    pre: Number(item.prepay_deduct || 0) || (c?.has_prepay ? Math.round(calc * rate('prepay_deduct')) : 0),
    ret: Number(item.retention_deduct || 0) || (c?.has_retention ? Math.round(calc * rate('retention_deduct')) : 0),
  }
}

