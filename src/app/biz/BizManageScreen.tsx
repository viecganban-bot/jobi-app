import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Flame } from 'lucide-react'
import { useJobs } from '../../context/JobsContext'
import { loadApplicationCvPhoto } from '../../lib/accountCvStorage'
import { APPLICATION_STATUS_META, updateApplicationStatus, type ApplicationStatus, type JobApplication } from '../../lib/applicationsStorage'
import type { CvData } from '../../lib/cvStorage'
import type { Job } from '../../types/job'
import { loadEmployerInterviews, subscribeInterviews, type InterviewSlot } from '../../lib/interviewStorage'
import { checkNote, deleteNote, loadNotes, NOTE_MAX, saveNote } from './applicantNotes'
import BizGate from './BizGate'
import { filterByJob, jobBucket, SELECTABLE_STATUSES, type JobBucket } from './bizView'
import { useBizData } from './useBizData'
import '../v3b.css'

const InterviewSheet = lazy(() => import('./InterviewSheet'))
const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN') }

function CvPanel({ app }: { app: JobApplication }) {
  const cv = app.cvSnapshot as Partial<CvData> | null
  const [photo, setPhoto] = useState<string | null>(null)
  const [photoError, setPhotoError] = useState(false)
  useEffect(() => {
    // 지원 시점 사진 스냅샷 — 접근 허용은 서버(storage RLS)가 매번 확인한다. 실패하면 사진 없이 나머지만 보인다(웹과 같음).
    if (!app.cvPhotoSnapshotPath) return
    let cancelled = false
    loadApplicationCvPhoto(app.cvPhotoSnapshotPath).then((u) => { if (!cancelled) setPhoto(u) }).catch(() => { if (!cancelled) setPhotoError(true) })
    return () => { cancelled = true }
  }, [app.cvPhotoSnapshotPath])
  if (!cv) return <p className="app-cv__hint">Ứng viên chưa cập nhật CV vào lúc ứng tuyển.</p>
  return (
    <div className="app-bizcv" data-testid="app-biz-cv">
      {app.cvPhotoSnapshotPath && (photo ? <img src={photo} alt="Ảnh CV" /> : photoError ? <small>Không thể tải ảnh CV.</small> : <small>Đang tải ảnh...</small>)}
      <div>
        {cv.headline && <p><strong>{cv.headline}</strong></p>}
        {cv.objective && <p>{cv.objective}</p>}
        <p className="app-bizcv__muted">{[cv.email && `✉️ ${cv.email}`, cv.city && `📍 ${cv.city}`, cv.dateOfBirth && `🎂 ${cv.dateOfBirth}`].filter(Boolean).join(' · ')}</p>
        {!!cv.experiences?.some((e) => e.role || e.company) && <><h4>Kinh nghiệm</h4>{cv.experiences.filter((e) => e.role || e.company).map((e) => <p key={e.id}>{e.role}{e.company && ` · ${e.company}`}{e.period && ` (${e.period})`}</p>)}</>}
        {!!cv.education?.some((e) => e.school) && <><h4>Học vấn</h4>{cv.education.filter((e) => e.school).map((e) => <p key={e.id}>{e.school}{e.degree && ` · ${e.degree}`}{e.graduationYear && ` (${e.graduationYear})`}</p>)}</>}
        {!!cv.skillTags?.length && <p><strong>Kỹ năng:</strong> {cv.skillTags.join(', ')}</p>}
      </div>
    </div>
  )
}

