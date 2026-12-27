import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  MapPin, Timer, Award, GraduationCap, Users, Clock, Calendar, Briefcase, Building2,
  Bookmark, BookmarkCheck, Phone, MessageCircle, Mail, ChevronLeft, Bus, BedDouble, Utensils, CalendarCheck, House, Fuel, ChartNoAxesColumnIncreasing,
} from 'lucide-react'
import { CompanyReviews } from '../components/CompanyReviews'
import type { JobVietMapProps } from '../components/JobVietMap'
import { MessageEmployerModal } from '../components/MessageEmployerModal'
import { Toast } from '../components/Toast'
import { useAuth } from '../context/AuthContext'
import { ReportButton } from '../components/ReportButton'
import { CATEGORY_LABELS } from '../data/categories'
import { useJobs } from '../context/JobsContext'
import { addApplication, hasAppliedToJob } from '../lib/applicationsStorage'
import { buildProfile } from '../components/useApply'
import { ApplyUnavailableNotice } from '../components/ApplyUnavailableNotice'
import { snapshotCvPhotoForApplication } from '../lib/accountCvStorage'
import { formatDeadlineVi, JOB_CONTACT_HASH, resolveApplyAction, resolveApplyRoute } from '../lib/jobUtils'
import { fetchEmployerJobCount, rowToJob, rowToWorkLocation, withPrivateFields, type JobsQueryClient, EMPLOYER_JOBS_SELECT_COLUMNS, JOB_WORK_LOCATIONS_SELECT_COLUMNS } from '../lib/jobRows'
import { checkIsAdmin } from '../lib/accountRoles'
import { AnimatedBenefitIcon, hasAnimatedBenefitIcon } from '../components/AnimatedBenefitIcon'
import { supabase as adminPreviewClient } from '../lib/supabase'
import { LOCATION_LABELS, mapPointAccuracyNote } from '../lib/mapR1'
import { externalMapLinks, isVerifiedWorkLocation, resolveMapLocations, workLocationExternalLinks, type ExternalMapLinks } from '../lib/jobCoords'
import { isJobSaved, toggleSavedJobId } from '../lib/storage'
import { recordJobView } from '../lib/viewHistoryStorage'
import { brandBackdropColor, jobRepresentativeImageUrl, jobImagePublicUrl, jobSubPhotoUrl } from '../lib/companyLogo'
import { useBrandsOptional } from '../context/BrandsContext'
import { ConditionLines } from '../components/ConditionLines'
import { conditionItems, itemsCoveredBy, salaryParts } from '../lib/conditionLines'
import { companyKeyFromName } from '../lib/reviewsStorage'
import { JOB_SECTION_LABELS, JOB_SECTION_ORDER, JOB_TABS, SALARY_BASIS_LABEL, contactKindsOf, deadlineBadge, isGenericCompanyName, salaryPeriodLabel, jobSectionId, jobTags, shiftLabel, tabOfSection, weekendLabel, type JobTabKey } from '../lib/jobDetailView'
import { contactHostFor, balanceConditionColumns, detailSections, salaryAmounts, DETAIL_LABELS, sourceRecruitmentEligibility, type DetailTextKey } from '../lib/jobDetailSections'
import { descriptionRoleGroups, roleConditionSummary, roleSalaryLines, roleSalaryRows } from '../lib/jobRolePresentation'
import { insuranceTags } from '../lib/jobQuyenLoi'
import { sourceRecruitmentRoles } from '../lib/sourceRecruitmentRoles'
import { companyLine, detailTitle } from '../lib/companyBranch'
import { recruitOrdered } from '../lib/recruitColumns'
import { planJobDirections } from '../lib/directionsPlan'
import { isWideAreaAddress } from '../lib/addressParse'
import { RECRUITMENT_LABELS } from '../lib/jobConditions'
import type { JobSection } from '../data/jobSchema'
import type { Job } from '../types/job'
import { sanitizeTemplateHtml } from '../lib/templateHtml'
import { detailLook } from '../lib/albamonTemplate'
import { AiPhotoBadge } from '../lib/AiPhotoBadge'
import { brandFor } from '../lib/brandLogo'
import { photoCategory } from '../lib/cardPhoto'
import { DetailRich } from '../components/DetailRich'
import { richPill } from '../lib/detailRich'
import '../components/template/AlbamonTemplate.css'

// 근무조건 칸이 'Xem thêm'으로 접힐 때 전체 내용을 보여 줄 상세요강 소제목.
import { activeBenefitText as activeBenefitTextOf, benefitFlags, conditionSalaryLines as conditionSalaryLinesOf, employmentText as employmentTextOf, isAllowanceNote as isAllowanceNoteOf, rolePayHead, rolePayRows } from '../lib/jobDetailDerive'
import { emailApplyUrl, recruitingEmailOf } from '../lib/emailApply'
import { usesAlbamonLayout, albamonConditionLines, albamonCompose, sourceAgeValue } from '../lib/jobQuyenLoi'
import { LangScope, T, translateJoined, useLang, useT } from '../lib/i18n'
import { TranslateNotice } from '../components/TranslateNotice'
import { useJobTitleTranslations, useJobTranslation } from '../lib/useJobTranslation'
import JobContactLink from '../lib/JobContactLink'

const CONDITION_DETAIL_KEY: Record<string, DetailTextKey> = {
  allowance: '04', hours: '03', workDays: '03', workPeriod: '03', shift: '03', jobDuration: '03', weekend: '03', benefits: '05',
}

function nonEmpty(v: string | null | undefined): string | undefined {
  const t = v?.trim()
  return t ? t : undefined
}

// 2026-09-22 실제 브라우저로 hydration을 검증하다가 발견 — React.lazy()+
// Suspense로 지도를 감싸는 건 SSR에 안 맞았다. entry-server.tsx는
// renderToString(구식 동기 API)을 쓰는데, 이 API는 "아직 안 끝난
// Suspense"를 아예 지원하지 않아서(공식 에러 메시지: "The server used
// renderToString which does not support Suspense" — renderToPipeableStream
// 같은 스트리밍 API에서만 지원됨) fallback을 얌전히 보여주는 대신 그
// 자리를 "에러난 경계"로 취급해버렸다. 그 결과 (1) hydration이 페이지
// 전체 단위로 깨지고(React error #418/#423, 브라우저 DOM diff로 실측)
// (2) 에러 마커 안에 서버 파일 절대경로가 담긴 스택 트레이스가 그대로
// 공개 HTML에 노출되는 문제까지 있었다(curl로 직접 확인). Suspense/lazy를
// 아예 안 쓰고, "클라이언트에서 마운트된 뒤에만 실제로 import하는" 평범한
// useEffect 패턴으로 바꿨다 — 서버는 이 컴포넌트를 null로 완결 렌더하고
// (에러도 미완료 경계도 아님), 클라이언트도 최초 hydration 순간엔 똑같이
// null이었다가(같은 구조라 mismatch 없음) 그 다음 effect에서 실제 지도로
// 바뀐다.
// 2026-10-19 Lee 결정(1+4): 지도를 눌렀을 때(끌기가 아니라 짧게 누름) Google 길찾기를 연다. 지도 단추(확대 등)는 제외.
function ClientOnlyMap({ tapHref, ...props }: JobVietMapProps & { tapHref?: string }) {
  const [Comp, setComp] = useState<ComponentType<JobVietMapProps> | null>(null)
  useEffect(() => {
    let cancelled = false
    import('../components/JobVietMap').then((mod) => {
      if (!cancelled) setComp(() => mod.default)
    })
    return () => { cancelled = true }
  }, [])
  const down = useRef<{ x: number; y: number } | null>(null)
  if (!Comp) return null
  const Map = Comp
  if (!tapHref) return <Map {...props} />
  return (
    <div
      className="jd2-map-tap"
      onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY } }}
      onPointerUp={(e) => {
        const start = down.current
        down.current = null
        if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) return
        if ((e.target as HTMLElement).closest('button, a, [class*="ctrl"]')) return
        window.open(tapHref, '_blank', 'noopener,noreferrer')
      }}
    >
      <Map {...props} />
    </div>
  )
}

type InfoField = { key: string; icon: ReactNode; label: string; value: ReactNode; cls?: string }

// previewJob: Lee 2026-11-08 "3 적용" — 공고 등록 화면의 '미리보기'(저장 전 입력값). 화면 틀은 그대로, 단추만 막는다(/xem-truoc-tin).
// 대표 2026-12-13 번역 1단계: '원문 보기'를 누르면 상세 안만 베트남어로(고른 언어는 그대로) — 안내 줄은 TranslateNotice.
export function JobDetail({ previewJob }: { previewJob?: Job } = {}) {
  const [original, setOriginal] = useState(false)
  const { selected } = useLang()
  return <LangScope lang={original ? 'vi' : selected}>
    <JobDetailBody previewJob={previewJob} original={original} onToggleOriginal={() => setOriginal((v) => !v)} />
  </LangScope>
}

/** 확인된 근무지 한 곳의 안내 문구 — 입구까지 확인됐는지를 함께 말한다. */
function approvedPlaceNote(jobId: string, precision?: string | null): string {
  if (jobId.startsWith('acceptance-')) return 'Điểm cơ sở được đối chiếu với địa điểm công khai để kiểm thử Preview; chưa xác minh lối vào hoặc tuyển dụng trực tiếp.'
  return precision === 'entrance'
    ? 'Vị trí nơi làm việc đã được xác minh (cổng/lối vào).'
    : 'Vị trí nơi làm việc đã được xác minh theo thông tin chính thức của công ty — lối vào cụ thể chưa được xác minh.'
}

