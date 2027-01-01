// 上班日判斷：行政院人事行政總處「政府行政機關辦公日曆表」
// 日曆存在 settings 的 work_calendar：{ "2027": { off: [平日放假的日期], work: [週末要上班的日期] } }
const pad = (n) => String(n).padStart(2, '0')
const shift = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const dow = (s) => new Date(`${s}T00:00:00Z`).getUTCDay() // 0＝星期日

export function isWorkday(s, cal) {
  const y = cal?.[s.slice(0, 4)]; const weekend = dow(s) === 0 || dow(s) === 6
  return weekend ? !!y?.work.includes(s) : !y?.off.includes(s)
}
// 這一週（星期一到星期日）最後一個上班日；整週放假時是 null
export function lastWorkday(s, cal) {
  const mon = shift(s, -((dow(s) + 6) % 7))
  for (let k = 6; k >= 0; k -= 1) if (isWorkday(shift(mon, k), cal)) return shift(mon, k)
  return null
}

// 官方 CSV：西元日期,星期,是否放假（0 上班、2 放假）,備註。格式不對就丟出錯誤，不存
export function parseCalendar(text, year) {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split(',').map((x) => x.replace(/"/g, '').trim())).filter((r) => /^\d{8}$/.test(r[0]))
  const days = new Date(Date.UTC(year + 1, 0, 1)) - new Date(Date.UTC(year, 0, 1))
  if (new Set(rows.map((r) => r[0])).size !== days / 864e5 || rows.some((r) => !r[0].startsWith(String(year)) || !['0', '2'].includes(r[2]))) throw new Error(`${year} 年日曆格式不對（${rows.length} 天）`)
  const off = []; const work = []
  for (const [d, , f] of rows) {
    const s = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`; const weekend = dow(s) === 0 || dow(s) === 6
    if (weekend && f === '0') work.push(s)
    if (!weekend && f === '2') off.push(s)
  }
  if (off.length < 5 || off.length > 40) throw new Error(`${year} 年日曆的平日放假有 ${off.length} 天，不合理`)
  return { off, work }
}
// 同一年有修正版時用最後一份；不要 Google 行事曆專用的格式
export const pickFile = (list, year) => list.filter((x) => x.name.includes(`${year - 1911}年`) && /辦公日曆表/.test(x.name) && !/google/i.test(x.name)).pop()

export const roc = (s) => `${Number(s.slice(0, 4)) - 1911}/${pad(Number(s.slice(5, 7)))}/${pad(Number(s.slice(8, 10)))}`
