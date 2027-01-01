// 使用手冊截圖用的示範資料。全部虛構：這個 repo 是公開的，不能放真實案名、人名、金額。
// 日期都以 TODAY 為準；截圖時瀏覽器的「今天」也固定在這一天，重跑時畫面才會一樣。
export const TODAY = '2027-01-05' // 週二；下次工務會議 1/7（四），承辦期限 1/6（三）中午
export const USERS = {
  admin: { id: '00000000-0000-4000-8000-000000000001', username: 'demo-lin', name: '林經理', role: 'admin' },
  staff: { id: '00000000-0000-4000-8000-000000000002', username: 'demo-wang', name: '王小明', role: 'staff' },
  staff2: { id: '00000000-0000-4000-8000-000000000003', username: 'demo-chen', name: '陳小華', role: 'staff' },
  pending: { id: '00000000-0000-4000-8000-000000000004', username: 'demo-chou', name: '周小玲', role: 'staff' },
}
const M = 1e6
const add = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
// 已請款並收齊：請款後 30 天預定、同一天收到（late＝晚幾天）
const paid = (name, ratio, bill, late = 0) => ({ name, ratio, forecast: bill, bill, due: add(bill, 30), recv: add(bill, 30 + late) })

// 項目：{ name, ratio 或 amt, forecast 內控預估, site 工地預估, bill 請款日, due 原預定收款日, latest 最新預計, why 未收原因, recv 收款日, part 只收幾成, state/ready/notes 追蹤（notes：來源、日期、說明、填寫人） }
const CASES = [
  { id: 'DEMO1', name: '示範一廠', company: '晨禎', mode: '土機合併', civil: '王小明', manager: '張主任', terms: '每月 25 日前送估驗，業主審核後 30 天匯款。', blocks: [
    ['土建', '主約', '土建工程付款比例表', 200 * M, 'A'], ['機電', '主約', '機電工程付款比例表', 60 * M, 'A']] },
  { id: 'DEMO2', name: '示範二廠', company: '晨睿', mode: '土機分開', civil: '王小明', mep: '陳小華', manager: '許主任', blocks: [
    ['土建', '主約', '土建工程付款比例表', 320 * M, [
      paid('預付款', 0.1, '2026-02-10'), paid('基礎版灌漿款', 0.15, '2026-05-12'), paid('一樓底版灌漿款', 0.15, '2026-08-11', 6), paid('屋頂版灌漿款', 0.15, '2026-10-13'),
      { name: '外牆板完成款', ratio: 0.1, forecast: '2026-12-10' }, { name: '鋼構完成款', ratio: 0.08, forecast: '2026-12-18', notes: [['承辦', '2026-12-29', '等補漆完成'], ['工地', '2026-12-30', '補漆剩北側', '許主任'], ['週報', '2026-12-24', '鋼構校正中'], ['週報', '2026-12-31', '補漆未完成，沒寫請款日']] }, { name: '廠區道路款', ratio: 0.05, forecast: '2026-12-28' },
      { name: '使照取得款', ratio: 0.12, forecast: '2027-04-15' }, { name: '交屋驗收款', ratio: 0.1, forecast: '2027-06-30' }]],
    ['機電', '主約', '機電工程付款比例表', 90 * M, [
      paid('預付款', 0.1, '2026-02-10'), paid('管線工程款', 0.25, '2026-06-09'), paid('配電盤進場款', 0.2, '2026-09-08'),
      { name: '消防設備完成款', ratio: 0.15, forecast: '2026-12-15', state: '可請款', ready: '2026-12-22', notes: [['承辦', '2026-12-30', '消防檢查已通過']] },
      { name: '空調主機進場款', ratio: 0.1, forecast: '2026-12-30', state: '已送件', notes: [['承辦', '2026-12-30', '12/30 已送業主審核']] },
      { name: '送水送電款', ratio: 0.1, forecast: '2027-05-10' }, { name: '交屋驗收款', ratio: 0.1, forecast: '2027-06-30' }]]] },
  { id: 'DEMO3', name: '示範倉庫', company: '晨祥', mode: '土建', civil: '王小明', manager: '鄭主任', blocks: [
    ['土建', '主約', '土建工程付款比例表', 80 * M, [
      paid('預付款', 0.1, '2026-03-05'), paid('基礎版灌漿款', 0.2, '2026-06-04'), paid('屋頂版灌漿款', 0.2, '2026-08-20'),
      { name: '外牆拆架款', ratio: 0.15, forecast: '2026-09-10', site: '2027-01-14', notes: [['承辦', '2026-12-30', '拆架順延，1/14 完成']] },
      { name: '景觀工程款', ratio: 0.1, forecast: '2026-09-25', site: '2027-02-10' },
      { name: '使照取得款', ratio: 0.2, forecast: '2026-10-01', site: '2027-02-25' },
      { name: '交屋驗收款', ratio: 0.05, forecast: '2027-03-31' }]],
    ['土建', '追加減', '土建-追加減工程付款期款表', 3.2 * M, [
      { name: '第一次補充合約', amt: 2 * M, supp: 1, forecast: '2026-11-10', bill: '2026-11-12', due: '2026-12-12', recv: '2026-12-11' },
      { name: '第二次補充合約', amt: 1.2 * M, supp: 2, forecast: '2027-01-15' }]],
    ['土建', '其它', '土建-其它', null, [{ name: '開工空汙費', amt: 86000, forecast: '2026-04-01', bill: '2026-04-01', due: '2026-05-01', recv: '2026-04-28' }]]] },
  { id: 'DEMO4', name: '示範辦公大樓', company: '晨禎', mode: '土機分開', civil: '王小明', mep: '陳小華', manager: '蔡主任', blocks: [
    ['土建', '主約', '土建工程付款比例表', 260 * M, [
      paid('預付款', 0.1, '2026-01-14'), paid('地下室完成款', 0.12, '2026-04-14'), paid('三樓底版灌漿款', 0.1, '2026-07-14', 9), paid('五樓底版灌漿款', 0.1, '2026-09-15'), paid('屋頂版灌漿款', 0.1, '2026-11-17'),
      { name: '外牆完成款', ratio: 0.12, forecast: '2026-12-22', bill: '2026-12-22', due: '2027-01-21' },
      { name: '內裝完成款', ratio: 0.12, forecast: '2027-03-20' }, { name: '使照取得款', ratio: 0.12, forecast: '2027-05-31' }, { name: '交屋驗收款', ratio: 0.12, forecast: '2027-08-31' }]],
    ['機電', '主約', '機電工程付款比例表', 70 * M, [
      paid('預付款', 0.1, '2026-01-14'), paid('配管完成款', 0.2, '2026-07-21'),
      { name: '電梯進場款', ratio: 0.15, forecast: '2026-11-10', bill: '2026-11-10', due: '2026-12-10', latest: '2027-01-31', why: '業主更換承辦，請款單重送' },
      { name: '照明設備款', ratio: 0.15, forecast: '2027-02-20' }, { name: '消防設備款', ratio: 0.2, forecast: '2027-04-20' }, { name: '交屋驗收款', ratio: 0.2, forecast: '2027-08-31' }]]] },
  { id: 'DEMO5', name: '示範機電廠', company: '晨詮', mode: '機電', mep: '陳小華', manager: '吳主任', blocks: [
    ['機電', '主約', '機電工程付款比例表', 120 * M, [
      paid('預付款', 0.1, '2026-03-17'), paid('管線工程款', 0.2, '2026-05-19'), paid('配電盤進場款', 0.2, '2026-10-20', 12),
      { name: '空調主機進場款', ratio: 0.2, forecast: '2027-01-04', bill: '2027-01-04', due: '2027-02-03' },
      { name: '測試完成款', ratio: 0.15, forecast: '2027-01-19' }, { name: '交屋驗收款', ratio: 0.15, forecast: '2027-04-30' }]]] },
]
// 土機合併的案件，土建、機電期別相同
const SHARED = [
  paid('預付款', 0.1, '2026-03-10'), paid('基礎版灌漿款', 0.1, '2026-06-16'), paid('一樓底版灌漿款', 0.1, '2026-12-04'),
  { name: '二樓底版灌漿款', ratio: 0.1, forecast: '2026-11-20', bill: '2026-11-20', due: '2026-12-20' },
  { name: '屋頂版灌漿款', ratio: 0.1, forecast: '2027-01-12' }, { name: '外牆完成款', ratio: 0.1, forecast: '2027-03-15' },
  { name: '使照取得款', ratio: 0.15, forecast: '2027-05-20' }, { name: '送水送電款', ratio: 0.1, forecast: '2027-06-10' }, { name: '交屋驗收款', ratio: 0.15, forecast: '2027-07-15' }]

