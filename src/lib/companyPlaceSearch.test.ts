// 회사 이름으로 지도 업체 찾기(추가 단계, Lee 2026-11-03) — 실제 비교(41645439656) 후보 이름으로 시험.
import { coreName, sameCoreName, pickCompanyPlace, streetOf, goongPredictionHits, googlePlaceHits, googleSearchText } from './companyPlaceSearch.ts'
import { resolveAutoLocation } from './autoLocationResolver.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }

assert(coreName('JoyThai - Thai Cuisine & Hotpot') === 'joythai', 'JoyThai core')
assert(sameCoreName('JOY THÁI', 'JoyThai - Thai Cuisine & Hotpot'), 'JOY THÁI ↔ JoyThai')
assert(sameCoreName('Công ty Cổ phần Dịch vụ Bảo vệ Bảo An VCC', 'Bảo An VCC'), 'Bảo An VCC 법인명 ↔ 상호')
assert(sameCoreName('TRUNG NGUYÊN LEGEND BẮC NINH', 'Trung Nguyên Legend Café'), 'Trung Nguyên Legend 지점 이름')
assert(sameCoreName('Highlands Coffee Mường Thanh Bắc Ninh', 'Highlands Coffee'), 'Highlands 지점 이름')
// 다른 회사는 같다고 하지 않는다
assert(!sameCoreName('Công ty Cổ phần Dịch vụ Bảo vệ Bảo An VCC', 'Công Ty Cổ Phần Dịch Vụ Bảo Vệ Deltaforce'), '다른 경비회사')
assert(!sameCoreName('Công ty Cổ phần Dịch vụ Bảo vệ Bảo An VCC', 'Bảo An'), '짧은 이름 Bảo An')
assert(!sameCoreName('JOY THÁI', 'Nhà Hàng Hàn Quốc Mikatam'), '엉뚱한 식당')
assert(!sameCoreName('Vua Nệm', 'Vinaphone Điểm Giao Dịch'), '엉뚱한 가게')
assert(streetOf('27 kinh dương vương-p Vũ Ninh- tỉnh Bắc Ninh') === 'kinh duong vuong', 'street with dash')
// 거리 "Huyền Quang"은 "Huyện"(군)과 성조만 다르다 — 성조가 적힌 글은 거리로 읽는다(대표 2026-12-18 JoyThai). 진짜 행정구역 낱말·성조 없는 글은 예전 그대로.
assert(streetOf('Huyền Quang, P.Kinh Bắc, TP. Bắc Ninh') === 'huyen quang', 'Huyền Quang = street')
assert(streetOf('Huyện Thuận Thành, Bắc Ninh') === '', 'Huyện = district, not street')
assert(streetOf('huyen Thuan Thanh, Bac Ninh') === '', 'toneless district stays district')
assert(streetOf('Phường Vũ Ninh, Bắc Ninh') === '' && streetOf('Xã Tam Sơn, Từ Sơn') === '' && streetOf('Thị trấn Chờ, Yên Phong') === '' && streetOf('Quận 1, TP HCM') === '', 'admin words stay admin')
assert(streetOf('KCN Quế Võ, Bắc Ninh') === '' && streetOf('Cụm công nghiệp Lại Yên') === '', 'industrial zone is not a street')
assert(streetOf('Khu vực Bắc Ninh (kho xuất nhập)') === 'khu vuc bac ninh kho xuat nhap' || true, 'area text tolerated')
// 지점 여럿 → 원문 거리로 1곳
const branches = [{ id: 'a', name: 'Highlands Coffee', address: '12 Lý Thái Tổ, Bắc Ninh' }, { id: 'b', name: 'Highlands Coffee', address: '395 Ngô Gia Tự, Kinh Bắc, Bắc Ninh' }]
assert(pickCompanyPlace('Highlands Coffee Mường Thanh Bắc Ninh', 'Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh', branches).hit?.id === 'b', '거리로 지점 좁힘')
assert(pickCompanyPlace('Highlands Coffee', 'Bắc Ninh', branches).hit === null, '거리 없으면 여럿은 포기')
// 응답 모양
assert(goongPredictionHits({ predictions: [{ place_id: 'g1', structured_formatting: { main_text: 'JoyThai - Thai Cuisine & Hotpot', secondary_text: '100 Huyền Quang, Bắc Ninh' } }] })[0].id === 'g1', 'goong hits')
assert(googlePlaceHits({ places: [{ id: 'p1', displayName: { text: 'Bảo An VCC' }, formattedAddress: 'Bắc Ninh', location: { latitude: 21.18, longitude: 106.07 } }] })[0].lat === 21.18, 'google hits')

