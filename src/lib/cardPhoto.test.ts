import type { ManagedImage } from './cardPhoto.ts'
// 업종 대표 사진 주소 — 근무환경·생산 제품은 AI가 원문 전체를 읽어 저장한 사진 분류(photo_class)만 쓴다(대표 2026-12-14).
// 회사 이름·제목 낱말로 가게·공장 종류를 다시 판정하지 않는다: 분류가 없으면 새로 고르지 않고(중립), 분류가 '미확인'이면 환경 한정 사진을 고르지 않는다.
import { industryPhotoUrl as u, jobPhotoProfile, photoCategory } from './cardPhoto.ts'
function eq(got: unknown, want: unknown, name: string) { if (got !== want) throw new Error(`${name}: ${got} ≠ ${want}`) }
const cls = (env: string | null, product: string | null = null) => ({ env, product, evidence: env || product ? '근거' : null, v: 1 })

// ① 저장된 분류 → 그 환경·제품 사진
eq(u('am_thuc_do_uong', null, cls('nha_hang_nuong')), '/images/industry/nha_hang_nuong.jpg', '고깃집 → 고깃집 사진')
eq(u('am_thuc_do_uong', null, cls('nha_hang_lau')), '/images/industry/nha_hang_lau.jpg', '훠궈 → 훠궈 사진')
eq(u('am_thuc_do_uong', null, cls('nha_hang')), '/images/industry/nha_hang_chung.jpg', '식당 → 일반 식당 사진')
eq(u('am_thuc_do_uong', '5132', cls('cafe')), '/images/industry/barista_cafe/barista_cafe_001.webp', '카페 + 바리스타 직무 → 바리스타 사진')
eq(u('san_xuat_xay_dung', '8212', cls('nha_may', 'food-banhkeo')), '/images/template/07-food-banhkeo.jpg', '과자 공장 → 과자 공장 그림')
eq(u('san_xuat_xay_dung', '8212', cls('nha_may_nhua')), '/images/template/07-nhua-ep.jpg', '플라스틱 공장 → 플라스틱 사진')
eq(u('quan_ly_ban_hang', null, cls('ban_hang_dien_may')), '/images/industry/ban_hang_dien_may.jpg', '가전 매장')
eq(u('quan_ly_ban_hang', null, cls('ban_hang_noi_that')), '/images/industry/ban_hang_noi_that.jpg', '매트리스·가구 매장')
eq(u('quan_ly_ban_hang', '5222', cls('ban_hang_dien_thoai')), '/images/industry/ban_hang_dien_thoai.jpg', '휴대전화 매장')
// ② '미확인'(원문에 근거 없음): 환경 한정 사진은 고르지 않는다 — 업종 기본 사진이나 중립 이미지
eq(u('quan_ly_ban_hang', '5222', cls(null)), '/images/industry/khac.jpg', '판매 환경 미확인 → 마트로 추측하지 않음')
eq(u('san_xuat_xay_dung', '8212', cls(null)), '/images/industry/khac.jpg', '공장 종류 미확인 → 중립(엉뚱한 공장 그림 금지)')
// ③ 분류 칸이 없거나 모양이 틀림(AI 분류 전): 새로 고르지 않는다 — 임의 배정 금지. 이미 정해진 배정만 그대로.
eq(u('am_thuc_do_uong', '5132', undefined), '/images/industry/khac.jpg', '분류 없음 → 중립')
eq(u('am_thuc_do_uong', '5132', { env: 'cafe' }), '/images/industry/khac.jpg', '모양이 틀린 분류 → 분류 없음과 같음')
eq(u('am_thuc_do_uong', '5132', { env: 'does_not_exist', product: null, v: 1 }), '/images/industry/khac.jpg', '목록에 없는 환경 값 → 분류 없음과 같음')
eq(u('san_xuat_xay_dung', '8212', undefined, 'template-07-nhua-ep'), '/images/template/07-nhua-ep.jpg', '분류 없음이어도 이미 정해진 배정은 유지')
eq(u('san_xuat_xay_dung'), '/images/industry/khac.jpg', '직무·분류 없음 → 중립')
eq(u('other'), '/images/industry/khac.jpg', '알 수 없는 업종 → khac')
eq(u(undefined), '/images/industry/khac.jpg', '없음 → khac')

