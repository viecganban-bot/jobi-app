// Shared by the administrator MAP-R1 action and scheduled worker. No database or browser globals.
import { ADDRESS_STRATEGY, parseStreetAddress, hasConflictingProvinces, pickAddressHit, judgeAddressPois } from './addressLocate'
import { COMPANY_STRATEGY, districtOf, type LocateStrategy } from './chototAutoLocate'
import { goongAddressHits, goongPlace, insideParkOutline, offPark, parksAt, pickGoongCompany } from './goongLocate'
import { findIndustrialPark, sameParkEntry, foldText, isParkPlace, parkLabel, parksDiffer, parkWordsOf } from './industrialPark'
import { validPoint, type LocatedPoint } from './mapR1'
import type { PoiCandidate } from './locationCandidateMatch'
import { precheckVerdict, checkBlocked, providerErrorKind } from './locationPrecheck'
import { areaOnly, hasProvince, parkUnnamed, visitPlaceName } from './addressReader'
import { companySearchNames, companySearchQueries, companySearchText, googleSearchText, goongPredictionHits, googlePlaceHits, pickCompanyPlace, googleCacheKeys } from './companyPlaceSearch'
import { employerPoint } from './employerPoint.ts'
import { distanceMeters } from './locationCandidateMatch'
import { sameWorkplace, workplaceAnchor } from './workplaceIdentity'

export interface ResolverJob { id: number; company: string; location: string; /** 소개소·위탁 모집 글의 실제 근무지 이름(브랜드·매장) — 회사 이름 검색어에 더해 쓴다 */ workplace?: string; targets: {pin?: string; address: string; workLocationId: number | null; /** 근무지 번호(받는 곳 위치 확인이 붙임, 대표 2026-12-17 ①) — 결과마다 그 근무지 번호를 그대로 단다 */ workplaceId?: string}[] }
export type LocationDecision = (Omit<LocatedPoint, 'workLocationId'> | {kind: 'unresolved'}) & { address?: string; resolvedAddress?: string; workLocationId?: number | null; workplaceId?: string; evidence?: string; failed?: boolean; deferred?: boolean
  /** 다른 매장 핀(찾은 매장만, 2026-11-11). DB map_r1_complete가 매장마다 같은 위치 쓰기 함수로 기록한다. */
  others?: LocationDecision[]
  /** 받는 곳(intake)의 여러 매장 판정에서 한도·장애로 지금 확인 못 한 매장 주소 — 찾은 매장은 등록하고 이 매장들만 보류한다(2026-12-14 수집 3단계). */
  deferredStores?: { address: string; reason: string; workplaceId?: string }[]
  /** 여러 매장 가운데 끝까지 위치를 확정하지 못한 매장과 그 판정 근거 — 받는 곳이 지점별 사람 확인 보류로 남긴다(대표 2026-12-23). */
  unfoundStores?: { address: string; workplaceId?: string; evidence?: string }[] }
export interface ResolverDeps {
  /** 등록 전 수집 입구에서만 설정한다. 저장된 공고의 재시도에는 적용하지 않는다. */
  intake?: boolean
  /** 받는 곳이 지점별 독립 공고로 나눌 때만(2026-12-14): 한도·장애 매장만 deferredStores로 돌려주고 찾은 매장은 그대로 판정한다. 없으면 한 매장이라도 막히면 공고 전체 보류. */
  holdPerStore?: boolean
  expandMapLink?(value: string): Promise<string>
  withinAdministrativeArea?(addresses:string[],point:{lat:number;lng:number;resolvedAddress?:string}): Promise<boolean>
  remainingCalls?: number
  cached(key: string): Promise<unknown | null>
  cache(key: string, data: unknown): Promise<void>
  /** Durable job + daily budget reservation BEFORE every attempted upstream call. False means stop. */
  reserve(): Promise<boolean>
  request(action: 'search' | 'place', params: Record<string, string>): Promise<unknown>
  /** 두 번째 지도 자료 Goong(Lee 2026-10-29). 없으면(키 없음) 건너뛴다. VietMap 예산(reserve)과 따로, 한 번 판정에 최대 3번·같은 질문은 저장 결과 재사용. */
  goong?(action: 'geocode' | 'autocomplete' | 'detail', params: Record<string, string>): Promise<unknown>
  /** 세 번째 자료 Google Places Text Search(Lee 2026-11-03). 키(Vercel GOOGLE_PLACES_API_KEY)가 없으면 건너뛴다. 매장당 최대 GOOGLE_CALLS_PER_STORE번(검색어 차례마다 1번). */
  google?(text: string): Promise<unknown>
  /** 공장 글이면 회사 위치를 끝내 못 찾았을 때 그 공단의 Google 위치를 핀으로 쓴다(대표 2026-12-24, resolveByPark). 가게·식당과 저장된 공고의 재시도에는 켜지 않는다. */
  parkPin?: boolean
  /** 찾은 곳이 원문의 그 공단 자체일 때의 성 검사(administrativeArea.parkWithinProvince) — 주소에 성이 없으면 글 전체에서 읽는다. 받는 곳만 준다. */
  withinParkProvince?(address: string, location: string, point: { lat: number; lng: number; resolvedAddress?: string }): boolean
  /** 공단 위치 찾기 전용 Google 호출(회사 검색 횟수와 따로 근무지마다 1번) — resolveStore가 채운다. */
  googlePark?(text: string): Promise<unknown>
  /** 공단 위치 찾기 전용 Goong 호출(회사 검색 횟수와 따로) — resolveStore가 채운다. */
  goongPark?: ResolverDeps['goong']
  /** 보류함 '못 찾음' 7일 뒤 다시 확인(Codex #619): 저장된 Google 결과를 쓰지 않고 새로 묻는다(새 결과는 같은 열쇠에 저장). */
  refreshGoogle?: boolean
  /** 규칙이 모두 못 찾았을 때 Google이 준 후보 가운데 원문이 말하는 바로 그 곳의 번호(0 = 없음)를 AI가 고른다(대표 2026-12-24, 모든 수집원). 부르지 못하면 던진다 → 지금 확인 못 함. */
  pickPlace?(target: { address: string; candidates: string[] }): Promise<number>
  /** 우리 사업장 위치 기억(Lee 2026-11-26): 같은 회사 + 같은 사업장(DB location_private.same_site_address)에 이미 확정된 좌표(Google·VietMap·관리자 확정).
   *  DB public.location_site_memory 한 곳. 없으면(조회 실패 포함) 기존 순서(Google부터)로 찾는다. */
  siteMemory?(company: string, address: string): Promise<{ lat: number; lng: number; source: string }[]>
  /** 다른 회사의 같은 근무지(대표 2026-12-17 설계 3): 위치 원본의 확정 줄 중 원문 주소에 이 글자(구역·거리 이름)가 든 줄. 같은 사업장 판정은 workplaceIdentity.sameWorkplace 한 곳. */
  workplaceMemory?(anchor: string): Promise<{ lat: number; lng: number; source: string; rawAddress: string }[]>
}

