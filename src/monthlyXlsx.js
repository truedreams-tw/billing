// 月報 Excel：版面照原「每月明細表」（左邊當月請款、右邊當月收款、下方累積營業額與目標），
// 每個工作表另放兩張 Excel 原生折線圖（每月請款、每月收款，今年 vs 去年），資料在 S～W 欄，可再編輯
import ExcelJS from 'exceljs'
import JSZip from 'jszip'

const rocY = (y) => Number(y) - 1911
const roc = (d) => (d ? `${rocY(d.slice(0, 4))}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '')
const MONEY = '#,##0;(#,##0)'
const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } }
const border = { top: thin, left: thin, bottom: thin, right: thin }
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const HEAD = fill('FFD9E1F2'); const GREEN = fill('FFC6EFCE'); const ORANGE = fill('FFFCE4D6')
const CHART_TOP = 2; const CHART_BOTTOM = 21 // 圖表放在第 3～21 列
const DATA_COL = 19 // S 欄起放圖表資料

function sheetFor(wb, r) {
  const ws = wb.addWorksheet(r.unit, { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
  ws.columns = [4, 4, 4, 4, 4, 14, 11, 26, 11, 9, 12, 11, 11, 11, 14, 26, 10, 3, 8, 14, 14, 14, 14].map((w) => ({ width: w }))
  const yr = Number(r.ym.slice(0, 4)); const M = Number(r.ym.slice(5, 7))
  const title = `${rocY(yr)}年${M}月份`
  ws.getCell('A1').value = `${r.unit}每月個案請付款明細表　${title}`
  ws.getCell('A1').font = { bold: true, size: 14 }

  // 圖表資料（S～W 欄）
  const dc = (k) => ws.getColumn(DATA_COL + k).letter
  const hd = ['月份', `${rocY(yr)}年請款`, `${rocY(yr - 1)}年請款`, `${rocY(yr)}年收款`, `${rocY(yr - 1)}年收款`]
  hd.forEach((t, k) => { const c = ws.getCell(`${dc(k)}2`); c.value = t; c.font = { bold: true }; c.fill = HEAD; c.border = border })
  r.series.forEach((s, k) => {
    const vals = [`${s.m}月`, s.bill, s.billPrev, s.rec, s.recPrev]
    vals.forEach((v, j) => { const c = ws.getCell(`${dc(j)}${3 + k}`); c.value = v ?? null; c.border = border; if (j) c.numFmt = MONEY })
  })
  ws.getCell(`${dc(0)}16`).value = '圖表資料：已結帳月份為月表凍結數字'
  ws.getCell(`${dc(0)}16`).font = { size: 9, color: { argb: 'FF808080' } }

  // 明細
  let row = CHART_BOTTOM + 2
  ws.getCell(`A${row}`).value = title; ws.getCell(`A${row}`).font = { bold: true, size: 12 }
  row += 1
  const H1 = [['A', '工地別'], ['F', '請款金額'], ['G', '請款日期'], ['H', '請款項目'], ['I', '預定收款日期'], ['J', '備註']]
  const H2 = [['K', '工地別'], ['L', '請款日期'], ['M', '預定收款日期'], ['N', '實際收款日期'], ['O', '收款金額'], ['P', '收款項目'], ['Q', '票期']]
  ws.mergeCells(`A${row}:E${row}`)
  for (const [c, t] of [...H1, ...H2]) {
    const cell = ws.getCell(`${c}${row}`); cell.value = t; cell.font = { bold: true }; cell.fill = HEAD; cell.border = border
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  }
  ws.getRow(row).height = 30
  const first = row + 1
  const n = Math.max(r.bills.length, r.recs.length, 1)
  for (let k = 0; k < n; k++) {
    const rr = first + k
    ws.mergeCells(`A${rr}:E${rr}`)
    const b = r.bills[k]; const x = r.recs[k]
    const put = (c, v, fmt) => { const cell = ws.getCell(`${c}${rr}`); cell.value = v; cell.border = border; if (fmt) cell.numFmt = fmt; cell.alignment = { vertical: 'middle', wrapText: c === 'H' || c === 'P' } }
    put('A', b?.case_name ?? ''); put('F', b ? b.amount : null, MONEY); put('G', roc(b?.date)); put('H', b ? b.name : ''); put('I', roc(b?.expected)); put('J', b?.paid ? '已收款' : '')
    put('K', x?.case_name ?? ''); put('L', roc(x?.billDate)); put('M', roc(x?.expected)); put('N', roc(x?.date)); put('O', x ? x.amount : null, MONEY); put('P', x ? x.name : '')
    put('Q', x ? (/^\d{4}-/.test(x.term) ? roc(x.term) : x.term) : '')
    if (x?.timing) for (const c of ['K', 'L', 'M', 'N', 'O', 'P', 'Q']) ws.getCell(`${c}${rr}`).fill = x.timing === 'ok' ? GREEN : ORANGE
  }
  row = first + n + 1
  ws.getCell(`N${row}`).value = '綠底色表示按時(或提前)收款'; ws.getCell(`N${row}`).fill = GREEN
  ws.getCell(`N${row + 1}`).value = '橘底色表示逾期收款'; ws.getCell(`N${row + 1}`).fill = ORANGE
  row += 2
  const tot = ws.getRow(row)
  tot.getCell('A').value = title
  tot.getCell('F').value = { formula: `SUM(F${first}:F${first + n - 1})`, result: r.billSum }
  tot.getCell('O').value = { formula: `SUM(O${first}:O${first + n - 1})`, result: r.recSum }
  for (const c of ['A', 'F', 'O']) { tot.getCell(c).font = { bold: true }; tot.getCell(c).border = { top: { style: 'thin' }, bottom: { style: 'double' } } }
  tot.getCell('F').numFmt = MONEY; tot.getCell('O').numFmt = MONEY
  row += 2
  const line = (label, v, ratio) => {
    const rw = ws.getRow(row++)
    rw.getCell('A').value = label; rw.getCell('A').font = { bold: true }
    rw.getCell('H').value = v; rw.getCell('H').numFmt = MONEY
    if (ratio != null) { rw.getCell('I').value = ratio; rw.getCell('I').numFmt = '0.0%' }
  }
  line(`${rocY(yr)}年累積營業額(累積開立發票金額)`, r.ytdRev, r.yearTarget ? r.ytdRev / r.yearTarget : null)
  line(`累積目標營業額(至${M}月底)`, r.ytdTarget || '未設定', r.ytdTarget && r.yearTarget ? r.ytdTarget / r.yearTarget : null)
  line(`${rocY(yr)}年總收款金額(累積收款金額)`, r.ytdRec)
  if (r.yearTarget) { const rw = ws.getRow(row++); rw.getCell('A').value = `${rocY(yr)}年度目標營業額`; rw.getCell('H').value = r.yearTarget; rw.getCell('H').numFmt = MONEY }
  if (r.frozen && Math.round(r.billSum - r.monthBill)) {
    ws.getRow(row + 1).getCell('A').value = `註：月表凍結的${M}月請款為 ${Math.round(r.monthBill).toLocaleString()}，與明細合計差 ${Math.round(r.billSum - r.monthBill).toLocaleString()}（明細為目前資料）。`
  }
  ws.pageSetup.printArea = `A1:Q${row + 1}`
  return { yr }
}

// ---------- Excel 原生折線圖（ExcelJS 不支援圖表，存檔後直接補進檔案） ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const COLORS = ['1F6FB2', 'A6A6A6']
function chartXml({ title, sheet, cats, series }) {
  const q = `'${sheet.replace(/'/g, "''")}'`
  const catCache = `<c:strCache><c:ptCount val="12"/>${cats.map((t, k) => `<c:pt idx="${k}"><c:v>${esc(t)}</c:v></c:pt>`).join('')}</c:strCache>`
  const ser = series.map((s, k) => `<c:ser><c:idx val="${k}"/><c:order val="${k}"/>
<c:tx><c:strRef><c:f>${q}!$${s.col}$2</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>
<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${COLORS[k]}"/></a:solidFill>${k ? '<a:prstDash val="dash"/>' : ''}</a:ln></c:spPr>
<c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr><a:solidFill><a:srgbClr val="${COLORS[k]}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${COLORS[k]}"/></a:solidFill></a:ln></c:spPr></c:marker>
<c:cat><c:strRef><c:f>${q}!$S$3:$S$14</c:f>${catCache}</c:strRef></c:cat>
<c:val><c:numRef><c:f>${q}!$${s.col}$3:$${s.col}$14</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="12"/>${s.vals.map((v, j) => (v == null ? '' : `<c:pt idx="${j}"><c:v>${Math.round(v)}</c:v></c:pt>`)).join('')}</c:numCache></c:numRef></c:val>
<c:smooth val="0"/></c:ser>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<c:roundedCorners val="0"/><c:chart>
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="zh-TW" sz="1200" b="1"/><a:t>${esc(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>
<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>
<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/><c:axId val="5001"/><c:axId val="5002"/></c:lineChart>
<c:catAx><c:axId val="5001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="5002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>
<c:valAx><c:axId val="5002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0,,&quot;M&quot;" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="5001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`
}
const anchor = (id, c1, c2, rid) => `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${c1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${CHART_TOP}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c2}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${CHART_BOTTOM}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id + 1}" name="Chart ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rid}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`

