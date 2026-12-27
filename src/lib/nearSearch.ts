// 메인 "내 주변 일자리"의 정렬과, "전체 보기"로 전체 목록(/viec-lam/tim-kiem)에 넘기는 위치·검색 조건(대표 2026-12-23).
// 내 위치(GPS)·지도에서 찍은 점·지도 화면 범위는 주소에 넣지 않고 그 창의 기억(mapVisit)으로만 넘긴다(대표 2026-12-22·12-25). 주소에는 지역 이름·반경·조건만.
import { calcDistanceKm, findRegionCenter } from './jobCoords'
import { formatSearchRadius } from './homeMapSearch'
import { DEFAULT_FILTERS, EXTRA_CONDITION_GROUPS, formatSalaryOption, type ExtraConditionKey, type HomeMapFilterState, type MapJobPoint } from './homeMapFilters'
import { isNewJob, type FirstPublished } from './firstPublished'
import { mapSearch, type MapBounds, type MapEntry } from './mapR1'
import { mapRegionLabel, type MapOrigin } from './mapOrigin'
import { PAY_LABELS } from './mainJobCards'
import { groupJobsForSalarySort, salaryTierLabel } from './salaryParse'
import type { Job } from '../types/job'

export type NearSort = 'distance' | 'salary' | 'newest'
export interface NearGroup { label?: string; entries: MapEntry[] }

const distanceTo = (origin: MapJobPoint) => (e: MapEntry) => e.point ? calcDistanceKm(origin.lat, origin.lng, e.point.lat, e.point.lng) : Number.POSITIVE_INFINITY

/** 급여순은 월급·시급 등을 서로 환산하지 않고 지급 단위별로 나눠 비교한다(groupJobsForSalarySort). 유료 여부는 순서에 쓰지 않는다. */
export function sortNear(entries: MapEntry[], by: NearSort, origin: MapJobPoint, published: FirstPublished): NearGroup[] {
  if (by === 'distance') {
    const d = distanceTo(origin)
    return [{ entries: [...entries].sort((a, b) => d(a) - d(b)) }]
  }
  if (by === 'newest') {
    const at = (e: MapEntry) => published.get(e.job.id) ?? e.job.postedAt ?? ''
    return [{ entries: [...entries].sort((a, b) => at(b).localeCompare(at(a))) }]
  }
  const byId = new Map(entries.map(e => [e.job.id, e]))
  const pick = (jobs: Job[]) => jobs.map(job => byId.get(job.id)!)
  const { groups, unpriced } = groupJobsForSalarySort(entries.map(e => e.job))
  const label = (g: typeof groups[number]) => g.currency === 'VND' && (g.period === 'hour' || g.period === 'day' || g.period === 'month') ? PAY_LABELS[g.period] : salaryTierLabel(g)
  return [...groups.map(g => ({ label: label(g), entries: pick(g.jobs) })), ...(unpriced.length ? [{ label: 'Xem chi tiết lương trong tin', entries: pick(unpriced) }] : [])]
}

