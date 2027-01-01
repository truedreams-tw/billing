import { useEffect, useRef, useState } from 'react'
import { sb, money, pct, fmtDate, parseDateInput, todayISO } from '../lib.js'
import { TextField, MoneyField, useAsk, H1, jumpToError, BackLink } from '../ui.jsx'
import { COMPANIES } from '../rules.js'
import { useOp, SaveButtons, parsePct, pctText } from './caseParts.jsx'
import { parsePaste, TAX_RATE } from '../ratioSheet.js'
import { readRatioFile } from '../readSheet.js'
import { isBlankTable, mergeTables, importNotice, monthOf, rowMonth, fillMonths } from '../ratioTables.js'

// 新增案件：上傳付款比例表（Excel／文字型 PDF）→ 帶入 → 核對修改 → 整案一次建立。
// 檔案只在瀏覽器裡讀，不上傳；送進資料庫的只有畫面上核對過的內容，金額一律換成含稅。
const DRAFT = 'newCaseDraft'
let keySeq = 0
const nk = () => `k${Date.now().toString(36)}${++keySeq}`
const emptyRow = () => ({ k: nk(), name: '', ratioT: '', amount: null, forecast: null, note: '' })
export const emptyTable = () => ({ k: nk(), title: '', use: '', kind: '主約', tax: '', civ: null, mep: null, hasPz: false, pz: null, partial: false, rows: [emptyRow(), emptyRow(), emptyRow()], from: '', hint: null, warns: [], skipped: [] })
const blank = () => ({ id: '', name: '', company: '', category: '一般', owner: '', terms: '', prepay: false, preT: '', retention: false, retT: '', retRow: true, basis: '平轉', other: true, tables: [] })
const KIND_L = { 主約: '主約', 附約: '附約（獨立小合約）', 變更設計: '變更設計', 平轉: '機電平轉合約' }
const USES = [['土建', '土建'], ['機電', '機電'], ['共用', '土建＋機電共用同一張表']]

function fromParsed(t, base, file = true) {
  const c = t.contract
  const use = t.shared ? '共用' : t.unit || ''
  const all = c.全 ?? c.土建 ?? c.機電 ?? null
  return {
    ...emptyTable(), use, civ: use === '共用' ? c.土建 : use === '機電' ? null : all, mep: use === '共用' ? c.機電 : use === '機電' ? all : null,
    kind: t.pingzhuan ? '平轉' : '主約', ...(t.pingzhuan ? { use: '機電', civ: null, mep: all } : {}),
    rows: t.rows.map((r) => ({ k: nk(), name: r.name, ratioT: pctText(r.ratio), amount: r.amount, forecast: r.forecast, note: r.note, month: monthOf(r.note) })), dateCol: t.dateCol,
    from: [base, t.sheet].filter(Boolean).join('／'), hint: t.tax, warns: t.warns, skipped: t.skipped, file, sig: JSON.stringify([t.unit, t.contract, t.rows]),
  }
}

const taxed = (v, tax) => (v == null ? null : Math.round(tax === '未稅' ? Number(v) * (1 + TAX_RATE) : Number(v)))
// 整列空白的不建立；只寫了備註也算有填，才不會默默不見
const usedRow = (r) => !!(r.name.trim() || r.ratioT || r.amount || (r.note || '').trim())
const isPreRow = (n) => /預付款|^(工程)?訂金款?$/.test(n || '')
const rateOf = (t) => { const r = parsePct(t); return r > 0 && r < 1 ? r : null }
// 沒填名稱時的表名；變更設計、附約要和主約分得出來
const autoTitle = (unit, kind) => (kind === '平轉' ? '平轉合約付款比例表' : kind === '變更設計' || kind === '附約' ? `${unit}-${kind}工程付款比例表` : `${unit}工程付款比例表`)
export const defTitle = (t) => t.title.trim() || autoTitle(t.use === '機電' ? '機電' : '土建', t.kind)

