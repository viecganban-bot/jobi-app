import { matchImage, selectImage, auditAssigned, codeStartsWith, type ImageEntry, type PhotoProfile } from './imageMatch.ts'
import { jobPhotoProfile, photoManifestData, managedPhoto } from './cardPhoto.ts'

// 대표 이미지 새 대조(2026-12-14 재설계) — 거부 규칙·단계·Google 근거·12월 8일 규정 보호·실제 목록 자기 선택.
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
const rv = { by: 't', at: '2026-12-14' }
const img = (o: Partial<ImageEntry> & { id: string }): ImageEntry => ({ file: `/${o.id}.jpg`, group: 'am_thuc_do_uong', kind: 'ai', origin: 'test-origin', review: rv, ...o })
const prof = (o: Partial<PhotoProfile> = {}): PhotoProfile => ({ industry: 'am_thuc_do_uong', roleCode: '5131', env: 'nha_hang', envConfidence: 'confirmed', product: null, evidence: [], ...o })
const reason = (p: PhotoProfile, i: ImageEntry) => { const m = matchImage(p, i); return m.ok ? m.tier : m.reason }

// 직무 코드: 공고 코드가 사진 코드로 시작할 때만(거꾸로 접두 일치 없음)
eq(codeStartsWith('5131', ['5131']), true, 'same code')
eq(codeStartsWith('51312', ['5131']), true, 'longer job code under photo code')
eq(codeStartsWith('5', ['5131']), false, 'short job code never matches a detailed photo')
eq(codeStartsWith('51', ['5131']), false, 'short job code 51')
eq(codeStartsWith(null, ['5131']), false, 'no job code')

