import { BRAND_CATEGORY_LABELS, jobMatchesBrand, type BrandDefinition } from '../../data/brandDirectory'
import type { Job } from '../../types/job'

// 브랜드 상세 화면의 값 — 브랜드 판정은 기존 data/brandDirectory(jobMatchesBrand), 로고는 lib/brandLogo.brandImageUrl 한 곳을 화면이 쓴다.
// 여기서는 주소의 키(대표 alias 또는 이름)로 브랜드를 찾고, 그 브랜드의 공개 공고와 건수만 계산한다. 공고가 없으면 빈 목록 그대로(가짜 공고 없음).
export const findBrandByKey = (brands: BrandDefinition[], key: string | undefined): BrandDefinition | undefined =>
  key ? brands.find((b) => b.linkTo === key || b.name === key) : undefined

export interface BrandDetailModel { brand: BrandDefinition; categoryLabel: string; jobs: Job[]; count: number }

/** jobs는 useAppJobs()가 주는 공개(active·숨김 아님) 공고. 브랜드가 없으면 undefined. */
export function brandDetailModel(brands: BrandDefinition[], key: string | undefined, jobs: Job[]): BrandDetailModel | undefined {
  const brand = findBrandByKey(brands, key)
  if (!brand) return undefined
  const mine = jobs.filter((j) => jobMatchesBrand(j, brand))
  return { brand, categoryLabel: BRAND_CATEGORY_LABELS[brand.category] ?? '', jobs: mine, count: mine.length }
}