function Manage({ userId }: { userId: string }) {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'ung-vien' ? 'ung-vien' : 'tin'
  const filterJobId = params.get('job') ?? 'all'
  const sParam = params.get('s')
  const pickedBucket: JobBucket | null = sParam === 'live' ? 'live' : sParam === 'cho' ? 'pending' : sParam === 'dong' ? 'closed' : null
  const navigate = useNavigate()
  const { deleteJob, updateJob } = useJobs()
  const data = useBizData(userId)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [cvOpen, setCvOpen] = useState<string | null>(null)
  const [scheduleFor, setScheduleFor] = useState<JobApplication | null>(null)
  const [notes, setNotes] = useState<Map<string, string>>(new Map())
  const [noteOpen, setNoteOpen] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [noteBusy, setNoteBusy] = useState(false)
  const [interviews, setInterviews] = useState<Map<string, InterviewSlot>>(new Map())
  useEffect(() => {
    const sync = () => { loadEmployerInterviews(userId).then((list) => setInterviews(new Map(list.map((x) => [`${x.jobId}:${x.seekerId}`, x])))).catch(() => {}) }
    sync()
    return subscribeInterviews(sync)
  }, [userId])
  const setView = (t: 'tin' | 'ung-vien', job?: string, b?: JobBucket) => setParams(() => { const n = new URLSearchParams(); if (t === 'ung-vien') n.set('tab', 'ung-vien'); if (job) n.set('job', job); if (t === 'tin' && b) n.set('s', b === 'live' ? 'live' : b === 'pending' ? 'cho' : 'dong'); return n }, { replace: true })

  const toggleUrgent = async (job: Job) => {
    setError('')
    try { await updateJob(job.id, { urgent: !job.urgent }); await data.reloadJobs() } catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật tin.') }
  }
  const remove = async (job: Job) => {
    if (confirmId !== job.id) { setConfirmId(job.id); return }
    await deleteJob(job.id); setConfirmId(null); await data.reloadJobs()
  }
  const changeStatus = async (a: JobApplication, status: ApplicationStatus) => {
    setError('')
    if (!a.id || !(await updateApplicationStatus(a.id, status))) setError('Không thể cập nhật trạng thái ứng tuyển. Vui lòng thử lại.')
    data.reloadApplications()
  }

  const appIds = data.applications.map((a) => a.id).filter((x): x is string => !!x).join(',')
  useEffect(() => { let off = false; loadNotes(appIds ? appIds.split(',') : []).then((m) => { if (!off) setNotes(m) }); return () => { off = true } }, [appIds])
  const openNote = (id: string) => { setError(''); if (noteOpen === id) { setNoteOpen(null); return } setNoteOpen(id); setNoteDraft(notes.get(id) ?? '') }
  const saveNoteFor = async (id: string) => {
    const c = checkNote(noteDraft)
    if (!c.ok) { setError(c.reason === 'empty' ? 'Ghi chú đang trống. Nhập nội dung hoặc bấm Xoá ghi chú.' : `Ghi chú tối đa ${NOTE_MAX} ký tự.`); return }
    setNoteBusy(true); setError('')
    const ok = await saveNote(id, c.note)
    setNoteBusy(false)
    if (!ok) { setError('Không thể lưu ghi chú. Vui lòng thử lại.'); return }
    setNotes((m) => new Map(m).set(id, c.note)); setNoteOpen(null)
  }
  const removeNote = async (id: string) => {
    setNoteBusy(true); setError('')
    const ok = !notes.has(id) || await deleteNote(id)
    setNoteBusy(false)
    if (!ok) { setError('Không thể xoá ghi chú. Vui lòng thử lại.'); return }
    setNotes((m) => { const n = new Map(m); n.delete(id); return n }); setNoteOpen(null)
  }

  const shown = filterByJob(data.applications, filterJobId)
  const inBucket = (b: JobBucket) => data.jobs.filter((j) => jobBucket(j) === b)
  const counts = { live: inBucket('live').length, pending: inBucket('pending').length, closed: inBucket('closed').length }
  // 탭을 직접 고르지 않았으면 공개 중인 공고가 없을 때(방금 등록해 검사 대기인 공고만 있는 경우 등) 비어 있지 않은 탭으로 연다.
  const bucket: JobBucket = pickedBucket ?? (counts.live > 0 ? 'live' : counts.pending > 0 ? 'pending' : counts.closed > 0 ? 'closed' : 'live')
  const BUCKET_TABS: { key: JobBucket; label: string; show: boolean }[] = [
    { key: 'live', label: 'Đang đăng', show: true }, { key: 'pending', label: 'Chờ duyệt', show: true }, { key: 'closed', label: 'Đã đóng', show: true },
  ]
  const bucketJobs = inBucket(bucket)
  return (
    <div className="app-page" data-testid="app-biz-manage">
      <header className="app-pagebar"><button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button><h1 className="app-pagebar__title">Quản lý tin</h1></header>
      <div className="app-v3-tabs" role="tablist">
        {BUCKET_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === 'tin' && bucket === t.key} onClick={() => setView('tin', undefined, t.key)}>{t.label}{counts[t.key] > 0 ? ` ${counts[t.key]}` : ''}</button>
        ))}
        <button type="button" role="tab" aria-selected={tab === 'ung-vien'} onClick={() => setView('ung-vien')}>Ứng viên{data.pending.length > 0 ? ` ${data.pending.length}` : ''}</button>
      </div>
      {error && <p className="app-form__error app-biz__err" role="alert">{error}</p>}

      {tab === 'tin' && (data.jobsLoading ? <p className="app-state" role="status">Đang tải…</p>
        : data.jobsError ? <div className="app-state" role="alert">Không thể tải danh sách tin đăng. <button type="button" className="app-link-btn" onClick={() => data.reloadJobs()}>Thử lại</button></div>
        : data.jobs.length === 0 ? <div className="app-state">Bạn chưa đăng tin nào.<br /><Link className="app-btn app-btn--primary app-biz__first" to="/biz/dang-tin">Đăng tin đầu tiên</Link></div>
        : bucketJobs.length === 0 ? <p className="app-state">Không có tin nào ở mục này.</p>
        : (
          <ul style={{ margin: 0, padding: 0 }}>
            {bucketJobs.map((job) => {
              const n = data.countsByJob[job.id] ?? 0
              const tone = bucket === 'live' ? 'app-st--s3' : bucket === 'pending' ? 'app-st--s2' : 'app-st--closed'
              const label = bucket === 'live' ? 'Đang đăng' : bucket === 'pending' ? 'Chờ duyệt' : 'Đã đóng'
              return (
                <li key={job.id} className="app-v3-jm" data-testid="app-biz-job">
                  <div className="app-v3-jm__top">
                    <Link to={`/viec-lam/${job.id}`} className="app-v3-jm__tt">{job.title}</Link>
                    <span className={'app-st ' + tone} style={{ alignSelf: 'flex-start' }}>{label}</span>
                  </div>
                  <div className="app-v3-jm__co">
                    <span>{n > 0 ? `${n} ứng viên` : '—'}{job.applicationDeadline ? ` · Hạn ${fmt(job.applicationDeadline)}` : ''}</span>
                    <button type="button" className="app-v3-jm__urgent" aria-pressed={!!job.urgent} aria-label={job.urgent ? 'Bỏ tuyển gấp' : 'Đánh dấu tuyển gấp'} onClick={() => toggleUrgent(job)}><Flame size={14} aria-hidden />Gấp</button>
                  </div>
                  {job.adminHidden ? <div className="app-v3-jm__warn">Bị quản trị viên ẩn</div> : job.active === false ? <div className="app-v3-jm__warn">Chưa công khai — đang chờ kiểm tra nội dung</div> : null}
                  <div className="app-v3-jm__acts">
                    <Link to={`/viec-lam/${job.id}`}>Xem tin</Link>
                    <button type="button" onClick={() => setView('ung-vien', job.id)}>Ứng viên</button>
                    <button type="button" className={confirmId === job.id ? 'app-biz__danger' : ''} onClick={() => remove(job)}>{confirmId === job.id ? 'Xác nhận đóng' : 'Đóng tin'}</button>
                  </div>
                  {confirmId === job.id && <div style={{ textAlign: 'right', marginTop: 6 }}><button type="button" className="app-link-btn" onClick={() => setConfirmId(null)}>Huỷ</button></div>}
                </li>
              )
            })}
          </ul>
        ))}

      {tab === 'ung-vien' && (
        <>
          {data.jobs.length > 0 && (
            <label className="app-field app-biz__filter"><span>Lọc theo tin</span>
              <select value={filterJobId} onChange={(e) => setView('ung-vien', e.target.value === 'all' ? undefined : e.target.value)}>
                <option value="all">Tất cả ({data.applications.length})</option>
                {data.jobs.map((j) => <option key={j.id} value={j.id}>{j.title} ({data.countsByJob[j.id] ?? 0})</option>)}
              </select></label>
          )}
          {shown.length === 0 ? <p className="app-state">{data.jobs.length === 0 ? 'Đăng tin để nhận ứng viên.' : 'Chưa có ứng viên nào.'}</p> : (
            <ul className="app-applist">
              {shown.map((a) => {
                const key = a.id ?? a.appliedAt
                return (
                  <li key={key} className="app-bizapp" data-testid="app-biz-applicant">
                    <div className="app-bizapp__row">
                      <div className="app-bizapp__who"><strong>{a.seekerName ?? 'Ẩn danh'}</strong>
                        <span>{a.seekerPhone && <a href={`tel:${a.seekerPhone.replace(/\s/g, '')}`}>📞 {a.seekerPhone}</a>}{a.seekerPhone && ' · '}{a.jobTitle} · {fmt(a.appliedAt)}</span>
                        <button type="button" className="app-link-btn" aria-expanded={cvOpen === key} onClick={() => setCvOpen(cvOpen === key ? null : key)}>{cvOpen === key ? 'Ẩn CV' : 'Xem CV'}</button></div>
                      <select className={'app-astatus app-astatus--' + a.status + ' app-bizapp__status'} value={a.status} aria-label={`Trạng thái ứng tuyển của ${a.seekerName ?? 'ứng viên'}`} onChange={(e) => changeStatus(a, e.target.value as ApplicationStatus)}>
                        {a.status === 'submitted' && <option value="submitted" disabled>{APPLICATION_STATUS_META.submitted.labelVi}</option>}
                        {SELECTABLE_STATUSES.map((s) => <option key={s} value={s}>{APPLICATION_STATUS_META[s].labelVi}</option>)}
                      </select>
                    </div>
                    {(() => {
                      const slot = a.seekerId ? interviews.get(`${a.jobId}:${a.seekerId}`) : undefined
                      return slot
                        ? <p className="app-bizapp__slot">🗓 {new Date(slot.datetime).toLocaleDateString('vi-VN', { day: 'numeric', month: 'short' })} {new Date(slot.datetime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</p>
                        : <button type="button" className="app-link-btn app-bizapp__sched" onClick={() => setScheduleFor(a)}>🗓 Hẹn phỏng vấn</button>
                    })()}
                    {a.id && (
                      <div className="app-bizapp__note">
                        <button type="button" className="app-link-btn" aria-expanded={noteOpen === a.id} onClick={() => openNote(a.id!)} data-testid="app-biz-note-toggle">📝 {notes.has(a.id) ? 'Sửa ghi chú' : 'Ghi chú'}</button>
                        {notes.has(a.id) && noteOpen !== a.id && <p className="app-bizapp__notetext" data-testid="app-biz-note-text">{notes.get(a.id)}</p>}
                        {noteOpen === a.id && (
                          <div className="app-bizapp__noteedit">
                            <textarea value={noteDraft} maxLength={NOTE_MAX + 200} rows={3} onChange={(e) => setNoteDraft(e.target.value)} aria-label={`Ghi chú về ${a.seekerName ?? 'ứng viên'} (chỉ bạn nhìn thấy)`} placeholder="Ghi chú riêng (ứng viên không nhìn thấy)" />
                            <small>{noteDraft.trim().length}/{NOTE_MAX}</small>
                            <div>
                              <button type="button" className="app-btn app-btn--primary" disabled={noteBusy} onClick={() => saveNoteFor(a.id!)}>Lưu</button>
                              {notes.has(a.id) && <button type="button" className="app-link-btn" disabled={noteBusy} onClick={() => removeNote(a.id!)}>Xoá ghi chú</button>}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {cvOpen === key && <CvPanel app={a} />}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
      {scheduleFor && <Suspense fallback={null}><InterviewSheet app={scheduleFor} employerId={userId} onClose={() => setScheduleFor(null)} onScheduled={() => data.reloadApplications()} /></Suspense>}
    </div>
  )
}

export default function BizManageScreen() { return <BizGate>{(userId) => <Manage userId={userId} />}</BizGate> }
