// 讀付款比例表檔案。全部在使用者的瀏覽器裡處理，檔案不會上傳到任何地方。
import { parseGrid, linesToGrid, piecesToLines } from './ratioSheet.js'
import { joinPages } from './ratioTables.js'

const MAX = 20 * 1024 * 1024
export async function readRatioFile(file) {
  if (file.size > MAX) throw new Error('檔案超過 20 MB，請只留付款比例表那幾頁再上傳')
  const nm = file.name.toLowerCase()
  const buf = await file.arrayBuffer()
  const base = file.name.replace(/\.[^.]+$/, '')
  if (nm.endsWith('.xlsx') || nm.endsWith('.xlsm')) return readExcel(buf, base)
  if (nm.endsWith('.pdf')) return readPdf(buf, base)
  if (nm.endsWith('.xls')) throw new Error('這是舊版 .xls，請在 Excel 另存成 .xlsx 再上傳')
  throw new Error('只能讀 Excel（.xlsx）或 PDF')
}

function cellValue(cell) {
  if (cell.isMerged && cell.master && cell.master.address !== cell.address) return null
  let v = cell.value
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = v.result
    else if (v.richText) v = v.richText.map((t) => t.text).join('')
    else if ('text' in v) v = typeof v.text === 'object' ? (v.text?.richText || []).map((t) => t.text).join('') : v.text
    if (v && typeof v === 'object' && !(v instanceof Date)) v = null  // #REF! 等錯誤值
  }
  return v === undefined || v === '' ? null : v
}
export async function readExcel(buf, base) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(buf) } catch { throw new Error('打不開這個 Excel，可能有密碼保護或已損壞') }
  const out = []; let blank = false
  for (const ws of wb.worksheets) {
    if (ws.state !== 'visible') continue
    const grid = []
    const nr = Math.min(ws.rowCount, 2000); const nc = Math.min(ws.columnCount, 60)
    for (let r = 1; r <= nr; r++) {
      const row = ws.getRow(r); const g = []
      for (let c = 1; c <= nc; c++) {
        const cell = row.getCell(c)
        if (cell.formula && cell.result === undefined) blank = true
        g.push(cellValue(cell))
      }
      grid.push(g)
    }
    out.push(...parseGrid(grid, ws.name))
  }
  if (!out.length) throw new Error('找不到付款比例表：需要有「項目」和「比例」兩個欄位標題。可以改用貼上，或手動加列')
  if (blank) out.forEach((t) => t.warns.push('有些公式沒有存計算結果，請核對金額；或在 Excel 重新存檔後再上傳'))
  return { base, tables: out }
}

export async function readPdf(buf, base) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.min.mjs')
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default
  let doc
  try {
    doc = await pdfjs.getDocument({ data: buf, cMapUrl: new URL('cmaps/', document.baseURI).href, cMapPacked: true, isEvalSupported: false }).promise
  } catch (e) { throw new Error(e?.name === 'PasswordException' ? '這個 PDF 有密碼保護，請先解除再上傳' : '打不開這個 PDF，檔案可能已損壞') }
  const lines = []; let chars = 0; let off = 0
  const n = Math.min(doc.numPages, 60)
  for (let p = 1; p <= n; p++) {
    const page = await doc.getPage(p)
    const vp = page.getViewport({ scale: 1 })
    const tc = await page.getTextContent()
    const pieces = tc.items.filter((i) => i.str).map((i) => {
      const [, , c, d, e, f] = pdfjs.Util.transform(vp.transform, i.transform)
      const h = Math.hypot(c, d) || 10
      return { s: i.str, x0: e, x1: e + i.width, y: f + off, h }
    })
    chars += pieces.reduce((s, x) => s + x.s.trim().length, 0)
    lines.push(...piecesToLines(pieces)); off += vp.height
  }
  const pages = doc.numPages
  doc.destroy()
  if (chars < 20 * Math.min(pages, 3)) throw new Error('這是掃描或拍照的 PDF，裡面沒有文字可以讀。請改用 Excel 檔，或用貼上、手動加列')
  const tables = joinPages(parseGrid(linesToGrid(lines), ''))
  if (!tables.length) throw new Error('這個 PDF 讀得到文字，但找不到有「項目」和「比例」欄位的表。可以改用貼上，或手動加列')
  tables.forEach((t) => t.warns.unshift('從 PDF 讀出，請逐列和原檔核對'))
  return { base, tables }
}
