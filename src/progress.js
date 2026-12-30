// 各案請款進度明細（給沒有帳號的其他部門看）：從案件、區塊、項目整理成匯出用的資料。
// 只取對外需要的欄位；內控／工地預估日、逾期原因、追蹤備註、承辦、發票號碼一律不帶出。
import { isPaidUp, dueDate, unitsOf } from './rules.js'
import { PROGRESS_KINDS, billedOf, preLabel } from './pages/caseCalc.js'

const n = (v) => Number(v || 0)
const VOID = { 作廢: '（已作廢）', 併入主約: '（已併入主約）' }
// 一筆請款佔合約的金額，和案件頁的已請同一口徑
const gross = (i) => (i.bill_date ? billedOf(i) : 0)
const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0)
// 項目名稱裡直接寫的金額（如「空污費$1,234+手續費$15」），不含金額的版本要拿掉
export const hideMoney = (s) => String(s || '').replace(/(?:NT)?[$＄]\s*[\d,，.]*\d(?:\s*元)?/gi, '').replace(/\d{1,3}(?:,\d{3})+(?:\s*元)?/g, '')

// 依案號由小到大（AA98 在 AA104 前面）
export const byCaseNo = (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })
// 有哪種扣款才多哪一欄（扣回預付款或扣回多領款、扣保留款），沒有扣款的案件只有「付款金額」。要累計真的有扣到錢才算：
// 扣完又全數退還的（合計約 0）、把變更設計增加款登成負數的（合計為負）都維持一般表格
const has = (its, k) => sum(its, (i) => n(i[k])) >= 1
const isRefund = (i) => i.ratio == null && /保留款/.test(i.name || '')

export function progressCases({ cases, blocks, items, amounts = true, notes = false }) {
  const text = (s) => (amounts ? s || '' : hideMoney(s))
  const caseOf = new Map(blocks.filter((b) => b.kind !== '平轉').map((b) => [b.id, b.case_id]))
  return [...cases].sort(byCaseNo).map((c) => {
    const mine = amounts ? items.filter((i) => caseOf.get(i.block_id) === c.id && !i.void_kind) : []
    const retention = has(mine, 'retention_deduct'); const prepay = has(mine, 'prepay_deduct')
    // 核退保留款是還之前扣的錢，不是新的估驗：不放估驗金額，也不再算進已請比例
    const refund = (i) => retention && isRefund(i)
    // 平轉是公司內部的金額，對外只列跟業主請款的機電合約
    const tables = blocks.filter((b) => b.case_id === c.id && b.kind !== '平轉').sort((a, b) => a.seq - b.seq).map((b) => {
      const its = items.filter((i) => i.block_id === b.id).sort((x, y) => x.seq - y.seq || x.id - y.id)
      const live = its.filter((i) => !i.void_kind)
      const amt = (i) => n(i.calc_amount ?? i.invoice_amount)
      const contract = b.contract_amount == null ? sum(live, amt) : n(b.contract_amount)
      const recv = sum(live, (i) => n(i.received))
      // 變更設計的增加款有的登成負的扣款，已請會比實收少；收到的一定請過，所以不低於實收
      const got = sum(live, (i) => (refund(i) ? 0 : gross(i))); const billed = got > 0 ? Math.max(got, recv) : got
      const inProgress = b.kind !== '其它'
      return {
        title: b.title, unit: b.unit, kind: b.kind, contract, billed, recv, live,
        billedPct: inProgress && contract ? billed / contract : null, recvPct: inProgress && contract ? recv / contract : null,
        ratio: live.some((i) => i.ratio != null) ? sum(live, (i) => n(i.ratio)) : null, total: sum(live, (i) => (refund(i) ? 0 : amt(i))),
        // 有扣款的表格，合計的扣款與發票只加已請款的
        preCut: -sum(live, (i) => (i.bill_date ? n(i.prepay_deduct) : 0)) || 0,
        cut: sum(live, (i) => (i.bill_date ? (refund(i) ? n(i.invoice_amount) : -n(i.retention_deduct)) : 0)), invoiced: sum(live, (i) => (i.bill_date ? n(i.invoice_amount) : 0)),
        rows: its.map((i, k) => ({
          code: i.code || String(k + 1), name: text(i.name) + (VOID[i.void_kind] || ''), ratio: i.ratio == null ? null : n(i.ratio), amt: refund(i) ? null : amt(i),
          preCut: i.bill_date && n(i.prepay_deduct) ? -n(i.prepay_deduct) : null, cut: refund(i) ? amt(i) : i.bill_date && n(i.retention_deduct) ? -n(i.retention_deduct) : null, inv: i.bill_date ? n(i.invoice_amount) : null, void: !!i.void_kind,
          note: notes ? text(i.note) : '', bill: i.bill_date || null, due: i.bill_date ? dueDate(i) : null,
          paid: i.bill_date && isPaidUp(i) ? i.last_receipt_date || null : null, part: !!i.bill_date && !isPaidUp(i) && n(i.received) !== 0,
          st: !i.bill_date || i.void_kind ? '' : isPaidUp(i) ? 'paid' : 'billed',
        })),
      }
    }).filter((t) => t.rows.length || t.contract)
    // 一覽：土建、機電各一列，只算主約和追加減，和案件頁的進度相同
    const summary = unitsOf(c.mode).map((u) => {
      const ts = tables.filter((t) => t.unit === u && PROGRESS_KINDS.includes(t.kind))
      const contract = sum(ts, (t) => t.contract)
      if (!ts.length) return null
      const done = ts.flatMap((t) => t.live).filter((i) => i.bill_date)
      const last = done.map((i) => i.bill_date).sort().pop() || null
      const names = [...new Set(done.filter((i) => i.bill_date === last).map((i) => text(i.name).replace(/\s*\n\s*/g, '')))]
      return { unit: u, contract, billedPct: contract ? sum(ts, (t) => t.billed) / contract : null, recvPct: contract ? sum(ts, (t) => t.recv) / contract : null,
        last, lastName: names.length > 3 ? `${names.slice(0, 3).join('、')}等 ${names.length} 項` : names.join('、') }
    }).filter(Boolean)
    return { id: c.id, name: c.name, retention, prepay, preLabel: preLabel(c), tables: tables.map(({ live, ...t }) => t), summary }
  })
}
