// 頂部「找案件」：比對案名、案號、改過的舊案號；進行中的排前面，最多列 8 案
export function findCases(cases, q) {
  const s = q.trim().toLowerCase()
  if (!s) return []
  return cases.filter((c) => [c.name, c.id, ...(c.old_ids || [])].some((x) => String(x).toLowerCase().includes(s)))
    .sort((a, b) => Number(a.closed) - Number(b.closed)).slice(0, 8)
}

// 頂部搜尋的項目：可以用空白分開打，例如「案名 屋頂」，每個詞都要對到案名或項目名稱。
// 會影響查詢語法的符號直接拿掉；只打一個字太廣，不查
export const itemWords = (q) => {
  const w = q.replace(/[%_*\\"(),]/g, ' ').trim().split(/\s+/).filter(Boolean)
  return w.join('').length >= 2 ? w.slice(0, 4) : []
}
// 至少一個詞要對到項目名稱，只對到案名的由案件那一區列；還沒請款的排前面
export function pickItems(rows, words) {
  const has = (i) => words.some((w) => i.name.toLowerCase().includes(w.toLowerCase()))
  return rows.filter(has).sort((a, b) => Number(!!a.bill_date) - Number(!!b.bill_date)).slice(0, 20)
}
