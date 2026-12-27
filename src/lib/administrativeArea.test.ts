import { administrativeArea, areaContains, ADMINISTRATIVE_AREAS, administrativeAreaForTarget } from './administrativeArea'
function assert(value:unknown,message:string):asserts value {if(!value)throw new Error(message)}
const bacNinh = administrativeArea('Đường Nguyễn Văn Cừ, Bắc Ninh')
assert(bacNinh, 'original province gets administrative representative')
assert(bacNinh.key==='province:bac ninh','province identity retained')
assert(areaContains(bacNinh, {lat:21.1861,lng:106.0763}),'known city center inside original province')
assert(!areaContains(bacNinh,{lat:14.0583,lng:108.2772}),'Vietnam center is outside original province')
assert(administrativeArea('Không có vị trí')===null,'unknown text never creates nationwide point')
assert(administrativeArea('Bắc Ninh, Hà Nội')===null,'conflicting provinces not guessed')
const city=administrativeArea('TP. Bắc Ninh, Bắc Ninh')
assert(city && city.key==='city:bac ninh','explicit city uses sourced city representative before province')
assert(areaContains(city,{lat:21.18608,lng:106.07632}),'gazetteer witness proves representative lies in named city')
assert(!areaContains(city,{lat:21.098,lng:106.117}),'provincial interior point cannot pass city witness')
assert(administrativeArea('TP. Hải Dương, Hải Dương')===null,'unavailable other city boundary fails honestly')
for (const area of ADMINISTRATIVE_AREAS) assert(areaContains(area,area),area.key+' reference representative inside original polygon')
for(const name of ['Hải Dương','Bình Phước','Bà Rịa - Vũng Tàu'])assert(administrativeArea(name),name+' original province retained')
console.log('administrativeArea: province containment and unavailable city boundary assertions passed')

assert(administrativeArea('Đường A - TP. Hải Dương, Hải Dương')===null,'embedded unknown city never broadens to province')
assert(administrativeArea('Ngô Tất Tố - TP. Bắc Ninh')?.key==='city:bac ninh','hyphen embedded explicit city uses known locality witness')

assert(administrativeAreaForTarget('Hải Dương','Hải Dương, Hà Nội')?.key==='province:hai duong','concrete workplace does not inherit unrelated province conflict from summary')

// 2026-11-06: simplified Natural Earth outline cuts KCN Yên Phong mở rộng (Google place of NEW TEAMROBOTICS, Yên Trung, Bắc Ninh) — edge tolerance keeps it inside
assert(areaContains(bacNinh, {lat:21.22944,lng:106.00377}),'Yên Phong expansion park near simplified border is inside Bắc Ninh')
assert(!areaContains(bacNinh, {lat:21.0285,lng:105.8542}),'Hà Nội center stays outside Bắc Ninh')
assert(!areaContains(bacNinh, {lat:11.05,lng:106.70}),'Bình Dương stays outside Bắc Ninh')

// 2026-11-11 MediaMart(37 Lý Thái Tổ, Kinh Bắc): 원문 "TP. Bắc Ninh"이어도 "원래 성 안" 검사는 성 경계로 — 시 대표점과 다른 좌표도 성 안이면 통과
{
  const { withinOriginalProvince } = await import('./administrativeArea.ts')
  const addr = 'Số 37 Đường Lý Thái Tổ, P. Võ Cường, TP. Bắc Ninh'
  assert(withinOriginalProvince(addr, 'Bắc Ninh', { lat: 21.1810, lng: 106.0705 }), 'TP. Bắc Ninh address: point in Bắc Ninh province passes')
  assert(!withinOriginalProvince(addr, 'Bắc Ninh', { lat: 10.7626, lng: 106.6602 }), 'TP. Bắc Ninh address: Hồ Chí Minh point fails')
  // 시 중심 핀(대표점) 규칙은 그대로: 시 대표 자료는 그 점만 증명
  const city = administrativeAreaForTarget(addr, 'Bắc Ninh')
  assert(city?.key === 'city:bac ninh' && !areaContains(city, { lat: 21.1810, lng: 106.0705 }), 'city representative still proves only its own point')
}