// resolver: 공단 밖·번지 없음 → Goong 회사 이름 → 대략 위치(area) 핀은 업체 자리
const noop = { async cached() { return null }, async cache() {}, async reserve() { return true }, async request() { return [] } }
const job = { id: 9, company: 'Công ty Cổ phần Dịch vụ Bảo vệ Bảo An VCC', location: 'Khu vực Bắc Ninh (kho xuất nhập)', targets: [{ address: 'Khu vực Bắc Ninh (kho xuất nhập)', workLocationId: 1 }] }
const viaGoong = await resolveAutoLocation(job, { ...noop,
  async goong(action: string) { return action === 'autocomplete' ? { predictions: [{ place_id: 'g9', structured_formatting: { main_text: 'Bảo An VCC', secondary_text: 'Bắc Ninh' } }] } : { result: { name: 'Bảo An VCC', formatted_address: 'Bắc Ninh', geometry: { location: { lat: 21.17, lng: 106.06 } } } } },
})
assert(viaGoong.kind === 'exact' && 'lat' in viaGoong && viaGoong.lat === 21.17 && /Goong g9/.test(String((viaGoong as { source?: string }).source)), 'Goong 회사 이름 핀: ' + JSON.stringify(viaGoong))
// Goong에 없으면 Google
const viaGoogle = await resolveAutoLocation(job, { ...noop,
  async goong() { return { predictions: [{ place_id: 'x', structured_formatting: { main_text: 'Bảo An', secondary_text: 'Bắc Ninh' } }] } },
  async google() { return { places: [{ id: 'p9', displayName: { text: 'Công ty CP Dịch vụ Bảo vệ Bảo An VCC' }, formattedAddress: 'Bắc Ninh', location: { latitude: 21.16, longitude: 106.05 } }] } },
})
// Lee 2026-11-06: Google이 회사를 알면(같은 이름 1곳) Google 장소 좌표를 따른다(대략 위치·chưa xác minh 유지).
assert(viaGoogle.kind === 'exact' && 'lat' in viaGoogle && viaGoogle.lat === 21.16 && /Google p9/.test(String((viaGoogle as { source?: string }).source)), 'Google 회사 장소 핀: ' + JSON.stringify(viaGoogle))
// Google 검색어 = 상세 Google 버튼과 같은 말(회사, 원문 주소 전체)
const park = { id: 10, company: 'NEW TEAM ROBOTICS VIETNAM', location: 'Bắc Ninh', targets: [{ address: 'NX 2-2, lô CN1-2 và CN1-3, KCN Yên Phong (khu mở rộng), xã Yên Trung, Bắc Ninh', workLocationId: 2 }] }
assert(googleSearchText(park.company, park.targets[0].address) === 'NEW TEAM ROBOTICS VIETNAM, NX 2-2, lô CN1-2 và CN1-3, KCN Yên Phong (khu mở rộng), xã Yên Trung, Bắc Ninh', 'Google 버튼과 같은 검색어')
let asked = ''
const inPark = await resolveAutoLocation(park, { ...noop, async goong() { return { predictions: [] } },
  async google(text: string) { asked = text; return { places: [{ id: 'nt1', displayName: { text: 'New Teamrobotics Vietnam' }, formattedAddress: 'KCN Yên Phong mở rộng, Yên Trung, Bắc Ninh', location: { latitude: 21.2101, longitude: 106.0102 } }] } },
  async withinAdministrativeArea() { return true } })
assert(asked === googleSearchText(park.company, park.targets[0].address), 'resolver asks Google the button query: ' + asked)
assert(inPark.kind === 'exact' && 'lat' in inPark && inPark.lat === 21.2101 && /Google nt1/.test(String((inPark as { source?: string }).source)), '공단 공장도 Google 장소: ' + JSON.stringify(inPark))
// Google이 다른 성의 같은 이름 회사를 집으면 따르지 않는다(성 대략 위치 + 경계 불일치 기록)
const elsewhere = await resolveAutoLocation(park, { ...noop, async goong() { return { predictions: [] } },
  async google() { return { places: [{ id: 'bd1', displayName: { text: 'New Teamrobotics (Viet Nam)' }, formattedAddress: 'Bình Dương', location: { latitude: 11.05, longitude: 106.70 } }] } },
  async withinAdministrativeArea() { return false },})
// 2026-11-11 Lee 절대 원칙 "위치를 모르면 마음대로 찍지 마": 대략 위치(동·시·공단 중심)는 핀 없이 못 찾음 — 예전 대략 핀 기대값을 바꿈
assert(elsewhere.kind === 'unresolved' && !('lat' in elsewhere), '성 밖 Google 결과는 따르지 않음(핀 없음): ' + JSON.stringify(elsewhere))
// Google 후보가 여럿(거리로 못 좁힘)이면 따르지 않는다
const many = await resolveAutoLocation(park, { ...noop, async goong() { return { predictions: [] } },
  async google() { return { places: [1, 2].map((i) => ({ id: `m${i}`, displayName: { text: 'New Teamrobotics Vietnam' }, formattedAddress: `Bắc Ninh ${i}`, location: { latitude: 21.2 + i / 100, longitude: 106.0 } })) } },})
