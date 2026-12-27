import type { Job } from '../../types/job.ts'
import { computeHotAreas, hasConfirmedPlace } from './hotAreas.ts'

// 인기 지역 집계 시험(#1224): 픽스처 위치 공고로 순서·0건·동률·1~2건·미확정 제외.
const eq = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)) }
const exact = { lat: 21.03, lng: 105.85, locationVerified: true, pointKind: 'exact', rawAddress: 'Fixture' }
const rough = { lat: 21.03, lng: 105.85, locationVerified: false, pointKind: 'area', rawAddress: 'Fixture' }
const job = (id: string, wl: unknown[], extra: Partial<Job> = {}) => ({ id, title: id, company: 'F', location: 'Fixture addr', category: 'dich_vu', workLocations: wl, ...extra } as unknown as Job)
const area = (province: string, wards: string[] = []) => ({ provinces: [province], wards })
const BN = 'Tỉnh Bắc Ninh'
const HN = 'Thành phố Hà Nội'

eq(computeHotAreas([], new Map()), [], '0건 → 빈 목록(가짜 지역 없음)')

const jobs = [job('a', [exact]), job('b', [exact]), job('c', [exact]), job('d', [exact]), job('e', [exact]), job('f', [exact])]
const areas = new Map([
  ['a', area(BN, ['Phường Kinh Bắc'])], ['b', area(BN, ['Phường Kinh Bắc'])], ['c', area(BN, ['Phường Kinh Bắc'])],
  ['d', area(HN, ['Phường Cầu Giấy'])], ['e', area(HN, ['Phường Cầu Giấy'])],
  ['f', area(HN)],
])
const r = computeHotAreas(jobs, areas)
eq(r.map((x) => [x.label, x.count]), [['Phường Kinh Bắc · Bắc Ninh', 3], ['Phường Cầu Giấy · Hà Nội', 2], ['Hà Nội', 1]], '건수 순서(1~2건도 있는 그대로)')

// 동률은 이름순 고정
const tie = computeHotAreas([job('x', [exact]), job('y', [exact])], new Map([['x', area(HN)], ['y', area(BN)]]))
eq(tie.map((t) => t.label), ['Bắc Ninh', 'Hà Nội'], '동률 이름순')

// 확정 아님·좌표 없음·주소 없음·지역 불명·성 여럿은 집계 제외
const skip = [job('p', [rough]), job('q', []), job('r', [exact], { location: '', workLocations: [{ ...exact, rawAddress: '' }] } as unknown as Partial<Job>), job('s', [exact]), job('t', [exact])]
const skipAreas = new Map([['p', area(BN)], ['q', area(BN)], ['r', area(BN)], ['t', { provinces: [BN, HN], wards: [] as string[] }]])
eq(computeHotAreas(skip, skipAreas), [], '대략 위치·좌표/주소 없음·지역 불명·성 여럿 제외')
eq(hasConfirmedPlace(jobs[0]), true, '확정 좌표+주소는 대상')

// 같은 공고 중복은 한 번, 개수 제한
eq(computeHotAreas([jobs[0], jobs[0]], areas)[0].count, 1, '중복 공고는 한 번')
eq(computeHotAreas(jobs, areas, 2).length, 2, '상위 N개만')
console.log('app hotAreas: ranking, ties, empty, 1-2 jobs and unconfirmed exclusion passed')
