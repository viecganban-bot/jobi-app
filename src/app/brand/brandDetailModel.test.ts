// 브랜드 상세 화면 값(격리 픽스처 — 가짜 브랜드·공고, 운영 데이터 없음): 목록·건수·빈 상태·없는 브랜드·로고 한 곳.
import { brandDetailModel, findBrandByKey } from './brandDetailModel.ts'
import { brandImageUrl } from '../../lib/brandLogo.ts'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }
const brands = [
  { id: 1, name: 'Highlands Coffee', matchKeys: ['Highlands Coffee'], category: 'cafe', linkTo: 'Highlands', domain: 'highlandscoffee.com.vn', initial: 'H', color: '#b22830', featured: true },
  { id: 2, name: 'Tamba Coffee', matchKeys: ['Tamba Coffee'], category: 'cafe', linkTo: 'Tamba Coffee', initial: 'T', color: '#8b4513', featured: true },
] as never
const job = (id: string, company: string, location: string) => ({ id, company, title: 'Nhân viên', location }) as never
const jobs = [job('sb-1', 'Highlands Coffee Bắc Ninh', 'Bắc Ninh'), job('sb-2', 'Highlands Coffee Hà Nội', 'Hà Nội'), job('sb-3', 'ADTEK', 'Bắc Giang')]

assert(findBrandByKey(brands, 'Highlands')?.id === 1 && findBrandByKey(brands, 'Highlands Coffee')?.id === 1, '대표 alias·이름 둘 다로 찾음')
assert(findBrandByKey(brands, 'nope') === undefined && findBrandByKey(brands, undefined) === undefined, '없는 키는 undefined')

const m = brandDetailModel(brands, 'Highlands', jobs)
assert(m && m.count === 2 && m.jobs.map((j) => j.id).join() === 'sb-1,sb-2', '그 브랜드 공고만, 건수 일치')
assert(m.categoryLabel === 'Cafe / Trà sữa', '업종 표시')
assert(brandImageUrl(m.brand) === 'https://www.google.com/s2/favicons?sz=128&domain=highlandscoffee.com.vn', '로고는 brandImageUrl 한 곳')

const empty = brandDetailModel(brands, 'Tamba Coffee', jobs)
assert(empty && empty.count === 0 && empty.jobs.length === 0, '공고 0건이면 빈 목록(가짜 공고 없음)')
assert(brandImageUrl(empty.brand) === undefined, '도메인 없는 브랜드는 로고 없음(화면이 글자 표시)')
assert(brandDetailModel(brands, 'nope', jobs) === undefined, '없는 브랜드')
console.log('app brandDetail: 목록·건수·빈 상태·없는 브랜드·로고 통과')
