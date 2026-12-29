// 平轉案（12/23 Elvis 定）：同事只登機電主約（發票金額），平轉同一期由資料庫自動帶入；報表照舊用平轉計算。
// 平轉的項目、區塊用 pz_of 指向對應的機電主約；沒有 pz_of 的平轉表（期別對不上）維持各自登打。
const n = (v) => Number(v || 0)

export const isMirror = (x) => x?.pz_of != null
export const mirrorOf = (item, items) => items.find((i) => i.pz_of === item.id) || null

// 對外金額（每週追蹤、總覽未收帳款）：列機電主約、不列自動帶入的平轉，才會和發票一致。營業額仍用原本的 items 計算
export function entryItems(items) {
  const src = new Set(items.filter(isMirror).map((i) => i.pz_of))
  return items.filter((i) => !isMirror(i)).map((i) => (src.has(i.id) ? { ...i, pz_shadow: false } : i))
}

// 案件進度（案件清單、案件頁）：合約、已收、未收、未請款同一口徑，都用機電主約，不計自動帶入的平轉表
export function invoiceView(blocks, items) {
  const src = new Set(blocks.filter(isMirror).map((b) => b.pz_of))
  const mirror = new Set(blocks.filter(isMirror).map((b) => b.id))
  return {
    blocks: blocks.filter((b) => !mirror.has(b.id)),
    items: items.filter((i) => !mirror.has(i.block_id)).map((i) => (src.has(i.block_id) ? { ...i, pz_shadow: false } : i)),
  }
}

// 土建＋機電合併檢視要登打的機電區塊：機電主約；沒有連動的平轉案才用營業額採用的那一組
export function entryMepBlock(blocks, items) {
  const cands = blocks.filter((b) => b.unit === '機電' && ['主約', '平轉'].includes(b.kind))
  const linked = cands.find(isMirror)
  if (linked) return cands.find((b) => b.id === linked.pz_of)
  return cands.find((b) => !items.some((i) => i.block_id === b.id && i.pz_shadow)) || cands[0]
}

// 新增平轉表時，機電主約已登的請收款會帶入多少；期別或比例對不上（不會連動）回傳 null。規則同資料庫 _pz_link
export function pzFill(rows, contract, mainItems, mainContract) {
  const key = (i) => `${i.name}|${n(i.ratio).toFixed(8)}`
  const keys = (xs) => xs.filter((i) => i.ratio != null).map(key).sort().join('\n')
  const main = mainItems.filter((i) => !i.void_kind)
  if (!keys(main) || keys(rows) !== keys(main)) return null
  const k = n(contract) / n(mainContract)
  const billed = main.filter((i) => i.bill_date && (i.ratio != null || rows.some((r) => r.ratio == null && r.name === i.name)))
  const sum = (xs, f) => Math.round(xs.reduce((s, i) => s + f(i), 0) * k)
  return { n: billed.length, billed: sum(billed, (i) => n(i.invoice_amount)), open: sum(billed.filter((i) => !i.excluded), (i) => Math.max(0, n(i.invoice_amount) - n(i.received))) }
}
