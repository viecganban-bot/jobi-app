// Lee 2026-11-26 "같은 공장을 다시 묻지 않게": 같은 회사 + 같은 사업장 확정 좌표(DB location_site_memory)가 있으면 Google을 부르지 않는다.
// 같은 사업장 판정 자체는 DB(supabase/tests/location_site_memory.local.sql). 여기서는 위치 확인 순서·출처·충돌 처리.
import { precheckJob, precheckVerdict } from './locationPrecheck.ts'
import { agreedSiteMemory, resolveAutoLocation } from './autoLocationResolver.ts'
function assert(v: unknown, m: string) { if (!v) throw new Error(m) }

let asked = 0
const place = { places: [{ id: 'hj1', displayName: { text: 'Công ty TNHH Hojeong Vina' }, formattedAddress: 'Lô C3, KCN Quế Võ, Bắc Ninh', location: { latitude: 21.18, longitude: 106.07 }, types: ['establishment'] }] }
type Hit = { lat: number; lng: number; source: string }
const deps = (memory: (() => Promise<Hit[]>) | null) => ({
  async cached() { return null }, async cache() {},
  async reserve() { return true }, async request() { return [] },
  async google() { asked++; return place },
  async withinAdministrativeArea() { return true },
  ...(memory ? { siteMemory: memory } : {}),
})
const job = precheckJob({ company: 'CTY HOJEONG VINA', location: 'Bắc Ninh', addresses: ['lô C3 KCN Que Vo, Bắc Ninh'] })!

// 1) 기억이 있으면 Google을 부르지 않고 그 좌표, 원래 출처(Google)를 앞에 둔다(위치 원본 출처 표시 유지)
asked = 0
const r1 = await resolveAutoLocation(job, deps(async () => [{ lat: 21.15, lng: 106.15, source: 'Google' }]))
assert(precheckVerdict(r1).findable && asked === 0, `memory hit must skip Google (asked ${asked})`)
assert(r1.kind === 'exact' && (r1 as Hit).lat === 21.15 && /^Google .*site memory/.test(String((r1 as Hit).source)), 'memory point + Google origin: ' + JSON.stringify(r1))

// 2) 기억이 없으면 예전처럼 Google
asked = 0
const r2 = await resolveAutoLocation(job, deps(async () => []))
assert(precheckVerdict(r2).findable && asked === 1, `no memory → Google once (asked ${asked})`)

// 3) 기억 조회 실패는 '없음' — 위치 확인을 막지 않는다
asked = 0
const r3 = await resolveAutoLocation(job, deps(async () => { throw new Error('db down') }))
assert(precheckVerdict(r3).findable && asked === 1, `memory failure → Google (asked ${asked})`)

// 4) 같은 사업장 기억이 서로 다른 곳(300m 넘게)을 가리키면 쓰지 않고 Google로(다른 지점 병합 금지)
asked = 0
const r4 = await resolveAutoLocation(job, deps(async () => [{ lat: 21.15, lng: 106.15, source: 'Google' }, { lat: 21.2, lng: 106.2, source: 'VietMap' }]))
assert(asked === 1 && (r4 as Hit).lat === 21.18 && /memory:conflict/.test(String(r4.evidence ?? '')) === false, `conflict → Google place (asked ${asked})`)
assert(agreedSiteMemory([{ lat: 21.15, lng: 106.15, source: 'a' }, { lat: 21.1501, lng: 106.1501, source: 'b' }])?.source === 'a', 'close points agree')
assert(agreedSiteMemory([{ lat: 0, lng: 0, source: 'bad' }]) === null, 'invalid point is not memory')

// 5) 기억 기능이 없는 호출(예전 deps)은 그대로
asked = 0
const r5 = await resolveAutoLocation(job, deps(null))
assert(precheckVerdict(r5).findable && asked === 1, 'old deps unchanged')

