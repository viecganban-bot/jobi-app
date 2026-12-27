import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { APPLICATION_STATUS_META, cancelApplication, loadApplications, subscribeApplications, type JobApplication } from '../../lib/applicationsStorage'
import { onEvent } from '../../lib/eventBus'
import { useJobs } from '../../context/JobsContext'
import { STATUS_TONE } from '../biz/bizView'
import { Thumb } from '../ui/AppJobCard'
import '../v3b.css'

const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN') }
const fmtTime = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN') + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false }) }
const HIST_ICON: Record<string, string> = { submitted: '📩', reviewing: '🔍', interview: '🗓', accepted: '✅', rejected: '✖️' }
const STATUS_ORDER = ['submitted', 'reviewing', 'interview', 'accepted', 'rejected'] as const

// 지원 내역 — 웹 지원 내역과 같은 저장소(lib/applicationsStorage: 목록·실시간 반영·철회). 상태 이름도 같은 표(APPLICATION_STATUS_META).
export default function ApplicationsScreen() {
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [apps, setApps] = useState<JobApplication[] | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | (typeof STATUS_ORDER)[number]>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const { jobs } = useJobs()
  const jobById = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs])

  const reload = useCallback(() => {
    if (!user?.id) { setApps([]); return }
    loadApplications().then((all) => setApps(all.filter((a) => a.seekerId === user.id))).catch(() => setApps([]))
  }, [user?.id])
  useEffect(() => {
    reload()
    const offEvent = onEvent('applications', reload)
    const off = user?.id ? subscribeApplications(reload) : () => {}
    return () => { offEvent(); off() }
  }, [reload, user?.id])

  const cancel = async (a: JobApplication) => {
    if (!a.id || !window.confirm('Rút hồ sơ ứng tuyển này?')) return
    setBusyId(a.id); setError(null)
    const ok = await cancelApplication(a.id)
    setBusyId(null)
    if (!ok) setError('Không thể rút hồ sơ lúc này. Vui lòng thử lại.')
  }

  return (
    <div className="app-page" data-testid="app-applications">
      <header className="app-pagebar"><button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button><h1 className="app-pagebar__title">Việc đã ứng tuyển</h1></header>
      {authLoading || apps === null ? <p className="app-state" role="status">Đang tải…</p>
        : !user ? <div className="app-menu__login"><p>Đăng nhập để xem các việc bạn đã ứng tuyển</p><div><Link className="app-btn app-btn--primary" to="/dang-nhap?redirect=%2Fho-so%2Fung-tuyen">Đăng nhập</Link></div></div>
        : apps.length === 0 ? <p className="app-state">Bạn chưa ứng tuyển việc nào.</p>
        : (() => {
            const shown = filter === 'all' ? apps : apps.filter((a) => a.status === filter)
            const pick = shown.find((a) => (a.id ?? a.jobId) === selected) ?? shown[0]
            return (
              <>
                <div className="app-chip-row" role="tablist" aria-label="Lọc theo trạng thái">
                  <button type="button" role="tab" aria-selected={filter === 'all'} className={'app-chip' + (filter === 'all' ? ' app-on' : '')} onClick={() => setFilter('all')}>Tất cả {apps.length}</button>
                  {STATUS_ORDER.map((st) => <button key={st} type="button" role="tab" aria-selected={filter === st} className={'app-chip' + (filter === st ? ' app-on' : '')} onClick={() => setFilter(st)}>{APPLICATION_STATUS_META[st].labelVi}</button>)}
                </div>
                {error && <p className="app-form__error" role="alert" style={{ margin: '0 16px 8px' }}>{error}</p>}
                {shown.length === 0 ? <p className="app-state">Chưa có hồ sơ ở trạng thái này.</p> : (
                  <ul className="app-v3-apps">
                    {shown.map((a) => {
                      const key = a.id ?? a.jobId
                      const job = jobById.get(a.jobId)
                      const meta = APPLICATION_STATUS_META[a.status]
                      return (
                        <li key={key}>
                          <button type="button" className="app-v3-app" aria-pressed={pick === a} data-status={a.status} data-testid="app-applied-card" onClick={() => setSelected(key)}>
                            {job ? <Thumb job={job} /> : <div className="app-card__thumb"><span className="app-card__thumb-text">{a.company.trim().slice(0, 2) || 'VL'}</span></div>}
                            <span className="app-v3-app__inf">
                              <span className="app-v3-app__co" style={{ display: 'block' }}>{a.company}</span>
                              <span className="app-v3-app__tt">{a.jobTitle}</span>
                              <span className="app-v3-app__mt"><span className={'app-st app-st--' + STATUS_TONE[a.status]}>{meta?.labelVi ?? a.status}</span><span>{fmt(a.appliedAt)}</span></span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
                {pick && (
                  <>
                    <div className="app-v3-sec"><h3>Lịch sử trạng thái</h3></div>
                    <div className="app-v3-hist" data-testid="app-applied-history">
                      {(pick.statusHistory?.length ? pick.statusHistory : [{ status: pick.status, changedAt: pick.appliedAt }]).map((h, i) => (
                        <div key={i}>{HIST_ICON[h.status] ?? '•'} {APPLICATION_STATUS_META[h.status]?.labelVi ?? h.status} — {fmtTime(h.changedAt)}</div>
                      ))}
                      <div className="app-v3-hist__acts">
                        <Link to={`/viec-lam/${pick.jobId}`} className="app-link-btn">Xem tin tuyển dụng</Link>
                        {pick.status === 'submitted' && pick.id && <button type="button" className="app-link-btn" disabled={busyId === pick.id} onClick={() => cancel(pick)}>Rút hồ sơ</button>}
                      </div>
                    </div>
                  </>
                )}
              </>
            )
          })()}
    </div>
  )
}
