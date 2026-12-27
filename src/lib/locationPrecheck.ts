// 수집 첫 단계 = 위치 확인(Lee 2026-11-06 최우선 규칙). 지도와 같은 위치 찾기(resolveAutoLocation) 결과로만 판정한다.
// "찾을 수 있음" = 확정 좌표(exact: Google 같은 이름 1곳·VietMap·Goong 번지·회사 장소) · 공단 정문(gate) — 위치 확인 우선순위 Google → VietMap → Goong(Lee 2026-11-23).
// 동·거리·공단 중심·성 대략 위치만 나오면 "못 찾음" → 수집하지 않는다.
import { includesPlace } from './companyPlaceSearch'
import { companyCore } from './jobIdentity'
import type { LocationDecision, ResolverJob } from './autoLocationResolver'
import { hasProvince, readLocationText, readLocationTexts, readSiteAddresses, readWorkplaces } from './addressReader'
import { readCompany, isPersonName, type CompanyRead } from './companyReader'
import { foldSource } from './sourceVerbatim'
import { parseStreetAddress } from './addressParse'
import { parkLabel } from './industrialPark'

// source_text: 원문 전체. 주소는 원문에서 주소 읽기 한 곳(addressReader)으로 읽는다(Lee 2026-11-07). 주소 칸(addresses)이 있어도 본문 근무지 이름표 줄이
// 같은 곳을 빠짐없이 적었으면 그 줄을 쓴다(Lee 2026-12-06 — 11-07 '사이트 칸 먼저' 폐기).
// 그때 location은 수집 그룹 지역(원문에 이름이 있을 때만)이고, 읽은 주소 + 지역이 위치 글자가 된다.
// company: 사이트 회사 칸(TopCV 등)만. 없으면 원문(source_text) → 포스터 글자(poster_text) 순으로 회사 이름 읽기 한 곳(companyReader)으로 읽는다.
export interface PrecheckInput { company?: unknown; location?: unknown; addresses?: unknown; label_merged?: unknown; source_text?: unknown; poster_text?: unknown; workplace?: unknown; ai_addresses?: unknown; pins?: unknown; /** 규칙이 못 찾으면 AI가 지도 후보를 고르는 수집원인지(intakeEngine PLACE_AI_SOURCES) */ place_ai?: unknown; /** 공장 글 — 회사 위치를 못 찾으면 공단 위치를 쓴다(대표 2026-12-24) */ park_pin?: unknown; /** 원문·사진 어디에도 회사 이름이 없다고 AI가 답한 글 */ no_company?: unknown }
export interface PrecheckVerdict { findable: boolean; kind: string; reason: string }

/** API 오류의 종류(한 곳): 한도 초과(우리 월 한도·429)와 그 밖의 장애를 가른다. 둘 다 '못 찾음'이 아니다. */
export const providerErrorKind = (e: unknown): 'quota' | 'provider_failed' =>
  /quota_exhausted|upstream_failed_429/.test(String((e as Error)?.message)) ? 'quota' : 'provider_failed'

/** 위치 확인이 '지금 확인 못 함'(한도·장애)으로 막혔는지 — 정상 '검색 결과 없음'(null)과 구분한다(지도 정상화 C, Lee 2026-11-24).
 *  막혔으면 수집기가 버리지 않고 보류함에 두고 다음에 다시 묻는다(기존 보류·재확인 정책 그대로). 순서·판정 기준은 바꾸지 않는다. */
export function checkBlocked(d: Pick<LocationDecision, 'failed' | 'deferred' | 'evidence'>): 'google_quota' | 'provider_quota' | 'provider_failed' | null {
  const ev = String(d.evidence ?? '')
  if (/google:quota/.test(ev)) return 'google_quota'
  if (d.deferred || /(vietmap|goong):quota/.test(ev)) return 'provider_quota'
  if (d.failed || /(google|vietmap|goong|place_ai):provider_failed/.test(ev)) return 'provider_failed'
  return null
}

