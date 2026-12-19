import { useState } from 'react'
import { sb } from '../lib.js'
import { Loading, LoadError, useLoad } from '../ui.jsx'

async function load() {
  const { data, error } = await sb.from('cases').select('id,name,company,mode,category,closed').order('sort').order('id')
  if (error) throw error
  return data
}
export default function Cases() {
  const [st, reload] = useLoad(load, [])
  const [q, setQ] = useState('')
  const [showClosed, setShowClosed] = useState(false)
  if (st.loading && !st.data) return <Loading what="案件" />
  if (st.error) return <LoadError error={st.error} onRetry={reload} />
  const list = st.data.filter((c) => (showClosed || !c.closed) && (!q || c.name.includes(q) || c.id.toLowerCase().includes(q.toLowerCase())))
  const groups = ['晨禎', '晨睿', '晨祥', '晨詮'].map((co) => [co, list.filter((c) => c.company === co)]).filter((g) => g[1].length)
  return (
    <>
      <h1>案件</h1>
      <div className="toolbar">
        <div className="cz-field"><label htmlFor="q">搜尋案名或案號</label><input id="q" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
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