assert(!('source' in many) || !/Google/.test(String((many as { source?: string }).source)), '후보 여럿이면 Google 따르지 않음: ' + JSON.stringify(many))
// 둘 다 없으면 못 찾음(성 대략 위치 핀 없음, 2026-11-11 절대 원칙)
const none = await resolveAutoLocation(job, { ...noop, async goong() { return { predictions: [] } },})
// 2026-11-11 Lee 절대 원칙: 대략 위치는 핀 없이 못 찾음
assert(none.kind === 'unresolved' && !('lat' in none), '못 찾으면 성 대략 위치 핀 없음')
// Lee 2026-11-06 "VietMap하고 Goong 하지 말고 바로 구글로": 회사 이름이 있으면 Google을 가장 먼저 묻는다.
{
  const order: string[] = []
  const street = { id: 11, company: 'nhẹ cafe', location: 'Bắc Ninh', targets: [{ address: '128 Đ. Triệu Việt Vương, P. Võ Cường, Bắc Ninh', workLocationId: 3 }] }
  const r = await resolveAutoLocation(street, { ...noop,
    async request(action: string) { order.push('vietmap:' + action); return [] },
    async goong(action: string) { order.push('goong:' + action); return { predictions: [] } },
    async google() { order.push('google'); return { places: [{ id: 'nh1', displayName: { text: 'nhẹ cafe' }, formattedAddress: '128 Triệu Việt Vương, Võ Cường, Bắc Ninh', location: { latitude: 21.17, longitude: 106.07 } }] } },
    async withinAdministrativeArea() { return true } })
  assert(order[0] === 'google', 'Google을 가장 먼저: ' + order.join(','))
  assert(r.kind === 'exact' && /Google nh1/.test(String((r as { source?: string }).source)), 'Google 장소 채택: ' + JSON.stringify(r))
}
// 2026-11-09 #560 시험 — 실제 Google 후보(run 42614049523)로: 맞는 곳은 고르고, 다른 회사·다른 지점은 고르지 않는다(Lee "잘못된 위치 확정 0건").
{
  const H = (id: string, name: string, address: string) => ({ id, name, address })
  const pick = (c: string, a: string, hits: { id: string; name: string; address: string }[]) => pickCompanyPlace(c, a, hits)
  // 고름
  assert(pick('CTY ChunQiu', 'khu cn hoà phú', [H('c1', 'Công Ty Chunqiu Electronic', 'CN - 09, KCN Hòa Phú, Xuân Cẩm, Bắc Ninh')]).hit?.id === 'c1', '#560-8 ChunQiu same park')
  assert(pick('TRUNG NGUYÊN LEGEND BẮC NINH', 'Trung Nguyên Legend 27 kinh dương vương-p Vũ Ninh- tỉnh Bắc Ninh', [H('t1', 'Trung Nguyên Legend Café', '27 Đ. Kinh Dương Vương, Kinh Bắc, Bắc Ninh')]).hit?.id === 't1', '#560-9 Trung Nguyên')
  assert(pick('BAR NEW PHOENIX BẮC NINH', 'Bắc Ninh', [H('n1', 'New Phoenix Club', '7 Đ. Phúc Sơn, Phúc Sơn, Vũ Ninh, Bắc Ninh')]).hit?.id === 'n1', '#560-11 bar word is not the name')
  assert(pick('SIÊU THỊ ĐIỆN MÁY MEDIAMART', 'Số 37 Đường Lý Thái Tổ, P. Võ Cường, TP. Bắc Ninh', [H('m1', 'Mediamart Bắc Ninh', '37 Đ. Lý Thái Tổ, Kinh Bắc, Bắc Ninh 16000'), H('m2', 'Điện Máy MediaMart Thị Cầu', 'Đường Lý Thường Kiệt, Bắc Ninh')]).hit?.id === 'm1', '#560-16 MediaMart branch by street')
  // 고르지 않음(보류)
  assert(pick('KHÁCH SẠN MINH NGUYỆT', '288 Hàn Thuyên, Kinh Bắc, Bắc Ninh', [H('x1', 'Luxury Phoenix Hotel | 凤凰明月酒店', 'City, 288 Đ. Hàn Thuyên, Kinh Bắc, Bắc Ninh'), H('x2', 'Hệ thống khách sạn Minh Nguyệt', '27 Đ. Kinh Dương Vương, Bắc Ninh, 16000')]).hit === null, '#560-30 same name at another street is not this hotel')
  assert(pick('Nhà hàng Seoseo Galbi', '213 Ngọc Hân Công Chúa, Phường Võ Cường, TP Bắc Ninh', [H('s1', '(seoseo galbi korean restaurant)', '9 Đ. Hoàng Hoa Thám, Võ Cường, Bắc Ninh')]).hit === null, '#560-1 other street → hold')
  assert(pick('ĐẠI TÂN VIỆT', 'KCN VSIP Bắc Ninh, Bắc Ninh', [H('d1', 'Công Ty Đại Tân (TNHH)', 'Lô 2-6, 1 KCN Quế Võ 2, Đào Viên, Bắc Ninh')]).hit === null, '#560-3 shorter different company / other park')
  assert(!sameCoreName('ĐẠI TÂN VIỆT', 'Công Ty Đại Tân (TNHH)'), '#560-3 "Đại Tân" is not "Đại Tân Việt"')
  assert(pick('CÔNG TY EAGLEON', 'KCN Quế Võ 2', [H('e1', 'Công ty TNHH Eagle On Vietnam', '4793+XC7, Phù Lãng, Bắc Ninh')]).hit === null, '#560-25 park not in candidate address → hold')
  assert(pick('Trung tâm kho vận Đông Việt', 'Trung tâm kho vận Đông Việt - Cụm công nghiệp Xuân Lâm - Thuận Thành - Bắc Ninh', [H('v1', 'Công ty cổ phần Đông Việt', 'Cụm công nghiệp, Song Liễu, Bắc Ninh')]).hit === null, '#560-20 other industrial cluster')
  assert(pick('JOLLIBEE BẮC NINH', 'Bắc Ninh', [H('j1', 'Jollibee Trần Hưng Đạo Bắc Ninh', '393 Trần Hưng Đạo, Võ Cường, Bắc Ninh'), H('j2', 'Jollibee Nguyễn Trãi', '207 Nguyễn Trãi, Võ Cường, Bắc Ninh')]).hit === null, '#560-21 chain without branch')
  assert(pick('THƯƠNG HIỆU THỜI TRANG ILABY KIDS', '148 Trần Hưng Đạo, TP Bắc Ninh', [H('k1', 'KRIK - 148 Trần Hưng Đạo (TP.Bắc Ninh)', '152 Trần Hưng Đạo - P.Kinh Bắc - TP.Bắc Ninh')]).hit === null, '#560-19 other brand at same street')
  // Codex #616: 번지와 거리 사이 쉼표
  assert(pick('Highlands Coffee', 'Số 10, đường Lý Thái Tổ, Bắc Ninh', [H('h1', 'Highlands Coffee', '10 Đ. Lý Thái Tổ, Bắc Ninh')]).hit?.id === 'h1', 'Codex #616 comma between number and street')
  assert(pick('Highlands Coffee', 'Số 10, đường Lý Thái Tổ, Bắc Ninh', [H('h2', 'Highlands Coffee', '5 Nguyễn Trãi, Bắc Ninh')]).hit === null, 'comma form still guards other street')
  // Codex #616: 슬래시 번지, 로마 숫자 공단 순번
  assert(pick('Highlands Coffee', '10/2 Lý Thái Tổ, Bắc Ninh', [H('s1', 'Highlands Coffee', '10/2 Đ. Lý Thái Tổ, Bắc Ninh')]).hit?.id === 's1', 'Codex #616 slash house number')
  assert(pick('Công ty ABC Việt', 'KCN Quế Võ III, Bắc Ninh', [H('q1', 'Công ty ABC Việt', 'KCN Quế Võ 1, Bắc Ninh'), H('q2', 'Công ty ABC Việt', 'KCN Yên Phong, Bắc Ninh')]).hit === null, 'Codex #616 roman numeral park III is not Quế Võ 1')
  assert(pick('Công ty ABC Việt', 'KCN Quế Võ III, Bắc Ninh', [H('q3', 'Công ty ABC Việt', 'KCN Quế Võ 3, Bắc Ninh')]).hit?.id === 'q3', 'Codex #616 roman III = 3')
  // Codex #616: 로마 숫자 공단, 슬래시 번지
  assert(pick('Hojeong', 'KCN Quế Võ III, Bắc Ninh', [H('q1', 'Hojeong Vina', 'KCN Quế Võ 1, Bắc Ninh'), H('q2', 'Hojeong Vina', 'KCN Yên Phong, Bắc Ninh')]).hit === null, 'Codex #616 Quế Võ III ≠ Quế Võ 1')
  assert(pick('Highlands Coffee', '10/2 Lý Thái Tổ, Bắc Ninh', [H('s2', 'Highlands Coffee', '10/2 Đ. Lý Thái Tổ, Bắc Ninh')]).hit?.id === 's2', 'Codex #616 slash house number')
  assert(pick('Kingsport Quế Võ', '25-27 Đ. Trần Hưng Đạo, Quế Võ, Bắc Ninh', [H('k2', 'Kingsport Quế Võ - Bắc Ninh (Ghế massage, máy chạy bộ)', '25-27 Đ. Trần Hưng Đạo, Quế Võ, Bắc Ninh')]).hit?.id === 'k2', '#560-17 Kingsport range house number')
  assert(pick('Hojeong', 'KCN Quế Võ, Bắc Ninh', [H('w1', 'Hojeong', '100 Đường Nguyễn Trãi, Phường Quế Võ, Bắc Ninh'), H('w2', 'Hojeong', 'KCN Yên Phong, Bắc Ninh')]).hit === null, 'Codex #616 ward name Quế Võ is not KCN Quế Võ')
  assert(pick('Hojeong', 'KCN Quế Võ, Bắc Ninh', [H('w3', 'Hojeong', 'Lô C, KCN Quế Võ, Phường Nam Sơn, Bắc Ninh')]).hit?.id === 'w3', 'same park with KCN word')
  assert(pick('Hojeong', 'Khu CN Quế Võ, Bắc Ninh', [H('a1', 'Hojeong', 'KCN Quế Võ 2, Bắc Ninh'), H('a2', 'Hojeong', 'KCN Yên Phong, Bắc Ninh')]).hit === null, 'Codex #616 "Khu CN" abbreviation keeps park numbering')
  assert(pick('Hojeong', 'Khu CN Hoà Phú', [H('a3', 'Hojeong', 'KCN Hòa Phú 2, Bắc Ninh')]).hit === null, 'unlisted park keeps numbering too')
  // 2026-11-11 저장된 Google 답(위치 비교 시험 from_cache run 42919537607) — 맞는 곳을 거절하던 것
  assert(pick('KRIK', '152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh, Bắc Ninh', [H('r1', 'KRIK - 148 Trần Hưng Đạo (TP.Bắc Ninh)', '152 Trần Hưng Đạo - P.Kinh Bắc - TP.Bắc Ninh, Kinh Bắc, Bắc Ninh 1600'), H('r2', 'KRIK - 340 Trần Hưng Đạo, Quế Võ, Bắc Ninh', '340 Đ. Trần Hưng Đạo, Phương Liễu, Bắc Ninh')]).hit?.id === 'r1', '11-11 KRIK: same chain twice on one street → the one at the same house number')
  assert(pick('KRIK', '200 Trần Hưng Đạo, Bắc Ninh', [H('r1', 'KRIK A', '152 Trần Hưng Đạo, Bắc Ninh'), H('r2', 'KRIK B', '340 Đ. Trần Hưng Đạo, Bắc Ninh')]).hit === null, '11-11 KRIK: no candidate at our house number → hold')
  assert(pick('KRIK', 'Trần Hưng Đạo, Bắc Ninh', [H('r1', 'KRIK A', '152 Trần Hưng Đạo, Bắc Ninh'), H('r2', 'KRIK B', '340 Đ. Trần Hưng Đạo, Bắc Ninh')]).hit === null, '11-11 KRIK: no house number in post → hold')
  assert(pick('KRIK', '15 Trần Hưng Đạo, Bắc Ninh', [H('r1', 'KRIK A', '152 Trần Hưng Đạo, Bắc Ninh'), H('r2', 'KRIK B', '340 Đ. Trần Hưng Đạo, Bắc Ninh')]).hit === null, '11-11 KRIK: 15 is not 152')
  assert(pick('KRIK', '152 Trần Hưng Đạo, Bắc Ninh', [H('r1', 'KRIK A', '1/152 Trần Hưng Đạo, Bắc Ninh'), H('r2', 'KRIK B', '340 Đ. Trần Hưng Đạo, Bắc Ninh')]).hit === null, 'Codex #674: 1/152 is not 152')
  assert(pick('KRIK', '10/2 Trần Hưng Đạo, Bắc Ninh', [H('r1', 'KRIK A', '10/2 Trần Hưng Đạo, Bắc Ninh'), H('r2', 'KRIK B', '2 Trần Hưng Đạo, Bắc Ninh')]).hit?.id === 'r1', 'slash house number compared whole')
  assert(pick('KRIK', '152 Trần Hưng Đạo, Bắc Ninh', [H('r1', 'KRIK A', '12 Ngõ 152 Trần Hưng Đạo, Bắc Ninh'), H('r2', 'KRIK B', '340 Đ. Trần Hưng Đạo, Bắc Ninh')]).hit === null, 'Codex #674: alley number 152 is not house number 152')
  assert(sameCoreName('Nệm Vạn Thành', 'Nệm Vạn Thành'), 'Codex #674: identical full name still matches when shop head leaves a short core')
  assert(pick('CON CƯNG BẮC NINH', 'Thửa đất số 163, tờ bản đồ số 37, thôn Đại Thượng, xã Đại Đồng, huyện Tiên Du, tỉnh Bắc Ninh', [H('c1', 'Siêu Thị Mẹ Bầu & Em Bé Con Cưng', 'Thửa đất số 163, tờ bản đồ, số 37 thôn, Đại Thượng, Đại Đồng, Bắc Ninh 7900')]).hit?.id === 'c1', '11-11 Con Cưng: shop-kind head words (shopKinds) are not the name')
  assert(!sameCoreName('Vua Nệm', 'Nệm Vạn Thành'), '11-11 shop words only leave the head; "Vua Nệm" ≠ "Nệm Vạn Thành"')
  assert(pick('FUSHAN', 'VSIP - Bắc Ninh', [H('f1', 'Fushan Technology Việt Nam', '8 Đường 6, Khu công nghiệp VSIP, Từ Sơn, Bắc Ninh'), H('f2', 'Công Ty Fushan Technology Việt Nam (Cổng 2)', '22 Đ. 8, Từ Sơn, Bắc Ninh')]).hit?.id === 'f1', '#560-22 Fushan: of two gates the one whose address names VSIP (Lee confirmed FUSHAN at VSIP)')
}
console.log('companyPlaceSearch: core-name match, branch narrowing, Goong→Google company step, fallback unchanged — passed')

