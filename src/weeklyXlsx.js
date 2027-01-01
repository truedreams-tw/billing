import { origDue, dueDate, isOpenAR, isPaidUp, isDeduct, openAmount, withBill } from './rules.js'

// 週表 Excel：版面照人工維護的「個案請款進度明細表(新).xlsx」的「總表 (週)」「總表 (週) (機電)」兩張
// （欄寬、列高、標楷體、框線、底色、A3 橫式列印、頁首都相同），數字用系統資料
const COLS = ['項次', '案別', '契約金額', '變更後金額', '已領工程款', '請款中工程款', '請款\n日期', '請款項目',
  '預定\n收款日期', '實際\n收款日期', '本期\n收款金額', '本期\n收款項目', '票期', '累計\n請款比例', '累計\n付款比例', '未領工程款金額']
const LAYOUT = {
  土建: { sheet: '總表 (週)', title: '土建工程業主計價表', zoom: 85, titleH: 31.9, headSize: 13,
    wid: [9.5, 36.25, 25.625, 23.125, 21.75, 25.75, 17.625, 55.75, 17.125, 20.25, 28.5, 55.75, 17, 14, 19.25, 21.125] },
  機電: { sheet: '總表 (週) (機電)', title: '機電工程業主計價表', zoom: 80, titleH: 29.25, headSize: 16,
    wid: [8.75, 30.125, 27.625, 22.75, 22.75, 20.75, 16.875, 54.125, 20.125, 20.875, 20.75, 55.75, 16.25, 11.25, 14.5, 20.625] },
}
const KAI = '標楷體'
const RED = { argb: 'FFFF0000' }
const roc = (d) => (d ? `${Number(d.slice(0, 4)) - 1911}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '')
const md = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`
const xdate = (d) => (d ? new Date(`${d}T00:00:00Z`) : null)
const MONEY = '"$"#,##0_);[Red]\\("$"#,##0\\)'
const ROCFMT = '[$-404]e/m/d;@'
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const box = (l, r, t, b) => ({ left: { style: l }, right: { style: r }, top: { style: t }, bottom: { style: b } })
// 估計文字會折成幾行（全形算 2、半形算 1；13 級標楷體每一欄寬單位約放 0.83 個半形字）
const lines = (text, wid) => String(text || '').split('\n').reduce((n, t) => {
  const w = [...t].reduce((k, ch) => k + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0)
  return n + Math.max(1, Math.ceil(w / Math.floor(wid * 0.83)))
}, 0)
// 逾期未收的註解框（原檔在「預定收款日期」右邊，直接顯示也會印出來）：蓋在這一列空著的「實際收款日期、本期收款金額」上
// 粗體 11 級字，一行高 15pt、全形字寬約 15px；預設字型新細明體 12，一個欄寬單位 8px
const noteSize = (text, wid) => {
  const px = (wid[9] + wid[10]) * 8 - 24
  const n = text.split('\n').reduce((k, t) => k + Math.max(1, Math.ceil([...t].reduce((w, ch) => w + (ch.charCodeAt(0) > 0xff ? 15 : 7.5), 0) / (px - 16))), 0)
  return n * 15 + 12
}
const isSelf = (cat) => /自建/.test(cat || '')
// 週表列出：算營業額的區塊，加上自建案、修繕（區塊本身有計，但總覽營業額另計）
const inSheet = (i) => !i.pz_shadow && (i.counts_revenue || (/自建|修繕/.test(i.category || '') && i.block_counts_revenue))

// 每個算營業額的區塊一列合約；有請款中或本週收款時，一批一列。
// 自建案的結構體、裝修合併成一列；修繕沒有合約金額，一筆修繕一列（只列請款中或本週收款的）
// 票期：支票顯示到期日（民國），匯款顯示「匯款」，沒記錄留空
const payTerm = (rs) => {
  const dues = [...new Set(rs.filter((r) => r.pay_method === '支票' && r.due_date).map((r) => r.due_date))].sort()
  if (dues.length === 1) return xdate(dues[0])
  if (dues.length) return dues.map(roc).join('、')
  return rs.length && rs.every((r) => r.pay_method === '匯款') ? '匯款' : ''
}
function contractRows(items0, receipts, unit, mon, sun, asOf) {
  // 明細只列週表勾選的案件；下方統計照全部
  const its = items0.filter((i) => i.unit === unit && inSheet(i) && !i.closed && i.in_weekly !== false)
  const blocks = new Map()
  const seen = new Set()
  for (const i of its) {
    const repair = /修繕/.test(i.category || '')
    const key = repair ? `r${i.id}` : isSelf(i.category) ? `s${i.case_id}` : i.block_id
    if (blocks.has(key) && !seen.has(i.block_id)) blocks.get(key).contract += Number(i.contract_amount || 0)
    seen.add(i.block_id)
    if (!blocks.has(key)) blocks.set(key, { id: key, repair, case_id: i.case_id, case_sort: i.case_sort ?? 999, case_name: i.case_name, title: repair ? i.name : i.block_title, kind: isSelf(i.category) ? '主約' : i.block_kind, contract: Number((repair ? i.invoice_amount : i.contract_amount) || 0), category: i.category, closed: i.closed, items: [] })
    blocks.get(key).items.push(i)
  }
  const rec = new Map()
  for (const r of receipts) { if (!rec.has(r.item_id)) rec.set(r.item_id, []); rec.get(r.item_id).push(r) }
  const isPending = (i) => !i.excluded && i.bill_date && !isPaidUp(i) // 含還沒沖抵的追減（負數）
  const inWeek = (i) => (rec.get(i.id) || []).filter((r) => r.receipt_date >= mon && r.receipt_date <= sun)
  const list = [...blocks.values()].filter((b) => (b.repair ? b.items.some((i) => isPending(i) || inWeek(i).length) : b.contract || b.items.some((i) => i.bill_date)))
  // 同案同類區塊數，用來決定名稱是否要加區塊名
  const cnt = {}
  for (const b of list) cnt[`${b.case_id}|${b.kind}`] = (cnt[`${b.case_id}|${b.kind}`] || 0) + 1
  const out = []
  const used = new Map()
  for (const b of list) {
    const sameCase = list.filter((x) => x.case_id === b.case_id)
    const changed = sameCase.filter((x) => x.kind === '主約' || x.kind === '追加減').reduce((s, x) => s + x.contract, 0)
    const hasAdj = sameCase.some((x) => x.kind === '追加減')
    // 案別：主約只寫案名；同案有好幾張主約時加（名稱），其他區塊加「-名稱」。平轉是機電唯一的合約，也只寫案名
    let name = b.case_name
    const solo = b.kind === '平轉' && !sameCase.some((x) => x.kind === '主約')
    if (b.repair) name += `-${b.title}`
    else if (b.kind === '追加減') name += '追加減'
    else if (!solo && (b.kind !== '主約' || cnt[`${b.case_id}|${b.kind}`] > 1)) {
      let tt = b.title.replace(/工程付款比例表|付款比例表|付款期款表/g, '').replace(/[「」]/g, '')
      const par = tt.match(/[(（]([^()（）]+)[)）]\s*$/)
      if (tt.length > 12 && par) tt = par[1]
      name += b.kind === '主約' ? (tt && `(${tt})`) : `-${tt || b.kind}`
    }
    if (used.has(name)) name += `(${(used.get(name) || 1) + 1})`
    used.set(name, (used.get(name) || 0) + 1)
    const received = b.items.reduce((s, i) => s + Number(i.received || 0), 0)
    const billed = b.items.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
    const self = isSelf(b.category) || b.repair // 自建、修繕不列比例與未領
    const base = {
      name, contract: b.contract, changed: hasAdj && (b.kind === '主約' || b.kind === '追加減') ? changed : b.contract, received,
      billPct: self || !b.contract ? '-' : billed / b.contract, payPct: self || !b.contract ? '-' : received / b.contract,
      left: self || !b.contract ? '-' : b.contract - received, self,
    }
    // 請款中：已請款、還沒收齊，依請款日分批
    const open = b.items.filter(isPending)
    const byBill = new Map()
    for (const i of open) { if (!byBill.has(i.bill_date)) byBill.set(i.bill_date, []); byBill.get(i.bill_date).push(i) }
    // 本週收款：依收款日分批
    const wk = b.items.flatMap((i) => inWeek(i).map((r) => ({ ...r, item: i })))
    const byRec = new Map()
    for (const r of wk) { if (!byRec.has(r.receipt_date)) byRec.set(r.receipt_date, []); byRec.get(r.receipt_date).push(r) }
    const sub = []
    for (const [d, rs] of [...byRec].sort()) sub.push({ recDate: d, recAmt: rs.reduce((s, r) => s + Number(r.amount), 0), recItems: [...new Set(rs.map((r) => r.item.name))].join('、'), recTerm: payTerm(rs) })
    for (const [d, is] of [...byBill].sort()) {
      const last = (f) => is.map(f).filter(Boolean).sort().pop() || ''
      const orig = last(origDue); const exp = last(dueDate) // 黃底看原預定；日期欄寫最新預計
      const late = !!orig && orig < asOf && !is.every(isDeduct) // 只有追減的不算逾期
      const why = [...new Set(is.map((i) => i.receipt_reason).filter(Boolean))].join('、')
      const note = late && (exp > orig || why) ? `原定 ${roc(orig)}，${exp > orig ? `延至 ${roc(exp)}` : '新日期未定'}${why ? `\n${why}` : ''}` : ''
      sub.push({
        pending: is.reduce((s, i) => s + openAmount(i), 0),
        billDate: d, billItems: is.map((i) => i.name).join('、'), expDate: exp, late, note, newBill: d >= mon && d <= sun,
      })
    }
    if (!sub.length) sub.push({})
    for (const s of sub) out.push({ ...base, pending: 0, ...s, case_id: b.case_id, case_sort: b.case_sort })
  }
  return out
}

export const WEEKLY_SHEETS = Object.values(LAYOUT).map((l) => l.sheet)

// 把土建、機電兩張週表加進活頁簿；傳回註解框的位置，存檔時交給 finish
export function addWeekly(wb, { items: items0, receipts: rec0, adj = [], targets, basis, mon, sun, today }) {
  // 以統計週最後一天為基準：之後的請款、收款都不算（看過去的週表時數字才對）
  const receipts = rec0.filter((r) => r.receipt_date <= sun)
  const got = {}
  for (const r of receipts) got[r.item_id] = (got[r.item_id] || 0) + Number(r.amount)
  const items = withBill(items0.map((i) => (i.bill_date && i.bill_date > sun
    ? { ...i, bill_date: null, invoice_date: null, invoice_amount: null, received: 0 }
    : { ...i, received: got[i.id] || 0 })))
  const yellow = solid('FFFFFF00'); const headFill = solid('FFBFBFBF'); const grey = solid('FFD9D9D9')
  const asOf = today < sun ? today : sun // 逾期以統計週最後一天判斷，本週則看今天
  const ym = mon.slice(0, 7)
  const m = Number(ym.slice(5, 7))
  const yr = ym.slice(0, 4)
  const notes = {} // 工作表編號 → 註解框
  const revDate = (i) => (basis === '發票日期' ? i.invoice_date || i.bill_date : i.bill_date)

  for (const unit of ['土建', '機電']) {
    const L = LAYOUT[unit]
    const ws = wb.addWorksheet(L.sheet, {
      views: [{ state: 'frozen', ySplit: 2, zoomScale: L.zoom, zoomScaleNormal: L.zoom }],
      properties: { defaultRowHeight: 16.5 },
      pageSetup: { paperSize: 8, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
        printTitlesRow: '1:2', margins: { left: 0, right: 0, top: 0, bottom: 0, header: 0, footer: 0 } },
      headerFooter: { oddHeader: `&C&"微軟正黑體,標準"&16${L.title}&R&"微軟正黑體,標準"&10製表:&D` },
    })
    ws.columns = L.wid.map((width) => ({ width })) // 原檔 E 欄「履約保證金」是隱藏的空白欄，手機預覽會露出來，所以不放
    ws.getRow(1).height = L.titleH
    const a1 = ws.getCell('A1')
    a1.value = `統計日期區間 ${md(mon)}~${md(sun)}`
    a1.font = { name: KAI, size: 18, bold: true }
    a1.alignment = { horizontal: 'left', vertical: 'middle' }
    const hr = ws.getRow(2)
    hr.height = 35.25
    COLS.forEach((t, k) => {
      const c = hr.getCell(k + 1)
      c.value = t; c.font = { name: KAI, size: k < 2 ? L.headSize : 13 }; c.fill = headFill
      c.border = box(k ? 'thin' : 'medium', k === 15 ? 'medium' : 'thin', 'medium', 'thin')
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: t.includes('\n') }
    })
    const rows = contractRows(items, receipts, unit, mon, sun, asOf)
    // 照週表頁設定的案件順序（一般在前、自建與修繕在後）
    rows.sort((a, b) => a.case_sort - b.case_sort)
    rows.forEach((r, k) => {
      const recItems = r.recItems || ''
      const row = ws.addRow([k + 1, r.name, r.contract, r.changed, r.received, r.pending || 0, xdate(r.billDate), r.billItems || null, xdate(r.expDate),
        xdate(r.recDate), r.recAmt ?? null, recItems || null, r.recTerm || null, r.billPct, r.payPct, r.left])
      row.height = 17.25 * Math.max(1, lines(r.name, L.wid[1]), lines(r.billItems, L.wid[7]), lines(recItems, L.wid[11]))
      if (r.note) {
        row.height = Math.max(row.height, noteSize(r.note, L.wid))
        row.getCell(9).note = { texts: [{ text: r.note, font: { name: '細明體', family: 3, charset: 136, size: 11, bold: true, color: { indexed: 81 } } }] }
        ;(notes[ws.id] ||= []).push({ row: row.number, height: row.height, wid: L.wid })
      }
      const last = k === rows.length - 1
      const hot = r.newBill || !!r.recDate // 本週請款或收款：整列粗體，該段日期、項目轉紅字
      for (let col = 1; col <= 16; col++) {
        const c = row.getCell(col)
        const red = (r.newBill && col >= 7 && col <= 9) || (r.recDate && col >= 10 && col <= 13)
        c.font = { name: KAI, size: 13, ...(hot ? { bold: true } : {}), ...(red ? { color: RED } : {}) }
        c.border = box(col === 1 ? 'medium' : 'thin', col === 16 ? 'medium' : 'thin', 'thin', last ? 'medium' : 'thin')
        c.alignment = {
          vertical: 'middle', wrapText: [1, 2, 7, 8, 9, 10, 12, 13, 14, 15].includes(col),
          horizontal: [2, 8, 12].includes(col) ? 'left' : [1, 7, 9, 10, 13, 14, 15].includes(col) ? 'center' : 'right',
        }
        if ([3, 4, 5, 6, 11].includes(col)) c.numFmt = MONEY
        if (col === 16) c.numFmt = '"$"#,##0'
        if ([7, 9, 10, 13].includes(col)) c.numFmt = ROCFMT
        if (col === 14 || col === 15) c.numFmt = '0.00%'
        if (c.numFmt && c.value != null && typeof c.value !== 'string') c.alignment = { ...c.alignment, wrapText: false, shrinkToFit: true } // 數字、日期放不下會變成 ####，改成自動縮小字型
        if (col === 6 || col === 11) c.fill = grey
        if (r.late && (col === 2 || col === 9)) c.fill = yellow
      }
    })
    ws.autoFilter = `A2:P${rows.length + 2}`
    // 下方統計區（只算這張表的土建或機電）
    const uItems = items.filter((i) => i.unit === unit && !i.pz_shadow && (i.counts_revenue || (isSelf(i.category) && i.block_counts_revenue)))
    const uIds = new Set(uItems.map((i) => i.id))
    const uRec = receipts.filter((r) => uIds.has(r.item_id))
    const part = (self) => {
      const its = uItems.filter((i) => isSelf(i.category) === self)
      const ids = new Set(its.map((i) => i.id))
      const rs = uRec.filter((r) => ids.has(r.item_id))
      const sumR = (f) => rs.filter(f).reduce((s, r) => s + Number(r.amount), 0)
      const adjs = adj.filter((a) => a.unit === unit && !a.pz_shadow && (a.counts_revenue || (isSelf(a.category) && a.block_counts_revenue)) && isSelf(a.category) === self && a.bill_date <= sun)
      const sumB = (f) => [...its, ...adjs].filter((i) => revDate(i) && f(revDate(i))).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
      const lastWeek = sumR((r) => r.receipt_date >= mon && r.receipt_date <= sun)
      const monthRec = sumR((r) => r.receipt_date.startsWith(ym) && r.receipt_date <= sun)
      // 當月還會收的：最新預計收款日在當月、還沒過期。已過期又沒有新日期的不算進預估
      const owe = (f) => its.filter((i) => isOpenAR(i) && f(i))
        .reduce((s, i) => s + openAmount(i), 0)
      const expMonth = owe((i) => dueDate(i)?.startsWith(ym) && dueDate(i) >= asOf)
      return {
        lastWeek, monthRec, estMonth: monthRec + expMonth, yearRec: sumR((r) => r.receipt_date.startsWith(yr) && r.receipt_date <= sun),
        monthBill: sumB((d) => d.startsWith(ym)), yearBill: sumB((d) => d.startsWith(yr) && d <= sun),
      }
    }
    const n = part(false); const s = part(true)
    const tgt = targets.filter((t) => t.unit === unit && t.ym === ym).reduce((a, t) => a + Number(t.target || 0), 0)
    const tgtYtd = targets.filter((t) => t.unit === unit && t.ym.startsWith(yr) && t.ym <= ym).reduce((a, t) => a + Number(t.target || 0), 0)
    const tgtYear = targets.filter((t) => t.unit === unit && t.ym.startsWith(yr)).reduce((a, t) => a + Number(t.target || 0), 0)
    const top = rows.length + 5 // 明細後空兩列
    const heights = [30.4, 30.4, 30.4, 30.4, 32.45, 30.4, 32.85, 32.85, 32.85]
    ws.getRow(top - 2).height = 17.65; ws.getRow(top - 1).height = 17.25
    heights.forEach((h, k) => { ws.getRow(top + k).height = h })
    const thin4 = box('thin', 'thin', 'thin', 'thin')
    const put = (col, k, v, { fmt = MONEY, h = 'left', red = false, border = thin4 } = {}) => {
      const c = ws.getCell(`${col}${top + k}`)
      c.value = v; c.numFmt = fmt; c.font = { name: KAI, size: 12, bold: true, ...(red ? { color: RED } : {}) }
      c.alignment = { horizontal: h, vertical: 'middle', wrapText: typeof v === 'string' && v.includes('\n'), shrinkToFit: typeof v === 'number' }
      if (border) c.border = border
      return c
    }
    const num = { h: 'right' }; const rate = { h: 'right', fmt: '0%' }
    const under = { bottom: { style: 'thin' } }
    ws.mergeCells(`B${top}:F${top}`); put('B', 0, '非自建案', { h: 'center', border: under })
    ws.mergeCells(`J${top}:K${top}`); put('J', 0, '自建案', { h: 'center', border: under })
    const left = [['上週收款', n.lastWeek], [`${m}月收款(當月)`, n.monthRec], [`預估${m}月收款`, n.estMonth], ['至目前年度累積收款', n.yearRec]]
    left.forEach(([t, v], k) => { put('B', k + 1, t); put('C', k + 1, v, num); put('D', k + 1, null) })
    put('E', 1, `${m}月請款`); put('F', 1, n.monthBill, num)
    put('E', 2, `${m}月目標營業額`); put('F', 2, tgt || '未設定', num)
    put('E', 3, '月達成率'); put('F', 3, tgt ? n.monthBill / tgt : '-', rate)
    put('E', 4, '累積已請款金額\n(營業額)'); put('F', 4, n.yearBill, num)
    // 自建案請款與收款同額時只寫一個數字（原檔做法）；不同額才兩個都寫
    const both = (b, r) => (Math.abs(b - r) < 1 ? b : `$${Math.round(b).toLocaleString('en-US')} / $${Math.round(r).toLocaleString('en-US')}`)
    put('J', 1, `${m}月請/收款`); put('K', 1, both(s.monthBill, s.monthRec), num)
    put('J', 2, '累積請/收款金額'); put('K', 2, both(s.yearBill, s.yearRec), num)
    ws.getCell(`B${top + 6}`).fill = yellow
    put('C', 6, '黃底色表示已逾預定收款日期，但尚未收款之項目', { border: null }).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }
    const yi = tgtYear ? `(${Number((tgtYear / 1e8).toFixed(2))}億)` : ''
    put('E', 6, `年度目標${yi}\n達成率`, { red: true }); put('F', 6, tgtYear ? n.yearBill / tgtYear : '-', { ...rate, red: true })
    put('E', 7, '累計目標應達成率\n(至當月底)', { red: true }); put('F', 7, tgtYear ? tgtYtd / tgtYear : '-', { ...rate, red: true })
    put('E', 8, '累計目標營業額\n(至當月底)', { red: true }); put('F', 8, tgtYtd || '未設定', { ...num, red: true })
    ws.pageSetup.printArea = `A$1:P$${top + 8}`
  }
  return notes
}

