import { createHash, randomUUID } from 'node:crypto'
import { validPoint } from '../../src/lib/mapR1.ts'
import { resolveAutoLocation, storeNotFoundKind } from '../../src/lib/autoLocationResolver.ts'
import { withinOriginalProvince, parkWithinProvince, provinceLabel, namesProvince } from '../../src/lib/administrativeArea.ts'
import { locationVerdict } from '../../src/lib/locationLevel.ts'
import { agencyByPhone, checkBlocked, findableWithoutCompany, precheckCompany, precheckJob, precheckLocationText, precheckLocationTexts, precheckSiteAddresses, precheckVerdict, precheckWorkplaces } from '../../src/lib/locationPrecheck.ts'
import { companyIdentity, phoneKeys } from '../../src/lib/jobIdentity.ts'
import { readWorkplace } from '../../src/lib/companyReader.ts'
import { companyBranch } from '../../src/lib/addressReader.ts'
import { cachedGooglePlaceId, needsLogoLookup, websiteDomain } from '../../src/lib/logoLookup.ts'
import { assembleBrands } from '../../src/lib/brandRows.ts'
export { hasLocationClue } from '../../src/lib/locationReviewClue.ts'

export async function runLocationBatch(db, request, limit = 10, goong = null, google = null) {
  return runClaimed(db, request, (rpc, lease) => rpc('map_r1_claim_batch', {p_limit:limit,p_lease:lease}), goong, google)
}

/** 공고 한 건만(저장 즉시 위치 찾기, api/location-hook). 규칙·한도는 일괄 처리와 같다. */
export async function runLocationJob(db, request, jobId, force = false, goong = null, google = null) {
  return runClaimed(db, request, (rpc, lease) => rpc('map_r1_claim_job_v2', {p_id:jobId,p_lease:lease,p_force:force}), goong, google, force)
}

/** 결정 0006(2026-10-20 Lee 수정): 찾음 → 숨김 해제(원래 공개였으면 다시 공개) / 원문에 위치 정보 없음 → 바로 삭제
 *  / 주소는 있는데 못 찾음 → 비공개 + 저녁 8시 목록(삭제하지 않음) / 판정 보류 → 그대로. */
export async function applyLocationVerdict(db, jobId) {
  const [{data:job,error:e1},{data:wl,error:e2},{data:st,error:e3},{data:exact,error:e4}] = await Promise.all([
    db.from('local_jobs').select('location,source_text').eq('id',jobId).maybeSingle(),
    db.from('job_work_locations').select('raw_address,industrial_park').eq('job_id',jobId),
    db.from('map_r1_location_jobs').select('state,failures,calls,source_points,provider_result').eq('job_id',jobId).maybeSingle(),
    db.rpc('map_r1_has_exact',{p_id:jobId}),
  ])
  if (e1||e2||e3||e4) throw new Error('location_storage_unavailable')
  if (!job) return 'missing'
  const verdict = locationVerdict({
    hasExact: exact === true,
    state: st ? {state:st.state, failures:st.failures, calls:st.calls, kind:canonicalVerdictKind(st)} : null,
    texts: [job.location, ...(wl ?? []).flatMap((w) => [w.raw_address, w.industrial_park])],
    sourceText: job.source_text,
    blocked: !!st && checkBlocked({failed:false, deferred:false, evidence:st.provider_result?.evidence}) !== null, // 장애·한도 근거 = 못 찾음 아님(W3a)
  })
  if (verdict === 'located') { const {error} = await db.rpc('map_r1_mark_located',{p_id:jobId}); if (error) throw new Error('mark_failed') }
  if (verdict === 'our_miss') { const {error} = await db.rpc('map_r1_mark_unlocated',{p_id:jobId,p_reason:'our_miss'}); if (error) throw new Error('mark_failed') }
  // Lee 2026-10-28 (수집 입구 결정 ①): 위치 판정은 공고를 지우지 않는다. 원문에 성/시 이름뿐이어도
  // 공고는 그대로 두고, 핀은 canonical writer의 성/시 대략 위치 + chưa xác minh로 남는다.
  // (map_r1_delete_no_info는 더 이상 부르지 않는다.)
  return verdict
}

/** 중복 판정(Lee 2026-11-07 4단계): 위치가 정해진 뒤 회사 코드를 붙이고(job_identity_attach) DB 판정(job_duplicate_check)을 부른다.
 * 확실한 중복 → 비공개(버림), 애매 → 비공개 + 관리자 게시판, 다르면 그대로. 판정 규칙은 DB 한 곳(20261107070000_job_duplicate_check.sql). */
export async function applyDuplicateVerdict(db, jobId) {
  const { data: job, error } = await db.from('local_jobs')
    .select('id,company,location,category,subcategory,employer_phone,contact_zalo,duplicate_status').eq('id', jobId).maybeSingle()
  if (error) throw new Error('duplicate_storage_unavailable')
  if (!job) return 'missing'
  const identity = companyIdentity(job)
  if (!identity) return 'no_identity'
  const { error: attachError } = await db.rpc('job_identity_attach', {
    p_job: jobId, p_core: identity.core, p_kind: identity.kind, p_kind_category: identity.kindCategory,
    p_branch: companyBranch(job.company, job.location), p_name: job.company ?? '', p_phones: identity.phones,   // 지점명이 없는 회사 이름은 지점 주소가 지점 값(대표 2026-12-12)
  })
  if (attachError) throw new Error('identity_attach_failed')
  const { data: result, error: checkError } = await db.rpc('job_duplicate_check', { p_job: jobId })
  if (checkError) throw new Error('duplicate_check_failed')
  return result
}

