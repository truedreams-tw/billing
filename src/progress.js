// 各案請款進度明細（給沒有帳號的其他部門看）：從案件、區塊、項目整理成匯出用的資料。
// 只取對外需要的欄位；內控／工地預估日、逾期原因、追蹤備註、承辦、發票號碼一律不帶出。
import { isPaidUp, dueDate, unitsOf } from './rules.js'
import { PROGRESS_KINDS } from './pages/caseCalc.js'

const n = (v) => Number(v || 0)
const VOID = { 作廢: '（已作廢）', 併入主約: '（已併入主約）' }
// 一筆請款佔合約的金額：發票金額加回扣掉的預付款、保留款，和案件頁「已請」同一口徑
const gross = (i) => (i.bill_date ? n(i.invoice_amount) + n(i.prepay_deduct) + n(i.retention_deduct) : 0)
const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0)
// 項目名稱裡直接寫的金額（如「空污費$1,234+手續費$15」），不含金額的版本要拿掉
export const hideMoney = (s) => String(s || '').replace(/(?:NT)?[$＄]\s*[\d,，.]*\d(?:\s*元)?/gi, '').replace(/\d{1,3}(?:,\d{3})+(?:\s*元)?/g, '')

export function progressCases({ cases, blocks, items, amounts = true, notes = false }) {
  const text = (s) => (amounts ? s || '' : hideMoney(s))
  return cases.map((c) => {
    // 平轉是公司內部的金額，對外只列跟業主請款的機電合約
    const tables = blocks.filter((b) => b.case_id === c.id && b.kind !== '平轉').sort((a, b) => a.seq - b.seq).map((b) => {
      const its = items.filter((i) => i.block_id === b.id).sort((x, y) => x.seq - y.seq || x.id - y.id)
      const live = its.filter((i) => !i.void_kind)
      const amt = (i) => n(i.calc_amount ?? i.invoice_amount)
      const contract = b.contract_amount == null ? sum(live, amt) : n(b.contract_amount)
      const recv = sum(live, (i) => n(i.received))
      // 變更設計的增加款有的登成負的扣款，已請會比實收少；收到的一定請過，所以不低於實收
      const got = sum(live, gross); const billed = got > 0 ? Math.max(got, recv) : got
      const inProgress = b.kind !== '其它'
      return {
        title: b.title, unit: b.unit, kind: b.kind, contract, billed, recv, live,
        billedPct: inProgress && contract ? billed / contract : null, recvPct: inProgress && contract ? recv / contract : null,
        ratio: live.some((i) => i.ratio != null) ? sum(live, (i) => n(i.ratio)) : null, total: sum(live, amt),
        rows: its.map((i, k) => ({
          code: i.code || String(k + 1), name: text(i.name) + (VOID[i.void_kind] || ''), ratio: i.ratio == null ? null : n(i.ratio), amt: amt(i), void: !!i.void_kind,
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
    return { id: c.id, name: c.name, tables: tables.map(({ live, ...t }) => t), summary }
  })
}