/** 같은 사업장 기억이 서로 다른 곳을 가리키면(300m 넘게) 쓰지 않는다 — 다른 지점을 잘못 합치지 않게(Lee 2026-11-10 다른 지점 병합 금지). */
export const SITE_MEMORY_AGREE_M = 300
export function agreedSiteMemory(hits: { lat: number; lng: number; source: string }[]): { lat: number; lng: number; source: string } | null {
  const valid = hits.filter((h) => validPoint(h))
  if (!valid.length) return null
  return valid.every((h) => distanceMeters(valid[0], h) <= SITE_MEMORY_AGREE_M) ? valid[0] : null
}
/** 찾은 자리가 원래 성 안이면 그대로, 밖이면 null(이유를 남기고 다음 단계로) — resolveEvidence 한 곳에서 만든다. */
type Inside = (found: Exclude<LocationDecision, { kind: 'unresolved' }>) => Promise<LocationDecision | null>
/** 매장(근무지)이 여러 곳이면(Lee 2026-11-11 KRIK·MediaMart) 매장 구분 없이 매장마다 같은 위치 찾기를 한 번씩 돌리고,
 *  수집 기준으로 '찾음'(번지·공단 정문·회사 장소, precheckVerdict)인 매장만 남긴다 — 맨 앞 찾은 매장이 대표 핀, 나머지는 others.
 *  위치를 모르는 매장에는 핀을 찍지 않는다(Lee 2026-11-11 절대 원칙). 지도 호출 수는 매장마다 따로(월 한도·DB 예약은 그대로).
 *  찾은 매장이 없으면 예전처럼 첫 매장 결과(한도 초과 기록 등)를 그대로 돌려준다. 매장 수 상한 없음. */
export async function resolveAutoLocation(job: ResolverJob, providedDeps: ResolverDeps): Promise<LocationDecision> {
  return resolveAllStores(job, providedDeps)
}

/** 매장 하나의 결과에 그 매장(대상)의 근무지 번호를 단다 — 결과와 대상을 주소 글자로 다시 맞추지 않고, 그 대상으로 찾은 결과라는 사실로 묶는다(대표 2026-12-17 ①). */
const tagged = (r: LocationDecision, t: ResolverJob['targets'][number] | undefined): LocationDecision =>
  t?.workplaceId && r.kind !== 'unresolved' ? { ...r, workplaceId: t.workplaceId } : r

async function resolveAllStores(job: ResolverJob, providedDeps: ResolverDeps): Promise<LocationDecision> {
  if (job.targets.length <= 1) return tagged(await resolveStore(job, providedDeps), job.targets[0])
  const results: LocationDecision[] = []
  const stores = job.targets.filter((x) => x.address)   // 매장 수 상한 없음(2026-12-14 — 예전 5곳 상한은 정상 공고의 지점을 빠뜨렸다, 호출 수는 월 한도가 막는다)
  for (const t of stores) {
    // 매장 주소에 성 이름이 없으면 공고 위치 글자(지역)를 뒤에 붙여 원래 성 안 검사 근거를 지킨다(Codex #697)
    results.push(tagged(await resolveStore({ ...job, location: hasProvince(t.address) ? t.address : [t.address, job.location].filter(Boolean).join(', '), targets: [t] }, providedDeps), t))
  }
  const found = results.filter((r) => r.kind !== 'unresolved' && precheckVerdict(r).findable)
  const blockedAt = results.flatMap((r, i) => (!found.includes(r) && checkBlocked(r) ? [i] : []))
  const deferredAt = (i: number) => ({ address: stores[i]!.address, reason: checkBlocked(results[i]!)!, ...(stores[i]!.workplaceId ? { workplaceId: stores[i]!.workplaceId } : {}) })
  // 한도·장애로 확인 못 한 매장: 받는 곳이 지점별로 나눌 때(holdPerStore)는 찾은 매장을 등록하고 그 매장만 보류한다(deferredStores).
  //  찾은 매장이 없거나 등록 뒤 위치 찾기·사이트 칸 다중 근무지(한 공고에 여러 근무지 줄)는 예전처럼 공고 전체를 보류(다음에 다시) — 매장을 빠뜨린 채 완료로 두지 않는다(Codex #697).
  if (blockedAt.length && (!providedDeps.holdPerStore || !found.length)) {
    const blocked = results[blockedAt[0]!]!
    const why = checkBlocked(blocked)
    return { kind: 'unresolved', failed: why === 'provider_failed', deferred: why !== 'provider_failed', evidence: [blocked.evidence, 'stores:quota_retry'].filter(Boolean).join('\n'),
      ...(providedDeps.holdPerStore ? { deferredStores: blockedAt.map(deferredAt) } : {}) }
  }
  const deferredStores = blockedAt.map(deferredAt)
  // 찾은 매장이 없으면 좌표 없이 '못 찾음'(대략 위치 핀 금지, Lee 2026-11-11 절대 원칙) — 실패 기록은 남긴다.
  if (!found.length) {
    return { kind: 'unresolved', failed: results.some((r) => r.failed), deferred: results.some((r) => r.deferred),
      evidence: [results[0]?.evidence, 'stores:none_found'].filter(Boolean).join('\n') }
  }
  const unfoundStores = results.flatMap((r, i) => (found.includes(r) || blockedAt.includes(i) ? [] : [{ address: stores[i]!.address, ...(stores[i]!.workplaceId ? { workplaceId: stores[i]!.workplaceId } : {}), evidence: r.evidence }]))
  const out = { ...found[0], ...(found.length > 1 ? { others: found.slice(1) } : {}), ...(unfoundStores.length ? { unfoundStores } : {}) }
  return deferredStores.length ? { ...out, deferredStores } : out
}