// Display/located evidence comes only from the source-derived projection.
// The retained provider response explains an unsuccessful lookup, never a
// second coordinate authority that can restore a revoked or stale point.
export function canonicalVerdictKind(state) {
  const point = (state.source_points ?? []).find(p =>
    ['exact','gate','area'].includes(p.kind) && Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    p.lat >= 8 && p.lat <= 24 && p.lng >= 102 && p.lng <= 110)
  return point?.kind ?? (state.provider_result?.kind === 'unresolved' ? 'unresolved' : null)
}

/** 수집 첫 단계 위치 확인(Lee 2026-11-06). 지도와 같은 resolveAutoLocation·같은 저장 결과(research_artifacts)를 쓴다 —
 * 등록 뒤 위치 찾기(location-hook)는 같은 질문을 저장 결과로 다시 쓰므로 호출이 늘지 않는다. DB에 공고·위치를 쓰지 않는다. */
/** 이름은 맞지만 번지·공단이 어긋나 따르지 않은 Google 장소의 이름·주소(공개 장소 정보, 최대 3곳·200자) — 단건 프로브 원인 확인용.
 *  못 찾은 이유 코드(locationTraceReasons)와 따로 두어 그쪽의 '코드만' 규칙은 그대로다. 판정 기준은 바꾸지 않는다. */
export function locationTraceCandidates(found) {
  if (found?.kind !== 'unresolved' || typeof found.evidence !== 'string') return []
  const line = found.evidence.split('\n').map((l) => l.trim()).find((l) => l.startsWith('google:candidates '))
  return line ? line.slice('google:candidates '.length).split(' ; ').map((x) => x.slice(0, 200)).filter(Boolean).slice(0, 3) : []
}

/** 못 찾은 이유 코드만(예: vietmap:no_verified_match, google:not_configured). 주소·회사·키·응답은 걸러 내고 '단계:이유' 꼴만 남긴다 —
 *  'none + 외부 시도 0'이 저장된 결과 재사용인지·단계를 건너뛴 것인지(키 없음 등) 로그로 가르려는 용도(Lee 2026-11-27 #1086 운영 실증). */
export function locationTraceReasons(found) {
  if (found?.kind !== 'unresolved' || typeof found.evidence !== 'string') return []
  return [...new Set(found.evidence.split('\n').map((l) => l.trim()).filter((l) => /^[a-z0-9_]{2,24}:[a-z0-9_]{2,40}$/.test(l)))].slice(0, 8)
}

/** 위치를 어디서 얻었는지 한 단어(주소·키·응답은 담지 않는다) — 수집 실행 로그가 '기억을 썼는지·외부를 불렀는지'를 한 줄로 남기는 근거(Lee 2026-11-27, #1086 운영 실증). */
export function locationTraceSource(found, confirmedMemory = false) {
  if (confirmedMemory) return 'confirmed_memory'
  const s = String(found?.source ?? '')
  if (/\(site memory\)/i.test(s)) return 'site_memory'
  if (/^admin_approved/i.test(s)) return 'confirmed_memory'
  if (s === 'employer') return 'employer'
  if (/^google/i.test(s)) return 'google'
  if (/^vietmap/i.test(s)) return 'vietmap'
  if (/^goong/i.test(s)) return 'goong'
  return found?.kind && found.kind !== 'unresolved' ? 'other' : 'none'
}

/** Google 회사 이름 검색으로 채택한 장소의 공개 이름·주소(진단용, 보류함 재판정에서 원문과 대조). 다른 출처·근거 없으면 null. */
export function locationTracePlace(found) {
  // Google이 채택됐거나, Google 장소를 찾았지만 원래 성 밖이라 따르지 않은 못 찾음(administrative_boundary:mismatch)도 그 공개 장소 이름·주소를 남긴다(원인 확인용, 판정은 그대로).
  if (!(/^google/i.test(String(found?.source ?? '')) || found?.kind === 'unresolved') || typeof found?.evidence !== 'string') return null
  const pick = (label) => found.evidence.split('\n').map((l) => l.trim()).find((l) => l.includes(label))?.split(label)[1]?.trim().slice(0, 160) || ''
  const name = pick('trên Google:'), address = pick('Địa chỉ Google:')
  // 원래 성 밖이라 따르지 않은 자리의 좌표(resolver 'administrative_boundary:point 위도,경도' 줄) — 성 경계 원인 확인용(대표 2026-12-21 #1681)
  const [lat, lng] = (pick('administrative_boundary:point') || '').split(',').map(Number)
  const point = found?.kind === 'unresolved' && Number.isFinite(lat) && Number.isFinite(lng) && pick('administrative_boundary:point') ? { lat, lng } : {}
  return name || address ? { name, address, ...point } : null
}

