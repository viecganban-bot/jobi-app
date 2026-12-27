import { BRAND_CATEGORY_LABELS, computeBrandCounts, groupBrandsByCategory, type BrandCategoryId, type BrandDefinition, type BrandWithCount } from '../../data/brandDirectory'
import { normalizeViText } from '../../lib/jobCoords'
import type { Job } from '../../types/job'

// 브랜드 목록 격자(V3 브랜드 화면)의 값 — 새 판정을 만들지 않고 기존 함수만 쓴다: 건수·0건 제외는 data/brandDirectory.computeBrandCounts(홈 브랜드 줄과 같은 계산),
// 업종 칩은 같은 파일의 업종 표(BRAND_CATEGORY_LABELS·groupBrandsByCategory), 로고는 화면이 lib/brandLogo.brandImageUrl 한 곳으로 그린다.
// 여기서는 그 결과를 검색(브랜드 이름 + 별칭 job_brand_aliases = matchKeys)·업종·정렬로 거르기만 한다. 공고가 없는 브랜드는 격자에 나오지 않는다(가짜 타일 없음).
export type BrandGridSort = 'count' | 'name'
export const BRAND_GRID_SORT_LABELS: Record<BrandGridSort, string> = { count: 'Nhiều tin nhất', name: 'Tên A–Z' }
export type BrandGridCategory = BrandCategoryId | 'all'

export interface BrandGridQuery { query?: string; category?: BrandGridCategory; sort?: BrandGridSort }
export interface BrandGridModel {
  /** 격자에 그릴 타일(검색·업종·정렬 적용) */
  tiles: BrandWithCount[]
  /** 업종 칩 — 공고가 있는 브랜드가 하나라도 있는 업종만(빈 분류를 보이지 않음). 검색·선택과 무관하게 고정 */
  categories: { id: BrandCategoryId; label: string }[]
  /** 검색·업종 적용 전, 공고가 있는 브랜드 수 */
  total: number
}

/** 이름 또는 별칭이 검색어를 포함하는지(성조·대소문자 무시, 공고 매칭과 같은 normalizeViText). 빈 검색어는 모두 통과. */
export function brandMatchesQuery(brand: BrandDefinition, query: string): boolean {
  const q = normalizeViText(query)
  if (!q) return true
  return [brand.name, ...brand.matchKeys].some((k) => normalizeViText(k).includes(q))
}

export function brandGridModel(brands: BrandDefinition[], jobs: Job[], opts: BrandGridQuery = {}): BrandGridModel {
  const { query = '', category = 'all', sort = 'count' } = opts
  const counted = computeBrandCounts(jobs, brands)
  const categories = groupBrandsByCategory(counted).map((g) => ({ id: g.id, label: BRAND_CATEGORY_LABELS[g.id] }))
  const picked = counted.filter((b) => (category === 'all' || b.category === category) && brandMatchesQuery(b, query))
  const byName = (a: BrandWithCount, b: BrandWithCount) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' })
  const tiles = [...picked].sort(sort === 'name' ? byName : (a, b) => b.count - a.count || byName(a, b))
  return { tiles, categories, total: counted.length }
}