/** Google 검색은 매장당 검색어 차례(회사 이름 → 찾아갈 곳 이름 → 회사 약칭)마다 1번, 최대 3번(Lee 2026-12-06 2단계 B3 — 예전 1번은 2026-11-06 비교 검색 429 사고 뒤 정한 값,
 *  월 한도(external_api_limits)·DB 예약은 그대로). 앞 검색어로 찾으면 뒤는 묻지 않는다. */
export const GOOGLE_CALLS_PER_STORE = 3
/** 매장 하나의 위치 찾기(예전 resolveAutoLocation 그대로) — Google·Goong 횟수는 매장마다. */
async function resolveStore(job: ResolverJob, providedDeps: ResolverDeps): Promise<LocationDecision> {
  let goongCalls = 0, googleCalls = 0
  const deps: ResolverDeps = { ...providedDeps, ...(providedDeps.goong ? { async goong(action, params) {
    if (goongCalls >= 3) return null
    goongCalls++
    return providedDeps.goong!(action, params)
  } } : {}), ...(providedDeps.google ? { async google(text) {
    if (googleCalls >= GOOGLE_CALLS_PER_STORE) return null
    googleCalls++
    return providedDeps.google!(text)
  }, ...(providedDeps.parkPin ? { googlePark: providedDeps.google, goongPark: providedDeps.goong } : {}) } : {}) }
  return resolveMain(job, deps)
}

async function resolveMain(job: ResolverJob, deps: ResolverDeps): Promise<LocationDecision> {
  const target = job.targets[0]
  if (deps.intake && target?.pin) {
    const value = await deps.expandMapLink?.(target.pin) ?? target.pin
    const point = employerPoint(value, target.address, job.location)
    if (point) return { kind: 'exact', ...point, address: target.address, workLocationId: target.workLocationId,
      source: 'employer', checkedAt: new Date().toISOString(), evidence: 'Employer workplace pin in source' }
  }
  return resolveEvidence(job, deps)
}

/** 못 찾은 지점 하나의 원인 구분(Lee 2026-12-09) — 지도를 더 부르지 않고 주소 글자로만 가른다: 성이 서로 충돌(conflicting_provinces) / 번지·도로가 없어 주소 검색을 못 함(no_street_address) / 검색했으나 같은 곳으로 확인 못 함(not_matched). 공고 전체의 단계별 이유는 trace.reasons 그대로. */
export function storeNotFoundKind(address: string): 'park_unnamed' | 'conflicting_provinces' | 'no_street_address' | 'not_matched' {
  if (parkUnnamed(address)) return 'park_unnamed'
  if (hasConflictingProvinces(address)) return 'conflicting_provinces'
  return parseStreetAddress(address).searchable ? 'not_matched' : 'no_street_address'
}

/** 예외의 종류만(이름·코드) — 근거 기록에 어느 단계에서 무슨 종류의 오류였는지 남긴다. 메시지는 싣지 않는다(바깥 응답 글·주소가 섞일 수 있음). */
const errorKind = (e: unknown) => ['error', (e as { name?: unknown })?.name, (e as { code?: unknown })?.code]
  .map((x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16)).filter(Boolean).join('_')

