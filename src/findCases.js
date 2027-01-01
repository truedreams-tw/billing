// 頂部「找案件」：比對案名、案號、改過的舊案號；進行中的排前面，最多列 8 案
export function findCases(cases, q) {
  const s = q.trim().toLowerCase()
  if (!s) return []
  return cases.filter((c) => [c.name, c.id, ...(c.old_ids || [])].some((x) => String(x).toLowerCase().includes(s)))
    .sort((a, b) => Number(a.closed) - Number(b.closed)).slice(0, 8)
}
