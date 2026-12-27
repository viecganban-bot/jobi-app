// 상세주소(번지·도로 등) 공고의 VietMap 주소 검색 판정 (2026-10-08 사용자 지시).
// 서버 자동 위치 찾기(autoLocationResolver)가 ADDRESS_STRATEGY로 쓴다 — 공고 1곳당 Search 1회 + (번지와 도로명이 모두 맞는 결과가 정확히 1곳일 때만) Place 1회.
// 예전 관리자 버튼의 일괄 실행용 캐시 키(공고 번호 4685·4721 예외 포함)는 일괄 실행과 함께 지웠다(2026-12-13).
// 자동 승인은 번지 + 도로명이 검색 결과에 그대로 있고, 공고 주소의 phường/xã 또는 quận/huyện이 맞을 때만. 나머지는 핀 없음.
// 행정구역은 공고 주소에 적힌 이름(2025 개편 전 옛 xã·huyện 이름)을 그대로 질의와 비교에 쓴다 — 새 이름으로 바꾸지 않는다.
import { addressMatch, normalizePlaceText } from './locationCandidateMatch'
import { hasConflictingProvinces, parseStreetAddress, type StreetAddress } from './addressParse'
import { districtOf, mentionsAddress, type Judgement, type LocateStrategy, type SearchedPlaces } from './chototAutoLocate'

export { parseStreetAddress, isWideAreaAddress, isDetailedAddress, hasConflictingProvinces, type StreetAddress } from './addressParse'

interface Hit { ref_id?: string; name?: string; address?: string; display?: string }

function hitMatchesStreet(hit: Hit, parsed: StreetAddress): boolean {
  const have = new Set(normalizePlaceText(`${hit.name ?? ''} ${hit.display ?? ''} ${hit.address ?? ''}`).split(' '))
  return parsed.numbers.length > 0 && have.has(parsed.numbers[0]) && parsed.nameTokens.every((t) => have.has(t))
}

export function pickAddressHit(address: string, hits: unknown): { hit: Hit | null; multiple: boolean } {
  const parsed = parseStreetAddress(address)
  const list = (Array.isArray(hits) ? hits : []) as Hit[]
  const ok = list.filter((h) => h.ref_id && hitMatchesStreet(h, parsed) && mentionsAddress(h, address))
  if (ok.length === 0) return { hit: null, multiple: false }
  return ok.length === 1 ? { hit: ok[0], multiple: false } : { hit: null, multiple: true }
}

export const ADDRESS_APPROVAL_NOTE = 'Tự động duyệt: số nhà + tên đường khớp chính xác với kết quả VietMap và phường/xã hoặc quận/huyện (tên cũ ghi trong tin) khớp.'

export function judgeAddressPois(job: { address: string }, found: SearchedPlaces): Judgement {
  if (found.multipleExact) return { approvePoi: null, reason: 'multiple_exact' }
  const poi = found.pois[0]
  if (!poi) return { approvePoi: null, reason: found.hits > 0 ? 'address_not_found' : 'no_search_result' }
  if (addressMatch(job.address, poi.units).result === 'mismatch') return { approvePoi: null, reason: 'address_not_inside' }
  return { approvePoi: poi, reason: null, note: ADDRESS_APPROVAL_NOTE }
}

export const ADDRESS_STRATEGY: LocateStrategy = {
  precheck(address) {
    if (hasConflictingProvinces(address)) return 'address_conflict'
    return parseStreetAddress(address).searchable ? null : 'no_house_number'
  },
  searchText: (_company, address) => `${parseStreetAddress(address).street}, ${districtOf(address)}`.trim(),
  pick: (_company, address, hits) => pickAddressHit(address, hits),
  judge: (_company, job, found) => judgeAddressPois(job, found),
  evidence: ({ address, poi, distanceM }) => [
    `[Tự động] Tìm theo địa chỉ chi tiết trên VietMap: ${poi.name}`,
    `Địa chỉ trong tin: ${address}`,
    `Địa chỉ VietMap: ${poi.address || '—'} · Phường/xã: ${poi.units.ward || '—'} · Quận/huyện: ${poi.units.district || '—'}`,
    distanceM === null ? '' : `Khoảng cách tới vị trí tham chiếu: ${Math.round(distanceM)} m`,
    `VietMap ref: ${poi.refId}`,
  ].filter(Boolean).join('\n'),
}
