import { applyNear, distanceBand, formatDistance, nearConditions, parseNear, sortNear, writeNear, type NearQuery } from './nearSearch.ts'
import { isNewJob, isNewToday, vietnamDay } from './firstPublished.ts'
import { DEFAULT_FILTERS } from './homeMapFilters.ts'
import { mapSearch } from './mapR1.ts'
import { findRegionCenter } from './jobCoords.ts'
import type { Job } from '../types/job.ts'

function eq(got: unknown, want: unknown, what = '') { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`nearSearch ${what}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`) }

// 베트남 날짜: 17:00 UTC에 날이 바뀐다
eq(vietnamDay('2026-12-22T16:59:59Z'), '2026-12-22')
eq(vietnamDay('2026-12-22T17:00:00Z'), '2026-12-23')
const now = new Date('2026-12-23T10:00:00Z')
const published = new Map([['near', '2026-12-22T18:00:00Z'], ['mid', '2026-12-22T10:00:00Z'], ['far', '2026-12-23T02:00:00Z']])
eq(['near', 'mid', 'far', 'none'].map(id => isNewToday(id, published, now)), [true, false, true, false], '오늘 신규')
// 새 일자리 = 오늘 포함 7일(베트남 날짜): 12-17 0시부터
const week = new Map([['first', '2026-12-16T17:00:00Z'], ['old', '2026-12-16T16:59:59Z'], ['today', '2026-12-23T02:00:00Z']])
eq(['first', 'old', 'today', 'none'].map(id => isNewJob(id, week, now)), [true, false, true, false], '최근 7일')

const home = findRegionCenter('Bắc Ninh')!
const job = (id: string, dLat: number, salary: string, extra: Partial<Job> = {}) => ({ id, title: id, company: id, salary, category: 'dich_vu', postedAt: '2026-12-01', workLocations: [{ lat: home.lat + dLat, lng: home.lng, locationVerified: true, pointKind: 'exact' }], ...extra }) as unknown as Job
const jobs = [job('far', 0.3, '30.000đ/giờ'), job('mid', 0.02, '9 triệu/tháng'), job('near', 0.005, '25.000đ/giờ', { shuttleBus: true }), job('rich', 0.03, '15 triệu/tháng')]
const ids = (r: { job: Job }[]) => r.map(e => e.job.id)
const entries = mapSearch(jobs, DEFAULT_FILTERS, home, 5, null, {}).radiusJobs
eq(ids(entries).sort(), ['mid', 'near', 'rich'], '반경')
eq(ids(sortNear(entries, 'distance', home, published)[0].entries), ['near', 'mid', 'rich'], '거리순')
eq(ids(sortNear(entries, 'newest', home, published)[0].entries), ['near', 'mid', 'rich'], '최신순')
// 급여순: 시급과 월급을 섞어 비교하지 않고 묶음을 나눈다
const salary = sortNear(mapSearch(jobs, DEFAULT_FILTERS, home, null, null, {}).entries, 'salary', home, published).map(g => ids(g.entries))
eq(salary.length, 2, '급여 묶음'); eq(salary.some(g => g.join() === 'rich,mid'), true); eq(salary.some(g => g.join() === 'far,near'), true)

// 전체 보기: 주소로 넘겼다가 읽어도 같은 조건, 메인과 같은 결과
const q: NearQuery = { scope: 'radius', region: 'Bắc Ninh', newOnly: false, byDistance: true, filters: { ...DEFAULT_FILTERS, radiusKm: 5, minSalary: 8_000_000, maxSalary: 20_000_000, workType: 'full_time', extras: ['shuttle_bus'], occupationGroups: ['82'] } }
const p = new URLSearchParams('sort=salary'); writeNear(p, q)
eq(p.get('sort'), 'salary')
const back = parseNear(p.toString())!
for (const k of ['radiusKm', 'minSalary', 'maxSalary', 'workType', 'extras', 'occupationGroups'] as const) eq(back.filters[k], q.filters[k], k)
eq([back.scope, back.region, back.byDistance, back.newOnly], ['radius', 'Bắc Ninh', true, false])
eq(parseNear('q=abc'), null)
eq(parseNear('near=radius&tu=<x>&extra=bad,meals&type=zzz&min=-3')?.filters.extras, ['meals'], '모르는 값은 버림')
const none = { origin: null, bounds: null }
const plain: NearQuery = { ...q, filters: { ...DEFAULT_FILTERS, radiusKm: 5 } }
eq(ids(applyNear(jobs, plain, none, published).entries).sort(), ['mid', 'near', 'rich'], '전체 보기 = 메인 반경 결과')
eq(ids(applyNear(jobs, { ...plain, newOnly: true }, none, published, now).entries).sort(), ['mid', 'near'], '반경 밖 신규(far)는 넣지 않음')

// 내 위치·찍은 점은 주소에 좌표를 남기지 않고, 새로고침으로 사라지면 알린다
const gps = new URLSearchParams(); writeNear(gps, { ...plain, region: null })
eq(/\d+\.\d{2,}/.test(gps.toString()), false, '좌표 비노출')
eq(applyNear(jobs, { ...plain, region: null }, none, published).lost, true)
const memory = { origin: { kind: 'user' as const, point: home, accuracyMeters: 10 }, bounds: null }
eq(ids(applyNear(jobs, { ...plain, region: null }, memory, published).entries).sort(), ['mid', 'near', 'rich'], '메모리의 내 위치')

eq(nearConditions(q).map(c => c.key), ['radius', 'min', 'max', 'type', 'shuttle_bus', 'occ'])
eq(nearConditions(q)[0].without.scope, 'all')
eq([formatDistance(0.352), formatDistance(1.23), formatDistance(12)], ['350 m', '1,2 km', '12 km'])
eq([distanceBand(0.4, 8), distanceBand(1, 8), distanceBand(1.01, 8), distanceBand(4, 8), distanceBand(6, 8), distanceBand(6, 10), distanceBand(80, null)],
  [{ from: 0, to: 1 }, { from: 0, to: 1 }, { from: 1, to: 2 }, { from: 3, to: 5 }, { from: 5, to: 8 }, { from: 5, to: 10 }, { from: 50, to: null }], '거리 구간')
console.log('nearSearch: ok')
