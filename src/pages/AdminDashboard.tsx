import { parseAdminJobDraft, adminSavedJob, readAdminPost } from '../lib/adminJobDraft'
import { checkedAdminCreateJob } from '../lib/jobPolicyWrite'
import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import type { JobCategory } from '../types/job'
import type { Job } from '../types/job'
import { AdminJobs } from '../components/admin/AdminJobs'
import { AdminUsers } from '../components/admin/AdminUsers'
import { AdminBrands } from '../components/admin/AdminBrands'
import { AdminReports } from '../components/admin/AdminReports'
import { AdminInquiries } from '../components/admin/AdminInquiries'
import { AdminAuditLogs } from '../components/admin/AdminAuditLogs'
import { AdminLocations } from '../components/admin/AdminLocations'
import { listAdminJobs, listAdminUsers } from '../lib/adminOperations'
import { CATEGORY_ICONS, CATEGORY_LABELS as CATEGORY_NAME_LABELS } from '../data/categories'
import { uploadJobPhotos } from '../lib/postJobSubmit'

type Tab = 'dashboard' | 'jobs' | 'users' | 'brands' | 'reports' | 'inquiries' | 'locations' | 'audit'
const ADMIN_TABS: readonly Tab[] = ['dashboard', 'jobs', 'users', 'brands', 'reports', 'inquiries', 'locations', 'audit']

interface Stats {
  koreaJobs: number
  localUsers: number
  localEmployers: number
  localJobs: number
}

/**
 * 2026-09-16 사용자 지시로 수정(Astra 조사 1번, "관리자 통계의 localStorage
 * 의존"): 이전엔 이 대시보드 개요 탭만 `localStorage`(`vgb_accounts`/
 * `vgb_jobs`, 회원가입/게스트 지원 초기 프로토타입 시절의 브라우저별 임시
 * 저장값 — 실제 Supabase 인증/DB 도입 이후로는 갱신되지 않는 죽은 값이라
 * 관리자가 보는 통계가 "이 브라우저에서 마지막으로 뭔가 저장됐을 때"의
 * 스냅샷일 뿐 실제 운영 회원/공고 수와 무관했다)를 썼다 — Users/Jobs 관리
 * 탭(`AdminUsers.tsx`/`AdminJobs.tsx`)은 이미 실제 Supabase RPC/테이블
 * (`admin_list_users`/`local_jobs`)을 쓰고 있었으므로, 새 DB/RLS 없이 그
 * 동일한 함수(`listAdminUsers`/`listAdminJobs`)를 재사용해 개요 탭도 같은
 * 실제 데이터를 반영하도록 고친다.
 */

const EMPTY_JOB: Omit<Job, 'id'> = {
  title: '',
  company: '',
  category: 'khac',
  salary: '',
  location: '',
  hours: '',
  employerPhone: '',
  applicationDeadline: '',
  urgent: false,
  description: '',
  postedAt: new Date().toISOString().slice(0, 10),
  lat: undefined,
  lng: undefined,
  imageUrl: '',
  workPeriod: '',
  workDays: '',
  education: '',
  preference: '',
  numHires: '',
  companyVerified: false,
  companyFoundedYear: undefined,
  hireCount: undefined,
}

// 2026-09-17 사용자 지시로 신규 13개 대분류 체계 도입 — 중복 정의 대신
// data/categories.ts(단일 진실 공급원)의 라벨/아이콘을 그대로 합성한다.
const CATEGORY_LABELS: Record<JobCategory, string> = Object.fromEntries(
  (Object.keys(CATEGORY_NAME_LABELS) as JobCategory[]).map((c) => [c, `${CATEGORY_ICONS[c]} ${CATEGORY_NAME_LABELS[c]}`]),
) as Record<JobCategory, string>