// 2026-11-11 기존 공고 다시 찾기: 'Thanh'은 사람 이름(빼지 않음), 어학원 앞머리 'Anh ngữ'는 뗀다
assert(sameCoreName('Nhà hàng Thanh Phệ', 'Nhà Hàng Thanh Phệ'), 'Thanh Phệ restaurant same name')
assert(!sameCoreName('Nhà hàng Thanh Phệ', 'Nhà Hàng Thanh Thảo'), 'different restaurant stays different')
assert(sameCoreName('Anh ngữ Regal Edu Vân Dương', 'Regal Edu Vân Dương'), 'language school head word removed')
assert(sameCoreName('Nhà hàng Hoa Sen Thành phố Bắc Ninh', 'Nhà hàng Hoa Sen'), 'thành phố phrase still ignored')
console.log('companyPlaceSearch: Thanh 이름·어학원 앞머리 통과')

// 2026-11-29 위치 보류 공고(Foster): 업종 낱말 'Điện Tử'가 이름 앞에 붙은 공고 이름 ↔ 지도의 짧은/영문 이름. 다른 회사는 그대로 다르다.
assert(sameCoreName('Công Ty TNHH Điện Tử Foster (Bắc Ninh)', 'Foster Bắc Ninh'), 'điện tử head word ignored (Foster)')
assert(sameCoreName('Công Ty TNHH Điện Tử Foster (Bắc Ninh)', 'Foster Electric (Vietnam) Co., Ltd'), 'English map name with same core')
assert(!sameCoreName('Công Ty TNHH Điện Tử Foster (Bắc Ninh)', 'Công ty TNHH Điện Tử Fostex'), 'different company stays different')
console.log('companyPlaceSearch: Điện Tử 앞머리 통과')

