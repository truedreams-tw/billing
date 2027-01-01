// 月報要的資料：讀法在 exportData.js，和匯出、自動寄送共用
import { sb, fetchAll } from './lib.js'
import { readMonthly } from './exportData.js'

export const loadMonthly = () => readMonthly({ sb, fetchAll })
