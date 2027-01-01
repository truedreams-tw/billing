import { byCaseNo } from './progress.js'

// 頂部「找案件」：比對案名、案號、改過的舊案號；進行中的排前面，再照案號排，最多列 8 案
export function findCases(cases, q) {
  const s = q.trim().toLowerCase()
  if (!s) return []
  return cases.filter((c) => [c.name, c.id, ...(c.old_ids || [])].some((x) => String(x).toLowerCase().includes(s)))
    .sort((a, b) => Number(a.closed) - Number(b.closed) || byCaseNo(a, b)).slice(0, 8)
}

// 頂部搜尋的項目：可以用空白分開打，例如「案名 屋頂」，每個詞都要對到案名或項目名稱。
// 會影響查詢語法的符號直接拿掉；只打一個字太廣，不查
export const itemWords = (q) => {
  const w = q.replace(/[%_*\\"(),]/g, ' ').trim().split(/\s+/).filter(Boolean)
  return w.join('').length >= 2 ? w.slice(0, 4) : []
}
// 至少一個詞要對到項目名稱，只對到案名的由案件那一區列；還沒請款的排前面。
// 同名項目很多（一個「外牆」就有上百筆）：超過 5 筆又分散在不同案件時，先列案件和筆數，點了再看項目
export const ITEM_MAX = 300
export function pickItems(rows, words, caseId) {
  const hit = rows.filter((i) => (!caseId || i.case_id === caseId) && words.some((w) => i.name.toLowerCase().includes(w.toLowerCase())))
    .sort((a, b) => Number(!!a.bill_date) - Number(!!b.bill_date))
  const m = new Map()
  for (const i of hit) m.set(i.case_id, [...(m.get(i.case_id) || []), i])
  if (hit.length <= 5 || m.size === 1) return { items: hit.slice(0, 20), more: Math.max(0, hit.length - 20) }
  const groups = [...m.values()].map((xs) => ({ group: xs[0].case_id, name: xs[0].case_name, closed: xs[0].closed, one: xs.length === 1 ? xs[0] : null, n: xs.length, unbilled: xs.filter((i) => !i.bill_date).length }))
    .sort((a, b) => Number(a.closed) - Number(b.closed) || Number(!a.unbilled) - Number(!b.unbilled))
  return { groups: groups.slice(0, 8), more: Math.max(0, groups.length - 8) }
}
