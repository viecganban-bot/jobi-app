import type { Job } from '../types/job'
import type { BrandDefinition } from '../data/brandDirectory'
import { brandFor, brandIconUrl, brandLogoFor } from './brandLogo'
import { NEUTRAL_PHOTO, jobPhotoProfile, jobPhotoUrl, photoManifestData, resolveImage, type ManagedImage } from './cardPhoto'

// 회사 로고로 보여줄 이미지 주소 (2026-10-06 사용자 결정).
// 수집 출처 사이트(vieclam24h 등)·Facebook CDN 이미지는 로고로 쓰지 않는다. 로고가 없는 회사에 출처 사이트
// 자체 기본 로고(vieclam24h_logo_customer_default)가 들어가 출처를 노출했고, 원본 채용사이트 노출 금지
// 원칙(CLAUDE.md)에 맞춰 출처 CDN 로고 전체를 막는다. 차단 목록이 아니라 허용 목록 방식이라 새 출처도 자동으로 막힌다.
// 허용: 우리 Supabase Storage(public bucket)에 올라간 이미지 — 기업 직접 등록(PostJob)·관리자 업로드만.
// 막힌 경우 화면은 기존 대체 표시(상세: 회사명 이니셜, 목록 카드: 업종 이미지)를 쓴다.

/** src/lib/supabase.ts와 같은 프로젝트 */
const OWN_STORAGE_HOST = 'edhuesdnuxlbcfephutq.supabase.co'
const OWN_STORAGE_PATH = '/storage/v1/object/public/'

export function companyLogoUrl(imageUrl: string | null | undefined): string | undefined {
  if (!imageUrl) return undefined
  try {
    const url = new URL(imageUrl)
    return url.protocol === 'https:' && url.hostname === OWN_STORAGE_HOST && url.pathname.startsWith(OWN_STORAGE_PATH)
      ? imageUrl
      : undefined
  } catch {
    return undefined
  }
}

/** 카드 썸네일(≤96px)용 작은 사본 주소 — 우리 저장소 job-images의 그림·사진을 Supabase 저장소 변환 기능(같은 저장소 안 기능)으로 줄여 받는다.
 *  원본 포스터(수백 KB~1MB)를 70×84 카드 자리에 그대로 받던 전송을 줄이려는 것이다. 원본 파일·DB 주소는 바꾸지 않고, 변환이 실패하면
 *  화면이 원본 주소 → 업종 사진 순으로 이어서 쓴다(CompanyLogo·AppJobCard의 failed 목록). 상세·확대 화면은 원본 그대로. */
export const CARD_THUMB_WIDTH = 192
const RASTER_EXT = /\.(?:png|jpe?g|webp)$/i
export function cardThumbnailUrl(imageUrl: string | null | undefined, width = CARD_THUMB_WIDTH): string | undefined {
  const own = companyLogoUrl(imageUrl)
  if (!own) return undefined
  const url = new URL(own)
  const rest = url.pathname.slice(OWN_STORAGE_PATH.length)
  if (!rest.startsWith('job-images/') || !RASTER_EXT.test(rest)) return undefined
  return `${url.origin}/storage/v1/render/image/public/${rest}?width=${width}&quality=75`
}

/** 공고 이미지(저장소 경로 또는 주소) → 우리 저장소 공개 주소. 허용 목록 밖이면 undefined. */
export function jobImagePublicUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  if (/^https?:\/\//i.test(value)) return companyLogoUrl(value)
  const path = value.replace(/^\/+/, '').replace(/^job-images\//, '')
  if (!/^[A-Za-z0-9._\/-]+$/.test(path) || path.split('/').includes('..')) return undefined
  return `https://${OWN_STORAGE_HOST}${OWN_STORAGE_PATH}job-images/${path}`
}

/** 회사 공식 웹사이트 아이콘(Lee 2026-11-07): 사진·브랜드 로고가 없는 공고만 서버가 Google 장소의 웹사이트로 채운 도메인. */
export function companySiteLogoUrl(domain: string | null | undefined): string | undefined {
  return domain && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain) ? brandIconUrl(domain) : undefined
}

/** 메인 이미지(목록 카드·상세 상단의 회사 식별 이미지, 대표 2026-12-15): ① 브랜드·회사 공식 로고 → ② 해당 사업장의 실제 사진(공고 사진, 우리 저장소)
 *  → 회사 웹사이트 아이콘 → ③ 맞는 업종 공용 사진(cardPhoto.jobPhotoUrl) → ④ 기본 이미지. 공식 로고를 업무 사진으로 가리지 않는다.
 *  검사표 출처(logoLookup.photoSource)와 같은 순서. 서브 이미지(상세 업무·근무환경 사진)는 jobSubPhotoUrl. */