// ④ 공고 쪽 분류는 저장된 값만 옮긴다(회사 이름·제목·원문은 보지 않는다)
const base = { category: 'quan_ly_ban_hang', company: 'Thế Giới Di Động', title: 'Nhà hàng nướng tuyển quản lý', description: 'Nhà máy ép nhựa', primaryRoleCode: '5222' }
const noClass = jobPhotoProfile(base)
eq(noClass.classified, false, '분류 없음 표시')
eq(noClass.env, null, '낱말(Thế Giới Di Động·nướng·nhựa)로 환경을 만들지 않음')
const withClass = jobPhotoProfile({ ...base, photoClass: cls('ban_hang_dien_thoai') })
eq(withClass.classified, true, '분류 있음')
eq(withClass.env, 'ban_hang_dien_thoai', '저장된 환경 그대로')
eq(withClass.envConfidence, 'confirmed', '저장된 환경은 확정')
// 복수 직무 업종 선택도 저장된 분류만: 환경 업종 또는 대표 직무
eq(photoCategory({ category: 'khac', roleCodes: ['5131', '8212'], primaryRoleCode: '8212', photoClass: cls('nha_hang') }) !== undefined, true, '복수 직무 업종 계산')

// ⑤ 영구 강제: 사진 코드가 낱말로 가게·공장 종류를 다시 판정하는 길(낱말표·판정 함수)을 다시 만들지 못한다
const fsModule = 'node:fs' // 기존 시험(addressReader.test.ts)과 같은 방식 — tsc가 node 모듈 형식을 보지 않게
const { readFileSync } = await import(fsModule)
const src: string = readFileSync(new URL('./cardPhoto.ts', import.meta.url), 'utf8')
for (const banned of ['photoEnvironment', 'factoryPhotos', 'FACTORY_PHOTOS', 'NUONG_WORDS', 'RESTAURANT_WORDS', 'CAFE_WORDS', 'shopKindOf', 'googleEnvFromTypes', 'combineEnvironment']) {
  if (src.includes(banned)) throw new Error(`cardPhoto.ts에 낱말 판정(${banned})이 다시 생김 — 사진 분류는 AI가 저장한 photo_class만 쓴다(대표 2026-12-14)`)
}
console.log('cardPhoto ok')

// 같은 공고는 고정 배정 전에도 카드와 상세가 같은 후보를 고른다.
{
  const { jobPhotoUrl, resolveImage } = await import('./cardPhoto.ts')
  const { detailLook } = await import('./albamonTemplate.ts')
  const { assembleBrands } = await import('./brandRows.ts')
  const job = { id: 'sb-23', company: 'Test Alias', title: 'Phục vụ', category: 'am_thuc_do_uong', occupationCode: '5131', photoClass: cls('nha_hang_pho') }
  eq(jobPhotoUrl(job), detailLook(job.category, 23, null, job.occupationCode, null, job.photoClass).photo, 'same job, same photo')
  const brands = assembleBrands([{ id: 7, name: 'Test', domain: 'example.org', category: 'restaurant' }], [{ brand_id: 7, alias: job.company }])
  const profile = jobPhotoProfile(job, brands)
  eq(profile.brandId, 7, 'shared alias lookup')
  const images = ['generic', 'dedicated'].map(id => ({ id, file: id, kind: 'ai' as const, group: job.category, roles: ['5131'], env: 'nha_hang_pho' as const, ...(id === 'generic' ? {} : { brand_id: 7 }) }))
  eq(resolveImage(profile, { images })?.id, 'dedicated', 'brand preferred over matching generic')
  eq(resolveImage({ ...profile, brandId: 8 }, { images, assignedId: 'dedicated' })?.id, 'generic', 'wrong brand cannot leak')
  eq(resolveImage({ ...profile, roleCode: '5120' }, { images }), null, 'brand never overrides role')
  eq(resolveImage({ ...profile, classified: false }, { images }), null, 'no new assignment without class')
}

