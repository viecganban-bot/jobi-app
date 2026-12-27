import { adminApi, AdminLinePicks } from './AdminLinePicks'
import { AdminUnposted } from './AdminUnposted'
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabase'
import { withPrivateFields, type JobsQueryClient } from '../../lib/jobRows'
import { fetchKoreaJobs } from '../../lib/koreaJobsApi'
import { fetchPremiumJobIds, PREMIUM_TIERS, type PremiumTier } from '../../lib/usePremiumJobIds'
import type { KoreaJob } from '../../types/koreaJob'
import { closedReason, jobSection, NO_DUPLICATES } from '../../lib/adminJobSection'
import { hiddenReasons, type PublishRecord } from '../../lib/adminHiddenReasons'
import { listAdminJobs, setJobHidden, setJobPremiumTier, type AdminJob, type JobOrigin } from '../../lib/adminOperations'

// 2026-09-20 사용자 지시("미가입 등록은 어디서 확인하지" → "내가 봐야
// 확인을 하지") — "등록 없이 빠르게 게시"(게스트)로 들어온 공고는
// origin='employer'는 기업 계정 공고와 똑같이 찍히지만 employer_id가
// 항상 null이다(guest_manage_token 기반, 20260920120000 migration 참고)
// — 이 한 가지 차이만으로 구분 가능해 새 화면/쿼리 없이 여기서 필터+배지만
// 추가한다.
// 2026-10-30 Lee "내가 볼 수 있게 해줘야지": 공개 안 된 공고도 관리자가 내용과 비공개 이유를 바로 본다(읽기만).
type JobPeek = Record<string, unknown>
type R7Mismatch = { field?: string; value?: unknown }
type R7Evidence = { status?: string; mismatches?: R7Mismatch[] }
const r7Fields = ['employer_phone', 'contact_zalo', 'salary', 'contact_name', 'company', 'age_min', 'age_max'] as const
function JobPeekPanel({ id, duplicate }: { id: number; duplicate: 'suspect' | 'duplicate' | null }) {
  const [record, setRecord] = useState<PublishRecord | null>(null)
  const [recordError, setRecordError] = useState('')
  const [data, setData] = useState<JobPeek | null>(null)
  const [err, setErr] = useState('')
  const [r7Error, setR7Error] = useState('')
  useEffect(() => {
    let cancelled = false
    setData(null)
    setErr('')
    setR7Error('')
    setRecord(null)
    setRecordError('')
    // 받는 곳이 남긴 공개 실패 코드 — 못 읽어도 나머지 내용은 그대로 보인다
    adminApi('GET', `crawl-source&job=${id}`).then((r) => { if (!cancelled) setRecord(r.publish as PublishRecord | null) }).catch((e: Error) => { if (!cancelled) setRecordError(e.message) })
    void (async () => {
      const [base, evidence] = await Promise.all([
        supabase.from('local_jobs').select('id,title,company,salary,location,hours,occupation_code,occupation_evidence,active,admin_hidden').eq('id', id).single(),
        supabase.rpc('admin_job_r7_read', { p_job_id: id }),
      ])
      if (cancelled) return
      if (base.error) { setErr(base.error.message); return }
      if (evidence.error) setR7Error(evidence.error.message)
      const [full] = await withPrivateFields(supabase as unknown as JobsQueryClient, [base.data as JobPeek])
      if (cancelled) return
      setData({ ...full, ...(evidence.error || !evidence.data ? {} : evidence.data as JobPeek) })
    })().catch((e: Error) => { if (!cancelled) setErr(e.message) })
    return () => { cancelled = true }
  }, [id])
  if (err) return <p className="admin-error">{err}</p>
  if (!data) return <p>Đang tải…</p>
  const reasons = data.active && !data.admin_hidden ? [] : hiddenReasons(data, record, duplicate)
  const check = data.ocr_check && typeof data.ocr_check === 'object' ? data.ocr_check as R7Evidence : null
  const mismatches = Array.isArray(check?.mismatches) ? check.mismatches : []
  const compared = data.compared_values && typeof data.compared_values === 'object' ? data.compared_values as Record<string, unknown> : {}
  const posterText = String(data.ocr_text ?? '')
  return <div style={{ padding: 12, background: '#f8fafc', borderRadius: 8, display: 'grid', gap: 6 }}>
    <p style={{ margin: 0, fontWeight: 700, color: reasons.length ? '#d92d20' : '#15803d' }}>
      {data.active && !data.admin_hidden ? '🟢 Đang công khai' : `🔴 Chưa công khai — ${reasons.join(' · ') || 'lý do khác (xem nhật ký)'}`}</p>
    {recordError && <p className="admin-error" role="alert">Không đọc được lịch sử nhận tin: {recordError}</p>}
    {(['title', 'company', 'salary', 'location', 'hours', 'employer_phone', 'occupation_code', 'occupation_evidence'] as const).map((k) =>
      <p key={k} style={{ margin: 0 }}><b>{k}:</b> {String(data[k] ?? '—')}</p>)}
    <p style={{ margin: 0 }}><b>R7 — Đối chiếu ảnh:</b> {String(check?.status ?? 'chưa có kết quả')}</p>
    {r7Error && <p className="admin-error" role="alert">Không đọc được R7: {r7Error}</p>}
    {mismatches.length > 0 && <div style={{ overflowX: 'auto' }}><table className="admin-table"><thead><tr><th>Trường không khớp</th><th>Giá trị DB</th><th>Giá trị ảnh (OCR)</th></tr></thead><tbody>
      {mismatches.map((m, i) => <tr key={i}><td>{String(m.field ?? '—')}</td><td>{String(m.value ?? compared[String(m.field)] ?? '—')}</td><td>Đối chiếu trong văn bản OCR bên dưới (không có giá trị cặp trong R7)</td></tr>)}
    </tbody></table></div>}
    {check?.status === 'mismatch' && mismatches.length === 0 && <p className="admin-error">R7 mismatch nhưng không có chi tiết trường.</p>}
    {check?.status === 'ok' && <p>R7: Không có trường sai lệch.</p>}
    <details><summary>Giá trị DB kiểm tra</summary>{r7Fields.map(k => <p key={k} style={{ margin: 0 }}><b>{k}:</b> {String(compared[k] ?? '—')}</p>)}</details>
    <p style={{ margin: 0 }}><b>images:</b> {JSON.stringify(data.images ?? null)}</p>
    <details><summary>Văn bản OCR (giá trị đối chiếu từ ảnh, chưa tách riêng theo trường)</summary><pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{posterText || '—'}</pre></details>
    <pre style={{ whiteSpace: 'pre-wrap', margin: 0, maxHeight: 320, overflow: 'auto', background: '#fff', padding: 8, borderRadius: 6 }}>{String(data.description ?? '')}</pre>
  </div>
}