async function resolveEvidence(job: ResolverJob, deps: ResolverDeps): Promise<LocationDecision> {
  let calls = 0
  let failed = false
  let deferred = false
  const reasons: string[] = []
  const at = new Date().toISOString()
  const query = async (action: 'search' | 'place', params: Record<string, string>) => {
    const key = JSON.stringify(['map-r1-v1', action, params])
    const cached = await deps.cached(key)
    if (cached !== null) return cached
    if (failed || deferred || calls >= Math.min(2, deps.remainingCalls ?? 2)) return null
    if (!await deps.reserve()) { deferred = true; return null }
    calls++
    try {
      const data = await deps.request(action, params)
      await deps.cache(key, data)
      return data
    } catch (e) { failed = true; reasons.push(`vietmap:${errorKind(e)}`); return null }
  }
  const candidates: PlaceCandidate[] = []
  const targets = (job.targets.length ? job.targets : [{ address: job.location, workLocationId: null }]).filter((t) => !parkUnnamed(t.address.trim() || job.location))
  // 어느 공단인지 적히지 않은 주소는 지도가 답한 자리가 맞는지 가릴 근거가 없다 — 묻지 않고 못 찾음으로 돌려 사람 확인으로 보낸다(대표 2026-12-23).
  if (!targets.length) return { kind: 'unresolved', failed: false, deferred: false, evidence: 'address:park_unnamed' }
  // '원래 성 안' 검사 한 곳: 어느 단계든 찾은 자리가 원래 성 밖이면 '그 단계에서 못 찾음'으로 보고 다음 단계로 이어 간다(CLAUDE.md 「공고 위치 확인 프로세스」 —
  //  "Google이 못 찾은 경우: … 원래 성 밖(동명 다른 회사). 이때 VietMap → Goong"). 예전에는 끝에서 한 번만 봐서 Google이 옆 성의 지점을 집으면 뒤 단계를 묻지 않았다(#1681 OK MOKCHANG).
  const outside: string[] = []
  const inside: Inside = async (found) => {
    const own = found.address ? targets.filter((t) => t.address === found.address) : found.workLocationId != null ? targets.filter((t) => t.workLocationId === found.workLocationId) : targets
    for (const t of own) if (!deps.withinAdministrativeArea || await deps.withinAdministrativeArea([t.address, job.location], found)) return { ...found, address: t.address, workLocationId: t.workLocationId }
    // 따르지 않은 자리의 이름·주소·좌표는 근거 맨 뒤에 남긴다(성 경계 원인 확인용)
    outside.push(found.evidence ?? '', 'administrative_boundary:mismatch', `administrative_boundary:point ${found.lat},${found.lng}`)
    return null
  }
  // Detailed street first across ALL workplaces. Max two actual requests across the whole job.
  const sorted = [...targets].sort((a,b) => Number(parseStreetAddress(b.address).searchable) - Number(parseStreetAddress(a.address).searchable))
  try {
    // 위치 확인 우선순위(Lee 2026-11-23 확정, CLAUDE.md 「위치 확인 우선순위」): ① Google → ② VietMap → ③ Goong → 셋 다 못 찾으면 못 찾음(기존 보류·재확인).
    // ① 회사 이름이 있으면 Google(상세 Google 버튼과 같은 검색어)부터. Google이 같은 이름 1곳을 알면 그 좌표를 추가 검증 없이 확정(exact)으로 채택하고
    //    VietMap·Goong은 부르지 않는다(원래 성 안 검사는 resolveMain의 기존 조건 그대로).
    // ⓪ 우리 사업장 위치 기억(Lee 2026-11-26 "같은 공장을 다시 묻지 않게"): 같은 회사 + 같은 사업장 확정 좌표가 있으면 Google·VietMap·Goong을 부르지 않는다.
    //    원래 출처(Google·VietMap·admin_approved)를 source 앞에 그대로 둬 위치 원본 출처 표시(safe_source)가 유지된다.
    //    행정구역만 적힌 주소(areaOnly — "Huyện Thuận Thành, Bắc Ninh")는 사업장을 가리키지 않는다: 같은 회사·같은 지역의 다른 매장일 수 있어 기억을 묻지 않는다
    //    (다른 지점 병합 금지, 실제 2026-12-11 #7667 Vinamilk — 같은 지역 글자만으로 #7513 매장 좌표가 붙은 사례).
    if (job.company.trim() && deps.siteMemory) {
      for (const target of sorted) {
        const address = target.address.trim()
        if (!address || hasConflictingProvinces(address) || areaOnly(address)) continue
        let hits: { lat: number; lng: number; source: string }[] = []
        try { hits = await deps.siteMemory(job.company, address) } catch { hits = [] }
        if (!hits.length) continue
        // 기억된 좌표가 이 주소와 다른 공단 경계 안이면 잘못 채택했던 자리다 — 다시 쓰지 않는다(대표 2026-12-23, 지도 후보와 같은 기준)
        hits = hits.filter((h) => /^admin_approved/.test(h.source) || !parksDiffer(address, '', parksAt(h)))
        if (!hits.length) { reasons.push('memory:park_mismatch'); continue }
        const hit = agreedSiteMemory(hits)
        if (!hit) { reasons.push('memory:conflict'); continue }
        const kept = await inside({ kind: 'exact', lat: hit.lat, lng: hit.lng, source: `${hit.source} (site memory)`, checkedAt: at, address, workLocationId: target.workLocationId,
          evidence: [`[Tự động] Dùng lại vị trí đã xác nhận của cùng công ty, cùng địa điểm (${hits.length})`, `Nguồn gốc: ${hit.source}`, `Địa chỉ trong tin: ${address}`].join('\n') })
        if (kept) return kept
      }
    }
    // ⓪-2 다른 회사의 같은 근무지(대표 2026-12-17 「정답표 설계안 승인」 설계 3): 근무지 이름·로트(또는 번지+거리)·구역이 모두 맞고 어긋나는 근거가 없는
    //    확정 줄만(workplaceIdentity.sameWorkplace) — 같은 건물·공단·주소 글자만으로는 쓰지 않는다. 여러 줄이 300m 넘게 어긋나면 쓰지 않는다(agreedSiteMemory 그대로).
    if (deps.workplaceMemory) {
      for (const target of sorted) {
        const address = target.address.trim()
        if (!address || hasConflictingProvinces(address) || areaOnly(address)) continue
        const anchor = workplaceAnchor(address)
        if (!anchor) continue
        let rows: { lat: number; lng: number; source: string; rawAddress: string }[] = []
        try { rows = await deps.workplaceMemory(anchor) } catch { rows = [] }
        const hits = rows.filter((r) => sameWorkplace(address, r.rawAddress) && (/^admin_approved/.test(r.source) || !parksDiffer(address, '', parksAt(r))))
        if (!hits.length) continue
        const hit = agreedSiteMemory(hits)
        if (!hit) { reasons.push('workplace_memory:conflict'); continue }
        const kept = await inside({ kind: 'exact', lat: hit.lat, lng: hit.lng, source: `${hit.source} (workplace memory)`, checkedAt: at, address, workLocationId: target.workLocationId,
          evidence: [`[Tự động] Dùng lại vị trí đã xác nhận của cùng địa điểm làm việc (${hits.length})`, `Nguồn gốc: ${hit.source}`, `Địa chỉ trong tin: ${address}`].join('\n') })
        if (kept) return kept
      }
    }
    if (job.company.trim() && deps.google) {
      const found = await resolveByCompanyName(job, sorted, deps, at, reason => reasons.push(reason), inside, { goong: false, seen: candidates })
      if (found) return found
    }
    let vmQueried = false // 실제로 VietMap에 물어본 적이 있는지 — 주소가 검색 가능한 모양이 아니면 0번(위치 못 찾은 이유를 '못 맞춤'과 '안 물어봄'으로 가른다, 2026-11-28 #701)
    for (const target of sorted) {
      if (failed || calls >= 2) break
      const address = target.address.trim()
      if (!address || hasConflictingProvinces(address)) continue
      const strategy: LocateStrategy | null = parseStreetAddress(address).searchable ? ADDRESS_STRATEGY : job.company.trim() && (findIndustrialPark(address, job.location) || parkWordsOf(address).length > 0 || (hasProvince(address) && address.split(',').filter((x) => x.trim()).length >= 2)) ? COMPANY_STRATEGY : null // 검색은 번지·공단이 없어도 회사 이름 + 동·구·성(성 이름만으로는 아님)이면(Lee 2026-12-09), 채택은 strategy.judge의 기존 기준 그대로
      if (!strategy || strategy.precheck?.(address)) continue
      vmQueried = true
      const hits = await query('search', { text: strategy.searchText(job.company, address), ...(strategy === COMPANY_STRATEGY ? {layers:'POI'} : {}) })
      const pick = strategy.pick(job.company, address, hits)
      if (!pick.hit || pick.multiple || !pick.hit.ref_id || failed) continue
      const place = await query('place', { refid: pick.hit.ref_id }) as Record<string, unknown> | null
      if (!place || !validPoint({ lat: place.lat as number, lng: place.lng as number })) continue
      const poi: PoiCandidate = { name: String(place.name || pick.hit.name || ''), address: String(place.display || place.address || ''), lat: place.lat as number, lng: place.lng as number, refId: pick.hit.ref_id,
        units: {ward: place.ward as string, district:place.district as string, province:place.city as string} }
      // Confirm the resolved Place still identifies the street; a correct search hit alone is insufficient.
      if (strategy === ADDRESS_STRATEGY && !strategy.pick(job.company, address, [{...place, ref_id:poi.refId}]).hit) continue
      const verdict = strategy.judge(job.company, {address, location:job.location}, {hits:Array.isArray(hits) ? hits.length : 0, pois:[poi]})
      const kept = verdict.approvePoi ? await inside({kind:'exact', lat:poi.lat, lng:poi.lng, source:`VietMap ${poi.refId}`, checkedAt:at, address, workLocationId:target.workLocationId,
        evidence:strategy.evidence({company:job.company,address,poi,distanceM:null})}) : null
      if (kept) return kept
    }
    // ③ Goong: Google·VietMap이 모두 못 찾았을 때만, 같은 판정 규칙으로.
    if (deps.goong) {
      const found = await resolveWithGoong(job, sorted, deps, at, inside, r => reasons.push(r))
      if (found) return found
    }
    const park = findIndustrialPark(...targets.map(t => t.address), job.location)
    // Goong 회사 이름 찾기(같은 이름 1곳): Google·VietMap·Goong 번지가 모두 못 찾았을 때만.
    if (job.company.trim()) {
      reasons.push(failed ? 'vietmap:provider_failed' : deferred ? 'vietmap:budget_deferred' : vmQueried ? 'vietmap:no_verified_match' : 'vietmap:no_address_query')
      if (!deps.goong) reasons.push('goong:not_configured')
      if (!deps.google) reasons.push('google:not_configured')
      const found = await resolveByCompanyName(job, sorted, deps, at, reason => reasons.push(reason), inside, { google: false })
      if (found) return found
    }
    const gate = park?.destination
    if (gate?.kind === 'gate' && gate.source.ref && gate.satelliteChecked && validPoint(gate)) {
      const kept = await inside({kind:'gate',lat:gate.lat,lng:gate.lng,source:`${gate.source.provider} ${gate.source.ref}`,checkedAt:gate.satelliteChecked,failed,deferred,evidence:reasons.join('\n')})
      if (kept) return kept
    }
    if (deps.pickPlace && !checkBlocked({ failed, deferred, evidence: reasons.join('\n') })) {
      const found = await resolveByAi(sorted, candidates, deps, at, reason => reasons.push(reason), inside)
      if (found) return found
    }
    // 회사 이름이 있는 글은 지도가 막힌 동안 공단 위치로 대신하지 않는다(보류했다가 회사 위치를 다시 찾음 — 회사 위치가 항상 먼저). 회사 이름이 없는 글은 공단이 찾을 수 있는 전부라 바로 묻는다.
    if (deps.googlePark && (!job.company.trim() || !checkBlocked({ failed, deferred, evidence: reasons.join('\n') }))) {
      const found = await resolveByPark(targets, job.location, deps, at, reason => reasons.push(reason), inside, query)
      if (found) return found
    }
    // 공단 중심·표에 없는 공단·동 중심·행정구역 중심 같은 대략 위치는 찾지도 찍지도 않는다(Lee 2026-11-11 절대 원칙, Codex #702 — 버릴 결과를 만들려고 지도 호출을 쓰지 않음).
  } catch (e) { failed = true; reasons.push(`resolve:${errorKind(e)}`) } // Cache/reservation unavailable: fail closed; no more requests. 어느 단계 뒤였는지는 앞의 근거 줄 순서로 본다.
  // 지도 정상화 W3a: Google·Goong 장애·한도는 근거 문자열에만 남고 failed/deferred가 안 서서 '못 찾음(done)'으로 저장됐다 — 같은 판정 한 곳(checkBlocked)으로 플래그를 세운다.
  const evidence = [...reasons, ...outside].filter(Boolean).join('\n')
  const blocked = checkBlocked({failed, deferred, evidence})
  return {kind:'unresolved',failed: failed || blocked === 'provider_failed',deferred: deferred || blocked === 'google_quota' || blocked === 'provider_quota',evidence}
}

