import Weekly from './Weekly.jsx'
import Monthly from './Monthly.jsx'

// 報表：週表（所有人）＋月報（管理者）
export default function Reports({ params, profile }) {
  const isAdmin = profile?.role === 'admin'
  const tab = isAdmin && params?.get('tab') === 'monthly' ? 'monthly' : 'weekly'
  const go = (t) => { location.hash = `#/reports?tab=${t}` }
  return (
    <>
      {isAdmin && (
        <div className="tabs rep-tabs" role="tablist" aria-label="報表">
          {[['weekly', '週表'], ['monthly', '月報']].map(([k, t]) => (
            <button key={k} type="button" role="tab" className="cz-btn cz-btn--sm" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => go(k)}>{t}</button>
          ))}
        </div>
      )}
      {tab === 'monthly' ? <Monthly params={params} /> : <Weekly params={params} profile={profile} />}
    </>
  )
}