export default function AdminDashboard() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const tab: Tab = ADMIN_TABS.includes(requestedTab as Tab) ? requestedTab as Tab : 'dashboard'
  const setTab = (next: Tab) => {
    if (next === tab) return
    setSearchParams(previous => {
      const params = new URLSearchParams(previous)
      params.set('tab', next)
      return params
    })
  }
  const [jobsView,setJobsView] = useState<'all'|'public'|'korea'>('all')
  const [usersView,setUsersView] = useState<'all'|'employer'>('all')
  const openJobs=(view:'all'|'public'|'korea')=>{setJobsView(view);setTab('jobs')}
  const openEmployers=()=>{setUsersView('employer');setTab('users')}

  // Dashboard state
  const [stats, setStats] = useState<Stats>({ koreaJobs: 0, localUsers: 0, localEmployers: 0, localJobs: 0 })
  const [loading, setLoading] = useState(false)
  // 2026-09-15 사용자 지시로 수정(Astra 조사): korea_jobs count 조회가
  // error를 확인하지 않아 실패해도 "0건"으로 보였다 — "0건"과 "조회 실패"를
  // 각 소스별로 구분한다("Tổng"은 localJobs/koreaJobs 둘 중 하나라도 실패하면
  // "—").
  const [koreaJobsError, setKoreaJobsError] = useState(false)
  const [localJobsError, setLocalJobsError] = useState(false)
  const [usersError, setUsersError] = useState(false)
  const [recentAccounts, setRecentAccounts] = useState<{ id: string; name: string; status: string; role: string; createdAt: string }[]>([])

  // Post job state
  const [rawText, setRawText] = useState('')
  const [jobForm, setJobForm] = useState<Omit<Job, 'id'>>(EMPTY_JOB)
  const [source, setSource] = useState('Facebook')
  const [parseError, setParseError] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedJob, setSavedJob] = useState<ReturnType<typeof adminSavedJob> | null>(null)
  const [previewReady, setPreviewReady] = useState(false)
  const [jobsRevision, setJobsRevision] = useState(0)
  useEffect(() => { setPreviewReady(false) }, [jobForm, source])

  function importDraft() {
    try {
      const draft = parseAdminJobDraft(rawText, Object.keys(CATEGORY_LABELS))
      setJobForm({ ...EMPTY_JOB, ...draft, postedAt: new Date().toISOString().slice(0, 10) })
      setParseError('')
      setSavedJob(null)
    } catch (cause) { setParseError(cause instanceof Error ? cause.message : 'Bản nháp không hợp lệ.') }
  }

  async function handleLogout() {
    await logout()
    navigate('/')
  }

  useEffect(() => {
    setLoading(true)
    Promise.all([
      // 베이스 테이블 korea_jobs는 anon/authenticated에 권한을 주지 않는다(0012) — 관리자 로그인으로도 count가 permission denied가 되어
      // "Tin Hàn Quốc"·"Tổng"이 항상 "—"였다(2026-10-08). 공개 뷰 korea_jobs_public(status='active'·미만료)으로 센다.
      supabase.from('korea_jobs_public').select('id', { count: 'exact', head: true }),
      listAdminUsers().catch(() => null),
      // "Tin VN đang tuyển"은 실제로 모집 중인(active && !admin_hidden) 공고
      // 수를 뜻하므로, 관리 목적으로 전체를 반환하는 listAdminJobs() 결과를
      // 그 기준으로 다시 좁힌다(local_jobs 자체를 다시 조회하지 않음).
      listAdminJobs().catch(() => null),
    ]).then(([koreaRes, users, jobs]) => {
      setKoreaJobsError(!!koreaRes.error)
      setUsersError(users === null)
      setLocalJobsError(jobs === null)
      // 대시보드 숫자·최근 가입도 실제 가입자만(시험 스크립트 계정 제외, 대표 2026-12-19)
      const realUsers = users ? users.filter((u) => !u.is_test) : null
      setStats({
        koreaJobs: koreaRes.count ?? 0,
        localUsers: realUsers ? realUsers.filter((u) => u.role === 'seeker').length : 0,
        localEmployers: realUsers ? realUsers.filter((u) => u.role === 'employer').length : 0,
        localJobs: jobs ? jobs.filter((j) => j.active && !j.admin_hidden).length : 0,
      })
      setRecentAccounts(
        realUsers
          ? realUsers.slice(0, 10).map((u) => ({
              id: u.user_id,
              name: u.display_name || '(Chưa đặt tên)',
              role: u.role ?? 'seeker',
              status: u.status,
              createdAt: u.joined_at,
            }))
          : [],
      )
      setLoading(false)
    })
  }, [])

  // 원문 자동 채우기: 공통 판독기(lib/adminJobDraft.readAdminPost)로만 — 브라우저에서 AI를 부르지 않는다(#701 D).
  function handleParse() {
    if (!rawText.trim()) return
    setParseError('')
    const read = readAdminPost(rawText)
    if (!read.company && !read.location && !read.salary && !read.employerPhone) setParseError('Không đọc được bài đăng. Thử lại hoặc điền thủ công.')
    setJobForm({ ...EMPTY_JOB, ...read, postedAt: new Date().toISOString().slice(0, 10) })
  }

  async function handleSave() {
    if (saving || !previewReady) return
    if (!jobForm.title || !jobForm.company) {
      setParseError('Vui lòng điền ít nhất Tiêu đề và Công ty.')
      return
    }
    setSaving(true)
    setParseError('')
    let error: { message: string } | null = null
    let saved: ReturnType<typeof adminSavedJob> | null = null
    try {
      const result = await checkedAdminCreateJob(supabase, {
      title: jobForm.title,
      company: jobForm.company,
      category: jobForm.category,
      salary: jobForm.salary,
      location: jobForm.location,
      hours: jobForm.hours || null,
      employer_phone: jobForm.employerPhone,
      application_deadline: jobForm.applicationDeadline || null,
      urgent: jobForm.urgent ?? false,
      description: source.trim()
        ? `${jobForm.description}\n[source:${source.trim()}]`
        : jobForm.description,
      posted_at: new Date().toISOString().slice(0, 10),
      lat: jobForm.lat ?? null,
      lng: jobForm.lng ?? null,
      image_url: jobForm.imageUrl?.trim() || null,
      work_period: jobForm.workPeriod?.trim() || null,
      work_days: jobForm.workDays?.trim() || null,
      education: jobForm.education?.trim() || null,
      preference: jobForm.preference?.trim() || null,
      num_hires: jobForm.numHires?.trim() || null,
      company_verified: jobForm.companyVerified ?? false,
      company_founded_year: jobForm.companyFoundedYear ?? null,
      hire_count: jobForm.hireCount ?? null,
      // 원문 근거가 있을 때만(readAdminPost) — 없으면 NULL → 기존 DB 공개 판정(R8)
      occupation_code: jobForm.occupationCode || null,
      occupation_evidence: jobForm.occupationEvidence || null,
    }, rawText)
      error = result.error
      if (!error) saved = adminSavedJob(result.data)
    } catch (cause) {
      error = { message: cause instanceof Error ? cause.message : 'Không thể kiểm tra tin.' }
    }
    if (error) {
      setParseError('Lỗi lưu dữ liệu: ' + error.message)
    } else {
      setSavedJob(saved)
      setJobsRevision(value => value + 1)
      setRawText('')
      setJobForm(EMPTY_JOB)
      setSource('Facebook')
      if (saved?.isPublic) setStats(prev => ({ ...prev, localJobs: prev.localJobs + 1 }))
    }
    setSaving(false)
  }

  // ─── Main ───
  // (인증/권한 검증은 RequireAdmin 래퍼(App.tsx)에서 처리됨 — Supabase Auth 로그인 +
  //  app_metadata.role === 'admin' 확인. 여기 도달했다는 것은 이미 관리자로 인증된 상태.)
  return (
    <div style={{ background: '#f4f6fb', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{
        background: 'linear-gradient(135deg, #1a1a2e, #0f3460)',
        padding: '20px 24px', color: '#fff',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between'
      }}>
        <div>
          <h1 style={{ fontSize: '20px', fontWeight: 800, margin: 0 }}>Dashboard Quản trị</h1>
          <p style={{ fontSize: '13px', opacity: 0.7, margin: '4px 0 0' }}>Việc gần tôi</p>
        </div>
        <button onClick={handleLogout} style={{
          background: 'rgba(255,255,255,0.15)', color: '#fff', border: 'none',
          borderRadius: '8px', padding: '8px 16px', fontSize: '13px', cursor: 'pointer'
        }}>Đăng xuất</button>
      </div>

      {/* Tabs */}
      <div style={{ background: '#fff', borderBottom: '1px solid #eee', display: 'flex' }}>
        {([['dashboard', '📊 Dashboard'], ['jobs', '📋 Jobs'], ['users', '👥 Users'], ['brands', '🏷️ Brands'], ['reports', '🚩 Reports'], ['inquiries', '💬 Hỏi đáp 1:1'], ['locations', '📍 Vị trí'], ['audit', '🧾 Audit Logs']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: '14px 24px', fontSize: '14px', fontWeight: tab === t ? 700 : 400,
            color: tab === t ? '#e74c3c' : '#666', background: 'none', border: 'none',
            borderBottom: tab === t ? '3px solid #e74c3c' : '3px solid transparent',
            cursor: 'pointer'
          }}>{label}</button>
        ))}
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '24px 16px' }}>

        {/* ── DASHBOARD TAB ── */}
        {tab === 'dashboard' && (
          loading ? (
            <div style={{ textAlign: 'center', padding: '48px', color: '#888' }}>Đang tải...</div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', marginBottom: '28px' }}>
                {[
                  { label: 'Nhà tuyển dụng', value: usersError ? '—' : stats.localEmployers, icon: '🏢', color: '#27ae60', click:openEmployers },
                  { label: 'Tin VN đang tuyển', value: localJobsError ? '—' : stats.localJobs, icon: '📋', color: '#e67e22', click:()=>openJobs('public') },
                  { label: 'Tin Hàn Quốc', value: koreaJobsError ? '—' : stats.koreaJobs, icon: '🇰🇷', color: '#c0392b', click:()=>openJobs('korea') },
                ].map(s => (
                  <button type="button" key={s.label} onClick={s.click} style={{textAlign:"left",cursor:"pointer",borderRadius:0,border:"1px solid #ddd",
                    background: '#fff', padding: '20px',
                    boxShadow: '0 2px 12px rgba(0,0,0,0.06)', borderTop: `4px solid ${s.color}`
                  }}>
                    <div style={{ fontSize: '28px', marginBottom: '8px' }}>{s.icon}</div>
                    <div style={{ fontSize: '32px', fontWeight: 800, color: s.color }}>{s.value}</div>
                    <div style={{ fontSize: '13px', color: '#888', marginTop: '4px' }}>{s.label}</div>
                  </button>
                ))}
              </div>

              <div style={{
                background: 'linear-gradient(135deg, #1a1a2e, #0f3460)', borderRadius: '16px',
                padding: '20px 24px', color: '#fff', marginBottom: '28px',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px'
              }}>
                <button type="button" onClick={()=>openJobs("all")} style={{textAlign:"right",background:"transparent",border:0,color:"inherit",cursor:"pointer"}}>
                  <p style={{ fontSize: '13px', opacity: 0.7, margin: '0 0 4px' }}>Tổng tin tuyển dụng</p>
                  {/* 2026-09-15/16 사용자 지시로 수정: 두 항목(local_jobs 기준
                      localJobs, korea_jobs 기준 koreaJobs) 중 하나라도 조회가
                      실패하면 그 값을 0으로 두고 그대로 합산해 "불완전한 합계"를
                      진짜 합계처럼 보여줬다 — 둘 중 하나라도 실패하면 합계도
                      "—"로 표시한다(성공 시 합산 동작은 그대로 유지). */}
                  <p style={{ fontSize: '36px', fontWeight: 800, margin: 0 }}>
                    {(localJobsError || koreaJobsError) ? '—' : stats.localJobs + stats.koreaJobs}
                  </p>
                </button>
              </div>

              <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}>
                <h2 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '16px', color: '#1a1a1a' }}>Người dùng mới nhất</h2>
                {usersError ? (
                  <p style={{ color: '#c0392b', fontSize: '14px' }} role="alert">Không thể tải danh sách người dùng.</p>
                ) : recentAccounts.length === 0 ? (
                  <p style={{ color: '#aaa', fontSize: '14px' }}>Chưa có người dùng nào.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {recentAccounts.map(acc => (
                      <div key={acc.id} style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        padding: '12px 16px', background: '#f9f9f9', borderRadius: '10px'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <div style={{
                            width: '36px', height: '36px', borderRadius: '50%',
                            background: acc.role === 'employer' ? '#e8f5e9' : '#e3f2fd',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px'
                          }}>{acc.role === 'employer' ? '🏢' : '👤'}</div>
                          <div>
                            <p style={{ margin: 0, fontWeight: 600, fontSize: '14px' }}>{acc.name}</p>
                            <p style={{ margin: 0, fontSize: '12px', color: acc.status === 'suspended' ? '#c0392b' : '#888' }}>
                              {acc.status === 'suspended' ? 'Đã tạm khóa' : 'Đang hoạt động'}
                            </p>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <span style={{
                            fontSize: '11px', fontWeight: 600, padding: '3px 10px', borderRadius: '20px',
                            background: acc.role === 'employer' ? '#e8f5e9' : '#e3f2fd',
                            color: acc.role === 'employer' ? '#27ae60' : '#2980b9'
                          }}>{acc.role === 'employer' ? 'NTD' : 'Tìm việc'}</span>
                          <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#aaa' }}>
                            {new Date(acc.createdAt).toLocaleDateString('vi-VN')}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )
        )}

        {/* ── POST JOB TAB ── */}
        {tab === 'jobs' && (
          <AdminJobs key={jobsView} view={jobsView} revision={jobsRevision} register={<div>
            {/* Step 1: Paste */}
            <div style={{ background: '#fff', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 12px rgba(0,0,0,0.06)', marginBottom: '20px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 6px', color: '#1a1a1a' }}>
                📋 Bước 1 — Nhập bản nháp hoặc bài đăng
              </h2>
              <p style={{ fontSize: '13px', color: '#888', margin: '0 0 16px' }}>
                Dán bản nháp JSON đã chuẩn bị rồi chọn Nhập bản nháp. Bạn cũng có thể điền trực tiếp ở bước 2.
              </p>
              <textarea
                value={rawText}
                onChange={e => setRawText(e.target.value)}
                placeholder="Dán nội dung bài đăng Facebook vào đây...&#10;&#10;Ví dụ:&#10;🔥 TUYỂN GẤP nhân viên phục vụ&#10;📍 Địa điểm: Quán Cafe ABC, Hà Nội&#10;💰 Lương: 4-5 triệu/tháng&#10;📞 LH: 0912 345 678"
                style={{
                  width: '100%', height: '160px', padding: '14px', border: '2px solid #e0e0e0',
                  borderRadius: '12px', fontSize: '14px', resize: 'vertical',
                  outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit'
                }}
              />
              <button type="button" onClick={importDraft} disabled={saving || !rawText.trim()} style={{ marginTop: '12px', marginRight: '12px', padding: '12px 20px' }}>Nhập bản nháp JSON</button>
              <button
                onClick={handleParse}
                disabled={!rawText.trim()}
                style={{
                  marginTop: '12px', padding: '12px 28px',
                  background: !rawText.trim() ? '#ccc' : 'linear-gradient(135deg, #e74c3c, #c0392b)',
                  color: '#fff', border: 'none', borderRadius: '10px',
                  fontSize: '14px', fontWeight: 700, cursor: !rawText.trim() ? 'not-allowed' : 'pointer'
                }}
              >
                ✨ Phân tích tự động
              </button>
            </div>

            {/* Step 2: Form */}
            <div style={{ background: '#fff', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 6px', color: '#1a1a1a' }}>
                ✏️ Bước 2 — Kiểm tra & lưu tin
              </h2>
              <p style={{ fontSize: '13px', color: '#888', margin: '0 0 20px' }}>
                Kiểm tra thông tin, xem trước rồi chọn Đăng công khai. Chỉ tài khoản quản trị của bạn thực hiện việc đăng.
              </p>

              {parseError && (
                <div style={{ background: '#ffeaea', border: '1px solid #e74c3c', borderRadius: '10px', padding: '12px 16px', marginBottom: '16px', fontSize: '13px', color: '#c0392b' }}>
                  ⚠️ {parseError}
                </div>
              )}

              {savedJob && (
                <div style={{ background: '#eafaf1', border: '1px solid #27ae60', borderRadius: '10px', padding: '12px 16px', marginBottom: '16px', fontSize: '13px', color: '#1e8449' }}>
                  {savedJob.isPublic ? 'Đã lưu và bật công khai' : 'Đã lưu nhưng chưa công khai'} — #{savedJob.id}.
                  {savedJob.isPublic
                    ? <a href={savedJob.href} target="_blank" rel="noreferrer"> Xem tin trên ứng dụng</a>
                    : <span> Kiểm tra trạng thái trong danh sách quản lý ở phía trên.</span>}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                {/* Title */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Tiêu đề *</label>
                  <input value={jobForm.title} onChange={e => setJobForm(f => ({ ...f, title: e.target.value }))} style={inputStyle} placeholder="VD: Tuyển nhân viên pha chế" />
                </div>
                {/* Company */}
                <div>
                  <label style={labelStyle}>Công ty / Cơ sở *</label>
                  <input value={jobForm.company} onChange={e => setJobForm(f => ({ ...f, company: e.target.value }))} style={inputStyle} placeholder="Tên công ty" />
                </div>
                {/* Category */}
                <div>
                  <label style={labelStyle}>Ngành nghề</label>
                  <select value={jobForm.category} onChange={e => setJobForm(f => ({ ...f, category: e.target.value as JobCategory }))} style={inputStyle}>
                    {Object.entries(CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                {/* Salary */}
                <div>
                  <label style={labelStyle}>Mức lương</label>
                  <input value={jobForm.salary} onChange={e => setJobForm(f => ({ ...f, salary: e.target.value }))} style={inputStyle} placeholder="VD: 5-7 triệu/tháng" />
                </div>
                {/* Phone */}
                <div>
                  <label style={labelStyle}>Số điện thoại</label>
                  <input value={jobForm.employerPhone} onChange={e => setJobForm(f => ({ ...f, employerPhone: e.target.value }))} style={inputStyle} placeholder="0912 345 678" />
                </div>
                {/* Location */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Địa điểm</label>
                  <input value={jobForm.location} onChange={e => setJobForm(f => ({ ...f, location: e.target.value }))} style={inputStyle} placeholder="VD: Hà Nội — Cầu Giấy" />
                </div>
                {/* Hours */}
                <div>
                  <label style={labelStyle}>Giờ làm việc</label>
                  <input value={jobForm.hours || ''} onChange={e => setJobForm(f => ({ ...f, hours: e.target.value }))} style={inputStyle} placeholder="VD: Ca sáng 8:00–12:00" />
                </div>
                {/* Deadline */}
                <div>
                  <label style={labelStyle}>Hạn nộp hồ sơ</label>
                  <input type="date" value={jobForm.applicationDeadline} onChange={e => setJobForm(f => ({ ...f, applicationDeadline: e.target.value }))} style={inputStyle} />
                </div>
                {/* Work period */}
                <div>
                  <label style={labelStyle}>Thời hạn hợp đồng</label>
                  <input value={jobForm.workPeriod || ''} onChange={e => setJobForm(f => ({ ...f, workPeriod: e.target.value }))} style={inputStyle} placeholder="VD: 6 tháng - 1 năm" />
                </div>
                {/* Work days */}
                <div>
                  <label style={labelStyle}>Ngày làm việc</label>
                  <input value={jobForm.workDays || ''} onChange={e => setJobForm(f => ({ ...f, workDays: e.target.value }))} style={inputStyle} placeholder="VD: Thứ 2 - Thứ 6" />
                </div>
                {/* Num hires */}
                <div>
                  <label style={labelStyle}>Số lượng tuyển</label>
                  <input value={jobForm.numHires || ''} onChange={e => setJobForm(f => ({ ...f, numHires: e.target.value }))} style={inputStyle} placeholder="VD: 5 người" />
                </div>
                {/* Education */}
                <div>
                  <label style={labelStyle}>Trình độ học vấn</label>
                  <input value={jobForm.education || ''} onChange={e => setJobForm(f => ({ ...f, education: e.target.value }))} style={inputStyle} placeholder="VD: Không yêu cầu" />
                </div>
                {/* Preference */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Ưu tiên</label>
                  <input value={jobForm.preference || ''} onChange={e => setJobForm(f => ({ ...f, preference: e.target.value }))} style={inputStyle} placeholder="VD: Ưu tiên ở gần, sinh viên" />
                </div>
                {/* Trust info */}
                <div>
                  <label style={labelStyle}>Năm thành lập công ty</label>
                  <input type="number" value={jobForm.companyFoundedYear ?? ''} onChange={e => setJobForm(f => ({ ...f, companyFoundedYear: e.target.value ? Number(e.target.value) : undefined }))} style={inputStyle} placeholder="VD: 2015" />
                </div>
                <div>
                  <label style={labelStyle}>Số lần đã tuyển</label>
                  <input type="number" value={jobForm.hireCount ?? ''} onChange={e => setJobForm(f => ({ ...f, hireCount: e.target.value ? Number(e.target.value) : undefined }))} style={inputStyle} placeholder="VD: 12" />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', paddingTop: '22px' }}>
                  <input type="checkbox" id="companyVerified" checked={!!jobForm.companyVerified} onChange={e => setJobForm(f => ({ ...f, companyVerified: e.target.checked }))} style={{ width: '18px', height: '18px', cursor: 'pointer' }} />
                  <label htmlFor="companyVerified" style={{ fontSize: '14px', color: '#333', cursor: 'pointer', fontWeight: 600 }}>✔ Đã xác minh công ty</label>
                </div>
                {/* Description */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Mô tả công việc</label>
                  <textarea value={jobForm.description} onChange={e => setJobForm(f => ({ ...f, description: e.target.value }))} style={{ ...inputStyle, height: '120px', resize: 'vertical' }} placeholder="Mô tả chi tiết công việc..." />
                </div>
                {/* Image Upload */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Ảnh công việc</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', background: '#1976d2', color: '#fff', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}>
                      📁 파일 선택
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={async e => {
                          const file = e.target.files?.[0]
                          if (!file) return
                          // 공고 사진 올리기는 공고 등록 데이터 모듈 한 곳(postJobSubmit.uploadJobPhotos, #1171 블록 경계)
                          try {
                            const { imageUrl } = await uploadJobPhotos([file])
                            if (imageUrl) setJobForm(f => ({ ...f, imageUrl }))
                          } catch (err) { alert('업로드 실패: ' + (err instanceof Error ? err.message : String(err))) }
                        }}
                      />
                    </label>
                    {jobForm.imageUrl && (
                      <button type="button" onClick={() => setJobForm(f => ({ ...f, imageUrl: '' }))} style={{ padding: '6px 12px', background: '#ef5350', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}>삭제</button>
                    )}
                  </div>
                  {jobForm.imageUrl && (
                    <img src={jobForm.imageUrl} alt="preview" style={{ marginTop: '8px', maxHeight: '160px', borderRadius: '8px', objectFit: 'cover', display: 'block' }} />
                  )}
                </div>
                {/* Source */}
                <div>
                  <label style={labelStyle}>Nguồn tin</label>
                  <input value={source} onChange={e => setSource(e.target.value)} style={inputStyle} placeholder="VD: Facebook, Zalo..." />
                </div>
                {/* Urgent */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', paddingTop: '22px' }}>
                  <input type="checkbox" id="urgent" checked={!!jobForm.urgent} onChange={e => setJobForm(f => ({ ...f, urgent: e.target.checked }))} style={{ width: '18px', height: '18px', cursor: 'pointer' }} />
                  <label htmlFor="urgent" style={{ fontSize: '14px', color: '#333', cursor: 'pointer', fontWeight: 600 }}>🔴 Tuyển gấp</label>
                </div>
              </div>

              <button type="button" disabled={saving} onClick={() => {
                if (!jobForm.title.trim() || !jobForm.company.trim()) { setParseError('Vui lòng điền tiêu đề và công ty.'); return }
                setParseError(''); setPreviewReady(true)
              }} style={{ marginTop: '20px', padding: '12px 20px' }}>Xem trước tin</button>
              {previewReady && <section aria-label="Xem trước tin tuyển dụng" style={{ marginTop: '16px', padding: '16px', border: '1px solid #ddd', borderRadius: '10px' }}>
                <h3>{jobForm.title}</h3><p>{jobForm.company}</p>
                <dl>
                  <dt>Ngành nghề</dt><dd>{CATEGORY_NAME_LABELS[jobForm.category]}</dd>
                  <dt>Tiền công</dt><dd>{jobForm.salary || 'Chưa cung cấp'}</dd>
                  <dt>Địa điểm</dt><dd>{jobForm.location || 'Chưa cung cấp'}</dd>
                  <dt>Giờ làm</dt><dd>{jobForm.hours || 'Chưa cung cấp'}</dd>
                  <dt>Liên hệ</dt><dd>{jobForm.employerPhone || 'Chưa cung cấp'}</dd>
                </dl>
                <p style={{ whiteSpace: 'pre-wrap' }}>{jobForm.description}</p>
                {jobForm.imageUrl && <img src={jobForm.imageUrl} alt="Ảnh công việc" style={{ maxWidth: '100%', maxHeight: '200px' }} />}
                <p>Đăng công khai sẽ đưa tin vào danh sách việc làm. Vị trí chưa xác minh có thể chưa xuất hiện trên bản đồ.</p>
              </section>}

              <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
                <button onClick={handleSave} disabled={saving || !previewReady} style={{
                  flex: 1, padding: '14px',
                  background: 'linear-gradient(135deg, #27ae60, #2ecc71)',
                  color: '#fff', border: 'none', borderRadius: '12px',
                  fontSize: '15px', fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer'
                }}>
                  {saving ? '⏳ Đang lưu...' : 'Đăng công khai'}
                </button>
                <button onClick={() => { setJobForm(EMPTY_JOB); setRawText(''); setParseError(''); setSource('Facebook') }} style={{
                  padding: '14px 20px', background: '#f0f0f0', color: '#666',
                  border: 'none', borderRadius: '12px', fontSize: '14px', cursor: 'pointer'
                }}>🗑️ Xóa</button>
              </div>
            </div>
          </div>} />
        )}

        {tab === 'users' && <AdminUsers initialRole={usersView} />}
        {tab === 'brands' && <AdminBrands />}
        {tab === 'reports' && <AdminReports />}
        {tab === 'inquiries' && <AdminInquiries />}
        {tab === 'locations' && <AdminLocations />}
        {tab === 'audit' && <AdminAuditLogs />}
      </div>
    </div>
  )
}

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: '13px', fontWeight: 600, color: '#555', marginBottom: '6px'
}
const inputStyle: React.CSSProperties = {
  width: '100%', padding: '11px 14px', border: '1.5px solid #e0e0e0',
  borderRadius: '10px', fontSize: '14px', outline: 'none',
  boxSizing: 'border-box', fontFamily: 'inherit', background: '#fafafa'
}