/** ① 번지: 번지·도로명이 결과에 그대로 + 원문 동/구 일치 / ② 회사+공단: 회사명 정확 일치 1곳 + 공단 경계 안. 실패는 조용히 다음 단계로. */
async function resolveWithGoong(job: ResolverJob, targets: ResolverJob['targets'], deps: ResolverDeps, at: string, inside: Inside, reason: (reason: string) => void = () => {}): Promise<LocationDecision | null> {
  let calls = 0
  const ask = async (action: 'geocode' | 'autocomplete' | 'detail', params: Record<string, string>) => {
    const key = JSON.stringify(['goong-v1', action, params])
    try {
      const cached = await deps.cached(key)
      if (cached !== null) return cached
      if (calls >= 3) return null
      calls++
      const data = await deps.goong!(action, params)
      await deps.cache(key, data)
      return data
    } catch (e) { reason(`goong:${providerErrorKind(e)}`); return null } // 장애·한도는 '결과 없음'과 구분해 기록
  }
  for (const target of targets) {
    const address = target.address.trim()
    if (!address || hasConflictingProvinces(address)) continue
    if (parseStreetAddress(address).searchable) {
      const hits = goongAddressHits(await ask('geocode', { address: ADDRESS_STRATEGY.searchText(job.company, address) }))
      const pick = pickAddressHit(address, hits)
      const hit = pick.hit ? hits.find(h => h.ref_id === pick.hit!.ref_id) : null
      if (hit && validPoint(hit)) {
        const poi: PoiCandidate = { name: hit.name, address: hit.address, lat: hit.lat, lng: hit.lng, refId: hit.ref_id, units: hit.units }
        const verdict = judgeAddressPois({ address }, { hits: hits.length, pois: [poi] })
        const kept = verdict.approvePoi ? await inside({ kind: 'exact', lat: poi.lat, lng: poi.lng, source: `Goong ${poi.refId}`, checkedAt: at, address, workLocationId: target.workLocationId,
          evidence: [`[Tự động] Tìm theo địa chỉ chi tiết trên Goong: ${poi.address}`, `Địa chỉ trong tin: ${address}`, `Goong place: ${poi.refId}`].join('\n') }) : null
        if (kept) return kept
      }
      continue
    }
    const park = findIndustrialPark(address, job.location)
    if (job.company.trim() && park) {
      const pick = pickGoongCompany(job.company, await ask('autocomplete', { input: `${job.company} ${districtOf(address)}`.trim() }))
      if (!pick.placeId) continue
      const place = goongPlace(await ask('detail', { place_id: pick.placeId }))
      const kept = place && validPoint(place) && insideParkOutline(park, place) ? await inside({ kind: 'exact', lat: place.lat, lng: place.lng, source: `Goong ${pick.placeId}`, checkedAt: at, address,
        workLocationId: target.workLocationId,
        evidence: [`[Tự động] Tên công ty khớp chính xác trên Goong: ${place.name}`, `Nằm trong ranh giới ${park.name} (OpenStreetMap ${park.source.ref})`, `Địa chỉ trong tin: ${address}`, `Goong place: ${pick.placeId}`].join('\n') }) : null
      if (kept) return kept
    }
  }
  reason(calls > 0 ? 'goong:no_verified_match' : 'goong:no_address_query') // 실제로 물어본 뒤 못 맞춘 것과 안 물어본 것을 구분
  return null
}