// 6) 행정구역만 적힌 주소는 사업장이 아니다 — 같은 회사·같은 지역 글자여도 기억을 묻지 않는다(다른 지점 병합 금지).
//    실제 2026-12-11 Muaban 71410531(#7667 VINAMILK, 주소 "Huyện Thuận Thành, Bắc Ninh"): 12-08 #7513의 매장 좌표가 지도 검색 없이 그대로 붙었다.
let memoryAsked = 0
const areaJob = precheckJob({ company: 'VINAMILK', location: 'Huyện Thuận Thành, Bắc Ninh', addresses: ['Huyện Thuận Thành, Bắc Ninh'] })!
asked = 0
const r6 = await resolveAutoLocation(areaJob, { ...deps(async () => { memoryAsked++; return [{ lat: 21.0550379, lng: 106.0870153, source: 'source_evidence' }] }), async google() { asked++; return { places: [] } } })
assert(memoryAsked === 0, `region-only address must not ask site memory (asked ${memoryAsked})`)
assert(!/site memory/.test(String((r6 as { source?: string }).source ?? '')) && asked >= 1, `region-only address goes to map search, not memory (google ${asked}): ` + JSON.stringify(r6))
// 공단·번지처럼 장소를 가리키는 주소는 그대로 기억을 쓴다(1번과 같은 길) — 지역 이름이 뒤에 붙어도 같다
memoryAsked = 0
const parkJob = precheckJob({ company: 'CTY HOJEONG VINA', location: 'Bắc Ninh', addresses: ['KCN Quế Võ, Huyện Quế Võ, Bắc Ninh'] })!
const r7 = await resolveAutoLocation(parkJob, deps(async () => { memoryAsked++; return [{ lat: 21.15, lng: 106.15, source: 'Google' }] }))
assert(memoryAsked === 1 && /site memory/.test(String((r7 as { source?: string }).source ?? '')), 'park address still uses site memory: ' + JSON.stringify(r7))

console.log('siteMemory.test: all assertions passed')

{
// 8) 다른 회사의 같은 근무지(대표 2026-12-17 설계 3, 47건 원문 16 LG ↔ #7854 Công ty Spiral — 주소는 실제 원문 모양): 같은 사업장 판정은 workplaceIdentity.sameWorkplace(그 파일 시험).
//    회사가 달라도(LG ↔ #7854 Công ty Spiral) 같은 사업장 확정 줄이면 지도 검색 없이 그 좌표
let anchorAsked = ''
const lg = 'Điện Máy Xanh – Lô A1 và A2, Thửa đất 50 và 51, Khu dân cư dịch vụ Đồng Khu, P. Đình Bảng, TX. Từ Sơn, T. Bắc Ninh'
const spiral = 'Cửa hàng điện máy – Lô A1 & A2, Thửa đất 50 & 51, Khu dân cư dịch vụ Đồng Khu, Phường Từ Sơn, Tỉnh Bắc Ninh'
asked = 0
const base = {
  async cached() { return null }, async cache() {}, async reserve() { return true }, async request() { return [] },
  async google() { asked++; return { places: [] } }, async withinAdministrativeArea() { return true },
}
const lgJob = precheckJob({ company: 'LG', location: 'Bắc Ninh', addresses: [lg] })!
const w1 = await resolveAutoLocation(lgJob, { ...base, async workplaceMemory(a: string) { anchorAsked = a; return [{ lat: 21.08682, lng: 105.96481, source: 'source_evidence', rawAddress: spiral }] } })
assert(anchorAsked === 'Đồng Khu' && asked === 0 && precheckVerdict(w1).findable, `workplace memory hit skips map search (asked ${asked}): ` + JSON.stringify(w1))
assert(w1.kind === 'exact' && /^source_evidence .*workplace memory/.test(String((w1 as { source?: string }).source)), 'origin kept: ' + JSON.stringify(w1))
// 같은 구역 글자가 든 다른 사업장 줄은 쓰지 않는다 → 지도 검색으로
asked = 0
const w2 = await resolveAutoLocation(lgJob, { ...base, async workplaceMemory() { return [{ lat: 21.08, lng: 105.96, source: 'Google', rawAddress: spiral.replace('A1 & A2', 'B7') }] } })
assert(asked >= 1 && !/workplace memory/.test(String((w2 as { source?: string }).source ?? '')), 'other parcel in the same area is not reused')
// 같은 사업장 줄끼리 300m 넘게 어긋나면 쓰지 않는다
asked = 0
const w3 = await resolveAutoLocation(lgJob, { ...base, async workplaceMemory() { return [{ lat: 21.08682, lng: 105.96481, source: 'a', rawAddress: spiral }, { lat: 21.1, lng: 106.0, source: 'b', rawAddress: spiral }] } })
assert(asked >= 1 && !/workplace memory/.test(String((w3 as { source?: string }).source ?? '')), 'conflicting memory is not used')
// 조회 실패는 '없음'
asked = 0
await resolveAutoLocation(lgJob, { ...base, async workplaceMemory() { throw new Error('db down') } })
assert(asked >= 1, 'memory failure falls back to map search')
}

