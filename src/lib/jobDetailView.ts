import type { Job } from '../types/job'
import { mealLabel } from './mealBenefit'
import { NO_COMPANY } from './industrialPark'
import { JOB_SECTIONS, type JobSection } from '../data/jobSchema'

/** 상세 화면 구역(순서·키는 jobSchema.ts가 정본) — 탭 라벨·앵커 id. 탭은 내용을 숨기지 않고 스크롤 이동만 한다. */
export const JOB_SECTION_LABELS: Record<JobSection, string> = {
  conditions: 'Điều kiện làm việc',
  recruit: 'Điều kiện tuyển dụng',
  location: 'Khu vực làm việc',
  description: 'Mô tả công việc',
  company: 'Thông tin công ty',
}
export const jobSectionId = (s: JobSection) => `jd-sec-${s}`
export const JOB_SECTION_ORDER: readonly JobSection[] = JOB_SECTIONS

/** 오늘 날짜(YYYY-MM-DD) — 서버(UTC)와 브라우저가 같은 값을 쓰도록 베트남 시간 고정. */
export function todayVn(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now)
}

/** 모집 중인가 — 마감일 없음(상시)이거나 마감일이 오늘(베트남 시간) 이후. 마감 당일은 열려 있다(알림 RPC·검사표 publishDecision·마감 크론과 같은 기준). 공개 조회와 목록 화면이 이 한 곳을 쓴다. */
export function isJobOpen(deadline: string | null | undefined, today: string = todayVn()): boolean {
  return !deadline || String(deadline).slice(0, 10) >= today
}

/** 다음 베트남 자정까지 남은 밀리초(베트남은 서머타임 없음, +07:00 고정). 페이지를 열어 둔 채 날짜가 바뀌는 순간에 목록을 다시 거르는 타이머가 쓴다. */
export function msUntilNextVnMidnight(now: Date = new Date()): number {
  return Date.parse(`${todayVn(now)}T00:00:00+07:00`) + 86400000 - now.getTime()
}

/** 모집 중인 공고만 남긴다 — 공개 조회(fetchJobsData)와 열려 있는 화면(JobsContext)이 같은 이 함수를 쓴다. */
export function filterOpenJobs<T extends { applicationDeadline?: string | null }>(jobs: T[], today: string = todayVn()): T[] {
  return jobs.filter((job) => isJobOpen(job.applicationDeadline, today))
}

export type DeadlineBadge = { label: string; tone: 'soon' | 'normal' | 'expired' } | null

/** D-day 배지. 마감일 없음(상시 모집)은 배지 없음. 3일 이내=soon. */
export function deadlineBadge(iso: string | null | undefined, today: string = todayVn()): DeadlineBadge {
  if (!iso) return null
  const end = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
  const now = Date.parse(`${today}T00:00:00Z`)
  if (Number.isNaN(end) || Number.isNaN(now)) return null
  const days = Math.round((end - now) / 86400000)
  if (days < 0) return { label: 'Đã hết hạn', tone: 'expired' }
  if (days === 0) return { label: 'Hết hạn hôm nay', tone: 'soon' }
  return { label: `D-${days}`, tone: days <= 3 ? 'soon' : 'normal' }
}

export const SALARY_BASIS_LABEL = { base: 'Lương cơ bản', total_with_overtime: 'Tổng thu nhập (đã gồm tăng ca)' } as const
/** 급여 형태 배지 — month/day/hour만(other·없음은 배지 없음, 추정 금지). */
export const SALARY_PERIOD_LABEL = { month: 'Lương tháng', day: 'Lương ngày', hour: 'Lương giờ' } as const
export function salaryPeriodLabel(p: Job['salaryPeriod'] | null | undefined): string | undefined {
  return p === 'month' || p === 'day' || p === 'hour' ? SALARY_PERIOD_LABEL[p] : undefined
}

export const EMPLOYMENT_TYPE_LABEL = { full_time: 'Toàn thời gian', seasonal: 'Thời vụ', part_time: 'Bán thời gian' } as const
/** 추가 고용형태 이름(등록 화면 단추와 같은 글자, 2026-11-08) */
export const EMPLOYMENT_TYPE_EXTRA_LABEL = { contract: 'Hợp đồng', internship: 'Thực tập', collaborator: 'Cộng tác viên' } as const

/** 상단 탭(알바몬식 3개). Điều kiện 탭이 근무조건·모집조건·근무지역을 묶는다. 구역 키·순서는 jobSchema(JOB_SECTIONS)가 정본. */
export type JobTabKey = 'conditions' | 'description' | 'company'
export const JOB_TABS: readonly { key: JobTabKey; label: string; sections: readonly JobSection[] }[] = [
  { key: 'conditions', label: 'Điều kiện', sections: ['conditions', 'recruit', 'location'] },
  { key: 'description', label: 'Mô tả công việc', sections: ['description'] },
  { key: 'company', label: 'Thông tin công ty', sections: ['company'] },
]
export const tabOfSection = (s: JobSection): JobTabKey => JOB_TABS.find((t) => t.sections.includes(s))!.key

