// 브랜드 목록 격자 값(격리 픽스처 — 가짜 브랜드·공고, 운영 데이터 없음): 건수·0건 제외·검색(이름·별칭)·업종 칩·정렬.
import { brandGridModel, brandMatchesQuery } from './brandGridModel.ts'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }
const brands = [
  { id: 1, name: 'Highlands Coffee', matchKeys: ['Highlands Coffee', 'Highlands'], category: 'cafe', linkTo: 'Highlands', initial: 'H', color: '#b22830', featured: true },
  { id: 2, name: 'Tamba Coffee', matchKeys: ['Tamba Coffee'], category: 'cafe', linkTo: 'Tamba Coffee', initial: 'T', color: '#8b4513', featured: true },
  { id: 3, name: 'Phở 24', matchKeys: ['Pho 24', 'Phở Hai Tư'], category: 'restaurant', linkTo: 'Pho 24', initial: 'P', color: '#0f766e', featured: false },
  { id: 4, name: 'Circle K', matchKeys: ['Circle K'], category: 'convenience', linkTo: 'Circle K', initial: 'C', color: '#be185d', featured: false },
  { id: 5, name: 'Không có tin', matchKeys: ['Khong Co Tin'], category: 'retail', linkTo: 'Khong Co Tin', initial: 'K', color: '#111111', featured: false },
] as never
const job = (id: string, company: string) => ({ id, company, title: 'Nhân viên', location: 'Bắc Ninh' }) as never
const jobs = [
  job('1', 'Highlands Coffee Bắc Ninh'), job('2', 'Highlands Coffee Hà Nội'), job('3', 'Phở 24 Quế Võ'),
  job('4', 'Circle K Từ Sơn'), job('5', 'Circle K Yên Phong'), job('6', 'Circle K Bắc Giang'), job('7', 'Tamba Coffee Bắc Ninh'), job('8', 'ADTEK'),
]
const ids = (m: { tiles: Array<{ id: number }> }) => m.tiles.map((t) => t.id).join()

// 건수·0건 제외: 공고가 없는 브랜드(id 5)는 타일이 아니다. 기본 정렬은 건수 많은 순(같으면 이름순).
const all = brandGridModel(brands, jobs)
assert(all.total === 4 && all.tiles.length === 4, '공고 있는 브랜드만(0건 브랜드 제외)')
assert(all.tiles.map((t) => `${t.name}:${t.count}`).join() === 'Circle K:3,Highlands Coffee:2,Phở 24:1,Tamba Coffee:1', '건수 많은 순, 같으면 이름순')
assert(all.tiles.every((t) => t.id !== 5), '공고 0건 브랜드는 격자에 없음')

// 업종 칩: 공고 있는 브랜드의 업종만, 업종 표 순서(restaurant→cafe→convenience), 검색·선택과 무관하게 고정.
assert(all.categories.map((c) => c.id).join() === 'restaurant,cafe,convenience', '공고 있는 업종만, 업종 표 순서')
assert(all.categories.map((c) => c.label).join() === 'Nhà hàng,Cafe / Trà sữa,Cửa hàng tiện lợi', '업종 이름은 기존 업종 표 그대로')
assert(brandGridModel(brands, jobs, { query: 'zzz' }).categories.length === 3, '검색 결과가 없어도 칩은 그대로')

// 업종 거르기
const cafe = brandGridModel(brands, jobs, { category: 'cafe' })
assert(ids(cafe) === '1,2' && cafe.total === 4, '업종 선택: 그 업종 브랜드만(total은 그대로)')
assert(brandGridModel(brands, jobs, { category: 'all' }).tiles.length === 4, "'all'은 전체")
assert(brandGridModel(brands, jobs, { category: 'retail' }).tiles.length === 0, '공고 없는 업종은 비어 있음')

// 검색: 이름·별칭, 성조·대소문자 무시
assert(ids(brandGridModel(brands, jobs, { query: 'circle' })) === '4', '이름 부분 일치')
assert(ids(brandGridModel(brands, jobs, { query: 'PHO' })) === '3', '성조·대소문자 무시(Phở ← PHO)')
assert(ids(brandGridModel(brands, jobs, { query: 'hai tu' })) === '3', '별칭(matchKeys)으로도 찾음')
assert(ids(brandGridModel(brands, jobs, { query: '  coffee ' })) === '1,2', '앞뒤 공백 무시, 건수 순')
assert(brandGridModel(brands, jobs, { query: 'khong co tin' }).tiles.length === 0, '공고 없는 브랜드는 검색해도 안 나옴')
assert(brandMatchesQuery(brands[0], '') && brandMatchesQuery(brands[0], '   '), '빈 검색어는 모두 통과')
assert(!brandMatchesQuery(brands[0], 'tamba'), '다른 브랜드는 통과 못 함')

// 검색 + 업종 + 이름 정렬 조합
assert(ids(brandGridModel(brands, jobs, { query: 'coffee', category: 'cafe', sort: 'name' })) === '1,2', '조합: 이름순 Highlands→Tamba')
assert(brandGridModel(brands, jobs, { sort: 'name' }).tiles.map((t) => t.name).join() === 'Circle K,Highlands Coffee,Phở 24,Tamba Coffee', '이름순')
assert(brandGridModel(brands, [], {}).tiles.length === 0 && brandGridModel(brands, [], {}).total === 0, '공고가 없으면 빈 격자')
assert(brandGridModel([], jobs).tiles.length === 0, '브랜드가 없으면 빈 격자')
console.log('app brandGrid: 건수·0건 제외·검색(이름·별칭)·업종 칩·정렬 통과')