export function precheckVerdict(decision: LocationDecision): PrecheckVerdict {
  const kind = decision.kind
  if (kind === 'exact') return { findable: true, kind, reason: 'exact_address' }
  if (kind === 'gate') return { findable: true, kind, reason: 'park_gate' }
  // 한도 초과·API 장애는 '못 찾음'이 아니라 보류(다음에 다시) — 정상 '결과 없음'만 not_found(7일 뒤 다시, 최대 2번). 구분은 checkBlocked 한 곳(#560, 지도 정상화 C).
  const blocked = checkBlocked(decision)
  if (blocked) return { findable: false, kind, reason: blocked }
  if (kind === 'area') return { findable: false, kind, reason: /administrative/i.test(String(decision.evidence ?? '')) && /mismatch/.test(String(decision.evidence ?? '')) ? 'outside_original_province' : 'approximate_only' }
  return { findable: false, kind, reason: 'not_found' }
}

// 사이트가 실제 회사 대신 붙인 자리 이름 — 회사 칸으로 쓰지 않고 원문 읽기로(못 읽으면 회사 이름 없음 → 수집 안 함, 다른 회사를 위해 뽑는 문구면 소개소).
// "Nhà tuyển dụng Facebook"(Facebook 수집기 기본값), "<사이트>'s Client"(CareerLink 헤드헌팅 대행 공고, 실행 47109906414). 호칭+사람 이름(담당자)도 같은 길(companyReader.isPersonName).
const FALLBACK_COMPANY = /^nhà tuyển dụng facebook$|['’]s client$/i
/** 회사 이름(Lee 2026-11-07 규정): 사이트 회사 칸 → 원문 → 포스터 글자. 못 찾으면 name=''(→ 수집하지 않음). */
export function precheckCompany(input: PrecheckInput): CompanyRead & { from: 'site' | 'text' | 'poster' | '' } {
  const site = typeof input?.company === 'string' ? input.company.trim().slice(0, 200) : ''
  const text = typeof input?.source_text === 'string' ? input.source_text.slice(0, 20000) : ''
  const poster = typeof input?.poster_text === 'string' ? input.poster_text.slice(0, 20000) : ''
  const fromText = text ? readCompany(text) : { name: '', agency: false, fee: false }
  // AI가 회사 이름이 없다고 답했으면 규칙이 이름을 지어 붙이지 않는다(결정 0010). 수수료 문구만 본다.
  if (input?.no_company === true) return { name: '', agency: false, fee: fromText.fee || (poster ? readCompany(poster).fee : false), from: '' }
  if (site && !FALLBACK_COMPANY.test(site) && !isPersonName(site)) return { ...fromText, name: site, from: 'site' }
  if (fromText.name) return { ...fromText, from: 'text' }
  const fromPoster = poster ? readCompany(poster) : { name: '', agency: false, fee: false }
  if (fromPoster.name) return { ...fromPoster, fee: fromPoster.fee || fromText.fee, from: 'poster' }
  return { name: '', agency: false, fee: fromText.fee, from: '' }
}

/** 회사 이름이 원문에 없어도 찾아갈 수 있는 근무지인가: 번지·길 이름이 적힌 주소(대표 2026-12-26 — 회사명 필수 조건만 넓힘), 또는 공장 글의 이름 있는 공단(대표 2026-12-24).
 *  받는 곳 엔진과 위치 확인 서버가 같이 쓴다. 동·시·지역뿐이거나 어느 공단인지 모르는 근무지는 예전 그대로 수집하지 않는다. */
export function findableWithoutCompany(address: string, factoryPark: boolean): boolean {
  return parseStreetAddress(address).searchable || (factoryPark && parkLabel(address) !== '')
}

/** 주소를 읽을 원문: 원문 글 + (있으면) 포스터 글자. 포스터 글자는 회사 이름이 없을 때나 위치를 못 찾았을 때 수집기가 한 번 읽어 보낸다
 *  (Lee 2026-12-06 2단계 B6 '원문 1회 다시 판독' — 같은 주소 읽기로 더 넓은 원문을 읽는다, 새 판독기 없음). */
function addressSource(input: PrecheckInput): string {
  const source = typeof input?.source_text === 'string' ? input.source_text.slice(0, 20000) : ''
  const poster = typeof input?.poster_text === 'string' ? input.poster_text.slice(0, 20000) : ''
  return [source, poster].filter((x) => x.trim()).join('\n')
}

/** 수집기가 보낸 원문(회사·지역·근무지 주소)을 위치 찾기 입력으로. 잘못된 입력은 null.
 *  근무지 대상 = 사이트 칸·글 머리·본문의 주소를 모두 읽어 정리한 목록(addressReader.readWorkplaces 한 곳, 2026-12-09 #1421 후속) — 사이트 칸이 있다고 본문의 다른 근무지를 건너뛰지 않는다. */
function withRegion(address: string, region: string): string {
  return region && !includesPlace(address, region) ? address + ', ' + region : address
}

export function precheckJob(input: PrecheckInput): ResolverJob | null {
  const company = precheckCompany(input).name
  const hasSite = precheckSiteAddresses(input).length > 0
  const { addresses } = precheckWorkplaces(input)
  const region = typeof input?.location === 'string' ? input.location.trim() : ''
  // 위치 글자: 사이트 칸이 있으면 수집 그룹 지역(기존 그대로, 근무지 주소는 대상 목록이 따로 가짐). 칸이 없으면 읽은 첫 주소 + 지역.
  // AI가 '찾아갈 곳 주소 없음'이라고 답했으면 규칙으로 다시 읽지 않고 지역만(규칙이 AI 답을 뒤집지 않는다, 결정 0010과 같은 기준)
  const location = (hasSite ? region : addresses.length ? withRegion(addresses[0], region) : aiAddresses(input) ? region : precheckLocationText(input, false)).slice(0, 300)
  const pins = Array.isArray(input.pins) ? input.pins : []
  if (!location && !addresses.length && !pins.length) return null
  // 매장마다 위치 글자(Lee 2026-11-11): 사이트 칸 줄은 그대로, 본문에서 읽은 주소는 성 이름이 없으면 지역을 붙인다(첫 주소 = location). 칸이 없을 때의 기존 방식과 같다.
  const siteRows = new Set(precheckSiteAddresses(input))
  const list = addresses.length
    ? addresses.map((a, i) => (siteRows.has(a) ? a : !hasSite && i === 0 ? location : hasProvince(a) || !region ? a : withRegion(a, region)).slice(0, 300))
    : [location || company]
  // 실제 근무지 이름(소개소·위탁 모집 글의 일하는 곳 브랜드·매장, 수집기가 회사 이름 AI 읽기와 같은 모듈로 읽은 값) — 지도 검색어에만 쓰고 회사 이름은 바꾸지 않는다.
  const workplace = typeof input?.workplace === 'string' ? input.workplace.trim().slice(0, 80) : ''
  const targets = list.map((address, i) => {
    const values = new Set<string>(pins.filter(p => p?.address === (addresses[i] ?? '') && typeof p.value === 'string'
      && addressSource(input).includes(p.value)).map(p => p.value))
    // 근무지 번호(대표 2026-12-17 ①): 위치 확인 대상마다 처음 한 번 붙이고 결과·저장 직전까지 그 번호로만 잇는다
    return { address, workLocationId: null, workplaceId: `w${i + 1}`, ...(values.size === 1 ? { pin: [...values][0] } : {}) }
  })
  return { id: 0, company, location: location || company, ...(workplace ? { workplace } : {}), targets }
}

/** 위치 확인 대상 근무지(상한 없음, 2026-12-14 수집 3단계 — 호출 수는 월 한도가 막고 한도에 걸린 지점만 보류). */
export function precheckWorkplaces(input: PrecheckInput): { addresses: string[] } {
  const flags = Array.isArray(input?.label_merged) ? input.label_merged : []
  const rows = (Array.isArray(input?.addresses) ? input.addresses : [])
    .map((a, i) => ({ a, merged: flags[i] === true }))
    .filter((r): r is { a: string; merged: boolean } => typeof r.a === 'string' && r.a.trim().length > 0)
  // 근무지 주소는 AI가 읽은 값이 먼저(Lee 2026-12-10, scripts/ocr/read-address-ai.mjs — 회사 이름 AI 읽기와 같은 틀). 서버도 원문 글자 그대로인지 한 번 더 대조한다.
  //  수집기가 AI 답을 보냈으면(빈 목록 = 원문에 찾아갈 곳 주소 없음 포함) 규칙 판독기가 고치거나 거부하지 않는다. 보내지 않은 경로(관리자·다시 수집 등)만 규칙(addressReader.readWorkplaces).
  //  사이트 칸이 2줄 이상인 기존 다중 근무지 공고는 지금처럼 칸 그대로(수집기가 이미 지점별로 나눈 줄).
  const ai = aiAddresses(input)
  if (ai && rows.length < 2) return { addresses: ai }
  return readWorkplaces(addressSource(input), rows.map((r) => r.a.trim().slice(0, 300)), rows.map((r) => r.merged))
}

/** AI가 답한 주소 중 원문(사이트 근무지 칸 + 본문 + 포스터 글자)에 글자 그대로 있는 것만(대소문자·공백만 무시, 같은 주소는 한 번). 지어낸 주소 차단 — 입구의 AI 읽기와 서버가 같이 쓴다. */
export function aiAddressesInSource(list: string[], source: string): string[] {
  const hay = foldSource(source)
  const seen = new Set<string>()
  return list.map((a) => a.trim().slice(0, 300)).filter((a) => {
    const k = foldSource(a)
    if (!k || !hay.includes(k) || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** 수집기가 보낸 AI 주소(배열이 아니면 null = 안 보냄). 근거가 하나도 없는 잘못된 입력만 null(규칙으로) — 입구가 이미 걸렀으니 여기 걸리면 입력이 잘못된 것. */
function aiAddresses(input: PrecheckInput): string[] | null {
  const raw = input?.ai_addresses
  if (!Array.isArray(raw)) return null
  const said = raw.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
  const site = (Array.isArray(input?.addresses) ? input.addresses : []).filter((a): a is string => typeof a === 'string')
  const kept = aiAddressesInSource(said, [...site, addressSource(input)].join('\n'))
  return kept.length || !said.length ? kept : null
}

/** 사이트 근무지 칸 주소(전부)를 위치 확인에 쓸 주소로 — 주소 읽기 한 곳(addressReader.readSiteAddresses). 라벨 꼬리는 수집기가 합친 줄로 표시한 것(label_merged)만 뗀다. */
export function precheckSiteAddresses(input: PrecheckInput): string[] {
  const flags = Array.isArray(input?.label_merged) ? input.label_merged : []
  const rows = (Array.isArray(input?.addresses) ? input.addresses : [])
    .map((a, i) => ({ a, merged: flags[i] === true }))
    .filter((r): r is { a: string; merged: boolean } => typeof r.a === 'string' && r.a.trim().length > 0)
  // 원문도 함께 — 본문 근무지 이름표 줄이 같은 곳을 빠짐없이 적었으면 그 줄(11-07 '사이트 칸 먼저' 폐기, Lee 2026-12-06)
  return readSiteAddresses(rows.map((r) => r.a.trim().slice(0, 300)), rows.map((r) => r.merged), addressSource(input))
}

/** 위치 글자. 주소 칸이 없고 원문이 오면 원문에서 주소를 읽어 지역 앞에 붙인다(주소 읽기는 addressReader 한 곳). */
export function precheckLocationText(input: PrecheckInput, hasAddresses = false): string {
  const region = typeof input?.location === 'string' ? input.location.trim() : ''
  const source = addressSource(input)
  return (!hasAddresses && source ? readLocationText(source, region) : region).slice(0, 300)
}

/** 원문 매장마다 위치 글자(최대 5곳, 첫 번째 = precheckLocationText). 원문이 없으면 지역 하나. */
export function precheckLocationTexts(input: PrecheckInput): string[] {
  const region = typeof input?.location === 'string' ? input.location.trim() : ''
  const source = addressSource(input)
  return (source ? readLocationTexts(source, region) : [region]).map((t) => t.slice(0, 300)).filter(Boolean)
}

/** 전화번호 기록으로 소개소 보기(Lee 2026-11-07 5번 B): 이 공고 번호가 회사 코드표(job_company_phones)에 다른 회사로 이미 쓰였으면 소개소.
 * rows = 그 번호들에 묶인 회사의 핵심 이름(core). 이름 없는 공고(번호가 곧 회사, p0…)는 근거가 아니다. 이름이 서로 포함되면 같은 회사로 본다. */
export function agencyByPhone(name: string, rows: Array<{ core?: string | null }>): boolean {
  const me = companyCore(name).core
  if (!me) return false
  return rows.some((r) => {
    const other = String(r?.core ?? '')
    return !!other && !/^p0\d{8,10}$/.test(other) && !other.includes(me) && !me.includes(other)
  })
}
