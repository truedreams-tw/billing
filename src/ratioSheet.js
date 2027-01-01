// 付款比例表解析：Excel、PDF、貼上的內容都先轉成「格子」（二維陣列），再用同一套規則找出合約金額與各期項目。
// 只負責讀，不負責判斷對錯；讀出來的結果一律由使用者在畫面上核對。
import { parseDateInput } from './lib.js'

const squash = (v) => (v == null ? '' : String(v)).replace(/[\s　]/g, '')
const isText = (v) => typeof v === 'string' && squash(v) !== ''
export const TAX_RATE = 0.05

// 「NT$ 12,000,000 元」→ 12000000；不是單純數字回 null
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (!isText(v)) return null
  const s = squash(v).replace(/^(NT\$?|TWD|新台幣|新臺幣|\$)+/i, '').replace(/元整?$/, '').replace(/,/g, '')
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null
}
// 比例格：回 { v, marked }；marked＝有寫 %，已換算成小數
function toRatio(v) {
  if (isText(v)) {
    const m = squash(v).match(/^(-?\d+(?:\.\d+)?)[%％]$/)
    if (m) return { v: Number(m[1]) / 100, marked: true }
  }
  const n = toNumber(v)
  return n == null ? null : { v: n, marked: false }
}
function toISO(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
  if (!isText(v) || !/\d/.test(v)) return null
  const s = squash(v)
  if (!/^\d{2,4}[./\-年]\d{1,2}[./\-月]\d{1,2}日?$/.test(s)) return null  // 只收有年份的完整日期，避免猜錯年
  const r = parseDateInput(s)
  return r.date || null
}

const NAME_RX = /項目|期別|階段|(付款|請款)(條件|內容|時機)|工作內容/
const RATIO_RX = /比例|比率|百分比|^[%％]$|佔比/
const AMT_RX = /金額|價款|小計/
const DATE_RX = /日期|預計.*(月|日)|預定.*(月|日)/
const TOTAL_RX = /^(合|總)計|^小計|^總金額|^合計金額/
const NOTE_RX = /^(備註|附註|說明|註)[:：]?/
const UNTAXED_RX = /未稅|未含稅|不含稅|未含.{0,6}稅|未加.{0,6}稅|稅外加|稅另計|外加.{0,4}稅/
const TAXED_RX = /含稅|含.{0,6}營業稅|稅內含/
const CONTRACT_RX = /(合約|承攬|契約)(總)?(金額|總價|價金|價款)|(工程|總)(總價|造價)|合約總額/
const unitOf = (s) => (/機電|水電/.test(s) ? '機電' : /土建|土木|建築|營造/.test(s) ? '土建' : null)

// 找表頭：同一列有「項目」類與「比例」類兩個不同的格子
function findHeader(grid, from) {
  for (let r = from; r < grid.length; r++) {
    const row = grid[r] || []
    const s = row.map((v) => (isText(v) ? squash(v) : ''))
    const ratio = s.map((t, c) => (t && t.length <= 14 && RATIO_RX.test(t) && !/表$/.test(t) ? c : -1)).filter((c) => c >= 0)
    if (!ratio.length) continue
    const names = s.map((t, c) => (t && t.length <= 12 && NAME_RX.test(t) && !ratio.includes(c) ? c : -1)).filter((c) => c >= 0)
    if (!names.length) continue
    // 有第二層表頭（例如「付款金額」下面分土建、機電）就併進來
    const next = grid[r + 1] || []
    const two = names.every((c) => !isText(next[c])) && next.some((v) => isText(v)) && next.every((v) => toNumber(v) == null)
    const len = Math.max(row.length, two ? next.length : 0)
    const head = Array.from({ length: len }, (_, c) => (s[c] || '') + (two && isText(next[c]) ? squash(next[c]) : ''))
    const ratios = head.map((t, c) => (RATIO_RX.test(t) || (two && ratio.includes(c - 1) && t && !AMT_RX.test(t) && unitOf(t) && !s[c]) ? c : -1)).filter((c) => c >= 0)
    const item = names.find((c) => /項目/.test(s[c])) ?? names[0]
    return {
      r, body: r + (two ? 2 : 1), head, item, alt: names.find((c) => c !== item) ?? null, ratios,
      amts: head.map((t, c) => (!ratios.includes(c) && !names.includes(c) && !DATE_RX.test(t) && (AMT_RX.test(t) || unitOf(t)) ? c : -1)).filter((c) => c >= 0),
      date: head.findIndex((t, c) => !ratios.includes(c) && !names.includes(c) && DATE_RX.test(t)),
    }
  }
  return null
}

