import { INDUSTRIAL_PARKS, type IndustrialPark } from '../data/industrialParks.ts'
import { INDUSTRIAL_PARK_OUTLINES } from '../data/industrialParkOutlines.ts'
import { isParkPlace, parkLabel, shownCompany, findIndustrialPark, industrialParkDirectionsNote, industrialParkDirectionsUrl } from './industrialPark.ts'

function assert(value: boolean, label: string) { if (!value) throw new Error(label) }
const id = (...t: (string | undefined)[]) => findIndustrialPark(...t)?.id

// 데이터 무결성: 전부 출처(OSM way)가 있고, 베트남 안이며, id·출처가 중복되지 않는다
assert(INDUSTRIAL_PARKS.length === 55, `55 sourced parks (got ${INDUSTRIAL_PARKS.length})`)
assert(new Set(INDUSTRIAL_PARKS.map((p) => p.id)).size === INDUSTRIAL_PARKS.length, 'unique ids')
assert(new Set(INDUSTRIAL_PARKS.map((p) => p.source.ref)).size === INDUSTRIAL_PARKS.length, 'unique sources')
for (const p of INDUSTRIAL_PARKS) {
  // 경계 면(way)이 없는 공단은 확인해 고정한 자리(pin)가 있을 때만 표에 둔다(#1905)
  assert((p.source.provider === 'OpenStreetMap' && /^way\/\d+$/.test(p.source.ref)) || (!!p.pin && /^\d{4}-\d{2}-\d{2}$/.test(p.pin.checked) && !!p.note), `${p.id} has an OSM outline or a checked pin`)
  assert(p.lat > 8 && p.lat < 24 && p.lng > 102 && p.lng < 110, `${p.id} is inside Vietnam`)
  assert(p.aliases.length > 0 && p.aliases.every((a) => a === a.toLowerCase() && !/[^a-z0-9 ]/.test(a)), `${p.id} aliases are folded`)
}

// 영역 윤곽: 모든 공단에 같은 OSM way의 닫힌 링이 있고, 중심 좌표가 윤곽 bounds 안(= bbox 중심)에 있다
const outlined = INDUSTRIAL_PARKS.filter((p) => p.source.ref.startsWith('way/'))
for (const p of outlined) {
  const o = INDUSTRIAL_PARK_OUTLINES[p.source.ref]
  assert(!!o && o.ring.length >= 4, `${p.id} has an outline`)
  assert(o.ring[0][0] === o.ring[o.ring.length - 1][0] && o.ring[0][1] === o.ring[o.ring.length - 1][1], `${p.id} outline ring is closed`)
  assert(p.lng >= o.bounds[0] && p.lng <= o.bounds[2] && p.lat >= o.bounds[1] && p.lat <= o.bounds[3], `${p.id} center is inside its outline bounds`)
  assert(Math.abs((o.bounds[0] + o.bounds[2]) / 2 - p.lng) < 2e-5 && Math.abs((o.bounds[1] + o.bounds[3]) / 2 - p.lat) < 2e-5, `${p.id} center = outline bbox center (Overpass out center)`)
}
assert(Object.keys(INDUSTRIAL_PARK_OUTLINES).length === outlined.length && outlined.length === INDUSTRIAL_PARKS.length - 2, 'no orphan outlines')

// 길찾기: 영역 중심은 절대 목적지로 쓰지 않는다 — 출처 있는 정문·관리사무소(destination)가 있는 공단만 링크를 만든다
const vsip = findIndustrialPark('KCN VSIP, Bắc Ninh')!
assert(industrialParkDirectionsUrl(vsip) === null, 'VSIP Bắc Ninh: no sourced gate/office yet → no directions (button hidden)')
for (const p of INDUSTRIAL_PARKS) {
  const url = industrialParkDirectionsUrl(p)
  if (!p.destination) { assert(url === null, `${p.id}: no destination → no directions`); continue }
  const d = p.destination
  assert(d.source.ref.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(d.satelliteChecked), `${p.id}: destination has a source id and a satellite check date`)
  assert(url === `https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lng}`, `${p.id}: directions use the destination coordinates`)
  assert(!(d.lat === p.lat && d.lng === p.lng), `${p.id}: destination is never the area-center`)
  const o = INDUSTRIAL_PARK_OUTLINES[p.source.ref]
  const pad = 0.003 // ~300 m — 정문·사무소는 공단 윤곽 안이거나 바로 인접해야 한다
  assert(d.lng >= o.bounds[0] - pad && d.lng <= o.bounds[2] + pad && d.lat >= o.bounds[1] - pad && d.lat <= o.bounds[3] + pad, `${p.id}: destination is at the park`)
}
// 목적지가 있는 경우의 링크·안내문(합성 데이터)
const fake = { destination: { kind: 'gate', lat: 21.0801, lng: 105.968, source: { provider: 'OpenStreetMap', ref: 'node/1' }, satelliteChecked: '2026-10-07' } } as Pick<IndustrialPark, 'destination'>
assert(industrialParkDirectionsUrl(fake) === 'https://www.google.com/maps/dir/?api=1&destination=21.0801,105.968', 'URL from destination coordinates only')
assert(industrialParkDirectionsNote(fake.destination!).includes('chưa phải cổng nhà máy'), 'gate note says it is not the factory gate')
assert(industrialParkDirectionsNote({ ...fake.destination!, kind: 'office' }).includes('Ban quản lý'), 'office note')

