import { cpSync, createReadStream, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// pdf.js 讀中文 PDF 要用的字碼對照表：建置時複製到 dist/cmaps，開發時直接提供
const CMAPS = 'node_modules/pdfjs-dist/cmaps'
const cmaps = () => ({
  name: 'pdf-cmaps',
  configureServer(s) {
    s.middlewares.use('/cmaps', (req, res, next) => {
      const f = join(CMAPS, basename((req.url || '').split('?')[0]))
      if (existsSync(f)) createReadStream(f).pipe(res); else next()
    })
  },
  writeBundle(o) { cpSync(CMAPS, join(o.dir, 'cmaps'), { recursive: true }) },
})
export default defineConfig({ plugins: [react(), cmaps()], base: './' })