// 表頭以上找合約金額：回 { 土建, 機電, 全 }
function findContract(rows) {
  const out = {}
  for (const row of rows) {
    const texts = (row || []).filter(isText).map(squash)
    if (!texts.some((t) => CONTRACT_RX.test(t))) continue
    let label = ''
    for (const v of row) {
      if (v == null) continue
      const inCell = isText(v) ? squash(v).match(/^(\D*?)(?:NT\$?|\$)?(\d[\d,]{4,}(?:\.\d+)?)(?:元|\D|$)/i) : null
      const n = inCell && inCell[1] ? toNumber(inCell[2]) : toNumber(v)
      if (inCell && inCell[1]) label = inCell[1]
      if (n != null && n >= 1000) { const k = unitOf(label) || '全'; if (out[k] == null) out[k] = n } else if (isText(v)) label = squash(v)
    }
  }
  return out
}
const taxHint = (rows) => {
  for (const row of rows) {
    for (const v of row || []) {
      if (!isText(v)) continue
      const s = squash(v)
      if (UNTAXED_RX.test(s)) return { tax: '未稅', text: s.slice(0, 40) }
      if (TAXED_RX.test(s)) return { tax: '含稅', text: s.slice(0, 40) }
    }
  }
  return null
}

// 這張表是土建還是機電：從表頭往上找最近一個只提到其中一種的文字
function nearUnit(head, name) {
  const cells = [...head].reverse().flatMap((row) => (row || []).filter(isText).map(squash)).filter((s) => !/無(機電|土建)/.test(s))
  // 先看「○○工程付款比例表」這種標題，再看其他文字（工程名稱、標記）
  for (const list of [cells.filter((s) => /比例表/.test(s)), cells]) {
    const hit = list.find((s) => /機電|水電/.test(s) !== /土建|土木|建築|營造/.test(s))
    if (hit) return unitOf(hit)
  }
  return unitOf(squash(name))
}

function readTable(grid, h, start, end, ratioCol, amtCols, name) {
  const skipped = []; const warns = []; const raw = []; let totals = null
  let r = h.body; let closed = false
  for (; r < end; r++) {
    const row = grid[r] || []
    const texts = row.filter(isText).map(squash)
    const first = texts[0] || ''
    if (NOTE_RX.test(first)) { closed = true; break }
    const nm = isText(row[h.item]) || typeof row[h.item] === 'number' ? String(row[h.item]).replace(/\s*\n\s*/g, '').trim() : ''
    const alt = h.alt != null && row[h.alt] != null ? String(row[h.alt]).trim() : ''
    if (texts.some((t) => TOTAL_RX.test(t))) { totals = amtCols.map((c) => toNumber(row[c])); closed = true; break }
    const ratio = toRatio(row[ratioCol])
    const amts = amtCols.map((c) => toNumber(row[c]))
    const label = nm || alt
    if (!label) continue
    if (ratio == null && amts.every((a) => a == null)) { skipped.push(label); continue }
    raw.push({ name: label, ratio, amts, forecast: h.date >= 0 ? toISO(row[h.date]) : null, dateText: h.date >= 0 && isText(row[h.date]) && !toISO(row[h.date]) ? row[h.date].trim() : '' })
  }
  // 沒寫 % 的整欄數字：出現大於 1 的就是「30 代表 30%」
  const plain = raw.filter((x) => x.ratio && !x.ratio.marked)
  const scale = plain.some((x) => x.ratio.v > 1) ? 100 : 1
  const head = grid.slice(start, h.r)
  const contract = findContract(head)
  // 金額欄分土建、機電時，用合計列（沒有合計就加總）當各自的合約金額
  const units = amtCols.map((c) => unitOf(h.head[c]))
  const byUnit = units.includes('土建') && units.includes('機電')
  amtCols.forEach((c, k) => {
    const sum = raw.reduce((s, x) => s + (x.amts[k] || 0), 0)
    // 合計不是 100%（預付款另計的 130%、每期估驗還沒滿的 77%）時，要除回 100% 才是合約金額
    const rsum = raw.reduce((s, x) => s + (x.ratio && x.amts[k] != null ? (x.ratio.marked ? x.ratio.v : x.ratio.v / scale) : 0), 0)
    const v = rsum > 0 && Math.abs(rsum - 1) > 0.0001 && sum ? sum / rsum : totals?.[k] ?? (sum || null)
    if (v == null) return
    if (byUnit && units[k] && contract[units[k]] == null) contract[units[k]] = Math.round(v * 100) / 100
    if (!byUnit && amtCols.length === 1 && contract.全 == null && !contract.土建 && !contract.機電) contract.全 = Math.round(v * 100) / 100
  })
  const base = byUnit ? contract.土建 : contract.全 ?? contract.土建 ?? contract.機電
  const k0 = byUnit ? units.indexOf('土建') : 0
  const seen = {}
  const rows = raw.map((x) => {
    let ratio = x.ratio ? (x.ratio.marked ? x.ratio.v : x.ratio.v / scale) : null
    const amt = x.amts[k0] ?? null
    if (base && amt) {
      const exact = amt / base
      if (ratio == null) ratio = exact
      else if (Math.abs(ratio * base - amt) > 1) {
        // 表上的比例只印到小數兩位時，用金額回推較準；差太多就保留比例並提醒
        if (Math.abs(ratio - exact) <= 0.000051) ratio = exact
        else warns.push(`「${x.name}」表上金額 ${Math.round(amt).toLocaleString('zh-TW')}，和比例算出來的 ${Math.round(ratio * base).toLocaleString('zh-TW')} 不同，已採用比例`)
      }
    }
    seen[x.name] = (seen[x.name] || 0) + 1
    const nm = seen[x.name] > 1 ? `${x.name}-${seen[x.name]}` : x.name
    if (nm !== x.name) warns.push(`有同名項目，已把後面那項改成「${nm}」`)
    return { name: nm, ratio: ratio == null ? null : Math.round(ratio * 1e8) / 1e8, amount: ratio == null ? amt : null, forecast: x.forecast, note: x.dateText ? `預計日期：${x.dateText}` : '' }
  })
  if (h.date >= 0 && /付款/.test(h.head[h.date]) && rows.some((x) => x.forecast)) warns.push(`比例表寫的是「${h.head[h.date]}」，已帶入預估請款日，請確認是不是同一天`)
  const titleText = [...head.flat().filter(isText).map(squash), squash(name)].join(' ')
  return { sheet: name, contract, shared: byUnit, unit: byUnit ? null : unitOf(h.head[ratioCol]) || nearUnit(head, name), pingzhuan: /平轉/.test(titleText),
    tax: taxHint([...grid.slice(start, h.body)]) || taxHint(grid.slice(h.body, end)), rows, skipped, warns, end: r,
    dateCol: h.date >= 0 ? h.head[h.date] : '', closed, head: h.head.join('|'), headText: head.flat().filter(isText).map(squash) }
}

