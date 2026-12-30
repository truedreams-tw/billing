import JSZip from 'jszip'

// Excel 原生折線圖（ExcelJS 不支援圖表，存檔後直接補進檔案）：月報、年度月表彙總共用
// specs：[{ sheet 工作表名稱, no 第幾張（從 1 起）, charts: [{ title, cats, catCol, head 標題列, series: [{ col, name, vals }], from: [欄, 列], to: [欄, 列] }] }]
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const COLORS = ['1F6FB2', 'A6A6A6']
const SHOW = '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>'
const pointLabels = (vals, other, k) => `<c:dLbls>${vals.map((v, j) => (v == null ? '' : `<c:dLbl><c:idx val="${j}"/><c:dLblPos val="${v > (other[j] ?? -Infinity) || (v === other[j] && !k) ? 't' : 'b'}"/>${SHOW}</c:dLbl>`)).join('')}<c:numFmt formatCode="#,##0" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"/></a:pPr><a:endParaRPr lang="zh-TW"/></a:p></c:txPr><c:dLblPos val="t"/>${SHOW}</c:dLbls>`
// labels：每點標數字，兩條線較高的標在上、較低的標在下，才不會疊在一起
function chartXml({ title, cats, catCol, head, series, colors = COLORS, labels, axis = '#,##0,,"M"' }, sheet) {
  const q = `'${sheet.replace(/'/g, "''")}'`
  const catCache = `<c:strCache><c:ptCount val="${cats.length}"/>${cats.map((t, k) => `<c:pt idx="${k}"><c:v>${esc(t)}</c:v></c:pt>`).join('')}</c:strCache>`
  const ser = series.map((s, k) => `<c:ser><c:idx val="${k}"/><c:order val="${k}"/>
<c:tx><c:strRef><c:f>${q}!$${s.col}$${head}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>
<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${colors[k]}"/></a:solidFill>${k ? '<a:prstDash val="dash"/>' : ''}</a:ln></c:spPr>
<c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr><a:solidFill><a:srgbClr val="${colors[k]}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${colors[k]}"/></a:solidFill></a:ln></c:spPr></c:marker>${labels ? pointLabels(s.vals, series[1 - k].vals, k) : ''}
<c:cat><c:strRef><c:f>${q}!$${catCol}$${head + 1}:$${catCol}$${head + cats.length}</c:f>${catCache}</c:strRef></c:cat>
<c:val><c:numRef><c:f>${q}!$${s.col}$${head + 1}:$${s.col}$${head + cats.length}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${cats.length}"/>${s.vals.map((v, j) => (v == null ? '' : `<c:pt idx="${j}"><c:v>${Math.round(v)}</c:v></c:pt>`)).join('')}</c:numCache></c:numRef></c:val>
<c:smooth val="0"/></c:ser>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<c:roundedCorners val="0"/><c:chart>
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="zh-TW" sz="1200" b="1"/><a:t>${esc(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>
<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>
<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/><c:axId val="5001"/><c:axId val="5002"/></c:lineChart>
<c:catAx><c:axId val="5001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="5002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>
<c:valAx><c:axId val="5002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${esc(axis)}" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="5001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`
}

const anchor = (c, k) => `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${c.from[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.from[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c.to[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.to[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${k + 2}" name="Chart ${k + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${k + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export async function addCharts(buf, specs) {
  const zip = await JSZip.loadAsync(buf)
  const ct = await zip.file('[Content_Types].xml').async('string')
  const over = []; let n = 0
  for (const { sheet, no, charts } of specs) {
    const ids = charts.map((c) => {
      n += 1
      zip.file(`xl/charts/chart${n}.xml`, chartXml(c, sheet))
      over.push(`<Override PartName="/xl/charts/chart${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`)
      return n
    })
    zip.file(`xl/drawings/drawing${no}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${charts.map(anchor).join('')}</xdr:wsDr>`)
    zip.file(`xl/drawings/_rels/drawing${no}.xml.rels`, `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ids.map((id, k) => `<Relationship Id="rId${k + 1}" Type="${REL}/chart" Target="../charts/chart${id}.xml"/>`).join('')}</Relationships>`)
    over.push(`<Override PartName="/xl/drawings/drawing${no}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`)
    // 工作表關聯：加一筆 drawing
    const relPath = `xl/worksheets/_rels/sheet${no}.xml.rels`; const sheetPath = `xl/worksheets/sheet${no}.xml`
    const rels = zip.file(relPath) ? await zip.file(relPath).async('string') : `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`
    zip.file(relPath, rels.replace('</Relationships>', `<Relationship Id="rIdCzDrw" Type="${REL}/drawing" Target="../drawings/drawing${no}.xml"/></Relationships>`))
    let sx = await zip.file(sheetPath).async('string')
    if (!/xmlns:r=/.test(sx.slice(0, 600))) sx = sx.replace('<worksheet ', `<worksheet xmlns:r="${REL}" `)
    const at = ['<legacyDrawing', '<legacyDrawingHF', '<picture', '<oleObjects', '<controls', '<webPublishItems', '<tableParts', '<extLst', '</worksheet>']
      .map((t) => sx.indexOf(t)).filter((k) => k >= 0).sort((a, b) => a - b)[0]
    zip.file(sheetPath, `${sx.slice(0, at)}<drawing r:id="rIdCzDrw"/>${sx.slice(at)}`)
  }
  zip.file('[Content_Types].xml', ct.replace('</Types>', `${over.join('')}</Types>`))
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