const q = (v) => (v == null ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`)
const ins = (t, o) => `insert into ${t}(${Object.keys(o).join(',')}) values (${Object.values(o).map(q).join(',')});`
export function seedSql() {
  const out = []
  for (const u of Object.values(USERS)) {
    const on = u !== USERS.pending
    out.push(ins('auth.users', { id: u.id, email: `${u.username}@billing.truedreams.tw`, last_sign_in_at: on ? `${TODAY} 08:4${u.id.at(-1)}:00+08` : null }))
    out.push(ins('profiles', { id: u.id, username: u.username, name: u.name, role: u.role, created_at: '2026-12-22 09:00+08' }))
    // 連結期限要晚於資料庫的現在時間，狀態才會是「尚未設定密碼」
    out.push(ins('setup_codes', { user_id: u.id, code_hash: 'x', expires_at: '2027-01-18 09:00+08', used_at: on ? '2026-12-23 09:00+08' : null }))
  }
  for (const [username, name, dept, title] of [['demo-kao', '高小芬', '工管部', '專員'], ['demo-kaoyh', '高一恆', '機電工管部', '工程師']]) out.push(ins('directory', { username, name, dept, title }))
  let bid = 0; let iid = 0
  const ids = {}
  CASES.forEach((c, k) => {
    out.push(ins('cases', { id: c.id, name: c.name, company: c.company, mode: c.mode, site_manager: c.manager, payment_terms: c.terms, track_civil: c.civil, track_mep: c.mep, sort: k + 1 }))
    c.blocks.forEach(([unit, kind, title, amt, items], s) => {
      out.push(ins('blocks', { id: ++bid, case_id: c.id, seq: s + 1, title, unit, kind, contract_amount: amt, counts_revenue: kind !== '其它' }))
      ;(items === 'A' ? SHARED : items).forEach((i, n) => {
        const a = i.amt ?? Math.round(i.ratio * amt)
        ids[`${c.id}/${unit}/${i.name}`] = ++iid
        out.push(ins('items', { id: iid, block_id: bid, seq: n + 1, name: i.name, ratio: i.ratio, est_amount: a, supp_no: i.supp, forecast_date: i.forecast,
          site_forecast_date: i.site, site_forecast_at: i.site ? '2026-12-30 10:00+08' : null, site_forecast_by: i.site ? c.civil : null,
          bill_date: i.bill, invoice_date: i.bill, invoice_amount: i.bill ? a : null, invoice_no: i.bill ? `XX${10000000 + iid}` : null, expected_receipt_date: i.due,
          latest_receipt_date: i.latest, receipt_reason: i.why, receipt_updated_at: i.why ? '2026-12-29 10:00+08' : null,
          track_state: i.state, track_at: i.state || i.notes ? '2026-12-29 10:00+08' : null, ready_date: i.ready }))
        for (const [source, note_date, note, author] of i.notes || []) out.push(ins('track_notes', { item_id: iid, source, note_date, note, author, created_at: `${note_date} 10:00+08`, updated_at: `${note_date} 10:00+08` }))
        if (i.recv) out.push(ins('receipts', { item_id: iid, receipt_date: i.recv, amount: a, pay_method: '匯款' }))
      })
    })
  })
  for (const t of ['items', 'blocks']) out.push(`select setval(pg_get_serial_sequence('${t}','id'), 1000);`)
  const it = (k) => { if (!ids[k]) throw new Error(`示範資料沒有 ${k}`); return ids[k] }
  out.push(ins('site_refs', { case_id: 'DEMO4', unit: '土建', item_id: it('DEMO4/土建/內裝完成款'), note: '內裝已完成九成，預計提前驗收', report_date: '2026-12-31', ask: true }))
  out.push(ins('site_refs', { case_id: 'DEMO2', unit: '土建', item_id: it('DEMO2/土建/外牆板完成款'), note: '外牆板剩北側，預計 1/20 完成', report_date: '2026-12-31', ask: false }))
  out.push(ins('invoice_voids', { item_id: it('DEMO3/土建/外牆拆架款'), bill_date: '2026-12-08', invoice_date: '2026-12-08', invoice_no: 'XX20000001', invoice_amount: 12 * M, void_date: '2026-12-16', doc_type: '作廢', reason: '業主退回，完工後重開', created_at: '2026-12-16 10:00+08' }))
  // 年度目標、去年每月數字（月報的比較線）
  for (let m = 1; m <= 12; m += 1) {
    const mm = String(m).padStart(2, '0')
    for (const [unit, t] of [['土建', 40 * M], ['機電', 14 * M]]) {
      for (const y of ['2026', '2027']) out.push(ins('annual_targets', { ym: `${y}-${mm}`, unit, target: t }))
      const wave = 1 + 0.35 * Math.sin(m)
      out.push(ins('monthly_history', { ym: `2025-${mm}`, unit, billed: Math.round(t * 0.6 * wave), received: Math.round(t * 0.55 * (1 + 0.3 * Math.cos(m))) }))
    }
  }
  return `begin;\n${out.join('\n')}\ncommit;\n`
}
