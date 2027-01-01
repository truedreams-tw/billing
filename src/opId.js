// 作業編號：資料庫用它擋重複送出，同一個編號只會存一次。
// 存檔失敗要沿用同一個編號重試；存好之後一定要換新的，否則同一個表單的下一筆會被當成重送，畫面顯示成功、資料卻沒進去
export function opIds(make) {
  let id = make()
  return { cur: () => id, next: () => { id = make() } }
}