export async function precheckLocation(db, request, input, goong = null, google = null, readPlace = null) {
  // 회사 이름 규정(Lee 2026-11-07): 회사 이름이 없으면 수집하지 않는다(포스터 글자까지 본 뒤). 수수료 받는 소개소도 수집하지 않는다.
  const company = precheckCompany(input)
  if (company.name && !company.agency) company.agency = await phoneSaysAgency(db, company.name, input)
  // 소개소면 실제 근무 공장·공단 열쇠(중복 판정에만, Lee 2026-11-07)
  const workplace_key = company.agency ? readWorkplace(`${input?.source_text ?? ''}\n${input?.poster_text ?? ''}`.slice(0, 40000)) : ''
  const who = { company: company.name, agency: company.agency, company_from: company.from, workplace_key }
  // 회사 이름이 없어도 근무지를 찾아갈 수 있으면 받는다 — 번지·길 이름이 적힌 주소(대표 2026-12-26) 또는 공장 글의 이름 있는 공단(대표 2026-12-24), 판정은 findableWithoutCompany 한 곳.
  const nameless = !company.name && input?.no_company === true
  if (!company.name && !nameless) return { findable: false, kind: 'unresolved', reason: input?.poster_text ? 'no_company' : 'no_company_text', location: '', ...who }
  if ((company.agency || nameless) && company.fee) return { findable: false, kind: 'unresolved', reason: 'agency_fee', location: '', ...who }
  const job = precheckJob(input)
  if (nameless && job) {
    job.targets = job.targets.filter((t) => findableWithoutCompany(t.address, input?.park_pin === true)).map(({ pin: _pin, ...t }) => t)
    if (!job.targets.length) return { findable: false, kind: 'unresolved', reason: 'no_company_text', location: '', ...who }
    if (!job.targets.some((t) => t.address === job.location)) job.location = job.targets[0].address
  }
  if (!job) return { findable: false, kind: 'unresolved', reason: 'no_location_text', location: '', ...who }
  // 사이트 근무지 칸 주소를 서버가 읽은 값(라벨 꼬리 정리, 순서·개수 그대로) — 수집기는 이 값을 근무지 줄 주소로 쓴다(주소 읽기 한 곳, #1389 C).
  if (Array.isArray(input?.addresses) && input.addresses.length) who.addresses = precheckSiteAddresses(input)
  // 우리 확정 위치 먼저(Lee 2026-11-09·11-10): 같은 회사 + 같은 주소 글자로 관리자가 확정한 위치가 있으면 Google에 묻지 않는다.
  // 조건은 등록 뒤 자동 재사용과 같아서(DB location_memory_point) 등록 직후 그 위치가 그대로 붙는다. 다른 지점은 맞지 않는다.
  //  매장이 여러 곳이면 매장마다 따로 맞춰 본다(Codex #697) — 확정된 매장은 그대로 찾은 매장, 나머지만 아래에서 찾는다.
  const confirmed = []
  for (const t of job.targets) if (await hasConfirmedPoint(db, company.name, [t.address])) confirmed.push(t.address)
  if (confirmed.length && confirmed.length === job.targets.length)
    return { findable: true, kind: 'exact', reason: 'confirmed_memory', location: confirmed[0], ...(confirmed.length > 1 ? { stores: confirmed } : {}),
      workplaces: job.targets.map((t) => ({ id: t.workplaceId, address: t.address, point: null })), ...who, trace: { source: 'confirmed_memory', external_attempts: { vietmap: 0, goong: 0, google: 0 } } }
  let used = 0
  // 외부 호출 '시도' 횟수(VietMap·Goong·Google 함수가 불린 횟수 — 월 한도 예약에서 거절돼 실제로 나가지 않은 것도 센다, 즉 실제 호출 ≤ 이 값).
  // 0이면 이 확인은 외부를 부르지 않았다. 주소·키·응답은 세지도 남기지도 않는다.
  const attempts = { vietmap: 0, goong: 0, google: 0 }
  const deps = resolverDeps(db, async (action, params) => { attempts.vietmap++; return request(action, params) }, {
    // VietMap은 매장마다 2번(Lee 2026-11-11 "한도 안 넘었는데 왜 비용 걱정" — 공고당 묶음 제한 없음, 하루 한도는 DB가 그대로)
    remainingCalls: 2, reserve: async () => used++ < 2 * Math.max(1, job.targets.length),
  }, goong ? async (...a) => { attempts.goong++; return goong(...a) } : goong,
     google ? async (...a) => { attempts.google++; return google(...a) } : google)
  // 보류함 '못 찾음' 공고를 7일 뒤 다시 확인할 때는 저장된 Google 결과(그때의 '없음')를 다시 쓰지 않고 새로 묻는다(Codex #619).
  const rest = confirmed.length ? { ...job, targets: job.targets.filter((t) => !confirmed.includes(t.address)) } : job
  // 이미 등록된 기존 다중 근무지 공고(사이트 칸 2줄 이상, 부르는 쪽이 keep_site_rows로 표시 — 기존 공고 위치 보완)만 칸 그대로(나누지 않음) — 한 매장이라도 막히면 예전처럼 공고 전체 보류.
  //  새 공고는 사이트 칸이 여러 줄이어도 지점별 독립 공고로 나눈다(「지점별 독립 공고」, 2026-12-16 감사 F5 — 예전에는 줄 수만 보고 새 공고도 한 공고로 묶었다).
  const multiSite = input?.keep_site_rows === true && Array.isArray(input?.addresses) && input.addresses.length >= 2
  // 규칙이 못 찾은 근무지의 지도 후보를 AI가 원문과 견준다(대표 2026-12-24, 모든 수집원). AI 판독기는 수집 실행부(intake-runtime)가 넘긴다
  const text = [input?.source_text, input?.poster_text].filter((x) => typeof x === 'string' && x.trim()).join('\n')
  const pickPlace = input?.place_ai === true && readPlace ? async (t) => (await readPlace({ company: job.company, workplace: job.workplace, ...t, text }))?.pick ?? 0 : undefined
  const found = await resolveAutoLocation(rest, { ...deps, ...(pickPlace ? { pickPlace } : {}), intake: true, parkPin: input?.park_pin === true, withinParkProvince: (address, location, point) => parkWithinProvince(address, location, text, point), holdPerStore: !multiSite, refreshGoogle: input?.recheck === true })
  // 확정 위치가 있는 매장은 원문 순서대로 찾은 매장에 넣는다(대표 = 원문 맨 앞의 찾은 매장).
  const foundAddresses = precheckVerdict(found).findable ? [found.address, ...(found.others ?? []).map((o) => o.address)].filter(Boolean) : []
  const ordered = job.targets.map((t) => t.address).filter((a) => confirmed.includes(a) || foundAddresses.includes(a))
  // 나머지 매장 중 한도·장애(Google·VietMap·Goong)로 확인 못 한 곳이 있으면: 찾은 매장이 없거나 사이트 칸 다중 근무지면 공고 전체를 기존 보류로(Codex #697).
  // 판정은 checkBlocked 한 곳 — 예전에는 Google 한도만 봐서 VietMap·Goong 한도·장애면 그 매장을 '못 찾음'으로 빼고 등록했다.
  //  확정 위치 매장이 있으면(2026-12-14 수집 3단계) 그 매장은 등록하고 한도·장애 매장만 지점별 보류로 넘긴다.
  const blockedRest = !precheckVerdict(found).findable && checkBlocked(found) !== null
  const held = blockedRest && (!confirmed.length || multiSite)
  const result = !confirmed.length || !ordered.length || held ? found
    : confirmed.includes(ordered[0]) ? { kind: 'exact', reason: 'confirmed_memory', source: 'admin_approved', address: ordered[0], others: ordered.slice(1).map((address) => ({ address })) }
    : { ...found, others: ordered.filter((a) => a !== found.address).map((address) => ({ address })) }
  const verdict = confirmed.length && ordered.length && !held ? { findable: true, kind: result.kind, reason: confirmed.includes(ordered[0]) ? 'confirmed_memory' : precheckVerdict(found).reason } : precheckVerdict(result)
  // stores: 원문 매장이 여러 곳이면 위치를 찾은 매장만(첫 매장과 같은 방법으로 매장마다 찾음, Lee 2026-11-11 "모르면 찍지 마").
  //  수집기가 찾은 매장만 근무지 줄로 넣고 첫 번째를 공고 위치로 쓴다. 주소 칸이 있는 소스는 그 칸 그대로.
  //  사이트 칸이 있어도 본문의 다른 근무지가 대상에 들어온다(2026-12-09 #1421 후속, addressReader.readWorkplaces). 수집기가 사이트 칸을 이미 여러 줄로 정한 기존 다중 근무지 공고만 그대로(분할 안 함).
  // 위치 찾기가 매장마다 따로 찾고 찾은 매장만 돌려준다(대표 = 맨 앞 찾은 매장, 나머지 others).
  const stores = verdict.findable && !multiSite && job.targets.length > 1
    ? [...new Set([result.address, ...(result.others ?? []).map((o) => o.address)].filter(Boolean))] : []
  // location: 확인에 쓴 위치 글자(원문에서 읽은 주소 + 지역). 수집기는 이 글자를 공고 위치로 저장한다(주소를 따로 읽지 않음).
  // 찾은 매장이 하나뿐이어도(첫 매장은 못 찾고 다른 매장만 찾음) 그 매장 주소를 공고 위치로 쓴다.
  // 지점별 검색 결과 기록(Lee 2026-12-09): 일부 지점만 찾았으면 못 찾은 지점 주소를 돌려줘 수집기가 원본 이력에 남긴다(조용한 누락 금지). 못 찾은 이유 코드는 trace.reasons 그대로.
  // 한도·장애로 지금 확인 못 한 매장(2026-12-14 수집 3단계 — 매장 수 상한 없음): 찾은 매장은 등록하고 이 매장만 수집기가 지점별로 보류(location-hold)한다. '못 찾음'과 섞지 않는다.
  const deferredStores = !verdict.findable ? []
    : (found.deferredStores ?? (blockedRest ? rest.targets.map((t) => ({ address: t.address, reason: checkBlocked(found), workplaceId: t.workplaceId })) : [])).filter((d) => d.address && !ordered.includes(d.address))
  const unfound = verdict.findable && job.targets.length > 1 ? job.targets.map((t) => t.address).filter((a) => a && !ordered.includes(a) && !deferredStores.some((d) => d.address === a) && !(stores.length ? stores : [result.address]).includes(a)) : []
  // 다른 매장의 근거를 대표 매장에 복사하지 않는다. 관리자 확정은 기존 DB 재사용 경로가 담당한다.
  const points = verdict.findable ? [found, ...(found.others ?? [])].filter(p => validPoint(p) && p.address)
    .map(({ others, ...point }) => point) : []
  // 근무지(대표 2026-12-17 ①): 위치 확인 대상마다 붙인 번호(precheckJob)로 찾은 근무지와 그 확정 좌표를 묶는다 — 결과는 자기 대상의 번호를 달고 온다(resolveAutoLocation),
  //  우리 확정 위치(관리자 확정 기억)로 찾은 매장은 좌표 없이(저장 뒤 DB 기억이 붙임). 주소 글자로 좌표를 고르지 않는다.
  //  공단 위치로 찾았는데 원문 주소에 성이 없으면("KCN Nam Đình Vũ") Google이 답한 그 공단의 성을 붙여 저장한다 — 지역 검색·운영 뒤 성 경계 검사가 같은 성을 본다.
  const withProvince = (a) => {
    const p = points.find((x) => x.address === a && /\(park\)$/.test(x.source ?? ''))
    const province = p && !namesProvince(`${a}, ${job.location}`) ? provinceLabel(p.resolvedAddress ?? '') : ''
    return province ? `${a}, ${province}` : a
  }
  const pointOf = (id) => points.find((p) => p.workplaceId === id) ?? null
  const workplaces = !verdict.findable ? [] : job.targets
    .filter((t) => confirmed.includes(t.address) || points.some((p) => p.workplaceId === t.workplaceId))
    .map((t) => ({ id: t.workplaceId, address: withProvince(t.address), point: pointOf(t.workplaceId) }))
  // 못 찾은 지점마다 자기 판정 근거(사유 코드·따르지 않은 Google 후보) — 받는 곳이 지점별 사람 확인 보류 줄에 남긴다(대표 2026-12-23)
  const evidenceOf = (a) => ({ kind: 'unresolved', evidence: found.unfoundStores?.find((s) => s.address === a)?.evidence ?? (found.kind === 'unresolved' ? found.evidence : '') ?? '' })
  const unfoundStores = unfound.map((a) => ({ address: a, workplaceId: job.targets.find((t) => t.address === a)?.workplaceId, reasons: locationTraceReasons(evidenceOf(a)), google_candidates: locationTraceCandidates(evidenceOf(a)) }))
  return { ...verdict, ...(points.length ? { points: points.map((x) => ({ ...x, address: withProvince(x.address) })) } : {}), ...(workplaces.length ? { workplaces } : {}), location: withProvince(stores.length ? stores[0] : job.location), ...(stores.length ? { stores: stores.map(withProvince) } : {}), ...(deferredStores.length ? { deferred_stores: deferredStores } : {}), ...(unfound.length ? { unfound, unfound_kinds: unfound.map(storeNotFoundKind), unfound_stores: unfoundStores } : {}), ...who,
    trace: { source: locationTraceSource(result, confirmed.length > 0 && ordered.length > 0 && confirmed.includes(ordered[0]) && !held), external_attempts: attempts, reasons: locationTraceReasons(result), google_candidates: locationTraceCandidates(result), ...(locationTracePlace(result) ? { google_place: locationTracePlace(result) } : {}) } }
}