// 실제 공고 근무지 텍스트
assert(id('KCN VSIP, Bắc Ninh') === 'vsip-bac-ninh', '"KCN VSIP, Bắc Ninh" (#4682) = VSIP Bắc Ninh — the only VSIP in Bắc Ninh')
assert(id('KCN VSIP, Hải Dương') === undefined, 'VSIP in a province without a sourced park → no guess')
assert(id('Số 10, đường 5, KCN VSIP Bắc Ninh, Phù Chẩn, Từ Sơn, Bắc Ninh, Từ Sơn') === 'vsip-bac-ninh', 'VSIP Bắc Ninh')
assert(id('Khu công nghiệp Vsip 1, Thuận An') === 'vsip-1' && id('Khu công nghiệp VSIP 2/ VSIP 2A, Tân Uyên') === 'vsip-2', 'VSIP 1 / VSIP 2')
assert(id('KCN Yên Phong Mở Rộng, Yên Phong') === 'yen-phong-mo-rong', 'Yên Phong mở rộng')
assert(id('AkzoNobel Vietnam - Lô I4-1, KCN Quế Võ 1, Phương Liễu, Quế Võ') === 'que-vo-1', 'Quế Võ 1')
assert(id('KCN Thăng Long 2 – Hưng Yên, Yên Mỹ') === 'thang-long-2-hung-yen' && id('KCN Thăng Long 2, Yên Mỹ') === 'thang-long-2-hung-yen', 'Thăng Long 2 (longest alias wins over Yên Mỹ)')
assert(id('Lô P1, KCN Thăng Long, Đông Anh') === undefined, 'KCN Thăng Long (Đông Anh) is not Thăng Long II')
assert(id('KCN Yên Mỹ, Yên Mỹ') === 'yen-my-hung-yen', 'Yên Mỹ')
assert(id('Hải Phòng (KCN Đình Vũ), Hải An') === 'dinh-vu', 'Đình Vũ')
assert(id('Lô 107 đường Amata, P. Long Bình; KCN Amata, Biên Hòa') === 'amata', 'Amata')
assert(id('KCX-CN Linh Trung 3, P. An Tịnh, Trảng Bàng') === 'linh-trung-3', 'KCX-CN Linh Trung 3')
assert(id('Lô C5 đường số 3, KCN Hiệp Phước, Hiệp Phước, TP HCM (Nhà Bè), Nhà Bè') === 'hiep-phuoc', 'Hiệp Phước')

// 이름이 비슷한 다른 공단·순번·지역 불일치는 매칭하지 않는다
assert(id('KCN Quế Võ 2, Quế Võ') === 'que-vo-2' && id('KCN Quế Võ 4, Quế Võ') === undefined, 'Quế Võ 2 is not Quế Võ 1')
assert(id('Khu công nghiệp Long Đức, Trà Vinh, Trà Vinh') === 'long-duc-tra-vinh', 'Long Đức Trà Vinh')
assert(id('Khu công nghiệp Long Đức, Biên Hòa, Đồng Nai') === undefined, 'Long Đức in another province is not matched')
assert(id('KCN Hòa Phú. Daklak, Buôn Ma Thuột') === 'hoa-phu-dak-lak', 'Hòa Phú Đắk Lắk')
assert(id('KCN Phú Tân , Hòa Phú , Thủ Dầu Một , Bình Dương, Thủ Dầu Một') === 'phu-tan-binh-duong', 'Phú Tân (Hòa Phú is a ward there)')
assert(id('Khu Công Nghiệp Tân Bình, Tân Uyên') === undefined && id('KCN Thuận Thành, Xuân Lâm, Thuận Thành') === undefined, 'parks without a sourced coordinate → none')
assert(id('Công ty Quang Minh, 12 Nguyễn Trãi, Hà Nội') === undefined, 'a company name is not a park (needs a KCN token right before the name)')
assert(id('123 Nguyễn Trãi, Quận 1') === undefined && id(undefined, '') === undefined, 'non-park texts')
// 여러 텍스트 중 처음 맞는 것
assert(id('KCN lạ, Bắc Ninh', 'KCN Đình Vũ, Hải An') === 'dinh-vu', 'first matching text wins')

