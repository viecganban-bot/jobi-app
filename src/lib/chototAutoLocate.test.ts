import { judgePois, pickHitToResolve, districtOf, COMPANY_STRATEGY } from './chototAutoLocate.ts'

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(`FAIL: ${msg}`)
}

// 예전 관리자 일괄 실행(runAutoLocate·reportJobLoad — chotot 공고 번호 범위·하루 250회 캐시)은 부르는 곳이 없어 시험과 함께 지웠다(2026-12-13).
// 남은 것은 서버 자동 위치 찾기(autoLocationResolver의 COMPANY_STRATEGY)가 쓰는 판정 함수들이다 — 예전 실행 시험이 실행기를 거쳐 보던 판정 사유를 직접 본다.
const ADDR = 'Số 1, Xã Long Châu, Huyện Yên Phong, Tỉnh Bắc Ninh'
const OTHER = 'Số 9, Phường Dịch Vọng, Quận Cầu Giấy, Thành phố Hà Nội'
const UNITS = { ward: 'Xã Long Châu', district: 'Huyện Yên Phong', province: 'Tỉnh Bắc Ninh' }
const poi = (name: string, units: { ward?: string; district?: string; province?: string } = UNITS, lat = 21.2, lng = 106.05) =>
  ({ name, address: '', lat, lng, refId: 'r-' + name, units })

assert(districtOf(ADDR) === 'Xã Long Châu, Huyện Yên Phong, Tỉnh Bắc Ninh', 'query is built from the district part only')
assert(COMPANY_STRATEGY.searchText('Acme', ADDR) === 'Acme Xã Long Châu, Huyện Yên Phong, Tỉnh Bắc Ninh', 'company search text = company + district part')

{
  const job = { address: ADDR, location: ADDR }
  assert(judgePois('Goertek Vina', job, { hits: 1, pois: [] }).reason === 'no_search_result', 'judgePois with no POI')
  assert(judgePois('Goertek Vina', job, { hits: 1, pois: [poi('Goertek Vina')] }).reason === 'name_only_no_house', 'exact name inside the address district only → no pin (B안 2026-10-11: house number required)')
  assert(judgePois('Pizza Việt Nam', job, { hits: 1, pois: [poi('Công Ty Tnhh Pizza Việt Nam')] }).reason === 'registered_address_like', 'legal-name POI (registered address) is excluded')
  assert(judgePois('Acme', job, { hits: 2, pois: [], multipleExact: true }).reason === 'multiple_exact', 'several exact-name POIs (branches) → no pin')
  assert(judgePois('Moved Co', { address: OTHER, location: OTHER }, { hits: 1, pois: [poi('Moved Co')] }).reason === 'address_not_inside', 'exact name but POI outside the address district → no pin')
  assert(judgePois('Goertek Vina', job, { hits: 1, pois: [poi('Goertek Vina')] }).approvePoi === null, 'no approval without a qualifying POI')
}
{
  const hit = (ref: string, address: string) => ({ ref_id: ref, name: 'Acme', address })
  const pick = pickHitToResolve('Acme', ADDR, [hit('a', 'Xã Long Châu, Huyện Yên Phong, Bắc Ninh'), hit('b', 'Phường Dịch Vọng, Quận Cầu Giấy, Hà Nội'), { ref_id: 'c', name: 'Acme Plus' }])
  assert(pick.hit?.ref_id === 'a' && !pick.multiple, 'several exact-name hits are narrowed by the address text')
  assert(pickHitToResolve('Acme', ADDR, [hit('a', 'x'), hit('b', 'y')]).multiple === true, 'cannot narrow → multiple branches, no Place call')
  assert(pickHitToResolve('Acme', ADDR, [{ ref_id: 'c', name: 'Acme Plus' }]).hit === null, 'no exact name → no Place call')
}
console.log('chototAutoLocate tests: all assertions passed')
