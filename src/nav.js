// 換頁紀錄：按上一頁時回到原本的捲動位置、展開狀態，並知道是從哪一頁來的
// 每一筆瀏覽紀錄（history.state）帶 { k: 編號, from: 前一頁 }；k 對得上就是返回，沒有 k 就是新開的頁
let cur = { k: '', from: '' }
let hash = ''          // 目前網址（篩選條件改變時也會更新）
let lastCases = ''     // 最後一次看的案件清單，含篩選條件
let busy = null        // 正在還原捲動位置
const kept = new Map() // 頁面展開、搜尋等狀態，只留在這次開啟期間
const read = () => location.hash.slice(1) || '/'
const key = (k) => `scroll:${k}`
const save = () => { if (!busy && cur.k) { try { sessionStorage.setItem(key(cur.k), String(Math.round(window.scrollY))) } catch { /* 無法存就算了 */ } } }
const isCases = (h) => h.split('?')[0] === '/cases'

function note(h) { hash = h; if (isCases(h)) lastCases = h }

// 換到另一筆紀錄；回傳 true 表示換了
function sync() {
  const s = history.state
  if (s?.k && s.k === cur.k) return false
  if (busy) { busy(); busy = null }
  const from = hash
  if (s?.k) cur = { k: s.k, from: s.from || '' }
  else {
    cur = { k: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, from }
    history.replaceState(cur, '')
  }
  note(read())
  return true
}

// 資料讀回來、頁面夠高之後才捲得到；使用者自己動了就不再搶
function restore(y) {
  if (busy) busy()
  const t0 = Date.now()
  const evs = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const stop = () => { clearInterval(id); evs.forEach((e) => window.removeEventListener(e, stop)); busy = null }
  const id = setInterval(() => {
    const room = document.documentElement.scrollHeight - window.innerHeight
    if (room < y && Date.now() - t0 < 8000) return
    window.scrollTo(0, y)
    stop()
  }, 40)
  evs.forEach((e) => window.addEventListener(e, stop, { passive: true }))
  busy = stop
}

export function startNav(onChange) {
  const first = !cur.k
  if (first) {
    history.scrollRestoration = 'manual'
    sync()
    if (cur.from === read()) cur.from = ''
    const y = saved()
    if (y) restore(y)
  }
  let t = 0
  const onScroll = () => { if (!t) t = setTimeout(() => { t = 0; save() }, 100) }
  // 點連結的當下就記位置：之後內容換掉、頁面變短，捲動值會跑掉
  const onClick = () => save()
  const go = () => {
    clearTimeout(t); t = 0
    if (!sync()) return
    window.__czNavigated = true
    const y = saved()
    onChange(read(), cur.k)
    window.scrollTo(0, 0)
    if (y) restore(y)
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('click', onClick, true)
  window.addEventListener('popstate', go)
  window.addEventListener('hashchange', go)
  window.addEventListener('pagehide', save)
  return () => {
    window.removeEventListener('scroll', onScroll); window.removeEventListener('click', onClick, true)
    window.removeEventListener('popstate', go); window.removeEventListener('hashchange', go); window.removeEventListener('pagehide', save)
  }
}
const saved = () => { try { return Number(sessionStorage.getItem(key(cur.k))) || 0 } catch { return 0 } }

export const navKey = () => cur.k
// 改網址但不換頁（篩選、頁籤）：保留這筆紀錄的編號
export function replaceHash(h) { history.replaceState(history.state, '', `#${h}`); note(h) }
export const keep = { get: (n) => kept.get(`${cur.k}|${n}`), set: (k, n, v) => kept.set(`${k}|${n}`, v), has: (n) => kept.has(`${cur.k}|${n}`) }

// 返回連結：從哪一頁來就回哪一頁；直接開啟或從別處跳來的，回案件清單（帶最後的篩選條件）
const NAMES = { '/cases': '全部案件', '/': '回到每週追蹤', '/overview': '回到總覽', '/reports': '回到報表' }
export function backTo(from, last) {
  const t = NAMES[from.split('?')[0]]
  return t ? { href: `#${from}`, text: t, back: true } : { href: `#${last || '/cases'}`, text: NAMES['/cases'], back: false }
}
export const backLink = () => backTo(cur.from, lastCases)