// 畫面上的一張表 → 要建立的區塊（共用的表拆成土建、機電兩個；有平轉再多一個）
// taken：案件裡已經有的表名，新的表同名時加序號
export function toBlocks(f, taken = []) {
  const ret = f.retention && f.retRow ? rateOf(f.retT) : null
  const out = []
  for (const t of f.tables) {
    const mk = (unit, kind, amt, title) => {
      const contract = taxed(amt, t.tax)
      const items = t.rows.filter(usedRow).map((r) => {
        const ratio = parsePct(r.ratioT)
        return { name: r.name.trim(), ratio: ratio ?? null, amount: ratio == null ? taxed(r.amount, t.tax) : null, forecast: r.forecast || null, note: r.note || null }
      })
      if (ret && contract && t.kind !== '附約' && !items.some((i) => /保留款/.test(i.name))) items.push({ name: '核退保留款', ratio: null, amount: Math.round(contract * ret), forecast: null, note: `合約金額 × ${pct(ret)}，實際以各期扣款合計為準` })
      return { title, unit, kind, contract, partial: t.partial, source: t.from || '手動輸入', items }
    }
    const shared = t.use === '共用'
    const suffix = t.title.trim() && shared ? `${t.title.trim()}-` : ''
    if (shared || t.use === '土建') out.push(mk('土建', t.kind, t.civ, shared ? `${suffix}${autoTitle('土建', t.kind)}` : defTitle(t)))
    if (shared || t.use === '機電') out.push(mk('機電', t.kind, t.mep, shared ? `${suffix}${autoTitle('機電', t.kind)}` : defTitle(t)))
    if (t.hasPz && t.use !== '土建' && t.kind === '主約') out.push(mk('機電', '平轉', t.pz, `${suffix}平轉合約付款比例表`))
  }
  // 同名的表加上序號，案件頁才分得出來
  const seen = new Set(taken)
  out.forEach((b) => { const t0 = b.title; for (let n = 2; seen.has(b.title); n++) b.title = `${t0}（${n}）`; seen.add(b.title) })
  return out
}
export function modeOf(f) {
  if (f.tables.some((t) => t.use === '共用')) return '土機合併'
  const u = new Set(f.tables.map((t) => t.use))
  return u.has('土建') && u.has('機電') ? '土機分開' : u.has('機電') ? '機電' : '土建'
}
export const ratioSum = (t) => t.rows.reduce((s, r) => s + (parsePct(r.ratioT) || 0), 0)

