import { resolveImage, jobPhotoProfile, photoCategory, jobPhotoUrl, industryPhotoUrl, managedPhoto, managedPhotoKind, isAiPhoto, photoLabel } from './cardPhoto.ts'
import { detailLook } from './albamonTemplate.ts'
import { jobRoleInfo } from './jobRoles.ts'
import { rowToJob } from './jobRows.ts'

// 직무 중심 대표 이미지 선택(2026-11-27 Lee 승인): 실제 모집 직무 우선, 근무환경 보조, 직무에 맞는 사진이 없으면 중립 기본 사진.
// 운영 공개 공고 30건을 바꾸기 전·후 코드로 계산해 비교하면 27건은 카드·상세 ④ 사진이 그대로이고 6337·5994·5368만 바뀐다(PR 본문 [직접 확인]).
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
const D6337 = "Công việc\nVỊ TRÍ:\n3 Nam & Nữ Phục Vụ : 7tr5~ 12tr\n2 Nữ oder : 8tr~11tr + tip\n1 Nam Làm Bếp : 8tr5 ~ 14tr\n2 Cô Tạp Vụ : 7 - 8tr\n+500k phụ cấp\nQuyền lợi\nHỖ TRỢ ĂN Ở ( phòng riêng,đầy đủ điều hòa nóng lạnh)\nQuy trình tuyển dụng\nSdt: 0833.210.308\nThông tin khác\nMỲ CAY YAGAMI ĐANG TUYỂN NHÂN VIÊN\nĐịa chỉ : Lê Đức Thọ - Nam Từ Liêm - Hà Nội"
const D5994 = "Công việc\nCác vị trí tuyển dụng:\n1. Quản lý giao hàng lắp đặt\n2. Nhân viên giao hàng kiêm lắp đặt sản phẩm\n3. Nhân viên Bảo hành\n4. Nhân viên lái xe\n5. Nhân viên bán hàng\nYêu cầu chung:\nNam/Nữ, từ 18 tuổi trở lên\nThu nhập\nThu nhập hấp dẫn, từ 10–15 triệu/tháng tùy vị trí và năng lực\nQuyền lợi\nHưởng đầy đủ BHXH, BHYT, BHTN theo quy định\nQuy trình tuyển dụng\nMs. Hải Anh – 037 261 9126\nHai Anh Anh\nThông tin khác\nHỆ THỐNG SIÊU THỊ ĐIỆN MÁY MEDIAMART TUYỂN DỤNG – KHU VỰC BẮC NINH\nLàm việc tại các trung tâm:\n- CN Bắc Ninh: Số 37 Đường Lý Thái Tổ, P. Võ Cường, TP. Bắc Ninh\n- CN Từ Sơn: Đường Trần Phú, Phường Từ Sơn, Thành phố Bắc Ninh, Việt Nam\n- Quế Võ: Khu phố Mao Dộc, Phường Phương Liễu , Tỉnh B"
const D5368 = "Công việc\nVỊ TRÍ CÔNG VIỆC: Nhân viên bảo vệ (Kho, nhà máy, văn phòng, công trình, trung tâm thương mại,...)\nYêu cầu\nNam / Nữ độ tuổi từ 18 – 60 tuổi.\nCó sức khỏe tốt, trung thực, trách nhiệm.\nKHÔNG yêu cầu kinh nghiệm – Nhận việc sẽ được đào tạo nghiệp vụ bài bản từ đầu.\nHồ sơ đơn giản: Sơ yếu lý lịch, CCCD công chứng, Giấy khám sức khỏe, Bằng cấp/chứng chỉ (nếu có).\nThời gian làm việc\nTHỜI GIAN "
const cls = (env: string | null, product: string | null = null) => ({ env, product, evidence: env || product ? '근거' : null, v: 1 })
const make = (o: { category: string; code: string; company: string; title: string; description: string; photoClass?: unknown }) => {
  const info = jobRoleInfo({ description: o.description, occupationCode: o.code })
  return { category: o.category, company: o.company, title: o.title, description: o.description, occupationCode: o.code, photoClass: o.photoClass, ...info }
}
const original6337 = make({ category: 'dich_vu', code: '9112', company: 'MỲ CAY YAGAMI', title: 'MỲ CAY YAGAMI ĐANG TUYỂN NHÂN VIÊN', description: D6337, photoClass: cls('nha_hang_pho') })
const original5994 = make({ category: 'lai_xe_giao_hang', code: '8322', company: 'SIÊU THỊ ĐIỆN MÁY MEDIAMART', title: 'HỆ THỐNG SIÊU THỊ ĐIỆN MÁY MEDIAMART TUYỂN DỤNG – KHU VỰC BẮC NINH', description: D5994, photoClass: cls('ban_hang_dien_may') })
const guard = make({ category: 'dich_vu', code: '540', company: 'Công ty Cổ phần Dịch vụ Bảo vệ Bảo An VCC', title: 'Tuyển gấp 200 nhân viên bảo vệ tại Bắc Ninh', description: D5368, photoClass: cls(null) })