// 一張工作表可能有好幾個比例表（上下排列），逐一讀出
export function parseGrid(grid, name = '') {
  const out = []
  let from = 0
  for (;;) {
    const h = findHeader(grid, from)
    if (!h) break
    const nx = findHeader(grid, h.body)
    const end = nx ? nx.r : grid.length
    const tagged = h.ratios.filter((c) => unitOf(h.head[c]))
    let last = h.body
    if (tagged.length > 1) {
      // 土建、機電各有自己的比例欄：拆成兩張表
      for (const c of tagged) {
        const u = unitOf(h.head[c])
        const own = h.amts.filter((a) => unitOf(h.head[a]) === u)
        const t = readTable(grid, h, from, end, c, own.length ? own : [], name)
        t.contract = { 全: t.contract[u] ?? t.contract.全 ?? null }; t.unit = u
        last = Math.max(last, t.end); if (t.rows.length) out.push(t)
      }
    } else {
      const amts = h.amts.filter((c) => unitOf(h.head[c]))
      const t = readTable(grid, h, from, end, h.ratios[0], amts.length > 1 ? amts : h.amts.slice(0, 1), name)
      last = t.end; if (t.rows.length) out.push(t)
    }
    if (!nx) break
    from = Math.max(last, h.body)
  }
  return out
}

