/**
 * 브랜드 로고 수평 전개 — Lee 2026-11-01 "브랜드 정리하면서 로고도 같이 표현했으면 수평 전개해야지".
 * 공고가 등록 브랜드(공식 사이트 domain 확인)와 맞으면, 브랜드 메뉴와 같은 공식 사이트 아이콘을 공고 카드·상세 로고 자리에 쓴다.
 * 순서: 브랜드 로고 → 공고 포스터 → (없으면 각 화면의 기존 글자 표시).
 */
import type { Job } from '../types/job'
import { brandText, jobMatchesBrand, type BrandDefinition } from '../data/brandDirectory'

export const brandIconUrl = (domain: string) => `https://www.google.com/s2/favicons?sz=128&domain=${domain}`

/** 브랜드 로고 한 곳(Lee 2026-11-07): 공식 로고 그림(public/brand-logos) → 없으면 공식 사이트 아이콘. 메뉴·카드·상세가 같이 쓴다. */
export function brandImageUrl(brand: Pick<BrandDefinition, 'domain' | 'logoUrl'>): string | undefined {
  if (brand.logoUrl && /^\/brand-logos\/[a-z0-9-]+\.png$/.test(brand.logoUrl)) return brand.logoUrl
  return brand.domain ? brandIconUrl(brand.domain) : undefined
}

/** 공고 대표 이미지에 로고를 쓰는 브랜드인가 — 공식 로고(domain)가 등록돼 있으면 기존·신규 공고 모두에 자동 적용한다(대표 2026-12-09:
 *  12-04 '새 브랜드 기본 꺼짐' 폐기, 기존 공고가 있다는 이유로 정상 적용을 막지 않는다). 오배정은 아래 matchedBrand의 별칭 충돌 판정이 막고,
 *  로고가 없거나 맞는 브랜드가 불확실하면 기존 순서(공고 사진 → 사이트 아이콘 → 업종 사진)로 넘어간다. 두 함수와 needsLogoLookup이 같이 쓴다. */
const usesLogoOnJobs = (b: BrandDefinition) => !!b.domain

/** 공고와 맞는 브랜드 한 곳(Lee 2026-12-06 "애매하면 다른 브랜드 로고를 붙이지 않는다"): 맞는 브랜드가 하나면 그것, 여럿이면 회사 이름에서
 *  가장 긴 별칭으로 맞은 브랜드가 하나일 때만 그것 — 그래도 갈리면 undefined(로고 없음, 기존 사진·업종 사진 순서로 넘어감). 예전엔 목록 첫 브랜드를 썼다. */
function matchedBrand(job: Pick<Job, 'company' | 'title'>, brands: BrandDefinition[]): BrandDefinition | undefined {
  const hits = brands.filter((b) => usesLogoOnJobs(b) && jobMatchesBrand(job as Job, b))
  if (hits.length <= 1) return hits[0]
  const company = brandText(job.company)
  const score = (b: BrandDefinition) => Math.max(0, ...b.matchKeys.map((k) => brandText(k)).filter((k) => company.includes(k)).map((k) => k.length))
  const best = Math.max(...hits.map(score))
  const top = best > 0 ? hits.filter((b) => score(b) === best) : []
  return top.length === 1 ? top[0] : undefined
}

export function brandLogoFor(job: Pick<Job, 'company' | 'title'>, brands: BrandDefinition[]): string | undefined {
  const brand = matchedBrand(job, brands)
  return brand ? brandImageUrl(brand) : undefined
}

/** 공고와 맞는 브랜드(검사표용). */
export function brandFor(job: Pick<Job, 'company' | 'title'>, brands: BrandDefinition[]): BrandDefinition | undefined {
  return matchedBrand(job, brands)
}
