import { ensureJobFields } from './jobUtils.ts'
import { jobRoleInfo } from './jobRoles.ts'
import { supabase } from './supabase.ts'
import { stripSourceTags } from './sourceTag.ts'
import { isDetailedAddress } from './addressParse.ts'
import { recruitmentSummary } from './jobRecruitmentSummary.ts'
import { shownCompany } from './industrialPark.ts'
import { usesAlbamonLayout } from './jobQuyenLoi.ts'
import type { AddressAccuracy, CoordinateAccuracy, GeocodeStatus, Job } from '../types/job.ts'

/** DB row(local_jobs/job_work_locations) -> Job 매핑 로직 — JobsContext.tsx와
 *  fetchEmployerJobs() 둘 다 이 파일을 공유한다(단일 진실 공급원). 이 파일에
 *  JSX가 전혀 없어(순수 .ts) Node의 타입 스트리핑 실행기(--experimental-strip-types)
 *  로 독립 테스트가 가능하다 — JobsContext.tsx(.tsx, JSX 포함)는 이 실행기가
 *  파싱을 못 해 직접 테스트할 수 없다. */

export function parseDescription(raw: string): { description: string; source?: string } {
  const match = raw?.match(/\[\s*source\s*:([^\]]+)\]/i)
  if (!match) return { description: raw ?? '' }
  return {
    description: stripSourceTags(raw),
    source: match[1].trim(),
  }
}


/**
 * 수집 단계가 'region_only'(행정구역만)로 분류했어도 주소 글자에 번지·도로 등 구체적 표현이 있으면 'exact_text'로 본다
 * (예: "MEDIAMART - 37 Đ. LÝ THÁI TỔ, P. VÕ CƯỜNG, TP. BẮC NINH" — 상호 접두어·"Đ."·"P."·"TP." 약어 때문에 행정구역만으로 오분류됨).
 * DB 값은 바꾸지 않고 화면·지도 판단에서만 보정한다.
 */
export function correctedAddressAccuracy(accuracy: AddressAccuracy | undefined, rawAddress: string): AddressAccuracy | undefined {
  return accuracy === 'region_only' && isDetailedAddress(rawAddress) ? 'exact_text' : accuracy
}

export function rowToWorkLocation(r: Record<string, unknown>): Job['workLocations'] extends (infer U)[] | undefined ? U : never {
  const coordinateAccuracy = (r.coordinate_accuracy as CoordinateAccuracy | null | undefined) ?? undefined
  const locationVerified = (r.location_verified as boolean | null | undefined) ?? undefined
  // 2026-09-05 최종 제품 정책으로 정정: lat/lng는 DB에 있는 그대로 항상
  // 전달한다 — 예전에는 'ward'인데 locationVerified가 아니거나 'region'/
  // 'unresolved'면 여기서 lat/lng를 통째로 null로 지웠는데, 그러면 "구체적
  // 주소는 있지만 좌표 미검증"인 위치가 지도에 근사 표시조차 될 수 없었다
  // (정책: "지오코더가 반환한 안전한 상위 지역 좌표가 있으면 근사 지도
  // 표시"). 지도에 "정확한 마커"로 쓸지 "근사 위치"로 쓸지, 거리검색에 써도
  // 되는지는 이제 이 함수가 아니라 소비처(src/lib/jobCoords.ts의
  // resolveMapLocations/resolveDistanceSearchPoint)가 coordinateAccuracy/
  // locationVerified를 보고 판단한다 — "지도 fallback 좌표와 거리검색
  // 좌표를 코드상 명확히 분리"하라는 지시에 따라 이 매핑 함수 하나가 both를
  // 뭉뚱그려 결정하지 않는다.
  return {
    id: r.id as number,
    rawAddress: (r.raw_address as string) ?? '',
    normalizedAddress: (r.normalized_address as string) ?? undefined,
    lat: typeof r.lat === 'number' && Number.isFinite(r.lat) ? (r.lat as number) : undefined,
    lng: typeof r.lng === 'number' && Number.isFinite(r.lng) ? (r.lng as number) : undefined,
    sortOrder: (r.sort_order as number) ?? 0,
    addressAccuracy: correctedAddressAccuracy((r.address_accuracy as AddressAccuracy | null | undefined) ?? undefined, (r.raw_address as string) ?? ''),
    coordinateAccuracy: coordinateAccuracy ?? undefined,
    locationVerified,
    pointKind: r.point_kind as NonNullable<Job['workLocations']>[number]['pointKind'],
    pointPrecision: (r.point_precision as string | null) ?? undefined,
    pointEvidence: (r.point_evidence as NonNullable<Job['workLocations']>[number]['pointEvidence']) ?? undefined,
    pointRevision: (r.point_revision as number | null) ?? undefined,
    matchedRecruitmentRegions: (r.matched_recruitment_regions as string[] | null | undefined) ?? undefined,
    geocodeStatus: (r.geocode_status as GeocodeStatus | null | undefined) ?? undefined,
    resolvedProvince: (r.resolved_province as string | null | undefined) ?? undefined,
    resolvedWards: (r.resolved_wards as string[] | null | undefined) ?? undefined,
    industrialPark: (r.industrial_park as string | null | undefined)?.trim() || undefined,
    shuttleRoute: (r.shuttle_route as string | null | undefined)?.trim() || undefined,
  }
}