/** 위치를 사업장 기억으로 찾은 공고(Google을 다시 부르지 않음, Lee 2026-11-26)는 자기 검색 결과가 없다 —
 *  같은 회사·같은 사업장 공고가 이미 기록한 Google 장소 번호를 그대로 쓴다(새 Google 검색 없음, 웹사이트 저장 결과도 같은 열쇠). */
async function sameSitePlaceId(db, deps, resolverJob) {
  try {
    const ids = new Set()
    for (const t of resolverJob.targets) {
      if (!t.address) continue
      for (const m of await deps.siteMemory(resolverJob.company, t.address)) if (m.jobId && m.jobId !== resolverJob.id) ids.add(m.jobId)
    }
    if (!ids.size || !db?.from) return null
    const { data, error } = await db.from('local_jobs').select('id,logo_lookup').in('id', [...ids].slice(0, 20))
    if (error || !Array.isArray(data)) return null
    const found = data.map((r) => r?.logo_lookup?.place_id).find((x) => typeof x === 'string' && x)
    return found ?? null
  } catch { return null }
}

/** 관리자 확정 기억표 조회(읽기만). 조회 실패는 '없음'으로 두고 기존 순서(Google부터)로 확인한다 — 등록을 막지 않는다. */
async function hasConfirmedPoint(db, company, addresses) {
  if (!company || !addresses.length || !db?.rpc) return false
  try {
    const { data, error } = await db.rpc('location_memory_point', { p_company: company, p_addresses: addresses })
    return !error && Array.isArray(data) && data.length > 0
  } catch { return false }
}

