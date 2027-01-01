// 每週最後一個上班日早上 8:30 左右，把「各案請款進度明細」寄給財務部
// 放在「請收款系統每日備份」同一個專案裡的新檔案，共用那邊的 KEY。
// 第一次使用：上方函式選「setupWeekly」→ 按「執行」→ 允許權限。會先寄一封試寄信給自己，之後自動跑。
// 收件人、正式啟用的開關、上班日曆都在系統裡，改那些不用動這支程式。
const WEEKLY_URL = 'https://urzdvqychatmxxevxspj.supabase.co/functions/v1/weekly-progress'

function setupWeekly() {
  const mine = ['weeklyMail', 'weeklyRetry']
  ScriptApp.getProjectTriggers().filter((t) => mine.includes(t.getHandlerFunction())).forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('weeklyMail').timeBased().everyDays(1).atHour(8).nearMinute(30).inTimezone('Asia/Taipei').create()
  ScriptApp.newTrigger('weeklyRetry').timeBased().everyDays(1).atHour(9).nearMinute(30).inTimezone('Asia/Taipei').create()
  const p = weeklyPlan_('&test=1')
  sendWeekly_(p, '【試寄】')
  PropertiesService.getScriptProperties().setProperty('weeklyNotify', p.to.join(',')) // 試寄的收件人就是管理者自己
  console.log(`設定完成，試寄信已寄到 ${p.to.join('、')}`)
}

// 每天都會跑，只有當週最後一個上班日才寄
function weeklyMail() { runWeekly_(false) }
// 9:30 左右再跑一次：8:30 已經處理好就什麼都不做；還是失敗才寄信通知
function weeklyRetry() { runWeekly_(true) }

function runWeekly_(final) {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) return
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd')
  const props = PropertiesService.getScriptProperties()
  try {
    if (props.getProperty('weeklyDone') === today) return
    const p = weeklyPlan_('')
    if (p.send) sendWeekly_(p, p.live ? '' : '【尚未正式啟用】')
    props.setProperty('weeklyDone', today) // 寄出後馬上記下，不會重寄
    if (p.warn.length) notifyWeekly_('自動寄送各案進度明細：請留意', p.warn.join('\n'))
  } catch (e) {
    console.error(e)
    if (final) notifyWeekly_('【寄送失敗】各案請款進度明細', `今天 8:30 和 9:30 都沒有寄成功：${e.message}\n\n今天如果是本週最後一個上班日，請先到系統「案件」頁按「匯出各案進度明細」，手動寄給財務部。`)
  } finally { lock.releaseLock() }
}

function sendWeekly_(p, tag) {
  if (!p.to || !p.to.length) throw new Error('系統裡沒有設定收件人')
  const blob = weeklyFetch_('f=xlsx').getBlob().setName(p.name)
  const b = blob.getBytes()
  if (b.length < 50000 || b[0] !== 80 || b[1] !== 75) throw new Error(`檔案不完整（${b.length} bytes）`) // 80、75＝xlsx 檔頭 PK
  const body = [
    '--- 此郵件為系統自動發送，請勿直接回覆 ---', '', '您好：', '',
    `附上本週各案請款進度明細，資料截至 ${p.date} ${p.time}。`,
    '之後登錄的請款、收款，會列在下週的檔案。', '',
    ...(tag ? [`${tag}這封只寄給您，沒有寄給財務部。`, ...(p.warn.length ? p.warn : ['上班日曆與匯出程式檢查正常。']), ''] : []),
    '------------------------------------------', '※ 本郵件由系統自動發出。', '※ 若有任何疑問，請直接聯繫工管部。',
  ].join('\n')
  MailApp.sendEmail({ to: p.to.join(','), cc: p.cc.join(','), subject: `${tag}【各案請款進度明細】${p.date}`, body, name: '工管部系統通知', attachments: [blob] })
}

// 通知寄到自己的 Gmail 和公司信箱（setupWeekly 時記下的副本收件人；連不上系統時也寄得出去）
function notifyWeekly_(subject, body) {
  const more = PropertiesService.getScriptProperties().getProperty('weeklyNotify')
  MailApp.sendEmail({ to: [Session.getEffectiveUser().getEmail(), more].filter(Boolean).join(','), subject, body, name: '工管部系統通知' })
}

function weeklyPlan_(extra) { return JSON.parse(weeklyFetch_(`f=plan${extra}`).getContentText()) }

function weeklyFetch_(q) {
  let last
  for (let i = 0; i < 3; i++) {
    if (i) Utilities.sleep(20000)
    try {
      const r = UrlFetchApp.fetch(`${WEEKLY_URL}?${q}`, { headers: { 'x-backup-key': KEY }, muteHttpExceptions: true })
      if (r.getResponseCode() === 200) return r
      last = new Error(`HTTP ${r.getResponseCode()}`)
    } catch (e) { last = e }
  }
  throw last
}
