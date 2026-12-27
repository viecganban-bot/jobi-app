import type { Job, JobCategory } from '../types/job'
import { jobMatchesRegion, type JobRegionId } from '../data/jobRegions'
import { normalizeViText } from './jobCoords'
import { kvLocal } from './kvStore'
import { emitEvent } from './eventBus'
import { parseExplicitHourlyRange } from './salaryParse'
// 급여 해석은 salaryParse.ts 한 곳(#1171). 예전 경로로 가져오는 곳(scripts/ocr/salary-fill.mjs 등)을 위해 그대로 다시 내보낸다.
export { parseSalaryInfo, parseSalaryRange, parseExplicitHourlyRange, salaryTierLabel, groupJobsForSalarySort } from './salaryParse'
export type { SalaryRange, SalaryCurrency, SalaryPeriod, SalaryInfo, SalaryTierGroup, SalaryTierResult } from './salaryParse'

export type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'weekend' | 'flexible'

export const TIME_SLOT_LABELS: Record<TimeSlot, string> = {
  morning: 'Buổi sáng',
  afternoon: 'Buổi chiều',
  evening: 'Buổi tối',
  weekend: 'Cuối tuần',
  flexible: 'Linh hoạt',
}

export const ALL_TIME_SLOTS: TimeSlot[] = [
  'morning',
  'afternoon',
  'evening',
  'weekend',
  'flexible',
]

export type WorkDaysPref = 'any' | 'weekday' | 'weekend'
export type WorkPeriodPref = 'any' | 'long' | 'short'

export const WORK_DAYS_LABELS: Record<WorkDaysPref, string> = {
  any: 'Không yêu cầu',
  weekday: 'Ngày thường (T2–T6)',
  weekend: 'Cuối tuần',
}

export const WORK_PERIOD_LABELS: Record<WorkPeriodPref, string> = {
  any: 'Không yêu cầu',
  long: 'Dài hạn',
  short: 'Ngắn hạn',
}

export interface RecommendPrefs {
  regionId: string        // JobRegionId or '' = any
  minHourlySalary: number // 0 = no min
  timeSlots: TimeSlot[]
  categories: JobCategory[]
  /** `${category}:${subId}` 복합키 — subcategory id는 대분류마다 겹칠 수
   *  있어(UrgentJobsPage.tsx의 selectedSubcategoryKeys와 동일 이유) 이 형식
   *  으로 저장한다. */
  subcategories: string[]
  workDays: WorkDaysPref
  workPeriod: WorkPeriodPref
}

export interface JobMatch {
  job: Job
  score: number    // 0–100
  reasons: string[]
}

const KEY = 'vgb_recommend_prefs'

const EMPTY: RecommendPrefs = {
  regionId: '',
  minHourlySalary: 0,
  timeSlots: [],
  categories: [],
  subcategories: [],
  workDays: 'any',
  workPeriod: 'any',
}

export function loadPrefs(): RecommendPrefs {
  try {
    const raw = kvLocal.get(KEY)
    if (!raw) return { ...EMPTY }
    return { ...EMPTY, ...JSON.parse(raw) }
  } catch {
    return { ...EMPTY }
  }
}

export function savePrefs(prefs: RecommendPrefs): void {
  kvLocal.set(KEY, JSON.stringify(prefs))
  emitEvent('recommend-prefs')
}

export function hasPrefs(p: RecommendPrefs): boolean {
  return !!(
    p.regionId || p.minHourlySalary > 0 || p.timeSlots.length || p.categories.length ||
    p.subcategories.length || p.workDays !== 'any' || p.workPeriod !== 'any'
  )
}

