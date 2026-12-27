// 사진 분류(photo_class) — 대표 2026-12-14 "크롤링 시 기존 AI 판독에서 사진 배정에 필요한 근무환경·생산 제품을 분류해 저장, 사진 배정은 저장된 분류만 사용".
// 공고마다 한 번 AI가 원문 전체를 읽고 근무환경(env)·생산 제품(product)을 답하면 local_jobs.photo_class에 저장한다. 사진 배정(cardPhoto.jobPhotoProfile)은 이 값만 쓰며
// 별도 낱말 판정은 없다. 값 목록은 사진 목록(data/industry-photos/manifest.json)에서 읽으므로 사진 종류를 추가해도 이 코드를 고치지 않는다.
// 모양: {env, product, evidence, v:1} — env·product 모두 null이면 '미확인'(원문에 근거 없음). 칸 자체가 null이면 '아직 분류 안 함'(사진 배정 때 환경 한정 사진을 고르지 않는다).
// 시스템 검증은 하나: 환경·제품 답이 목록에 있고, 근거 구절이 원문에 글자 그대로 있어야 인정(지어낸 답 차단, 직업코드 AI와 같은 기준).
import MANIFEST from '../../data/industry-photos/manifest.json' with { type: 'json' }

export const PHOTO_CLASS_VERSION = 1
export const PHOTO_ENVS = Object.keys(MANIFEST.environment_groups)
/** 근무환경이 공장·창고인가(사진 목록의 업종 묶음 그대로). */
export const isFactoryEnv = (env) => MANIFEST.environment_groups[env] === 'san_xuat_xay_dung'
export const PHOTO_PRODUCTS = [...new Set(MANIFEST.images.map((i) => i.product).filter(Boolean))].sort()

const fold = (s) => String(s ?? '').normalize('NFC').trim().toLowerCase()

/** AI 지시문 조각(직업코드 둘째 호출과 단독 호출이 같이 쓴다 — 지시가 둘로 갈라지지 않게 한 곳). */
export const PHOTO_CLASS_PROMPT = `Also classify the place and the product, only from what the post says:
- "env": the work environment the hired person works in, one of: ${PHOTO_ENVS.join(', ')} — or null when the post does not say (use the duties and the products actually sold or manufactured in the full post. Never infer from the employer alone, benefits, transport or identity documents. A sales job alone is not a supermarket. ban_hang_sieu_thi requires a supermarket; ban_hang_dien_may requires appliance sales. Distinguish kitchen work from table service).
  nha_hang = restaurant/canteen kitchen or service, nha_hang_nuong = grill/BBQ, nha_hang_lau = hotpot, nha_hang_pho = noodle/pho shop, cafe = cafe/tea/coffee, ban_hang_* = a retail shop of that kind, nha_may = factory in general, nha_may_dien_tu = electronics factory, nha_may_nhua = plastics factory, kho_hang = warehouse/logistics, khach_san = hotel.
- "product": what a factory makes, one of: ${PHOTO_PRODUCTS.join(', ')} — or null (null for non-factory jobs and when the product is not written).
- "class_evidence": a short phrase copied exactly, character for character, from the post that shows the env/product. null if env and product are both null.`

/** AI 답(raw: {env, product, class_evidence}) → 저장 모양. 목록에 없는 값·원문에 없는 근거는 '미확인'으로 비운다(오류가 아니라 정보 없음). */
export function checkPhotoClass(raw, source) {
  const src = fold(source)
  let env = typeof raw?.env === 'string' && PHOTO_ENVS.includes(raw.env) ? raw.env : null
  let product = typeof raw?.product === 'string' && PHOTO_PRODUCTS.includes(raw.product) ? raw.product : null
  const ev = typeof raw?.class_evidence === 'string' ? raw.class_evidence.trim() : ''
  if ((env || product) && (!ev || !src.includes(fold(ev)))) { env = null; product = null }
  const exact = String(source ?? '').normalize('NFC')
  const at = ev ? fold(exact).indexOf(fold(ev)) : -1
  const evidence = (env || product) && at >= 0 ? exact.slice(at, at + ev.normalize('NFC').length) : null
  return { env, product, evidence, v: PHOTO_CLASS_VERSION }
}

/** 저장된 칸(local_jobs.photo_class)이 올바른 모양인가 — 화면·배정기·검사가 같이 쓴다. 아니면 null(= 분류 안 함으로 취급). */
export function readPhotoClass(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  if (v.v !== PHOTO_CLASS_VERSION) return null
  const env = v.env ?? null, product = v.product ?? null
  if (env !== null && !PHOTO_ENVS.includes(env)) return null
  if (product !== null && !PHOTO_PRODUCTS.includes(product)) return null
  const brand = Number.isSafeInteger(v.brand_id) && v.brand_id > 0 ? { brand_id: v.brand_id } : {}
  return { ...brand, env, product, evidence: typeof v.evidence === 'string' ? v.evidence : null, v: PHOTO_CLASS_VERSION }
}

/** 근거는 원문 대조에만 사용한다. 공개 칸에는 목록 값과 확인된 브랜드 번호만 기록한다. */
export function storedPhotoClass(value, brandId) {
  const pc = readPhotoClass(value)
  if (!pc) return null
  return { v: pc.v, env: pc.env, product: pc.product, ...(Number.isSafeInteger(brandId) && brandId > 0 ? { brand_id: brandId } : {}) }
}