// 一張表的問題（擋下建立）：[[欄位代號, 訊息], …]
export function tableProblems(t, f) {
  const p = []
  if (isBlankTable(t) && !t.partial) p.push(['rows', '這張表還沒填內容，用不到請按「移除這張表」'])
  if (!t.kind) p.push(['kind', '請選合約性質'])
  if (!t.use) p.push(['use', '請選這張表是土建、機電還是共用'])
  if (!t.tax) p.push(['tax', '請選合約金額是含稅還是未稅'])
  const need = [[t.use === '共用' || t.use === '土建', t.civ, '土建合約金額', 'civ'], [t.use === '共用' || t.use === '機電', t.mep, t.kind === '平轉' ? '平轉合約金額' : '機電合約金額', 'mep'], [t.hasPz && t.use !== '土建' && t.kind === '主約', t.pz, '平轉合約金額', 'pz']]
  need.forEach(([on, v, l, k]) => { if (on && !(Number(v) > 0)) p.push([k, `請填${l}`]) })
  if (t.kind === '平轉' && t.use !== '機電') p.push(['use', '平轉合約請選「機電」'])
  const rows = t.rows.filter(usedRow)
  if (!rows.length && !t.partial && !isBlankTable(t)) p.push(['rows', '還沒有請款項目'])
  const names = new Set()
  rows.forEach((r, i) => {
    const at = `第 ${t.rows.indexOf(r) + 1} 列`; const n = r.name.trim(); const q = parsePct(r.ratioT)
    if (!n) p.push([`name${r.k}`, `${at}沒有項目名稱`])
    else if (n.length > 120) p.push([`name${r.k}`, `${at}項目名稱太長（最多 120 字）`])
    else if (names.has(n)) p.push([`name${r.k}`, `${at}「${n}」和前面同名，請加上期別或 -2 區分`])
    names.add(n)
    if (q === undefined || (q != null && (q <= 0 || q > 1))) p.push([`ratio${r.k}`, `${at}的比例要介於 0 到 100 之間`])
    if (q == null && r.ratioT === '' && !(Number(r.amount) > 0)) p.push([`ratio${r.k}`, `${at}沒有比例也沒有金額`])
    if (q == null && r.amount && t.use === '共用') p.push([`ratio${r.k}`, `${at}沒有比例：土建、機電共用的表每一列都要有比例`])
    if (r.dateBad) p.push([`date${r.k}`, `${at}的預估請款日看不懂`])
    return i
  })
  const sum = ratioSum(t); const pre = f.prepay ? rateOf(f.preT) : null
  if (rows.length && Math.abs(sum - 1) > 0.0001 && !(pre && Math.abs(sum - 1 - pre) <= 0.0001) && !(t.partial && sum < 1)) {
    p.push(['sum', sum > 1
      ? `比例合計 ${pct(sum)}，超過 100%。${f.prepay ? '扣掉預付款比例後仍不是 100%' : '如果預付款是另外計算、之後逐期扣回，請在案件資料勾「逐期扣回預付款」'}`
      : `比例合計 ${pct(sum)}，不到 100%。如果是每期估驗後才知道金額，請勾「先不滿 100%」`])
  }
  return p
}
export function caseProblems(f) {
  const p = []
  if (!f.id.trim()) p.push(['id', '請填案號'])
  else if (/[\s/?#%&\\]/.test(f.id.trim())) p.push(['id', '案號不可有空格或 / ? # % & 符號'])
  if (!f.name.trim()) p.push(['name', '請填案名'])
  if (!f.company) p.push(['company', '請選公司別'])
  if (f.prepay && !rateOf(f.preT)) p.push(['pre', '請填預付款扣回比例'])
  if (f.retention && !rateOf(f.retT)) p.push(['ret', '請填保留款比例'])
  if (!f.tables.length) p.push(['tables', '請上傳付款比例表，或手動新增一張表'])
  return p
}

// 按過建立以後才標紅：{ 欄位代號: 訊息 }；直接看目前內容，改好就消失
const marks = (tried, probs) => (tried ? Object.fromEntries([...probs].reverse()) : {})
// 按建立時有問題：標出紅字後捲到第一個
export function useTried() {
  const [n, setN] = useState(0)
  useEffect(() => { if (n) jumpToError() }, [n])
  return [n > 0, () => setN((x) => x + 1), () => setN(0)]
}

// 加表：匯入、沿用時移開沒填的空白表，再捲到第一張新表；手動新增只是接在後面
// 匯入是非同步的，用 ref 拿最新的清單，讀檔時改的內容才不會被蓋掉
export function useAddTables(tables, setTables) {
  const now = useRef(tables)
  now.current = tables
  const [hint, setHint] = useState(null) // { k: 哪一張表, text, err }
  useEffect(() => {
    if (!hint) return
    const el = document.getElementById(`nc-${hint.k}`)
    el?.scrollIntoView({ block: 'start' }); el?.focus({ preventScroll: true })
  }, [hint])
  const add = (ts, errs = []) => {
    if (!ts.length) return
    if (ts.every(isBlankTable)) { setTables((x) => [...x, ...ts]); return setHint({ k: ts[0].k, text: '' }) }
    const r = mergeTables(now.current, ts)
    setTables(() => r.tables)
    return setHint({ k: r.first.k, text: importNotice(r), err: errs.length ? `有 ${errs.length} 個檔案沒有帶入：\n${errs.join('\n')}` : '' })
  }
  return [add, (k) => (hint?.k === k ? hint : null)]
}
// 空白表直接移除，有內容的先問
export const removeAsk = async (ask, t, i) => isBlankTable(t) || ask({ title: `移除第 ${i + 1} 張表？`, body: `${t.from || defTitle(t)}，共 ${t.rows.length} 列。`, ok: '移除' })

export default function NewCase() {
  const [f, setF] = useState(() => { try { return { ...blank(), ...JSON.parse(sessionStorage.getItem(DRAFT) || '{}') } } catch { return blank() } })
  const [restored] = useState(() => { try { return !!sessionStorage.getItem(DRAFT) } catch { return false } })
  const [ids, setIds] = useState([])
  const [tried, markTried, resetTried] = useTried()
  const [askEl, ask] = useAsk()
  const o = useOp()
  const saved = useRef(false)
  const dirty = !!(f.id || f.name || f.tables.length)
  useEffect(() => { sb.from('cases').select('id,name').then(({ data }) => setIds(data || [])) }, [])
  useEffect(() => { try { if (saved.current) return; if (dirty) sessionStorage.setItem(DRAFT, JSON.stringify(f)); else sessionStorage.removeItem(DRAFT) } catch { /* 無法暫存就算了 */ } }, [f, dirty])
  const set = (patch) => { o.setErr(''); setF((x) => ({ ...x, ...patch })) }
  const setT = (k, patch) => { o.setErr(''); setF((x) => ({ ...x, tables: x.tables.map((t) => (t.k === k ? { ...t, ...patch } : t)) })) }
  const [add, hintOf] = useAddTables(f.tables, (fn) => { o.setErr(''); setF((x) => ({ ...x, tables: fn(x.tables) })) })

  const dupId = ids.find((c) => c.id.toUpperCase() === f.id.trim().toUpperCase())
  const dupName = ids.find((c) => c.name === f.name.trim())
  const probs = [...caseProblems(f), ...(dupId ? [['id', `案號 ${dupId.id} 已經是「${dupId.name}」`]] : []), ...(dupName ? [['name', `已經有案件叫「${dupName.name}」（${dupName.id}）`]] : [])]
  const at = marks(tried, probs)
  const tProbs = f.tables.map((t) => tableProblems(t, f))
  const count = probs.length + tProbs.reduce((s, x) => s + x.length, 0)
  const blocks = toBlocks(f)
  const anyPz = blocks.some((b) => b.kind === '平轉')
  const total = blocks.filter((b) => !(anyPz && b.unit === '機電' && b.kind === (f.basis === '平轉' ? '主約' : '平轉'))).reduce((s, b) => s + (b.contract || 0), 0)

  const done = (d) => {
    saved.current = true
    try { sessionStorage.removeItem(DRAFT) } catch { /* 無法清除就算了 */ }
    location.hash = `#/case/${encodeURIComponent(d?.id || f.id.trim())}`
  }
  const save = async () => {
    if (count) { markTried(); return o.setErr(`還有 ${count} 個地方要處理，處理完才能建立`) }
    const n = blocks.reduce((s, b) => s + b.items.length, 0)
    if (!await ask({ title: `建立「${f.name.trim()}」？`, body: `案號 ${f.id.trim()}，${blocks.length} 個合約區塊、${n} 個請款項目，合約含稅合計 ${money(total)}。`, ok: '建立案件', cancel: '回去檢查', safe: true })) return undefined
    return o.run('create_case', {
      p_case: { id: f.id.trim(), name: f.name.trim(), company: f.company, category: f.category, mode: modeOf(f), mep_revenue_basis: f.basis, owner_name: f.owner || null, payment_terms: f.terms || null,
        has_prepay: f.prepay, prepay_rate: f.prepay ? rateOf(f.preT) : null, has_retention: f.retention, retention_rate: f.retention ? rateOf(f.retT) : null },
      p_blocks: [...blocks, ...(f.other ? [{ title: '其它', unit: modeOf(f) === '機電' ? '機電' : '土建', kind: '其它', contract: null, items: [] }] : [])],
    }, done)
  }
  const clear = async () => {
    if (!await ask({ title: '清除重填？', body: '目前填的案件資料和比例表都會清掉。', ok: '清除' })) return
    setF(blank()); resetTried(); o.setErr('')
  }

  return (
    <>
      <BackLink />
      <H1 help="m-newcase" doc="新增案件">新增案件</H1>
      {restored && dirty && <p className="muted">已帶回上次還沒建立的內容。<button type="button" className="linkbtn" onClick={clear}>清除重填</button></p>}

      <section className="nc-sec">
        <h2>1. 案件資料</h2>
        <div className="grid2">
          <TextField label="案號" value={f.id} onChange={(v) => set({ id: v })} plain hint="例如 AA138；之後可以改" error={dupId ? `這個案號已經是「${dupId.name}」` : at.id} />
          <TextField label="案名" value={f.name} onChange={(v) => set({ name: v })} error={dupName ? `已經有同名案件（${dupName.id}）` : at.name} />
          <div className="cz-field"><label htmlFor="nc-co">公司別</label>
            <select id="nc-co" aria-invalid={!!at.company} value={f.company} onChange={(e) => set({ company: e.target.value })}><option value="">請選擇</option>{COMPANIES.map((x) => <option key={x}>{x}</option>)}</select>{at.company && <p className="cz-error">{at.company}</p>}</div>
          <div className="cz-field"><label htmlFor="nc-cat">案件性質</label>
            <select id="nc-cat" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="一般">一般</option><option value="自建">自建（不計營業額）</option></select></div>
          <TextField label="業主" value={f.owner} onChange={(v) => set({ owner: v })} />
          <TextField label="付款條件" value={f.terms} onChange={(v) => set({ terms: v })} hint="例如：每月 25 日前請款，次月 10 日付款" />
        </div>
        <label className="check"><input type="checkbox" checked={f.prepay} onChange={(e) => set({ prepay: e.target.checked })} /> 逐期扣回預付款</label>
        {f.prepay && <div className="nc-sub"><TextField label="每期扣回比例（%）" value={f.preT} onChange={(v) => set({ preT: v })} plain error={at.pre} hint="例如預付 30%、之後每期扣回 30%，填 30。比例合計可以是 100% 或 130%" /></div>}
        <label className="check"><input type="checkbox" checked={f.retention} onChange={(e) => set({ retention: e.target.checked })} /> 每期扣保留款</label>
        {f.retention && <div className="nc-sub">
          <TextField label="保留款比例（%）" value={f.retT} onChange={(v) => set({ retT: v })} plain error={at.ret} hint="例如 5" />
          <label className="check"><input type="checkbox" checked={f.retRow} onChange={(e) => set({ retRow: e.target.checked })} /> 每張主約、平轉表最後加一列「核退保留款」，才追得到這筆錢</label>
        </div>}
        <label className="check"><input type="checkbox" checked={f.other} onChange={(e) => set({ other: e.target.checked })} /> 建立「其它」區塊（空污費等代收代付，不計營業額）</label>
      </section>

      <section className="nc-sec">
        <h2>2. 付款比例表</h2>
        <TableSource onAdd={add} />
        {f.tables.map((t, i) => <TableCard key={t.k} t={t} no={i + 1} f={f} probs={tProbs[i]} tried={tried} hint={hintOf(t.k)}
          set={(p) => setT(t.k, p)} onRemove={async () => { if (await removeAsk(ask, t, i)) set({ tables: f.tables.filter((x) => x.k !== t.k) }) }} />)}
      </section>

      {f.tables.length > 0 && <section className="nc-sec">
        <h2>3. 確認後建立</h2>
        {anyPz && <div className="cz-field nc-sub"><label htmlFor="nc-basis">機電營業額依</label>
          <select id="nc-basis" value={f.basis} onChange={(e) => set({ basis: e.target.value })}><option value="平轉">平轉合約金額</option><option value="原機電">原機電合約金額</option></select></div>}
        <div className="cz-tablewrap"><table className="cz-table">
          <thead><tr><th>合約區塊</th><th>性質</th><th className="num">項目</th><th className="num">合約金額（含稅）</th></tr></thead>
          <tbody>
            {blocks.map((b, i) => <tr key={i}><td>{b.unit}｜{b.title}</td><td>{b.kind}</td><td className="num">{b.items.length}</td><td className="num">{money(b.contract)}</td></tr>)}
            <tr className="sum"><td><b>合計{anyPz ? `（機電以${f.basis === '平轉' ? '平轉' : '原機電'}計）` : ''}</b></td><td /><td className="num" /><td className="num"><b>{money(total)}</b></td></tr>
          </tbody>
        </table></div>
        {probs.length > 0 && <ul className="nc-probs">{probs.map(([, m]) => <li key={m}>{m}</li>)}</ul>}
        {tProbs.map((p, i) => p.length > 0 && <p key={i} className="nc-left">第 {i + 1} 張表還有 {p.length} 個地方要處理：{p[0][1]}{p.length > 1 ? '…' : ''}</p>)}
        {!count && <p className="ok-line">檢核通過，可以建立。</p>}
        {o.err && <p className="err" role="alert">{o.err}</p>}
        <div className="cz-actions"><SaveButtons o={o} closeIt={() => { location.hash = '#/cases' }} label="建立案件" onSave={save} onOk={done} /></div>
      </section>}
      {askEl}
    </>
  )
}

// 比例表的三種來源：上傳檔案、從 Excel 貼上、手動（新增案件和既有案件加合約共用）
export function TableSource({ onAdd: add, children }) {
  const [reading, setReading] = useState(false)
  const [ferr, setFerr] = useState('')
  const [paste, setPaste] = useState(null)
  const fileRef = useRef(null)
  const onFiles = async (list) => {
    setFerr(''); setReading(true)
    const errs = []; const got = []
    for (const file of list) {
      try { const { base, tables } = await readRatioFile(file); got.push(...tables.map((t) => fromParsed(t, base))) } catch (e) { errs.push(`${file.name}：${e.message}`) }
    }
    setReading(false); setFerr(errs.join('\n')); add(got, errs)
    if (fileRef.current) fileRef.current.value = ''
  }
  const onPaste = () => {
    const ts = parsePaste(paste || '')
    if (!ts.length) return setFerr('貼上的內容看不出項目和比例，請連標題列一起複製')
    setFerr(''); setPaste(null); add(ts.map((t) => fromParsed(t, '', false)))
    return undefined
  }
  return (
    <>
      <p className="muted">可以一次選多個檔案；檔案只在這台電腦的瀏覽器裡讀，不會上傳。</p>
      <div className="nc-add">
        <input ref={fileRef} id="nc-file" className="sr-only" type="file" multiple accept=".xlsx,.xlsm,.xls,.pdf" onChange={(e) => onFiles([...e.target.files])} />
        <button type="button" className="cz-btn cz-btn--primary" disabled={reading} onClick={() => fileRef.current.click()}>{reading ? '讀取中…' : '上傳 Excel 或 PDF'}</button>
        <button type="button" className="cz-btn" onClick={() => setPaste(paste == null ? '' : null)}>從 Excel 貼上</button>
        <button type="button" className="cz-btn" onClick={() => add([emptyTable()])}>手動新增一張表</button>
        {children}
      </div>
      {paste != null && <div className="nc-paste">
        <TextField label="把比例表（含標題列）複製後貼在這裡" multiline value={paste} onChange={setPaste} />
        <button type="button" className="cz-btn cz-btn--sm" disabled={!paste.trim()} onClick={onPaste}>帶入</button>
      </div>}
      {ferr && <p className="err nc-pre" role="alert">{ferr}</p>}
    </>
  )
}

export function TableCard({ t, no, f, probs, tried, hint, set, onRemove, kinds = ['主約', '附約', '平轉'] }) {
  const at = marks(tried, probs)
  const base = t.use === '機電' ? taxed(t.mep, t.tax) : taxed(t.civ, t.tax)
  const mep = t.use === '共用' ? taxed(t.mep, t.tax) : null
  const sum = ratioSum(t)
  const setRow = (k, patch) => set({ rows: t.rows.map((r) => (r.k === k ? { ...r, ...patch } : r)) })
  const insert = (i) => set({ rows: [...t.rows.slice(0, i + 1), emptyRow(), ...t.rows.slice(i + 1)] })
  const amtHint = (v) => (v && t.tax === '未稅' ? `含稅 ${money(taxed(v, t.tax))}` : '')
  const preRow = f.prepay && t.rows.some((r) => isPreRow(r.name))
  return (
    <div className="nc-card" id={`nc-${t.k}`} tabIndex={-1} role="group" aria-label={`第 ${no} 張表`}>
      {hint?.text && <p className="ok-line nc-new" role="status">{hint.text}</p>}
      {hint?.err && <p className="err nc-pre" role="alert">{hint.err}</p>}
      <div className="blk-hd">
        <h3>第 {no} 張表</h3>
        <span className="muted">{t.from || '手動輸入'}・{t.rows.length} 列</span>
        <button type="button" className="linkbtn danger-link" onClick={onRemove}>移除這張表</button>
      </div>
      {t.warns.map((w) => <p key={w} className="warn-line">{w}</p>)}
      {t.skipped.length > 0 && <p className="warn-line">沒有比例也沒有金額，沒有帶入的文字：{t.skipped.slice(0, 8).join('、')}{t.skipped.length > 8 ? ` 等 ${t.skipped.length} 個` : ''}</p>}
      <div className="grid2">
        <div className="cz-field"><label htmlFor={`u${t.k}`}>這張表是</label>
          <select id={`u${t.k}`} aria-invalid={!!at.use} value={t.use} onChange={(e) => {
            const use = e.target.value; const v = t.civ ?? t.mep
            set({ use, ...(use === '土建' ? { civ: v, mep: null } : use === '機電' ? { mep: t.use === '共用' ? t.mep : v, civ: null } : {}) })
          }}><option value="">請選擇</option>{USES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{at.use && <p className="cz-error">{at.use}</p>}</div>
        <div className="cz-field"><label htmlFor={`d${t.k}`}>合約性質</label>
          <select id={`d${t.k}`} aria-invalid={!!at.kind} value={t.kind} onChange={(e) => {
            const kind = e.target.value
            set({ kind, hasPz: false, ...(kind === '平轉' && t.use !== '機電' ? { use: '機電', mep: t.mep ?? t.civ, civ: null } : {}) })
          }}>{!t.kind && <option value="">請選擇</option>}{kinds.map((k) => <option key={k} value={k}>{KIND_L[k]}</option>)}</select>{at.kind && <p className="cz-error">{at.kind}</p>}</div>
        <TextField label="表的名稱" value={t.title} onChange={(v) => set({ title: v })} hint={t.title.trim() ? '' : t.use === '共用' ? `空白＝「${autoTitle('土建', t.kind)}」和「${autoTitle('機電', t.kind)}」` : `空白＝「${defTitle(t)}」`} />
      </div>
      <fieldset className="cz-field nc-tax" data-bad={!!at.tax}>
        <legend>合約金額是含稅還是未稅</legend>
        <div className="seg" role="group" aria-label="含稅或未稅">
          {['含稅', '未稅'].map((x) => <button key={x} type="button" className="cz-btn cz-btn--sm" aria-pressed={t.tax === x} onClick={() => set({ tax: x })}>{x}</button>)}
        </div>
        {at.tax && <p className="cz-error">{at.tax}</p>}
        <p className="cz-hint">{t.hint ? `比例表上寫「${t.hint.text}」，看起來是${t.hint.tax}，請確認後點選。` : '比例表上沒有寫，請對照合約。'}{t.tax === '未稅' ? '系統會加 5% 稅金後登錄。' : ''}</p>
      </fieldset>
      <div className="grid2">
        {(t.use === '土建' || t.use === '共用' || !t.use) && <MoneyField label={t.use ? '土建合約金額' : '合約金額'} value={t.civ} onChange={(v) => set({ civ: v })} error={at.civ} hint={amtHint(t.civ)} />}
        {(t.use === '機電' || t.use === '共用') && <MoneyField label={t.kind === '平轉' ? '平轉合約金額' : '機電合約金額'} value={t.mep} onChange={(v) => set({ mep: v })} error={at.mep} hint={amtHint(t.mep)} />}
        {t.hasPz && <MoneyField label="平轉合約金額" value={t.pz} onChange={(v) => set({ pz: v })} error={at.pz} hint={amtHint(t.pz) || '期別、比例和機電相同'} />}
      </div>
      {t.kind === '主約' && (t.use === '機電' || t.use === '共用') && <label className="check"><input type="checkbox" checked={t.hasPz} onChange={(e) => set({ hasPz: e.target.checked })} /> 機電有平轉合約，期別和比例相同、金額不同（同事只登機電，平轉自動帶入）</label>}
      <label className="check"><input type="checkbox" checked={t.partial} onChange={(e) => set({ partial: e.target.checked })} /> 每期估驗後才知道金額，先不滿 100%，之後逐期新增</label>

      <MonthFill t={t} set={set} />
      <div className="cz-tablewrap stack nc-rows">
        <table className="cz-table">
          <thead><tr><th className="nc-no">列</th><th>項目名稱</th><th className="num">比例（%）</th><th className="num">{t.use === '共用' ? '土建金額（含稅）' : '金額（含稅）'}</th>{t.use === '共用' && <th className="num">機電金額（含稅）</th>}<th>預估請款日</th><th><span className="sr-only">動作</span></th></tr></thead>
          <tbody>{t.rows.map((r, i) => {
            const q = parsePct(r.ratioT)
            return (
              <tr key={r.k}>
                <td className="nc-no">{i + 1}</td>
                <td className="nc-name"><input aria-label={`第 ${i + 1} 列項目名稱`} aria-invalid={!!at[`name${r.k}`]} value={r.name} onChange={(e) => setRow(r.k, { name: e.target.value })} />{(r.note || r.noteOpen) && <label className="nc-note"><span>備註</span><input aria-label={`第 ${i + 1} 列備註`} value={r.note || ''} autoFocus={!!r.noteNew}
                  onChange={(e) => setRow(r.k, { note: e.target.value, noteOpen: true })} onBlur={() => setRow(r.k, { noteOpen: false, noteNew: false })} /></label>}</td>
                <td className="num half" data-l="比例（%）"><input className="money nc-pct" inputMode="decimal" aria-label={`第 ${i + 1} 列比例`} aria-invalid={!!at[`ratio${r.k}`] || q === undefined || q <= 0 && q != null || q > 1} value={r.ratioT} onChange={(e) => setRow(r.k, { ratioT: e.target.value })} /></td>
                <td className="num half" data-l={t.use === '共用' ? '土建金額' : '金額'}>{q != null ? (base ? money(q * base) : '') : r.ratioT === '' ? <AmountCell row={i + 1} value={r.amount} onChange={(v) => setRow(r.k, { amount: v })} /> : ''}</td>
                {t.use === '共用' && <td className="num half" data-l="機電金額">{q != null && mep ? money(q * mep) : ''}</td>}
                <td className="half" data-l="預估請款日"><DateCell key={r.auto || ''} row={i + 1} value={r.forecast} onChange={(d, bad) => setRow(r.k, { forecast: d, dateBad: bad })} /></td>
                <td className="nc-act">{!r.note && !r.noteOpen && <button type="button" className="linkbtn" onClick={() => setRow(r.k, { noteOpen: true, noteNew: true })}>加備註</button>}<button type="button" className="linkbtn" onClick={() => insert(i)}>下方加列</button><button type="button" className="linkbtn danger-link" onClick={() => set({ rows: t.rows.filter((x) => x.k !== r.k) })}>刪除</button></td>
              </tr>
            )
          })}
          <tr className="sum"><td className="nc-no" /><td><b>合計</b></td><td className="num half" data-l="比例合計"><b>{pct(sum)}</b></td><td className="num half" data-l="金額"><b>{base ? money(sum * base) : ''}</b></td>{t.use === '共用' && <td className="num half" data-l="機電金額"><b>{mep ? money(sum * mep) : ''}</b></td>}<td /><td /></tr>
          </tbody>
        </table>
      </div>
      <button type="button" className="cz-btn cz-btn--sm mob-wide" onClick={() => set({ rows: [...t.rows, emptyRow()] })}>＋加一列</button>
      {preRow && sum > 1.0001 && !probs.some((p) => p[0] === 'sum') && <p className="muted">比例合計 {pct(sum)}＝工程款 100%＋預付款 {f.preT}%，之後逐期扣回，正確。</p>}
      {probs.length > 0
        ? <ul className={`nc-probs${tried ? ' bad' : ''}`}>{probs.slice(0, 8).map(([, m], i) => <li key={i}>{m}</li>)}{probs.length > 8 && <li>還有 {probs.length - 8} 個</li>}</ul>
        : <p className="ok-line">這張表檢核通過</p>}
    </div>
  )
}

// 日期只寫年月：不知道是付款還是請款，讓使用者整張表選一次
const MONTHS = [['當月', '當月最後一天'], ['前月', '前一個月最後一天'], ['不帶入', '不帶入']]
function MonthFill({ t, set }) {
  const ms = t.rows.filter(rowMonth)
  if (!ms.length) return null
  const n = ms.filter((r) => r.auto && r.forecast === r.auto)
  const past = n.filter((r) => r.auto < todayISO()).length
  return (
    <fieldset className="cz-field nc-tax nc-month">
      <legend>{t.dateCol ? `比例表的「${t.dateCol}」` : '比例表的日期'}只寫年月（{ms.length} 列），預估請款日要怎麼帶入</legend>
      <div className="seg" role="group" aria-label="預估請款日帶入方式">
        {MONTHS.map(([v, l]) => <button key={v} type="button" className="cz-btn cz-btn--sm" aria-pressed={t.monthFill === v} onClick={() => set({ monthFill: v, rows: fillMonths(t.rows, v) })}>{l}</button>)}
      </div>
      <p className="cz-hint">{n.length ? `已帶入 ${n.length} 列，每列都可以再改。${past ? `其中 ${past} 列的日期已經過了，請核對。` : ''}` : '寫的是請款日就選當月；是付款日、請款會早一個月，就選前一個月。自己填過的日期不會被改。'}</p>
    </fieldset>
  )
}

// 沒有比例的項目才直接填金額（依這張表的含稅／未稅）
function AmountCell({ value, onChange, row }) {
  const [t, setT] = useState(value == null ? '' : money(value))
  useEffect(() => { setT(value == null ? '' : money(value)) }, [value])
  return <input className="money nc-amt" inputMode="numeric" aria-label={`第 ${row} 列金額`} value={t} onChange={(e) => setT(e.target.value)}
    onBlur={() => { const n = Number(t.replace(/[,\s元]/g, '')); onChange(t.trim() === '' || Number.isNaN(n) ? null : Math.round(n)) }} />
}
function DateCell({ value, onChange, row }) {
  const [t, setT] = useState(fmtDate(value))
  const [bad, setBad] = useState(false)
  useEffect(() => { if (value) setT(fmtDate(value)) }, [value])
  return <input className="nc-date" inputMode="decimal" aria-label={`第 ${row} 列預估請款日`} placeholder="可空白" aria-invalid={bad} value={t} onChange={(e) => setT(e.target.value)}
    onBlur={() => { const r = parseDateInput(t); setBad(!!r.error); if (!r.error) setT(fmtDate(r.date)); onChange(r.date || null, !!r.error) }} />
}