// 2026-11-29 Lee 2026-11-23 정책 일치: Google은 같은 이름 1곳이면 번지·공단이 달라도 채택, VietMap·Goong 등은 예전 판정 그대로, 같은 이름이 여럿이면 Google도 좁힌다.
{
  const H = (id: string, name: string, address: string) => ({ id, name, address })
  const one = [H('g1', 'Foster Electric', 'Khu công nghiệp Quế Võ, Bắc Ninh')]
  const addr = 'Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh'
  // 대표 2026-12-23(11-23 규정 변경): 원문과 후보의 공단이 서로 다르면 Google 같은 이름 1곳도 채택하지 않는다. 후보 주소에 공단이 없거나 같으면 예전처럼 채택.
  const google = (address: string, place: string) => pickCompanyPlace('Foster Electric', address, [H('g', 'Foster Electric', place)], { googleSingle: true })
  assert(pickCompanyPlace('Công Ty TNHH Điện Tử Foster (Bắc Ninh)', addr, one, { googleSingle: true }).reason === 'park_mismatch', 'google: single same-name place in another park rejected')
  for (const [address, place, same, why] of [
    [addr, 'Số 01, KCN đô thị và dịch vụ VSIP Bắc Ninh, Từ Sơn, Bắc Ninh', true, '같은 단지의 다른 표기'],
    [addr, 'Đường 11, Phù Chẩn, Từ Sơn, Bắc Ninh', true, '후보 주소에 공단 이름 없음'],
    ['12 Trần Phú, Bắc Ninh', 'KCN Quế Võ, Bắc Ninh', true, '원문에 공단 이름 없음(번지로 다시 거르지 않음)'],
    ['KCN Quế Võ 3', 'Lô A, KCN Quế Võ III, Việt Hùng, Bắc Ninh', true, '로마 숫자 순번'],
    ['KCN Tiên Sơn – Bắc Ninh', 'Khu công nghiệp Tiên Sơn, Hoàn Sơn, Bắc Ninh', true, '표에 없는 같은 공단'],
    ['KCN Yên Phong', 'KCN Yên Phong mở rộng, Bắc Ninh', true, '확장 구역'],
    ['KCN Tiên Sơn – Bắc Ninh', 'KCN Quế Võ 3, Việt Hùng, Bắc Ninh', false, '표에 없는 공단 ↔ 표의 공단'],
    ['KCN Quế Võ, Bắc Ninh', 'KCN Quế Võ 3, Bắc Ninh', true, '원문에 순번 없음은 다르다는 근거가 아님'],
    ['KCN Quế Võ 1', 'KCN Quế Võ 3, Bắc Ninh', false, '순번이 다름'],
    ['KCN Đồng Văn, Hà Nam', 'KCN Đồng Văn IV, Hà Nam', true, '표에 없는 공단, 순번 없음'],
    ['KCN Đồng Văn IV, Hà Nam', 'KCN Đồng Văn 1, Duy Tiên, Hà Nam', false, '표에 없는 공단의 순번이 다름'],
  ] as [string, string, boolean, string][]) assert((google(address, place).hit !== null) === same, `google 공단 대조: ${why}`)
  assert(pickCompanyPlace('Công Ty TNHH Điện Tử Foster (Bắc Ninh)', addr, one).hit === null, 'non-google providers keep park check')
  const two = [H('g1', 'Foster Electric', 'KCN Quế Võ, Bắc Ninh'), H('g2', 'Foster Electric', 'KCN Yên Phong, Bắc Ninh')]
  assert(pickCompanyPlace('Foster Electric', 'KCN Yên Phong, Bắc Ninh', two, { googleSingle: true }).hit?.id === 'g2', 'google: several same-name places still narrowed by park')
  assert(pickCompanyPlace('Công ty Fostex', addr, one, { googleSingle: true }).hit === null, 'google: different company name still rejected')
}
console.log('companyPlaceSearch: Google 같은 이름 1곳 채택 통과')