export function jobRepresentativeImageUrl(
  job: Pick<Job, 'company' | 'title' | 'imageUrl' | 'images'> & Partial<Pick<Job, 'category' | 'subcategory' | 'description' | 'companyDomain' | 'occupationCode' | 'photoClass' | 'representativeImageId' | 'id'>>,
  brands: BrandDefinition[],
  fallbackPhoto?: string,
): string {
  return brandLogoFor(job, brands)
    ?? companyLogoUrl(job.imageUrl)
    ?? jobImagePublicUrl(job.images?.[0])
    ?? companySiteLogoUrl(job.companyDomain)
    ?? fallbackPhoto
    ?? jobPhotoUrl(job, brands)
}

/** 서브 이미지(상세 ④ 업무·근무환경 사진, 대표 2026-12-15): ① 해당 사업장의 실제 업무 사진(목록의 검수된 사업장 사진) → ② 브랜드 전용 직무·매장 사진
 *  → ③ 같은 직무 → 유사 근무환경 → 같은 업종 공용 사진(선택은 cardPhoto.resolveImage 한 곳) → ④ 맞는 사진이 없으면 중립 이미지. 생략하지 않는다.
 *  대체 사진(정확한 사진이 아님)을 써도 정확한 사진 부족은 image-audit가 따로 기록한다.
 *  메인 이미지와 같은 사진(같은 파일이거나 메인이 그 사업장 사진의 원본)은 후보에서 빼고 다음 후보를 쓴다. */
export function jobSubPhotoUrl(
  job: Parameters<typeof jobPhotoProfile>[0],
  brands: BrandDefinition[],
  mainUrl?: string,
): string {
  return jobSubPhoto(job, brands, mainUrl)?.file ?? NEUTRAL_PHOTO
}

/** 서브 이미지로 고른 사진 한 장(없으면 null = 중립). 화면(jobSubPhotoUrl)과 부족 집계(image-audit)가 같은 함수를 쓴다 — 메인과 같은 사진을 뺀 뒤의 결과. */
export function jobSubPhoto(job: Parameters<typeof jobPhotoProfile>[0], brands: BrandDefinition[], mainUrl?: string, all: readonly ManagedImage[] = photoManifestData.images): ManagedImage | null {
  const sameAsMain = (m: ManagedImage) => !!mainUrl && (m.file === mainUrl || (!!m.workplace_ref && jobImagePublicUrl(m.workplace_ref) === mainUrl))
  const images = all.filter((m) => !sameAsMain(m))
  const seed = Number(String(job.id ?? '').replace(/\D/g, ''))
  return resolveImage(jobPhotoProfile(job, brands), { assignedId: job.representativeImageId, seed, images })
}

/** 메인 「주목할 기업」 칸의 사진(대표 2026-12-25 "너무 AI 사진만 있잖아요"): AI 그림 대신 근무환경이 맞는 실제 공용 사진을 먼저, 한 칸 안에서 같은 사진이 되풀이되지 않게 쓴다.
 *  맞는지는 다른 화면과 같은 판정(cardPhoto.resolveImage)이 보고, 맞는 실제 사진이 남지 않으면 원래 서브 이미지 그대로다. 사업장·브랜드 전용 사진과 DB 배정 값은 바꾸지 않는다. */
export function realPhotosFirst(jobs: Job[], brands: BrandDefinition[], all: readonly ManagedImage[] = photoManifestData.images): Array<string | undefined> {
  const used = new Set<string>()
  const picked = jobs.map((job) => {
    const logo = brandLogoFor(job, brands), own = jobSubPhoto(job, brands, logo, all)
    if (own && (own.workplace_ref || own.brand_id != null)) return own
    const left = all.filter((m) => m.kind === 'stock' && !m.neutral && !used.has(m.id))
    const real = own?.kind === 'stock' && !own.neutral && !used.has(own.id) ? own : jobSubPhoto({ ...job, representativeImageId: undefined }, brands, logo, left)
    if (real) used.add(real.id)
    return real ?? own
  })
  return picked.map((m) => m?.file)
}

/** 프랜차이즈 서브 이미지(대표 2026-12-23): 등록 브랜드 공고는 전용 사진(사업장·브랜드)이 있으면 그 사진, 없으면 공용 사진 대신 브랜드 색 배경을 쓴다.
 *  색을 돌려주면 화면은 사진 대신 이 색을 깐다. 전용 사진이 등록되면 코드 수정 없이 사진으로 바뀐다. */
export function brandBackdropColor(job: Parameters<typeof jobPhotoProfile>[0], brands: BrandDefinition[], mainUrl?: string, all?: readonly ManagedImage[]): string | undefined {
  const color = brandFor({ company: job.company ?? '', title: job.title ?? '' }, brands)?.color
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return undefined
  const photo = jobSubPhoto(job, brands, mainUrl, all)
  return photo?.workplace_ref || photo?.brand_id != null ? undefined : color
}