// 2026-11-18 El Gaucho Hikari Bình Dương(vieclam24h): 통합 뒤 주소 "(…, Bình Dương cũ)" + 지역 TP.HCM, 시 이름(Thủ Dầu Một)은 시 경계 자료 없음 →
// 성 경계는 "cũ"로 적힌 옛 성(Bình Dương)으로 본다. Google 장소 11.05904,106.68454.
{
  const { withinOriginalProvince } = await import('./administrativeArea.ts')
  const addr = 'Hikari Bình Dương, Phường Bình Dương (Thành phố Thủ Dầu Một | Thị xã Tân Uyên, Bình Dương cũ)'
  assert(withinOriginalProvince(addr, 'TP.HCM', { lat: 11.05904, lng: 106.68454 }), 'old province marked cũ: Bình Dương point passes')
  assert(withinOriginalProvince(addr + ', TP.HCM', '', { lat: 11.05904, lng: 106.68454 }), 'new + old province in one line: cũ one decides')
  assert(!withinOriginalProvince(addr, 'TP.HCM', { lat: 21.1810, lng: 106.0705 }), 'old province marked cũ: Bắc Ninh point fails')
  // 2026-11-30 Lee A안: 성이 둘 이상이고 "cũ" 표시가 없으면 예전에는 모름(→ 성 밖)이었으나, 적힌 성 중 하나 안의 점은 통과하고 적힌 성 밖의 점만 거절한다.
  assert(withinOriginalProvince('Bắc Ninh, Hà Nội', '', { lat: 21.1810, lng: 106.0705 }), 'two provinces without cũ: point inside one named province passes')
  assert(withinOriginalProvince('Bắc Ninh, Hà Nội', '', { lat: 21.0285, lng: 105.8542 }), 'two provinces without cũ: point inside the other named province passes')
  assert(!withinOriginalProvince('Bắc Ninh, Hà Nội', '', { lat: 10.7626, lng: 106.6602 }), 'two provinces without cũ: point outside every named province fails')
  assert(!withinOriginalProvince('Hồ Chí Minh', '', { lat: 21.1810, lng: 106.0705 }) && !withinOriginalProvince('', '', { lat: 21.1810, lng: 106.0705 }), 'single or no named province stays as before')
  assert(administrativeArea(addr) === null, 'city stage unchanged: unknown city boundary is still unknown')
}

// 2026-11-25 vieclam24h 시험 10건(검증 저장 45588882480): 호찌민 주소를 "TP.HCM"으로만 적은 공고는 원래 성을 몰라
// Google이 같은 회사·같은 번지를 찾아도 '성 밖'으로 떨어졌다(Tiêu Điểm Mới 10.80601,106.66420 · A Mà Kitchen 10.76692,106.68754, business-search-compare 45617007308·45617149028).
{
  const { withinOriginalProvince } = await import('./administrativeArea.ts')
  const a = '2 Nguyễn Văn Mại, Phường Tân Sơn Nhất, TP.HCM, Phường Tân Sơn Nhất (Quận Tân Bình, TP.HCM cũ)'
  const b = '189 Cống Quỳnh, Phường Cầu Ông Lãnh (Quận 1, TP.HCM cũ)'
  assert(withinOriginalProvince(a, 'TP.HCM', { lat: 10.80601, lng: 106.66420 }), 'TP.HCM written address: HCMC point passes')
  assert(withinOriginalProvince(b, 'TP.HCM', { lat: 10.76692, lng: 106.68754 }), 'TP.HCM cũ written address: HCMC point passes')
  assert(!withinOriginalProvince(b, 'TP.HCM', { lat: 21.1810, lng: 106.0705 }), 'TP.HCM address: Bắc Ninh point still fails')
}