function JobDetailBody({ previewJob, original, onToggleOriginal }: { previewJob?: Job; original: boolean; onToggleOriginal: () => void }) {
  const { lang } = useLang()
  const brands = useBrandsOptional()
  const { id: routeId } = useParams<{ id: string }>()
  const id = previewJob ? previewJob.id : routeId
  const navigate = useNavigate()
  const { user } = useAuth()
  const { jobs, mapAcceptanceJobs, loading: jobsLoading } = useJobs()
  const [saved, setSaved] = useState(() => (id ? isJobSaved(id, user?.id) : false))
  const [messageOpen, setMessageOpen] = useState(false)
  const [toastOpen, setToastOpen] = useState(false)
  const [toastMsg, setToastMsg] = useState('')
  // 근무조건 칸 중 'Xem thêm'으로 접힌 칸(키 → 소제목·이름·원문). 상세요강에 같은 내용이 없으면 그곳에 보여 준다.
  const [conditionOverflow, setConditionOverflowState] = useState<Record<string, { label: string; text: string }>>({})
  const setConditionOverflow = useCallback((key: string, label: string, text: string, overflow: boolean) => {
    setConditionOverflowState((prev) => {
      const has = prev[key]?.text === text && prev[key]?.label === label
      if (overflow ? has : !prev[key]) return prev
      const next = { ...prev }
      if (overflow) next[key] = { label, text }
      else delete next[key]
      return next
    })
  }, [])
  const [applied, setApplied] = useState(false)
  const [applying, setApplying] = useState(false)
  const [employerJobCount, setEmployerJobCount] = useState<number | undefined>(undefined)
  // 2026-10-07 상세 개편(알바몬 구조): 탭은 내용을 숨기지 않고 해당 구역으로 스크롤만 한다.
  // 구역 순서·키는 data/jobSchema.ts(JOB_SECTIONS)가 정본. 활성 탭은 스크롤 위치(IntersectionObserver)로 갱신.
  const [activeTab, setActiveTab] = useState<JobTabKey>('conditions')
  const [tabsTop, setTabsTop] = useState(0)

  const publicJob = useMemo(() => jobs.find((j) => j.id === id) ?? mapAcceptanceJobs.find((j) => j.id === id), [jobs, mapAcceptanceJobs, id])
  // 2026-10-30 Lee "눈으로 봐야될거아니야": 공개 안 된 공고도 관리자는 같은 상세 화면으로 본다(읽기만, 위에 비공개 안내).
  const [adminPreview, setAdminPreview] = useState<Job | null>(null)
  useEffect(() => {
    if (publicJob || jobsLoading || !id || !/^sb-\d+$/.test(id) || !user) return
    let cancelled = false
    void checkIsAdmin().then(async (isAdmin) => {
      if (!isAdmin || cancelled) return
      const num = Number(id.slice(3))
      const [{ data: row }, { data: locs }] = await Promise.all([
        adminPreviewClient.from('local_jobs').select(EMPLOYER_JOBS_SELECT_COLUMNS).eq('id', num).maybeSingle(),
        adminPreviewClient.from('job_work_locations').select(JOB_WORK_LOCATIONS_SELECT_COLUMNS).eq('job_id', num),
      ])
      if (cancelled || !row) return
      const [full] = await withPrivateFields(adminPreviewClient as unknown as JobsQueryClient, [row as Record<string, unknown>])
      if (!cancelled) setAdminPreview(rowToJob(full, (locs ?? []).map((l) => rowToWorkLocation(l as Record<string, unknown>))))
    }).catch(() => {})
    return () => { cancelled = true }
  }, [publicJob, jobsLoading, id, user])
  const job = previewJob ?? publicJob ?? adminPreview ?? undefined
  // 번역 2단계(대표 2026-12-15): 저장된 AI 번역(Haiku)으로 제목·상세요강 줄·자유 서술 칸을 바꾼다. 없으면 원문 그대로. 미리보기는 번역 없음.
  const tr = useJobTranslation(previewJob ? undefined : job?.id)
  const titleTr = useJobTitleTranslations()   // 같은 회사 다른 공고 제목: 카드와 같은 저장된 제목 번역
  // Lee 2026-11-08 B안: 간편 템플릿으로 쓴 공고는 ④ 상세요강을 그 모양 그대로. 서버 화면(SSR)과 어긋나지 않게 화면이 뜬 뒤에 정리해서 넣는다.
  const [templateHtml, setTemplateHtml] = useState('')
  useEffect(() => { setTemplateHtml(sanitizeTemplateHtml(job?.descriptionHtml)) }, [job?.descriptionHtml])
  // 목록의 '연락 방법 보기'(#lien-he)로 들어오면 로그인 없이 연락 안내로 바로 이동(2026-09-30)
  const location = useLocation()
  useEffect(() => {
    if (!job || location.hash !== `#${JOB_CONTACT_HASH}`) return
    const t = window.setTimeout(() => {
      document.getElementById('jd2-apply-unavailable')?.scrollIntoView({ behavior: 'instant', block: 'center' })
    }, 50)
    return () => window.clearTimeout(t)
  }, [job, location.hash])

  // "신뢰 정보" 카드용 — 이 기업이 지금까지 등록한 공개 공고 수. 크롤링
  // 공고(employerId 없음)는 실제 소유 기업 계정이 없어 조회 대상이 아니다.
  useEffect(() => {
    if (!job?.employerId) { setEmployerJobCount(undefined); return }
    let cancelled = false
    fetchEmployerJobCount(job.employerId).then((n) => { if (!cancelled) setEmployerJobCount(n) })
    return () => { cancelled = true }
  }, [job?.employerId])

  useEffect(() => {
    // 크롤링 공고(employerId 없음)는 내부 지원을 아예 만들지 않으므로 조회도 스킵
    if (!job || !job.employerId) return
    let cancelled = false
    hasAppliedToJob(job.id, user?.id).then((v) => { if (!cancelled) setApplied(v) })
    return () => { cancelled = true }
  }, [job?.id, job?.employerId, user?.id])

  useEffect(() => {
    if (id) setSaved(isJobSaved(id, user?.id))
  }, [id, user?.id])

  useEffect(() => { setActiveTab('conditions') }, [id])

  // 고정 탭 바는 사이트 헤더(sticky) 바로 아래에 붙는다 — 헤더 높이를 실측해 CSS 변수로 전달.
  useEffect(() => {
    const header = document.querySelector('.layout__header') as HTMLElement | null
    if (!header) return
    const update = () => setTabsTop(header.offsetHeight)
    update()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    ro?.observe(header)
    window.addEventListener('resize', update)
    return () => { ro?.disconnect(); window.removeEventListener('resize', update) }
  }, [])

  const jobId = job?.id
  useEffect(() => {
    if (!jobId) return
    const update = () => {
      // 고정 탭 바 바로 아래(+여유)에 닿은 마지막 구역이 현재 구역. 페이지 맨 아래면 마지막 구역.
      const line = tabsTop + 56 + 24
      const present = JOB_SECTION_ORDER.filter((k) => document.getElementById(jobSectionId(k)))
      if (present.length === 0) return
      let current: JobSection = present[0]
      for (const k of present) {
        if ((document.getElementById(jobSectionId(k)) as HTMLElement).getBoundingClientRect().top <= line) current = k
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = present[present.length - 1]
      setActiveTab(tabOfSection(current))
    }
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update) }
  }, [jobId, tabsTop])

  const scrollToSection = useCallback((k: JobSection) => {
    setActiveTab(tabOfSection(k))
    document.getElementById(jobSectionId(k))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])
  const scrollToDetail = useCallback((key: DetailTextKey) => {
    setActiveTab(tabOfSection('description'))
    const target = document.getElementById(`jd2-detail-${key}`) ?? document.getElementById(jobSectionId('description'))
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  // "최근 본 공고" — 상세페이지를 실제로 열람했을 때만 기록한다(목록 카드
  // 노출만으로는 기록하지 않음). 로딩 중이라 job을 아직 못 찾은 상태는 제외.
  useEffect(() => {
    if (job && !previewJob) recordJobView(job.id)
  }, [job?.id])

  // jobs는 앱 로드 시 한 번(페이지네이션 포함) 비동기로 불러온다 — 아직 로딩
  // 중일 때 job을 못 찾았다고 "Không tìm thấy"를 바로 띄우면, 직접 URL로 들어오거나
  // 새로고침한 경우(특히 방금 크롤링된 최신 공고) 실제로는 존재하는 공고인데도
  // 일시적으로 없는 것처럼 보이는 문제가 있었음(sb-4313에서 확인). 로딩 중에는
  // 로딩 화면만 보여주고, 로딩이 끝난 뒤에도 못 찾을 때만 진짜 "not found"로 처리.
  if (!id) {
    return (
      <div className="page page--narrow not-found">
        <h1><T>Không tìm thấy tin tuyển dụng</T></h1>
        <p><T>Tin có thể đã gỡ hoặc liên kết không đúng.</T></p>
        <Link to="/" className="btn btn--primary"><T>Về trang chủ</T></Link>
      </div>
    )
  }

  if (!job) {
    if (jobsLoading) {
      return <div className="page page--narrow" role="status" style={{ textAlign: 'center', padding: '64px 24px' }}><T>Đang tải...</T></div>
    }
    return (
      <div className="page page--narrow not-found">
        <h1><T>Không tìm thấy tin tuyển dụng</T></h1>
        <p><T>Tin có thể đã gỡ hoặc liên kết không đúng.</T></p>
        <Link to="/" className="btn btn--primary"><T>Về trang chủ</T></Link>
      </div>
    )
  }

  const onToggleSave = () => setSaved(toggleSavedJobId(job.id, user?.id))
  const showMessageCta = !!job.employerId && user?.role !== 'employer'

  // 크롤링 공고(local_jobs.employer_id가 NULL)는 소유 기업이 없어 내부 지원을 만들면
  // 아무도 조회할 수 없는 "고아 지원"이 되므로 생성하지 않는다. 판정 로직은
  // jobUtils.ts의 resolveApplyRoute()로 useApply.ts(다른 지원 화면들)와 공유한다
  // — 두 곳에 따로 있으면 한쪽만 고쳤을 때 다시 어긋나는 위험이 있다(2026-09-15
  // 실제로 그렇게 어긋나 있던 걸 발견하고 통합함).
  // 2026-09-29 긴급 원복: 원문 사이트로 보내는 지원 동작 제거 — 지원 불가 공고는
  // 화면 안 안내(ApplyUnavailableNotice)로 사실과 등록된 연락 방법만 보여준다.
  const canApplyInternally = resolveApplyRoute(job).mode === 'internal'

  const onOneClickApply = async () => {
    if (!user) {
      navigate('/dang-nhap', { state: { from: `/viec-lam/${job.id}` } })
      return
    }
    if (applying) return
    setApplying(true)
    try {
      if (await hasAppliedToJob(job.id, user.id)) {
        setApplied(true)
        setToastMsg('Bạn đã ứng tuyển tin này trước đó.')
        setToastOpen(true)
        return
      }
      // 2026-09-16 사용자 지시로 수정(Astra 조사 2번): 이 화면(공고 상세, 가장
      // 많이 쓰이는 지원 경로)만 seekerName/seekerPhone을 아예 안 보내고
      // 있었다 — RecommendSection/SuggestedJobsPage(useApply.ts의 confirm())는
      // buildProfile()로 이름/전화를 채워 보내는데 여기만 빠져 있어서, 같은
      // 지원인데 어느 화면으로 들어왔는지에 따라 저장 내용이 달랐다(상세
      // 진입 시 이름/전화가 DB에 null로 저장됨). buildProfile()을 재사용해
      // 두 경로가 항상 같은 내용을 저장하게 한다.
      const p = buildProfile(user.id)
      const cvPhotoSnapshotPath = await snapshotCvPhotoForApplication(user.id, job.id).catch(() => null)
      const res = await addApplication({
        jobId: job.id, jobTitle: job.title, company: job.company, employerId: job.employerId,
        seekerId: user.id, seekerName: p.name, seekerPhone: p.phone, cvPhotoSnapshotPath,
      })
      if (res.ok) {
        setApplied(true)
        setToastMsg('Đã ứng tuyển thành công!')
        setToastOpen(true)
      } else if (res.reason === 'duplicate') {
        setApplied(true)
        setToastMsg('Bạn đã ứng tuyển tin này trước đó.')
        setToastOpen(true)
      } else {
        setToastMsg('Có lỗi xảy ra, vui lòng thử lại.')
        setToastOpen(true)
      }
    } finally {
      setApplying(false)
    }
  }

  const onApplyClick = () => {
    if (canApplyInternally) {
      onOneClickApply()
      return
    }
    document.getElementById('jd2-apply-unavailable')?.scrollIntoView({ behavior: 'instant', block: 'center' })
  }

  // 2026-09-30: 목록과 같은 기준(resolveApplyAction) — 연락처 없는 크롤링 공고는 지원·연락 가능하다고 표시하지 않는다
  const applyAction = resolveApplyAction(job)
  const applyLabel = canApplyInternally
    ? (applied ? 'Đã ứng tuyển' : applying ? 'Đang gửi...' : 'Ứng tuyển ngay')
    : applyAction === 'contact' ? 'Xem cách liên hệ' : 'Chưa có thông tin liên hệ'
  const applyDisabled = canApplyInternally ? (applied || applying) : applyAction === 'none'
  // 연락처가 있으면(Gọi/Zalo) 별도 지원·'연락 방법' 버튼과 안내 박스를 두지 않는다 — 내부 지원(기업 계정 공고)이거나 연락처가 아예 없을 때만 지원 영역을 그린다.
  const applyEmail = recruitingEmailOf(job.description)
  const hasContact = contactKindsOf(job).zalo || !!applyEmail
  const showApply = canApplyInternally || !hasContact

  const catLabel = CATEGORY_LABELS[job.category] ?? job.category

  // ── 빈 데이터 처리: 원본이 명시적으로 채운 값만 표시, 나머지는 필드 자체를 숨긴다 ──
  const roleSummary = roleConditionSummary(job.description)
  const salaryText = roleSummary?.salary ?? nonEmpty(job.rawSalary)
  // 2026-11-03 Lee "숫자 합치지 말라는 게 아예 안 넣으라는 말은 아닌데": 여러 직무면 근무조건 급여 칸에 직무별 급여 줄(원문 그대로, 메인 카드와 같은 함수).
  // 최대 3줄(근무조건 한 칸 3줄 규칙), 넘치면 마지막 줄에 +N. 위쪽 머리 카드(승인된 틀)는 그대로 "Theo từng vị trí".
  const roleSalary = roleSummary ? roleSalaryLines(job.description) : []
  // 2026-11-04 Lee 승인 글 모형: 최신 틀은 직무 | 금액 두 칸(Full-time 글자 없음, 파트타임 공통 시급 한 줄, triệu 표기). 상여·수당 줄은 상세요강에.
  const rolePay = rolePayRows(job.rawSalary, job.salaryNote)   // 대표 2026-12-26: AI가 원문에서 짝지은 직무별 급여가 있으면 상단·급여 칸 모두 그 값
  const payHead = rolePayHead(rolePay)
  const salaryRows = rolePay.length ? rolePay : roleSummary && usesAlbamonLayout(job.id) ? roleSalaryRows(job.description) : []
  const conditionSalaryLines = conditionSalaryLinesOf(roleSalary)
  const locationText = nonEmpty(job.rawLocation)
  const preferenceText = nonEmpty(job.rawPreference)
  const educationText = nonEmpty(job.rawEducation)
  const numHiresText = nonEmpty(job.numHires) ?? roleSummary?.numHires
  const hoursText = roleSummary?.hours ?? nonEmpty(job.hours)
  const workDaysText = roleSummary?.workDays ?? nonEmpty(job.workDays)
  const workPeriodText = nonEmpty(job.workPeriod)
  const deadlineText = formatDeadlineVi(job.applicationDeadline)

  const badge = deadlineBadge(job.applicationDeadline)
  // Lee 2026-11-10: 상단 날짜에 "Ngày đăng"(우리 사이트에 올라온 날) 문구 + 같은 줄에 마감일(② 칸 Hạn nộp hồ sơ와 같은 글자 formatDeadlineVi)
  const headerDates = (
    <>
      <T>Ngày đăng</T>: <time dateTime={job.postedAt}>{new Date(job.postedAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}</time>
      {' · '}<T>Hạn nộp</T>: <T>{deadlineText}</T>
    </>
  )
  const tags = jobTags(job)
  // 2026-10-14 Lee 결정 예외 ③: 위에 이미 보이는 전화·근무지 주소 줄은 상세요강에서 반복하지 않는다.
  // 2026-10-25 Lee: 상단 급여 총액 반복도 뺀다(급여 구성 줄은 남김).
  // Lee 2026-10-30 "알바몬처럼": 상세요강은 원문 전체(위쪽 칸과 겹쳐도 지우지 않음). 전화·주소 줄 규칙(10-14)은 그대로.
  const albamonLayout = usesAlbamonLayout(job.id) // Lee 2026-10-30: 새 공고는 모두 #4828 4칸 틀
  const detail = detailSections(job.description, albamonLayout ? {
    phones: [job.employerPhone, job.zalo],
    addresses: [job.rawLocation, ...(job.workLocations ?? []).map((l) => l.rawAddress)],
  } : {
    title: job.title,
    salary: job.salary,
    // 2026-10-25 Lee: 위쪽 칸에 보이는 값과 같은 줄은 아래 상세요강에서 반복하지 않는다
    values: [job.ageRequirement, job.genderRequirement, educationText, preferenceText, numHiresText, job.languageRequirement, job.requiredDocuments],
    valueGroups: [[hoursText, workDaysText]],
    phones: [job.employerPhone, job.zalo],
    addresses: [job.rawLocation, ...(job.workLocations ?? []).map((l) => l.rawAddress)],
  })
  const albamonLines = albamonLayout && !roleSummary ? albamonConditionLines(detail.sections, job.salary) : { salary: [] as string[], insurance: [] as string[], overtimeNote: undefined }
  // Lee 2026-11-10 "세부구성은 왜 안바꿔?": 10-30 확정 자리로 원문 줄을 나눈다(① Phụ cấp·Thưởng·근무시간, ② Yêu cầu khác, ④ 확정 6칸). 여러 직무 공고는 직무 묶음 표시가 있어 기존대로.
  const compose = albamonLayout && !roleSummary ? albamonCompose(detail.sections, {
    title: job.title, company: job.company, salary: job.salary, hasHours: !!hoursText, preference: preferenceText,
    addresses: [job.rawLocation, job.location, ...(job.workLocations ?? []).map((l) => l.rawAddress)],
  }) : null
  const sourceRoles = sourceRecruitmentRoles(job.description)
  const shownTitle = detailTitle(job.title, job.company)
  const companyText = companyLine(shownTitle, job.company)
  const sourceEligibility = sourceRecruitmentEligibility(job.description)
  const contact = contactKindsOf(job)
  const shift = shiftLabel(job)
  const weekend = weekendLabel(job.weekendWork)
  const employmentText = employmentTextOf(job, roleSummary, sourceRoles, workPeriodText)
  const otherJobsOfCompany = isGenericCompanyName(job.company) ? [] : jobs
    .filter((j) => j.id !== job.id && companyKeyFromName(j.company) === companyKeyFromName(job.company))
    .slice(0, 5)

  // ① 근무조건 / ② 모집조건 — 원문이 채운 값만 표시, 나머지는 행 자체를 숨긴다(추정·가짜 값 금지).
  const periodLabel = salaryPeriodLabel(job.salaryPeriod)
  const row = (key: string, icon: ReactNode, label: string, value: ReactNode | undefined, cls?: string) =>
    value ? ({ key, icon, label, value, cls } as InfoField) : null
  // 2026-10-18 Lee 결정 근무조건 내용 규칙: 한 항목 = 한 줄, 최대 3줄, 넘치면 'Xem thêm' → 상세요강 해당 소제목.
  // 10-30 구성으로 옮긴 원문 줄(최대 3줄) — 접기('Xem thêm') 없이 줄마다 그대로
  const linesRow = (key: string, icon: ReactNode, label: string, lines: string[] | undefined) =>
    lines?.length ? row(key, icon, label, <span className="jd2-salary-lines">{lines.map((l, i) => <span key={i} className="jd2-salary-line">{l}</span>)}</span>) : null
  const textRow = (key: string, icon: ReactNode, label: string, value: string | undefined) =>
    value ? row(key, icon, label, <ConditionLines text={tr(value)} showPreview={albamonLayout && key === 'benefits'} compactText={roleSummary ? (key === 'hours' ? `${roleSummary.roleCount} vị trí, giờ khác` : key === 'workDays' ? 'Theo từng vị trí' : key === 'benefits' ? 'Theo từng vị trí' : undefined) : undefined} onOverflowChange={(o) => setConditionOverflow(key, label, value, o)} onMore={() => scrollToDetail(CONDITION_DETAIL_KEY[key] ?? '07')} />) : null
  // 급여 2행 전용: 구조화된 급여·급여 메모만 사용. 원문 설명을 임의 추출/환산하지 않는다.
  const salaryNote = rolePay.length ? undefined : nonEmpty(job.salaryNote)
  const isAllowanceNote = isAllowanceNoteOf(salaryNote)
  // Fixed future-proof slots: missing values do not remove the field definition.
  // Only populated slots render; don't fabricate values or infer benefits from source text.
  // 틀은 2가지: 기준 공고(KDA)와 새 4칸 틀(나머지 전부). 예전 Quyền lợi 틀(3건)은 Lee 2026-11-09 "적용"으로 새 틀에 합침.
  const conditionColumns: readonly (readonly string[])[] = [
    ['salary', 'allowance', 'jobDuration', 'workDays', 'hours'],
    ['category', 'workPeriod', 'shift', 'weekend', 'benefits'],
  ]
  // 2026-10-18 Lee: PC 근무조건 오른쪽 칸에 업종·복리후생(알바몬 2열 구성). 모바일은 기존 그대로라 PC 전용 행.
  const CONDITION_PC_ONLY = new Set(['category', 'benefits'])
  const conditionFields = [
    row('salary', <Briefcase size={14} strokeWidth={1.8} />, 'Mức lương',
      salaryText || (salaryNote && !isAllowanceNote) || (!compose && albamonLines.salary.length) ? (
        <>
          {salaryText && periodLabel && <span className="jd2-pay-badge">{periodLabel}</span>}
          {/* Lee 2026-10-30 알바몬식: 지급 방식·보너스·수당·연장 수당 원문 줄을 급여 아래 작은 글씨로(상세요강에서도 지우지 않음).
              2026-11-02 Lee "정렬도 안 되고 모양이 개판": 작은 회색 글씨 스타일(jd2-salary-sub)이 없어 급여처럼 빨간 큰 글씨였음 → 스타일 추가,
              금액과 같은 줄 시작(jd2-salary-lines 안)으로 정렬. 위치·순서는 그대로. */}
          {salaryText && salaryRows.length > 0 && <span className="jd2-salary-rows">{salaryRows.map((r, i) => <span key={i} className="jd2-salary-row"><span className="jd2-salary-row__label">{r.label}</span><span className="jd2-salary-row__amount">{r.amount}</span></span>)}</span>}
          {salaryText && salaryRows.length === 0 && <span className="jd2-salary-lines">{(conditionSalaryLines.length ? conditionSalaryLines : salaryParts(salaryText)).map((part, i) => <span key={i} className="jd2-salary-line">{part}{i === 0 && albamonLines.overtimeNote ? <span className="jd2-salary-sub"> · {albamonLines.overtimeNote}</span> : null}</span>)}{!compose && albamonLines.salary.map((l, i) => <span key={`a${i}`} className="jd2-salary-line jd2-salary-sub">{l}</span>)}</span>}{salaryText && job.salaryBasis ? <> · <T>{SALARY_BASIS_LABEL[job.salaryBasis]}</T></> : null}
          {salaryNote && !isAllowanceNote && <span>{salaryText ? ' · ' : ''}{salaryNote}</span>}
          {!salaryText && !compose && albamonLines.salary.map((l, i) => <span key={`a${i}`} className="jd2-salary-line jd2-salary-sub">{l}</span>)}
        </>
      ) : undefined, 'jd2-info-val--salary'),
    !compose ? textRow('allowance', <Award size={14} strokeWidth={1.8} />, 'Phụ cấp · Thưởng', isAllowanceNote ? salaryNote : undefined)
      : linesRow('allowance', <Award size={14} strokeWidth={1.8} />, 'Phụ cấp · Thưởng', isAllowanceNote && salaryNote ? [salaryNote, ...compose.allowance.filter((l) => l.trim() !== salaryNote.trim())] : compose.allowance),
    hoursText || !compose ? textRow('hours', <Clock size={14} strokeWidth={1.8} />, 'Thời gian làm việc', hoursText)
      : linesRow('hours', <Clock size={14} strokeWidth={1.8} />, 'Thời gian làm việc', compose.hours),
    textRow('workDays', <Calendar size={14} strokeWidth={1.8} />, 'Ngày làm việc', workDaysText),
    textRow('workPeriod', <Briefcase size={14} strokeWidth={1.8} />, 'Hình thức làm việc', employmentText && translateJoined(lang, employmentText)),
    textRow('shift', <Clock size={14} strokeWidth={1.8} />, 'Ca làm việc', shift && translateJoined(lang, shift)),
    textRow('jobDuration', <Timer size={14} strokeWidth={1.8} />, 'Thời hạn làm việc', nonEmpty(job.jobDuration)),
    textRow('weekend', <Calendar size={14} strokeWidth={1.8} />, 'Cuối tuần', weekend && translateJoined(lang, weekend)),
  ].filter(Boolean) as InfoField[]
  const recruitFields = [
    row('roles', <Briefcase size={14} strokeWidth={1.8} />, 'Vị trí tuyển dụng', !roleSummary && sourceRoles.roles.length ? sourceRoles.roles.join(' · ') : undefined),
    row('deadline', <Timer size={14} strokeWidth={1.8} />, 'Hạn nộp hồ sơ', job.applicationDeadline ? deadlineText + (badge ? ` (${badge.label})` : '') : undefined, badge?.tone === 'soon' ? 'jd2-info-val--soon' : undefined),
    row('numHires', <Users size={14} strokeWidth={1.8} />, 'Số lượng tuyển', numHiresText),
    row('education', <GraduationCap size={14} strokeWidth={1.8} />, 'Học vấn', educationText),
    row('preference', <Award size={14} strokeWidth={1.8} />, 'Kinh nghiệm', preferenceText ?? compose?.experience),
    linesRow('otherReq', <Award size={14} strokeWidth={1.8} />, 'Yêu cầu khác', compose?.otherRequirements),
    row('age', <Users size={14} strokeWidth={1.8} />, 'Độ tuổi', nonEmpty(job.ageRequirement) ?? (albamonLayout ? sourceAgeValue(detail.sections) : undefined)),
    row('sourceEligibility', <Users size={14} strokeWidth={1.8} />, 'Đối tượng tuyển', !nonEmpty(job.ageRequirement) || !nonEmpty(job.genderRequirement) ? sourceEligibility : undefined),
    row('gender', <Users size={14} strokeWidth={1.8} />, 'Giới tính', nonEmpty(job.genderRequirement)),
    row('docs', <Briefcase size={14} strokeWidth={1.8} />, 'Hồ sơ cần chuẩn bị', job.requiredDocuments),
    row('language', <Award size={14} strokeWidth={1.8} />, 'Ngoại ngữ', job.languageRequirement),
    row('trip', <MapPin size={14} strokeWidth={1.8} />, 'Đi công tác', job.businessTrip === true ? <T>Có thể đi công tác</T> : job.businessTrip === false ? <T>Không đi công tác</T> : undefined),
    row('category', <Building2 size={14} strokeWidth={1.8} />, 'Ngành nghề', String(job.category) === 'other' ? undefined : <T>{catLabel}</T>),
  ].filter(Boolean) as InfoField[]

  // 2026-09-05 최종 제품 정책: "모든 공개 공고에 근무지역 텍스트, 지도,
  // 길찾기를 제공한다" — 좌표 검증 여부는 이제 공개 여부가 아니라 지도
  // 표시 방식(정확한 마커 vs 근사 위치)과 거리검색 자격만 결정한다.
  // resolveMapLocations()가 근무지/모집지역/레거시 단일점까지 전부 포함한
  // 최종 우선순위를 이미 계산해준다 — 이 컴포넌트는 그 결과 하나만 쓰면
  // 된다(예전처럼 mapLocation/mapCenter를 별도로 다시 계산하지 않는다).
  const mapLocations = resolveMapLocations(job)
  // Browse-only VietMap viewport: reuse verified region / ward context, never a workplace pin.
  // Do not infer a specific industrial park from similarly named areas.
  // Display-only Google Maps search: send text, never import Google's coordinates
  // into VietMap. Applies automatically to employer + KCN job listings.
  const companyParkText = [job.rawLocation, ...(job.workLocations ?? []).flatMap((loc) => [loc.industrialPark, loc.rawAddress])].filter(Boolean).join(' ')
  const hasNamedPark = /(?:kcn|khu công nghiệp|khu cong nghiep)\s+/iu.test(companyParkText)
  const googleCompanyParkText = hasNamedPark && job.company?.trim()
    ? `${job.company.trim()}, ${(job.workLocations?.find((loc) => /(?:kcn|khu công nghiệp|khu cong nghiep)/iu.test(loc.rawAddress))?.rawAddress || job.rawLocation || companyParkText).trim()}`
    : null
  const googleCompanyParkLink = googleCompanyParkText
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(googleCompanyParkText)}`
    : null
  // Lee Oct13/Oct14: render every canonical exact/gate/area pin. Approximate
  // points stay visibly unverified; never manufacture a parallel UI coordinate.
  const verifiedMapPoints = mapLocations.points.filter((p) => p.kind === 'exact' && p.precise)
  const displayMapPoints = mapLocations.source === 'default' ? [] : mapLocations.points
  const hasMapPoints = displayMapPoints.length > 0
  const onlyLocation = job.workLocations?.length === 1 && verifiedMapPoints.length === 1 ? job.workLocations[0] : null
  const mapCenter = displayMapPoints[0]
  // Accuracy affects the note and directions, not whether an area pin is shown.
  const directionsPlan = planJobDirections(job)
  // 지도 누르면 열 Google 길찾기(아래 Google 버튼과 같은 주소). 없으면 지도 누르기는 아무 일도 안 함.
  const googleMapHref = directionsPlan.tier === 'approved' ? directionsPlan.links[0]?.href : directionsPlan.tier === 'gate' ? directionsPlan.link.href : directionsPlan.tier === 'address' ? directionsPlan.links[0]?.href : undefined
  const mapDirections = directionsPlan.tier === 'approved' ? directionsPlan.links : []
  // 공단 수준 길찾기 — 출처 있는 정문·관리사무소 좌표(destination)로만. 없으면(영역 중심은 쓰지 않음) 버튼 숨김
  // 길찾기 3단계(2026-10-08): ① 승인 좌표 Chỉ đường → ② KCN 정문 좌표 Đến cổng KCN → ③ 둘 다 없으면 Gọi hỏi đường(전화).
  const parkDirection = directionsPlan.tier === 'gate'
    ? { label: directionsPlan.link.label, href: directionsPlan.link.href, note: directionsPlan.note }
    : undefined
  // 주소 "텍스트 목록" 표시는 좌표(geocoding) 유무와 무관하게 원본에 근무지가
  // 있으면 항상 보여준다.
  const hasWorkLocationList = (job.workLocations?.length ?? 0) > 0
  // 근무지 목록도 없고 모집지역도 없는 완전 레거시 케이스(job.location
  // 텍스트만 있음)에서만 쓰는 단일 Google Maps 링크 — 근무지가 있으면 각
  // 주소별로, 모집지역만 있으면 지역별로 따로 만든다(아래 렌더링 부분).
  const hasRecruitmentRegionsOnly = !hasWorkLocationList && (job.recruitmentRegions?.length ?? 0) > 0
  // 2026-09-29: 외부 지도 링크는 사이트 지도와 같은 점을 쓴다(글자 검색 X). 근무지 행이 없는
  // 레거시 공고는 지역 수준 점뿐이라 지역 화면만 열고 길찾기는 주지 않는다.
  const singleLocationGmaps =
    !hasWorkLocationList && !hasRecruitmentRegionsOnly && locationText && mapLocations.source !== 'default'
      ? externalMapLinks(mapLocations.points[0], false, 11)
      : null

  // 출처 사이트·Facebook CDN 이미지는 회사 로고로 쓰지 않는다(companyLogo.ts, 2026-10-06) — 없으면 이니셜.
  // Header benefits: verified positives only. Unknown values stay neutral (never mean 'not provided').
  // 복리후생 7칸의 켜짐 판정은 lib/jobDetailDerive.ts(앱 상세와 같은 함수). 여기서는 칸마다 아이콘·색만 붙인다.
  const BENEFIT_VIEW = {
    bus: { icon: Bus, color: '#2563eb', bg: '#dbeafe' },
    dorm: { icon: BedDouble, color: '#7c3aed', bg: '#ede9fe' },
    meal: { icon: Utensils, color: '#ea580c', bg: '#ffedd5' },
    attendance: { icon: CalendarCheck, color: '#16a34a', bg: '#dcfce7' },
    housing: { icon: House, color: '#db2777', bg: '#fce7f3' },
    fuel: { icon: Fuel, color: '#0891b2', bg: '#cffafe' },
    performance: { icon: ChartNoAxesColumnIncreasing, color: '#ca8a04', bg: '#fef9c3' },
  } as const
  const benefitIcons = benefitFlags(job, roleSummary).map((f) => ({ ...f, ...BENEFIT_VIEW[f.key] }))
  // 확인된 복리후생만(상단 아이콘과 같은 근거). 없으면 행 없음.
  const activeBenefitText = activeBenefitTextOf(benefitIcons)
  const conditionPcFields = [
    row('category', <Building2 size={14} strokeWidth={1.8} />, 'Ngành nghề', String(job.category) === 'other' ? undefined : <T>{catLabel}</T>),
    // 2026-11-04 Lee 데모(GPT 디자인 안): 최신 틀은 보험 원문 줄 대신 짧은 표시(BHXH·BHYT·BHTN) — 원문 줄은 상세요강에 그대로.
    textRow('benefits', <Award size={14} strokeWidth={1.8} />, 'Phúc lợi', [activeBenefitText && translateJoined(lang, activeBenefitText), ...(albamonLayout ? insuranceTags(albamonLines.insurance) : albamonLines.insurance)].filter(Boolean).join(' · ') || undefined),
  ].filter(Boolean) as InfoField[]
  // 카드와 같은 대표 이미지 순서. 하단 채용 사진 목록은 별개로 유지한다.
  const logoUrl = jobRepresentativeImageUrl(job, brands)
  // 2026-10-18: images에는 저장소 경로('kda/kda-20261013.png')가 들어 있어 그대로 쓰면 깨져서 '채용 이미지' 칸이 비어 보였다.
  // 우리 저장소 공개 주소로 바꿔 포스터를 크게 보여준다(상단 작은 로고와 같은 포스터여도 표시). 허용 목록 밖 이미지는 계속 막는다.
  const extraImages = (job.images ?? []).map(jobImagePublicUrl).filter((u): u is string => !!u)

  const hasCompanyInfo = !!job.companyVerified || !!job.companyFoundedYear || !!job.hireCount || !!employerJobCount
    || !!job.laborContractPledge || !!job.socialInsurancePledge

  // 회사 정보도, 같은 회사 다른 공고도 없으면 기업정보 구역(탭 포함)을 숨긴다. 리뷰는 구역 밖에서 유지.
  const showCompanySection = hasCompanyInfo || otherJobsOfCompany.length > 0
  // 상세요강은 남은 문장 행(또는 추가 사진)이 하나도 없으면 구역·탭을 숨긴다.
  // 접힌 근무조건 칸 중 상세요강에 같은 내용이 없는 것 → 해당 소제목에 원문 그대로 추가 표시(글자 변경 없음)
  const conditionExtras: Partial<Record<DetailTextKey, { label: string; text: string }[]>> = {}
  for (const [key, { label, text }] of Object.entries(conditionOverflow)) {
    const target = CONDITION_DETAIL_KEY[key] ?? '07'
    const items = conditionItems(text)
    const lines = detail.sections.find((sec) => sec.key === target)?.lines ?? []
    if (itemsCoveredBy(items, lines)) continue
    ;(conditionExtras[target] ??= []).push({ label, text })
  }
  const descriptionSections = [...(compose ? compose.detail : detail.sections)]
  for (const key of Object.keys(conditionExtras) as DetailTextKey[]) {
    if (!descriptionSections.some((sec) => sec.key === key)) descriptionSections.push({ key, label: DETAIL_LABELS[key], lines: [] })
  }
  descriptionSections.sort((a, b) => a.key.localeCompare(b.key))
  const recruitShown = recruitFields
  // 2026-11-01 Lee: 순번대로 1 왼쪽 · 2 오른쪽 · 3 다음 줄 왼쪽 … (없는 항목은 건너뜀, 빈칸 없음)
  const recruitRows = recruitOrdered(recruitShown)
  const conditionShown = conditionFields
  const conditionPcShown = conditionPcFields
  // 2026-11-04 Lee "왼쪽 자리 왜 비운거지?"(#5437 급여·시간 없음): 최신 틀에서 한쪽 칸이 비면 보이는 항목을 두 칸에 나눠 채운다(순서 그대로).
  const conditionColumnFields: InfoField[][] = balanceConditionColumns(
    conditionColumns.map((keys) => keys.map((key) => [...conditionShown, ...conditionPcShown].find((f) => f.key === key)).filter((f): f is InfoField => !!f)),
    albamonLayout)
  const roleSections = descriptionRoleGroups(descriptionSections)
  // 데모 비교용: ?tpl=table|band|card 로 같은 공고에 다른 모양을 볼 수 있다(없으면 공고 번호로).
  // 사진 결정은 카드와 같은 입력(저장된 사진 분류 + 대표 직무 코드 + 고정 배정 번호) 한 곳(cardPhoto.managedPhoto) — 화면에서 낱말로 다시 판정하지 않는다(대표 2026-12-14)
  const look = detailLook(photoCategory(job), Number(String(job.id).replace(/\D/g, '')), new URLSearchParams(location.search).get('tpl'), job.occupationCode, job.representativeImageId, job.photoClass, brandFor(job, brands)?.id, job.images)
  // 서브 이미지(④ 업무·근무환경 사진, 대표 2026-12-15): 사업장 사진 → 브랜드 전용 → 같은 직무·환경 공용, 메인(logoUrl)과 같은 사진은 빼고, 같은 직무 → 유사 환경 → 같은 업종 → 중립 이미지(생략하지 않음).
  const subPhoto = jobSubPhotoUrl(job, brands, logoUrl)
  const brandColor = brandBackdropColor(job, brands, logoUrl)   // 전용 사진 없는 프랜차이즈: 공용 사진 대신 브랜드 색 + 로고
  const showDescriptionSection = !!templateHtml || descriptionSections.length > 0 || extraImages.length > 0
  const visibleTabs = JOB_TABS.filter((t) => t.key !== 'company' || showCompanySection).filter((t) => t.key !== 'description' || showDescriptionSection)


  // 2026-11-06 Lee: 연락 버튼은 상자와 별도 체계. 4단 중 한 단이 통째로 빠지면 아래 단이 그대로 올라오고,
  // 연락 버튼(PC)은 남아 있는 첫 상자(① → ② → ③) 제목 줄 오른쪽 끝에 붙는다. 모바일은 하단 고정 바 그대로.
  // 위치는 그대로(위쪽): ①이 있으면 ① 제목 줄, 없을 때만 아래 단.
  const contactHost = contactHostFor({ conditions: conditionShown.length, recruitKeys: recruitShown.map((f) => f.key) })
  const contactAside = (
      <aside className={`jd2-aside jd2-aside--contact-only${hasContact ? '' : ' jd2-aside--no-contact'}`} aria-label="Liên hệ tuyển dụng">
        {/* 지원 영역: 내부 지원이거나 연락처가 없을 때만 — 연락처가 있으면 하단 Gọi/Zalo 버튼만 */}
        {showApply && (
          <button
            type="button"
            className="jd2-btn-apply"
            onClick={onApplyClick}
            disabled={applyDisabled}
          >
            {applyLabel}
          </button>
        )}
        {canApplyInternally ? (
          <span className="jd2-aside-hint"><T>Ứng tuyển nhanh bằng CV đã lưu trong Hồ sơ</T></span>
        ) : !hasContact ? (
          <div id="jd2-apply-unavailable">
            <ApplyUnavailableNotice job={job} onShowDescription={() => scrollToSection('description')} />
          </div>
        ) : null}

        {/* 연락처는 화면에 한 곳만: PC는 이 요약 박스, 모바일(≤760px)은 하단 고정 바 */}
        {hasContact && (
          <div className="jd2-aside-contact">
            {contact.phone && (
              <JobContactLink job={job} kind="phone" className="jd2-aside-contact__call" title="Gọi nhà tuyển dụng" label="Gọi nhà tuyển dụng">
                <Phone size={17} strokeWidth={2} />
                <span className="jd2-contact-action-label"><T>Gọi</T></span>
              </JobContactLink>
            )}
            {contact.zalo && (
              <JobContactLink job={job} kind="zalo" className="jd2-aside-contact__zalo" title="Liên hệ qua Zalo" label="Liên hệ qua Zalo">
                <MessageCircle size={17} strokeWidth={2} />
                <span className="jd2-contact-action-label">Zalo</span>
              </JobContactLink>
            )}
            {applyEmail && (
              <a href={emailApplyUrl(applyEmail, job.title, job.company)} className="jd2-aside-contact__zalo jd2-contact-email" title={`Gửi email tới ${applyEmail}`} aria-label={`Gửi email tới ${applyEmail}`}>
                <Mail size={17} strokeWidth={2} />
                <span className="jd2-contact-action-label"><T>Gửi email</T></span>
              </a>
            )}
          </div>
        )}


        {/* Message employer */}
        {showMessageCta && (
          <button type="button" className="jd2-btn-zalo jd2-btn-message" onClick={() => setMessageOpen(true)}>
            <MessageCircle size={17} strokeWidth={2} />
            Nhắn tin nhà tuyển dụng
          </button>
        )}


      </aside>
  )

  return (
    <div className={`jd2-page${albamonLayout ? ' jd2-page--v2' : ''}${previewJob ? ' jd2-page--preview' : ''}`} style={{ '--jd-tabs-top': `${tabsTop}px` } as CSSProperties}>
      {previewJob && <p role="status" className="jd2-preview-note"><T>Xem trước — tin chưa được đăng. Các nút trong bản xem trước không hoạt động.</T></p>}
      {!publicJob && adminPreview && <p role="status" style={{ margin: '8px 0', padding: '10px 14px', borderRadius: 8, background: '#fff4f2', color: '#d92d20', fontWeight: 700 }}>
        🔒 Chưa công khai — chỉ quản trị viên xem được (비공개 공고, 관리자만 보임). Lý do: {!adminPreview.occupationCode ? 'thiếu mã nghề' : adminPreview.adminHidden ? 'quản trị viên đã ẩn' : 'xem trang quản trị'}</p>}

      {/* ── Back ── */}
      <button type="button" className="jd2-back" onClick={() => navigate(-1)}>
        <ChevronLeft size={16} strokeWidth={2} />
        <T>Quay lại</T>
      </button>

      {/* ── Header card: 급여·D-day·태그 강조, 경고는 한 줄 ── */}
      <div className="jd2-header">
        <div className="jd2-header__left">
          {logoUrl && (
            <ImageGallery images={[logoUrl]} title={job.company} header />
          )}
          <div className="jd2-header__info">
            <div className="jd2-header__chips">
              {catLabel.toLowerCase() !== 'other' && catLabel.toLowerCase() !== 'khác' && <span className="jd2-chip"><T>{catLabel}</T></span>}
              {job.recruitmentType === 'agency' && <span className="jd2-chip">{RECRUITMENT_LABELS.agency}</span>}
              {job.urgent && <span className="jd2-chip jd2-chip--urgent"><T>Tuyển gấp</T></span>}
              {badge && <span className={`jd2-chip jd2-dday jd2-dday--${badge.tone}`}>{badge.label}</span>}
            </div>
            <h1 translate="no" className={`jd2-header__title jd2-header__title--${shownTitle.length > 85 ? 'long' : shownTitle.length > 45 ? 'medium' : 'short'}`}>{tr(shownTitle)}</h1>
            {/* 결정 0007(Lee 2026-11-01): 제목에 회사명이 보이면 지점명만, 지점명이 없으면 줄을 그리지 않음 */}
            {companyText && <p translate="no" className="jd2-header__company">{companyText}</p>}
            {(salaryText || job.salaryBasis) && (
              <p className="jd2-hl-salary">
                {periodLabel && <span className="jd2-pay-badge">{periodLabel}</span>}
                {rolePay.length > 0
                  ? <span className="jd2-hl-salary__val jd2-hl-salary__val--roles">{payHead.rows.map((r, i) => <span key={i} className="jd2-hl-salary__role"><span>{r.label}</span>: <b>{r.amount}</b></span>)}{payHead.more && <span className="jd2-hl-salary__role">{payHead.more}</span>}</span>
                  : <span className="jd2-hl-salary__val">{salaryText ?? 'Thỏa thuận'}</span>}
                {job.salaryBasis && <span className="jd2-hl-salary__basis"><T>{SALARY_BASIS_LABEL[job.salaryBasis]}</T></span>}
                {!rolePay.length && job.salaryNote && <span className="jd2-hl-salary__note">{job.salaryNote}</span>}
              </p>
            )}
            <div className="jd2-benefits" aria-label="Phúc lợi: màu thể hiện quyền lợi được xác nhận; màu xám là chưa có thông tin">
              {benefitIcons.map(({ key, label, active, icon: Icon, color, bg }) => (
                <span key={key} data-benefit-scope={key === 'meal' && roleSummary?.mealBenefit ? 'role' : undefined} className={`jd2-benefit ${active ? 'jd2-benefit--active' : 'jd2-benefit--unknown'}`} title={`${label}: ${active ? 'Đã xác nhận' : 'Chưa có thông tin'}`}>
                  {/* 2026-10-30 Lee 확정: 있는 복리후생은 움직이는 아이콘(7종, 색 겹치지 않게), 없는 것은 회색 그대로 */}
                  {active && hasAnimatedBenefitIcon(key) ? <AnimatedBenefitIcon iconKey={key} /> : <span className="jd2-benefit__icon" style={active ? { color, background: bg } : undefined}>
                    <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
                  </span>}
                  <span className="jd2-benefit__label"><T>{label}</T></span>
                </span>
              ))}
            </div>
            {tags.filter((t) => !['Xe đưa đón', 'Ký túc xá', 'Bao ăn'].includes(t)).length > 0 && (
              <div className="jd2-tags">
                {tags.filter((t) => !['Xe đưa đón', 'Ký túc xá', 'Bao ăn'].includes(t)).map((t) => <span key={t} className="jd2-tag">{t}</span>)}
              </div>
            )}
            <div className="jd2-header__meta">
              {locationText && <span className="jd2-meta-item"><MapPin size={13} strokeWidth={1.8} />{locationText}</span>}
              <span className="jd2-meta-date">{headerDates}</span>
            </div>
          </div>
        </div>
        <div className="jd2-header__actions">
          {/* 2026-10-18 Lee 지시(PC): 등록일은 즐겨찾기 왼쪽. 모바일은 기존 위치(아래 줄) 유지 — CSS로 화면별 하나만 보임 */}
          <span className="jd2-meta-date jd2-meta-date--top">{headerDates}</span>
          <button
            type="button"
            className={`jd2-save-btn${saved ? ' jd2-save-btn--active' : ''}`}
            onClick={onToggleSave}
            title={saved ? 'Bỏ lưu' : 'Lưu tin'}
          >
            {saved ? <BookmarkCheck size={27} strokeWidth={1.8} /> : <Bookmark size={27} strokeWidth={1.8} />}
          </button>
        </div>
      </div>

      <TranslateNotice original={original} onToggle={onToggleOriginal} />
      {/* ── Sticky tabs: 내용을 숨기지 않고 구역으로 스크롤만 ── */}
      <nav className="jd2-tabs jd2-tabs--sticky" aria-label="Các phần của tin tuyển dụng">
        {visibleTabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-current={activeTab === t.key ? 'true' : undefined}
            className={`jd2-tab${activeTab === t.key ? ' jd2-tab--active' : ''}`}
            onClick={() => scrollToSection(t.sections[0])}
          >
            <T>{t.label}</T>
          </button>
        ))}
      </nav>

      {/* ── Main grid ── */}
      <div className={`jd2-grid jd2-grid--detail-redesign${!hasContact && !showApply && !showMessageCta ? ' jd2-grid--no-contact' : ''}`}>
        <div className="jd2-main jd2-main--first">

          {/* Điều kiện làm việc: independent columns on desktop; one column on mobile. */}
          {/* 2026-11-06 Lee: 연락 버튼은 상자와 별도 체계 — "Điều kiện làm việc"는 다른 상자처럼 칸이 없으면 통째로 빠지고,
              연락 버튼은 상자와 상관없이 같은 자리(PC: 첫 상자 제목 줄 오른쪽 끝, 상자가 없으면 그 자리 한 줄)에 남는다. 모바일은 하단 고정 바 그대로. */}
          {conditionShown.length > 0 && <div className="jd2-conditions-with-contact jd2-contact-wrap">
          {<section id={jobSectionId('conditions')} className="jd2-sec jd2-sec--conditions-grid">
            <h2 className="jd2-sec__title"><T>{JOB_SECTION_LABELS.conditions}</T></h2>
            <div className="jd2-box jd2-two-col-card">
              <div className="jd2-two-col-card__grid">
                {conditionColumnFields.map((fields, i) => (
                  <dl className="jd2-two-col-card__column" key={i}>
                    {fields.map((f) => (
                      <div className={`jd2-two-col-card__row${CONDITION_PC_ONLY.has(f.key) ? ' jd2-pc-only' : ''}`} key={f.key}><dt><T>{f.label}</T></dt><dd className={f.cls}>{f.value}</dd></div>
                    ))}
                  </dl>
                ))}
              </div>
            </div>
          </section>}
          {contactAside}
          </div>}

        </div>

        <div className="jd2-main jd2-main--full">
          {/* Thông tin tuyển dụng: independent columns on desktop; one column on mobile. */}
          {recruitShown.length > 0 && <section id={jobSectionId('recruit')} className={`jd2-sec jd2-sec--recruit-grid${recruitShown.every((f) => f.key === 'category') ? ' jd2-mobile-only' : ''}${contactHost === 'recruit' ? ' jd2-contact-wrap' : ''}`}>
            <h2 className="jd2-sec__title"><T>Thông tin tuyển dụng</T></h2>
            {contactHost === 'recruit' && contactAside}
            <div className="jd2-box jd2-two-col-card">
              <dl className="jd2-two-col-card__grid jd2-two-col-card__column">
                {recruitRows.map((f) => <div className={`jd2-two-col-card__row${f.key === 'category' ? ' jd2-mobile-only' : ''}`} key={f.key}><dt><T>{f.label}</T></dt><dd className={f.cls}>{f.value}</dd></div>)}
              </dl>
            </div>
          </section>}

          {/* ③ 근무지역 */}
          <section id={jobSectionId('location')} className={`jd2-sec${contactHost === 'location' ? ' jd2-contact-wrap' : ''}`}>
          <h2 className="jd2-sec__title"><T>{JOB_SECTION_LABELS.location}</T></h2>
          {contactHost === 'location' && contactAside}
          <div className="jd2-location-above-map">
            {(job.workLocations?.length ? job.workLocations.map((loc) => loc.rawAddress).filter(Boolean) :
              hasRecruitmentRegionsOnly ? (job.recruitmentRegions ?? []) : locationText ? [locationText] : []).map((addr, i) => (
              <div className="jd2-location-above-map__row" key={i}>
                <MapPin size={15} strokeWidth={1.8} />
                <span>{addr}</span>
                <button type="button" className="jd2-location-copy" onClick={() => { void navigator.clipboard?.writeText(addr) }}><T>Sao chép</T></button>
              </div>
            ))}
          </div>

          {/* ── Location / Map — always shown open, at the best accuracy the job data allows ── */}
          <div className="jd2-box">
            <div className="jd2-card__body jd2-bike-host">
              <BikeRide />
              {mapLocations.source === 'pending' && !hasMapPoints ? (
                <div className="jd2-location-pending-compact">
                  {job.workLocations?.flatMap((loc) => loc.shuttleRoute ? [loc.shuttleRoute] : []).map((route, i) =>
                    <p className="jd2-map-extra" key={i}><T>Tuyến xe đưa đón:</T> <strong>{route}</strong></p>
                  )}
                  <div className="jd2-vmap" style={{ height: 280 }} role="status" data-map-unavailable="awaiting-canonical-pin">
                    <p className="jd2-map-dir-note"><T>Đang xác minh khu vực theo địa chỉ trong tin gốc.</T></p>
                  </div>
                  <p className="jd2-map-dir-note"><T>Vị trí chưa xác minh</T></p>
                  <div className="jd2-map-links">
                    {googleCompanyParkLink ? (
                      <GoogleDirectionsLink href={googleCompanyParkLink} />
                    ) : (
                      <>
                        {directionsPlan.tier === 'address' && directionsPlan.links.map((link) =>
                          <GoogleDirectionsLink key={link.href} href={link.href} />
                        )}
                        {directionsPlan.tier === 'call' && <JobContactLink job={job} kind="phone" className="jd2-map-dir">{directionsPlan.label}</JobContactLink>}
                      </>
                    )}
                  </div>
                  <p className="jd2-map-dir-note"><T>Chưa xác minh địa điểm làm việc chính xác. Vui lòng xác nhận với nhà tuyển dụng trước khi đến.</T></p>
                </div>
              ) : !hasWorkLocationList && !hasRecruitmentRegionsOnly && !locationText ? (
                // 근무지도, 모집지역도, 텍스트 위치도 전부 없는 경우에만 안내 문구만
                // 표시한다(정책: "근무지와 모집지역 모두 없음" — 사실 이 조합은 공개
                // 게이트 자체가 no_address_text로 막으므로 공개된 공고에서는 거의
                // 발생하지 않지만, 방어적으로 유지).
                <p className="jd2-map-unknown"><T>Không thể xác định chính xác khu vực làm việc cho tin tuyển dụng này.</T></p>
              ) : (
                <>
                  {hasWorkLocationList ? (
                    // 2026-09-29(4682 사고): 정확 여부·핀·길찾기·거리 모두 isVerifiedWorkLocation()
                    // 하나로 판단한다. 예전 "모든 등급에서 글자 검색 길찾기 표시"(09-05)는 Google이
                    // 모호한 글자를 엉뚱한 곳(논)으로 추측해 폐기 — 미확인 위치는 지역 화면만 연다.
                    <ul className="jd2-map-addr-list">
                      {job.workLocations?.map((loc) => {
                        const gmaps = workLocationExternalLinks(loc)
                        const tier = loc.coordinateAccuracy ?? 'unresolved'
                        const isPreciseLoc = isVerifiedWorkLocation(loc)
                        const approved = isPreciseLoc && loc.pointKind === 'exact' ? { placePrecision: loc.pointPrecision } : undefined
                        const verifiedWard = isPreciseLoc && !approved && tier === 'ward'
                        const noteOnMap = !!onlyLocation // 근무지가 한 곳이면 '확인됨'은 지도 아래 한 번만
                        const isRegionOnlyText = loc.addressAccuracy === 'region_only'
                        return (
                          <li key={loc.id} className="jd2-map-addr-item">
                            <p className="jd2-map-addr jd2-map-addr--duplicate-outside">
                              <MapPin size={13} strokeWidth={1.8} />
                              {loc.rawAddress}
                            </p>
                            {loc.industrialPark && loc.industrialPark.toLocaleLowerCase('vi').trim() !== loc.rawAddress.toLocaleLowerCase('vi').replace(/^kcn\s+/i, '').trim() && <p className="jd2-map-extra"><T>Khu công nghiệp:</T> <strong>{loc.industrialPark}</strong></p>}
                            {loc.shuttleRoute && <p className="jd2-map-extra"><T>Tuyến xe đưa đón:</T> <strong>{loc.shuttleRoute}</strong></p>}
                            {loc.matchedRecruitmentRegions && loc.matchedRecruitmentRegions.length > 1 && (
                              <p className="jd2-map-recruitment-regions">
                                Tuyển tại: {loc.matchedRecruitmentRegions.join(', ')}
                              </p>
                            )}
                            {loc.geocodeStatus === 'pending' && mapLocations.source !== 'pending' && !isRegionOnlyText ? (
                              // 2026-09-07 사용자 지시: geocode_status='pending'은
                              // "실패"가 아니라 "아직 지오코딩을 시도하지 않음" —
                              // exact_text인데 아직 시도 안 한 경우에만 이 문구를
                              // 보여준다. region_only는 원문 자체가 지역 수준이라
                              // pending 여부와 무관하게 항상 기존 지역 안내문을
                              // 그대로 보여줘야 한다(충돌 수정 — 아래 isRegionOnlyText
                              // 분기가 그 문구를 그대로 담당).
                              <p className="jd2-map-pending-note">
                                Đang xác minh vị trí — hệ thống chưa xác định được tọa độ cho địa chỉ này.
                              </p>
                            ) : approved && noteOnMap ? null : approved ? (
                              // 사람이 회사 공식 정보·원문을 대조해 승인한 근무지(2026-09-29)
                              <p className="jd2-map-verified-ward-note">
                                {approvedPlaceNote(job.id, approved.placePrecision)}
                              </p>
                            ) : isRegionOnlyText ? (
                              // Tier C/D — 성·시 또는 구·군·동만 있는 텍스트, 구체적
                              // 상세주소가 아니다. 거리검색에도 쓰이지 않는다.
                              <p className="jd2-map-ward-note">
                                {isWideAreaAddress(loc.rawAddress) && <><strong className="jd2-map-wide-badge"><T>Khu vực rộng</T></strong>{' — '}</>}
                                Chỉ có khu vực hành chính (tỉnh/thành hoặc quận/huyện) — vị trí nơi làm việc chưa được xác minh.
                              </p>
                            ) : verifiedWard ? (
                              // Tier A(원문 좌표로 확인된 근무구역) — exact와 동일한
                              // 정밀도를 주장하지 않되, 확인된 위치임은 밝힌다.
                              <p className="jd2-map-verified-ward-note">
                                Khu vực làm việc đã xác nhận — có thể chưa phải vị trí chính xác của tòa nhà.
                              </p>
                            ) : !isPreciseLoc ? (
                              <p className="jd2-map-area-note">
                                {loc.pointKind === 'gate' ? LOCATION_LABELS.gate : LOCATION_LABELS.area} — chưa xác minh địa điểm làm việc chính xác.
                              </p>
                            ) : null}
                            {/* 2026-10-30 Lee: 근무지 1곳이면 길찾기는 기준(KDA)처럼 지도 아래에 — 여러 곳일 때만 각 주소 옆. */}
                            {(job.workLocations?.length ?? 0) > 1 && <MapLinks links={gmaps} />}
                            {isPreciseLoc && !verifiedWard && !approved && !noteOnMap && (
                              <p className="jd2-map-exact-note"><T>Vị trí chính xác.</T></p>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  ) : hasRecruitmentRegionsOnly ? (
                    // Tier E — 원문 근무지 행이 0건, 모집지역만 있음. 지역별로 각각
                    // 안내 문구 + 길찾기 링크를 제공한다(하나의 좌표를 여러 지역에
                    // 복제하지 않음 — 지역마다 자기 이름으로 직접 Google Maps 검색).
                    <>
                      <p className="jd2-map-recruitment-regions-only-note">
                        Tin này chưa có địa chỉ làm việc chi tiết — hiển thị theo khu vực tuyển dụng.
                      </p>
                      <ul className="jd2-map-addr-list">
                        {job.recruitmentRegions?.map((region) => {
                          const gmaps = null
                          return (
                            <li key={region} className="jd2-map-addr-item">
                              <p className="jd2-map-addr jd2-map-addr--duplicate-outside">
                                <MapPin size={13} strokeWidth={1.8} />
                                {region}
                              </p>
                              <MapLinks links={gmaps} />
                            </li>
                          )
                        })}
                      </ul>
                    </>
                  ) : (
                    locationText && (
                      <>
                        <p className="jd2-map-addr jd2-map-addr--duplicate-outside">
                          <MapPin size={13} strokeWidth={1.8} />
                          {locationText}
                        </p>
                        {/* job_work_locations도 recruitmentRegions도 없는 완전 레거시
                            케이스 — 길찾기는 등급과 무관하게 항상 보여준다(2026-09-05
                            정책: "길찾기는 어떤 위치 등급에서도 숨기지 않는다"). */}
                        <MapLinks links={singleLocationGmaps} />
                      </>
                    )
                  )}
                  {/* 내부 지도는 'default'(위치 정보가 전혀 없어 베트남 전체 중심으로
                      떨어진 경우)만 아니면 항상 그린다 — 정확한 마커든 근사 위치든
                      resolveMapLocations()가 이미 우선순위대로 골라준 점들이다. */}
                  {hasMapPoints && mapCenter && (
                    <>
                      <ClientOnlyMap tapHref={googleMapHref}
                        lat={mapCenter.lat}
                        lng={mapCenter.lng}
                        title={job.title}
                        zoom={mapLocations.zoom}
                        markers={displayMapPoints.map((p) => ({ ...p, jobId: job.id, label: `${p.label || job.title} · ${LOCATION_LABELS[p.kind === 'exact' && !p.precise ? 'area' : p.kind ?? 'area']}` }))}
                        directions={mapDirections}
                      />
                      <p className={verifiedMapPoints.length ? "jd2-map-note" : "jd2-map-area-note"}>
                        {onlyLocation && isVerifiedWorkLocation(onlyLocation) && onlyLocation.pointKind === 'exact'
                          ? approvedPlaceNote(job.id, onlyLocation.pointPrecision)
                          : mapPointAccuracyNote(displayMapPoints)}
                      </p>
                    </>
                  )}
                  {(job.workLocations?.length ?? 0) === 1 && directionsPlan.tier === 'approved' && (
                    <div className="jd2-map-links">
                      {directionsPlan.links.map((link) => <GoogleDirectionsLink key={link.href} href={link.href} />)}
                    </div>
                  )}
                  {!hasMapPoints && mapLocations.source !== 'pending' && <p className="jd2-map-pending-note"><T>Vị trí nơi làm việc chưa được xác minh.</T></p>}
                  {/* mapLocations.source === 'pending'일 때는 hasMapPoints가 항상
                      false(points: [])라 위 지도 블록이 아예 렌더되지 않는다 —
                      좌표가 전혀 없다는 이유로 이 카드 전체가 비어 보이지 않도록,
                      "아직 확인 중"임을 알리는 별도 안내를 지도 대신 보여준다
                      (2026-09-07 사용자 지시: 베트남 기본 중심 표시도, 완전히
                      숨기는 것도 금지 — 명확한 pending 문구로 구분). */}
                  {!hasMapPoints && googleCompanyParkLink && (
                    <div className="jd2-map-links">
                      <GoogleDirectionsLink href={googleCompanyParkLink} />
                    </div>
                  )}
                  {parkDirection && (
                    <div className="jd2-map-links">
                      <a className="jd2-map-dir" href={parkDirection.href} target="_blank" rel="noopener noreferrer">{parkDirection.label} ↗</a>
                      <p className="jd2-map-dir-note">{parkDirection.note}</p>
                    </div>
                  )}
                  {directionsPlan.tier === 'address' && (
                    <div className="jd2-map-links">
                      {(directionsPlan.tier === 'address' ? directionsPlan.links : []).map((link) => (
                        <span key={link.href}>
                          <GoogleDirectionsLink key={link.href} href={link.href} />
                        </span>
                      ))}
                      {!hasMapPoints && <p className="jd2-map-dir-note">{directionsPlan.tier === 'address' ? directionsPlan.note : 'Địa chỉ từ tin tuyển dụng; chưa xác minh điểm làm việc chính xác.'}</p>}
                    </div>
                  )}
                  {directionsPlan.tier === 'call' && (
                    <div className="jd2-map-links">
                      <JobContactLink job={job} kind="phone" className="jd2-map-dir">{directionsPlan.label}</JobContactLink>
                      <p className="jd2-map-dir-note"><T>Chưa có tọa độ đã xác minh — hãy gọi nhà tuyển dụng để hỏi đường.</T></p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          </section>

          {/* ④ 상세요강 — 제목 반복·소제목 제거, 남은 문장을 행으로. 비면 구역 숨김 */}
          {showDescriptionSection && (
          <section id={jobSectionId('description')} className="jd2-sec">
            <h2 className="jd2-sec__title"><T>{JOB_SECTION_LABELS.description}</T></h2>
            {templateHtml ? <div className="jd2-box jd2-template-doc" dangerouslySetInnerHTML={{ __html: templateHtml }} /> : descriptionSections.length > 0 && (
              <div className={`jd2-box jd2-detail-sections${albamonLayout ? ` jd2-detail-sections--tpl jd2-detail-sections--${look.style}` : ''}`} style={albamonLayout ? { '--jd2-bar': look.bar, '--jd2-head': look.head, '--jd2-point': look.point } as React.CSSProperties : undefined} data-source-preserved={detail.preserved ? 'true' : 'false'} data-source-fallback={detail.usedFallback ? 'true' : 'false'}>
                {/* #563 데모: 간편 템플릿 머리(업종 그림 + 왼쪽 흐림 위 회사·제목). 그림은 장식이라 alt 비움 */}
                {albamonLayout && (
                <div className="jd2-desc-visual" style={brandColor ? { background: brandColor } : undefined}>
                  {brandColor ? <span className="jd2-desc-visual__logo"><img src={logoUrl} alt="" loading="lazy" /></span> : <>
                    <img className="jd2-desc-visual__img" src={subPhoto} alt="" loading="lazy" />
                    <AiPhotoBadge url={subPhoto} variant="banner" />
                  </>}
                  {job.company && <p className="jd2-desc-visual__company">{job.company}</p>}
                  <p className="jd2-desc-visual__title">{tr(shownTitle)}</p>
                </div>
                )}
                {/* Lee 2026-11-10 "이런 식으로 좀 화려하게"(알바몬 쿠팡 공고 참고) — 최신 틀·10-30 구성 공고만. KDA·여러 직무 공고는 아래 기존 모양 */}
                {compose ? (
                  <DetailRich periodLabel={periodLabel} salaryText={salaryText} overtimeNote={albamonLines.overtimeNote}
                    pill={richPill(detail.sections.find((sec) => sec.key === '04')?.lines ?? [], salaryAmounts(job.salary), salaryAmounts)}
                    sections={descriptionSections.map((sec) => ({ ...sec, lines: [...(conditionExtras[sec.key]?.map((e) => `${e.label}: ${e.text}`) ?? []), ...sec.lines] }))}
                    benefits={benefitIcons.filter((b) => b.active).map((b) => ({ key: b.key, label: b.label }))}
                    insurance={insuranceTags(albamonLines.insurance)} tr={tr} />
                ) : descriptionSections.map((section) => (
                  <section key={section.key} id={`jd2-detail-${section.key}`} className="jd2-detail-section">
                    <h3 className="jd2-detail-section__title"><T>{section.label}</T></h3>
                    <div translate="no" className="jd2-detail-section__lines">
                      {conditionExtras[section.key]?.map((extra) => (
                        <p key={extra.label} className="jd2-detail-section__line jd2-detail-section__line--condition">{tr(extra.label)}: {tr(extra.text)}</p>
                      ))}
                      {roleSections.find(s => s.key === section.key)?.groups.map((group, groupIndex) => (
                        <Fragment key={group.role ?? groupIndex}>
                          {group.role && <p className="jd2-detail-section__line" data-role-heading={group.role}><strong>{tr(group.role)}</strong></p>}
                          {group.lines.map((line, index) => <p key={index} className="jd2-detail-section__line">{tr(line.replace(/^\s*[-•*]\s+/, ''))}</p>)}
                        </Fragment>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {/* ── Extra photos (excludes the company logo already shown in the header) ── */}
            {extraImages.length > 0 && (
              <div className="jd2-box">
                <div className="jd2-card__body">
                  <h3 className="jd2-detail-section__title jd2-detail-section__title--plain"><T>{DETAIL_LABELS["08"]}</T></h3>
                  <ImageGallery images={extraImages} title={job.title} />
                </div>
              </div>
            )}
          </section>
          )}

          {/* ⑤ 기업정보 */}
          {showCompanySection && (
          <section id={jobSectionId('company')} className="jd2-sec">
          <h2 className="jd2-sec__title"><T>{JOB_SECTION_LABELS.company}</T></h2>
          {/* ── Company info ── */}
          {hasCompanyInfo && (
            <div className="jd2-box">
              <div className="jd2-card__body jd2-company">
                <div className="jd2-company__logo">
                  {logoUrl
                    ? <img src={logoUrl} alt={job.company} className="jd2-logo__img" />
                    : <span className="jd2-logo__fallback">{job.company?.[0] ?? 'J'}</span>
                  }
                </div>
                <div className="jd2-company__body">
                  <p className="jd2-company__name">{job.company}</p>
                  <ul className="jd2-company__facts">
                    {job.companyVerified && <li><T>✓ Doanh nghiệp đã xác minh</T></li>}
                    {job.companyFoundedYear && <li>Thành lập năm {job.companyFoundedYear}</li>}
                    {job.hireCount !== undefined && job.hireCount > 0 && <li>Đã tuyển: {job.hireCount}</li>}
                    {employerJobCount !== undefined && employerJobCount > 0 && (
                      <li>Đã đăng {employerJobCount} tin tuyển dụng trên Việc gần tôi</li>
                    )}
                  </ul>
                  {(job.laborContractPledge || job.socialInsurancePledge) && (
                    <ul className="jd2-company__facts jd2-company__pledges">
                      {job.laborContractPledge && <li><T>🤝 Cam kết ký hợp đồng lao động rõ ràng</T></li>}
                      {job.socialInsurancePledge && <li><T>🤝 Cam kết đóng BHXH/BHYT đầy đủ theo quy định</T></li>}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

            {otherJobsOfCompany.length > 0 && (
              <div className="jd2-box">
                <p className="jd2-box__sub"><T>Tin khác của công ty</T></p>
                <ul className="jd2-card__body jd2-other-jobs">
                  {otherJobsOfCompany.map((j) => (
                    <li key={j.id}><Link translate="no" to={`/viec-lam/${j.id}`}>{titleTr(j.id) ?? j.title}</Link></li>
                  ))}
                </ul>
              </div>
            )}

            <CompanyReviews company={job.company} />
          </section>
          )}
          {!showCompanySection && <CompanyReviews company={job.company} />}
        </div>


      </div>

      <div className="jd2-detail-footer">
          <ReportButton
            targetType="job"
            targetId={job.id}
            snapshot={{ title: job.title, company: job.company, url: `/viec-lam/${job.id}` }}
          />


          <p className="jd2-warn1">
            <span aria-hidden="true">⚠️</span> Việc gần tôi không thu phí. Cẩn thận nếu bị yêu cầu đặt cọc, mã OTP hoặc chuyển tiền.
          </p>

      </div>

      {/* ── 하단 고정 바(PC·모바일 공통): Gọi / Zalo / 지원. 연락처가 없으면 Gọi·Zalo는 그리지 않는다 ── */}
      <div className="jd2-mobile-cta" role="region" aria-label="Liên hệ nhanh">
        <div className="jd2-mobile-cta__inner">
          {contact.phone && (
            <JobContactLink job={job} kind="phone" className="jd2-mobile-cta__call">
              <Phone size={17} strokeWidth={2} />
              Gọi
            </JobContactLink>
          )}
          {contact.zalo && (
            <JobContactLink job={job} kind="zalo" className="jd2-mobile-cta__zalo">
              <MessageCircle size={18} strokeWidth={2} />
              Zalo
            </JobContactLink>
          )}
          {applyEmail && (
            <a href={emailApplyUrl(applyEmail, job.title, job.company)} className="jd2-mobile-cta__zalo jd2-contact-email" aria-label={`Gửi email tới ${applyEmail}`}>
              <Mail size={17} strokeWidth={2} />
              Gửi email
            </a>
          )}
          {showApply && (
            <button
              type="button"
              className="jd2-mobile-cta__apply"
              onClick={onApplyClick}
              disabled={applyDisabled}
            >
              {applyLabel}
            </button>
          )}
        </div>
      </div>

      <Toast message={toastMsg} open={toastOpen} onClose={() => setToastOpen(false)} />
      <MessageEmployerModal open={messageOpen} job={job} user={user} onClose={() => setMessageOpen(false)} />
    </div>
  )
}


/** Google links only when the existing approval helper permits directions. */
function MapLinks({ links }: { links: ExternalMapLinks | null }) {
  // 2026-09-30: 지역 수준(area) 지도 화면 링크도 지역 중심 좌표 대체 표시라 내보내지 않는다
  if (!links || links.viewKind !== 'exact' || !links.directions) return null
  // 2026-10-30 Lee: 위치 확정 공고도 기준(KDA) 길찾기 버튼 하나만 — 10-18 #136에서 이 경로만 빠져 예전 작은 버튼 두 개가 남아 있었음.
  return (
    <div className="jd2-map-links">
      <GoogleDirectionsLink href={links.directions} />
    </div>
  )
}

// 기준 공고(CTY KDA) 틀의 길찾기 버튼. 공단 공고뿐 아니라 모든 Google Maps 길찾기에 같은 모양을 쓴다(2026-10-18 사용자 지적).
// 2026-10-19 Lee: 채용 이미지(포스터·회사·작업장 사진)를 같은 크기 작은 사진 한 줄로, 누르면 크게(옆으로 넘기기·Esc 닫기).
function ImageGallery({ images, title, header = false }: { images: string[]; title: string; header?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  const [broken, setBroken] = useState<Set<string>>(() => new Set())
  const list = images.filter((u) => !broken.has(u))
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (open === null) return
    if (header) closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (header && e.key === 'Tab') { e.preventDefault(); closeRef.current?.focus() }
      if (e.key === 'Escape') setOpen(null)
      if (e.key === 'ArrowRight') setOpen((i) => (i === null ? i : (i + 1) % list.length))
      if (e.key === 'ArrowLeft') setOpen((i) => (i === null ? i : (i - 1 + list.length) % list.length))
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey); document.body.style.overflow = prev
      if (header) triggerRef.current?.focus()
    }
  }, [open, list.length, header])
  const touch = useRef<number | null>(null)
  if (!list.length) return null
  return (
    <>
      {header ? (
        <button ref={triggerRef} type="button" className="jd2-logo" style={{ padding: 0, cursor: 'zoom-in' }} onClick={() => setOpen(0)} aria-label={`Xem ảnh ${title}`} aria-haspopup="dialog">
          <img src={list[0]} alt={title} className="jd2-logo__img" />
        </button>
      ) : <div className="jd2-gallery">
        {list.map((url, i) => (
          <button key={url} type="button" className="jd2-gallery__thumb" onClick={() => setOpen(i)} aria-label={`Xem ảnh ${i + 1}`}>
            <img src={url} alt={`${title} ${i + 1}`} loading="lazy" onError={() => setBroken((b) => new Set(b).add(url))} />
          </button>
        ))}
      </div>}
      {open !== null && list[open] && (
        <div className="jd2-lightbox" role="dialog" aria-label={header ? `Ảnh ${title}` : undefined} aria-modal="true" onClick={() => setOpen(null)}
          onTouchStart={(e) => { touch.current = e.touches[0].clientX }}
          onTouchEnd={(e) => {
            const start = touch.current; touch.current = null
            if (start === null || list.length < 2) return
            const dx = e.changedTouches[0].clientX - start
            if (Math.abs(dx) > 40) setOpen((i) => (i === null ? i : (i + (dx < 0 ? 1 : -1) + list.length) % list.length))
          }}>
          <img src={list[open]} alt={`${title} ${open + 1}`} onClick={(e) => e.stopPropagation()} />
          <button ref={closeRef} type="button" className="jd2-lightbox__close" aria-label="Đóng" onClick={() => setOpen(null)}>×</button>
          {list.length > 1 && <>
            <button type="button" className="jd2-lightbox__nav jd2-lightbox__nav--prev" aria-label="Ảnh trước" onClick={(e) => { e.stopPropagation(); setOpen((open - 1 + list.length) % list.length) }}>‹</button>
            <button type="button" className="jd2-lightbox__nav jd2-lightbox__nav--next" aria-label="Ảnh sau" onClick={(e) => { e.stopPropagation(); setOpen((open + 1) % list.length) }}>›</button>
            <span className="jd2-lightbox__count">{open + 1} / {list.length}</span>
          </>}
        </div>
      )}
    </>
  )
}

// 2026-10-19 Lee 결정: 오토바이가 Google 길찾기 화살표 끝에서 출발해 근무지 핀까지 달려간다.
// 2026-11-01 Lee: 지도를 옮겨도 목적지(핀)를 찾아가게 — 끝점은 지도 가운데가 아니라 실제 핀 끝(.hme-map__job-marker 아래 가운데).
// 지도를 옮기면 핀 위치가 바뀌므로(핀 요소의 style이 바뀜) 다시 잰다. 핀이 지도 칸 밖으로 나가면 오토바이를 숨긴다. 실제 도로를 따라가는 건 아님.
function BikeRide() {
  const ref = useRef<SVGSVGElement>(null)
  const [path, setPath] = useState<{ d: string; flip: boolean } | null>(null)
  useEffect(() => {
    const el = ref.current
    const host = el?.parentElement
    if (!el || !host) return
    const measure = () => {
      const arrow = host.querySelector('.jd2-google-arrow')
      const map = host.querySelector('.jd2-map-tap')
      if (!arrow || !map) { setPath(null); return }
      const h = host.getBoundingClientRect(), a = arrow.getBoundingClientRect(), m = map.getBoundingClientRect()
      const sx = a.right - h.left + 6, sy = a.top + a.height / 2 - h.top
      const pin = map.querySelector('.hme-map__job-marker')?.getBoundingClientRect()
      let ex = m.left + m.width / 2 - h.left, ey = m.top + m.height / 2 - h.top
      if (pin) {
        ex = pin.left + pin.width / 2 - h.left; ey = pin.bottom - h.top
        if (ex < m.left - h.left || ex > m.right - h.left || ey < m.top - h.top || ey > m.bottom - h.top) { setPath(null); return }
      }
      const r = (n: number) => Math.round(n)
      // 곡선이 근무지 칸 밖으로 나가지 않게 조절점을 칸 안쪽(좌우 24px 여백)으로 제한한다.
      const W = h.width, clampX = (x: number) => Math.min(W - 24, Math.max(24, x))
      const c1x = clampX(sx + 60), c1y = sy - 30
      const c2x = clampX(ex + (sx > ex ? 120 : -120)), c2y = ey + 80
      const d = `M ${r(sx)} ${r(sy)} C ${r(c1x)} ${r(c1y)}, ${r(c2x)} ${r(c2y)}, ${r(ex)} ${r(ey)}`
      setPath((prev) => (prev && prev.d === d ? prev : { d, flip: ex < sx }))
    }
    let frame = 0
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; measure() }) }
    measure()
    const t = window.setTimeout(measure, 1500) // 지도가 늦게 그려지는 경우
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    ro?.observe(host)
    // 핀이 생기거나 지도를 옮길 때(핀 style 변경) 다시 잰다. 오토바이 자신의 style 변경은 무시(무한 반복 방지).
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver((records) => {
      if (records.some((rec) => rec.target !== el && !el.contains(rec.target))) schedule()
    }) : null
    mo?.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    return () => { window.clearTimeout(t); ro?.disconnect(); mo?.disconnect(); if (frame) window.cancelAnimationFrame(frame) }
  }, [])
  return (
    <svg ref={ref} className="jd2-ride-bike" viewBox="0 0 34 24" aria-hidden="true"
      style={path ? ({ offsetPath: `path('${path.d}')`, '--bike-flip': path.flip ? -1 : 1 } as CSSProperties) : { display: 'none' }}>
      <g className="jd2-ride-bike__body">
        {/* 스쿠터형 오토바이(베트남에서 흔한 모양): 바퀴 2개 + 차체 + 좌석 + 핸들 */}
        <circle cx="8" cy="18" r="4.2" className="jd2-ride-bike__wheel" /><circle cx="27" cy="18" r="4.2" className="jd2-ride-bike__wheel" />
        <path className="jd2-ride-bike__frame" d="M4 15.5c1-3.5 4-5 8-5h7.5l2.5-4.5h3l-1 2.5 3.5 8H23.5l-3-4H13.5l-1.8 3.5H4z" />
        <path className="jd2-ride-bike__seat" d="M11 9.5h7" />
        <path d="M24.5 6h3.5" />
      </g>
    </svg>
  )
}

// 2026-10-19 Lee 결정: 글자 물결(글자가 하나씩 위아래로 출렁임). 글자 하나하나를 span으로 나눠 시간차로 움직인다.
function WaveText({ text: vi, from }: { text: string; from: number }) {
  const text = useT()(vi) // 글자마다 쪼개 그리므로 화면 전체 바꾸기가 못 잡는다 — 사전으로 먼저 바꾼다
  return <>{[...text].map((ch, i) => <span key={i} className="jd2-wave-ch" style={{ '--i': from + i } as CSSProperties}>{ch === ' ' ? '\u00a0' : ch}</span>)}</>
}

function GoogleDirectionsLink({ href }: { href: string }) {
  return <a className="jd2-map-dir jd2-map-dir--google" href={href} target="_blank" rel="noopener noreferrer"><MapPin className="jd2-google-pin" aria-hidden="true" /><span className="jd2-google-label" aria-label="Chỉ đường"><WaveText text="Chỉ đường" from={0} /></span><span className="jd2-google-brand" aria-label="Google">{[...'Google'].map((ch, i) => <span key={i} className="jd2-wave-ch" style={{ '--i': 10 + i } as CSSProperties}>{ch}</span>)}</span><span className="jd2-google-maps" aria-label="Maps"><WaveText text="Maps" from={16} /></span><svg className="jd2-google-arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 19 19 5M8 5h11v11" /></svg></a>
}
