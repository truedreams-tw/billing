// 週表 Excel：照原 Google 試算表「週表_115.11.9-11.15」的欄位與排版，土建、機電各一張
const COLS = ['項次', '案別', '契約金額', '變更後金額', '履約保證金', '已領工程款', '請款中工程款', '請款\n日期', '請款項目',
  '預定\n收款日期', '實際\n收款日期', '本期\n收款金額', '本期\n收款項目', '票期', '累計\n請款比例', '累計\n付款比例', '未領工程款金額']
const WID = [5, 22, 15, 15, 11, 15, 14, 10, 30, 10, 10, 14, 24, 8, 9, 9, 15]
const roc = (d) => (d ? `${Number(d.slice(0, 4)) - 1911}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '')
const md = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`
const MONEY = '"$"#,##0;("$"#,##0)'
const isSelf = (cat) => /自建/.test(cat || '')
// 週表列出：算營業額的區塊，加上自建案、修繕（區塊本身有計，但總覽營業額另計）
const inSheet = (i) => !i.pz_shadow && (i.counts_revenue || (/自建|修繕/.test(i.category || '') && i.block_counts_revenue))

// 每個算營業額的區塊一列合約；有請款中或本週收款時，每一批再多一列
// 票期：支票顯示到期日（民國），匯款顯示「匯款」，沒記錄留空
const payTerm = (rs) => {
  const dues = [...new Set(rs.filter((r) => r.pay_method === '支票' && r.due_date).map((r) => r.due_date))].sort().map(roc)
  if (dues.length) return dues.join('、')
  return rs.length && rs.every((r) => r.pay_method === '匯款') ? '匯款' : ''
}
function contractRows(items0, receipts, unit, mon, sun, today) {
  // 明細只列週表勾選的案件；下方統計照全部
  const its = items0.filter((i) => i.unit === unit && inSheet(i) && !i.closed && i.in_weekly !== false)
  const blocks = new Map()
  for (const i of its) {
    if (!blocks.has(i.block_id)) blocks.set(i.block_id, { id: i.block_id, case_id: i.case_id, case_sort: i.case_sort ?? 999, case_name: i.case_name, title: i.block_title, kind: i.block_kind, contract: Number(i.contract_amount || 0), category: i.category, closed: i.closed, items: [] })
    blocks.get(i.block_id).items.push(i)
  }
  const rec = new Map()
  for (const r of receipts) { if (!rec.has(r.item_id)) rec.set(r.item_id, []); rec.get(r.item_id).push(r) }
  const list = [...blocks.values()].filter((b) => b.contract || b.items.some((i) => i.bill_date))
  // 同案同類區塊數，用來決定名稱是否要加區塊名
  const cnt = {}
  for (const b of list) cnt[`${b.case_id}|${b.kind}`] = (cnt[`${b.case_id}|${b.kind}`] || 0) + 1
  const out = []
  const used = new Map()
  for (const b of list) {
    const sameCase = list.filter((x) => x.case_id === b.case_id)
    const changed = sameCase.filter((x) => x.kind === '主約' || x.kind === '追加減').reduce((s, x) => s + x.contract, 0)
    const hasAdj = sameCase.some((x) => x.kind === '追加減')
    let name = b.case_name
    if (b.kind === '追加減') name += '追加減'
    else if (b.kind !== '主約' || cnt[`${b.case_id}|${b.kind}`] > 1) {
      let tt = b.title.replace(/工程付款比例表|付款比例表|付款期款表/g, '')
      const par = tt.match(/[(（]([^()（）]+)[)）]\s*$/)
      if (tt.length > 12 && par) tt = par[1]
      name += `-${tt || b.kind}`
    }
    if (used.has(name)) name += `(${(used.get(name) || 1) + 1})`
    used.set(name, (used.get(name) || 0) + 1)
    const received = b.items.reduce((s, i) => s + Number(i.received || 0), 0)
    const billed = b.items.filter((i) => i.bill_date).reduce((s, i) => s + Number(i.invoice_amount || 0), 0)
    const self = isSelf(b.category)
    const base = {
      name, contract: b.contract, changed: hasAdj && (b.kind === '主約' || b.kind === '追加減') ? changed : b.contract, received,
      billPct: self || !b.contract ? '-' : billed / b.contract, payPct: self || !b.contract ? '-' : received / b.contract,
      left: self ? '-' : b.contract - received, self,
    }
    // 請款中：已請款、還沒收齊，依請款日分批
    const open = b.items.filter((i) => !i.excluded && i.bill_date && Number(i.received || 0) < Number(i.invoice_amount || 0) - 1)
    const byBill = new Map()
    for (const i of open) { if (!byBill.has(i.bill_date)) byBill.set(i.bill_date, []); byBill.get(i.bill_date).push(i) }
    // 本週收款：依收款日分批
    const wk = b.items.flatMap((i) => (rec.get(i.id) || []).filter((r) => r.receipt_date >= mon && r.receipt_date <= sun).map((r) => ({ ...r, item: i })))
    const byRec = new Map()
    for (const r of wk) { if (!byRec.has(r.receipt_date)) byRec.set(r.receipt_date, []); byRec.get(r.receipt_date).push(r) }
    const sub = []
    for (const [d, rs] of [...byRec].sort()) sub.push({ recDate: d, recAmt: rs.reduce((s, r) => s + Number(r.amount), 0), recItems: [...new Set(rs.map((r) => r.item.name))].join('、'), recTerm: payTerm(rs) })
    for (const [d, is] of [...byBill].sort()) {
      const exp = is.map((i) => i.expected_receipt_date).filter(Boolean).sort().pop() || ''
      sub.push({
        pending: is.reduce((s, i) => s + Number(i.invoice_amount || 0) - Number(i.received || 0), 0),
        billDate: d, billItems: is.map((i) => i.name).join('、'), expDate: exp, late: exp && exp < today,
      })
    }
    if (!sub.length) sub.push({})
    for (const s of sub) out.push({ ...base, pending: 0, ...s, case_id: b.case_id, case_sort: b.case_sort, self })
  }
  return out
}

export async function weeklyBuffer({ items: items0, receipts: rec0, adj = [], targets, basis, mon, sun, today }, ExcelJS) {
  if (!ExcelJS) ExcelJS = (await import('exceljs')).default
  // 以統計週最後一天為基準：之後的請款、收款都不算（看過去的週表時數字才對）
  const receipts = rec0.filter((r) => r.receipt_date <= sun)
  const got = {}
  for (const r of receipts) got[r.item_id] = (got[r.item_id] || 0) + Number(r.amount)
  const items = items0.map((i) => (i.bill_date && i.bill_date > sun
    ? { ...i, bill_date: null, invoice_date: null, invoice_amount: null, received: 0 }
    : { ...i, received: got[i.id] || 0 }))
  const wb = new ExcelJS.Workbook()
  const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } }
  const border = { top: thin, left: thin, bottom: thin, right: thin }
  const yellow = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }
  const headFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } }
  const ym = mon.slice(0, 7)
  const m = Number(ym.slice(5, 7))
  const yr = ym.slice(0, 4)
  const byId = Object.fromEntries(items.map((i) => [i.id, i]))
  const revDate = (i) => (basis === '發票日期' ? i.invoice_date || i.bill_date : i.bill_date)

  for (const unit of ['土建', '機電']) {
    const ws = wb.addWorksheet(unit, { views: [{ state: 'frozen', ySplit: 2 }] })
    ws.columns = WID.map((w) => ({ width: w }))
    ws.getCell('A1').value = `統計日期區間 ${md(mon)}~${md(sun)}`
    ws.getCell('Q1').value = `製表：${roc(today)}`
    ws.getCell('A1').font = { bold: true, size: 12 }
    const hr = ws.getRow(2)
    COLS.forEach((t, k) => {
      const c = hr.getCell(k + 1); c.value = t; c.font = { bold: true }; c.fill = headFill; c.border = border
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    })
    hr.height = 32
    const rows = contractRows(items, receipts, unit, mon, sun, today)
    // 一般案在前、自建案在後，同類照週表頁設定的案件順序
    rows.sort((a, b) => Number(a.self) - Number(b.self) || a.case_sort - b.case_sort)
    rows.forEach((r, k) => {
      const row = ws.addRow([k + 1, r.name, r.contract, r.changed, '', r.received, r.pending || 0, roc(r.billDate), r.billItems || '', roc(r.expDate),
        roc(r.recDate), r.recAmt ?? '', r.recItems || '', r.recTerm || '', r.billPct, r.payPct, r.left])
      row.eachCell({ includeEmpty: true }, (c, col) => {
        c.border = border
        c.alignment = { vertical: 'middle', wrapText: col === 9 || col === 13, horizontal: [1, 8, 10, 11, 14].includes(col) ? 'center' : [15, 16].includes(col) ? 'right' : undefined }
        if ([3, 4, 5, 6, 7, 12, 17].includes(col)) c.numFmt = MONEY
        if ([15, 16].includes(col) && typeof c.value === 'number') c.numFmt = '0.00%'
        if (r.late) c.fill = yellow
      })
    })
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
      const expMonth = its.filter((i) => !i.excluded && i.bill_date && i.expected_receipt_date?.startsWith(ym) && Number(i.received || 0) < Number(i.invoice_amount || 0) - 1)
        .reduce((s, i) => s + Number(i.invoice_amount || 0) - Number(i.received || 0), 0)
      return {
        lastWeek, monthRec, estMonth: monthRec + expMonth, yearRec: sumR((r) => r.receipt_date.startsWith(yr) && r.receipt_date <= sun),
        monthBill: sumB((d) => d.startsWith(ym)), yearBill: sumB((d) => d.startsWith(yr) && d <= sun),
      }
    }
    const n = part(false); const s = part(true)
    const tgt = targets.filter((t) => t.unit === unit && t.ym === ym).reduce((a, t) => a + Number(t.target || 0), 0)
    const tgtYtd = targets.filter((t) => t.unit === unit && t.ym.startsWith(yr) && t.ym <= ym).reduce((a, t) => a + Number(t.target || 0), 0)
    ws.addRow([]); ws.addRow([])
    const put = (vals) => {
      const row = ws.addRow(vals)
      row.eachCell((c) => { if (typeof c.value === 'number') c.numFmt = c.value <= 5 && c.value >= 0 && !Number.isInteger(c.value) ? '0%' : MONEY })
      return row
    }
    const t = put(['', '非自建案', '', '', '', '', '', '', '', '', '自建案'])
    t.getCell(2).font = { bold: true }; t.getCell(11).font = { bold: true }
    put(['', '上週收款', n.lastWeek, '', '', `${m}月請款`, n.monthBill, '', '', '', `${m}月請/收款`, s.monthBill, s.monthRec])
    put(['', `${m}月收款(當月)`, n.monthRec, '', '', `${m}月目標營業額`, tgt || '未設定', '', '', '', '累積請/收款金額', s.yearBill, s.yearRec])
    put(['', `預估${m}月收款`, n.estMonth, '', '', '月達成率', tgt ? n.monthBill / tgt : '-'])
    put(['', '至目前年度累積收款', n.yearRec, '', '', '累積已請款金額\n(營業額)', n.yearBill])
    put(['', '', '', '', '', '累計目標營業額\n(至當月底)', tgtYtd || '未設定'])
    put(['', '', '', '', '', '累計目標應達成率\n(至當月底)', tgtYtd ? n.yearBill / tgtYtd : '-'])
    ws.addRow([])
    const note = ws.addRow(['', '', '黃底色表示已逾預定收款日期，但尚未收款之項目'])
    note.getCell(3).fill = yellow
    ws.addRow(['', '', `請款金額依${basis}歸月；平轉案只計營業額採用的那一組。`])
  }
  return wb.xlsx.writeBuffer()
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