// ---------------------------------------------------------------------------
// Time-slot detection — classify a job's `hours` string
// ---------------------------------------------------------------------------
function detectJobSlots(hours: string): Set<TimeSlot> {
  const h = normalizeViText(hours || '')
  const s = new Set<TimeSlot>()

  if (/(sang|buoi sang|ca sang|\b[678]:00)/.test(h)) s.add('morning')
  if (/(chieu|buoi chieu|ca chieu|1[234]:00)/.test(h)) s.add('afternoon')
  if (/(toi|buoi toi|ca toi|1[89]:00|20:00|21:00)/.test(h)) s.add('evening')
  if (/(cuoi tuan|thu 7|thu bay|chu nhat|\bt7\b|\bcn\b)/.test(h)) s.add('weekend')
  if (/(linh hoat|theo lich|theo ca|xoay ca|\d+.*gio\/ngay|theo don)/.test(h)) s.add('flexible')

  // "ca ngay" covers morning + afternoon
  if (h.includes('ca ngay')) {
    s.add('morning')
    s.add('afternoon')
  }

  // If nothing matched but there IS an hours string → treat as flexible
  if (s.size === 0 && hours.trim()) s.add('flexible')

  return s
}

// ---------------------------------------------------------------------------
// Work-days / work-period detection — classify a job's `workDays`/`workPeriod`
// free-text field. Trả về undefined khi không xác định được (văn bản không rõ
// ràng) — trường hợp này KHÔNG được tính là khớp, chỉ đơn giản là không có tín
// hiệu (tránh coi dữ liệu không xác định là "khớp điều kiện").
// ---------------------------------------------------------------------------
function detectWorkDaysCategory(workDays: string): 'weekday' | 'weekend' | 'both' | undefined {
  const d = normalizeViText(workDays || '')
  if (!d) return undefined
  const hasWeekend = /(cuoi tuan|thu 7|thu bay|chu nhat|\bt7\b|\bcn\b)/.test(d)
  const hasWeekday = /(t2\s*-\s*t6|thu 2.*thu 6|ngay thuong|tu thu 2|thu hai.*thu sau)/.test(d)
  const hasAllDays = /(tat ca cac ngay|ca tuan|7 ngay|các ngày trong tuần|xoay ca)/.test(d)
  if (hasAllDays || (hasWeekday && hasWeekend)) return 'both'
  if (hasWeekday) return 'weekday'
  if (hasWeekend) return 'weekend'
  return undefined
}

function detectWorkPeriodCategory(workPeriod: string): 'long' | 'short' | undefined {
  const p = normalizeViText(workPeriod || '')
  if (!p) return undefined
  if (/(dai han|lau dai|toan thoi gian|khong thoi han|on dinh|full.?time)/.test(p)) return 'long'
  if (/(ngan han|thoi vu|1 thang|2 thang|3 thang|theo mua|part.?time|thoi gian ngan)/.test(p)) return 'short'
  return undefined
}