/** '350 m' · '1,2 km' */
export function formatDistance(km: number): string {
  return km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${(Math.round(km * 10) / 10).toString().replace('.', ',')} km`
}

const BAND_EDGES = [1, 2, 3, 5, 10, 20, 50]
/** 가까운 순 목록의 거리 구간(대표 2026-12-25). 마지막 구간은 고른 반경에서 끝난다(반경 8km면 5~8). from 0 = 1km 안, to null = 그보다 먼 곳 */
export function distanceBand(km: number, radiusKm: number | null): { from: number; to: number | null } {
  const i = BAND_EDGES.findIndex(edge => km <= edge)
  const from = i === 0 ? 0 : i < 0 ? BAND_EDGES[BAND_EDGES.length - 1] : BAND_EDGES[i - 1]
  const edge = i < 0 ? null : BAND_EDGES[i]
  return { from, to: radiusKm !== null && radiusKm > from && (edge === null || radiusKm < edge) ? radiusKm : edge }
}

/** scope: radius = 반경 안 · map = 지도 화면 안 · all = 위치 제한 없음 */
export interface NearQuery { scope: 'radius' | 'map' | 'all'; region: string | null; filters: HomeMapFilterState; newOnly: boolean; /** 가까운 순 */ byDistance: boolean }

const EXTRA_ITEMS = EXTRA_CONDITION_GROUPS.flatMap(g => g.items)
const EXTRA_KEYS = new Set<string>(EXTRA_ITEMS.map(i => i.key))
const WORK_TYPES = ['full_time', 'part_time', 'seasonal'] as const
const MODES = ['daily_hourly', 'negotiable'] as const
export const NEAR_KEYS = ['near', 'r', 'tu', 'min', 'max', 'type', 'mode', 'extra', 'occ', 'moi', 'gan'] as const

export function writeNear(params: URLSearchParams, q: NearQuery): void {
  const f = q.filters
  params.set('near', q.scope)
  if (q.scope === 'radius') params.set('r', String(f.radiusKm))
  if (q.scope === 'radius' && q.region) params.set('tu', q.region)
  if (f.minSalary !== null) params.set('min', String(f.minSalary))
  if (f.maxSalary != null) params.set('max', String(f.maxSalary))
  if (f.workType) params.set('type', f.workType)
  if (f.salaryMode) params.set('mode', f.salaryMode)
  if (f.extras.length) params.set('extra', f.extras.join(','))
  if (f.occupationGroups?.length) params.set('occ', f.occupationGroups.join(','))
  if (q.newOnly) params.set('moi', '1')
  if (q.byDistance) params.set('gan', '1')
}

export function parseNear(search: string): NearQuery | null {
  const p = new URLSearchParams(search)
  const scope = p.get('near')
  if (scope !== 'radius' && scope !== 'map' && scope !== 'all') return null
  const num = (key: string) => { const n = Number(p.get(key)); return p.get(key) && Number.isFinite(n) && n > 0 ? n : null }
  return {
    scope, region: mapRegionLabel(p.get('tu')), newOnly: p.get('moi') === '1', byDistance: p.get('gan') === '1',
    filters: {
      ...DEFAULT_FILTERS, radiusKm: num('r') ?? DEFAULT_FILTERS.radiusKm, minSalary: num('min'), maxSalary: num('max'),
      workType: WORK_TYPES.find(v => v === p.get('type')) ?? null, salaryMode: MODES.find(v => v === p.get('mode')),
      extras: (p.get('extra') ?? '').split(',').filter((k): k is ExtraConditionKey => EXTRA_KEYS.has(k)),
      occupationGroups: (p.get('occ') ?? '').split(',').filter(c => /^\d{1,5}$/.test(c)),
    },
  }
}

export interface NearResult { entries: MapEntry[]; origin: MapJobPoint | null; /** 새로고침 등으로 메모리의 위치가 사라져 위치 제한 없이 보여 주는 중 */ lost: boolean }

/** 전체 목록 화면이 메인과 같은 함수(mapSearch)로 같은 조건을 다시 건다 — 건수가 메인과 같다. */
export function applyNear(jobs: Job[], q: NearQuery, memory: { origin: MapOrigin | null; bounds: MapBounds | null }, published: FirstPublished, now?: Date): NearResult {
  const origin = q.scope !== 'radius' ? null : q.region ? findRegionCenter(q.region) ?? null : memory.origin?.point ?? null
  const lost = (q.scope === 'radius' && !origin) || (q.scope === 'map' && !memory.bounds)
  const r = mapSearch(jobs, q.filters, origin, origin ? q.filters.radiusKm : null, memory.bounds, {})
  const entries = origin ? r.radiusJobs : q.scope === 'map' && !lost ? r.visibleEntries : r.entries
  return { entries: q.newOnly ? entries.filter(e => isNewJob(e.job.id, published, now)) : entries, origin, lost }
}

const WORK_LABELS = { full_time: 'Toàn thời gian', part_time: 'Bán thời gian', seasonal: 'Thời vụ' } as const

/** 전체 목록 위에 보이는 조건 칩과, 그 조건 하나를 뺀 나머지 조건 */
export function nearConditions(q: NearQuery): { key: string; label: string; without: NearQuery }[] {
  const f = q.filters
  const drop = (filters: Partial<HomeMapFilterState>): NearQuery => ({ ...q, filters: { ...f, ...filters } })
  const out: { key: string; label: string; without: NearQuery }[] = []
  if (q.scope === 'radius') out.push({ key: 'radius', label: `${q.region ?? 'Vị trí đã chọn'} · ${formatSearchRadius(f.radiusKm)}`, without: { ...q, scope: 'all', region: null, byDistance: false } })
  if (q.scope === 'map') out.push({ key: 'map', label: 'Trong khung bản đồ', without: { ...q, scope: 'all' } })
  if (q.newOnly) out.push({ key: 'new', label: 'Mới trong 7 ngày', without: { ...q, newOnly: false } })
  if (f.minSalary !== null) out.push({ key: 'min', label: `Lương tối thiểu ${formatSalaryOption(f.minSalary).replace('+', '')}`, without: drop({ minSalary: null }) })
  if (f.maxSalary != null) out.push({ key: 'max', label: `Lương tối đa ${formatSalaryOption(f.maxSalary).replace('+', '')}`, without: drop({ maxSalary: null }) })
  if (f.salaryMode) out.push({ key: 'mode', label: f.salaryMode === 'negotiable' ? 'Lương thỏa thuận' : 'Lương theo ngày / giờ', without: drop({ salaryMode: undefined }) })
  if (f.workType) out.push({ key: 'type', label: WORK_LABELS[f.workType], without: drop({ workType: null }) })
  for (const item of EXTRA_ITEMS) if (f.extras.includes(item.key)) out.push({ key: item.key, label: item.label, without: drop({ extras: f.extras.filter(k => k !== item.key) }) })
  if (f.occupationGroups?.length) out.push({ key: 'occ', label: 'Ngành nghề đã chọn', without: drop({ occupationGroups: [] }) })
  return out
}