// 저장값으로 재현. 외부 AI·운영 DB 호출 없음. 사례의 원문 전체를 대신하지 않는다.
{
  const { jobPhotoUrl, resolveImage } = await import('./cardPhoto.ts')
  const { checkPhotoClass } = await import('./photoClass.mjs')
  const { jobRepresentativeImageUrl, jobSubPhotoUrl, jobImagePublicUrl } = await import('./companyLogo.ts')
  const { assembleBrands } = await import('./brandRows.ts')
  const { brandLogoFor } = await import('./brandLogo.ts')
  const brands = assembleBrands([{ id: 8, name: 'Demo', domain: 'example.org', category: 'retail' }], [{ brand_id: 8, alias: 'Demo Store' }])
  const sales = { id: 'sb-7854', company: 'Spiral / LG', title: 'Nhân viên bán hàng', category: 'quan_ly_ban_hang' as const, occupationCode: '5223', primaryRoleCode: '5131' }
  const read = (env: string, evidence: string, text: string) => checkPhotoClass({ env, class_evidence: evidence }, text)
  const appliances = { ...sales, photoClass: read('ban_hang_dien_may', 'bán tủ lạnh', 'Tư vấn bán tủ lạnh tại cửa hàng') }
  eq(jobPhotoUrl(appliances), '/images/industry/sales_appliances/sales_appliances_001.webp', '7854 appliance sales evidence')
  for (const representativeImageId of ['legacy-quan_ly_ban_hang', 'template-03-ban-hang', 'template-03b-ban-hang']) {
    eq(jobPhotoUrl({ ...sales, representativeImageId, photoClass: read('ban_hang_dien_may', 'bán tủ lạnh', sales.title) }), '/images/industry/khac.jpg', '7854 no supermarket without evidence')
  }
  eq(jobPhotoUrl({ ...sales, photoClass: cls('ban_hang_sieu_thi') }) !== '/images/industry/khac.jpg', true, 'confirmed supermarket remains eligible')
  const branded = { ...appliances, company: 'Demo Store' }
  eq(!!brandLogoFor(branded, brands), true, 'separate brand logo stays available')
  // 메인(회사 식별) = 공식 로고 먼저, 서브(상세 업무 사진) = 업무·근무환경 사진 — 로고를 업무 사진으로 바꾸지 않는다(대표 2026-12-15).
  eq(jobRepresentativeImageUrl(branded, brands), brandLogoFor(branded, brands), 'main image = official logo, not a work photo')
  eq(jobSubPhotoUrl(branded, brands, jobRepresentativeImageUrl(branded, brands)), jobPhotoUrl(branded, brands), 'sub image = work photo')
  eq(jobRepresentativeImageUrl(appliances, []), jobPhotoUrl(appliances), 'no logo, no own photo: main = matching common photo')
  const profile = jobPhotoProfile(branded, brands)
  const common = { id: 'common', group: sales.category, file: 'common', kind: 'stock' as const, env: 'ban_hang_dien_may' as const, roles: ['5223'], review: { by: 'test', at: '2026-12-15' } }
  const images = [common, { ...common, id: 'brand', brand_id: 8 }, { ...common, id: 'site', workplace_ref: 'uploads/site.jpg' }]
  eq(resolveImage({ ...profile, images: ['uploads/site.jpg'] }, { images })?.id, 'site', 'reviewed workplace first')
  eq(resolveImage({ ...profile, images: ['other.jpg'] }, { images })?.id, 'brand', 'no cross-site photo')
  eq(resolveImage({ ...profile, brandId: 11 }, { images })?.id, 'common', 'no cross-brand photo')
  eq(resolveImage({ ...profile, roleCode: '5120' }, { images }), null, 'wrong duty: neutral')
  // 사진을 나중에 등록해도 기존 공고에 쓰인다: 공용 사진이 고정 배정돼 있어도 새 브랜드·사업장 사진이 이긴다. 사업장·브랜드 배정은 공용 사진에 밀리지 않는다.
  eq(resolveImage(profile, { images, assignedId: 'common' })?.id, 'brand', 'new brand photo beats an assigned common photo')
  eq(resolveImage(profile, { images: [common], assignedId: 'common' })?.id, 'common', 'assigned common photo kept when nothing better')
  eq(resolveImage({ ...profile, images: ['uploads/site.jpg'] }, { images, assignedId: 'brand' })?.id, 'site', 'new workplace photo beats an assigned brand photo')
  eq(resolveImage({ ...profile, images: ['uploads/site.jpg'] }, { images, assignedId: 'site' })?.id, 'site', 'assigned workplace photo kept')
  // 메인과 같은 사진은 서브에서 빼고 다음 후보(같은 사업장 사진이 메인이면 서브는 브랜드·공용 사진, 없으면 중립 — 생략하지 않음, 대표 2026-12-15).
  const siteJob = { ...branded, images: ['uploads/site.jpg'] }
  const sub = (main: string | undefined, list: ManagedImage[] = images) => resolveImage(jobPhotoProfile(siteJob, brands), { images: list.filter(m => m.file !== main && !(m.workplace_ref && jobImagePublicUrl(m.workplace_ref) === main)) })?.id
  eq(sub(undefined), 'site', 'sub: workplace first')
  eq(sub(jobImagePublicUrl('uploads/site.jpg')), 'brand', 'sub never repeats the main workplace photo')
  eq(sub('common', [common]), undefined, 'only the main photo fits: no other managed photo')
  eq(jobSubPhotoUrl({ id: 'sb-1', company: 'X', occupationCode: '99999', photoClass: cls(null) }, []), '/images/industry/khac.jpg', 'sub never omitted: neutral when nothing fits')
  eq(jobSubPhotoUrl(appliances, [], jobPhotoUrl(appliances)) !== jobPhotoUrl(appliances), true, 'sub not the main photo even as fallback')
  // 중립 배정은 맞는 사진이 생기면 비켜 주고, 대체(C) 배정은 새로 등록된 정확한 사진(A)에 자리를 내준다(DB 배정 값은 그대로).
  const neutralImg = { id: 'n', group: 'khac', file: '/images/industry/khac.jpg', kind: 'stock' as const, neutral: true }
  eq(resolveImage(profile, { images: [neutralImg, common], assignedId: 'n' })?.id, 'common', 'assigned neutral yields to a fitting photo')
  const fallback = { ...common, id: 'fb', env: null }
  eq(resolveImage(profile, { images: [fallback, common], assignedId: 'fb' })?.id, 'common', 'exact photo added later beats an assigned fallback')
  eq(resolveImage(profile, { images: [fallback], assignedId: 'fb' })?.id, 'fb', 'fallback kept while no exact photo exists')
  for (const id of [7543,7544,7545]) eq(jobPhotoUrl({ id, company: 'Jollibee', occupationCode: '9401', category: 'am_thuc_do_uong', photoClass: cls('nha_hang') }).includes('fast_food_prep'), true, 'kitchen role')
  eq(jobPhotoUrl({ id: 7804, company: 'Jollibee', occupationCode: '5131', photoClass: cls('nha_hang') }).includes('fast_food_prep'), false, 'service role')
  for (const company of ['KHVATEC', 'Goertek']) eq(jobPhotoUrl({ company, occupationCode: '82022', photoClass: cls('nha_may_dien_tu') }).includes('general_electronics'), true, 'assembly')
  for (const company of ['Zhan An', 'Yuzhan']) {
    const photoClass = checkPhotoClass({ env: 'nha_may', product: 'baobi-in', class_evidence: 'sản xuất bao bì' }, 'Công việc: sản xuất bao bì')
    eq(jobPhotoProfile({ company, photoClass }).product, 'baobi-in', 'product from a synthetic body')
  }
  eq(jobPhotoUrl({ company: 'Woojoen', occupationCode: '82022', description: 'định danh điện tử', photoClass: cls(null) }).includes('electronics'), false, '7422 identity text is not a production line')
  eq(jobPhotoUrl({ company: 'Bún chả', occupationCode: '5120', photoClass: cls('nha_hang_nuong') }).includes('serving_bbq'), false, '7485 grill cook is not a waiter')
}