// 대표 2026-12-23 (#8251~8253 한 글의 세 주소가 모두 같은 공장 한 곳에 찍힌 사례): 주소마다 따로 판정하고, 공단이 다른 후보·잘못 저장된 기억은 쓰지 않는다.
{
  const at = { lat: 21.151771, lng: 106.178016 }
  // 2026-12-23 실제 Google 답 그대로(공개 장소 정보): 채택된 후보 주소에 공단 이름이 없고, 다른 공장은 이름이 다르게 등록돼 있다
  const adtek = { places: [{ id: 'ts8', displayName: { text: 'CÔNG TY TNHH ADTEK (VIỆT NAM）' }, formattedAddress: 'TS 8, KCN, Tiên Du, Bắc Ninh', location: { latitude: 21.1310881, longitude: 106.0090217 }, types: [] },
    { id: 'ad1', displayName: { text: 'Công ty Adtek Manufacturing Việt Nam' }, formattedAddress: '552H+69P, Unnamed, Road, Quế Võ, Bắc Ninh', location: { latitude: at.lat, longitude: at.lng }, types: [] }] }
  const asks: string[] = []
  const wrong = async (_c: string, address: string) => (address.includes('Tiên Sơn') || address.includes('KCN KCN') ? [{ ...at, source: 'Google ad1 (company)' }] : [])
  const three = precheckJob({ company: 'CÔNG TY TNHH ADTEK MANUFACTURING (VIỆT NAM)', location: 'Bắc Ninh', source_text: '', ai_addresses: ['KCN Quế Võ 3', 'KCN Tiên Sơn – Bắc Ninh', 'KCN KCN - Bắc Ninh'] } as never)!
  const job3 = { ...three, targets: ['KCN Quế Võ 3', 'KCN Tiên Sơn – Bắc Ninh', 'KCN KCN - Bắc Ninh'].map((address, i) => ({ address, workLocationId: null, workplaceId: `w${i + 1}` })) }
  const r = await resolveAutoLocation(job3, { ...deps(null), intake: true, holdPerStore: true, siteMemory: wrong,
    async google(text: string) { asks.push('google:' + text); return adtek }, async request(_a: string, p: Record<string, string>) { asks.push('vietmap:' + p.text); return [] },
    async goong(_a: string, p: Record<string, string>) { asks.push('goong:' + (p.input ?? p.address)); return { predictions: [] } } } as never)
  assert(r.kind === 'exact' && r.address === 'KCN Quế Võ 3' && r.workplaceId === 'w1' && !r.others?.length, '같은 공단의 근무지만 핀: ' + JSON.stringify(r))
  assert(r.unfoundStores?.map((u) => `${u.workplaceId}:${u.address}`).join('|') === 'w2:KCN Tiên Sơn – Bắc Ninh|w3:KCN KCN - Bắc Ninh', '나머지 두 곳은 자기 번호로 못 찾음')
  assert(r.unfoundStores![0].evidence?.includes('memory:park_mismatch') && r.unfoundStores![0].evidence.includes('google:park_mismatch') && r.unfoundStores![1].evidence === 'address:park_unnamed', '사유: ' + JSON.stringify(r.unfoundStores))
  const order = (['google', 'vietmap', 'goong'] as const).map((p) => asks.findIndex((x) => x.startsWith(p + ':') && x.includes('Tiên Sơn')))
  assert(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1]!)), 'Google → VietMap → Goong 순: ' + JSON.stringify(asks))
  assert(asks.some((x) => x.startsWith('goong:') && x.includes('Tiên Sơn')) && !asks.some((x) => x.includes('KCN KCN')), 'Google 거절 뒤 다음 지도로, 공단 이름 없는 주소는 묻지 않음: ' + JSON.stringify(asks))
  // 공단이 같은 기억·근거 없는 예전 기억은 그대로 쓴다
  const same = await resolveAutoLocation({ ...job3, targets: [job3.targets[1]!] }, { ...deps(null), siteMemory: async () => [{ lat: 21.12, lng: 105.98, source: 'Google t' }] } as never)
  assert(same.kind === 'exact' && String(same.source).includes('site memory'), '같은 공단 기억은 재사용')
}
console.log('siteMemory: 공단이 다른 기억·후보 거절 통과')