export function rowToJob(r: Record<string, unknown>, workLocations?: Job['workLocations']): Job {
  const { description, source } = parseDescription((r.description as string) ?? '')
  const summary = usesAlbamonLayout(`sb-${r.id}`) ? recruitmentSummary({ ...r, description }) : undefined
  return ensureJobFields({
    id: `sb-${r.id}`,
    title: (r.title as string) ?? '',
    company: shownCompany(r.company as string | null, ...(workLocations ?? []).map((w) => w.rawAddress), r.location as string | null),
    // 2026-09-17 사용자 지시로 크롤러(classifier.py)가 알바몬 12개 대분류
    // 체계로 재분류하고 실제 DB 백필까지 완료함 — 프론트에서 별도 JS
    // 정규식(jobCategoryRules.ts)으로 다시 분류하던 방식은 이 검증된 값을
    // 매번 덮어써버려서 제거했다(DB 값을 그대로 신뢰).
    category: (r.category as Job['category']) ?? 'khac',
    subcategory: (r.subcategory as string) ?? undefined,
    occupationCode: (r.occupation_code as string | null | undefined) || undefined,
    occupationEvidence: (r.occupation_evidence as string | null | undefined) || undefined,
    ...jobRoleInfo({ description, occupationCode: (r.occupation_code as string | null | undefined) || undefined }),
    representativeImageId: (r.representative_image_id as string | null | undefined) || undefined,
    photoClass: r.photo_class ?? undefined,
    salary: (r.salary as string) ?? '',
    location: (r.location as string) ?? '',
    hours: (r.hours as string) ?? '',
    employerPhone: (r.employer_phone as string) ?? '',
    zalo: ((r.contact_zalo ?? r.zalo) as string | null | undefined)?.trim() || undefined,
    hasContact: typeof r.has_contact === 'boolean' ? r.has_contact : undefined,
    hasPhone: typeof r.has_phone === 'boolean' ? r.has_phone : undefined,
    applicationDeadline: (r.application_deadline as string) ?? '',
    urgent: (r.urgent as boolean) ?? false,
    description,
    source,
    postedAt: (r.posted_at as string) ?? new Date().toISOString().slice(0, 10),
    lat: (r.lat as number) ?? undefined,
    lng: (r.lng as number) ?? undefined,
    employerId: (r.employer_id as string) ?? undefined,
    // 공개 목록(fetchJobs())은 .eq('active', true)만 가져오므로 r.active가 항상
    // true고 admin_hidden select 자체가 없어 둘 다 undefined로 채워진다(기존
    // 동작 그대로) — fetchEmployerJobs()만 이 값을 실제로 채운다.
    active: (r.active as boolean | undefined) ?? undefined,
    adminHidden: (r.admin_hidden as boolean | undefined) ?? undefined,
    imageUrl: (r.image_url as string) ?? undefined,
    companyDomain: (r.company_domain as string | null) ?? undefined,
    images: (r.images as string[]) ?? undefined,
    workPeriod: (r.work_period as string) ?? undefined,
    shiftType: (r.shift_type as Job['shiftType']) ?? null,
    shuttleBus: (r.shuttle_bus as boolean | null | undefined) ?? null,
    dormitory: (r.dormitory as boolean | null | undefined) ?? null,
    mealProvided: (r.meal_provided as boolean | null | undefined) ?? null,
    immediateStart: (r.immediate_start as boolean | null | undefined) ?? null,
    recruitmentType: (r.recruitment_type as Job['recruitmentType']) ?? null,
    workSchedule: (r.work_schedule as Job['workSchedule']) ?? null,
    weekendWork: (r.weekend_work as boolean | null | undefined) ?? null,
    salaryPeriod: (r.salary_period as Job['salaryPeriod'] | null | undefined) ?? undefined,
    salaryBasis: (r.salary_basis as Job['salaryBasis'] | null | undefined) ?? undefined,
    salaryNote: (r.salary_note as string | null | undefined)?.trim() || undefined,
    employmentType: (r.employment_type as Job['employmentType'] | null | undefined) ?? undefined,
    employmentTypeExtra: (r.employment_type_extra as Job['employmentTypeExtra'] | null | undefined) ?? undefined,
    descriptionHtml: (r.description_html as string | null | undefined)?.trim() || undefined,
    rotatingShifts: (r.rotating_shifts as Job['rotatingShifts'] | null | undefined) ?? undefined,
    benefitTags: (r.benefit_tags as string[] | null | undefined)?.filter((t) => t?.trim()) ?? undefined,
    languageRequirement: summary?.languageRequirement ?? ((r.language_requirement as string | null | undefined)?.trim() || undefined),
    businessTrip: (r.business_trip as boolean | null | undefined) ?? undefined,
    requiredDocuments: summary?.requiredDocuments ?? ((r.required_documents as string | null | undefined)?.trim() || undefined),
    jobDuration: (r.job_duration as string) ?? undefined,
    genderRequirement: (r.gender_requirement as string) ?? undefined,
    ageRequirement: summary?.ageRequirement ?? (r.age_requirement as string) ?? undefined,
    workDays: (r.work_days as string) ?? undefined,
    education: (r.education as string) ?? undefined,
    preference: summary?.preference ?? (r.preference as string) ?? undefined,
    numHires: (r.num_hires as string) ?? undefined,
    companyVerified: (r.company_verified as boolean) ?? undefined,
    companyFoundedYear: (r.company_founded_year as number) ?? undefined,
    hireCount: (r.hire_count as number) ?? undefined,
    laborContractPledge: (r.labor_contract_pledge as boolean) ?? undefined,
    socialInsurancePledge: (r.social_insurance_pledge as boolean) ?? undefined,
    rawSalary: (r.salary as string)?.trim() || undefined,
    rawLocation: (r.location as string)?.trim() || undefined,
    rawEducation: (r.education as string)?.trim() || undefined,
    rawPreference: summary?.preference ?? ((r.preference as string)?.trim() || undefined),
    rawLat: typeof r.lat === 'number' && Number.isFinite(r.lat) ? (r.lat as number) : undefined,
    rawLng: typeof r.lng === 'number' && Number.isFinite(r.lng) ? (r.lng as number) : undefined,
    workLocations: workLocations && workLocations.length > 0 ? workLocations : undefined,
    recruitmentRegions: (r.recruitment_regions as string[] | null | undefined) ?? undefined,
  })
}

