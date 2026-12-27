/**
 * 대표 이미지 대조 — 대표 2026-12-14 재설계(docs/plans/2026-12-14-image-system-redesign.md §5).
 * 사진 쪽 분류(목록 한 줄: 직무 코드·근무환경·장면·확인 기록)와 공고 쪽 분류(프로필: 업종·직무 코드·근무환경·확정 정도)는 서로 모르는 채 따로 매겨지고,
 * 이 파일의 함수 하나(matchImage)에서만 만난다. 순수 함수 — 화면·DB·네트워크를 모른다.
 * 거부 규칙은 예외 없음: 직무가 다른 사진·확정되지 않은 환경의 환경 특정 사진·장면 확인 기록이 없는 사진은 기본 사진 단계에서도 배정하지 않는다.
 */

/** 사진 한 장의 분류(목록 manifest.json 한 줄). 칸 이름은 기존 목록(group·roles·env)을 그대로 쓰고 새 칸만 더했다. */
export interface ImageEntry {
  id: string
  /** 전용 사진은 활성 브랜드의 고유 번호가 같을 때만 쓴다. */
  brand_id?: number
  /** 브랜드 공고에 쓰되 그 브랜드의 실제 사진은 아닌 공용 사진(대표 2026-12-23). 화면에 '참고 이미지'를 표시하고, 실제 브랜드 사진이 등록되면 비켜 준다. */
  illustrative?: boolean
  /** 공고에 첨부된 검수 완료 실사 원본의 저장 경로. */
  workplace_ref?: string
  file: string
  /** 업종(category). 직무 코드가 없는 '업종 일반' 사진의 업종 대조에만 쓴다. */
  group: string
  /** 장면 속 직무의 공식 코드 앞자리. 빈 목록·없음 = 직무를 말하지 않는 '환경 일반' 사진. */
  roles?: string[]
  /** 장면의 근무환경(cardPhoto.ENV_KEYS 중 하나). null/없음 = 환경 특정 불가. */
  env?: string | null
  /** 이 사진을 써도 되는 환경 목록(첫째 = env). 대체 사용 범위를 사진에 적는다(예: 전자 공장 사진 → 일반 공장도 허용). */
  envs?: string[]
  /** 직무가 달라도 써도 되는 코드 앞자리(사진이 명시한 것만). */
  also_roles?: string[]
  /** 환경 일반 사진 전용: 'any'(사람이 특정 일을 하는 장면이 없음) 또는 맞는 직무 코드 앞자리 목록. 없으면 후보가 아니다. */
  fits?: 'any' | string[]
  /** 공장 제품 종류(FACTORY_PHOTOS 이름에서 '07-'을 뗀 것). 있으면 같은 제품 공고에만. */
  product?: string
  /** 중립 이미지(직무·업종을 말하지 않음). 대조에서는 제외하고 마지막 단계에서만 쓴다. */
  neutral?: boolean
  /** 실제로 보이는 장면 한 줄. 분류 근거는 파일 이름이 아니라 이 장면이다. */
  scene?: string
  /** 장면을 눈으로 보고 위 칸을 확정한 기록. 없으면 배정 후보가 아니다. */
  review?: { by: string; at: string; via?: string }
  /** 'v2' = 새 대조에서만 쓰는 사진(옛 선택은 건너뜀). 새 대조로 전환할 때 지운다. */
  stage?: string
  kind: 'stock' | 'ai'
  source?: string
  origin?: string
  sha256?: string
}

export type EnvConfidence = 'confirmed' | 'unconfirmed' | 'conflict' | 'unknown'