function isGuestPost(job: AdminJob): boolean {
  return job.origin === 'employer' && job.employer_id === null
}

// 관리자 공고 화면 나누기(대표 2026-12-19 "관리해야 되는 항목 따로", "완료된 공고를 일렬로 둘 필요 없음"):
// ① 처리 필요 = 비공개인데 관리자가 숨기지도, 마감되지도 않은 공고 + 확인할 줄·중복 게시판(AdminLinePicks)
// ② 운영 중 = 앱에 보이는 공고 ③ 종료·숨김 = 마감일이 지난 비공개·관리자 숨김·결정이 끝난 중복(대표 2026-12-26)·등록 뒤 14일 지난 비공개(대표 2026-12-27) ④ 직접 등록 = 기존 등록 양식. 한 번에 하나만 보인다.
// ⑤ 못 올린 글(대표 2026-12-25) = 수집했지만 회사 이름·위치 등이 없어 공고로 저장되지 않은 글(보기만).
type Section = 'todo' | 'live' | 'closed' | 'unposted' | 'register'
const CLOSED_LABEL = { hidden: 'Đã ẩn', duplicate: 'Trùng tin', expired: 'Hết hạn', stale: 'Quá 14 ngày chưa công khai', none: 'Chưa công khai' } as const
const today = () => new Date().toISOString().slice(0, 10)