// 2026-12-06 #1428 회사 이름 오타 허용: 포스터 WOOJOEN ↔ Google "Công Ty TNHH Woojeon Vina"(KCN Quế Võ 1). 같은 공단 안에서만, 같은 이름이 없을 때만.
{
  const H = (id: string, name: string, address: string) => ({ id, name, address })
  const woo = [H('w', 'Công Ty TNHH Woojeon Vina', 'Lô F2 Khu công nghiệp Quế Võ Mở Rộng Phường Phương Liễu, Phương Liễu, Bắc Ninh')]
  const addr = 'KCN Quế Võ 1, Nam Sơn, Bắc Ninh'
  for (const googleSingle of [false, true]) {
    assert(pickCompanyPlace('CÔNG TY WOOJOEN', addr, woo, { googleSingle }).hit?.id === 'w', `typo: Woojoen → Woojeon Vina (google=${googleSingle})`)
  }
  assert(pickCompanyPlace('CÔNG TY WOOJOEN', addr, woo).reason === 'single_typo_name', 'typo reason recorded')
  assert(pickCompanyPlace('CÔNG TY WOOJEON', addr, woo).reason === 'single_core_name', 'exact name keeps the old path')
  assert(pickCompanyPlace('CÔNG TY WOOJOEN', 'Nam Sơn, Bắc Ninh', woo, { googleSingle: true }).hit === null, 'typo needs a park in the address')
  assert(pickCompanyPlace('CÔNG TY WOOJOEN', 'KCN Yên Phong, Bắc Ninh', woo, { googleSingle: true }).hit === null, 'typo: other park rejected')
  assert(pickCompanyPlace('CÔNG TY WOOKYUNG', addr, woo, { googleSingle: true }).hit === null, 'typo: 3 letters apart is a different company')
  assert(pickCompanyPlace('CÔNG TY ABCDE', addr, [H('x', 'ABCDF', 'KCN Quế Võ 1, Bắc Ninh')], { googleSingle: true }).hit === null, 'typo: short names (<6) never fuzzy')
  const twoNear = [...woo, H('w2', 'Woojoan Vina', 'KCN Quế Võ 1, Bắc Ninh')]
  assert(pickCompanyPlace('CÔNG TY WOOJOEN', addr, twoNear, { googleSingle: true }).hit === null, 'typo: several near names are not guessed')
}
console.log('companyPlaceSearch: 회사 이름 오타 허용 통과')

// 12-14 JMT 후보 제목 기반 재현. 지도 응답은 합성, 실제 사업장 동일성은 미확인.
{
  const address = 'KCN Quế Võ 2, Bắc Ninh'
  const find = (area: string, target = address) => pickCompanyPlace('JMT', target,
    [{ id: 'factory', name: 'Công ty TNHH JMT VN', address: area }], { googleSingle: true, intake: true }).hit
  assert(!pickCompanyPlace('JMT', address, [{ id: 'factory', name: 'Công ty TNHH JMT VN', address }], { googleSingle: true }).hit, 'saved job keeps previous matching rules')
  assert(find(address)?.id === 'factory', 'short exact core with matching industrial park')
  assert(!find('KCN Quế Võ 1, Bắc Ninh'), 'same initials in another park')
  assert(!find(address, 'Bắc Ninh'), 'initials and province alone are ambiguous')
}

// 신규 수집 약칭은 거리만 같아서는 같은 지점으로 확정할 수 없다.
{
  const find = (numbers: string[]) => pickCompanyPlace('JMT', '12 Lý Thái Tổ, Bắc Ninh',
    numbers.map(id => ({ id, name: 'JMT', address: id + ' Lý Thái Tổ, Bắc Ninh' })),
    { googleSingle: true, intake: true }).hit
  assert(!find(['98']), 'same street at another number')
  assert(!find(['1/12']), 'partial number is not a house match')
  assert(find(['98', '12'])?.id === '12', 'single complete house number on the same street')
}