// ---------- PDF 文字 → 格子 ----------
// 每列是 [{x0,x1,s}]。表頭找到後，數字放到最靠近的欄、文字歸到項目欄；換行的項目名稱併回最近的一列。
export function linesToGrid(lines) {
  const grid = []
  let head = null; let items = []; let orphans = []; let tableDone = true
  const flush = () => {
    for (const o of orphans) {
      const near = items.map((it) => [Math.abs(it.y - o.y), it]).sort((a, b) => a[0] - b[0])[0]
      if (near && near[0] <= o.h * 1.9) { const it = near[1]; it.parts.push(o) } else grid.push(o.row)
    }
    for (const it of items) if (it.parts.length > 1) it.row[it.col] = it.parts.sort((a, b) => a.y - b.y).map((p) => p.s).join('')
    items = []; orphans = []
  }
  for (let n = 0; n < lines.length; n++) {
    const ln = lines[n]
    const s = ln.cells.map((c) => c.s)
    if (findHeader([s], 0)) {
      flush()
      // 「付款金額」下面分土建、機電的雙層表頭：把下一行的土建、機電當成欄位，併進同一列表頭
      const nx = lines[n + 1]
      let cells = ln.cells
      if (nx && nx.y - ln.y <= ln.h * 3 && nx.cells.every((c) => unitOf(squash(c.s)) && squash(c.s).length <= 6)) {
        cells = [...cells.filter((c) => !AMT_RX.test(squash(c.s))), ...nx.cells].sort((a, b) => a.x0 - b.x0); n++
      }
      const names = cells.map((c) => c.s)
      head = { h: findHeader([names], 0), cells }; tableDone = false; grid.push(names); continue
    }
    const first = squash(s[0])
    if (!head || tableDone) { grid.push(s); continue }
    if (s.some((t) => TOTAL_RX.test(squash(t))) || NOTE_RX.test(first)) {
      flush(); tableDone = NOTE_RX.test(first)
      if (tableDone) { grid.push(s); continue }
    }
    const mid = (c) => (c.x0 + c.x1) / 2
    const rx = mid(head.cells[head.h.ratios[0]])
    const row = []; const text = []
    for (const c of ln.cells) {
      const numeric = toRatio(c.s) || toISO(c.s)
      const k = head.cells.map((x, i) => [Math.abs(mid(x) - mid(c)), i]).sort((a, b) => a[0] - b[0])[0][1]
      if (numeric && (c.x0 < head.cells[head.h.item].x0 || k !== head.h.item)) row[k === head.h.item ? 0 : k] = c.s
      else if (c.x0 > rx && k !== head.h.item) row[k] = (row[k] || '') + c.s
      else text.push(c.s)
    }
    const nm = text.join('')
    if (nm) row[head.h.item] = nm
    const full = Array.from({ length: head.cells.length }, (_, i) => row[i] ?? null)
    const hasNum = [...head.h.ratios, ...head.h.amts].some((c) => full[c] != null)
    const isTotal = TOTAL_RX.test(squash(nm))
    if (isTotal) { grid.push(full); tableDone = true; continue }
    if (hasNum) { const it = { y: ln.y, row: full, col: head.h.item, parts: nm ? [{ y: ln.y, s: nm }] : [] }; if (!nm) it.parts.push({ y: ln.y, s: '' }); items.push(it); grid.push(full) } else if (nm) orphans.push({ y: ln.y, h: ln.h, s: nm, row: full })
  }
  flush()
  return grid
}

// pdf.js 的文字片段 → 一行一行、一格一格
export function piecesToLines(pieces) {
  const ps = pieces.filter((p) => squash(p.s)).sort((a, b) => a.y - b.y || a.x0 - b.x0)
  const lines = []
  for (const p of ps) {
    const l = lines[lines.length - 1]
    if (l && Math.abs(l.y - p.y) <= Math.max(l.h, p.h) * 0.45) l.ps.push(p); else lines.push({ y: p.y, h: p.h, ps: [p] })
  }
  return lines.map((l) => {
    const cells = []
    for (const p of l.ps.sort((a, b) => a.x0 - b.x0)) {
      const c = cells[cells.length - 1]
      if (c && p.x0 - c.x1 < p.h * 0.3) { c.s += p.s; c.x1 = Math.max(c.x1, p.x1) } else cells.push({ x0: p.x0, x1: p.x1, s: p.s })
    }
    return { y: l.y, h: l.h, cells }
  })
}

// ---------- 從 Excel 複製貼上 ----------
export function pasteToGrid(text) {
  const rows = []; let row = []; let cell = ''; let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += ch } else if (ch === '"' && cell === '') q = true
    else if (ch === '\t') { row.push(cell); cell = '' } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' } else if (ch !== '\r') cell += ch
  }
  row.push(cell); rows.push(row)
  return rows.map((r) => r.map((v) => (v.trim() === '' ? null : v.trim())))
}
export function parsePaste(text) {
  const grid = pasteToGrid(text)
  const t = parseGrid(grid, '貼上的內容')
  if (t.length) return t
  // 沒有表頭：最長的文字當名稱、有 % 或 0～1 之間的數字當比例、大數字當金額
  const body = grid.map((r) => {
    const txt = r.filter((v) => v && toRatio(v) == null && !toISO(v)).sort((a, b) => b.length - a.length)[0] || null
    const pct = r.find((v) => v && /[%％]$/.test(v)) || r.find((v) => { const n = toNumber(v); return n != null && n > 0 && n < 1 }) || null
    const amt = r.find((v) => { const n = toNumber(v); return n != null && n >= 1000 }) || null
    return [txt, pct, amt, r.find((v) => toISO(v)) || null]
  })
  return parseGrid([['項目', '比例', '金額', '日期'], ...body], '貼上的內容')
}
