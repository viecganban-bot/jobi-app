import type { Job } from '../types/job'
import { normalizeViText } from '../lib/jobCoords'
import { BRAND_INDUSTRIES, type BrandIndustryId } from './brandIndustries'

/**
 * "Thương hiệu" 메가메뉴 대상 브랜드 — 2026-09-10까지는 이 파일에 13개 브랜드가
 * 하드코딩돼 있었으나, 신규 공고가 계속 쌓이는 구조에서 브랜드 추가마다 코드
 * 수정/배포가 필요한 것이 부적합하다는 사용자 지시로 Supabase(job_brands/
 * job_brand_aliases, src/context/BrandsContext.tsx) 기반으로 전환했다 — 이제
 * 이 파일은 그 데이터가 따라야 할 "형태"와 순수 계산 함수만 갖는다. 브랜드
 * 목록 자체(BRAND_DIRECTORY 배열)는 더 이상 여기 없다: 새 브랜드는 관리자가
 * /admin의 Brands 화면에서 "후보 승인" 절차를 거쳐 등록하며, 그 순간부터
 * 코드 수정 없이 메뉴에 나타난다.
 */

// 업종 ID·화면 글자·순서의 원본은 data/brandIndustries.ts 한 곳(대표 2026-12-04 27업종). 기존 7분류 값(fastfood·restaurant·cafe·bakery·convenience·retail·delivery)은 그대로다.
export type BrandCategoryId = BrandIndustryId

export const BRAND_CATEGORY_LABELS: Record<BrandCategoryId, string> = Object.fromEntries(
  BRAND_INDUSTRIES.map((i) => [i.id, i.vi]),
) as Record<BrandCategoryId, string>

export interface BrandDefinition {
  id: number
  name: string
  /** job_brand_aliases의 모든 alias(활성분만) — company 또는 title에서
   *  normalizeViText 부분일치로 찾는다. */
  matchKeys: string[]
  category: BrandCategoryId
  /** 클릭 시 Home.tsx의 기존 ?brand= 필터로 그대로 넘기는 대표 alias
   *  (job_brand_aliases.is_primary=true인 것). */
  linkTo: string
  domain?: string
  /** 브랜드 로고 그림(공식 사이트 로고를 정사각형 PNG로 맞춰 함께 배포, Lee 2026-11-07). 없으면 사이트 아이콘. */
  logoUrl?: string
  initial: string
  color: string
  /** 관리자가 /admin에서 직접 지정 — 예전처럼 공고 수 임계값으로 자동
   *  계산하지 않는다(2026-09-10 사용자 지시). */
  featured: boolean
}

export interface BrandWithCount extends BrandDefinition {
  count: number
}

/** 브랜드 대조용 normalizeViText(회사 이름·제목·별칭) — 같은 글자는 한 번만 계산한다. 메인이 그려질 때마다 공고 × 브랜드 × 별칭만큼 다시 계산해
 *  뒤로 가기 때 화면이 5초 가까이 멈췄다(2026-12-25 운영 실측). 글자가 같으면 결과도 같아 판정은 그대로다. */
const brandTexts = new Map<string, string>()
export function brandText(text: string): string {
  let value = brandTexts.get(text)
  if (value === undefined) {
    if (brandTexts.size >= 5000) brandTexts.clear()
    brandTexts.set(text, value = normalizeViText(text))
  }
  return value
}

export function jobMatchesBrand(job: Job, brand: BrandDefinition): boolean {
  const company = brandText(job.company), title = brandText(job.title)
  return brand.matchKeys.some((key) => {
    const nk = brandText(key)
    return company.includes(nk) || title.includes(nk)
  })
}

/** 실제 활성 공고(useJobs()가 이미 active=true만 반환)를 기준으로 브랜드별
 *  건수를 계산하고, 0건인 브랜드는 결과에서 제외한다 — 목록에 있다고 항상
 *  보이는 게 아니라 매번 실제 데이터로 다시 계산된다. */
export function computeBrandCounts(jobs: Job[], brands: BrandDefinition[]): BrandWithCount[] {
  return brands
    .map((brand) => ({ ...brand, count: jobs.filter((j) => jobMatchesBrand(j, brand)).length }))
    .filter((b) => b.count > 0)
}

/** 업종별로 묶어서 반환(순서 = 업종 목록 순서) — 브랜드가 하나도 없는(= 공고가 없는) 업종은 아예 포함하지
 *  않는다(빈 분류를 화면에 보여주지 않는다는 요구사항, 새 업종도 공고가 생기면 자동으로 나타난다). */
export function groupBrandsByCategory(
  brandsWithCount: BrandWithCount[],
): { id: BrandCategoryId; label: string; brands: BrandWithCount[] }[] {
  return BRAND_INDUSTRIES.map((i) => i.id)
    .map((id) => ({
      id,
      label: BRAND_CATEGORY_LABELS[id],
      brands: brandsWithCount.filter((b) => b.category === id).sort((a, b) => b.count - a.count),
    }))
    .filter((g) => g.brands.length > 0)
}