async function addCharts(buf, reps) {
  const zip = await JSZip.loadAsync(buf)
  let ct = await zip.file('[Content_Types].xml').async('string')
  const over = []
  for (let s = 0; s < reps.length; s++) {
    const r = reps[s]; const yr = Number(r.ym.slice(0, 4))
    const sheetPath = `xl/worksheets/sheet${s + 1}.xml`
    const relPath = `xl/worksheets/_rels/sheet${s + 1}.xml.rels`
    const cats = r.series.map((x) => `${x.m}月`)
    const c1 = s * 2 + 1; const c2 = s * 2 + 2
    zip.file(`xl/charts/chart${c1}.xml`, chartXml({ title: `${r.unit}每月請款金額（${rocY(yr)}年 vs ${rocY(yr - 1)}年）`, sheet: r.unit, cats,
      series: [{ col: 'T', name: `${rocY(yr)}年請款`, vals: r.series.map((x) => x.bill) }, { col: 'U', name: `${rocY(yr - 1)}年請款`, vals: r.series.map((x) => x.billPrev) }] }))
    zip.file(`xl/charts/chart${c2}.xml`, chartXml({ title: `${r.unit}每月收款金額（${rocY(yr)}年 vs ${rocY(yr - 1)}年）`, sheet: r.unit, cats,
      series: [{ col: 'V', name: `${rocY(yr)}年收款`, vals: r.series.map((x) => x.rec) }, { col: 'W', name: `${rocY(yr - 1)}年收款`, vals: r.series.map((x) => x.recPrev) }] }))
    zip.file(`xl/drawings/drawing${s + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchor(1, 0, 8, 'rId1')}${anchor(2, 9, 17, 'rId2')}</xdr:wsDr>`)
    zip.file(`xl/drawings/_rels/drawing${s + 1}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${c1}.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${c2}.xml"/></Relationships>`)
    // 工作表關聯：加一筆 drawing
    let rels = zip.file(relPath) ? await zip.file(relPath).async('string')
      : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    rels = rels.replace('</Relationships>', `<Relationship Id="rIdCzDrw" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${s + 1}.xml"/></Relationships>`)
    zip.file(relPath, rels)
    let sx = await zip.file(sheetPath).async('string')
    if (!/xmlns:r=/.test(sx.slice(0, 600))) sx = sx.replace('<worksheet ', '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ')
    const tag = '<drawing r:id="rIdCzDrw"/>'
    const at = ['<legacyDrawing', '<legacyDrawingHF', '<picture', '<oleObjects', '<controls', '<webPublishItems', '<tableParts', '<extLst', '</worksheet>']
      .map((t) => sx.indexOf(t)).filter((k) => k >= 0).sort((a, b) => a - b)[0]
    sx = sx.slice(0, at) + tag + sx.slice(at)
    zip.file(sheetPath, sx)
    over.push(`<Override PartName="/xl/drawings/drawing${s + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`,
      `<Override PartName="/xl/charts/chart${c1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
      `<Override PartName="/xl/charts/chart${c2}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`)
  }
  ct = ct.replace('</Types>', `${over.join('')}</Types>`)
  zip.file('[Content_Types].xml', ct)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

export async function monthlyBuffer({ reps, ym }) {
  const wb = new ExcelJS.Workbook()
  wb.creator = '請收款系統'
  for (const r of reps) sheetFor(wb, r)
  const buf = await wb.xlsx.writeBuffer()
  return addCharts(buf, reps, ym)
}

export async function buildMonthlyXlsx(args) {
  const out = await monthlyBuffer(args)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `${rocY(args.ym.slice(0, 4))}${args.ym.slice(5, 7)}月明細表.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
