/**
 * 업종 대표 사진 — Lee 2026-11-01(사람인 방식), 2026-11-02 정정: 카드 틀은 그대로 두고
 * 로고·포스터가 없을 때 비는 로고 자리만 업종 사진으로 채운다(표시 없음).
 * 사진: public/images/industry/<업종>.jpg, 출처·저작자·라이선스: data/industry-photos/SOURCES.json.
 */
import { brandFor } from './brandLogo'
import type { BrandDefinition } from '../data/brandDirectory'
import photoManifest from '../../data/industry-photos/manifest.json' with { type: 'json' }
import { auditAssigned, selectImage, type PhotoProfile, type ImageEntry } from './imageMatch.ts'
import { readPhotoClass, type PhotoClass } from './photoClass.mjs'

/** 업종 사진 — 카드 로고 자리·대표 이미지·상세 ④가 같이 쓴다. 근무환경·생산 제품은 AI가 원문 전체를 읽어 저장한 분류(photoClass, local_jobs.photo_class)만 쓴다
 *  — 낱말 규칙으로 다시 판정하지 않는다(대표 2026-12-14, 회사 이름·제목 낱말로 공장·가게 종류를 추측하던 판정은 지움). 분류가 없으면 새로 고르지 않는다(resolveImage). */
export function industryPhotoUrl(category: string | null | undefined, roleCode?: string | null, photoClass?: unknown, assignedId?: string | null, seed = 0): string {
  return managedPhoto(category, roleCode, seed, photoClass, assignedId)
}

/** 대표 이미지 목록(data/industry-photos/manifest.json) — 이미지 추가는 이 목록에 한 줄만(코드 수정 없음, 2026-11-27 Lee 승인).
 *  id = 고유 번호(고정 배정이 이 번호를 저장), file, group = 업종(category), roles = 맞는 공식 직업코드 앞자리, env = 근무환경(ENV_KEYS 중 하나, 없으면 null),
 *  kind = stock(실제 사진)·ai(우리가 만든 그림), source = SOURCES.json 열쇠(stock) 또는 origin = 제작 출처 글(ai). 출처·라이선스는 지우지 않는다(photoManifest.test가 지킴). */
export const ENV_KEYS = ['nha_hang', 'nha_hang_nuong', 'nha_hang_lau', 'nha_hang_pho', 'cafe', 'ban_hang_sieu_thi', 'ban_hang_dien_may', 'ban_hang_dien_thoai', 'ban_hang_noi_that', 'ban_hang_thoi_trang', 'ban_hang_tien_loi', 'nha_may', 'nha_may_dien_tu', 'nha_may_nhua', 'kho_hang', 'khach_san'] as const
export type PhotoEnv = (typeof ENV_KEYS)[number]
export interface ManagedImage extends ImageEntry {
  env?: PhotoEnv | null
  envs?: PhotoEnv[]
}
const MANIFEST = photoManifest as unknown as { images: ManagedImage[] }
const MANAGED: ManagedImage[] = MANIFEST.images
export const NEUTRAL_PHOTO = '/images/industry/khac.jpg'
/** 사진 결정 한 곳(대표 2026-12-14): 카드·앱·웹/앱 상세·고정 배정이 모두 이 함수로 고른다. 이미 배정된 사진이 지금 공고에 맞으면 그대로, 맞지 않으면 새로 고르고,
 *  맞는 사진이 없으면 null(= 중립 이미지 + 제작 필요 목록). 사진을 추가해도 이 코드를 고칠 일은 없다 — 목록(manifest.json)의 분류만 본다.
 *  usage가 있으면(고정 배정) 같은 단계에서 가장 적게 쓰인 사진, 없으면(화면) 같은 공고 번호로 카드·상세 모두 같은 한 장. */
