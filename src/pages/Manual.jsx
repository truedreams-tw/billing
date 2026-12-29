import { useEffect } from 'react'
import { H1 } from '../ui.jsx'
import { parseChapter, parseInline } from '../manual/parse.js'
import shots from '../manual/shots.json'
import stamp from '../manual/pdf-stamp.json'

// 使用手冊：文字在 src/manual/chapters/，圖由 npm run manual 自動產生（見 docs/MANUAL.md）
const files = import.meta.glob('../manual/chapters/*.md', { query: '?raw', import: 'default', eager: true })
const CHAPTERS = Object.keys(files).sort().map((f) => parseChapter(files[f], f))
const PARTS = [['staff', '承辦篇'], ['admin', '管理者篇']]
const partName = (k) => PARTS.find((p) => p[0] === k)[1]
const title = (id) => CHAPTERS.find((c) => c.id === id)?.title

function Text({ v, all }) {
  return parseInline(v).map((x, k) => {
    if (x.t === 'b') return <b key={k}>{x.v}</b>
    if (x.t !== 'link') return x.v
    // 整本列印時，連結跳到同一份文件裡的章節
    return all
      ? <a key={k} href={`#ch-${x.to}`} onClick={(e) => { e.preventDefault(); document.getElementById(`ch-${x.to}`)?.scrollIntoView() }}>{x.v}</a>
      : <a key={k} href={`#/manual?s=${x.to}`} title={title(x.to)}>{x.v}</a>
  })
}

function Figure({ b }) {
  const s = shots[b.id]
  const src = `manual/${b.id}.webp?v=${stamp.hash}`
  return (
    <figure className="mn-fig" style={{ maxWidth: s.w }}>
      <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={b.alt} width={s.w} height={s.h} loading="lazy" /></a>
      <figcaption className="no-print">點圖可以放大</figcaption>
    </figure>
  )
}

const Steps = ({ v, all }) => <ol className="mn-steps">{v.map((x, k) => <li key={k}><span><Text v={x} all={all} /></span></li>)}</ol>

function Chapter({ ch, all }) {
  const out = []
  for (let k = 0; k < ch.blocks.length; k += 1) {
    const b = ch.blocks[k]; const next = ch.blocks[k + 1]
    if (b.t === 'img' && next?.t === 'steps') {
      // 視窗類的窄圖和步驟左右並排，整頁的寬圖上下排
      out.push(<div key={k} className={`mn-pair${shots[b.id].w <= 760 ? ' side' : ''}`}><Figure b={b} /><Steps v={next.v} all={all} /></div>)
      k += 1
    } else if (b.t === 'img') out.push(<Figure key={k} b={b} />)
    else if (b.t === 'h') out.push(<h3 key={k}>{b.v}</h3>)
    else if (b.t === 'steps') out.push(<Steps key={k} v={b.v} all={all} />)
    else if (b.t === 'list') out.push(<ul key={k}>{b.v.map((x, n) => <li key={n}><Text v={x} all={all} /></li>)}</ul>)
    else if (b.t === 'note') out.push(<p key={k} className="mn-note"><Text v={b.v} all={all} /></p>)
    else if (b.t === 'table') {
      out.push(<table key={k} className="mn-table"><thead><tr>{b.head.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
        <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((x, c) => <td key={c}><Text v={x} all={all} /></td>)}</tr>)}</tbody></table>)
    } else out.push(<p key={k}><Text v={b.v} all={all} /></p>)
  }
  return out
}

export default function Manual({ params, isAdmin }) {
  const parts = PARTS.filter(([k]) => k === 'staff' || isAdmin)
  const all = params.get('all')
  if (all && parts.some((p) => p[0] === all)) return <Whole part={all} />
  return <Reader want={params.get('s')} parts={parts} />
}

function Reader({ want, parts }) {
  const list = CHAPTERS.filter((c) => parts.some((p) => p[0] === c.part))
  const at = Math.max(0, list.findIndex((c) => c.id === want))
  const ch = list[at]
  const go = (id) => { location.hash = `#/manual?s=${id}` }
  useEffect(() => { document.querySelector('.mn-toc [aria-current]')?.scrollIntoView({ block: 'nearest' }) }, [ch.id])
  return (
    <div className="mn">
      <aside className="mn-side no-print">
        <nav className="mn-toc" aria-label="手冊目錄">
          {parts.map(([k, name]) => (
            <div key={k}>
              <p>{name}</p>
              {list.filter((c) => c.part === k).map((c) => <a key={c.id} href={`#/manual?s=${c.id}`} aria-current={c.id === ch.id ? 'page' : undefined}>{c.title}</a>)}
            </div>
          ))}
        </nav>
        <div className="cz-field mn-pick">
          <label htmlFor="mn-pick">選擇章節</label>
          <select id="mn-pick" value={ch.id} onChange={(e) => go(e.target.value)}>
            {parts.map(([k, name]) => <optgroup key={k} label={name}>{list.filter((c) => c.part === k).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</optgroup>)}
          </select>
        </div>
      </aside>
      <article className="mn-body">
        <p className="muted mn-part">使用手冊・{partName(ch.part)}</p>
        <H1 doc={`使用手冊：${ch.title}`}>{ch.title}</H1>
        <Chapter ch={ch} />
        <div className="mn-next no-print">
          {at > 0 ? <a href={`#/manual?s=${list[at - 1].id}`}><small>上一章</small>{list[at - 1].title}</a> : <span />}
          {at < list.length - 1 && <a className="r" href={`#/manual?s=${list[at + 1].id}`}><small>下一章</small>{list[at + 1].title}</a>}
        </div>
        <div className="mn-out no-print">
          <button type="button" className="cz-btn cz-btn--sm" onClick={() => window.print()}>列印這一章</button>
          {parts.map(([k, name]) => <a key={k} className="cz-btn cz-btn--sm" href={`manual/${k}.pdf?v=${stamp.hash}`} download={`請收款系統使用手冊－${name}.pdf`}>下載整本 PDF（{name}）</a>)}
        </div>
      </article>
    </div>
  )
}

// 整篇連在一起，用來產生 PDF；第一頁是目錄，之後一章一頁
function Whole({ part }) {
  const list = CHAPTERS.filter((c) => c.part === part)
  return (
    <div className="mn-all">
      <section className="mn-ch">
        <H1 doc={`使用手冊：${partName(part)}`}>請收款系統使用手冊　{partName(part)}</H1>
        <p>系統修改時手冊會一起更新，最新內容請看系統選單的「使用手冊」。圖中的案件、人名和金額都是虛構的。</p>
        <ol className="mn-index">{list.map((c) => <li key={c.id}><Text v={`[${c.title}](s:${c.id})`} all /></li>)}</ol>
      </section>
      {list.map((c) => <section key={c.id} id={`ch-${c.id}`} className="mn-ch"><h2>{c.title}</h2><Chapter ch={c} all /></section>)}
    </div>
  )
}
