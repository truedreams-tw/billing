// 最近看過的案件（存在這台電腦）
export const recentCases = () => { try { return JSON.parse(localStorage.getItem('recentCases') || '[]') } catch { return [] } }
const put = (xs) => { try { localStorage.setItem('recentCases', JSON.stringify(xs.slice(0, 5))) } catch { /* 無法存就算了 */ } }
export const rememberCase = (id) => put([id, ...recentCases().filter((x) => x !== id)])
// 案件改案號或刪除後，從「最近看過」拿掉舊案號
export const forgetCase = (id) => put(recentCases().filter((x) => x !== id))
