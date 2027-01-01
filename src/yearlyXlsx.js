// 年度月表彙總：土建、機電各一頁，1～12 月的請款、收款、累積營業額與達成率，下方兩張折線圖
const F = '微軟正黑體'
const T = { style: 'thin' }
const BOX = { left: T, right: T, top: T, bottom: T }
const NUM = '#,##0;[Red]-#,##0'; const PCT = '0.0%'
const YELLOW = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF99' } }
const rocY = (y) => y - 1911
export const yearlySheet = (year, unit) => `${rocY(year)}年月表 (${unit})`

// 加進活頁簿，傳回圖表設定，存檔後交給 addCharts
export function addYearly(wb, reps) {
  return reps.map((r) => {
    const y = rocY(r.year); const name = yearlySheet(r.year, r.unit)
    const ws = wb.addWorksheet(name, { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } } })
    ws.columns = [10, 20, 22, 14, 20, 22, 20, 20].map((width) => ({ width }))
    const put = (row, c, v, { fmt, bold, h, fill, box = true, size = 12, wrap } = {}) => {
      const x = ws.getCell(row, c); x.value = v ?? null; x.font = { name: F, size, bold: !!bold }; x.alignment = { vertical: 'middle', horizontal: h, wrapText: !!wrap, shrinkToFit: !!fmt } // 數字放不下會變成 ####，改成自動縮小字型
      if (fmt) x.numFmt = fmt
      if (fill) x.fill = YELLOW
      if (box) x.border = BOX
    }
    ws.mergeCells('A1:H1'); put(1, 1, `${y}年${r.unit}每月請收款彙總`, { size: 18, bold: true, h: 'center', box: false }); ws.getRow(1).height = 32
    const note = `年度目標營業額：${r.yearTarget ? Math.round(r.yearTarget).toLocaleString('en-US') : '未設定'}。達成率＝累積營業額÷年度目標。${r.live.length ? `${r.live.join('、')}月還沒結帳，是目前的資料。` : ''}`
    ws.mergeCells('A2:H2'); put(2, 1, note, { size: 11, box: false }); ws.getRow(2).height = 20
    const H = ['月份', `${y}年請款`, '累積營業額', '達成率', `${y}年收款`, '累積收款', `${y - 1}年請款`, `${y - 1}年收款`]
    H.forEach((t, k) => put(3, k + 1, t, { bold: true, h: 'center', fill: true, wrap: true })); ws.getRow(3).height = 28
    r.months.forEach((m, k) => {
      const row = 4 + k; ws.getRow(row).height = 22
      put(row, 1, `${m.m}月`, { h: 'center' })
      ;[m.bill, m.billYtd, m.rate, m.rec, m.recYtd, m.billPrev, m.recPrev].forEach((v, j) => put(row, j + 2, v, j === 2 ? { fmt: PCT, h: 'center' } : { fmt: NUM }))
    })
    const prev = (k) => r.months.reduce((s, m) => s + (m[k] || 0), 0)
    const o = { bold: true, fill: true }
    ws.getRow(16).height = 26; put(16, 1, '合計', { ...o, h: 'center' })
    ;[r.billSum, null, r.yearTarget ? r.billSum / r.yearTarget : null, r.recSum, null, prev('billPrev'), prev('recPrev')].forEach((v, j) => put(16, j + 2, v, { ...o, ...(j === 2 ? { fmt: PCT, h: 'center' } : { fmt: NUM }) }))
    ws.pageSetup.printArea = 'A$1:H$36'
    const cats = r.months.map((m) => `${m.m}月`)
    const chart = (what, cols, keys, from, to) => ({ title: `${r.unit}每月${what}金額（${y}年 vs ${y - 1}年）`, cats, catCol: 'A', head: 3, from, to,
      series: cols.map((col, k) => ({ col, name: `${y - k}年${what}`, vals: r.months.map((m) => m[keys[k]]) })) })
    return { sheet: name, no: ws.id, charts: [chart('請款', ['B', 'G'], ['bill', 'billPrev'], [0, 17], [4, 36]), chart('收款', ['E', 'H'], ['rec', 'recPrev'], [4, 17], [8, 36])] }
  })
}