export function resolveImage(profile: PhotoProfile, o: { seed?: number; assignedId?: string | null; usage?: ReadonlyMap<string, number>; images?: readonly ManagedImage[] } = {}): ManagedImage | null {
  const images = o.images ?? MANAGED
  const assigned = o.assignedId ? images.find((m) => m.id === o.assignedId) : undefined
  // 분류가 아직 없으면(AI 분류 전) 새로 고르지 않는다 — 이미 정해진 배정만 그대로 두고, 없으면 null(= 중립 이미지, 임의 배정 금지).
  if (profile.classified === false) {
    if (assigned?.workplace_ref && !profile.images?.includes(assigned.workplace_ref)) return null
    // 브랜드는 회사 이름·브랜드 표로 정해지므로 분류가 없어도 그 브랜드의 전용 사진 중 직무·환경을 가리지 않는 것(fits any)은 쓴다(대표 2026-12-23 '전용 사진이 있으면 그 사진'). 사업장 사진 배정은 그대로 먼저.
    if (profile.brandId != null && !assigned?.workplace_ref && assigned?.brand_id !== profile.brandId) {
      const own = selectImage(profile, images.filter((m) => m.brand_id === profile.brandId && !m.workplace_ref && m.fits === 'any')).image
      if (own) return own as ManagedImage
    }
    return assigned?.brand_id == null || assigned.brand_id === profile.brandId ? assigned ?? null : null
  }
  const sel = selectImage(profile, images, o.usage)
  // 이미 배정된 사진이 맞으면 그대로 — 단 지금 더 맞는 사진(사업장 사진 > 브랜드 전용 > 공용, 같은 종류면 더 높은 대조 단계)이 있으면 그 사진이 이긴다
  // (사진을 나중에 등록해도 기존 공고에 바로 쓰이게, 대표 2026-12-15. DB 배정 값은 바꾸지 않는다). 중립 배정은 맞는 사진이 생기면 비켜 준다.
  const level = (m?: ImageEntry | null) => (m?.workplace_ref ? 3 : m?.brand_id != null ? (m.illustrative ? 1 : 2) : 0)
  const fit = assigned ? auditAssigned(profile, assigned) : null
  const tierRank = (t?: string | null) => (t ? 'ABCDE'.indexOf(t) : 9)
  if (assigned && fit?.fit && !(assigned.neutral && sel.image)
    && (level(assigned) > level(sel.image) || (level(assigned) === level(sel.image) && tierRank(fit.tier) <= tierRank(sel.tier)))) return assigned
  if (o.usage || !sel.image) return sel.image as ManagedImage | null
  return sel.candidates[Math.abs(Math.trunc(o.seed || 0)) % sel.candidates.length] as ManagedImage
}
/** 저장된 사진 분류로 만든 공고 쪽 분류로 사진 파일을 고른다(화면용). 맞는 사진이 없거나 분류가 없으면 중립 이미지. */
export function managedPhoto(category: string | null | undefined, roleCode: string | null | undefined, seed: number, photoClass?: unknown, assignedId?: string | null, brandId?: number, images?: string[]): string {
  const profile = profileFromClass(category, roleCode, photoClass)
  return resolveImage({ ...profile, images, brandId: profile.brandId ?? brandId }, { assignedId, seed })?.file ?? NEUTRAL_PHOTO
}
/** 공고 쪽 분류 한 곳: 저장된 사진 분류(근무환경·생산 제품)를 그대로 옮긴다. 분류 칸이 없거나 모양이 틀리면 classified=false(새로 고르지 않음), 미확인(env·product 없음)이면 환경 한정 사진은 못 고른다. */
export function profileFromClass(category: string | null | undefined, roleCode: string | null | undefined, photoClass?: unknown): PhotoProfile {
  const pc: PhotoClass | null = readPhotoClass(photoClass)
  return { brandId: pc?.brand_id, industry: category, roleCode, env: pc?.env ?? null, envConfidence: pc?.env ? 'confirmed' : 'unknown', product: pc?.product ?? null, evidence: pc ? (pc.evidence ? [`ai:${pc.evidence}`] : ['ai:미확인']) : ['분류 없음'], classified: !!pc }
}
export const photoManifestData = MANIFEST

/** 이미지 종류(AI 그림/실제 사진) — 목록에 있는 사진만 안다. 표시 방식은 승인된 화면 변경이라 따로 한다. */
export function managedPhotoKind(file: string): 'stock' | 'ai' | undefined { return MANAGED.find((m) => m.file === file)?.kind }
/** AI 그림 표시 대상 판정(대표 2026-11-28) — 이미지 목록 kind='ai'인 우리 그림만. 기업 사진·브랜드 로고·실제 사진(stock)은 아니다. */
export const AI_PHOTO_LABEL = 'Ảnh minh họa (AI)'
export const isAiPhoto = (url?: string | null): boolean => !!url && managedPhotoKind(url) === 'ai'
/** 실제 공용 사진 표시(대표 2026-12-22 A안): 다른 곳에서 찍은 공용 사진(목록 kind='stock')을 그 회사 사업장으로 오해하지 않게 '참고 이미지' 표시.
 * 사업장 실제 사진(workplace_ref)·브랜드 전용 사진(brand_id)·중립 기본 이미지(khac)·기업이 올린 사진·로고는 표시하지 않는다. 브랜드에 맞춰 고른 공용 사진(illustrative)은 표시한다. */
export const STOCK_PHOTO_LABEL = 'Ảnh minh họa'
/** 사진 표시 문구 한 곳 — AI 그림이면 'Ảnh minh họa (AI)', 실제 공용 사진이면 'Ảnh minh họa', 그 밖에는 없음. */
export function photoLabel(url?: string | null): string | null {
  if (!url || url === NEUTRAL_PHOTO) return null
  const m = MANAGED.find((x) => x.file === url)
  if (!m) return null
  if (m.kind === 'ai') return AI_PHOTO_LABEL
  return m.workplace_ref || (m.brand_id && !m.illustrative) ? null : STOCK_PHOTO_LABEL
}

export interface PhotoJob {
  id?: string | number
  images?: string[]
  category?: string | null; subcategory?: string | null; company?: string | null; title?: string | null; description?: string | null
  occupationCode?: string | null; roleCodes?: string[]; primaryRoleCode?: string; representativeImageId?: string | null
  /** 저장된 사진 분류(local_jobs.photo_class, AI가 원문 전체에서 읽음) */ photoClass?: unknown
}
// 검색 메뉴의 복수 직무 판정은 사진에 사용하지 않는다.
export function photoCategory(job: PhotoJob) { return job.category }

export function jobPhotoProfile(job: PhotoJob, brands: BrandDefinition[] = []): PhotoProfile {
  const profile = profileFromClass(job.category, job.occupationCode, job.photoClass)
  profile.images = job.images
  if (!profile.brandId && brands.length) profile.brandId = brandFor({ company: job.company ?? '', title: job.title ?? '' }, brands)?.id
  return profile
}
export function jobPhotoUrl(job: PhotoJob, brands: BrandDefinition[] = []): string {
  return resolveImage(jobPhotoProfile(job, brands), { assignedId: job.representativeImageId, seed: Number(String(job.id ?? '').replace(/\D/g, '')) })?.file ?? NEUTRAL_PHOTO
}