// 2026-10-08: Bắc Ninh 공고에서 이름만 적힌 KCN(주소 칸에 지역이 따로 적힘)과 새로 윤곽을 넣은 공단
assert(id('KCN VSIP', 'Phường Từ Sơn, Thị xã Từ Sơn, Bắc Ninh') === 'vsip-bac-ninh' && id('KCN VISIP', 'Phường Từ Sơn, Thị xã Từ Sơn') === 'vsip-bac-ninh', '"KCN VSIP"/"VISIP" + Từ Sơn address = VSIP Bắc Ninh')
assert(id('KCN VSIP', 'Thuận An, Bình Dương') === undefined && id('KCN VSIP, Thuận An, Bình Dương') === undefined, 'plain "KCN VSIP" without a Bắc Ninh address is not guessed')
assert(id('Khu công nghiệp Vsip 1, Thuận An') === 'vsip-1' && id('KCN VSIP 2, Tân Uyên') === 'vsip-2', 'VSIP 1/2 stay separate')
assert(id('KCN QUẾ VÕ 3', 'Phường Quế Võ, Huyện Quế Võ') === 'que-vo-3' && id('KCN Quế võ 3') === 'que-vo-3', 'Quế Võ 3 = Quế Võ III, not Quế Võ 1')
assert(id('KCN Nam sơn hạp lĩnh') === 'nam-son-hap-linh' && id('Lô A2, khu công nghiệp Nam Sơn–Hạp Lĩnh, Xã Tân Chi') === 'nam-son-hap-linh', 'Nam Sơn – Hạp Lĩnh')
assert(id('KCN Thuận Thành 3, Phường Trí Quả') === 'thuan-thanh-3' && id('Khu công nghiệp Thuận Thành', 'Phường Mão Điền, Huyện Thuận Thành') === undefined, 'Thuận Thành 3 only; plain Thuận Thành is ambiguous → none')
assert(id('KCN ĐẠI ĐỒNG', 'Phường Từ Sơn, Thị xã Từ Sơn, Bắc Ninh') === 'dai-dong-hoan-son' && id('KCN Đại Đồng, Hải Dương') === undefined, 'Đại Đồng needs a Bắc Ninh address')
assert(id('KCN YÊN PHONG', 'Xã Tam Đa, Huyện Yên Phong') === 'yen-phong-1' && id('Khu công nghiệp Yên Phong (Khu mở rộng), Xã Yên Trung') === 'yen-phong-mo-rong', 'plain Yên Phong → the main entrance (대표 2026-12-27); "(Khu mở rộng)" = mở rộng')

// 2026-10-25 #4879 ADTEK: 공장 이름이 공단 이름("Nhà máy Quế Võ III/3")이면 그 공단. 회사 이름 공장은 공단 아님.
assert(id('Nhà máy Quế Võ III, Bắc Ninh') === 'que-vo-3' && id('ADTEK – Nhà máy Quế Võ 3 (Bắc Ninh)') === 'que-vo-3', 'Nhà máy Quế Võ III = KCN Quế Võ III')
assert(id('Nhà máy Samsung, Yên Phong') === undefined && id('Nhà máy sản xuất linh kiện, Bắc Ninh') === undefined, 'factory named after a company is not a park')

assert(id('Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh') === 'vsip-bac-ninh' && id('Khu đô thị và Dịch vụ VSIP Bắc Ninh, Từ Sơn') === 'vsip-bac-ninh', '"Khu đô thị & Dịch vụ VSIP Bắc Ninh" (공고 사이트의 VSIP 단지 이름, 2026-11-29) = VSIP Bắc Ninh')
assert(id('Khu đô thị & Dịch vụ ABC, phường Từ Sơn, Bắc Ninh') === undefined && id('Khu đô thị & Dịch vụ, phường Từ Sơn, Bắc Ninh') === undefined, '표에 없는 이름의 도시구역은 공단이 아니다')

console.log('industrialPark.test.ts: all assertions passed')