// ⑨ 참고 이미지 표시(대표 2026-12-22 A안): 전자 공장 엔지니어(#8076 모양) → 전자 공장 일반 실제 사진 + 'Ảnh minh họa'(다른 공장 사진을 그 회사로 오해하지 않게)
{
  const { photoLabel } = await import('./cardPhoto.ts')
  const url = u('cntt_ky_thuat', '21410', cls('nha_may_dien_tu'))
  eq(url, '/images/industry/general_electronics/general_electronics_003.webp', '전자 공장 엔지니어 → 전자 공장 일반 사진')
  eq(photoLabel(url), 'Ảnh minh họa', '실제 공용 사진 → 참고 이미지 표시')
  // 대표 2026-12-25: 엉킨 전선 사진은 지웠다 — 만드는 제품을 모르는 공장의 엔지니어(#8451 모양)도 같은 공장 사진
  eq(u('cntt_ky_thuat', '21410', cls('nha_may')), url, '일반 공장 엔지니어 → 공장 사진')
  eq(photoLabel('/images/industry/khac.jpg'), null, '중립 이미지 → 표시 없음')
}

// 대표 2026-12-23: 프랜차이즈는 전용 사진이 있으면 사진, 없으면 공용 사진 대신 브랜드 색
import { brandBackdropColor, jobSubPhoto } from './companyLogo.ts'
import { photoLabel } from './cardPhoto.ts'
const ok = (value: boolean, name: string) => eq(value, true, name)
{
  const brand = { id: 99, name: 'Haidilao', matchKeys: ['Haidilao'], category: 'restaurant', linkTo: 'Haidilao', domain: 'haidilao.com', logoUrl: '/brand-logos/haidilao.png', initial: 'H', color: '#e50014', featured: false } as unknown as Parameters<typeof brandBackdropColor>[1][number]
  const job = { id: 'sb-5942', company: 'HAIDILAO VINCOM BẮC NINH', title: 'Tuyển dụng', category: 'am_thuc_do_uong', occupationCode: '9402', photoClass: { v: 1, env: 'nha_hang', product: null }, representativeImageId: 'dishwashing_restaurant_001' }
  const review = { by: 'test', at: '2026-12-23' }
  const own = { id: 'haidilao-001', brand_id: 99, file: '/images/industry/x.webp', group: 'am_thuc_do_uong', roles: [], fits: 'any' as const, env: null, kind: 'stock' as const, review }
  ok(brandBackdropColor(job, [brand]) === '#e50014', 'brand without its own photo uses the brand colour')
  ok(brandBackdropColor(job, [brand], undefined, [own]) === undefined, 'brand photo wins over the colour')
  ok(brandBackdropColor(job, [brand], undefined, [{ ...own, brand_id: 98 }]) === '#e50014', "another brand's photo is not used")
  ok(brandBackdropColor({ ...job, company: 'Quán lẩu A' }, [brand]) === undefined, 'non-franchise keeps the shared photo')
  // 대표 2026-12-23: 브랜드에 맞춰 고른 공용 사진 — 색 대신 쓰되 참고 이미지로 표시하고, 실제 브랜드 사진이 오면 비켜 준다
  const mood = { ...own, id: 'haidilao-mood', file: '/images/industry/y.webp', illustrative: true }
  ok(brandBackdropColor(job, [brand], undefined, [mood]) === undefined, 'illustrative brand photo replaces the colour')
  ok(jobSubPhoto({ ...job, representativeImageId: 'haidilao-mood' }, [brand], undefined, [mood, own])?.id === 'haidilao-001', 'a real brand photo wins over the illustrative one')
  eq(photoLabel('/images/industry/brand/brand_haidilao_001.webp'), 'Ảnh minh họa', 'illustrative brand photo is labelled')
  for (const [brandId, category] of [[1, 'am_thuc_do_uong'], [74, 'am_thuc_do_uong'], [17, 'am_thuc_do_uong'], [13, 'san_xuat_xay_dung'], [16, 'am_thuc_do_uong'], [14, 'am_thuc_do_uong'], [15, 'am_thuc_do_uong']] as const)
    eq(jobSubPhoto({ ...job, category }, [{ ...brand, id: brandId }])?.brand_id, brandId, `registered picture for brand ${brandId}`)
  // 대표 2026-12-25 "하이랜드·중원 커피 왜 없어": 사진 분류가 아직 없는 예전 공고도 회사 이름으로 정해진 브랜드 사진을 쓴다(#5157·#5231 모양)
  const old = { ...job, photoClass: undefined, representativeImageId: 'ordering_cafe_001' }
  eq(jobSubPhoto(old, [{ ...brand, id: 15 }])?.id, 'brand_trungnguyen_001', 'unclassified franchise job uses its brand photo')
  eq(brandBackdropColor(old, [{ ...brand, id: 14 }]), undefined, 'unclassified franchise job is not left with the colour')
  eq(jobSubPhoto({ ...old, company: 'Quán cà phê A' }, [{ ...brand, id: 15 }])?.id, 'ordering_cafe_001', 'unclassified non-franchise job keeps its assignment')
  ok(brandBackdropColor(job, [{ ...brand, color: '' }]) === undefined, 'invalid colour falls back to the photo')
}

