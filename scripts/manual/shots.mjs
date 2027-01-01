// 手冊的每一張圖。一張圖一段：打開哪一頁、按什麼、標哪幾個地方、裁哪一塊。
// marks 的順序就是圖上的 ①②③，文字（src/manual/chapters）要照同樣順序寫。
// 按鈕改名、畫面改版後，這裡找不到東西會直接報錯，照錯誤訊息改對應那一段就好。
const btn = (p, name, exact = true) => p.getByRole('button', { name, exact })
const dlg = (p) => p.getByRole('dialog')
const field = (d, label) => d.locator('.cz-field').filter({ has: d.page().getByLabel(label, { exact: true }) }).first()
const type = async (p, label, v, exact = true) => { const x = p.getByLabel(label, { exact }).first(); await x.fill(v); await x.blur() }
const sec = (p, h) => p.locator('section').filter({ has: p.getByRole('heading', { name: h }) }).last()
const openItem = async (p, name) => { await p.getByRole('button', { name, exact: true }).first().click(); await dlg(p).waitFor() }

async function newCase(p) {
  await type(p, '案號', 'DEMO6'); await type(p, '案名', '示範廠辦'); await p.getByLabel('公司別').selectOption('晨禎')
  await btn(p, '從 Excel 貼上').click()
  await type(p, '把比例表（含標題列）複製後貼在這裡', '項目\t比例\n預付款\t10%\n基礎版灌漿款\t30%\n屋頂版灌漿款\t30%\n使照取得款\t20%\n交屋驗收款\t10%')
  await btn(p, '帶入').click(); await p.getByLabel('這張表是').selectOption('土建'); await btn(p, '未稅').click(); await type(p, '土建合約金額', '100000000')
}