/** 공단 이름이 특정된 공장 글의 마지막 단계(대표 2026-12-24 "공단만 여기쯤 있다"): 지도가 아는 그 공단 자체의 위치. 공장 위치가 아니므로 gate(대표 위치, 화면에 '미확인' 안내)로만 남긴다.
 *  회사 위치와 같은 순서로 묻는다 — Google → (막혔거나 못 찾으면) VietMap → Goong(대표 2026-12-25 "구글이 먼저, 이렇게 막히면 VietMap·Goong이 찾아야지").
 *  우리 공단 표에 있는 공단만 — 확인해 고정한 자리(pin)가 있으면 그 자리, 없으면 지도 답 가운데 그 공단 경계 안이거나 300m 안인 점(대표 2026-12-27). 원래 성 안 검사는 모두 같다. */
type ParkHit = { id: string; name: string; address: string; lat: number; lng: number }
type ParkSource = { name: 'google' | 'vietmap' | 'goong'; label: string; find: (text: string, label: string, address: string) => Promise<ParkHit[]> }
const extendedPark = (t: string) => / mo rong(?: |$)/.test(foldText(t)) // 확장 구역은 따로 떨어진 땅이라 다른 곳이다
const samePark = (label: string, address: string, name: string) => isParkPlace(label, name) && extendedPark(name) === extendedPark(address)
/** VietMap은 좌표를 한 곳만 물을 수 있다(근무지당 2번) — 같은 공단이 여럿이면 원문 지역이 적힌 곳 → 분류가 있는 실제 장소 순으로 좁히고, 그래도 여럿이면 고르지 않는다. */
function onePark<T extends { name: string; address: string; poi: boolean }>(hits: T[], label: string, address: string): T | null {
  let left = hits.filter((h) => samePark(label, address, h.name))
  const region = foldText(address.split(/,|\s[-–]\s/).pop() ?? '')
  for (const keep of [(h: T) => region !== '' && ` ${foldText(h.address)} `.includes(` ${region} `), (h: T) => h.poi]) {
    const narrowed = left.length > 1 ? left.filter(keep) : []
    if (narrowed.length) left = narrowed
  }
  return left.length === 1 ? left[0]! : null
}
/** Goong은 한 공단을 여러 줄(본 이름·입구·구역)로 답한다(2026-12-25 실제: Vân Trung·Yên Bình·Quang Châu 모두 같은 이름 여럿) — 앞의 몇 곳 좌표를 받아 Google과 같은 기준(원래 성 안, 공단 경계)으로 본다. */
const GOONG_PARK_DETAILS = 4
type VietmapQuery = (action: 'search' | 'place', params: Record<string, string>) => Promise<unknown>
function parkSources(deps: ResolverDeps, query: VietmapQuery): ParkSource[] {
  const saved = async (provider: string, text: string, ask: () => Promise<unknown>) => {
    const key = JSON.stringify(['park-v1', provider, text])
    const cached = await deps.cached(key)
    if (cached !== null) return cached
    const data = await ask()
    await deps.cache(key, data)
    return data
  }
  const google: ParkSource = { name: 'google', label: 'Google', find: async (text, label) =>
    googlePlaceHits(await saved('google', text, () => deps.googlePark!(text))).filter((h) => isParkPlace(label, h.name)) }
  // VietMap 저장·하루 한도·장애 기록은 query 한 곳(회사 검색과 같음)
  const vietmap: ParkSource = { name: 'vietmap', label: 'VietMap', find: async (text, label, address) => {
    // VietMap은 'KCN …'으로 물으면 엉뚱한 곳만 답하고 풀어 쓴 이름이면 찾는다(2026-12-25 실제 Vân Trung)
    const found = await query('search', { text: text.replace(/^KCN /, 'Khu công nghiệp ').replace(/^CCN /, 'Cụm công nghiệp ') })
    const hit = onePark((Array.isArray(found) ? found as Record<string, unknown>[] : []).filter((h) => h?.ref_id && h.name).map((h) => ({
      id: String(h.ref_id), name: String(h.name), address: `${h.address ?? ''} ${h.display ?? ''}`, poi: Array.isArray(h.categories) && h.categories.length > 0 })), label, address)
    const place = hit ? await query('place', { refid: hit.id }) as Record<string, unknown> | null : null
    return hit && place ? [{ id: hit.id, name: hit.name, address: String(place.display || place.address || hit.address).trim(), lat: place.lat as number, lng: place.lng as number }] : []
  } }
  const goong: ParkSource = { name: 'goong', label: 'Goong', find: async (text, label, address) => {
    const goongPark = deps.goongPark!
    const same = goongPredictionHits(await saved('goong', text, () => goongPark('autocomplete', { input: text }))).filter((h) => samePark(label, address, h.name)).slice(0, GOONG_PARK_DETAILS)
    const out: ParkHit[] = []
    for (const hit of same) {
      const place = goongPlace(await saved('goong-place', hit.id, () => goongPark('detail', { place_id: hit.id })))
      if (place) out.push({ id: hit.id, name: hit.name, address: place.address || hit.address, lat: place.lat, lng: place.lng })
    }
    return out
  } }
  return [google, vietmap, ...(deps.goongPark ? [goong] : [])]
}
async function resolveByPark(targets: ResolverJob['targets'], location: string, deps: ResolverDeps, at: string, reason: (reason: string) => void, inside: Inside, query: VietmapQuery): Promise<LocationDecision | null> {
  const sources = parkSources(deps, query)
  for (const target of targets) {
    const address = target.address.trim() || location
    const label = parkLabel(address)
    if (!label || hasConflictingProvinces(address)) continue
    // 우리 공단 표(경계 자료)에 없는 공단은 맞는 자리인지 확인할 길이 없어 핀을 찍지 않는다 → 사람 확인 보류. 한 번 확인해 표에 넣으면 그다음 글부터 자동(대표 2026-12-27)
    // label은 "mở rộng"을 떼므로, 주소 전체에 확장 구역이라고 적혔으면 본 공단 입구가 아니라 확장 구역
    const base = findIndustrialPark(label, address, location), whole = findIndustrialPark(address, location), name = parkWordsOf(label).join(' ')
    const known = base && whole && sameParkEntry(base, whole) ? whole : base
    if (!known?.aliases.some((x) => ` ${name} `.includes(` ${x} `) || x.startsWith(`${name} `))) { reason('park:not_in_table'); continue }
    // 검색어 = 공단 이름 + 그 뒤에 적힌 지역(로트·거리 번호를 넣으면 공단이 아니라 안의 업체가 나온다)
    const parts = address.split(/,|\s[-–]\s/).map((x) => x.trim()).filter(Boolean)
    const text = [label, ...parts.slice(parts.findIndex((x) => parkLabel(x)) + 1)].join(', ')
    // 원래 성 안인 곳만 남긴 뒤 하나인지 본다(다른 성의 같은 이름 공단은 후보가 아니다). 찾은 곳이 공단 자체라 주소 칸에 공단 이름이 없으므로("Nếnh, Bắc Ninh") 이름을 붙여
    //  '공단 이름과 성이 모두 같으면 경계선 10km 안까지'(administrativeArea.sameParkSameProvince)로 견준다.
    // 받는 곳의 성 검사가 있으면 그것이 답이다 — 주소에 성이 없을 때 공단 표에서 성을 읽는 일반 검사로 다시 통과시키지 않는다(글이 다른 성을 적은 경우)
    const keep: Inside = async (f) => {
      if (!deps.withinParkProvince) return inside(f)
      if (deps.withinParkProvince(address, location, f)) return { ...f, workLocationId: target.workLocationId }
      reason('administrative_boundary:mismatch')
      return null
    }
    // 확인해 고정한 자리가 있으면 지도에 묻지 않고 그 자리(같은 공단 = 늘 같은 핀)
    if (known.pin) {
      const pinned = await keep({ kind: 'gate', lat: known.pin.lat, lng: known.pin.lng, source: `${known.pin.source} ${known.id} (park)`, checkedAt: at, address, resolvedAddress: `${known.name}, ${known.pin.address}`, workLocationId: target.workLocationId,
        evidence: [`[Tự động] Vị trí ${known.name} đã kiểm tra ngày ${known.pin.checked}`, `Địa chỉ trong tin: ${address}`, 'Vị trí khu công nghiệp, không phải vị trí nhà máy'].join('\n') })
      if (pinned && pinned.kind !== 'unresolved') return { ...pinned, resolvedAddress: known.pin.address }
      continue
    }
    for (const source of sources) {
      let hits: ParkHit[]
      try { hits = (await source.find(text, label, address)).filter((h) => validPoint(h)) } catch (e) { reason(`${source.name}:${providerErrorKind(e)}`); continue }
      if (!hits.length) { reason(`${source.name}:park_not_found`); continue }
      // 이름이 같아도 우리 공단 경계 자료와 떨어진 점은 그 공단이 아니다 — 다음 지도에 묻는다
      hits = hits.filter((h) => !offPark(known, h))
      if (!hits.length) { reason(`${source.name}:park_off_outline`); continue }
      for (const hit of hits) {
        const found = await keep({ kind: 'gate', lat: hit.lat, lng: hit.lng, source: `${source.label} ${hit.id} (park)`, checkedAt: at, address, resolvedAddress: `${hit.name}, ${hit.address}`, workLocationId: target.workLocationId,
          evidence: [`[Tự động] Tìm khu công nghiệp trên ${source.label}: ${hit.name}`, `Địa chỉ ${source.label}: ${hit.address}`, `Địa chỉ trong tin: ${address}`, 'Vị trí khu công nghiệp, không phải vị trí nhà máy'].join('\n') })
        if (found && found.kind !== 'unresolved') return { ...found, resolvedAddress: hit.address }
      }
    }
  }
  return null
}