// 원문에서 검색용으로 추정한 직무와 저장된 직무가 달라도 사진은 저장된 값을 따른다.
eq(jobPhotoProfile(original6337).roleCode, '9112', '6337 stored code cannot be replaced by description keywords')
eq(jobPhotoProfile(original5994).roleCode, '8322', '5994 stored driver code is preserved')
// 대표 2026-12-15 대체 순서(동일 직무 → 유사 근무환경 → 동일 업종): 식당 청소(9112)는 식당 정확 사진이 없으므로 같은 직무(청소) 사진이 식당 환경 일반 사진보다 먼저다. 서빙 사진은 여전히 아니다.
eq(jobPhotoUrl(original6337), '/images/industry/dich_vu.jpg', '6337 does not inherit a waiter photo (same-role cleaning photo first)')
eq(jobPhotoUrl(original5994), '/images/industry/lai_xe_giao_hang.jpg', '5994 driver does not inherit a porter photo (same-role driver photo first)')
// 같은 글에서 각각 서빙·배송으로 저장된 경우의 재현
const yagami = { ...original6337, category: 'am_thuc_do_uong', occupationCode: '5131' }
const mediamart = { ...original5994, occupationCode: '9621' }
// 식당 복수 직무(서빙·주문·주방·잡일) → 대표 직무(서빙)의 업종 = 음식 → 식당 그림. 청소 직무는 검색에는 남는다(jobRoles.test).
eq(photoCategory(yagami), 'am_thuc_do_uong', '6337 representative role decides the photo group')
eq(jobPhotoUrl(yagami), '/images/industry/ordering_noodle_restaurant/ordering_noodle_restaurant_001.webp', '6337 card = noodle-restaurant ordering picture (role 5131 + env pho)')
// 카드·상세 ④는 저장된 고정 배정 번호를 같이 쓰므로 같은 사진이다(배정 전 계산값은 목록에 같은 직무·환경 사진이 여럿이면 갈릴 수 있어 이 시험은 배정된 경우로 확인한다).
for (const assigned of ['ordering_noodle_restaurant_001', 'serving_pho_001']) {
  eq(detailLook(photoCategory(yagami), 6337, null, yagami.occupationCode, assigned, yagami.photoClass).photo, jobPhotoUrl({ ...yagami, representativeImageId: assigned }), '6337 detail = same picture as the card when assigned (' + assigned + ')')
}
// 가전 마트의 배송·운전·판매 복수 직무 → 직무들을 포괄하는 근무환경(가전 매장).
eq(photoCategory(mediamart), 'lai_xe_giao_hang', '5994 role-first: delivery group has an appliance-delivery picture for the primary role + environment')
eq(jobPhotoUrl(mediamart), '/images/industry/delivery_appliances/delivery_appliances_001.webp', '5994 card = appliance delivery picture')
// 단일 직무 경비원 → 경비 직무 사진이 아직 없으므로 서비스 업종의 미용실·청소기 사진을 쓰지 않고 기본 사진.
eq(jobPhotoUrl(guard), '/images/industry/khac.jpg', '5368 guard: no salon, no vacuum')
eq(detailLook(photoCategory(guard), 5368, null, guard.primaryRoleCode, null, guard.photoClass).photo, '/images/industry/khac.jpg', '5368 detail same as card')
// 직무가 맞는 사진은 카드·상세가 같다: 청소원 → 청소 사진, 미용사 → 미용실 사진.
eq(industryPhotoUrl('dich_vu', '9112', cls(null)), '/images/industry/dich_vu.jpg', 'cleaner → cleaning photo')
eq(detailLook('dich_vu', 1, null, '9112', null, cls(null)).photo, '/images/industry/dich_vu.jpg', 'cleaner detail = card')
eq(managedPhoto('dich_vu', '5141', 1, cls(null))?.startsWith('/images/template/04'), true, 'hairdresser → salon photo')
// 목록에 맞는 사진이 없으면 중립 기본 사진(다른 업종·직무 사진을 대신 쓰지 않음).
eq(managedPhoto('khac', '5131', 1, cls(null)), '/images/industry/khac.jpg', 'no fitting photo → neutral')
eq(managedPhoto('am_thuc_do_uong', '5131', 1, cls('nha_hang_nuong')), '/images/industry/serving_bbq_restaurant/serving_bbq_restaurant_001.webp', 'BBQ restaurant serving role uses its own BBQ picture (registered 2026-11-29; no generic restaurant picture)')
eq(managedPhoto('am_thuc_do_uong', '5131', 1, cls('cafe'))?.includes('ordering_cafe'), true, 'cafe ordering picture')
eq(photoCategory({ category: 'am_thuc_do_uong', occupationCode: '5131', roleCodes: ['5131', '9402'] }), 'am_thuc_do_uong', 'same-group multi-role unchanged')
eq(photoCategory({ category: 'am_thuc_do_uong', occupationCode: '5', roleCodes: ['5'] }), 'am_thuc_do_uong', "code '5' unchanged")
eq(managedPhotoKind('/images/template/04-dich-vu.jpg'), 'ai', 'AI picture is marked')
eq(managedPhotoKind('/images/industry/dich_vu.jpg'), 'stock', 'stock photo is marked')
// AI 표시(대표 2026-11-28): AI 그림에만. 실제 사진·기업이 올린 사진·브랜드 로고·빈 값에는 없다. 중립 기본 이미지(khac)도 표시 대상이 아니다.
eq([isAiPhoto('/images/template/04-dich-vu.jpg'), isAiPhoto('/images/industry/dich_vu.jpg'), isAiPhoto('https://x.supabase.co/storage/v1/object/public/job-images/a.jpg'), isAiPhoto('/brand-logos/x.png'), isAiPhoto(undefined), isAiPhoto('/images/industry/khac.jpg')], [true, false, false, false, false, false], 'AI badge only on AI pictures')
// 실제 공용 사진 표시(대표 2026-12-22 A안): AI 그림은 (AI), 실제 공용 사진은 참고 이미지, 중립·기업 사진·로고·빈 값은 없음. 사업장·브랜드 전용 사진도 없음.
eq([photoLabel('/images/template/04-dich-vu.jpg'), photoLabel('/images/industry/dich_vu.jpg'), photoLabel('/images/industry/khac.jpg'), photoLabel('https://x.supabase.co/storage/v1/object/public/job-images/a.jpg'), photoLabel('/brand-logos/x.png'), photoLabel(undefined)],
    ['Ảnh minh họa (AI)', 'Ảnh minh họa', null, null, null, null], 'photo label: AI picture, stock photo, none for neutral/company/logo')