const serving = img({ id: 's', roles: ['5131'], env: 'nha_hang' })
eq(reason(prof(), serving), 'A', 'job + env exact')
eq(reason(prof({ roleCode: '5' }), serving), 'job-mismatch', 'defect 3: code 5 no longer pulls serving photos')
eq(reason(prof({ roleCode: '9402' }), serving), 'job-mismatch', 'other job rejected')
eq(reason(prof({ env: 'cafe' }), serving), 'env-mismatch', 'other environment rejected')
eq(reason(prof({ env: 'nha_hang', envConfidence: 'unconfirmed' }), serving), 'env-unconfirmed', 'Google-only environment never confirms')
eq(reason(prof({ env: null, envConfidence: 'conflict' }), serving), 'env-mismatch', 'conflicting evidence → no environment photo')
eq(reason(prof({ env: null, envConfidence: 'unknown' }), serving), 'env-mismatch', 'unknown environment → no environment photo')
eq(reason(prof({ env: 'nha_may_dien_tu', roleCode: '9321', industry: 'san_xuat_xay_dung' }), img({ id: 'e', group: 'san_xuat_xay_dung', roles: ['9321'], env: 'nha_may', envs: ['nha_may', 'nha_may_dien_tu'] })), 'B', 'explicit substitute environment (data, not code)')
eq(reason(prof({ env: 'nha_may', roleCode: '9321', industry: 'san_xuat_xay_dung' }), img({ id: 'e2', group: 'san_xuat_xay_dung', roles: ['9321'], env: 'nha_may_dien_tu' })), 'env-mismatch', 'no substitute unless the photo says so')
// 직무 사진 + 환경 미특정: 같은 직무 대체 사진(C) — 환경이 확정된 공고에도 정확한 사진이 없으면 쓰고, 정확한 사진 부족은 따로 기록(대표 2026-12-15 서브 생략 취소)
const salon = img({ id: 'salon', group: 'dich_vu', roles: ['514'], env: null })
eq(reason(prof({ roleCode: '5141', industry: 'dich_vu', env: null, envConfidence: 'unknown' }), salon), 'C', 'job photo without environment, environment unknown')
eq(reason(prof({ roleCode: '5141', industry: 'dich_vu', env: 'khach_san' }), salon), 'C', 'same-role photo without environment is a fallback for a confirmed environment')
{
  const { isExactImage } = await import('./imageMatch.ts')
  const p = prof({ roleCode: '5141', industry: 'dich_vu', env: 'khach_san' })
  eq(isExactImage(p, salon, 'C'), false, 'fallback on a confirmed environment is not exact (shortage recorded)')
  eq(isExactImage(prof({ roleCode: '5141', industry: 'dich_vu', env: null, envConfidence: 'unknown' }), salon, 'C'), true, 'same-role photo is the best possible when environment is unknown')
  const exact = img({ id: 'x', group: 'dich_vu', roles: ['514'], env: 'khach_san' })
  eq(isExactImage(p, exact, 'A'), true, 'same role + same environment is exact')
  // 순서: 같은 직무 정확(A) → 같은 직무 유사 환경(B) → 같은 직무 환경 미특정(C) → 같은 환경 일반(D) → 같은 업종(E) → 중립
  const general = img({ id: 'g', group: 'dich_vu', roles: [], env: null, fits: 'any' })
  const envGeneral = img({ id: 'eg', group: 'dich_vu', roles: [], env: 'khach_san', fits: 'any' })
  eq(selectImage(p, [general, envGeneral, salon]).image?.id, 'salon', 'same role before environment-general and industry photos')
  eq(selectImage(p, [general, envGeneral]).image?.id, 'eg', 'environment-general before industry-general')
  eq(selectImage(p, [general]).image?.id, 'g', 'industry-general last before neutral')
  eq(selectImage(p, [exact, salon]).image?.id, 'x', 'exact photo beats the fallback')
}
// 환경 일반: fits 필수·환경 일치
const hall = img({ id: 'hall', env: 'nha_hang', fits: 'any' })
eq(reason(prof({ roleCode: '4221' }), hall), 'D', 'environment-general photo for a misclassified job (A-2 kept, fits any)')
eq(reason(prof({ roleCode: null }), hall), 'D', 'environment-general photo when job code unknown')
eq(reason(prof(), { ...hall, fits: undefined }), 'fit-mismatch', 'general photo must declare fits')
const crew = img({ id: 'crew', group: 'san_xuat_xay_dung', env: 'nha_may', fits: ['81', '93'] })
eq(reason(prof({ roleCode: '9329', env: 'nha_may', industry: 'san_xuat_xay_dung' }), crew), 'D', 'fits list matches job')
eq(reason(prof({ roleCode: '4311', env: 'nha_may', industry: 'san_xuat_xay_dung' }), crew), 'fit-mismatch', 'worker-scene photo not for an office job')
eq(reason(prof({ roleCode: null, env: 'nha_may', industry: 'san_xuat_xay_dung' }), crew), 'fit-mismatch', 'worker-scene photo needs a known fitting job')
// 업종 일반(환경 없음): 업종이 같을 때만
const desk = img({ id: 'desk', group: 'van_phong', fits: 'any' })
eq(reason(prof({ industry: 'van_phong', roleCode: '4406', env: null, envConfidence: 'unknown' }), desk), 'E', 'industry-general photo')
eq(reason(prof({ industry: 'dich_vu', roleCode: '540', env: null, envConfidence: 'unknown' }), desk), 'industry-mismatch', 'other industry rejected')
// 제품
const snack = img({ id: 'snack', group: 'san_xuat_xay_dung', env: 'nha_may', fits: ['93'], product: 'food-banhkeo' })
eq(reason(prof({ roleCode: '9321', env: 'nha_may', industry: 'san_xuat_xay_dung', product: null }), snack), 'product-mismatch', 'product photo needs the same product')
eq(reason(prof({ roleCode: '9321', env: 'nha_may', industry: 'san_xuat_xay_dung', product: 'food-banhkeo' }), snack), 'D', 'same product')

// 선택: 단계 순서·가장 적게 쓴 사진·후보 없음(중립)
const set = [hall, serving, img({ id: 's2', roles: ['5131'], env: 'nha_hang' })]
eq(selectImage(prof(), set).image?.id, 's', 'tier A first, list order')
eq(selectImage(prof(), set, new Map([['s', 3]])).image?.id, 's2', 'least used in the same tier')
eq(selectImage(prof({ roleCode: '9402' }), set).image?.id, 'hall', 'other job → environment-general photo, never a different job photo')
eq(selectImage(prof({ roleCode: '9402', env: 'cafe' }), set).image, null, 'no fitting photo → neutral + production list')
eq(selectImage(prof({ roleCode: '9402', env: 'cafe' }), set).rejected['env-mismatch'] > 0, true, 'rejection reasons are counted for the production list')
// 기존 고정 배정 점검
eq(auditAssigned(prof(), serving).fit, true, 'assigned photo still fits')
eq(auditAssigned(prof({ roleCode: '9402' }), serving), { fit: false, reason: 'job-mismatch' }, 'assigned photo of another job is flagged')
eq(auditAssigned(prof(), undefined), { fit: false, reason: 'image-missing' }, 'assigned id not in the list')
eq(auditAssigned(prof(), img({ id: 'n', group: 'khac', neutral: true })).fit, true, 'neutral assignment is fine')

