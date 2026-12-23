// 請收款系統每日備份：每天晚上把資料存到「請收款系統每日備份」資料夾
// 第一次使用：上方函式選「setup」→ 按「執行」→ 允許權限。之後每天自動跑，不用再打開。
const FOLDER_ID = '__FOLDER__'
const URL = 'https://urzdvqychatmxxevxspj.supabase.co/functions/v1/backup'
const KEY = '__KEY__'

function setup() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'dailyBackup').forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(20).nearMinute(45).inTimezone('Asia/Taipei').create()
  dailyBackup()
  console.log('設定完成：之後每天晚上 8 點半到 9 點之間自動備份')
}

function dailyBackup() {
  const day = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd')
  const folder = DriveApp.getFolderById(FOLDER_ID)
  // 兩個檔案各自處理，其中一個失敗不影響另一個；有失敗就丟出錯誤，Google 會寄信通知
  const errors = []
  for (const [f, name] of [['sql', `請收款備份_${day}_完整資料.sql.gz`], ['xlsx', `請收款備份_${day}.xlsx`]]) {
    try {
      const blob = download(f).setName(name)
      const old = []
      for (const it = folder.getFilesByName(name); it.hasNext();) old.push(it.next())
      folder.createFile(blob)
      old.forEach((x) => x.setTrashed(true)) // 同一天重跑時，只留最新一份
      console.log(`已備份 ${name}`)
    } catch (e) { errors.push(`${name}：${e.message}`) }
  }
  if (errors.length) throw new Error('備份失敗 ' + errors.join('；'))
}

function download(f) {
  let last
  for (let i = 0; i < 3; i++) {
    if (i) Utilities.sleep(20000)
    try {
      const r = UrlFetchApp.fetch(`${URL}?f=${f}`, { headers: { 'x-backup-key': KEY }, muteHttpExceptions: true })
      const b = r.getContent()
      if (r.getResponseCode() === 200 && b.length > 10000) return r.getBlob()
      last = new Error(`HTTP ${r.getResponseCode()}，${b.length} bytes`)
    } catch (e) { last = e }
  }
  throw last
}
