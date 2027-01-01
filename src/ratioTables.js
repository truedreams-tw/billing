// 新增案件、新增合約表：匯入的比例表怎麼放進畫面上的清單。只有純計算，方便測試。

const has = (v) => v != null && String(v).trim() !== ''
// 手動加了但還沒填內容的表。只選了土建／機電、合約性質、含稅／未稅，也算沒填
export const isBlankTable = (t) => !t.from && !has(t.title) && t.civ == null && t.mep == null && t.pz == null
  && t.rows.every((r) => !has(r.name) && !has(r.ratioT) && r.amount == null && !r.forecast && !r.dateBad && !has(r.note))

// 匯入的表加到清單：沒填的空白表移開，有內容的一律保留；同一個檔案、內容也相同的不重複加入
// 回 { tables, first（要捲到的那張）, added, removed, repeated }
export function mergeTables(tables, incoming) {
  const keep = tables.filter((t) => !isBlankTable(t))
  const same = (t) => keep.find((x) => t.sig && x.sig === t.sig && x.from === t.from)
  const fresh = []; const repeated = []
  for (const t of incoming) {
    const old = t.file ? same(t) : null
    if (old) { repeated.push(old); continue }
    const warn = t.file && keep.some((x) => x.from === t.from) ? '這個檔案之前已經帶入過，但內容不同。請確認要留哪一張，另一張請移除'
      : !t.file && same(t) ? '和前面的表內容相同，如果是重複帶入，請移除其中一張' : ''
    fresh.push(warn ? { ...t, warns: [warn, ...t.warns] } : t)
  }
  // 全部都是重複的檔案時，清單不動
  if (!fresh.length) return { tables, first: repeated[0] || null, added: [], removed: 0, repeated }
  return { tables: [...keep, ...fresh], first: fresh[0], added: fresh, removed: tables.length - keep.length, repeated }
}

// 匯入後顯示在第一張新表上方的一句話
export function importNotice({ added, removed, repeated }) {
  const out = []
  if (added.length) out.push(`已帶入 ${added.length} 張表，共 ${added.reduce((s, t) => s + t.rows.length, 0)} 個項目，請往下核對。`)
  if (removed) out.push(`沒有填的 ${removed} 張空白表已移開。`)
  if (repeated.length) out.push(added.length ? `另外 ${repeated.length} 張之前已經帶入過，沒有重複加入。` : '這個檔案之前已經帶入過，就是這張表，沒有重複加入。')
  return out.join('')
}

const sumRatio = (t) => t.rows.reduce((s, r) => s + (r.ratio || 0), 0)
// PDF 的比例表跨頁時，每頁會重印表頭，讀出來變成好幾張：表頭和合約金額相同、前一張沒有合計列，就接回同一張
export function joinPages(tables) {
  const out = []
  for (const t of tables) {
    const p = out[out.length - 1]
    const a = p?.contract.全; const b = t.contract.全
    if (p && !p.closed && p.head === t.head && !p.shared && !t.shared && (!p.unit || !t.unit || p.unit === t.unit)
      && a && b && Math.abs(a - b) <= a * 0.0001 && sumRatio(p) < 0.9999) {
      p.rows = [...p.rows, ...t.rows]; p.closed = t.closed; p.tax = p.tax || t.tax; p.pages = (p.pages || 1) + 1
      // 第二頁重印的標題、工程名稱不算漏掉的項目
      p.skipped = [...p.skipped.filter((s) => !p.headText.some((h) => h.length >= 4 && s.replace(/\s/g, '').includes(h))), ...t.skipped]
      p.warns = [...p.warns, ...t.warns]
    } else out.push({ ...t })
  }
  out.forEach((t) => { if (t.pages) t.warns = [`比例表分成 ${t.pages} 頁，已接成一張`, ...t.warns] })
  return out
}

// ---------- 比例表的日期只寫年月（116/01） ----------
// 欄位有時是付款日、有時是請款日，所以不自動帶入，由使用者整張表選一次
export const monthOf = (note) => {
  const m = String(note || '').match(/^預計日期：\s*(\d{3,4})\s*[./\-年]\s*(\d{1,2})\s*月?\s*$/)
  if (!m || +m[2] < 1 || +m[2] > 12) return null
  const y = +m[1] < 1000 ? +m[1] + 1911 : +m[1]
  return `${y}-${m[2].padStart(2, '0')}`
}
// month 是匯入時記下的（之後改備註也還在）；更新前就填到一半的表沒有記，從備註讀
export const rowMonth = (r) => r.month ?? monthOf(r.note)
const lastDay = (ym, back) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - back, 0)).toISOString().slice(0, 10) }
// how：當月、前月、不帶入。自己填過的日期不動；auto 記住帶入的日期，改選時才知道哪些可以換
export const fillMonths = (rows, how) => rows.map((r) => {
  const ym = rowMonth(r)
  if (!ym || r.dateBad || (r.forecast && r.forecast !== r.auto)) return r
  const d = how === '不帶入' ? null : lastDay(ym, how === '前月' ? 1 : 0)
  return { ...r, month: ym, forecast: d, auto: d }
})