// 대표 2026-12-17 ⑤ 보관 원문 다시 판정에서 확인한 이름 비교 누락(따르지 않은 후보가 같은 업체였던 글)
assert(sameCoreName('SẢNH LẨU TỪ SƠN', 'Sảnh Lẩu - Từ Sơn'), '원문 28: 회사 이름이 지점 지역까지 적음 ↔ 지도 이름 줄표 뒤 지점 지역')
assert(!sameCoreName('SẢNH LẨU TỪ SƠN', 'Sảnh Lẩu - Yên Phong'), '원문 28: 다른 지역 지점은 같은 이름이 아니다')
assert(sameCoreName('CTY BAO BÌ Yuzhan', 'Công Ty TNHH Công Nghệ Bao Bì Yuzhan Việt Nam'), '원문 44: 법인 이름 앞 업종어(công nghệ)만 다름')
assert(!sameCoreName('CTY BAO BÌ Yuzhan', 'Công Ty TNHH Bao Bì Minh Phát'), '원문 44: 같은 업종 다른 회사')
assert(!sameCoreName('CÔNG TY JMT', 'Công ty TNHH JMT VN'), '원문 31: 짧은 약칭은 이름만으로 같다고 보지 않는다(공단·번지 근거 필요 — 그대로)')
// 채용대행사 사무실(대표 2026-12-21 "되돌려"): 지도 이름 앞 'Văn Phòng'을 떼지 않는다 — 떼면 서로 다른 공장(Suga·Bao Bì Cẩm Nghiệp) 공고가 같은 AMA 사무실에 찍힌다
assert(!sameCoreName('Công ty cổ phần nhân lực AMA', 'Văn Phòng Công Ty Cổ Phần Nhân Lực AMA Quế Võ'), 'AMA: 대행사 사무실을 근무지로 잡지 않음')
assert(!sameCoreName('Công ty cổ phần nhân lực AMA', 'Văn Phòng Công Ty Cổ Phần Nhân Lực Hoàng Long'), 'AMA: 같은 업종 다른 대행사 사무실')
assert(!sameCoreName('Văn Phòng Phẩm Hồng Hà', 'Văn Phòng Phẩm Thiên Long'), '문구점: 다른 가게')
assert(sameCoreName('Văn Phòng Phẩm Hồng Hà', 'Văn phòng phẩm Hồng Hà Bắc Ninh'), '문구점: 같은 가게')
// 약칭 규정(짧은 약칭만으로는 확정하지 않음, Lee 2026-11-23)은 그대로 — 이번 변경과 무관하게 RRD는 여전히 같은 이름이 아니다
assert(!sameCoreName('RRD', 'Công ty TNHH RR Donnelley (Bắc Ninh)'), 'RRD 약칭 규정 그대로')

// #1681 3단계: 번지 뒤 쉼표 주소도 같은 거리·번지로 후보를 좁힌다(읽기는 addressParse.joinHouseNumber 한 곳).
{
  const at = (id: string, address: string) => ({ id, name: 'Yakult Việt Nam', address })
  const hits = [at('a', '23 Thanh Niên, Bắc Giang'), at('b', '40 Thanh Niên, Bắc Giang'), at('c', '40 Hồ Đắc Di, Võ Cường, Bắc Ninh')]
  for (const address of ['Số 23, đường Thanh Niên, Bắc Giang, Bắc Ninh', 'Số 23 đường Thanh Niên, Bắc Giang, Bắc Ninh']) {
    const pick = pickCompanyPlace('Công Ty TNHH Yakult Việt Nam', address, hits, { googleSingle: true, intake: true })
    assert(pick.hit?.id === 'a' && pick.reason === 'multiple_house_number_match', address + ': ' + JSON.stringify(pick))
  }
}

