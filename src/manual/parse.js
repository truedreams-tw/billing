// 使用手冊的文字格式：每章一個 .md 檔，寫法見 docs/MANUAL.md
// 支援：### 小標、段落、1. 步驟（對應上一張圖的號碼）、- 條列、> 提醒、| 表格 |、![說明](圖檔代號)、**粗體**、[文字](s:章節代號)

export function parseInline(text) {
  const out = []
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(s:([\w-]+)\)/g
  let at = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ t: 'text', v: text.slice(at, m.index) })
    out.push(m[1] ? { t: 'b', v: m[1] } : { t: 'link', v: m[2], to: m[3] })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ t: 'text', v: text.slice(at) })
  return out
}

const cells = (l) => l.replace(/^\||\|\s*$/g, '').split('|').map((x) => x.trim())

export function parseChapter(raw, file = '') {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw.replace(/\r\n/g, '\n'))
  if (!m) throw new Error(`${file}：開頭要有 --- 包起來的 id、title`)
  const head = Object.fromEntries(m[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]))
  const blocks = []
  for (const part of m[2].trim().split(/\n\s*\n/)) {
    const lines = part.split('\n').map((l) => l.trim())
    const img = /^!\[(.*)\]\(([\w-]+)\)$/.exec(part.trim())
    if (img) blocks.push({ t: 'img', alt: img[1], id: img[2] })
    else if (part.startsWith('### ')) blocks.push({ t: 'h', v: part.slice(4) })
    else if (lines.every((l) => /^\d+\. /.test(l))) blocks.push({ t: 'steps', v: lines.map((l) => l.replace(/^\d+\. /, '')) })
    else if (lines.every((l) => l.startsWith('- '))) blocks.push({ t: 'list', v: lines.map((l) => l.slice(2)) })
    else if (lines.every((l) => l.startsWith('>'))) blocks.push({ t: 'note', v: lines.map((l) => l.replace(/^>\s?/, '')).join('') })
    else if (lines.every((l) => l.startsWith('|'))) blocks.push({ t: 'table', head: cells(lines[0]), rows: lines.slice(2).map(cells) })
    else blocks.push({ t: 'p', v: lines.join('') })
  }
  // 檔名開頭決定歸哪一篇，數字決定順序
  return { id: head.id, title: head.title, part: /(^|\/)admin-/.test(file) ? 'admin' : 'staff', file, blocks }
}

// 找出一章裡「圖」和緊接在後面的「步驟」
export const figures = (ch) => ch.blocks.flatMap((b, k) => (b.t === 'img' ? [{ id: b.id, steps: ch.blocks[k + 1]?.t === 'steps' ? ch.blocks[k + 1].v.length : 0 }] : []))
