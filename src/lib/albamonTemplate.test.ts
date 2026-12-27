// 상세 ④ 모양(#563 데모, Lee 2026-11-10): 색은 업종마다 하나, 모양은 'box'. 사진은 카드와 같은 결정(cardPhoto.managedPhoto) — 저장된 사진 분류(photo_class)만 쓴다(대표 2026-12-14).
import { detailLook } from './albamonTemplate.ts'
import { industryPhotoUrl } from './cardPhoto.ts'
const eq = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)}`) }
const cls = (env: string | null, product: string | null = null) => ({ env, product, evidence: env || product ? '근거' : null, v: 1 })
// 종류를 모르는 공장(미확인)은 카드와 같은 중립 이미지 — 엉뚱한 공장 그림을 추측하지 않는다
eq(detailLook('san_xuat_xay_dung', 1, null, '8212', null, cls(null)).photo, industryPhotoUrl('san_xuat_xay_dung', '8212', cls(null)), 'unknown factory → same photo as card')
eq(detailLook('san_xuat_xay_dung', 6309, null, '8212', null, cls(null)).photo, '/images/industry/khac.jpg', 'unknown factory kind → neutral, never a guessed factory photo')
const a = detailLook('am_thuc_do_uong', 1), b = detailLook('am_thuc_do_uong', 2)
eq([a.bar, a.style], [b.bar, 'box'], 'same industry → same color, box style')
if (detailLook('am_thuc_do_uong', 1).bar === detailLook('san_xuat_xay_dung', 1).bar) throw new Error('different industries → different colors')
// 공장 ④ 그림 = 카드 사진(같은 공고 번호면 같은 한 장; 고정 배정 번호가 있으면 번호와 무관하게 같은 한 장)
for (const seed of [1, 2, 3]) eq(detailLook('san_xuat_xay_dung', seed, null, '8212', null, cls('nha_may_dien_tu')).photo, industryPhotoUrl('san_xuat_xay_dung', '8212', cls('nha_may_dien_tu'), null, seed), `factory detail = card photo for the same job number (seed ${seed})`)
for (const seed of [1, 2, 3]) eq(detailLook("san_xuat_xay_dung", seed, null, "8212", "template-07-dientu", cls("nha_may_dien_tu")).photo, industryPhotoUrl("san_xuat_xay_dung", "8212", cls("nha_may_dien_tu"), "template-07-dientu", seed), `assigned factory photo (seed ${seed})`)
// 분류가 없으면(AI 분류 전) 상세도 새로 고르지 않는다 — 중립
eq(detailLook('am_thuc_do_uong', 1, null, '5131', null, undefined).photo, '/images/industry/khac.jpg', 'no stored class → neutral')
console.log('albamonTemplate: industry color, box style, stored-class photos passed')

// 상세 ④ 그림도 카드 사진과 같은 저장된 분류
{
  const ph = (cat: string, c: unknown, seed = 1, role = '5131') => detailLook(cat, seed, null, role, null, c).photo
  eq(ph('am_thuc_do_uong', cls('cafe')), '/images/industry/ordering_cafe/ordering_cafe_001.webp', 'cafe → cafe photo')
  eq(ph('quan_ly_ban_hang', cls('ban_hang_noi_that'), 1, '5223'), '/images/industry/ban_hang_noi_that.jpg', 'furniture store photo')
  eq(ph('am_thuc_do_uong', cls('nha_hang_nuong')), '/images/industry/serving_bbq_restaurant/serving_bbq_restaurant_001.webp', 'grill restaurant')
  for (const seed of [1, 2, 3, 4]) if (ph('am_thuc_do_uong', cls('nha_hang'), seed) === '/images/template/02c-an-uong.jpg') throw new Error('plain restaurant never gets the pho kitchen')
  eq(ph('am_thuc_do_uong', cls('nha_hang_pho')), '/images/industry/ordering_noodle_restaurant/ordering_noodle_restaurant_002.webp', 'pho shop → noodle restaurant photo')
  eq(ph('quan_ly_ban_hang', cls(null), 0, '5223'), '/images/industry/khac.jpg', 'unconfirmed shop kind cannot imply a supermarket')
  eq(ph('san_xuat_xay_dung', cls('nha_may', 'may'), 1, '8212'), '/images/template/07-may.jpg', 'garment factory')
}
console.log('albamonTemplate: stored-class detail photos passed')