// 환경 근거 합치기(Google 단독 불가)
for (const confidence of ['unknown','unconfirmed','conflict'] as const) {
  eq(matchImage(prof({ envConfidence: confidence }), img({ id: 'unconfirmed', roles: ['5131'], env: 'nha_hang' })).ok, false, 'no environment inference from unconfirmed input')
}
// 공고 프로필 — 저장된 사진 분류만 옮긴다(#7513 Vinamilk: 원문 우대 문구의 가게 낱말·Google 종류는 환경을 만들지 못한다, 대표 2026-12-14)
const cls = (env: string | null, product: string | null = null) => ({ env, product, evidence: env || product ? '근거' : null, v: 1 })
const vinamilk = { category: 'quan_ly_ban_hang', company: 'Công ty ABC', title: 'Quản lý cửa hàng', description: 'Ưu đãi nhân viên mua hàng tại cửa hàng điện máy / di động', occupationCode: '5223' }
eq(jobPhotoProfile(vinamilk).env, null, 'body shop words are not the workplace')
eq(jobPhotoProfile(vinamilk).classified, false, 'no stored class → not classified (no new pick)')
eq(jobPhotoProfile({ ...vinamilk, photoClass: cls(null) }).classified, true, 'stored unknown class is classified (unconfirmed environment)')
const stored = jobPhotoProfile({ ...vinamilk, photoClass: cls('ban_hang_dien_may') })
eq([stored.env, stored.envConfidence], ['ban_hang_dien_may', 'confirmed'], 'stored environment is confirmed')
eq(reason(jobPhotoProfile({ ...vinamilk, photoClass: cls(null) }), img({ id: 'em', group: 'quan_ly_ban_hang', roles: ['5223'], env: 'ban_hang_dien_may' })), 'env-mismatch', 'unconfirmed environment gets no shop-specific photo')

// 실제 목록 — 기존 결함 3개가 구조상 사라졌는지
const all = (photoManifestData as unknown as { images: ImageEntry[] }).images
const cafeKitchen = jobPhotoProfile({ category: 'am_thuc_do_uong', company: 'Highlands Coffee', title: 'Phụ bếp quán cà phê', occupationCode: '9402', photoClass: cls('cafe') })
const sel1 = selectImage(cafeKitchen, all)
eq(sel1.image, null, 'defect 2: cafe kitchen assistant never gets the barista photo → neutral')
const shortCode = selectImage(prof({ roleCode: '5' }), all)
eq(shortCode.candidates.every((c) => !c.roles?.length), true, 'defect 3: short code gets only environment-general photos (never a job photo)')
eq(shortCode.image?.id.startsWith('legacy-nha_hang_chung') || shortCode.image?.id.startsWith('template-02'), true, 'defect 3: restaurant hall picture')
// 모든 사진은 자기 분류로 만든 공고에 후보가 되어야 한다(선택 불가 사진 = 분류 모순)
for (const m of all.filter((x) => !x.neutral)) {
  const roleCode = m.roles?.length ? m.roles[0] : Array.isArray(m.fits) ? m.fits[0] : null
  const self: PhotoProfile = { brandId: m.brand_id, industry: m.group, roleCode, env: m.env ?? null, envConfidence: m.env ? 'confirmed' : 'unknown', product: m.product ?? null, evidence: [] }
  const r = matchImage(self, m)
  if (!r.ok) throw new Error(`${m.id}: not selectable by its own tags (${r.reason}) — classification contradiction`)
}
// 중립 이미지는 목록에 한 줄이고 직무·업종을 말하지 않는다
eq(all.filter((m) => m.neutral).map((m) => m.id), ['neutral-khac'], 'one neutral image')
// 화면이 고르는 사진(managedPhoto)은 언제나 대조를 통과한 사진이거나 중립 이미지다 — 다른 업종·직무 사진이 기본 사진으로 나오지 않는다.
for (const code of ['5131', '5230', '9112', '9402', '540', '5223', '4406', '9621', '8344', '25', '22', '9321']) {
  for (const env of [null, 'nha_hang', 'cafe', 'nha_may', 'kho_hang', 'ban_hang_dien_thoai'] as const) {
    for (const g of ['am_thuc_do_uong', 'dich_vu', 'van_phong', 'quan_ly_ban_hang', 'san_xuat_xay_dung', 'lai_xe_giao_hang', 'cntt_ky_thuat']) {
      const f = managedPhoto(g, code, 1, cls(env))
      const hit = all.find((m) => m.file === f && !m.neutral)
      if (hit && !matchImage(prof({ industry: g, roleCode: code, env, envConfidence: env ? 'confirmed' : 'unknown' }), hit).ok) throw new Error(`screen picked a non-matching photo: ${g}/${code}/${env} → ${hit.id}`)
    }
  }
}
console.log('imageMatch: reject rules, tiers, Google evidence, 12-08 protection and self-selection passed')
