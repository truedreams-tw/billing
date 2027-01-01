import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { sb, USER_DOMAIN, errText } from './lib.js'
import { AppHeader, Loading, TextField, H1, useFitTables } from './ui.jsx'
import { startNav } from './nav.js'
import { clearCache } from './cache.js'
import CaseFinder from './pages/CaseFinder.jsx'
import Track from './pages/Track.jsx'
import Cases from './pages/Cases.jsx'
import NewCase from './pages/NewCase.jsx'
import AddTables from './pages/AddTables.jsx'
import CaseDetail from './pages/CaseDetail.jsx'
import Reports from './pages/Reports.jsx'
import Admin from './pages/Admin.jsx'
import Overview from './pages/Overview.jsx'
import SitePage from './pages/SitePage.jsx'
import SetPassword from './pages/SetPassword.jsx'

const Manual = lazy(() => import('./pages/Manual.jsx'))

function useHash() {
  const [st, setSt] = useState(() => ({ h: location.hash.slice(1) || '/', k: '' }))
  useEffect(() => startNav((h, k) => setSt({ h, k })), [])
  return st
}

export default function App() {
  const { h: hash, k } = useHash()
  const [path, query] = hash.split('?')
  const params = new URLSearchParams(query || '')
  if (path.startsWith('/site/')) return <SitePage token={decodeURIComponent(path.slice(6))} />
  if (path === '/set-password') return <SetPassword params={params} />
  return <Authed path={path} params={params} k={k} />
}

function Authed({ path, params, k }) {
  const [session, setSession] = useState(undefined)
  const [profile, setProfile] = useState(null)
  const [perr, setPerr] = useState('')
  const fit = useFitTables()
  const uid = useRef()
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = sb.auth.onAuthStateChange((_e, s) => { if (s?.user?.id !== uid.current) { uid.current = s?.user?.id; clearCache() } setSession(s) })
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!session) { setProfile(null); return }
    sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle()
      .then(({ data, error }) => { if (error) setPerr(errText(error)); else if (!data || !data.active) setPerr('此帳號尚未開通，請洽管理者'); else setProfile(data) })
  }, [session])
  if (session === undefined) return <div className="wrap"><Loading what="登入狀態" /></div>
  if (!session) return <Login />
  if (perr) return <div className="wrap"><p className="err">{perr}</p><button className="cz-btn" onClick={() => sb.auth.signOut()}>登出</button></div>
  if (!profile) return <div className="wrap"><Loading what="帳號資料" /></div>
  const isAdmin = profile.role === 'admin'
  // 管理者有 6 項，手機底部放不下，手冊改放「帳號」選單
  const nav = [['/', '每週追蹤'], ['/cases', '案件'], ['/reports', '報表'], ...(isAdmin ? [['/overview', '總覽'], ['/admin', '管理']] : []), ['/manual', isAdmin ? '手冊' : '使用手冊']]
  const cur = path.startsWith('/case/') || path === '/new-case' || path === '/add-table' ? '/cases' : path === '/weekly' ? '/reports' : path
  let page
  if (path === '/' || path === '') page = <Track profile={profile} params={params} />
  else if (path === '/cases') page = <Cases params={params} isAdmin={isAdmin} canExport={profile.role !== 'viewer'} />
  else if (path === '/new-case' && isAdmin) page = <NewCase />
  else if (path === '/add-table' && isAdmin && params.get('case')) page = <AddTables key={params.get('case')} id={params.get('case')} />
  else if (path.startsWith('/case/')) page = <CaseDetail id={decodeURIComponent(path.slice(6))} profile={profile} focus={params.get('item')} params={params} />
  else if (path === '/reports' || path === '/weekly') page = <Reports params={params} profile={profile} />  // 舊網址 #/weekly 仍可用
  else if (path === '/admin' && isAdmin) page = <Admin params={params} />
  else if (path === '/overview' && isAdmin) page = <Overview params={params} />
  else if (path === '/manual') page = <Suspense fallback={<Loading what="使用手冊" />}><Manual params={params} isAdmin={isAdmin} /></Suspense>
  else page = <p>找不到這個頁面。<a href="#/">回到每週追蹤</a></p>
  return (
    <>
      <AppHeader nav={nav} cur={cur} user={profile} onLogout={() => sb.auth.signOut()} find={<CaseFinder />} />
      {/* 每次換頁都重新開始，同一頁換案件時不會留下前一案的勾選；手冊換章不重來，目錄才不會跳動 */}
      <main className="wrap" ref={fit} key={path === '/manual' ? 'manual' : k}>{page}</main>
    </>
  )
}

function Login() {
  const [u, setU] = useState('')
  const [p, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    if (!u.trim() || !p) { setErr('請輸入帳號和密碼'); return }
    setBusy(true); setErr('')
    const email = u.includes('@') ? u.trim() : `${u.trim().toLowerCase()}@${USER_DOMAIN}`
    const { error } = await sb.auth.signInWithPassword({ email, password: p }).catch((e) => ({ error: e }))
    setBusy(false)
    if (error) setErr(errText(error))
  }
  return (
    <>
      <AppHeader />
      <main className="wrap narrow">
        <H1 doc="登入">登入</H1>
        <form onSubmit={submit} className="form-stack" onInput={() => setErr('')}>
          <TextField label="帳號" value={u} onChange={setU} autoComplete="username" plain hint="公司 email @ 前面的英數字" />
          <TextField label="密碼" type="password" value={p} onChange={setP} autoComplete="current-password" />
          {err && <p className="err" role="alert">{err}</p>}
          <div className="cz-actions"><button className="cz-btn cz-btn--primary" disabled={busy}>{busy ? '登入中…' : '登入'}</button></div>
          <p className="muted">忘記密碼請洽管理者重設。</p>
        </form>
      </main>
    </>
  )
}