// 고정 배정: 저장된 이미지 번호가 있으면 이미지가 추가돼도 그 이미지 그대로(번호만 목록에 있으면 된다).
eq(managedPhoto('dich_vu', '5141', 7, cls(null), 'dich_vu-salon-002'), '/images/template/04b-dich-vu.jpg', 'fitting assigned id is honoured')
eq(managedPhoto('dich_vu', '9112', 7, cls(null), 'dich_vu-salon-002'), '/images/industry/dich_vu.jpg', 'assigned photo that no longer fits the job is replaced by a fitting one')
eq(managedPhoto('dich_vu', '5141', 1, cls(null), 'no-such-id'), managedPhoto('dich_vu', '5141', 1, cls(null)), 'unknown assigned id falls back to computed pick')
eq(jobPhotoUrl({ ...guard, representativeImageId: 'dich_vu-cleaning-001' }), '/images/industry/khac.jpg', 'unfit assigned id (cleaning photo on a guard job) → neutral')
eq(jobPhotoUrl({ ...yagami, representativeImageId: 'ordering_noodle_restaurant_001' }), '/images/industry/ordering_noodle_restaurant/ordering_noodle_restaurant_001.webp', 'fitting assigned id wins in jobPhotoUrl')
// 근무환경은 낱말이 아니라 저장된 분류(photo_class)에서만 온다 — 회사 이름·제목·원문에 낱말이 있어도 분류가 없으면 환경이 없다(대표 2026-12-14).
eq(jobPhotoProfile({ category: 'quan_ly_ban_hang', company: 'Nhà hàng nướng Cửa hàng điện thoại', title: 'Công ty nhựa', description: 'Quán phở KCN VSIP kho hàng' }).env, null, 'words never make an environment')
// 저장된 배정 번호는 DB 행에서 그대로 화면까지: rowToJob이 representative_image_id를 읽고, 사진 선택이 그 이미지를 쓴다.
const stored = rowToJob({ id: 9001, title: 'Tuyển thợ làm tóc', company: 'Salon X', category: 'dich_vu', occupation_code: '5141', description: 'Công việc\nThợ làm tóc', representative_image_id: 'dich_vu-salon-002', photo_class: cls(null) })
eq(stored.photoClass, cls(null), 'rowToJob maps photo_class')
eq(stored.representativeImageId, 'dich_vu-salon-002', 'rowToJob maps representative_image_id')
eq(jobPhotoUrl(stored), '/images/template/04b-dich-vu.jpg', 'stored assignment wins over the computed pick')
eq(rowToJob({ id: 9002, title: 't', company: 'c', category: 'dich_vu', occupation_code: '540', description: 'd' }).representativeImageId, undefined, 'null column = not assigned')
// 고정 배정기도 같은 입력(jobPhotoProfile)을 쓰므로 5994 유형은 이제 배정 후보가 있다(이미 배정된 공고는 assignedId가 그대로 이긴다).
eq(resolveImage(jobPhotoProfile(mediamart), { usage: new Map() })?.id, 'delivery_appliances_001', 'assigner finds the appliance delivery picture')
// 일반 사례: 직무 중심 — 복수 직무 매장 공고라도 대표 직무·환경에 맞는 사진이 목록에 없으면 기존처럼 근무환경 업종(매장).
eq(photoCategory({ category: 'lai_xe_giao_hang', company: 'Siêu thị điện máy X', title: 'Tuyển nhân viên', description: 'bán hàng, lái xe', occupationCode: '8322', roleCodes: ['8322', '5223'], primaryRoleCode: '8322', photoClass: cls('ban_hang_dien_may') }), 'lai_xe_giao_hang', 'no photo must not change stored category')
// ── 환경 일반 사진(대표 2026-12-02 A-2, 2026-12-14 새 대조): 직무가 정해진 사진은 다른 직무 공고의 후보가 아니고, 환경 일반 사진은 환경과 적합 범위(fits)가 맞을 때만 쓴다.
const mk = (id: string, group: string, roles: string[], env: string | null, fits?: 'any' | string[]) => ({ id, file: '/' + id, group, roles, env, ...(env ? { envs: [env] } : {}), ...(fits ? { fits } : {}), kind: 'ai' as const, origin: 'test', scene: 'test', review: { by: 't', at: '2026-12-14' } })
const a2 = [mk('dv-clean-cafe', 'dich_vu', ['9112'], 'cafe'), mk('am-barista-cafe', 'am_thuc_do_uong', ['5132'], 'cafe'),
  mk('am-general-cafe', 'am_thuc_do_uong', [], 'cafe', 'any'), mk('am-general-resto', 'am_thuc_do_uong', [], 'nha_hang', 'any'), mk('dv-salon', 'dich_vu', ['514'], null)] as unknown as Parameters<typeof resolveImage>[1] extends infer O ? O extends { images?: infer I } ? I : never : never