/** 전화번호 기록으로 소개소 보기(Lee 2026-11-07 5번 B, 읽기만). 조회 실패는 소개소 아님으로 둔다(등록을 막지 않음). */
async function phoneSaysAgency(db, name, input) {
  const phones = phoneKeys(String(input?.source_text ?? '').slice(0, 20000), String(input?.poster_text ?? '').slice(0, 20000)).slice(0, 5)
  if (!phones.length || !db?.from) return false
  try {
    const { data, error } = await db.from('job_company_phones').select('phone, job_companies(core)').in('phone', phones)
    if (error || !Array.isArray(data)) return false
    return agencyByPhone(name, data.map((r) => ({ core: r?.job_companies?.core ?? null })))
  } catch { return false }
}

/** 원문 주소 읽기만(외부 지도 조회 없음). 이미 올라간 공고 다시 수집이 같은 기준으로 위치 글자를 받는다. */
export function readLocationOnly(input) {
  const c = precheckCompany(input || {})
  // locations: 원문의 매장마다 위치 글자(첫 번째 = location, 지도 조회 없음) — 다시 처리가 이 공고가 글의 어느 지점인지 지도 확인 없이 가린다(지점별 독립 공고).
  return { location: precheckLocationText(input || {}, false), locations: precheckLocationTexts(input || {}), company: c.name, agency: c.agency, fee: c.fee,
    // addresses: 사이트 근무지 칸 주소를 읽은 값(받은 순서·개수 그대로, 라벨 꼬리는 병합된 줄만 — 다시 수집 근무지 줄용, #1389 C)
    ...(Array.isArray(input?.addresses) && input.addresses.length ? { addresses: precheckSiteAddresses(input) } : {}),
    workplace_key: c.agency ? readWorkplace(`${input?.source_text ?? ''}\n${input?.poster_text ?? ''}`.slice(0, 40000)) : '' }
}

// 공유 링크는 정해진 Google 지도 경로만 한 번 요청한다. 응답 주소는 읽기만 하고 따라가지 않는다.
export async function expandMapLink(value, request = fetch) {
  if (!/^https:\/\/(?:maps\.app\.goo\.gl\/|goo\.gl\/maps\/)[A-Za-z0-9_-]+(?:\?[^\s]*)?$/.test(value)) return value
  try {
    const res = await request(value.split('?')[0], { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000) })
    if (res.status >= 300 && res.status < 400) return res.headers.get('location') || value
  } catch { /* 읽을 수 없으면 기존 주소 검색 */ }
  return value
}