// 공단 위치 핀·회사 이름 없는 공장 글의 이름(대표 2026-12-24)
assert(parkLabel('Lô C2, Khu công nghiệp Quang Châu, Việt Yên, Bắc Giang') === 'KCN Quang Châu', 'park label from address')
assert(parkLabel('KCN Đồng Văn IV, Hà Nam') === 'KCN Đồng Văn IV' && parkLabel('CCN Hạp Lĩnh, Bắc Ninh') === 'CCN Hạp Lĩnh', 'numbered park and cluster')
assert(parkLabel('KCN, Bắc Ninh') === '' && parkLabel('100 Nguyễn Trãi, Hà Nội') === '' && parkLabel('') === '', 'no named park → empty')
assert(isParkPlace('KCN Quang Châu', 'Khu Công Nghiệp Quang Châu') && isParkPlace('KCN Đồng Văn IV', 'KCN Đồng Văn 4'), 'the park itself')
assert(!isParkPlace('KCN Quang Châu', 'Công ty ABC - KCN Quang Châu') && !isParkPlace('KCN Quang Châu', 'Công ty hạ tầng KCN Quang Châu') && !isParkPlace('KCN Quế Võ', 'KCN Quế Võ 2'), 'company in the park / another numbered park is not the park')
assert(shownCompany('', 'KCN Quang Châu, Bắc Giang') === 'Nhà máy tại KCN Quang Châu' && shownCompany('Công ty A', 'KCN Quang Châu') === 'Công ty A' && shownCompany(null, '174 Hoàng Hoa Thám, Bắc Ninh') === 'Chưa cung cấp tên công ty', 'shown name')
// 확인해 고정한 핀 자리(대표 2026-12-27): 모두 자기 공단 경계 안이거나 300m 안
{
  const { offPark } = await import('./goongLocate.ts')
  const pinned = INDUSTRIAL_PARKS.filter((p) => p.pin)
  assert(pinned.length >= 8 && pinned.every((p) => !offPark(p, p.pin!)), '고정 핀은 그 공단 자리: ' + pinned.filter((p) => offPark(p, p.pin!)).map((p) => p.id))
  // 예전 Yên Bình 핀(경계에서 1.2km)·VSIP 국도 핀은 경계 대조에 걸린다
  assert(offPark(findIndustrialPark('KCN Yên Bình'), { lat: 21.4104851, lng: 105.89168 }) && offPark(findIndustrialPark('KCN VSIP Bắc Ninh'), { lat: 21.0922239, lng: 105.9628104 }), '공단 밖 핀')
}
assert(id('KCN Bá Thiện, Bình Xuyên') === 'ba-thien' && id('KCN Bá Thiện II, Bình Xuyên') === undefined && id('KCN Kim Bảng') === undefined && id('KCN KIM BẢNG 1') === 'kim-bang-1', '순번이 다른 공단·순번 없는 Kim Bảng은 맞추지 않음')
// 2026-12-27 채운 공단: 순번·지역이 다른 이웃 공단과 섞이지 않는다
assert(id('KCN Yên Phong 1, Bắc Ninh') === 'yen-phong-1' && id('KCN Yên Phong II-C') === 'yen-phong-2c' && id('KCN Yên Phong 2, Bắc Ninh') === undefined, 'Yên Phong 순번')
assert(id('KCN Thuận Thành II') === 'thuan-thanh-2' && id('KCN Gia Bình 1') === 'gia-binh-1' && id('KCN Gia Bình II') === undefined && id('KCN Gia Bình') === undefined, 'Thuận Thành·Gia Bình 순번')
assert(id('KCN Đồng Văn IV, Hà Nam') === 'dong-van-4' && id('KCN Đồng Văn 3') === 'dong-van-3' && id('KCN Đồng Văn II') === undefined, 'Đồng Văn 순번')
assert(id('KCN Đình Trám, Bắc Giang') === 'dinh-tram' && id('KCN Việt Hàn, Bắc Giang') === 'viet-han-bac-giang' && id('KCN Việt Hàn, Hưng Yên') === undefined && id('KCN Bình Xuyên II') === undefined && id('KCN Tràng Duệ 3') === undefined, '박장·빈푹·하이퐁')
assert(id('KCN Tam Sơn, Từ Sơn, Bắc Ninh') === 'tam-son' && id('KCN Tam Sơn, Quảng Nam') === undefined && id('Hải Phòng: KCN Nam Đình Vũ') === 'nam-dinh-vu' && id('KCN Nam Đình Vũ 2, Hải Phòng') === undefined, '경계 없는 두 곳')
console.log('industrialPark: park label, park place and shown name passed')
