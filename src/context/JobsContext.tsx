import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { assertJobPublishable } from '../lib/jobPostingPolicy.mjs'
import { checkedLocalJobUpdate, checkedPublicJobInsert } from '../lib/jobPolicyWrite'

// 등록 직후 돌려받는 열(guest_manage_token 등 비공개 열 제외 — 열 단위 SELECT 권한 참고)
const JOB_INSERT_RETURN_COLUMNS = 'id,title,company,category,subcategory,admin_hidden,salary,location,hours,employer_id,application_deadline,urgent,posted_at,lat,lng,active,created_at,image_url,source,work_period,job_duration,gender_requirement,age_requirement,age_min,age_max,work_days,education,preference,num_hires,company_verified,company_founded_year,hire_count,labor_contract_pledge,social_insurance_pledge,images,recruitment_regions,shift_type,shuttle_bus,dormitory,meal_provided,immediate_start,recruitment_type,work_schedule,weekend_work,salary_basis,salary_note,employment_type,employment_type_extra,rotating_shifts,benefit_tags,required_documents,salary_period,language_requirement,business_trip'
import { ensureJobFields } from '../lib/jobUtils'
import { rowToJob } from '../lib/jobRows'
import { supabase } from '../lib/supabase'
import { fetchJobsData } from '../lib/fetchJobsData'
import { applySilentRefresh, startJobsPolling } from '../lib/jobsRefresh'
import { filterOpenJobs } from '../lib/jobDetailView'
import { useTodayVn } from '../lib/todayVnStore'
import type { Job } from '../types/job'

interface JobsContextValue {
  jobs: Job[]
  mapAcceptanceJobs: Job[]
  loading: boolean
  jobsError: boolean
  refreshJobs: () => Promise<void>
  /** guestManageToken이 있으면 employerId 없이(비로그인 게스트 등록) 저장한다 —
   *  20260920120000_local_jobs_guest_posting.sql의 local_jobs_guest_insert
   *  정책이 "employer_id is null AND guest_manage_token is not null"만 허용. */
  addPostedJob: (job: Omit<Job, 'id' | 'postedAt'> & { guestManageToken?: string }) => Promise<Job>
  deleteJob: (id: string) => Promise<void>
  updateJob: (id: string, patch: Partial<Job>) => Promise<void>
}

const JobsContext = createContext<JobsContextValue | null>(null)

interface JobsProviderProps {
  children: ReactNode
  /** SSR이 이미 렌더링 시점에 채워둔 초기 데이터 — 있으면 마운트 시 effect
   *  fetch를 건너뛰고 이 값을 그대로 쓴다(같은 요청을 브라우저에서 중복
   *  실행하지 않기 위함). SSR 경로가 아니면 항상 undefined. */
  initialJobs?: Job[]
  initialJobsError?: boolean
  /** true면 화면이 보이는 동안 60초마다 목록을 조용히 다시 받는다(#1503 6단계 — 앱만 켠다). */
  autoRefresh?: boolean
}

