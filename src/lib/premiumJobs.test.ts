import { PC_FEATURED_MIN, PC_LIST_MIN, isFactoryJob, pickAdRows, pickPremiumJobs, shopFirst } from './premiumJobs.ts'
import type { Job } from '../types/job'

function eq(got: unknown, want: unknown) { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`premiumJobs: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`) }
const job = (n: number, extra: Partial<Job> = {}) => ({
  id: `sb-${n}`, title: `Nhân viên ${n}`, company: `Quán số ${String.fromCharCode(64 + n)}`, category: 'khac', salary: '8 - 10 triệu/tháng',
  location: 'Bắc Ninh', description: '', postedAt: `2026-12-${String(n).padStart(2, '0')}`, ...extra,
}) as Job
const jobs = Array.from({ length: 12 }, (_, i) => job(i + 1))
const ids = (list: Job[]) => list.map(j => j.id)

// 유료 지정이 없으면 최신 공고로 4칸
eq(ids(pickPremiumJobs(jobs, [], [])), ['sb-12', 'sb-11', 'sb-10', 'sb-9'])
// 유료 공고는 최근 지정 순으로 맨 앞, 나머지 칸만 채움
eq(ids(pickPremiumJobs(jobs, ['sb-2', 'sb-5'], [])), ['sb-2', 'sb-5', 'sb-12', 'sb-11'])
// 목록에 없는(마감·숨김·검색 밖) 유료 공고는 나오지 않음
eq(ids(pickPremiumJobs(jobs, ['sb-99', 'sb-3'], [])).slice(0, 2), ['sb-3', 'sb-12'])
// 4개를 넘으면 유료 공고를 자르지 않고 두 줄
const five = ids(pickPremiumJobs(jobs, ['sb-1', 'sb-2', 'sb-3', 'sb-4', 'sb-5'], []))
eq(five.length, 8)
eq(five.slice(0, 5), ['sb-1', 'sb-2', 'sb-3', 'sb-4', 'sb-5'])
// 급여를 못 읽는 유료 공고도 빠지지 않고, 채우는 칸에는 같은 회사·급여 없는 공고를 쓰지 않음
const mixed = [job(1, { salary: '' }), job(2, { salary: '' }), job(3), job(4, { company: 'Quán số C' })]
eq(ids(pickPremiumJobs(mixed, ['sb-1'], [])), ['sb-1', 'sb-4'])
// B·C등급: 지정이 없어도 칸이 비지 않고, 위 칸·서로의 칸과 회사가 겹치지 않음
const many = Array.from({ length: 22 }, (_, i) => job(i + 1))
const top = pickPremiumJobs(many, [], [])
const none = pickAdRows(many, { B: [], C: [] }, [], top)
eq([none.B.length, none.C.length], [8, 8])
eq(new Set(ids([...top, ...none.B, ...none.C])).size, 20)
// 지정한 공고는 자기 칸 맨 앞, 다른 칸의 채우는 자리에는 나오지 않음
const some = pickAdRows(many, { B: ['sb-3'], C: ['sb-18', 'sb-1'] }, [], top)
eq([ids(some.B)[0], ...ids(some.C).slice(0, 2)], ['sb-3', 'sb-18', 'sb-1'])
eq(ids(some.B).includes('sb-18'), false)
// 지도 옆 목록에 보이는 공고는 C 칸을 채우지 않음(지정한 공고는 그대로)
const listed = pickAdRows(many, { B: [], C: ['sb-9'] }, [], top, ['sb-10', 'sb-9'])
eq([ids(listed.C)[0], ids(listed.C).includes('sb-10')], ['sb-9', false])
// PC 「꼭 봐야 할 공고」는 10줄까지(대표 2026-12-24): 다른 회사 먼저, 모자라면 같은 회사의 다른 공고, 그래도 모자라면 꽉 찬 줄까지만
const big = Array.from({ length: 70 }, (_, i) => job(i + 1, { company: `Quán số ${String.fromCharCode(65 + i % 30)}` }))
const bigTop = pickPremiumJobs(big, [], [])
const tall = pickAdRows(big, { B: [], C: [] }, [], bigTop, [], PC_LIST_MIN)
eq([PC_LIST_MIN, tall.B.length, tall.C.length], [40, 8, 40])
eq(new Set(ids([...bigTop, ...tall.B, ...tall.C])).size, 52)
eq(new Set(tall.C.slice(0, 18).map(j => j.company)).size, 18)
const few = big.slice(0, 35), fewTop = pickPremiumJobs(few, [], [])
eq(pickAdRows(few, { B: [], C: [] }, [], fewTop, [], PC_LIST_MIN).C.length, 20)
eq(pickAdRows(big, { B: [], C: [] }, [], bigTop).C.length, 8)
// PC 두 칸은 4칸 3줄씩, 주요 일자리 = 매장·식당 등 먼저, 주목할 기업 = 이름이 적힌 생산 기업 먼저(대표 2026-12-25)
const factory = (n: number, extra: Partial<Job> = {}) => job(n, { company: `Điện tử ${String.fromCharCode(64 + n)}`, photoClass: { env: 'nha_may_dien_tu', product: null, v: 1 }, ...extra })
eq([factory(1), job(2, { occupationCode: '82022' }), job(3, { occupationCode: '9329' }), job(4, { occupationCode: '5131' }), job(5, { occupationCode: '8322' })].map(isFactoryJob), [true, true, true, false, false])
const both = [...Array.from({ length: 14 }, (_, i) => job(i + 1)), ...Array.from({ length: 13 }, (_, i) => factory(i + 15)), factory(28, { company: 'Nhà máy tại KCN Quang Châu' })]
const threeTop = pickPremiumJobs(both, [], [], { min: PC_FEATURED_MIN, first: shopFirst })
const three = pickAdRows(both, { B: [], C: [] }, [], threeTop, [], PC_LIST_MIN, PC_FEATURED_MIN)
eq([threeTop.length, three.B.length], [12, 12])
eq([threeTop.some(isFactoryJob), three.B.every(isFactoryJob), three.B.some(j => j.company.startsWith('Nhà máy tại'))], [false, true, false])
eq(new Set(ids([...threeTop, ...three.B])).size, 24)
// 공장이 모자라면 다른 일자리로 채우고, 유료 공고는 기준과 상관없이 맨 앞
eq(pickAdRows(both.slice(0, 18), { B: ['sb-2'], C: [] }, [], [], [], PC_LIST_MIN, PC_FEATURED_MIN).B.map(j => isFactoryJob(j)).slice(0, 6), [false, true, true, true, true, false])
eq(ids(pickPremiumJobs([job(1, { company: 'JOY THÁI' }), job(2, { company: 'JOYTHAI' })], [], [])), ['sb-2'])
console.log('premiumJobs: ok')