type PlaceCandidate = { address: string; hit: ReturnType<typeof googlePlaceHits>[number] }
// 거리·동·지역 자체는 근무지가 아니다(대략 위치 금지) — AI에게 보이지 않는다.
const AREA_TYPES = new Set(['route', 'political', 'locality', 'postal_code', 'neighborhood'])
/** 규칙이 모두 못 찾은 근무지의 Google 후보를 AI가 원문과 견줘 한 곳을 고른다(대표 2026-12-24). 좌표는 Google이 준 그대로이고 AI는 번호만 답한다.
 *  번지·건물·공단이 적힌 주소만 묻는다(지역만 적힌 주소는 가릴 근거가 없음). 다른 공단·원래 성 밖 금지는 AI 답보다 먼저 지킨다. */
async function resolveByAi(targets: ResolverJob['targets'], seen: PlaceCandidate[], deps: ResolverDeps, at: string, reason: (reason: string) => void, inside: Inside): Promise<LocationDecision | null> {
  for (const target of targets) {
    const address = target.address.trim()
    if (!address || areaOnly(address) || hasConflictingProvinces(address) || !(parseStreetAddress(address).detailed || parkWordsOf(address).length)) continue
    const hits = [...new Map(seen.filter((c) => c.address === address && validPoint(c.hit) && !c.hit.types.some((t) => AREA_TYPES.has(t)) && !parksDiffer(address, c.hit.address, parksAt(c.hit))).map((c) => [c.hit.id, c.hit])).values()].slice(0, 8)
    if (!hits.length) continue
    let pick = 0
    try { pick = await deps.pickPlace!({ address, candidates: hits.map((h) => `${h.name} | ${h.address}`) }) } catch { reason('place_ai:provider_failed'); return null }
    const hit = hits[pick - 1]
    if (!hit) { reason('place_ai:no_same_place'); continue }
    const kept = await inside({ kind: 'exact', lat: hit.lat, lng: hit.lng, source: `Google ${hit.id} (company)`, checkedAt: at, address, resolvedAddress: hit.address, workLocationId: target.workLocationId,
      evidence: [`[Tự động] Tìm theo tên công ty trên Google: ${hit.name}`, `Địa chỉ Google: ${hit.address}`, `Địa chỉ trong tin: ${address}`, 'Cách chọn: ai_same_place', 'Google: place location'].join('\n') })
    if (kept) return kept
  }
  return null
}