export function AdminJobs({view='all', revision=0, register}:{view?:'all'|'public'|'korea'; revision?: number; register?: ReactNode}) {
  const [jobs, setJobs] = useState<AdminJob[]>([])
  const [koreaJobs,setKoreaJobs]=useState<KoreaJob[]>([])
  const [verified,setVerified]=useState<Set<number>>(new Set())
  const [premium, setPremium] = useState<Map<string, PremiumTier>>(new Map())
  const [section, setSection] = useState<Section>(view === 'public' || view === 'korea' ? 'live' : 'todo')
  const [search, setSearch] = useState('')
  const [origin, setOrigin] = useState<JobOrigin | 'all'>('all')
  const [guestOnly, setGuestOnly] = useState(false)
  const [peekId, setPeekId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [duplicates, setDuplicates] = useState<ReadonlySet<number>>(NO_DUPLICATES)
  const [suspects, setSuspects] = useState<ReadonlySet<number> | null>(null)

  const reload = () => listAdminJobs().then(setJobs).catch((e: Error) => setError(e.message))
  const reloadPremium = () => fetchPremiumJobIds().then(ids => setPremium(new Map(PREMIUM_TIERS.flatMap(t => ids[t].map(id => [id, t] as const))))).catch((e: Error) => setError(e.message))
  useEffect(() => { void reload(); void reloadPremium() }, [revision])
  useEffect(() => {
    void fetchKoreaJobs().then(setKoreaJobs)
    void Promise.all([
      supabase.from('job_work_locations').select('job_id').or('location_verified.eq.true,point_kind.eq.gate'),
      supabase.from('job_location_candidates').select('job_id').eq('status','approved')
    ]).then(([w,c])=>{
      if(w.error||c.error)return
      setVerified(new Set([...(w.data||[]),...(c.data||[])].map(p=>p.job_id)))
    })
  }, [])
  const counts = useMemo(() => {
    const day = today()
    const n = { todo: 0, live: 0, closed: 0 }
    for (const job of jobs) n[jobSection(job, day, duplicates, suspects)]++
    return n
  }, [jobs, duplicates, suspects])
  const filtered = useMemo(() => {
    if (section === 'register' || section === 'unposted') return []
    const day = today()
    const q = search.trim().toLowerCase()
    return jobs.filter(job => jobSection(job, day, duplicates, suspects) === section
      && (!q || `${job.title} ${job.company}`.toLowerCase().includes(q))
      && (origin === 'all' || job.origin === origin)
      && (!guestOnly || isGuestPost(job)))
  }, [jobs, section, search, origin, guestOnly, duplicates, suspects])

  async function toggle(job: AdminJob) {
    try { await setJobHidden(job.id, !job.admin_hidden); await reload() }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật tin.') }
  }

  async function choosePremium(job: AdminJob, tier: PremiumTier | null) {
    try { await setJobPremiumTier(job.id, tier); await reloadPremium() }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật tin.') }
  }

  const korea = <section className="admin-panel"><h2>Tin Hàn Quốc ({koreaJobs.length})</h2><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Mã / Tiêu đề</th><th>Vị trí</th><th>Trạng thái</th></tr></thead><tbody>{koreaJobs.map(j=><tr key={j.id}><td><a href={`/viec-han-quoc/${j.id}`} target="_blank" rel="noreferrer">#{j.id} — {j.title_vi||j.title||'Chưa có tiêu đề'}</a></td><td>{j.region||j.province||'—'}</td><td>Công khai</td></tr>)}</tbody></table></div></section>
  if (view === 'korea') return korea

  const segments: [Section, string][] = [
    ['todo', `Cần xử lý (처리 필요) ${counts.todo}`],
    ['live', `Đang công khai (운영 중) ${counts.live}`],
    ['closed', `Đã kết thúc · Đã ẩn (종료·숨김) ${counts.closed}`],
    ['unposted', 'Chưa đăng được (못 올린 글)'],
    ...(register ? [['register', 'Đăng tin trực tiếp (직접 등록)'] as [Section, string]] : []),
  ]
  return <>
    <div className="admin-segments" role="group" aria-label="Phân loại tin" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
      {segments.map(([key, label]) => <button key={key} type="button" aria-pressed={section === key} onClick={() => { setSection(key); setPeekId(null) }}
        style={{ border: `1px solid ${section === key ? '#e74c3c' : '#d8dee8'}`, background: section === key ? '#e74c3c' : '#fff', color: section === key ? '#fff' : '#4a5568', fontWeight: section === key ? 700 : 400, borderRadius: 999, padding: '8px 14px', font: 'inherit', fontSize: 13, cursor: 'pointer' }}>{label}</button>)}
    </div>
    {section === 'register' ? register : section === 'unposted' ? <AdminUnposted /> : <>
      {section === 'todo' && <AdminLinePicks onDuplicates={(decided, suspected) => { setDuplicates(decided); setSuspects(suspected) }} />}
      <section className="admin-panel">
        <div className="admin-toolbar">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm tiêu đề hoặc công ty" />
          <select value={origin} onChange={e => setOrigin(e.target.value as JobOrigin | 'all')}>
            <option value="all">Tất cả nguồn</option><option value="crawler">Crawler</option>
            <option value="employer">Doanh nghiệp</option><option value="admin">Admin</option><option value="legacy">Legacy</option>
          </select>
          <label className="admin-checkbox">
            <input type="checkbox" checked={guestOnly} onChange={e => setGuestOnly(e.target.checked)} />
            Chỉ tin đăng nhanh (không đăng ký)
          </label>
        </div>
        {section === 'todo' && <p style={{ margin: '0 0 10px', fontSize: 13, color: '#7b8494' }}>Tin chưa công khai, chưa bị ẩn, chưa hết hạn và chưa quá 14 ngày — mở "Xem nội dung" để xem lý do. (비공개 이유는 내용 보기에서)</p>}
        {error && <p className="admin-error">{error}</p>}
        <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
          <th>Tin tuyển dụng</th><th>Nguồn</th><th>Vị trí</th><th>SĐT liên hệ</th><th>Trạng thái</th><th>Vận hành</th>
        </tr></thead><tbody>{filtered.length === 0 && <tr><td colSpan={6}><em>Không có tin.</em></td></tr>}{filtered.map(job => <Fragment key={job.id}><tr>
          <td><a href={`/viec-lam/sb-${job.id}`} target="_blank" rel="noreferrer"><strong>{job.title}</strong></a><small>{job.company} · #{job.id}</small>
            <br /><button type="button" className="admin-action" aria-expanded={peekId === job.id} onClick={() => setPeekId(peekId === job.id ? null : job.id)}>{peekId === job.id ? 'Đóng' : 'Xem nội dung (내용 보기)'}</button></td>
          <td>
            {job.origin}
            {isGuestPost(job) && <><br /><span className="admin-badge admin-badge--guest">⚡ Không đăng ký</span></>}
          </td>
          <td>{verified.has(job.id)?'Đã xác nhận':'Chờ xác nhận'}</td>
          <td>{job.employer_phone || '—'}</td>
          <td>{job.admin_hidden ? 'Đã ẩn' : job.active ? 'Hoạt động' : CLOSED_LABEL[closedReason(job, today(), duplicates, suspects) ?? 'none']}</td>
          <td><button className="admin-action" onClick={() => toggle(job)}>{job.admin_hidden ? 'Hiện lại' : 'Ẩn tin'}</button>
            {(section === 'live' || premium.has(`sb-${job.id}`)) && <><br /><label className="admin-checkbox">Tin trả phí (유료)
              <select aria-label={`Hạng tin trả phí #${job.id}`} value={premium.get(`sb-${job.id}`) ?? ''} onChange={e => choosePremium(job, (e.target.value || null) as PremiumTier | null)}>
                <option value="">Không (해제)</option>
                <option value="A">A — đầu trang (메인 상단)</option>
                <option value="B">B — ảnh lớn (이미지형)</option>
                <option value="C">C — cơ bản (기본형)</option>
              </select></label></>}</td>
        </tr>{peekId === job.id && <tr><td colSpan={6}><JobPeekPanel id={job.id} duplicate={duplicates.has(job.id) ? 'duplicate' : suspects?.has(job.id) ? 'suspect' : null} /></td></tr>}</Fragment>)}</tbody></table></div>
      </section>
      {section === 'live' && view === 'all' && korea}
    </>}
  </>
}
