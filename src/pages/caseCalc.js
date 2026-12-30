// 案件頁共用計算：哪些區塊算進度、「其它」區塊、扣預付款／保留款估算
// 請款進度只看主約＋補充合約（追加減）＋平轉；「其它」「附約」另列
export const PROGRESS_KINDS = ['主約', '追加減', '平轉']
export const isOther = (i) => i.block_kind === '其它'
// 一筆請款佔合約多少：發票金額＋扣下的保留款。扣回的預付款在付預付款那一期已經算過，不再加，否則進度會超過 100%
export const billedOf = (i) => Number(i.invoice_amount || 0) + Number(i.retention_deduct || 0)
// 扣回欄的名稱：案件設定有勾「請款時扣回預付款」才是逐期扣回；沒勾的是合約減價後，把先前多領的一次扣回
export const preLabel = (c) => (c?.has_prepay ? '扣回預付款' : '扣回多領款')
// 扣預付款／扣保留款：已請款的用登錄值；未請款的依案件設定的扣款比例，沒設定就用同區塊已請款項目推估（案件設定有勾才扣）
const median = (xs) => { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)] }
export function deductOf(item, all, c) {
  const calc = Number(item.calc_amount || 0)
  if (item.bill_date || isOther(item)) return { pre: Number(item.prepay_deduct || 0), ret: Number(item.retention_deduct || 0) }
  // 沒有比例的「核退保留款／尾款」本身就是退還扣款，不再估算扣回預付款、保留款
  if (item.ratio == null && /保留款|尾款/.test(item.name || '')) return { pre: Number(item.prepay_deduct || 0), ret: Number(item.retention_deduct || 0) }
  const sib = all.filter((i) => i.block_id === item.block_id && i.bill_date && Number(i.calc_amount) > 0)
  const rate = (k) => median(sib.map((i) => Number(i[k] || 0) / Number(i.calc_amount)).filter((x) => x > 0 && x < 0.5))
  // 案件設定有填扣款比例就用設定值（新案第一次請款就算得出來），沒填才用已請款項目推估；預付款那一期本身不扣
  const isPre = /預付款|^(工程)?訂金款?$/.test(item.name || '')
  const est = (k, on, set) => Number(item[k] || 0) || (on && !isPre ? Math.round(calc * (Number(set) || rate(k))) : 0)
  return { pre: est('prepay_deduct', c?.has_prepay, c?.prepay_rate), ret: est('retention_deduct', c?.has_retention, c?.retention_rate) }
}