/** 공고 쪽 분류(저장하지 않는 계산값). */
export interface PhotoProfile {
  brandId?: number
  images?: readonly string[]
  industry: string | null | undefined
  roleCode: string | null | undefined
  env: string | null
  envConfidence: EnvConfidence
  /** 공장 제품 종류(FACTORY_PHOTOS 이름에서 '07-'을 뗀 것) 또는 null */
  product: string | null
  /** 판정 근거(로그·dry-run 표시용) */
  evidence: string[]
  /** 저장된 사진 분류(photo_class)가 있는가. false면 새 사진을 고르지 않는다(임의 배정 금지, 대표 2026-12-14). 생략 = 분류 상태를 따지지 않음(시험·옛 호출). */
  classified?: boolean
}

export type RejectReason = 'workplace-mismatch' | 'brand-mismatch' | 'industry-mismatch' | 'job-mismatch' | 'fit-mismatch' | 'product-mismatch' | 'env-mismatch' | 'env-unconfirmed'
export type Tier = 'A' | 'B' | 'C' | 'D' | 'E'
export type MatchResult = { ok: true; tier: Tier; productMatch: boolean } | { ok: false; reason: RejectReason }

const TIER_ORDER: Record<Tier, number> = { A: 0, B: 1, C: 2, D: 3, E: 4 }

/** 공고 직무 코드가 사진 코드로 **시작**할 때만 일치(사진 코드가 더 넓거나 같음). 공고 코드가 사진 코드보다 짧으면(`5`·`51`) 일치가 아니다. */
export function codeStartsWith(roleCode: string | null | undefined, codes: readonly string[] | undefined): boolean {
  const c = String(roleCode ?? '')
  return !!c && !!codes?.some((x) => !!x && c.startsWith(x))
}

/** 사진 한 장이 이 공고에 쓸 수 있는지. 거부 사유는 코드로 돌려준다(점검 표·시험이 같은 코드를 읽는다). */
export function matchImage(profile: PhotoProfile, img: ImageEntry): MatchResult {
  if (img.workplace_ref && (img.kind !== 'stock' || !img.review || !Array.isArray(profile.images) || !profile.images.includes(img.workplace_ref))) return { ok: false, reason: 'workplace-mismatch' }
  if (img.brand_id != null && img.brand_id !== profile.brandId) return { ok: false, reason: 'brand-mismatch' }
  if (img.neutral) return { ok: false, reason: 'industry-mismatch' }
  const roles = img.roles ?? []
  const jobSpecific = roles.length > 0
  if (jobSpecific) {
    if (!codeStartsWith(profile.roleCode, roles) && !codeStartsWith(profile.roleCode, img.also_roles)) return { ok: false, reason: 'job-mismatch' }
  } else if (img.fits !== 'any' && !(Array.isArray(img.fits) && codeStartsWith(profile.roleCode, img.fits))) {
    return { ok: false, reason: 'fit-mismatch' }
  }
  if (img.product && profile.product !== img.product) return { ok: false, reason: 'product-mismatch' }
  if (img.env) {
    // 환경 특정 사진: 공고 환경이 확정일 때만(Google 종류만 있거나 근거가 충돌하면 안 씀).
    if (profile.envConfidence !== 'confirmed') return { ok: false, reason: profile.envConfidence === 'unconfirmed' ? 'env-unconfirmed' : 'env-mismatch' }
    const allowed = img.envs?.length ? img.envs : [img.env]
    if (!profile.env || !allowed.includes(profile.env)) return { ok: false, reason: 'env-mismatch' }
    return { ok: true, tier: jobSpecific ? (profile.env === img.env ? 'A' : 'B') : 'D', productMatch: !!img.product }
  }
  // 환경을 말하지 않는 사진
  if (jobSpecific) {
    // 직무 사진인데 환경을 말하지 않음: 같은 직무 대체 사진(C) — 정확한 환경 사진(A·B)이 없을 때만 고르고, 정확한 사진 부족은 점검이 따로 기록한다(대표 2026-12-15).
    // 다른 환경이라고 적힌 직무 사진(예: 가전 판매에 마트 사진)은 위에서 그대로 거부한다.
    return { ok: true, tier: 'C', productMatch: false }
  }
  // 업종 일반(직무·환경을 말하지 않음): 업종이 같아야 한다.
  if (!profile.industry || profile.industry !== img.group) return { ok: false, reason: 'industry-mismatch' }
  return { ok: true, tier: 'E', productMatch: false }
}