const pick = (industry: string, roleCode: string, env: string | null, extra: Array<Record<string, unknown>> = []) =>
  resolveImage({ industry, roleCode, env, envConfidence: env ? 'confirmed' : 'unknown', product: null, evidence: [] }, { images: [...a2, ...extra] as never, usage: new Map() })?.id ?? null
eq(pick('dich_vu', '4221', 'cafe'), 'am-general-cafe', 'cafe job with unmatched role gets only the cafe general photo')
eq(pick('dich_vu', '4221', 'nha_hang'), 'am-general-resto', 'same rule for another environment')
eq(pick('dich_vu', '4221', null), null, 'environment-general never applies without a specific environment')
eq(pick('dich_vu', '4221', 'ban_hang_dien_may'), null, 'no general photo for that environment → neutral')
eq(pick('dich_vu', '9112', 'cafe'), 'dv-clean-cafe', 'role+environment match wins over the general photo')
eq(pick('dich_vu', '4221', 'cafe', [mk('dv-general-cafe', 'dich_vu', [], 'cafe', 'any')]), 'dv-general-cafe', 'same-group general photo for the same environment is preferred')
eq(pick('dich_vu', '4221', 'nha_hang', [mk('dv-general-cafe', 'dich_vu', [], 'cafe', 'any')]), 'am-general-resto', 'a general photo of another environment is not used')
console.log('representativePhoto: environment-general (A-2) checks passed')
console.log('representativePhoto: role-first selection checks passed')