const WEEKLY_PAY_RE = /(\/|trên|mỗi|theo)\s*tuần|lương\s+tuần|(hàng|hằng|mỗi)\s+tuần/i

/** 헤더 태그 — 지원 결정에 직결되는 것만(통근버스·기숙사·식사·즉시출근·주급). 값이 true/확인된 것만, 추정 금지.
 *  BHXH·상여·여행 등은 근무조건의 "Phúc lợi" 행(benefitList)으로. */
export function jobTags(job: Job): string[] {
  const tags: string[] = []
  if (job.shuttleBus === true) tags.push('Xe đưa đón')
  if (job.dormitory === true) tags.push('Ký túc xá')
  if (job.mealProvided === true) tags.push(mealLabel(job.description, 'Bao ăn'))
  if (job.immediateStart === true) tags.push('Đi làm ngay')
  if (job.rawSalary && WEEKLY_PAY_RE.test(job.rawSalary)) tags.push('Lương tuần')
  return tags
}

/** 근무조건 "Phúc lợi" 행 — BHXH 서약 + 원문에서 뽑은 복리후생. 헤더 태그와 겹치는 항목은 제외. */
export function benefitList(job: Job): string[] {
  const header = new Set(jobTags(job))
  const out: string[] = []
  if (job.socialInsurancePledge && !(job.benefitTags ?? []).some((t) => /bhxh/i.test(t))) out.push('BHXH')
  for (const t of job.benefitTags ?? []) if (!header.has(t) && !out.includes(t)) out.push(t)
  return out
}

/** 공단(KCN/KCX/CCN) 수준 주소 텍스트 — 건물·매장 단위가 아니라 공단 단위까지만 있는 근무지. */
export function isKcnLevelText(text: string | null | undefined): boolean {
  return !!text && /(?:^|[^\p{L}])(?:kcn|kcx|ccn)(?![\p{L}])|khu công nghiệp|khu chế xuất|cụm công nghiệp/iu.test(text.normalize('NFC'))
}

const SHIFT_LABEL = { day: 'Ca ngày', night: 'Ca đêm', rotating: 'Ca xoay', other: 'Ca khác' } as const

export function shiftLabel(job: Job): string | undefined {
  if (!job.shiftType) return undefined
  if (job.shiftType === 'rotating' && job.rotatingShifts) return `Ca xoay (${job.rotatingShifts} ca)`
  return SHIFT_LABEL[job.shiftType]
}

export function weekendLabel(v: boolean | null | undefined): string | undefined {
  return v === true ? 'Có làm cuối tuần' : v === false ? 'Không làm cuối tuần' : undefined
}

/** 연락 수단 — 전화·Zalo가 하나도 없으면 하단 바는 Gọi/Zalo를 그리지 않는다. */
export function contactOf(job: Pick<Job, 'employerPhone' | 'zalo'>): { phone?: string; zalo?: string } {
  const phone = job.employerPhone?.trim() || undefined
  const zalo = job.zalo?.trim() || phone
  return { phone, zalo }
}

/** 그릴 연락 버튼 종류 — 공개 공고는 번호 없이 가능 여부(hasPhone·hasContact)로 정한다(대표 2026-12-22). 판정은 contactOf와 같다(Zalo가 없으면 전화로). */
export function contactKindsOf(job: Partial<Pick<Job, 'employerPhone' | 'zalo' | 'hasPhone' | 'hasContact'>>): { phone: boolean; zalo: boolean } {
  const phone = !!job.employerPhone?.trim() || job.hasPhone === true
  return { phone, zalo: phone || !!job.zalo?.trim() || job.hasContact === true }
}

/** 수집 출처가 회사명 대신 넣는 자리표시자("Nhà tuyển dụng Facebook" 등) — 같은 이름이어도 같은 회사가 아니다. */
export function isGenericCompanyName(name: string | null | undefined): boolean {
  const n = (name ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  return !n || n === NO_COMPANY.toLowerCase() || /^nhà tuyển dụng( facebook| ẩn danh)?$/.test(n) || n === 'facebook' || n === 'ẩn danh'
    || /^nhà máy tại (kcn|ccn) /.test(n)   // 회사 이름이 원문에 없는 공단 공장 공고를 부르는 말(industrialPark.shownCompany) — 같은 말이어도 같은 회사가 아니다
}