export function JobsProvider({ children, initialJobs, initialJobsError, autoRefresh }: JobsProviderProps) {
  const hasInitialJobs = initialJobs !== undefined
  const [jobs, setJobs] = useState<Job[]>(initialJobs ?? [])
  const [acceptanceJobs, setAcceptanceJobs] = useState<Job[]>([])
  const jobsRef = useRef(jobs)
  jobsRef.current = jobs
  const [loading, setLoading] = useState(!hasInitialJobs)
  const [jobsError, setJobsError] = useState(initialJobsError ?? false)

  const fetchJobs = useCallback(async () => {
    setLoading(true)
    const result = await fetchJobsData(supabase)
    setJobsError(result.jobsError)
    setJobs(result.jobs)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (hasInitialJobs) return
    fetchJobs()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchJobs])

  useEffect(() => {
    if (!autoRefresh) return
    let active = true
    // 조용한 다시 받기: 로딩 표시를 켜지 않고, 실패하면 보이던 목록을 그대로 둔다.
    const silent = async () => {
      const result = await fetchJobsData(supabase)
      if (!active) return
      const next = applySilentRefresh({ jobs: jobsRef.current, jobsError: false }, result)
      if (next.jobs !== jobsRef.current) setJobs(next.jobs)
      if (!result.jobsError) setJobsError(false)
    }
    const stop = startJobsPolling(() => { void silent() }, {
      isVisible: () => document.visibilityState === 'visible',
      onVisibleChange: (cb) => { document.addEventListener('visibilitychange', cb); return () => document.removeEventListener('visibilitychange', cb) },
    })
    return () => { active = false; stop() }
  }, [autoRefresh])

  useEffect(() => {
    // The five reviewed records exist only in an explicitly opened Preview/dev
    // acceptance session. No DB write, SSR injection, or Production import.
    if (!(import.meta.env.DEV || import.meta.env.VITE_MAP_ACCEPTANCE === 'true')) return
    if (new URLSearchParams(window.location.search).get('mapAcceptance') !== '1') return
    let active = true
    void import('../data/previewMapAcceptanceJobs').then(({ previewMapAcceptanceJobs }) => {
      if (active) setAcceptanceJobs(previewMapAcceptanceJobs)
    })
    return () => { active = false }
  }, [])

  const refreshJobs = useCallback(async () => { await fetchJobs() }, [fetchJobs])

  const addPostedJob = useCallback(async (draft: Omit<Job, 'id' | 'postedAt'> & { guestManageToken?: string }) => {
    const draftForPolicy = ensureJobFields({
      ...draft,
      id: 'draft',
      postedAt: new Date().toISOString().slice(0, 10),
    } as Job)
    assertJobPublishable(draftForPolicy)

    const { data, error } = await checkedPublicJobInsert(supabase, {
        title: draft.title,
        company: draft.company,
        category: draft.category,
        subcategory: draft.subcategory ?? null,
        // #717 B ①: 업무 내용에 근거가 있을 때만 값이 있다(lib/postJobSubmit). 없으면 NULL → 기존 DB 공개 판정.
        occupation_code: draft.occupationCode ?? null,
        occupation_evidence: draft.occupationEvidence ?? null,
        salary: draft.salary,
        location: draft.location,
        hours: draft.hours ?? '',
        description: draft.source
          ? `${draft.description}\n[source:${draft.source}]`
          : draft.description,
        employer_phone: draft.employerPhone,
        // 2026-10-30: '' = Tuyển liên tục(상시) → NULL(화면은 'Tuyển liên tục (Đến khi đủ)').
        application_deadline: draft.applicationDeadline || null,
        urgent: draft.urgent ?? false,
        lat: draft.lat ?? null,
        lng: draft.lng ?? null,
        employer_id: draft.employerId ?? null,
        // 2026-09-20 "등록 없이 빠르게 게시" — 비로그인 게스트 등록은
        // employer_id 없이 guest_manage_token만으로 온다(local_jobs_guest_insert
        // RLS가 이 조합만 anon INSERT를 허용). 로그인 경로는 항상 undefined.
        guest_manage_token: draft.guestManageToken ?? null,
        origin: 'employer',
        admin_hidden: false,
        active: true,
        posted_at: new Date().toISOString().slice(0, 10),
        work_period: draft.workPeriod ?? null,
        job_duration: draft.jobDuration ?? null,
        gender_requirement: draft.genderRequirement ?? null,
        age_requirement: draft.ageRequirement ?? null,
        work_days: draft.workDays ?? null,
        education: draft.education ?? null,
        preference: draft.preference ?? null,
        num_hires: draft.numHires ?? null,
        company_verified: draft.companyVerified ?? false,
        company_founded_year: draft.companyFoundedYear ?? null,
        hire_count: draft.hireCount ?? null,
        labor_contract_pledge: draft.laborContractPledge ?? null,
        social_insurance_pledge: draft.socialInsurancePledge ?? null,
        // 근무조건(20261001100601) — 입력하지 않은 항목은 NULL(미확인) 그대로 저장
        shift_type: draft.shiftType ?? null,
        shuttle_bus: draft.shuttleBus ?? null,
        dormitory: draft.dormitory ?? null,
        meal_provided: draft.mealProvided ?? null,
        immediate_start: draft.immediateStart ?? null,
        recruitment_type: draft.recruitmentType ?? null,
        work_schedule: draft.workSchedule ?? null,
        weekend_work: draft.weekendWork ?? null,
        // 2026-10-30 Lee 공고 작성 체크리스트: 이미 있는 칸에 등록 화면 값을 그대로 저장(없으면 NULL).
        employment_type: draft.employmentType ?? null,
        employment_type_extra: draft.employmentTypeExtra ?? null,
        description_html: draft.descriptionHtml ?? null,
        salary_period: draft.salaryPeriod ?? null,
        salary_basis: draft.salaryBasis ?? null,
        salary_note: draft.salaryNote ?? null,
        contact_zalo: draft.zalo ?? null,
        benefit_tags: draft.benefitTags?.length ? draft.benefitTags : null,
        // 2026-11-09: 고용주가 올린 사진이 저장소에만 올라가고 공고에 연결되지 않던 문제 — 대표 사진(image_url)과 사진 목록(images, 저장소 경로)을 같이 넣는다.
        image_url: draft.imageUrl ?? null,
        ...(draft.images?.length ? { images: draft.images } : {}),
      }, JOB_INSERT_RETURN_COLUMNS)
      // guest_manage_token 컬럼은 anon/authenticated 양쪽 다 컬럼 단위로 SELECT가
      // REVOKE돼 있다(마이그레이션 참고) — bare .select()(=select=*)로 반환받으면
      // 막 INSERT한 이 요청 본인한테까지도 권한 오류가 날 수 있어, 공개 목록
      // 조회(fetchJobs)와 동일한 안전한 컬럼 목록만 명시적으로 돌려받는다.

    if (error || !data) throw new Error(error?.message ?? 'Đăng tin thất bại')
    // 연락처·설명 칸은 표에서 돌려받지 않는다(대표 2026-12-22) — 방금 올린 값 그대로
    const job = rowToJob({ ...data, employer_phone: draft.employerPhone, contact_zalo: draft.zalo ?? null, description: draft.description, description_html: draft.descriptionHtml ?? null })
    if (data.active === true && data.admin_hidden === false) {
      setJobs((prev) => [job, ...prev])
    }
    return job
  }, [])

  const deleteJob = useCallback(async (id: string) => {
    const rawId = id.replace(/^sb-/, '')
    // 공고 내리기도 공고 쓰기 공통 함수 한 곳으로(#1171 블록 경계: 화면은 표에 직접 쓰지 않는다). 예전처럼 실패해도 목록에서는 뺀다 — 오류는 기록.
    try {
      const { error } = await checkedLocalJobUpdate(supabase, rawId, { active: false })
      if (error) console.error('deleteJob failed', error)
    } catch (e) { console.error('deleteJob failed', e) }
    setJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  const updateJob = useCallback(async (id: string, patch: Partial<Job>) => {
    const rawId = id.replace(/^sb-/, '')
    const payload = {
      title: patch.title,
      company: patch.company,
      category: patch.category,
      salary: patch.salary,
      location: patch.location,
      hours: patch.hours,
      description: patch.description,
      employer_phone: patch.employerPhone,
      application_deadline: patch.applicationDeadline,
      urgent: patch.urgent,
      active: patch.active,
    }
    // Undefined fields are omitted by PostgREST; merge only what is written.
    const defined = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined))
    const { error } = await checkedLocalJobUpdate(supabase, rawId, defined)
    if (error) throw new Error(error.message)
    setJobs((prev) => prev.map((j) => j.id === id ? { ...j, ...patch } : j)
      .filter((j) => j.active !== false && j.adminHidden !== true))
  }, [])

  // 마감 공고는 공개 화면(목록·검색·지도·상세·저장·최근 본·지역별)에서 뺀다. 오늘 날짜(베트남)를 구독하므로 화면을 열어 둔 채 자정이 지나도,
  // 오래된 SSR 초기 목록으로 열었어도 다시 걸러진다. 내려가는 쓰기(deleteJob 등)는 원본 jobs 상태를 그대로 쓴다.
  const today = useTodayVn()
  const openJobs = useMemo(() => filterOpenJobs(jobs, today), [jobs, today])

  const value = useMemo(
    () => ({ jobs: openJobs, mapAcceptanceJobs: acceptanceJobs, loading, jobsError, refreshJobs, addPostedJob, deleteJob, updateJob }),
    [openJobs, acceptanceJobs, loading, jobsError, refreshJobs, addPostedJob, deleteJob, updateJob],
  )

  return <JobsContext.Provider value={value}>{children}</JobsContext.Provider>
}

export function useJobs() {
  const ctx = useContext(JobsContext)
  if (!ctx) throw new Error('useJobs must be used within JobsProvider')
  return ctx
}