function resolverDeps(db, request, extra, goong, google) {
  return {
    expandMapLink,
    async withinAdministrativeArea(addresses, point) {
      return withinOriginalProvince(addresses[0], addresses[1] || '', point)
    },
    async cached(key) {
      const name = createHash('sha256').update(key).digest('hex')
      const {data,error} = await db.from('research_artifacts').select('payload').eq('kind','map-r1-query').eq('name',name).maybeSingle()
      if (error) throw new Error('cache_unavailable')
      return data?.payload?.data ?? null
    },
    async cache(key,data) {
      const name = createHash('sha256').update(key).digest('hex')
      const {error} = await db.from('research_artifacts').upsert({kind:'map-r1-query',name,payload:{data},meta:{}},{onConflict:'kind,name'})
      if (error) throw new Error('cache_unavailable')
    },
    // 우리 사업장 위치 기억(Lee 2026-11-26): 같은 회사 + 같은 사업장 확정 좌표. 조회 실패는 '없음' — 기존 순서(Google부터)로 찾는다.
    async siteMemory(company, address) {
      if (!db?.rpc) return []
      const { data, error } = await db.rpc('location_site_memory', { p_company: company, p_address: address })
      return !error && Array.isArray(data) ? data.map((r) => ({ lat: Number(r.lat), lng: Number(r.lng), source: String(r.source || ''), jobId: Number(r.job_id) || null })) : []
    },
    // 다른 회사의 같은 근무지(대표 2026-12-17 설계 3): 위치 원본의 확정 줄만 읽는다(같은 사업장 판정은 resolver의 sameWorkplace). 조회 실패는 '없음'.
    async workplaceMemory(anchor) {
      const text = String(anchor || '').replace(/[%_*,()\\]/g, ' ').trim()
      if (!db?.from || text.length < 3) return []
      const { data, error } = await db.from('job_work_locations').select('lat,lng,raw_address,point_authority,point_evidence')
        .eq('point_kind', 'exact').eq('location_verified', true).in('point_authority', ['source_verified', 'admin_confirmed', 'auto_reuse'])
        .ilike('raw_address', `%${text}%`).limit(50)
      if (error || !Array.isArray(data)) return []
      return data.filter((r) => validPoint({ lat: Number(r.lat), lng: Number(r.lng) })).map((r) => ({ lat: Number(r.lat), lng: Number(r.lng), rawAddress: String(r.raw_address || ''),
        source: r.point_authority === 'admin_confirmed' ? 'admin_approved' : String(r.point_evidence?.source || r.point_authority || '') }))
    },
    request,
    ...(goong ? { goong } : {}),
    ...(google ? { google } : {}),
    ...extra,
  }
}

// 신규 등록과 같은 트랜잭션의 비공개 원본에서만 가져온다. 중복/보완 제출은 대상이 아니다.
// 먼저 점유한 쪽(저장 훅 또는 받는 곳)이 현재 근무지 번호를 연결하고 같은 DB 쓰기 함수를 사용한다.
export function bindIntakePoints(snapshot, raw) {
  if (!raw || (raw.company ?? '') !== (snapshot.company ?? '') || !Array.isArray(raw.points)) return null
  const targets = snapshot.targets?.length ? snapshot.targets : [{ address: snapshot.location }]
  const points = targets.map(t => {
    const p = raw.points.find(x => x?.address === t.address)
    if (!p || !['exact', 'gate'].includes(p.kind) || !validPoint(p) || !p.source || !p.checkedAt || !p.evidence) return null
    return { ...p, intake: true, workLocationId: t.workLocationId ?? null }
  })
  if (!points.length || points.some(p => !p)) return null
  return points.length === 1 ? points[0] : { ...points[0], others: points.slice(1) }
}

async function registeredPoints(db, row) {
  const { data, error } = await db.from('job_ingest_raw')
    .select('company:submitted->>company,points:submitted->_intake_points,job_ingest_log!inner(step,outcome)')
    .eq('job_id', row.job_id).eq('job_ingest_log.step', 'dedup').eq('job_ingest_log.outcome', 'new')
    .like('channel', 'crawler_%').gte('received_at', new Date(Date.now() - 600000).toISOString())
    .limit(1).maybeSingle()
  if (error) throw new Error('intake_points_unavailable')
  return bindIntakePoints(row.snapshot, data)
}

async function runClaimed(db, request, claim, goong = null, google = null, force = false) {
  const lease = randomUUID()
  const rpc = async (name, args) => {
    const { data, error } = await db.rpc(name, args)
    if (error) throw new Error('location_storage_unavailable')
    return data
  }
  const claimed = await claim(rpc, lease)
  const summary = {processed:0,exact:0,representative:0,unresolved:0,apiCalls:0,failed:0,deferred:0}
  for (const row of claimed ?? []) {
    let calls = 0
    try {
      const checked = force ? null : await registeredPoints(db, row)
      const result = checked ?? await resolveAutoLocation(row.snapshot, resolverDeps(db, async (action,params) => { calls++; return request(action,params) }, {
        remainingCalls: Math.max(0,2*Math.max(1,Math.min(5,(row.snapshot?.targets?.length)||1))-row.calls),
        reserve: () => rpc('map_r1_reserve_call',{p_id:row.job_id,p_lease:lease}),
      }, goong, google))
      const saved = await rpc('map_r1_complete',{p_id:row.job_id,p_lease:lease,p_result:result})
      if (!saved) { summary.failed++; continue }
      summary.processed++
      if (result.kind==='exact') summary.exact++
      else if (result.kind==='unresolved') summary.unresolved++
      else summary.representative++
      if (result.failed) summary.failed++
      if (result.deferred) summary.deferred++
    } catch { summary.failed++ }
    finally { summary.apiCalls += calls }
  }
  return summary
}
export function vietmapRequest(key) {
  return async (action, params) => {
    const query = new URLSearchParams({...params,apikey:key, ...(action==='search'?{display_type:'1'}:{})})
    const res = await fetch(`https://maps.vietmap.vn/api/${action}/v4?${query}`,{signal:AbortSignal.timeout(15000)})
    if (!res.ok) throw new Error('upstream_failed') // Never include URLs, keys, addresses or response bodies in logs.
    return res.json()
  }
}