/**
 * fetchEmployerJobs()가 실제 Supabase 클라이언트 대신 테스트용 fake를
 * 주입받을 수 있도록 하는 최소 인터페이스 — supabase-js의 복잡한 제네릭과
 * 싸우지 않고, 이 파일이 실제로 쓰는 메서드 체인만 구조적으로 흉내낸다.
 */
export interface JobsQueryBuilder {
  range: (from: number, to: number) => JobsQueryBuilder
  select: (columns: string) => JobsQueryBuilder
  eq: (column: string, value: unknown) => JobsQueryBuilder
  in: (column: string, values: unknown[]) => JobsQueryBuilder
  order: (column: string, opts?: { ascending?: boolean }) => JobsQueryBuilder
  then: <T>(
    resolve: (result: { data: Record<string, unknown>[] | null; error: unknown }) => T,
  ) => Promise<T> | T
}
export interface JobsQueryClient {
  from: (table: string) => JobsQueryBuilder
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
}

/** 연락처·원문 설명 칸은 표에서 직접 읽지 못한다(대표 2026-12-22, 가입만 하면 읽던 길 차단). 기업 본인 공고·관리자만 DB 함수로 받아 붙인다. */
export async function withPrivateFields<T extends Record<string, unknown>>(client: Pick<JobsQueryClient, 'rpc'>, rows: T[]): Promise<T[]> {
  const byId = new Map<number, Record<string, unknown>>()
  for (let i = 0; i < rows.length; i += 1000) {
    const { data, error } = await client.rpc('job_private_fields', { p_ids: rows.slice(i, i + 1000).map((r) => Number(r.id)) })
    if (error) throw error
    for (const f of (data ?? []) as Record<string, unknown>[]) byId.set(Number(f.id), f)
  }
  return rows.map((r) => { const f = byId.get(Number(r.id)); return f ? { ...r, ...f, id: r.id } : r })
}