export interface Selection {
  /** 고른 사진(없으면 중립 이미지를 써야 함) */
  image: ImageEntry | null
  tier: Tier | null
  /** 같은 단계의 후보 전체(보기용) */
  candidates: ImageEntry[]
  /** 사진마다 거부 사유 집계(제작 필요 목록·점검 표용) */
  missingEnvironment: boolean
  rejected: Record<string, number>
}

/** 가장 높은 단계의 후보 중 `usage`가 가장 적은 사진(같으면 목록 순서). 후보가 없으면 image=null → 중립 이미지 + 제작 필요 목록. */
export function selectImage(profile: PhotoProfile, images: readonly ImageEntry[], usage?: ReadonlyMap<string, number>): Selection {
  let missingEnvironment = false
  const rejected: Record<string, number> = {}
  const ok: Array<{ img: ImageEntry; tier: Tier; productMatch: boolean }> = []
  for (const img of images) {
    const m = matchImage(profile, img)
    if (m.ok) ok.push({ img, tier: m.tier, productMatch: m.productMatch })
    else if (!img.neutral) {
      if (!profile.env && img.roles?.length && m.reason === 'env-mismatch') missingEnvironment = true
      rejected[m.reason] = (rejected[m.reason] ?? 0) + 1
    }
  }
  if (!ok.length) return { image: null, tier: null, candidates: [], rejected, missingEnvironment }
  const rank = (x: { img: ImageEntry; tier: Tier; productMatch: boolean }) => TIER_ORDER[x.tier] * 4 + (x.productMatch ? 0 : 2) + (x.img.group === profile.industry ? 0 : 1) // 같은 단계면 만든 종류 일치 → 같은 업종 순
  const site = ok.filter(x => x.img.workplace_ref)
  const branded = ok.filter(x => x.img.brand_id != null)
  const real = branded.filter(x => !x.img.illustrative)
  const dedicated = real.length ? real : branded
  const pool = site.length ? site : dedicated.length ? dedicated : ok
  const best = Math.min(...pool.map(rank))
  const top = pool.filter((x) => rank(x) === best)
  const image = top.reduce((a, b) => ((usage?.get(b.img.id) ?? 0) < (usage?.get(a.img.id) ?? 0) ? b : a)).img
  return { image, tier: top[0].tier, candidates: top.map((x) => x.img), rejected, missingEnvironment }
}

/** 이미 배정된 사진이 지금 공고에 맞는지(기존 고정 배정 점검). */
/** 정확한 사진인가 — 사업장 실제 사진·브랜드 전용 사진·같은 직무+같은 환경(A), 또는 공고 환경이 미확인일 때 같은 직무 사진(C).
 *  그 밖의 단계(B 유사 환경·C 환경 확정 공고의 환경 미특정 직무 사진·D 환경 일반·E 업종 일반)는 대체 사진이며, 정확한 사진 부족으로 따로 기록한다(대표 2026-12-15). */
export function isExactImage(profile: PhotoProfile, img: ImageEntry, tier: Tier | null | undefined): boolean {
  if (img.neutral) return false
  return !!img.workplace_ref || (img.brand_id != null && !img.illustrative) || tier === 'A' || (tier === 'C' && profile.envConfidence !== 'confirmed')
}

export function auditAssigned(profile: PhotoProfile, assigned: ImageEntry | undefined): { fit: boolean; reason?: RejectReason | 'image-missing'; tier?: Tier } {
  if (!assigned) return { fit: false, reason: 'image-missing' }
  if (assigned.neutral) return { fit: true }
  const m = matchImage(profile, assigned)
  return m.ok ? { fit: true, tier: m.tier } : { fit: false, reason: m.reason }
}