/** 두 번째 지도 자료 Goong(Lee 2026-10-29). 키는 Vercel 환경변수 GOONG_API_KEY에만. 로그에 주소·키·응답을 쓰지 않는다. */
export function goongRequest(key) {
  const paths = { geocode: 'geocode', autocomplete: 'Place/AutoComplete', detail: 'Place/Detail' }
  return async (action, params) => {
    const path = paths[action]
    if (!path) throw new Error('upstream_failed')
    const query = new URLSearchParams({ ...params, ...(action === 'autocomplete' ? { limit: '10' } : {}), api_key: key })
    const res = await fetch(`https://rsapi.goong.io/${path}?${query}`, { signal: AbortSignal.timeout(15000) })
    // 429 = Google 쪽 한도 → 한도 초과로 구분(못 찾음과 다르게 보류, #560)
    if (!res.ok) throw new Error(res.status === 429 ? 'upstream_failed_429' : 'upstream_failed')
    return res.json()
  }
}

/** 외부 API 한 번 부르기 전 월 한도 예약(Lee 2026-11-07). DB(external_api_reserve)가 세고, 한도에 닿거나 DB를 못 물으면 부르지 않는다. */
export function apiReserve(db, api) {
  return async () => {
    const { data, error } = await db.rpc('external_api_reserve', { p_api: api })
    return !error && data === true
  }
}

/** 세 번째 자료 Google Places Text Search(New)(Lee 2026-11-03). 키는 Vercel 환경변수 GOOGLE_PLACES_API_KEY에만. 로그에 주소·키·응답을 쓰지 않는다.
 *  reserve: 월 한도 예약(apiReserve(db,'google_text_search')). 한도에 닿으면 Google을 부르지 않고 실패로 넘긴다(위치는 다음 단계로). */
export function googlePlacesRequest(key, reserve) {
  return async (text) => {
    if (!reserve || !(await reserve())) throw new Error('quota_exhausted')
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST', signal: AbortSignal.timeout(15000),
      // 기존 지도 키는 사이트 주소로 제한돼 있을 수 있어 우리 사이트 주소를 Referer로 보낸다(Lee 2026-11-03 "구글키는 있어").
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, Referer: 'https://viecganban.vn/', 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType' },
      body: JSON.stringify({ textQuery: text, languageCode: 'vi', regionCode: 'VN', pageSize: 10 }),
    })
    // 429 = Google 쪽 한도 → 한도 초과로 구분(못 찾음과 다르게 보류, #560)
    if (!res.ok) throw new Error(res.status === 429 ? 'upstream_failed_429' : 'upstream_failed')
    return res.json()
  }
}

/** 사진 없는 공고의 회사 로고 찾기(Lee 2026-11-07). 위치 확인이 저장한 Google 결과에서 같은 회사 1곳의 장소 번호를 꺼내
 *  웹사이트만 한 번 묻는다(월 한도 google_place_website). 결과는 job_logo_lookup_record 한 곳으로 기록한다.
 *  돌려주는 값: done(이미 기록) / has_logo(브랜드·공고 사진 있음 — 한도 초과로 남았던 공고면 has_logo로 기록) / found / none / excluded / no_place / quota
 *  / retry_later(이 공고만의 일시 오류 — quota로 기록, 6시간 뒤 다시). Google 장애(503)·저장소 오류는 예외로 던진다. */