// 주목할 기업(대표 2026-12-25 "너무 AI 사진만 있잖아요"): 실제 등록된 목록으로 — AI 그림이 배정된 공장 공고 12건이 모두 실제 사진, 겹침 없음, 근무환경 일치, 참고 표시
import { realPhotosFirst } from './companyLogo.ts'
import { photoManifestData } from './cardPhoto.ts'
{
  const row: Array<[string, string, string | null, string]> = [
    ['82022', 'nha_may', 'co-khi', 'template-07b-san-xuat'], ['93210', 'nha_may', null, 'packing_factory_001'], ['8202', 'nha_may_dien_tu', null, 'general_electronics_002'], ['82022', 'nha_may_dien_tu', null, 'general_electronics_002'],
    ['81210', 'nha_may', null, 'template-07-nhua-ep'], ['82022', 'nha_may', null, 'template-07b-san-xuat'], ['93290', 'nha_may', 'baobi-in', 'sorting_factory_001'], ['82022', 'nha_may_dien_tu', null, 'general_electronics_001'],
    ['82022', 'nha_may_dien_tu', null, 'general_electronics_001'], ['9329', 'nha_may_nhua', null, 'sorting_plastics_001'], ['9321', 'nha_may', 'food-banhkeo', 'packing_electronics_001'], ['82022', 'nha_may_dien_tu', null, 'general_electronics_002']]
  const jobs = row.map(([occupationCode, env, product, representativeImageId], i) => ({ id: `sb-${i + 1}`, company: `Xưởng ${i + 1}`, title: 'Công nhân', category: 'san_xuat_xay_dung', occupationCode, photoClass: { env, product, v: 1 }, representativeImageId }) as never)
  const files = realPhotosFirst(jobs, [])
  const photos = files.map((f) => photoManifestData.images.find((m) => m.file === f))
  if (photos.some((m) => m?.kind !== 'stock' || m.neutral)) throw new Error(`featured employers: real photos only ${files}`)
  if (new Set(files).size !== files.length) throw new Error(`featured employers: no repeat ${files}`)
  if (photos.some((m, i) => !(m!.envs ?? [m!.env]).includes(row[i][1] as never))) throw new Error(`featured employers: environment matches ${files}`)
  if (files.some((f) => photoLabel(f) !== 'Ảnh minh họa')) throw new Error('featured employers: marked as illustration')
  console.log('cardPhoto: featured employers use real photos first')
}
