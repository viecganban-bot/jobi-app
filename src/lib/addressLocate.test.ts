import { parseStreetAddress, isWideAreaAddress, isDetailedAddress, hasConflictingProvinces, pickAddressHit, judgeAddressPois, ADDRESS_STRATEGY } from './addressLocate.ts'
import { correctedAddressAccuracy } from './jobRows.ts'

function assert(cond: boolean, msg: string) { if (!cond) throw new Error(`FAIL: ${msg}`) }

const A1 = '374 Trần Phú, Phường Tam Sơn, Thị xã Từ Sơn, Bắc Ninh'
{
  const p = parseStreetAddress(A1)
  assert(p.searchable && p.numbers[0] === '374' && p.nameTokens.join(' ') === 'tran phu', 'number + street name parsed')
  const t = parseStreetAddress('Số 354 Đường Thanh Niên, Phường Tân Hưng, Thành phố Hải Phòng')
  assert(t.numbers[0] === '354' && t.nameTokens.join(' ') === 'thanh nien', '"Số … Đường …" generic words dropped')
  const m = parseStreetAddress('Pizza Hut Bắc Ninh: 1A Lê Thái Tổ, TP. Bắc Ninh, Phường Võ Cường')
  assert(m.numbers[0] === '1a' && m.nameTokens.join(' ') === 'le thai to', 'company prefix before ":" ignored, "Tổ" is kept as a name')
  const q = parseStreetAddress('Điện Máy Xanh – Lô A1 và A2, thửa đất 50 và 51, KDC dịch vụ Đồng Khu, Phường Từ Sơn')
  assert(q.detailed && !q.searchable, 'lot-only address is detailed but not searchable')
  assert(!parseStreetAddress('Đường Số 14, Xã Tam Đa, Huyện Yên Phong').searchable, 'road number only (no name) is not searchable')
  assert(!parseStreetAddress('KCN VISIP, Phường Từ Sơn, Thị xã Từ Sơn, Bắc Ninh').detailed, 'KCN name alone is not a detailed address')
  assert(!isDetailedAddress('Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh'), 'ward-level address is not detailed')
  assert(isDetailedAddress('Phố Nguyễn Trãi, Phường Hạp Lĩnh, Thành phố Bắc Ninh'), 'street without number is detailed (but not searchable)')
}
{
  const a = parseStreetAddress('MEDIAMART - 37 Đ. LÝ THÁI TỔ, P. VÕ CƯỜNG, TP. BẮC NINH, TỈNH BẮC NINH, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh')
  assert(a.searchable && a.numbers[0] === '37' && a.nameTokens.join(' ') === 'ly thai to', 'company prefix + "Đ." + "P."/"TP." abbreviations → number + street name')
  assert(a.street === '37 Đường LÝ THÁI TỔ', 'search text drops the company prefix and expands "Đ." to "Đường"')
  assert(!isWideAreaAddress('MEDIAMART - 37 Đ. LÝ THÁI TỔ, P. VÕ CƯỜNG, TP. BẮC NINH, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh'), 'a street address is not "Khu vực rộng"')
  const b = parseStreetAddress('Pizza Hut,  1A Đ. Lê Thái Tổ, P, Võ Cường, Bắc Ninh, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh')
  assert(b.searchable && b.numbers[0] === '1a' && b.nameTokens.join(' ') === 'le thai to' && b.street === '1A Đường Lê Thái Tổ', 'a bare company name segment before the street is skipped')
  const c = parseStreetAddress('37 Đ. Lý Thái Tổ P. Võ Cường, Thành phố Bắc Ninh, Bắc Ninh')
  assert(c.street === '37 Đường Lý Thái Tổ' && c.searchable, 'abbreviation glued to the street segment (no comma) is cut')
  const d = parseStreetAddress('Công ty ABC, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh')
  assert(!d.detailed && d.street === 'Công ty ABC', 'company name alone is still not a detailed address')
  const e = parseStreetAddress('6–8 Trần Hưng Đạo, Khu 1,, Phường Quế Võ, Huyện Quế Võ, Bắc Ninh')
  assert(e.street === '6–8 Trần Hưng Đạo, Khu 1', 'following street segments are kept')
}
{
  const street = 'MEDIAMART - 37 Đ. LÝ THÁI TỔ, P. VÕ CƯỜNG, TP. BẮC NINH, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh'
  assert(correctedAddressAccuracy('region_only', street) === 'exact_text', 'region_only from the collector is corrected when the address has a street')
  assert(correctedAddressAccuracy('region_only', 'Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh') === 'region_only', 'a ward-only address stays region_only')
  assert(correctedAddressAccuracy('exact_text', 'Phường Võ Cường, Thành phố Bắc Ninh') === 'exact_text' && correctedAddressAccuracy(undefined, street) === undefined, 'other values are untouched')
}
{
  assert(isWideAreaAddress('Huyện Yên Phong, Bắc Ninh') && isWideAreaAddress('Thị xã Từ Sơn, Bắc Ninh') && isWideAreaAddress('Bắc Ninh'), 'district/province-only → Khu vực rộng')
  assert(!isWideAreaAddress('Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh') && !isWideAreaAddress('Xã Tam Đa, Huyện Yên Phong, Bắc Ninh'), 'ward/xã present → not wide')
  assert(!isWideAreaAddress('374 Trần Phú, Huyện Yên Phong') && !isWideAreaAddress(''), 'street detail or empty → not wide')
}
{
  assert(hasConflictingProvinces('Số 354 Đường Thanh Niên, Phường Tân Hưng, Thành phố Hải Phòng, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh'), 'Hải Phòng + Bắc Ninh conflict')
  assert(!hasConflictingProvinces('37 Lý Thái Tổ, TP. BẮC NINH, TỈNH BẮC NINH, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh'), 'same province written twice is fine')
}
{
  const hit = (ref: string, name: string, address: string) => ({ ref_id: ref, name, address })
  const ok = pickAddressHit(A1, [hit('a', '374 Trần Phú', 'Phường Tam Sơn, Từ Sơn, Bắc Ninh'), hit('b', '374 Trần Phú', 'Phường Hạ Long, Hạ Long, Quảng Ninh'), hit('c', '37 Trần Phú', 'Tam Sơn, Từ Sơn')])
  assert(ok.hit?.ref_id === 'a' && !ok.multiple, 'exact number + street + district → one hit; other city / other number rejected')
  assert(pickAddressHit(A1, [hit('x', '373 Trần Phú', 'Tam Sơn, Từ Sơn')]).hit === null, 'different house number is not accepted')
  assert(pickAddressHit(A1, [hit('x', '374 Trần Phú', 'Tam Sơn, Từ Sơn'), hit('y', 'Quán A - 374 Trần Phú', 'Tam Sơn, Từ Sơn')]).multiple === true, 'two matches → multiple, no auto approval')
}
{
  const poi = (units: { ward?: string; district?: string; province?: string }) => ({ name: '374 Trần Phú', address: '', lat: 21.1, lng: 105.9, refId: 'a', units })
  assert(judgeAddressPois({ address: A1 }, { hits: 1, pois: [poi({ ward: 'Phường Tam Sơn', district: 'Thị xã Từ Sơn' })] }).approvePoi !== null, 'old ward/district names match → approve')
  assert(judgeAddressPois({ address: A1 }, { hits: 1, pois: [poi({ ward: 'Phường Hạ Long', district: 'Thành phố Hạ Long', province: 'Quảng Ninh' })] }).reason === 'address_not_inside', 'other district → no pin')
  assert(judgeAddressPois({ address: A1 }, { hits: 3, pois: [] }).reason === 'address_not_found' && judgeAddressPois({ address: A1 }, { hits: 0, pois: [] }).reason === 'no_search_result', 'no hit vs no match')
}
{
  // 서버 자동 위치 찾기(autoLocationResolver)가 쓰는 ADDRESS_STRATEGY의 거르기·검색어 — 예전 일괄 실행(runAutoLocate) 시험이 보던 것 중 살아 있는 부분
  assert(ADDRESS_STRATEGY.searchText('', A1) === '374 Trần Phú, Phường Tam Sơn, Thị xã Từ Sơn, Bắc Ninh', 'query = street + the old ward/district names from the posting')
  assert(ADDRESS_STRATEGY.precheck?.(A1) === null, 'searchable address passes precheck')
  assert(ADDRESS_STRATEGY.precheck?.('Đường Số 14, Xã Tam Đa, Huyện Yên Phong, Bắc Ninh') === 'no_house_number', 'road number only → no_house_number')
  assert(ADDRESS_STRATEGY.precheck?.('Số 354 Đường Thanh Niên, Phường Tân Hưng, Thành phố Hải Phòng, Phường Võ Cường, Thành phố Bắc Ninh, Bắc Ninh') === 'address_conflict', 'two provinces → address_conflict')
}
console.log('addressLocate tests: all assertions passed')

// #1681 3단계(대표 2026-12-21): 번지 뒤 쉼표가 있어도 번지 주소(CareerLink Yakult "Số 23, đường Thanh Niên"). 다음 조각이 행정구역·공단이면 거리 이름이 아니다.
{
  const p = parseStreetAddress('Số 23, đường Thanh Niên, Bắc Giang, Bắc Ninh')
  assert(p.searchable && p.numbers[0] === '23' && p.nameTokens.join(' ') === 'thanh nien', '번지 뒤 쉼표: ' + JSON.stringify(p))
  assert(JSON.stringify(p) === JSON.stringify(parseStreetAddress('Số 23 đường Thanh Niên, Bắc Giang, Bắc Ninh')), '쉼표 유무가 같은 답')
  assert(parseStreetAddress('10/2, Trần Phú, P. Đình Bảng, Bắc Ninh').searchable, '슬래시 번지 뒤 쉼표')
  for (const x of ['Số 23, Phường Võ Cường, Bắc Ninh', '23, KCN Quế Võ, Bắc Ninh', '23']) assert(!parseStreetAddress(x).searchable, '거리 이름이 없으면 번지 주소 아님: ' + x)
}
