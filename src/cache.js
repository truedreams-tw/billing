// 看過的頁面先顯示上次讀到的資料，同時在背後重新讀取
// 只留在記憶體；自己存過任何資料、登出或換帳號就全部清掉，才不會看到存檔前的舊內容
const box = new Map()
let gen = 0
export const clearCache = () => { box.clear(); gen += 1 }
// 超過 10 分鐘就不先顯示，避免看到太舊的內容
export const KEEP_MS = 600000
export const cached = (k, now = Date.now()) => { const c = k && box.get(k); return c && now - c.at < KEEP_MS ? c.data : null }
// 讀取開始時先記下 stamp，讀完再存；中間有人存檔就不留
export const stamp = () => gen
export const remember = (k, data, g, at = Date.now()) => { if (k && g === gen) box.set(k, { data, at }) }
// 這個請求會不會改到資料（查詢用的函式不算）
const READS = ['user_status', 'op_status', 'site_items']
export const isWrite = (url, method = 'GET') => !['GET', 'HEAD'].includes(method.toUpperCase()) && /\/(rest|functions)\/v1\//.test(url) && !READS.some((f) => url.includes(`/rpc/${f}`))

// 分頁讀取：記得同一種查詢上次有幾頁，下次就同時讀，不用一頁等一頁
export const PAGE = 1000
// 只記頁數（不含任何資料），存在瀏覽器裡，重新開啟後第一次也能同時讀
const PK = 'bill-pages'
const pages = new Map()
try { Object.entries(JSON.parse(localStorage.getItem(PK)) || {}).forEach(([k, n]) => n > 0 && n < 50 && pages.set(k, n)) } catch { /* 沒有就從一頁開始 */ }
const setPages = (k, n) => {
  if (pages.get(k) === n) return
  pages.set(k, n)
  try { localStorage.setItem(PK, JSON.stringify(Object.fromEntries(pages))) } catch { /* 存不了不影響讀取 */ }
}
export async function readAll(getPage, kind) {
  const out = []
  for (let from = 0, n = pages.get(kind) || 1; ; from += n, n = 1) {
    const got = await Promise.all(Array.from({ length: n }, (_, i) => getPage((from + i) * PAGE, (from + i + 1) * PAGE - 1)))
    const end = got.findIndex((x) => x.length < PAGE)
    out.push(...(end < 0 ? got : got.slice(0, end + 1)).flat())
    if (end >= 0) { if (kind) setPages(kind, from + end + 1); return out }
  }
}
// 查詢的種類：資料表＋欄位名稱，不含條件的值（日期、案號會變）
export const kindOf = (u) => `${u.pathname}?${[...u.searchParams.keys()].sort().join()}|${u.searchParams.get('select')?.length || 0}`