export async function applyLogoLookup(db, jobId, googleKey, fetchImpl = fetch) {
  const { data: job, error } = await db.from('local_jobs').select('id,company,title,image_url,images,logo_lookup').eq('id', jobId).maybeSingle()
  if (error) throw new Error('logo_storage_unavailable')
  if (!job) return 'missing'
  // 한도 초과(quota)는 영구 결과가 아니다 — 다시 묻는다(Lee 2026-11-09). 그 밖의 결과는 한 번으로 끝.
  if (job.logo_lookup && job.logo_lookup.result !== 'quota') return 'done'
  const { data: brandRows, error: be } = await db.from('job_brands').select('id,name,slug,category,domain,logo_url,initial,color,active,featured').eq('active', true)
  const { data: aliasRows, error: ae } = await db.from('job_brand_aliases').select('brand_id,alias,is_primary').eq('active', true)
  if (be || ae) throw new Error('logo_storage_unavailable')
  const images = Array.isArray(job.images) ? job.images.map((x) => (typeof x === 'string' ? x : x?.url ?? x?.path ?? '')).filter(Boolean) : []
  const record = async (result, domain = null, placeId = null) => {
    const { data, error: re } = await db.rpc('job_logo_lookup_record', { p_job: jobId, p_result: result, p_domain: domain, p_place_id: placeId })
    if (re) throw new Error('logo_record_failed')
    return data
  }
  if (!needsLogoLookup({ company: job.company ?? '', title: job.title ?? '', imageUrl: job.image_url ?? undefined, images }, assembleBrands(brandRows ?? [], aliasRows ?? []))) {
    // 한도 초과로 남았던 공고가 그사이 사진·브랜드 로고를 갖게 됐으면 has_logo로 끝내 다시 시도 목록에서 뺀다(Codex #619 P2).
    if (job.logo_lookup?.result === 'quota') await record('has_logo', null, job.logo_lookup.place_id ?? null)
    return 'has_logo'
  }
  const { data: st, error: se } = await db.from('map_r1_location_jobs').select('snapshot,intake:provider_result->intake').eq('job_id', jobId).maybeSingle()
  if (se) throw new Error('logo_storage_unavailable')
  const snap = st?.snapshot ?? {}
  const resolverJob = { id: jobId, intake: st?.intake === true, company: String(snap.company ?? job.company ?? ''), location: String(snap.location ?? ''),
    targets: (Array.isArray(snap.targets) ? snap.targets : []).map((t) => ({ address: String(t?.address ?? ''), workLocationId: null })) }
  const deps = resolverDeps(db, null, {}, null, null)
  // 한도 초과로 남았던 공고는 그때 확인한 장소 번호를 그대로 쓴다(저장된 검색 결과가 없어도 다시 시도, Codex #619 P2).
  const recorded = job.logo_lookup?.result === 'quota' && typeof job.logo_lookup?.place_id === 'string' && job.logo_lookup.place_id ? job.logo_lookup.place_id : null
  const placeId = recorded ?? await cachedGooglePlaceId(resolverJob, (k) => deps.cached(k), (a, p) => deps.withinAdministrativeArea(a, p))
    ?? await sameSitePlaceId(db, deps, resolverJob)
  if (!placeId) return record('no_place')
  const cacheKey = JSON.stringify(['place-website-v1', placeId])
  let site = await deps.cached(cacheKey)
  // Google이 없다고 확인한 장소 번호는 다시 묻지 않는다(같은 장소 번호를 쓰는 다른 공고도). 공고·위치는 그대로, 로고만 '장소 없음'.
  if (site?.placeNotFound) return record('no_place', null, placeId)
  if (site === null) {
    if (!googleKey || !(await apiReserve(db, 'google_place_website')())) return record('quota', null, placeId)
    // 이 공고만의 일시 오류(연결 끊김·Google 서버 오류)는 '다시 시도'로 두고 시각만 새로 적는다 → 다시 시도 줄 맨 뒤(Codex #619).
    const later = async () => { await record('quota', null, placeId); return 'retry_later' }
    let res
    try {
      res = await fetchImpl(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
        signal: AbortSignal.timeout(15000),
        headers: { 'X-Goog-Api-Key': googleKey, Referer: 'https://viecganban.vn/', 'X-Goog-FieldMask': 'websiteUri' },
      })
    } catch { return later() }
    if (res.status === 429) return record('quota', null, placeId) // Google 쪽 한도 — 나중에 다시
    if (res.status === 503) throw new Error('upstream_unavailable') // Google이 서비스 장애라고 응답 — 다시 시도 묶음 멈춤
    if (res.status === 404) {
      const body = await res.json().catch(() => null)
      if (body?.error?.status === 'NOT_FOUND') { // Google이 이 장소 번호가 없다고 확인 — 무효 확정
        await deps.cache(cacheKey, { websiteUri: null, placeNotFound: true })
        return record('no_place', null, placeId)
      }
    }
    if (!res.ok) return later()
    site = { websiteUri: (await res.json())?.websiteUri ?? null }
    await deps.cache(cacheKey, site)
  }
  const domain = websiteDomain(site?.websiteUri)
  if (!domain) return record('none', null, placeId)
  // 사이트 아이콘이 없는 도메인(기본 지구본 그림)은 로고로 쓰지 않는다.
  const icon = await fetchImpl(`https://www.google.com/s2/favicons?sz=128&domain=${encodeURIComponent(domain)}`, { signal: AbortSignal.timeout(10000) }).catch(() => null)
  if (!icon || icon.status !== 200) return record('none', null, placeId)
  return record('found', domain, placeId)
}

/** 로고 찾기 한도 초과(quota) 공고 다시 시도(Lee 2026-11-09 "재시도 가능 상태로"). 마지막 시도 6시간 지난 것만, 한 번에 최대 limit건.
 *  같은 applyLogoLookup·같은 월 한도(google_place_website)를 쓴다. 한도가 아직이면 첫 건에서 멈춘다.
 *  오래 기다린 것부터(마지막 시도 시각 순) — 일시 오류로 미룬 공고는 줄 뒤로 가서 다른 공고를 막지 않는다(Codex #619).
 *  끝없이 다시 시도하지 않게, 등록 뒤 LOGO_RETRY_MAX_DAYS 안의 공고만 다시 시도한다(위치 보류함 한도 초과 기한과 같은 14일,
 *  crawler/ingest_gateway.py HOLD_MAX_DAYS). 그 뒤엔 quota로 남아 업종 사진을 그대로 쓴다. */
export const LOGO_RETRY_HOURS = 6
export const LOGO_RETRY_MAX_DAYS = 14
export async function retryQuotaLogos(db, googleKey, limit = 10, now = new Date(), fetchImpl = fetch) {
  const before = new Date(now.getTime() - LOGO_RETRY_HOURS * 3600000).toISOString()
  const since = new Date(now.getTime() - LOGO_RETRY_MAX_DAYS * 86400000).toISOString()
  const { data, error } = await db.from('local_jobs').select('id').eq('logo_lookup->>result', 'quota').lt('logo_lookup->>checked_at', before)
    .gte('created_at', since).order('logo_lookup->>checked_at').limit(Math.min(Math.max(1, limit | 0), 20))
  if (error) throw new Error('logo_storage_unavailable')
  const out = { tried: 0, quota: 0, later: 0, other: 0 }
  for (const { id } of data ?? []) {
    out.tried++
    const r = await applyLogoLookup(db, id, googleKey, fetchImpl)
    if (r === 'quota') { out.quota++; break } // 한도 초과는 모든 공고에 같음 — 멈춤
    if (r === 'retry_later') { out.later++; continue } // 이 공고만의 오류 — 다음 공고로
    out.other++
  }
  return out
}
