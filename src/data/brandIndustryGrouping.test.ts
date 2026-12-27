// 브랜드 채용관 업종 묶음 시험(Lee 2026-12-04): 업종 순서·기존 7분류 보존·공고 없는 업종 비노출·industry 칸 우선.
import { BRAND_CATEGORY_LABELS, groupBrandsByCategory, type BrandDefinition, type BrandWithCount } from './brandDirectory.ts'
import { BRAND_INDUSTRY_LIST, brandIndustryOf, isLegacyBrandCategory } from './brandIndustries.ts'
import { assembleBrands } from '../lib/brandRows.ts'

const mk = (id: number, category: string, industry?: string | null): Record<string, unknown> => ({ id, name: `B${id}`, category, industry, domain: null, initial: 'B', color: '#111', featured: false })
const al = (id: number) => ({ brand_id: id, alias: `Brand ${id}`, is_primary: true })

const same = (got: unknown, want: unknown, name = '') => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`) }
const assert = { equal: same, deepEqual: same, ok: (v: unknown, name?: string) => { if (!v) throw new Error(name ?? 'assert.ok') } }
const withCount = (bs: BrandDefinition[]) => bs.map((b) => ({ ...b, count: 1 })) as BrandWithCount[]

// 1) 화면 글자는 업종 목록 한 곳에서 오고 모든 업종에 있다.
for (const i of BRAND_INDUSTRY_LIST) assert.equal(BRAND_CATEGORY_LABELS[i.id], i.vi, `${i.id} 글자`)
assert.equal(BRAND_CATEGORY_LABELS.cafe, 'Cafe / Trà sữa', '기존 분류 글자 그대로')

// 2) 기존 7분류 브랜드(industry 비어 있거나 같은 값)는 예전과 같은 묶음·순서.
const old = assembleBrands([mk(1, 'cafe'), mk(2, 'fastfood', 'fastfood'), mk(3, 'delivery')], [al(1), al(2), al(3)]) as BrandDefinition[]
assert.deepEqual(old.map((b) => b.category), ['cafe', 'fastfood', 'delivery'])
assert.deepEqual(groupBrandsByCategory(withCount(old)).map((g) => g.id), ['fastfood', 'cafe', 'delivery'], '기존 7분류 표시 순서 보존')

// 3) 새 업종 브랜드(category = DB 호환 상위 묶음, 화면 업종 = industry)는 기존 업종 뒤에 같은 영역으로 묶이고, 브랜드가 없는 업종은 나오지 않는다.
const mixed = assembleBrands([mk(1, 'cafe'), mk(4, 'retail', 'pharmacy'), mk(5, 'retail', 'mart'), mk(6, 'retail', 'mart')], [al(1), al(4), al(5), al(6)]) as BrandDefinition[]
const groups = groupBrandsByCategory(withCount(mixed))
assert.deepEqual(groups.map((g) => g.id), ['cafe', 'mart', 'pharmacy'], '새 업종은 기존 7분류 뒤, 대표 번호 순서')
assert.equal(groups.find((g) => g.id === 'mart')?.brands.length, 2)
assert.ok(!groups.some((g) => g.id === 'cinema'), '브랜드(공고)가 없는 업종은 노출하지 않음')

// 4) 업종 칸이 기존 분류와 다르면 업종이 우선(화면 묶음 = 업종), 칸이 없으면 기존 분류.
assert.equal(brandIndustryOf({ industry: 'logistics', category: 'delivery' }), 'logistics')
assert.equal(brandIndustryOf({ industry: null, category: 'retail' }), 'retail')
assert.equal(isLegacyBrandCategory('logistics'), false)
console.log('brandIndustryGrouping: all assertions passed')