export const EMPLOYER_JOBS_SELECT_COLUMNS =
  'id,title,company,category,subcategory,occupation_code,occupation_evidence,salary,location,hours,employer_id,application_deadline,urgent,posted_at,lat,lng,active,admin_hidden,created_at,image_url,company_domain,source,work_period,job_duration,gender_requirement,age_requirement,age_min,age_max,work_days,education,preference,num_hires,company_verified,company_founded_year,hire_count,labor_contract_pledge,social_insurance_pledge,images,recruitment_regions,shift_type,shuttle_bus,dormitory,meal_provided,immediate_start,recruitment_type,work_schedule,weekend_work,salary_basis,salary_note,employment_type,employment_type_extra,rotating_shifts,benefit_tags,required_documents,salary_period,language_requirement,business_trip,representative_image_id,photo_class'
export const JOB_WORK_LOCATIONS_SELECT_COLUMNS =
  'id,job_id,raw_address,normalized_address,lat,lng,sort_order,address_accuracy,coordinate_accuracy,location_verified,point_kind,point_precision,point_evidence,point_revision,matched_recruitment_regions,geocode_status,resolved_province,resolved_wards,industrial_park,shuttle_route'

/**
 * 공개 상세페이지(JobDetail)의 "신뢰 정보" 카드에 쓰는 기업 등록 공고 수 —
 * fetchEmployerJobs()와 달리 본인 소유가 아닌 누구나 볼 수 있어야 하므로
 * 공개 목록과 동일한 .eq('active', true) 필터를 걸고, 행 전체가 아니라
 * count만 가져온다(head:true — 응답 바디 없이 헤더의 count만). 단순 단건
 * 조회라 fetchEmployerJobs()의 테스트용 주입 인터페이스(JobsQueryBuilder)는
 * 쓰지 않고 실제 supabase 클라이언트를 바로 쓴다 — count/head 옵션은 그
 * 인터페이스가 흉내내는 select(columns) 체인 모양과 맞지 않는다.
 */