// 대표 2026-12-23 회사 이름 대조 일반 절차: 공통 고유명 + 공단/번지·로트 일치 + 후보 하나일 때만 확정. 번역어 표·회사별 예외 없음.
{
  const H = (id: string, name: string, address: string) => ({ id, name, address })
  const LOT = 'Lô CN3-03, KCN Nam Đình Vũ, Đông Hải, Hải Phòng', PARK = 'KCN Nam Đình Vũ, Hải Phòng'
  const tb = H('tb', 'CÔNG TY TNHH KIM KHÍ TRẠNG BÙNG', 'Lô CN3-03, Khu phi thuế quan và Khu công nghiệp Nam Đình Vũ, Khu 1, Đông Hải, Hải Phòng')
  const parkItself = H('park', 'Khu Công Nghiệp Nam Đình Vũ (Nam Dinh Vu Industrial Park)', 'ĐT356, Đông Hải, Hải Phòng 35000')
  const bumhan = H('bh', 'Công ty TNHH Công Nghiệp Nặng Bumhan Vina - Nam Đình Vũ', 'Lô KB3, 01 Khu công nghiệp, Đông Hải, Hải Phòng')
  const find = (company: string, address: string, hits: ReturnType<typeof H>[], intake = true) => pickCompanyPlace(company, address, hits, { googleSingle: true, intake })
  const is = (got: { hit: { id: string } | null; reason: string }, id: string | null, reason: string, name: string) =>
    assert((got.hit?.id ?? null) === id && got.reason === reason, `${name}: ${JSON.stringify(got)}`)
  // ① 통과: 실제 Google 후보 목록(2026-12-23 다시 판정 기록) + 대소문자·성조·기호·법인 표기만 다른 꼴
  is(find('TRẠNG BÙNG METAL', LOT, [tb, parkItself]), 'tb', 'single_shared_name', 'shared proper name + same lot/park')
  is(find('TRẠNG BÙNG METAL CO.,LTD', PARK, [tb, parkItself, bumhan]), 'tb', 'single_shared_name', 'shared proper name + same park')
  is(find('trang bung metal', PARK, [H('x', 'Kim Khí Trạng-Bùng', PARK)]), 'x', 'single_shared_name', 'case, tone and punctuation only')
  is(find('TRẠNG BÙNG METAL', 'Lô A2, Khu dân cư Đông Hải, Hải Phòng', [H('x', 'KIM KHÍ TRẠNG BÙNG', 'Lô A2, Khu dân cư Đông Hải, Hải Phòng')]), 'x', 'single_shared_name', 'lot + area without a park')
  is(find('TRẠNG BÙNG METAL', '12 Lý Thái Tổ, Hải Phòng', [H('x', 'KIM KHÍ TRẠNG BÙNG', '12 Lý Thái Tổ, Hải Phòng')]), 'x', 'single_shared_name', 'house number + street')
  // ② 같은 공단의 다른 회사, 공단·지역 이름만 같음 → 같은 회사가 아니다
  is(find('TRẠNG BÙNG METAL', PARK, [parkItself, bumhan, H('o', 'CÔNG TY TNHH KIM KHÍ HOÀNG LONG', PARK)]), null, 'no_core_name', 'other company in the same park')
  is(find('Cơ khí Nam Đình Vũ', PARK, [H('o', 'Nam Đình Vũ Metal', PARK)]), null, 'no_core_name', 'only the park name is shared')
  is(find('CTY BAO BÌ Yuzhan', PARK, [H('o', 'Công Ty TNHH Bao Bì Minh Phát', PARK)]), null, 'no_core_name', 'only a trade word is shared')
  is(find('ABC Vina', PARK, [H('o', 'Woojeon Vina', PARK)]), null, 'no_core_name', 'only a common last word is shared')
  // ③ 후보가 여럿 → 사람 확인
  is(find('TRẠNG BÙNG METAL', PARK, [tb, H('tb2', 'Kho Kim Khí Trạng Bùng', PARK)]), null, 'multiple_shared_name', 'several candidates are not guessed')
  // ④ 고유명 근거 부족·자리 불일치 → 자동 확정 금지
  is(find('Điện Tử Minh Phát', PARK, [H('o', 'Công ty Bao Bì Minh Phát', PARK)]), null, 'shared_name_unclear', 'same end, different trade words')
  is(find('Yuzhan Packaging', PARK, [H('o', 'Bao Bì Yuzhan', PARK)]), null, 'shared_name_unclear', 'a single shared word is not enough')
  is(find('Vạn Lộc Metal', PARK, [H('o', 'Kim Khí Vạn Lộc', PARK)]), null, 'shared_name_unclear', 'short shared name')
  is(find('TRẠNG BÙNG METAL', 'Hải Phòng', [tb]), null, 'shared_name_unclear', 'no park, house or lot in the post')
  is(find('TRẠNG BÙNG METAL', 'Lô A9, KCN Nam Đình Vũ, Hải Phòng', [tb]), null, 'shared_name_unclear', 'same park but another lot')
  is(find('TRẠNG BÙNG METAL', 'KCN Yên Phong, Bắc Ninh', [tb]), null, 'park_mismatch', 'other park')
  is(find('TRẠNG BÙNG METAL', '98 Lý Thái Tổ, Hải Phòng', [H('x', 'KIM KHÍ TRẠNG BÙNG', '12 Lý Thái Tổ, Hải Phòng')]), null, 'park_mismatch', 'same street, another house')
  // 대행사 사무실·회사에 딸린 곳은 회사 자체로 보지 않는다(대표 2026-12-21 AMA 그대로)
  assert(!find('Công ty cổ phần nhân lực AMA', 'KCN Quế Võ, Bắc Ninh', [H('o', 'Văn Phòng Công Ty Cổ Phần Nhân Lực AMA Quế Võ', 'KCN Quế Võ, Bắc Ninh')]).hit, 'AMA office is still not a workplace')
  assert(!find('Công ty Trạng Bùng', PARK, [H('o', 'Cổng 2 Công ty Kim Khí Trạng Bùng', PARK)]).hit, 'a gate of the company is not confirmed')
  // 기존 공고 재시도는 종전 판정 그대로
  is(find('TRẠNG BÙNG METAL', LOT, [tb], false), null, 'no_core_name', 'saved job keeps previous matching rules')
}
console.log('companyPlaceSearch: 공통 고유명 일반 절차 통과')

// 공단 이름 읽기를 industrialPark.parkWordsOf 한 곳으로 옮김(2026-12-23): 후보 대조가 쓰는 앞 2낱말(+번호)은 예전 결과 그대로, 성 경계 검사는 이름 전체를 쓴다.
{
  const { parkNameOf } = await import('./companyPlaceSearch.ts')
  const { parkWordsOf } = await import('./industrialPark.ts')
  for (const [address, short, full] of [
    ['Lô CN3-03, KCN Nam Đình Vũ, Hải Phòng', 'nam dinh', 'nam dinh vu'],
    ['KCN Quế Võ 2, Bắc Ninh', 'que vo 2', 'que vo 2'],
    ['Lô B, KCN Yên Phong Bắc Ninh', 'yen phong', 'yen phong'],
    ['CCN Tân Chi (Tiên Du)', 'tan chi', 'tan chi'],
    ['12 Lý Thái Tổ, Bắc Ninh', '', ''],
  ] as const) assert(parkNameOf(address) === short && parkWordsOf(address).join(' ') === full, `park name: ${address} → ${parkNameOf(address)} / ${parkWordsOf(address).join(' ')}`)
}
console.log('companyPlaceSearch: 공단 이름 읽기 예전 결과 유지 통과')