// 測試用時可傳入 ExcelJS
export async function weeklyBuffer(args, ExcelJS) {
  if (!ExcelJS) ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const notes = addWeekly(wb, args)
  return finish(await wb.xlsx.writeBuffer(), notes)
}

// 活頁簿預設字型改成跟原檔一樣的新細明體 12：Excel 用預設字型換算欄寬，不改的話每一欄都會變窄。ExcelJS 不能設，存檔後直接補
// 註解框也是：ExcelJS 的註解預設隱藏、大小固定，這裡改成一直顯示，並依文字和列高排好位置
const noteVml = (id, list) => `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${id}"/></o:shapelayout>
<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>
${list.map(({ row, height, wid }, k) => `<v:shape id="_x0000_s${id * 1024 + k + 1}" type="#_x0000_t202" style="position:absolute;z-index:${k + 1};visibility:visible;mso-wrap-style:tight" fillcolor="#ffffe1" o:insetmode="auto">
<v:fill color2="#ffffe1"/><v:shadow color="none [81]" obscured="t"/><v:path o:connecttype="none"/>
<v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>
<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>9, 10, ${row - 1}, 2, 10, ${Math.floor(wid[10] * 8) - 10}, ${row - 1}, ${Math.floor(height * 96 / 72) - 2}</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${row - 1}</x:Row><x:Column>8</x:Column><x:Visible/></x:ClientData></v:shape>`).join('\n')}
</xml>`
export async function finish(buf, notes) {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(buf)
  const st = await zip.file('xl/styles.xml').async('string')
  zip.file('xl/styles.xml', st.replace(/<font>.*?<\/font>/s, '<font><sz val="12"/><color theme="1"/><name val="新細明體"/><family val="1"/><charset val="136"/></font>'))
  for (const [id, list] of Object.entries(notes)) {
    zip.file(`xl/drawings/vmlDrawing${id}.vml`, noteVml(Number(id), list))
    // ExcelJS 會漏寫 cellComments（它把 asDisplayed 拼錯），列印才看得到註解框，所以在這裡補
    const p = `xl/worksheets/sheet${id}.xml`
    zip.file(p, (await zip.file(p).async('string')).replace('<pageSetup ', '<pageSetup cellComments="asDisplayed" '))
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

export async function buildWeeklyXlsx(args) {
  const { mon, sun } = args
  const buf = await weeklyBuffer(args)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `週表_${Number(mon.slice(0, 4)) - 1911}.${Number(mon.slice(5, 7))}.${Number(mon.slice(8, 10))}-${Number(sun.slice(5, 7))}.${Number(sun.slice(8, 10))}.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