export const SHOTS = {
  // ---------- 承辦篇 ----------
  week: { who: 'staff', url: '/', async run(p) {
    return { clip: [p.locator('h1'), p.locator('.kpis'), p.locator('.filters'), sec(p, /^本週異常/)], marks: [p.locator('.kpi--warning'), p.locator('.kpi--danger'), sec(p, /^本週異常/).locator('summary'), p.locator('.kpi--info')] }
  } },
  login: { url: '/', width: 520, async run(p) {
    await type(p, '帳號', 'demo-wang'); await type(p, '密碼', 'demo-demo')
    return { clip: [p.locator('h1'), p.locator('form')], marks: [field(p.locator('main'), '帳號'), field(p.locator('main'), '密碼'), btn(p, '登入')] }
  } },
  setpw: { url: '/set-password?u=demo-chou&c=demo23code', width: 520, async run(p) {
    await type(p, '新密碼（至少 8 個字元）', 'demo-demo'); await type(p, '再輸入一次', 'demo-demo')
    return { clip: [p.locator('h1'), p.locator('form')], marks: [field(p.locator('main'), '新密碼（至少 8 個字元）'), field(p.locator('main'), '再輸入一次'), btn(p, '設定並登入')] }
  } },
  reply: { who: 'staff', url: '/?g=C', async run(p) {
    const g = p.locator('.cgrp').first()
    await g.getByRole('button').first().click()
    await g.getByLabel(/外牆板完成款/).check(); await g.getByLabel(/鋼構完成款/).check()
    await btn(p, '還沒好，有新日期').click(); await type(p, '新的預估請款日', '1/20'); await type(p, '備註', '外牆板剩北側，預計 1/20 完成')
    return { clip: [sec(p, /^待工地更新日期/)], marks: [g.getByRole('button').first(), g.locator('.it input').nth(1), g.locator('.grp'), field(g, '新的預估請款日'), field(g, '備註'), btn(p, '儲存')] }
  } },
  bill: { who: 'staff', url: '/case/DEMO3', height: 1900, async run(p) {
    await openItem(p, '外牆拆架款'); const d = dlg(p)
    await type(d, '請款日', '1/5'); await btn(d, /^帶入應請金額/, false).click(); await type(d, '預計收款日（必填）', '2/4'); await type(d, '發票號碼', 'XX12345678')
    const f = (l) => field(d, l)
    return { clip: [d.getByRole('heading', { name: '請款', exact: true }), d.locator('.grid2').nth(2), f('發票號碼'), f('預計收款日（必填）'), d.locator('.dlg-hd h2')], full: d, bottom: f('預計收款日（必填）'), marks: [f('請款日'), f('發票金額（含稅）'), f('發票號碼'), f('預計收款日（必填）')] }
  } },
  'batch-pick': { who: 'staff', url: '/case/DEMO1?u=合併', async run(p) {
    await p.getByLabel('勾選 屋頂版灌漿款').check()
    const t = p.locator('.merged-t')
    return { clip: [p.locator('.case-bar'), p.locator('.batch-bar')], marks: [btn(p, '土建＋機電合併'), t.getByLabel('勾選 屋頂版灌漿款'), btn(p, '批次請款')] }
  } },
  batch: { who: 'staff', url: '/case/DEMO1?u=合併', async run(p) {
    await p.getByLabel('勾選 屋頂版灌漿款').check(); await btn(p, '批次請款').click(); const d = dlg(p)
    await type(d, '請款日', '1/5'); await type(d, '發票號碼', 'XX12345679'); await type(d, '預計收款日（必填）', '2/4')
    const f = (l) => field(d, l)
    return { clip: [d], marks: [f('請款日'), f('發票號碼'), f('預計收款日（必填）'), d.locator('.batch-row').first(), btn(d, '下一步：核對')] }
  } },
  split: { who: 'staff', url: '/case/DEMO3', async run(p) {
    await openItem(p, '交屋驗收款'); await btn(p, '拆分這個項目').click(); const d = dlg(p)
    await d.getByLabel('比例（%）').first().fill('3')
    return { clip: [d], marks: [field(d, '第 1 筆名稱'), d.locator('.split-row').first().locator('.cz-field').nth(1), d.locator('.split-row').nth(1).locator('.cz-field').nth(1), btn(d, '拆成 2 筆')] }
  } },
  receive: { who: 'staff', url: '/case/DEMO4', height: 2200, async run(p) {
    await openItem(p, '外牆完成款'); const d = dlg(p)
    await btn(d, '＋新增一筆收款').click(); await type(d, '收款日', '1/5')
    const r = d.locator('.rcpt')
    return { clip: [d.getByRole('heading', { name: '收款', exact: true }), r, btn(d, '＋新增一筆收款'), d.locator('.dlg-hd h2')], full: d, top: d.getByRole('heading', { name: '收款', exact: true }), bottom: btn(d, '＋新增一筆收款'), marks: [btn(d, '＋新增一筆收款'), r.locator('.cz-field').nth(0), r.locator('.cz-field').nth(1), r.locator('.cz-field').nth(2)] }
  } },
  late: { who: 'staff', url: '/?g=B', async run(p) {
    await btn(p, '更新收款日').first().click(); const d = dlg(p)
    await type(d, '最新預計收款日', '1/29'); await type(d, '原因/處理情形', '業主請款單補件，1/8 重送')
    return { clip: [d], marks: [field(d, '最新預計收款日'), field(d, '原因/處理情形'), btn(d, '儲存')] }
  } },
  alerts: { who: 'staff', url: '/', async run(p) {
    const s = sec(p, /^本週異常/); await s.locator('summary').click()
    return { clip: [s], marks: [s.locator('.al dl').first(), btn(s, '一起填'), btn(s, '分開填'), btn(s, '填寫')] }
  } },
  supplement: { who: 'staff', url: '/case/DEMO3', height: 1500, async run(p) {
    await btn(p, '＋新增補充合約').click(); const d = dlg(p)
    await type(d, '補充合約總額（含稅）', '1500000'); await btn(d, '有分項').click()
    await type(d, '第 1 項名稱', '第三次補充合約-圍牆'); await type(d, '第 2 項名稱', '第三次補充合約-車棚')
    await d.locator('.split-row').nth(0).getByLabel('金額').fill('900000'); await d.locator('.split-row').nth(1).getByLabel('金額').fill('600000'); await type(d, '預估請款日', '2/15')
    return { clip: [d], marks: [field(d, '第幾次'), field(d, '補充合約總額（含稅）'), d.locator('fieldset').nth(0), d.locator('fieldset').nth(1), d.locator('.split-row').first(), btn(d, '新增補充合約')] }
  } },
  error: { who: 'staff', url: '/case/DEMO3', height: 640, async run(p) {
    await openItem(p, '外牆拆架款'); const d = dlg(p)
    await type(d, '請款日', '1/5'); await btn(d, /^帶入應請金額/, false).click(); await btn(d, '儲存').click(); await d.locator('.dlg-err').waitFor()
    return { clip: [d], marks: [d.locator('.dlg-err'), d.locator('.cz-field').filter({ has: p.locator('[aria-invalid=true]') }).first()] }
  } },

  progress: { who: 'staff', url: '/cases', async run(p) {
    await btn(p, '匯出各案進度明細').click(); const d = dlg(p); await d.locator('.px-grp').first().waitFor()
    return { clip: [d], marks: [d.locator('.px-opts label').first(), d.locator('.px-opts label').nth(1), d.locator('.px-year'), d.locator('.px-grp').first(), d.locator('.cz-btn--primary')] }
  } },
  // ---------- 管理者篇 ----------
  'm-week': { who: 'admin', url: '/', async run(p) {
    return { clip: [p.locator('h1'), sec(p, /^本週異常/)], marks: [p.locator('.kpis'), p.locator('.askp'), sec(p, /^本週異常/).locator('summary'), btn(p, '業主請款追蹤表')] }
  } },
  'm-include': { who: 'admin', url: '/', height: 1900, async run(p) {
    const s = sec(p, /^本週異常/); await s.locator('summary').click()
    const c = s.getByLabel('列入追蹤表')
    for (let k = 0; k < await c.count(); k += 1) if (k !== 1) await c.nth(k).check()
    await p.waitForTimeout(500)
    return { clip: [s], marks: [s.locator('.al dl').first(), s.locator('.al label').first(), btn(s, '全部列入')] }
  } },
  // after：要等那一張做完，這裡用的是它勾好的異常
  'm-report': { who: 'admin', after: 'm-include', url: '/?v=report', width: 1300, async run(p) {
    return { clip: [p.locator('h1'), p.locator('.paper')], marks: [p.locator('.filters .check'), btn(p, '匯出 Excel'), p.locator('.rp-k'), p.locator('.rp').first(), p.locator('.rp').nth(1)] }
  } },
  'm-owners': { who: 'admin', url: '/', async run(p) {
    await btn(p, '各案承辦').click(); const d = dlg(p); await p.waitForTimeout(300)
    return { clip: [d], marks: [d.locator('.owners select').first(), btn(d, '儲存')] }
  } },
  'm-weekly': { who: 'admin', url: '/reports?tab=weekly', async run(p) {
    return { clip: [p.locator('.rep-tabs'), p.locator('.kpis')], marks: [p.locator('.toolbar .cz-field'), btn(p, '週表案件與順序'), btn(p, '匯出 Excel'), p.locator('.kpis')] }
  } },
  'm-monthly': { who: 'admin', url: '/reports?tab=monthly&m=2026-12', async run(p) {
    return { clip: [p.locator('.rep-tabs'), p.locator('.m-charts').first()], marks: [p.locator('.toolbar .cz-field').first(), btn(p, '列印／存成 PDF'), btn(p, '匯出 Excel'), p.locator('.m-tabs')] }
  } },
  'm-newcase-a': { who: 'admin', url: '/new-case', height: 1900, async run(p) {
    await newCase(p)
    return { clip: [p.locator('h1'), p.locator('.nc-add')], marks: [p.locator('.nc-sec').first().locator('.grid2'), p.locator('.nc-add')] }
  } },
  'm-newcase-b': { who: 'admin', url: '/new-case', height: 1900, async run(p) {
    await newCase(p)
    return { clip: [p.locator('.nc-card')], marks: [field(p.locator('main'), '這張表是'), p.locator('.nc-tax'), p.locator('.nc-rows'), p.locator('.nc-card .ok-line:not(.nc-new)')] }
  } },
  'm-tables-a': { who: 'admin', url: '/add-table?case=DEMO5', async run(p) {
    return { clip: [p.locator('h1'), p.locator('.nc-add')], marks: [p.locator('.nc-add').getByRole('button').first(), btn(p, '平轉：沿用機電主約的期別和比例')] }
  } },
  'm-tables-b': { who: 'admin', url: '/add-table?case=DEMO5', height: 2400, async run(p) {
    await btn(p, '平轉：沿用機電主約的期別和比例').click(); await btn(p, '含稅').click(); await type(p, '平轉合約金額', '102000000')
    await btn(p, '平轉合約').click()
    const s = p.locator('.nc-sec').filter({ hasText: '平轉對機電營業額的影響' })
    return { clip: [s], marks: [s.locator('fieldset'), s.locator('table')] }
  } },
  'm-dates': { who: 'admin', url: '/case/DEMO3', height: 2200, async run(p) {
    await openItem(p, '外牆拆架款'); const d = dlg(p); await btn(d, '更改預估日').click()
    return { clip: [d.locator('.dlg-hd h2'), d.locator('.fc-edit')], full: d, bottom: d.locator('.fc-edit'), marks: [field(d, '內控預估請款日')] }
  } },
  'm-exclude': { who: 'admin', url: '/case/DEMO3', async run(p) {
    await p.getByLabel('勾選 景觀工程款').check(); await p.locator('.batch-bar').getByRole('button', { name: '排除追蹤' }).click(); const d = dlg(p)
    await type(d, '原因（必填）', '業主確認不施作')
    return { clip: [d], marks: [field(d, '原因（必填）'), btn(d, '排除追蹤')] }
  } },
  void: { who: 'admin', url: '/case/DEMO4', async run(p) {
    await p.getByLabel('勾選 外牆完成款').check(); await btn(p, '發票作廢').click(); const d = dlg(p)
    await type(d, '作廢日期', '1/5'); await type(d, '原因（必填）', '業主退回，改 1 月開立')
    return { clip: [d], marks: [field(d, '作廢日期'), field(d, '方式'), field(d, '原因（必填）'), btn(d, '確認作廢')] }
  } },
  'm-users': { who: 'admin', url: '/admin', async run(p) {
    return { clip: [p.locator('h1'), p.locator('.cz-tablewrap')], marks: [btn(p, '＋從通訊錄新增帳號'), p.locator('td[data-l="權限"]').first(), p.locator('td[data-l="狀態"]').last(), p.locator('.row-acts').last()] }
  } },
  'm-overview': { who: 'admin', url: '/overview?y=2026', async run(p) {
    return { clip: [p.locator('h1'), p.locator('.ov-unit .cz-focus').first()], marks: [p.locator('.cz-focus').first().locator('div').nth(0), p.locator('.cz-focus').first().locator('div').nth(2), p.locator('.basis-note')] }
  } },
}