// ---------------------------------------------------------------------------
// Core scoring — returns 0-100
// Weights: region 30 | salary 25 | time slot 15 | category 10 | work days 10 |
// work period 10
// ---------------------------------------------------------------------------
export function scoreJob(job: Job, prefs: RecommendPrefs): JobMatch {
  let score = 0
  const reasons: string[] = []

  // Region (30 pts)
  if (prefs.regionId) {
    if (jobMatchesRegion(job.location, prefs.regionId as JobRegionId, job.workLocations)) {
      score += 30
      reasons.push('Đúng khu vực')
    }
    // no match → 0 pts (region is a hard signal)
  } else {
    score += 15 // baseline: no preference
  }

  // Salary (25 pts) — 2026-09-14: 희망 시급 조건은 공고에 시급이 명시된
  // 경우에만 비교한다(parseExplicitHourlyRange). 월급/일급/협의 등 근거 없는
  // 공고는 "충족"도 "근접"도 표시하지 않는다(비교할 근거가 없으므로 가점 0) —
  // 이 저장소 공개 공고는 대부분 "N - M triệu" 월급 표기라 이 조건에서 대부분
  // 0점을 받는 것이 의도된 동작이다(허위로 "충족"을 표시하는 것보다 낫다).
  // 범위가 있는 공고는 범위의 평균/최댓값만으로 "확실히 충족"을 판정하지
  // 않는다 — 범위 최솟값이 희망 시급 이상일 때만 확실한 충족으로 본다.
  if (prefs.minHourlySalary > 0) {
    const hourlyRange = parseExplicitHourlyRange(job.salary)
    if (hourlyRange) {
      if (hourlyRange.min >= prefs.minHourlySalary) {
        score += 25
        reasons.push('Lương phù hợp')
      } else if (hourlyRange.max >= prefs.minHourlySalary * 0.8) {
        // 범위가 희망 시급에 걸쳐 있거나(max >= 희망 시급이지만 min 미만이라
        // 확실하지 않음) 근접한 경우 — "확실히 충족"이 아니라 "근접/가능성"만
        // 알린다.
        score += 12
        reasons.push('Lương gần mức yêu cầu')
      }
    }
    // hourlyRange가 없으면(월급/일급/협의 등) 비교 근거가 없으므로 가점 없음.
  } else {
    score += 12 // baseline
  }

  // Time slot (15 pts)
  if (prefs.timeSlots.length > 0) {
    const jobSlots = detectJobSlots(job.hours ?? '')
    const matched = prefs.timeSlots.filter((ts) => jobSlots.has(ts))
    if (matched.length > 0) {
      score += 15
      reasons.push(matched.map((ts) => TIME_SLOT_LABELS[ts]).join(' · '))
    } else if (jobSlots.has('flexible')) {
      score += 8
      reasons.push('Ca linh hoạt')
    }
  } else {
    score += 8 // baseline
  }

  // Category (10 pts) + phân loại chi tiết (5 pts thêm nếu khớp)
  if (prefs.categories.length > 0) {
    if (prefs.categories.includes(job.category)) {
      score += 10
      reasons.push('Ngành phù hợp')
      if (
        prefs.subcategories.length > 0 &&
        job.subcategory &&
        prefs.subcategories.includes(`${job.category}:${job.subcategory}`)
      ) {
        score += 5
        reasons.push('Phân loại chi tiết phù hợp')
      }
    }
  } else {
    score += 5 // baseline
  }

  // Work days (10 pts) — chỉ cộng điểm khi văn bản job.workDays xác định rõ
  // ràng khớp với lựa chọn; không xác định được thì không tính là khớp.
  if (prefs.workDays !== 'any') {
    const jobDays = detectWorkDaysCategory(job.workDays ?? '')
    if (jobDays === 'both' || jobDays === prefs.workDays) {
      score += 10
      reasons.push(WORK_DAYS_LABELS[prefs.workDays])
    }
  } else {
    score += 5 // baseline
  }

  // Work period (10 pts) — tương tự, chỉ khớp khi xác định được rõ ràng.
  if (prefs.workPeriod !== 'any') {
    const jobPeriod = detectWorkPeriodCategory(job.workPeriod ?? '')
    if (jobPeriod === prefs.workPeriod) {
      score += 10
      reasons.push(WORK_PERIOD_LABELS[prefs.workPeriod])
    }
  } else {
    score += 5 // baseline
  }

  if (job.urgent) reasons.push('Tuyển gấp')

  return { job, score, reasons }
}

export function matchJobs(jobs: Job[], prefs: RecommendPrefs): JobMatch[] {
  if (!hasPrefs(prefs)) return []
  // Khu vực là bộ lọc cứng khi người dùng đã chọn — không được trộn công việc
  // ngoài khu vực đã chọn vào kết quả chỉ vì điểm số ở các tiêu chí khác cao
  // hơn ngưỡng (scoreJob() vẫn cộng điểm baseline cho khu vực không khớp, nhưng
  // ở đây phải loại hẳn trước khi xét ngưỡng điểm).
  const candidates = prefs.regionId
    ? jobs.filter((j) => jobMatchesRegion(j.location, prefs.regionId as JobRegionId, j.workLocations))
    : jobs
  return candidates
    .map((j) => scoreJob(j, prefs))
    .filter((m) => m.score >= 40)
    .sort((a, b) => b.score - a.score)
}
