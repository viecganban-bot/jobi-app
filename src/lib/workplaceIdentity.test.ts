// 대표 2026-12-17 「정답표 설계안 승인」 설계 3 — 다른 회사의 같은 근무지 좌표 재사용(47건 원문 16 LG ↔ 공고 #7854, 주소는 실제 원문 모양).
// 같은 사업장 = 근무지 이름이 맞고(한쪽이 종류만 적었으면 그 종류가 다른 쪽 이름에) + 로트 전부·구역이 같고(필지가 양쪽에 있으면 필지도) / 로트가 없으면 번지+거리.
// 같은 건물·공단·주소 글자만으로는 같은 곳이 아니다. 회사(채용사·소개소)는 보지 않는다.
import { sameWorkplace, workplaceAnchor, workplaceSite } from './workplaceIdentity.ts'
function assert(v: unknown, m: string) { if (!v) throw new Error(m) }

const lg = 'Điện Máy Xanh – Lô A1 và A2, Thửa đất 50 và 51, Khu dân cư dịch vụ Đồng Khu, P. Đình Bảng, TX. Từ Sơn, T. Bắc Ninh'
const spiral = 'Cửa hàng điện máy – Lô A1 & A2, Thửa đất 50 & 51, Khu dân cư dịch vụ Đồng Khu, Phường Từ Sơn, Tỉnh Bắc Ninh'
const s = workplaceSite(lg)
assert(s.name === 'Điện Máy Xanh' && s.lots.join() === 'a1,a2' && s.plots.join() === '50,51' && s.area === 'dong khu' && s.areaText === 'Đồng Khu', 'parse: ' + JSON.stringify(s))
assert(workplaceSite('DMX - Lô A1 Và A2, Khu Dân Cư Dịch Vụ Đồng Khu, Phường Đình Bảng').lots.join() === 'a1,a2', 'list words after a comma are not lots')
assert(workplaceSite('Nhà máy - Lô CN5 KCN Quế Võ, Bắc Ninh').lots.join() === 'cn5', 'kcn is not a lot id')

// 같은 곳: 이름(종류 'điện máy' ⊂ 'Điện Máy Xanh')·로트·필지·구역 일치 — 행정구역 표기(2025 통합 전후)가 달라도
assert(sameWorkplace(lg, spiral) && sameWorkplace(spiral, lg), 'same parcel + compatible names')
// 다른 곳
assert(!sameWorkplace(lg, spiral.replace('A2', 'A3')), 'different lot')
assert(!sameWorkplace(lg, spiral.replace('Thửa đất 50 & 51', 'Thửa đất 52')), 'different plot')
assert(!sameWorkplace(lg, spiral.replace('Đồng Khu', 'Đồng Kỵ')), 'different area')
assert(!sameWorkplace(lg, spiral.replace('Cửa hàng điện máy', 'Cửa hàng thời trang')), 'different kind of shop at the same parcel')
assert(!sameWorkplace(lg, spiral.replace('Cửa hàng điện máy – ', '')), 'no workplace name on one side → not confirmed (address alone)')
assert(!sameWorkplace(lg, lg.replace('Điện Máy Xanh', 'Thế Giới Di Động')), 'two different named shops at the same parcel')
assert(!sameWorkplace(spiral, spiral), 'both only a kind of shop → not confirmed')
assert(!sameWorkplace(lg, 'DMX - Lô A1 Và A2, Khu Dân Cư Dịch Vụ Đồng Khu, Phường Đình Bảng'), 'abbreviation is not the same name (no alias table)')
// 번지 주소: 이름 + 번지 + 거리
assert(sameWorkplace('AN café - 35 Lý Nhân Tông, Võ Cường, Bắc Ninh', 'AN Cafe - 35 Lý Nhân Tông, P. Võ Cường, TP. Bắc Ninh'), 'same name + house + street')
assert(!sameWorkplace('AN café - 35 Lý Nhân Tông, Bắc Ninh', 'OK MOKCHANG - 35 Lý Nhân Tông, Bắc Ninh'), 'same building, different business')
assert(!sameWorkplace('AN café - 35 Lý Nhân Tông, Bắc Ninh', 'AN café - 37 Lý Nhân Tông, Bắc Ninh'), 'different house number')
// 묻는 글자: 근무지 이름이 있을 때만, 로트면 구역 이름(원문 표기), 번지면 거리 이름
assert(workplaceAnchor(lg) === 'Đồng Khu' && workplaceAnchor('AN café - 35 Lý Nhân Tông, Bắc Ninh') === 'Lý Nhân Tông', 'anchor')
assert(workplaceAnchor('Lô A1, Khu dân cư Đồng Khu, Bắc Ninh') === '' && workplaceAnchor('KCN Quế Võ, Bắc Ninh') === '', 'no name → do not ask')

console.log('workplaceIdentity: 시험 통과')
