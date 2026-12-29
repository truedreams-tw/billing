// 手冊文字＋圖的指紋：測試用它確認 PDF 是用最新內容做的（只在 Node 用，不進前端）
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function manualHash(root) {
  const h = createHash('sha256')
  for (const d of ['src/manual/chapters', 'public/manual']) {
    for (const f of readdirSync(join(root, d)).filter((x) => /\.(md|webp)$/.test(x)).sort()) h.update(f).update(readFileSync(join(root, d, f)))
  }
  return h.digest('hex').slice(0, 16)
}