// 2026-11-30 Foster Electric(VSIP Bắc Ninh, Từ Sơn): 원문은 번지 없이 지역 목록 "Bắc Ninh,Hà Nội,Lạng Sơn, +1" 하나 — Google 장소(21.1100,106.0500대 Bắc Ninh)가 적힌 성 중 하나 안이라 통과해야 한다.
{
  const { withinOriginalProvince, originalProvincesFor } = await import('./administrativeArea.ts')
  const region = 'Bắc Ninh,Hà Nội,Lạng Sơn, +1'
  assert(originalProvincesFor(region, '').length === 3, 'region list names three original provinces')
  assert(withinOriginalProvince(region, region, { lat: 21.1100, lng: 106.0500 }), 'Bắc Ninh point passes for a multi-province region list')
  assert(withinOriginalProvince(region, region, { lat: 21.8537, lng: 106.7615 }), 'Lạng Sơn point passes for a multi-province region list')
  assert(!withinOriginalProvince(region, region, { lat: 10.7626, lng: 106.6602 }), 'point outside the listed provinces still fails')
}

{
  // #1380 C·#1388: 성 이름·별칭은 policy/province-names.json 한 곳 — 크롤러(job_quality.py)와 같은 파일을 읽고, 판정 결과는 그대로.
  const { PROVINCE_ALIAS_ENTRIES } = await import('./provinceNames.mjs')
  assert(ADMINISTRATIVE_AREAS.length === 63 && PROVINCE_ALIAS_ENTRIES.length === 63, 'still the 63 original provinces')
  for (const a of ADMINISTRATIVE_AREAS) assert(a.aliases.length > 0 && JSON.stringify(a.aliases) === JSON.stringify(PROVINCE_ALIAS_ENTRIES.find((p) => p.key === a.key)?.aliases), a.key + ' aliases come from the shared policy file')
  // 크롤러 29개 성이 이 63개 key 안에 드는지는 crawler/test_job_quality.py(test_province_names_single_source)가 같은 파일로 지킨다.
  assert(administrativeArea('Quận 1, Hồ Chí Minh')?.key === 'province:ho chi minh' && administrativeArea('Phong Điền, Thừa Thiên Huế')?.key === 'province:thua thien hue', 'province names still resolve')
}
// 대표 2026-12-17 47건 원문 44("CTY BAO BÌ Yuzhan - Quế võ 1", 성 이름 없음·지역 칸 비어 있음): 공단 표의 공단이 적혀 있으면 그 공단 좌표가 든 원래 성.
// 공단 낱말 없이 적힌 이름은 순번이 붙은 표 이름(que vo 1·thuan thanh 3)만 — 순번 없는 "Quế Võ"는 구 이름과 같아 성을 정하지 않는다.
{
  const { originalProvinceFor, withinOriginalProvince } = await import('./administrativeArea.ts')
  assert(originalProvinceFor('CTY BAO BÌ Yuzhan - Quế võ 1', '')?.key === 'province:bac ninh', 'numbered park name gives its province')
  assert(originalProvinceFor('AMPHENOL CBS - THUẬN THÀNH 3', '')?.key === 'province:bac ninh', 'numbered park name (Thuận Thành 3)')
  assert(originalProvinceFor('KCN Quế Võ 1', '')?.key === 'province:bac ninh', 'KCN + table name')
  assert(originalProvinceFor('huyện Quế Võ', '') === null && originalProvinceFor('Quế Võ 12', '') === null, 'plain district name / other numbering → unknown as before')
  assert(withinOriginalProvince('Quế võ 1', '', { lat: 21.1542444, lng: 106.1148912 }) && !withinOriginalProvince('Quế võ 1', '', { lat: 10.8, lng: 106.7 }), 'park province drives the boundary check')
}
// 같은 47건 원문 26("129 Trần Hưng Đạo - Tiền An - TP BN"): 성 약칭 "TP BN"도 성 이름(별칭 원천 policy/province-names.json) — 성을 못 정해 박닌 안의 Google 장소를 '성 밖'으로 거절하던 것.
{
  const { originalProvinceFor, withinOriginalProvince } = await import('./administrativeArea.ts')
  assert(originalProvinceFor('129 Trần Hưng Đạo - Tiền An - TP BN', '')?.key === 'province:bac ninh', 'TP BN abbreviation names Bắc Ninh')
  assert(originalProvinceFor('TP.BN', '')?.key === 'province:bac ninh', 'TP.BN with dot')
  assert(originalProvinceFor('BN Group', '') === null, 'bare BN is not a province')
  assert(withinOriginalProvince('129 Trần Hưng Đạo - Tiền An - TP BN', '', { lat: 21.1834, lng: 106.0606 }) && !withinOriginalProvince('129 Trần Hưng Đạo - Tiền An - TP BN', '', { lat: 21.0285, lng: 105.8542 }), 'boundary check uses Bắc Ninh')
}
// 대표 2026-12-21 #1681 3단계(CPT Group 원문 "Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, TP Bắc Ninh"): 2025 통합으로 새 박닌 성이 된 옛 박장 땅도 '원래 성' 안.
// "cũ"로 옛 성을 가리켰거나 지금은 없는 옛 성 이름만 적었으면 그 옛 성 하나 그대로, 통합과 상관없는 성은 그대로 성 밖.
{
  const { withinOriginalProvince, originalProvincesFor } = await import('./administrativeArea.ts')
  const cpt = 'Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, TP Bắc Ninh, Việt Nam'
  assert(JSON.stringify(originalProvincesFor(cpt, '').map((p) => p.key)) === '["province:bac ninh","province:bac giang"]', 'new Bắc Ninh covers old Bắc Giang')
  assert(withinOriginalProvince(cpt, '', { lat: 21.2783593, lng: 105.9916768 }), 'old Bắc Giang point (Hiệp Hòa) passes for a new Bắc Ninh address')
  assert(withinOriginalProvince('Phường Cảnh Thụy, Bắc Ninh', '', { lat: 21.1855237, lng: 106.2664681 }), 'old Bắc Giang ward named (Cảnh Thụy) passes')
  assert(withinOriginalProvince('Thôn Chung, H. Hiệp Hòa, Bắc Ninh', '', { lat: 21.2783593, lng: 105.9916768 }), 'abbreviated old district name (H. Hiệp Hòa) passes')
  // 앞말(Phường) 없이 쉼표 칸 하나로 적은 통합 동(대표 2026-12-24 DELI "KCN Đại An Mở Rộng, Tứ Minh, Hải Phòng" — 옛 하이즈엉 땅)
  const deli = { lat: 20.9184123, lng: 106.2534429 }
  assert(withinOriginalProvince('KCN Đại An Mở Rộng,\nTứ Minh, Hải Phòng', '', deli), 'merged ward written without its head word passes')
  assert(!withinOriginalProvince('KCN Đại An Mở Rộng, Hải Phòng', '', deli), 'province name alone does not widen')
  assert(!withinOriginalProvince('12 đường Tứ Minh Khai, Hải Phòng', '', deli), 'a ward name inside a longer segment does not widen')
  // OK MOKCHANG: 원문은 옛 박닌 동(Võ Cường) — Google이 돌려준 옛 박장 Bắc Giang 지점은 같은 체인의 다른 지점이라 그대로 성 밖
  const ok = '35 Lý Nhân Tông, P. Võ Cường, TP. Bắc Ninh'
  assert(JSON.stringify(originalProvincesFor(ok, '').map((p) => p.key)) === '["province:bac ninh"]' && !withinOriginalProvince(ok, '', { lat: 21.2839494, lng: 106.2038184 }), 'old Bắc Ninh ward: Bắc Giang branch still outside')
  assert(JSON.stringify(originalProvincesFor('KCN Quế Võ, Bắc Ninh', '').map((p) => p.key)) === '["province:bac ninh"]', 'no merged-in ward or district named: not widened')
  assert(!withinOriginalProvince(cpt, '', { lat: 21.0285, lng: 105.8542 }), 'Hà Nội point still outside')
  assert(JSON.stringify(originalProvincesFor('Thôn X, Bắc Giang', '').map((p) => p.key)) === '["province:bac giang"]', 'old name alone stays the old province')
  assert(!withinOriginalProvince('Thôn X, Bắc Giang', '', { lat: 21.1834, lng: 106.0606 }), 'old Bắc Giang address: old Bắc Ninh point still outside')
  assert(JSON.stringify(originalProvincesFor('Phường Võ Cường (TP Bắc Ninh, Bắc Ninh cũ)', '').map((p) => p.key)) === '["province:bac ninh"]', 'cũ keeps the old province only')
  assert(originalProvincesFor('Phường Lam Sơn, Thanh Hóa', '').length === 1, 'unmerged province unchanged')
}
// 대표 2026-12-23 "경계 검사 수정": 원문과 Google 주소의 공단·성이 모두 같으면 단순화한 경계선 10km 안까지 성 안(실제 Google 답, KCN Nam Đình Vũ).
{
  const { withinOriginalProvince, originalProvinceFor } = await import('./administrativeArea.ts')
  const at = { lat: 20.8092351, lng: 106.8084733 }, G = 'Lô CN3-03, Khu phi thuế quan và Khu công nghiệp Nam Đình Vũ, Khu 1, Đông Hải, Hải Phòng'
  const ok = (address: string, place: string | undefined, point = at) => withinOriginalProvince(address, address, { ...point, resolvedAddress: place })
  assert(ok('Lô CN3-03, KCN Nam Đình Vũ, Đông Hải, Hải Phòng', G) && ok('KCN Nam Đình Vũ, Hải Phòng', G), 'same park + same province passes although the simplified outline misses it')
  assert(!ok('KCN Nam Đình Vũ, Hải Phòng', undefined), 'no Google address: as before')
  // 공단 표에 고정한 자리(경계 면 없음)는 단순화한 경계에서 꽝닌에 들어도 성을 정하는 근거가 아니다(2026-12-27)
  assert(originalProvinceFor('KCN Nam Đình Vũ, Hải Phòng', '') === null && originalProvinceFor('KCN Quế Võ 1', '')?.key === 'province:bac ninh', 'only parks with an outline tell the province')
  assert(!ok('Đông Hải, Hải Phòng', G) && !ok('KCN Tràng Duệ, Hải Phòng', G), 'no park or another park in the post: outside')
  assert(!ok('KCN Nam Đình Vũ, Hải Phòng', 'Đông Hải, Hải Phòng'), 'Google address without the park: outside')
  assert(!ok('KCN Nam Đình Vũ, Hải Phòng', 'KCN Nam Đình Vũ, Quảng Ninh') && !ok('KCN Nam Đình Vũ, Hải Phòng', 'KCN Nam Đình Vũ'), 'other or missing province: outside')
  assert(!ok('KCN Nam Đình Vũ 2, Hải Phòng', G), 'another park number: outside')
  assert(!ok('KCN Nam Đình Vũ, Hải Phòng', G, { lat: 10.7626, lng: 106.6602 }) && !ok('KCN Nam Đình Vũ, Hải Phòng', G, { lat: 20.95, lng: 107.08 }), 'farther than 10km from the outline: outside')
  assert(!withinOriginalProvince('35 Lý Nhân Tông, P. Võ Cường, TP. Bắc Ninh', '', { lat: 21.2839494, lng: 106.2038184, resolvedAddress: '342, 344 Nguyễn Thị Lưu, Bắc Giang, Bắc Ninh 230000' }), 'other branch without a park still outside')
}
console.log('administrativeArea: 같은 공단·같은 성 경계 오차 통과')