/** 회사 이름으로 찾기. Google이 같은 이름 1곳을 알면 그 장소 좌표를 추가 검증 없이 확정(exact)으로 채택한다(Lee 2026-11-23 확정 —
 * 예전에는 VietMap·Goong 번지 확인이 없으면 대략 위치(area)로 낮췄다). Goong 같은 이름 1곳도 같은 방식. 못 찾으면 null. */
async function resolveByCompanyName(job: ResolverJob, targets: ResolverJob['targets'], deps: ResolverDeps, at: string,
  reason: (reason: string) => void, inside: Inside,
  use: { goong?: boolean; google?: boolean; seen?: PlaceCandidate[] } = {}): Promise<LocationDecision | null> {
  // keys: 첫 열쇠에 저장, 읽을 때는 차례로(Google 열쇠는 googleCacheKeys 한 곳 — 검색 글자 완전 일치).
  const ask = async (key: unknown[] | string[], call: () => Promise<unknown>, provider = String(key[1])) => {
    const keys = provider === 'google' && key.every((x) => typeof x === 'string' && x.startsWith('[')) ? key as string[] : [JSON.stringify(key)]
    try {
      for (const k of provider === 'google' && deps.refreshGoogle ? [] : keys) {
        const cached = await deps.cached(k)
        if (cached !== null) return cached
      }
      const data = await call()
      await deps.cache(keys[0], data)
      return data
    } catch (e) {
      // 한도(우리 월 한도 또는 Google 429)는 '못 찾음'이 아니다 → 따로 표시해 공고를 버리지 않고 보류한다(#560).
      reason(`${provider}:${providerErrorKind(e)}`)
      return null
    }
  }
  for (const target of targets.slice(0, 2)) {
    const address = target.address.trim() || job.location
    if (!address || hasConflictingProvinces(address)) continue
    // 검색어 차례(Lee 2026-12-06 2단계 B3): 회사 이름(지금까지 그대로 — 저장 결과 재사용) → (가) 찾아갈 곳 이름 → (나) 회사 약칭. 앞에서 찾으면 멈춘다.
    // 맞춰 볼 이름은 모든 검색어에 같다(회사 이름 + 찾아갈 곳 핵심 이름) — 판정 규칙은 pickCompanyPlace 하나(B4).
    const place = visitPlaceName(address)
    const names = companySearchNames(job, place)
    const queries = companySearchQueries(job, place)
    const { intake } = deps
    for (const q of queries) {
      const text = companySearchText(q, address, intake)
      if (deps.goong && use.goong !== false) {
        const hits = goongPredictionHits(await ask(['company-v1', 'goong', text], () => deps.goong!('autocomplete', { input: text })))
        const pick = pickCompanyPlace(names, address, hits, { intake })
        if (!pick.hit) reason(`goong:${pick.reason}`)
        if (pick.hit) {
          const place = goongPlace(await ask(['company-v1', 'goong-detail', pick.hit.id], () => deps.goong!('detail', { place_id: pick.hit!.id })))
          const kept = place && validPoint(place) ? await inside({ kind: 'exact', lat: place.lat, lng: place.lng, source: `Goong ${pick.hit.id} (company)`, checkedAt: at, address, workLocationId: target.workLocationId,
            evidence: [`[Tự động] Tìm theo tên công ty trên Goong: ${place.name}`, `Địa chỉ Goong: ${place.address}`, `Địa chỉ trong tin: ${address}`, `Tên tìm: ${q}`, `Cách chọn: ${pick.reason}`].join('\n') }) : null
          if (kept) return kept
        }
      }
      if (deps.google && use.google !== false) {
        // 첫 검색어는 상세 Google 버튼과 같은 말(회사 이름, 원문 주소 전체). 검색 글자가 완전히 같으면 저장된 결과를 다시 쓴다(googleCacheKeys 한 곳).
        const gText = googleSearchText(q, address, intake)
        const hits = googlePlaceHits(await ask(googleCacheKeys(q, address, intake), () => deps.google!(gText), 'google'))
        use.seen?.push(...hits.map((hit) => ({ address, hit })))
        const pick = pickCompanyPlace(names, address, hits, { googleSingle: true, intake })
        if (!pick.hit) {
          reason(`google:${pick.reason}`)
          // 따르지 않은 Google 후보(공개 장소 이름·주소·좌표)를 근거에 남긴다 — 판정 기준은 그대로, 원인 확인용(2단계 B6 기록 항목).
          if (hits.length) reason(`google:candidates ${hits.slice(0, 3).map((h) => `${h.name} | ${h.address} | ${validPoint(h) ? `${h.lat.toFixed(5)},${h.lng.toFixed(5)}` : '-'}`.slice(0, 200)).join(' ; ')}`)
        }
        const hit = pick.hit ? hits.find((h) => h.id === pick.hit!.id) : null
        if (hit) {
          // Lee 2026-11-23: Google이 찾은 회사·사업장 위치는 의심·추가 검증 없이 확정 좌표. 원래 성 밖(동명 다른 회사)이면 다음 검색어·단계로(inside).
          const kept = validPoint(hit) ? await inside({ kind: 'exact', lat: hit.lat, lng: hit.lng, source: `Google ${hit.id} (company)`, checkedAt: at, address, resolvedAddress: hit.address, workLocationId: target.workLocationId,
            evidence: [`[Tự động] Tìm theo tên công ty trên Google: ${hit.name}`, `Địa chỉ Google: ${hit.address}`, `Địa chỉ trong tin: ${address}`, `Tên tìm: ${q}`, `Cách chọn: ${pick.reason}`, 'Google: place location'].join('\n') }) : null
          if (kept) return kept
          if (!validPoint(hit)) reason('google:invalid_point')
        }
      }
    }
  }
  return null
}
