import { useState } from 'react'
import { sb, replaceQuery } from '../lib.js'
import { Loading, LoadError, useLoad, H1 } from '../ui.jsx'

// 依代號數字大到小（AA137 在 AA98 前）；沒有數字的（舊案、修繕）排最後
const codeNum = (id) => { const m = /^[A-Z]+(\d+)/.exec(id); return m ? Number(m[1]) : -1 }
const byCode = (a, b) => codeNum(b.id) - codeNum(a.id) || a.id.localeCompare(b.id)

async function load() {
  const { data, error } = await sb.from('cases').select('id,name,company,mode,category,closed').order('sort').order('id')
  if (error) throw error
  return data
}
export default function Cases({ params }) {
  const [st, reload] = useLoad(load, [])
  const [q, setQ0] = useState(params?.get('q') || '')
  const [showClosed, setShowClosed0] = useState(params?.get('closed') === '1')
  const setQ = (v) => { setQ0(v); replaceQuery('/cases', { q: v, closed: showClosed ? '1' : '' }) }
  const setShowClosed = (v) => { setShowClosed0(v); replaceQuery('/cases', { q, closed: v ? '1' : '' }) }
  if (st.loading && !st.data) return <Loading what="案件" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const list = st.data.filter((c) => (showClosed || !c.closed) && (!q || c.name.includes(q) || c.id.toLowerCase().includes(q.toLowerCase())))
  const groups = ['晨禎', '晨睿', '晨祥', '晨詮'].map((co) => [co, list.filter((c) => c.company === co).sort(byCode)]).filter((g) => g[1].length)
  return (
    <>
      <H1 doc="案件">案件</H1>
      <div className="toolbar">
        <div className="cz-field"><label htmlFor="q">搜尋案名或案號</label><input id="q" type="search" value={q} spellCheck={false} autoCapitalize="none" onChange={(e) => setQ(e.target.value)} /></div>
        <label className="check">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> 顯示已結案
        </label>
      </div>
      {groups.length === 0 && <p className="muted">找不到符合的案件。</p>}
      {groups.map(([co, cs]) => (
        <section key={co}>
          <h2>{co}（{cs.length}）</h2>
          <div className="case-list">
            {cs.map((c) => (
              <a key={c.id} href={`#/case/${encodeURIComponent(c.id)}`}>
                <span>{c.name}{c.closed && <span className="muted">（已結案）</span>}</span>
                <span className="muted">{c.category !== '一般' ? `${c.category}・` : ''}{c.mode}</span>
              </a>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}