export async function fetchEmployerJobCount(employerId: string): Promise<number> {
  if (!employerId) return 0
  const { count, error } = await supabase
    .from('local_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('employer_id', employerId)
    .eq('active', true)
  if (error) return 0
  return count ?? 0
}

/**
 * 로그인한 기업 자신의 공고를 employer_id=auth.uid() 기준으로 직접 조회한다 —
 * 공개(.eq('active', true)) 목록에서 필터링하지 않는다.
 *
 * 2026-09-04 사용자 지시("EmployerDashboard가 공개 공고 목록을 가져온 뒤
 * 필터링하는 구조를 제거하고, 로그인한 기업의 employer_id=auth.uid() 공고를
 * 별도로 조회하도록 수정"): 기존 EmployerDashboard.tsx는 useJobs()의 공개
 * (active=true) 목록에서 employerId만 걸러냈다 — RLS(migration 0019)가
 * "본인 소유는 active/admin_hidden 무관하게 조회 가능"을 이미 허용해도, 이
 * 프론트 쿼리 자체가 애초에 그런 공고를 서버에 요청조차 안 해서 화면엔
 * 여전히 안 보였다. 이 함수는 공개 필터 없이 employer_id로만 조회해 그
 * 문제를 없앤다 — 실제 접근 제어는 RLS가 하므로(다른 기업 소유는 이 쿼리로도
 * 절대 안 돌아옴, migration 0019 실측 검증됨), 여기서 active/admin_hidden으로
 * 결과를 다시 좁히지 않는다 — 오히려 그 값을 그대로 Job.active/adminHidden에
 * 실어서 화면이 상태를 구분해 보여줄 수 있게 한다.
 */
export async function fetchEmployerJobs(
  employerId: string,
  client: JobsQueryClient = supabase as unknown as JobsQueryClient,
): Promise<Job[]> {
  if (!employerId) return []
  // 2026-09-15 사용자 지시로 수정: 이 쿼리의 error를 확인하지 않아 조회
  // 실패가 "공고 0건"과 똑같이 보였다(EmployerDashboard가 빈 목록으로
  // 렌더링) — 실패 시 예외를 던져 호출자가 "공고 없음"과 "불러오기 실패"를
  // 구분하게 한다. Canonical source read failures also propagate; partial pins are not a successful load.
  const { data, error } = await client
    .from('local_jobs')
    .select(EMPLOYER_JOBS_SELECT_COLUMNS)
    .eq('employer_id', employerId)
    .order('posted_at', { ascending: false })
    .order('id', { ascending: false })
  if (error) throw error
  const rows = await withPrivateFields(client, (data ?? []) as Record<string, unknown>[])
  if (rows.length === 0) return []

  const jobIds = rows.map((r) => r.id as number)
  const locationsByJobId = await fetchCanonicalLocations(jobIds, client)
  return rows.map((r) => rowToJob(r, locationsByJobId.get(r.id as number)))
}


/** Fetch every canonical source row with stable ordering and bounded URL length. */
export async function fetchCanonicalLocations(jobIds: number[], client: JobsQueryClient): Promise<Map<number, NonNullable<Job['workLocations']>>> {
  const byJob = new Map<number, NonNullable<Job['workLocations']>>()
  const pageSize = 1000
  for (let offset = 0; offset < jobIds.length; offset += 100) {
    for (let page = 0; ; page++) {
      const { data, error } = await client.from('job_work_locations')
        .select(JOB_WORK_LOCATIONS_SELECT_COLUMNS).in('job_id', jobIds.slice(offset, offset + 100))
        .order('job_id', {ascending:true}).order('sort_order', {ascending:true}).order('id', {ascending:true})
        .range(page * pageSize, (page + 1) * pageSize - 1)
      if (error) throw error
      for (const row of data ?? []) {
        const id = row.job_id as number
        const locations = byJob.get(id) ?? []
        locations.push(rowToWorkLocation(row))
        byJob.set(id, locations)
      }
      if ((data ?? []).length < pageSize) break
    }
  }
  return byJob
}

/** Candidate records are review evidence only. Canonical rows already contain approvals. */
export function applyLocationApprovals(jobs: Job[], _approvals: Record<string, unknown>[]): Job[] {
  return jobs
}
