// 週表要的資料：讀法在 exportData.js，和匯出、自動寄送共用
import { sb, fetchAll } from './lib.js'
import { readWeekly } from './exportData.js'

export const loadWeekly = () => readWeekly({ sb, fetchAll })
