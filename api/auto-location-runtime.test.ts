import assert from 'node:assert/strict'
import { canonicalVerdictKind } from './_lib/auto-location-runtime.mjs'

assert.equal(canonicalVerdictKind({source_points:[],provider_result:{kind:'exact',lat:21,lng:106}}),null)
assert.equal(canonicalVerdictKind({source_points:[],provider_result:{kind:'unresolved'}}),'unresolved')
assert.equal(canonicalVerdictKind({source_points:[{kind:'area',lat:21,lng:106}],provider_result:{kind:'unresolved'}}),'area')
assert.equal(canonicalVerdictKind({source_points:[{kind:'exact',lat:null,lng:null}]}),null)
console.log('canonical location verdict: source-derived points only, provider failure retained')
const {missingVerifiedCoordinate}=await import('./_lib/admin-location-review.js')
assert.equal(missingVerifiedCoordinate({active:true,admin_hidden:false,company:'Any employer',location:'TP. Bắc Ninh'},[{raw_address:'TP. Bắc Ninh',lat:21.18608,lng:106.07632,location_verified:false}],[]),true,'administrative approximation remains in existing confirmation queue')

// Lee 2026-10-28: 원문에 성 이름뿐(no_info)이어도 위치 판정은 공고를 지우지 않는다.
{
  const { applyLocationVerdict } = await import('./_lib/auto-location-runtime.mjs')
  const rpcCalls: string[] = []
  const rows: Record<string, unknown> = {
    local_jobs: { location: 'Bắc Ninh', source_text: 'Bắc Ninh' },
    map_r1_location_jobs: { state: 'done', failures: 0, calls: 1, source_points: [], provider_result: { kind: 'unresolved' } },
  }
  const chain = (table: string) => {
    const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      then: (ok: any) => ok({ data: table === 'job_work_locations' ? [{ raw_address: 'Bắc Ninh', industrial_park: null }] : [], error: null }) }
    return q
  }
  const db = { from: chain, rpc: async (name: string) => { rpcCalls.push(name); return { data: name === 'map_r1_has_exact' ? false : null, error: null } } }
  const verdict = await applyLocationVerdict(db, 4982)
  assert.equal(verdict, 'no_info', 'province-only source is still classified as no_info')
  assert.ok(!rpcCalls.includes('map_r1_delete_no_info'), 'no_info must not delete the job')
  console.log('location verdict: no_info keeps the job (no delete)')
}

// Lee 2026-11-09·11-10: 관리자 확정 위치(같은 회사 + 같은 주소)가 있으면 Google·지도에 묻지 않고 찾음으로 본다. 조회 실패·없음은 기존 순서.
{
  const { precheckLocation } = await import('./_lib/auto-location-runtime.mjs')
  const input = { company: 'Công ty TNHH Alpha', location: 'Bắc Ninh', addresses: ['Lô A1 KCN Quế Võ, Bắc Ninh'], source_text: 'Tuyển công nhân' }
  const calls: string[] = []
  const request = async (action: string) => { calls.push(action); return null }
  const google = async () => { calls.push('google'); return null }
  const memoryDb = (result: any) => ({
    rpc: async (name: string, args: any) => { calls.push('rpc:' + name); if (name === 'location_memory_point') { assert.deepEqual(args, { p_company: 'Công ty TNHH Alpha', p_addresses: ['Lô A1 KCN Quế Võ, Bắc Ninh'] }); return result } return { data: null, error: null } },
    from: () => { const q: any = { select: () => q, eq: () => q, in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) }; return q },
  })
  const hit = await precheckLocation(memoryDb({ data: [{ candidate_id: 1 }], error: null }), request, input, null, google)
  assert.equal(hit.findable, true); assert.equal(hit.reason, 'confirmed_memory'); assert.equal(hit.kind, 'exact')
  assert.deepEqual(calls.filter((c) => !c.startsWith('rpc:')), [], 'confirmed memory → no map/Google call')
  for (const result of [{ data: [], error: null }, { data: null, error: { message: 'x' } }]) {
    calls.length = 0
    const miss = await precheckLocation(memoryDb(result), request, input, null, google).catch(() => ({ reason: 'resolver_ran' }))
    assert.notEqual(miss.reason, 'confirmed_memory', 'no memory / lookup error → existing order')
    assert.ok(calls.some((c) => !c.startsWith('rpc:')) || miss.reason === 'resolver_ran', 'existing resolver still runs')
  }
  console.log('precheck: confirmed memory skips Google, miss/error keeps existing order')
}

// Codex #697: 매장 여러 곳 — 확정 위치는 매장마다 맞춰 본다. 두 번째 매장만 확정이고 첫 매장을 못 찾으면 두 번째 매장이 공고 위치(못 찾은 첫 매장은 안 넣음)
{
  const { precheckLocation } = await import('./_lib/auto-location-runtime.mjs')
  const src = 'KRIK TUYỂN DỤNG\nĐịa chỉ: 152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh\n148 Trần Phú - Từ Sơn - Bắc Ninh\nLiên hệ 0886530131'
  const db = {
    rpc: async (name: string, args: any) => name === 'location_memory_point' ? { data: String(args.p_addresses[0]).startsWith('148') ? [{ candidate_id: 1 }] : [], error: null } : { data: null, error: null },
    from: () => { const q: any = { select: () => q, eq: () => q, in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) }; return q },
  }
  const r = await precheckLocation(db, async () => null, { company: 'KRIK', location: 'Bắc Ninh', source_text: src }, null, async () => ({ places: [] }))
  assert.equal(r.findable, true, 'confirmed second store makes the posting findable')
  assert.ok(String(r.location).startsWith('148 Trần Phú'), 'location = confirmed store, not the unfound first: ' + r.location)
  assert.ok(!r.stores || r.stores.length === 1, 'only the one found store')
  // 확정 매장 + 다른 매장 한도·장애(2026-12-14 수집 3단계, Codex #697 '공고 전체 보류'를 바꿈): 확정 매장은 등록하고 막힌 매장만 지점별 보류(deferred_stores, 사유 그대로)
  const db2 = { ...db, rpc: async (name: string, args: any) => name === 'location_memory_point' ? { data: String(args.p_addresses[0]).startsWith('152') ? [{ candidate_id: 1 }] : [], error: null } : { data: null, error: null } }
  const held = (v: any, reason: string, label: string) => {
    assert.equal(v.findable, true, label + ': ' + JSON.stringify(v.trace)); assert.ok(String(v.location).startsWith('152 Trần Hưng Đạo'), label + ' location = confirmed store')
    assert.equal(v.deferred_stores?.length, 1, label + ' ' + JSON.stringify(v.deferred_stores)); assert.ok(v.deferred_stores[0].address.startsWith('148 Trần Phú')); assert.equal(v.deferred_stores[0].reason, reason, label)
    assert.ok(!v.unfound, label + ': 막힌 매장은 못 찾음이 아님')
  }
  held(await precheckLocation(db2, async () => null, { company: 'KRIK', location: 'Bắc Ninh', source_text: src }, null, async () => { throw new Error('quota_exhausted') }), 'google_quota', 'Google quota')
  held(await precheckLocation(db2, async () => { throw new Error('upstream_failed_500') }, { company: 'KRIK', location: 'Bắc Ninh', source_text: src }, null, async () => ({ places: [] })), 'provider_failed', 'VietMap outage')
  held(await precheckLocation(db2, async () => null, { company: 'KRIK', location: 'Bắc Ninh', source_text: src }, async () => { throw new Error('quota_exhausted') }, async () => ({ places: [] })), 'provider_quota', 'Goong quota')
  // 이미 등록된 기존 다중 근무지 공고(사이트 칸 2줄 이상, 기존 공고 위치 보완이 keep_site_rows로 표시)는 나누지 않으므로 예전처럼 공고 전체 보류
  const siteRows = { company: 'KRIK', location: 'Bắc Ninh', addresses: ['152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh', '148 Trần Phú - Từ Sơn - Bắc Ninh'], label_merged: [false, false], source_text: src }
  const ms = await precheckLocation(db2, async () => null, { ...siteRows, keep_site_rows: true }, null, async () => { throw new Error('quota_exhausted') })
  assert.equal(ms.findable, false, 'existing multi-site rows: whole posting held'); assert.equal(ms.reason, 'google_quota')
  // 새 공고는 사이트 칸이 여러 줄이어도 지점별 독립 공고(2026-12-16 감사 F5): 확정 매장은 등록 대상, 한도 매장만 지점별 보류
  held(await precheckLocation(db2, async () => null, siteRows, null, async () => { throw new Error('quota_exhausted') }), 'google_quota', 'new multi-site rows')
  console.log('precheck: confirmed memory per store passed')
}

// 지도 정상화 W3a: 저장된 지도 처리 결과가 Google·Goong 장애·한도 근거를 가지면 주소가 있어도 our_miss(비공개·저녁 목록)로 보내지 않고 보류 — 정상 '결과 없음'은 그대로 our_miss
{
  const { applyLocationVerdict } = await import('./_lib/auto-location-runtime.mjs')
  const run = async (provider_result: unknown, st: Record<string, unknown> = {}) => {
    const rpcCalls: string[] = []
    const rows: Record<string, unknown> = {
      local_jobs: { location: 'Khu phố Mao Yên, Bắc Ninh', source_text: 'Địa chỉ: Khu phố Mao Yên, Bắc Ninh' },
      map_r1_location_jobs: { state: 'done', failures: 0, calls: 1, source_points: [], provider_result, ...st },
    }
    const chain = (table: string) => {
      const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        then: (ok: any) => ok({ data: table === 'job_work_locations' ? [{ raw_address: 'Khu phố Mao Yên, Bắc Ninh', industrial_park: null }] : [], error: null }) }
      return q
    }
    const db = { from: chain, rpc: async (name: string) => { rpcCalls.push(name); return { data: name === 'map_r1_has_exact' ? false : null, error: null } } }
    return { verdict: await applyLocationVerdict(db, 4983), rpcCalls }
  }
  const miss = await run({ kind: 'unresolved', evidence: 'google:no_verified_match\nvietmap:no_verified_match' })
  assert.equal(miss.verdict, 'our_miss', 'normal not-found keeps the existing our_miss path'); assert.ok(miss.rpcCalls.includes('map_r1_mark_unlocated'))
  for (const evidence of ['google:provider_failed\nvietmap:no_verified_match', 'google:quota', 'goong:quota', 'vietmap:provider_failed']) {
    const r = await run({ kind: 'unresolved', evidence })
    assert.equal(r.verdict, 'pending', `${evidence.split('\n')[0]} → pending`); assert.ok(!r.rpcCalls.includes('map_r1_mark_unlocated'), 'outage/quota is never hidden as our_miss')
  }
  const failedTwice = await run({ kind: 'unresolved', evidence: 'google:provider_failed' }, { state: 'failed', failures: 2, calls: 2 })
  assert.equal(failedTwice.verdict, 'pending', 'repeated outage stays pending')
  console.log('location verdict: W3a provider outage/quota → pending, normal miss → our_miss')
}

// 지도 정상화 W4·W6 마무리(Lee 2026-11-25): 원문 주소 읽기(지도 조회 없음)가 매장마다 위치 글자도 돌려준다 — 다시 처리가 이 공고가 글의
// 어느 지점인지 지도 확인 없이 가린다(지점별 독립 공고). 운영 #5992 KRIK 두 매장 모양.
{
  const { readLocationOnly } = await import('./_lib/auto-location-runtime.mjs')
  const r = readLocationOnly({ source_text: 'KRIK TUYỂN DỤNG NHÂN VIÊN BÁN HÀNG PARTTIME\n📍 Cơ sở 1: 152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh\n📍 Cơ sở 2: 148 Trần Phú, Từ Sơn, Bắc Ninh', location: '' })
  assert.equal(r.location, '152 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh', 'first store stays the location text')
  assert.deepEqual(r.locations, ['152 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh', '148 Trần Phú, Từ Sơn, Bắc Ninh'], 'every store from the source, no map lookup')
  console.log('read address: store list for branch identity (5992 form)')
}

// Lee 2026-11-27 #1086 운영 실증: 위치 확인 응답의 trace — 근거 종류와 외부 호출 시도 횟수(주소·키·응답 없음). 수집 실행 로그 한 줄의 원천.
{
  const { precheckLocation, locationTraceSource } = await import('./_lib/auto-location-runtime.mjs')
  const input = { company: 'Công ty TNHH Alpha', location: 'Bắc Ninh', addresses: ['Lô A1 KCN Quế Võ, Bắc Ninh'], source_text: 'Tuyển công nhân' }
  const mk = (rows: any[], memoryPoint: any[] = []) => {
    const calls: string[] = []
    const db: any = {
      rpc: async (name: string) => { calls.push('rpc:' + name); return name === 'location_site_memory' ? { data: rows, error: null } : name === 'location_memory_point' ? { data: memoryPoint, error: null } : { data: null, error: null } },
      from: () => { const q: any = { select: () => q, eq: () => q, in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) }; return q },
    }
    return { db, calls }
  }
  // ① 관리자 확정 기억 → 근거 confirmed_memory, 외부 시도 0
  { const { db } = mk([], [{ candidate_id: 1 }]); const ext: string[] = []
    const r = await precheckLocation(db, async (a: string) => { ext.push(a); return null }, input, null, async () => { ext.push('google'); return null })
    assert.equal(r.trace.source, 'confirmed_memory'); assert.deepEqual(r.trace.external_attempts, { vietmap: 0, goong: 0, google: 0 }); assert.deepEqual(ext, []) }
  // ② 같은 사업장 기억(#1086) → 근거 site_memory, 외부 시도 0(Google·VietMap·Goong 모두 안 불림)
  { const { db } = mk([{ lat: 21.12, lng: 106.18, source: 'Google', work_location_id: 5, job_id: 9 }]); const ext: string[] = []
    const r = await precheckLocation(db, async (a: string) => { ext.push(a); return null }, input, async () => { ext.push('goong'); return null }, async () => { ext.push('google'); return null })
    assert.equal(r.findable, true, JSON.stringify(r)); assert.equal(r.trace.source, 'site_memory', JSON.stringify(r.trace))
    assert.deepEqual(r.trace.external_attempts, { vietmap: 0, goong: 0, google: 0 }); assert.deepEqual(ext, [], '기억을 쓰면 외부를 부르지 않음') }
  // ②-2 기억된 좌표가 이 주소와 다른 공단 경계 안이면 쓰지 않는다(대표 2026-12-23, 점은 실제 ADTEK — Quế Võ III 안). 관리자 확정은 그대로.
  for (const [address, from, want] of [['KCN Tiên Sơn, Bắc Ninh', 'Google', 'none'], ['KCN Quế Võ 3, Bắc Ninh', 'Google', 'site_memory'], ['KCN Tiên Sơn, Bắc Ninh', 'admin_approved', 'confirmed_memory']]) {
    const { db } = mk([{ lat: 21.151771, lng: 106.178016, source: from, work_location_id: 5, job_id: 9 }])
    const r = await precheckLocation(db, async () => null, { ...input, addresses: [address] }, null, async () => ({ places: [] }))
    assert.equal(r.trace.source === 'site_memory' && from === 'admin_approved' ? 'confirmed_memory' : r.trace.source, want, `${address} ${from}: ${JSON.stringify(r.trace)}`) }
  // ③ 기억이 없으면 기존 순서로 외부를 부르고 시도 횟수가 남는다(Google부터)
  { const { db } = mk([]); const ext: string[] = []
    const r = await precheckLocation(db, async (a: string) => { ext.push(a); return null }, input, null, async () => { ext.push('google'); return null }).catch(() => ({ trace: null }))
    assert.ok(ext.includes('google'), '기억 없음 → Google을 부름'); if (r.trace) assert.ok(r.trace.external_attempts.google >= 1, JSON.stringify(r.trace)) }
  // 근거 분류: 주소·키·응답 없이 한 단어
  assert.equal(locationTraceSource({ source: 'Google (site memory)', kind: 'exact' }), 'site_memory')
  assert.equal(locationTraceSource({ source: 'VietMap abc', kind: 'exact' }), 'vietmap')
  assert.equal(locationTraceSource({ source: 'admin_approved', kind: 'exact' }), 'confirmed_memory')
  assert.equal(locationTraceSource({ kind: 'unresolved' }), 'none')
  // 못 찾은 이유 코드만(주소·회사 걸러 냄) — 'none + 시도 0'이 결과 재사용인지 단계 건너뜀인지 가르는 근거
  const { locationTraceReasons, locationTracePlace } = await import('./_lib/auto-location-runtime.mjs')
  assert.deepEqual(locationTracePlace({ kind: 'exact', source: 'Google p1 (company)', evidence: '[Tự động] Tìm theo tên công ty trên Google: Foster Electric\nĐịa chỉ Google: KCN Quế Võ, Bắc Ninh\nĐịa chỉ trong tin: X' }), { name: 'Foster Electric', address: 'KCN Quế Võ, Bắc Ninh' }, 'Google 채택 장소의 공개 이름·주소만')
  assert.equal(locationTracePlace({ kind: 'exact', source: 'VietMap x', evidence: 'Địa chỉ Google: a' }), null, 'Google 출처가 아니면 없음')
  assert.deepEqual(locationTracePlace({ kind: 'unresolved', evidence: 'Tìm theo tên công ty trên Google: Foster Electric\nĐịa chỉ Google: KCN Quế Võ, Bắc Ninh\nadministrative_boundary:mismatch' }), { name: 'Foster Electric', address: 'KCN Quế Võ, Bắc Ninh' }, '원래 성 밖이라 따르지 않은 Google 장소도 공개 이름·주소를 남김')
  assert.equal(locationTracePlace({ kind: 'unresolved', evidence: 'stores:none_found' }), null, 'Google 장소가 없으면 없음')
  // 원래 성 밖이라 따르지 않은 자리의 좌표(대표 2026-12-21 #1681 3단계 — 성 경계 원인 확인용)
  assert.deepEqual(locationTracePlace({ kind: 'unresolved', evidence: 'Tìm theo tên công ty trên Google: OK Mokchang\nĐịa chỉ Google: Phố X, Hà Nội\nadministrative_boundary:mismatch\nadministrative_boundary:point 21.0285,105.8542' }),
    { name: 'OK Mokchang', address: 'Phố X, Hà Nội', lat: 21.0285, lng: 105.8542 }, '따르지 않은 장소의 이름·주소·좌표')
  assert.deepEqual(locationTracePlace({ kind: 'exact', source: 'Google p1', evidence: 'trên Google: A\nĐịa chỉ Google: B\nadministrative_boundary:point 1,2' }), { name: 'A', address: 'B' }, '채택된 장소에는 따르지 않은 좌표를 붙이지 않음')
  assert.deepEqual(locationTraceReasons({ kind: 'unresolved', evidence: 'vietmap:no_verified_match\ngoong:no_verified_match\ngoogle:not_configured\ngoogle:no_verified_match' }), ['vietmap:no_verified_match', 'goong:no_verified_match', 'google:not_configured', 'google:no_verified_match'])
  assert.deepEqual(locationTraceReasons({ kind: 'unresolved', evidence: 'Số 1 Lô A, KCN X, Bắc Ninh\nCông ty ABC\nquery k=1 (주소창 글자)\ngoogle:quota' }), ['google:quota'], '주소·회사·주소창은 걸러 내고 코드만')
  assert.deepEqual(locationTraceReasons({ kind: 'exact', source: 'Google' }), [], '찾은 경우는 이유 없음')
  assert.deepEqual(locationTraceReasons({ kind: 'unresolved' }), [])
  const { locationTraceCandidates } = await import('./_lib/auto-location-runtime.mjs')
  assert.deepEqual(locationTraceCandidates({ kind: 'unresolved', evidence: 'google:park_mismatch\ngoogle:candidates Foo Co | 1 Road, Park X ; Foo 2 | 2 Road' }), ['Foo Co | 1 Road, Park X', 'Foo 2 | 2 Road'], '따르지 않은 Google 후보의 이름·주소')
  assert.deepEqual(locationTraceCandidates({ kind: 'unresolved', evidence: 'google:no_core_name' }), [])
  assert.deepEqual(locationTraceCandidates({ kind: 'exact', evidence: 'google:candidates A | B' }), [])
  console.log('precheck trace: confirmed_memory·site_memory는 외부 시도 0, 기억 없으면 Google 시도 기록, 근거는 한 단어, 못 찾은 이유는 코드만')
}

// 2026-11-30 Foster Electric 운영 입력(vieclam24h 합쳐진 근무구역): 서버 원래 성 판정(El Gaucho "cũ" 규칙)은 그대로 — 꼬리가 남은 주소는 성 밖(Lạng Sơn), 꼬리를 뗀 같은 주소는 통과.
// 꼬리는 서버 주소 읽기 한 곳(addressReader.readSiteAddresses)이 뗀다 — 수집기는 원문 줄을 보내고 응답 addresses를 근무지 줄에 쓴다(#1389 C).
{
  const { precheckLocation } = await import('./_lib/auto-location-runtime.mjs')
  const db: any = { rpc: async () => ({ data: null, error: null }), from: () => { const q: any = { select: () => q, eq: () => q, in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) }; return q } }
  const google = async () => ({ places: [{ id: 'p1', displayName: { text: 'Foster Electric' }, formattedAddress: 'Số 01, đường số 11, KCN đô thị và dịch vụ VSIP Bắc Ninh, Từ Sơn, Bắc Ninh', location: { latitude: 21.1163, longitude: 105.9692 }, types: ['establishment'], primaryType: 'establishment' }] })
  const core = 'Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh'
  const ask = (address: string) => precheckLocation(db, async () => null, { company: 'Công Ty TNHH Điện Tử Foster (Bắc Ninh)', location: 'Bắc Ninh,Hà Nội,Lạng Sơn, +1', addresses: [address], source_text: '' } as any, null, google as any)
  assert.equal((await ask(core)).findable, true, 'core address (label tail removed) is inside Bắc Ninh')
  assert.equal((await ask(`${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`)).findable, false, 'unchanged rule: a lone "cũ" old province decides, so the tailed address is outside')
  // 보류함에 꼬리가 남은 합친 줄 하나(수집기 표시 label_merged): 서버가 읽어 통과하고, 읽은 주소를 돌려준다. 표시 없는 따로 된 줄은 그대로(성 밖)
  const lines = ['Địa điểm làm việc', `Bắc Ninh:${core}, Xã Bắc Lũng (Huyện Lục Nam, Bắc Giang cũ)`, `Lạng Sơn:${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`].join('\n')
  const held = await precheckLocation(db, async () => null, { company: 'Công Ty TNHH Điện Tử Foster (Bắc Ninh)', location: 'Bắc Ninh,Hà Nội,Lạng Sơn, +1', addresses: [`${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`], label_merged: [true], source_text: lines } as any, null, google as any)
  assert.equal(held.findable, true, 'tailed held row is read by the server address reader')
  assert.deepEqual(held.addresses, [core], 'precheck returns the read site addresses')
  const apart = await precheckLocation(db, async () => null, { company: 'Công Ty TNHH Điện Tử Foster (Bắc Ninh)', location: 'Bắc Ninh,Hà Nội,Lạng Sơn, +1', addresses: [`${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`], label_merged: [false], source_text: lines } as any, null, google as any)
  assert.equal(apart.findable, false, 'a row without the merged mark keeps its label even if the source has same-core lines')
  const { readLocationOnly } = await import('./_lib/auto-location-runtime.mjs')
  assert.deepEqual(readLocationOnly({ addresses: [`${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`, `${core}, Xã Bắc Lũng (Huyện Lục Nam, Bắc Giang cũ)`], label_merged: [true, true], source_text: '', location: '' }).addresses, [core, core], 'read-only mode reads merged member lines')
  assert.deepEqual(readLocationOnly({ addresses: [`${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`], source_text: '', location: '' }).addresses, [`${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`], 'no merged mark → unchanged')
  assert.equal(readLocationOnly({ source_text: 'x', location: '' }).addresses, undefined, 'no addresses field without site addresses')
  console.log('precheck: merged label-variant address passes once the other region tail is removed')
}

// 2026-12-09 #1421 후속 — 종단간(주소 추출 → 지점 분리 → 검색어 → 지도 검색 → 위치 판정): 실제 Muaban 원문(addressWorkplaces.cases.json)을 사이트 지역 칸과 함께 넣는다.
// 기대값은 원문과 확정 규정(지점별 독립 공고·찾은 지점만 등록)에서 정한다. Google은 가짜(검색어 기록 + 찾을 지점만 장소를 돌려줌), 지도 열쇠·실제 호출 없음.
{
  const { precheckLocation } = await import('./_lib/auto-location-runtime.mjs')
  const fsModule = 'node:fs'
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, enc: string) => string }
  const cases = JSON.parse(readFileSync(new URL('../src/lib/addressWorkplaces.cases.json', import.meta.url), 'utf8')) as { name: string; company: string; location: string; site_address: string; source_text: string; workplaces: string[] }[]
  const db: any = {
    rpc: async () => ({ data: [], error: null }),
    from: () => { const q: any = { select: () => q, eq: () => q, in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) }; return q },
  }
  const jolli = cases.find((c) => c.name.includes('jollibee'))!
  const run = async (c: typeof jolli, findable: (query: string) => boolean) => {
    const queries: string[] = []
    let n = 0
    const google = async (text: string) => {
      queries.push(text)
      if (!findable(text)) return { places: [] }
      n++
      return { places: [{ id: `g${n}`, displayName: { text: 'Jollibee' }, formattedAddress: `${text.split(', ').slice(1).join(', ')}, Bắc Ninh, Việt Nam`, location: { latitude: 21.186 + n / 1000, longitude: 106.07 + n / 1000 } }] }
    }
    const input = { company: 'JOLLIBEE', location: c.location, addresses: [c.site_address], label_merged: [false], source_text: c.source_text }
    return { verdict: await precheckLocation(db, async () => null, input, null, google), queries }
  }
  // 4곳 모두 지도에서 찾음 → 4곳 모두 개별 검색어로 판정되고 지점별 공고 4개(stores 4)
  const all = await run(jolli, () => true)
  const wanted = jolli.workplaces
  for (const w of wanted) assert.ok(all.queries.some((q) => q.startsWith(`JOLLIBEE, ${w}`)), `검색어에 ${w} 지점이 반영: ${JSON.stringify(all.queries)}`)
  assert.ok(!all.queries.some((q) => /^JOLLIBEE, TP\. Bắc Ninh, Bắc Ninh$/.test(q)), '시·성 지역 칸은 근무지 검색어가 아님')
  assert.equal(all.verdict.findable, true); assert.equal(all.verdict.stores?.length, 4, JSON.stringify(all.verdict.stores))
  assert.deepEqual(all.verdict.stores.map((s: string) => s.split(', ').slice(0, 2).join(', ')), wanted)
  assert.equal(all.verdict.location, all.verdict.stores[0]); assert.ok(!all.verdict.deferred_stores)
  // 2026-12-17 ① 근무지 번호: 위치 확인 대상마다 번호(w1~w4)를 붙이고, 지점마다 그 번호로 자기 확정 좌표를 묶어 돌려준다(주소 글자 대조 없음)
  assert.deepEqual(all.verdict.workplaces.map((w: any) => w.id), ['w1', 'w2', 'w3', 'w4'])
  assert.ok(all.verdict.workplaces.every((w: any) => w.point && w.point.workplaceId === w.id), '좌표마다 자기 근무지 번호')
  assert.equal(new Set(all.verdict.workplaces.map((w: any) => `${w.point.lat},${w.point.lng}`)).size, 4, '지점마다 다른 좌표')
  // 일부(쇼핑몰 지점)만 못 찾음 → 위치 절대 원칙: 찾은 3곳만 지점 공고, 못 찾은 지점은 넣지 않는다
  const part = await run(jolli, (q) => !q.includes('Trung tâm thương mại'))
  assert.equal(part.verdict.findable, true); assert.equal(part.verdict.stores?.length, 3, JSON.stringify(part.verdict.stores))
  assert.ok(!part.verdict.stores.some((s: string) => s.includes('Trung tâm thương mại')))
  assert.equal(part.verdict.workplaces.length, 3, '못 찾은 지점은 근무지 목록에 없음(번호는 원래 대상 번호 그대로)')
  assert.ok(part.verdict.workplaces.every((w: any) => w.point?.workplaceId === w.id))
  // 못 찾은 지점은 조용히 사라지지 않는다 — 응답이 그 지점 주소를 알려 주고 수집기가 원본 이력에 남긴다(2026-12-09)
  assert.equal(part.verdict.unfound?.length, 1, JSON.stringify(part.verdict.unfound)); assert.ok(part.verdict.unfound[0].includes('Trung tâm thương mại'))
  assert.ok(!all.verdict.unfound, '모두 찾으면 못 찾은 지점 없음')
  assert.deepEqual(part.verdict.unfound_kinds?.length, 1); assert.ok(['conflicting_provinces', 'no_street_address', 'not_matched'].includes(part.verdict.unfound_kinds[0]), JSON.stringify(part.verdict.unfound_kinds))
  // 모두 못 찾음 → 등록하지 않음(기존 제외 규정), 검색은 4곳 모두 시도
  const none = await run(jolli, () => false)
  assert.equal(none.verdict.findable, false); assert.ok(none.queries.filter((q) => q.startsWith('JOLLIBEE, ')).length >= 4)
  // Vinamilk: 번지는 없지만 원문의 Ninh Xá가 검색어에 반영된다(회사 칸 이름 그대로 + 읽은 주소)
  const vina = cases.find((c) => c.name.includes('vinamilk'))!
  const vq: string[] = []
  await precheckLocation(db, async () => null, { company: vina.company, location: vina.location, addresses: [vina.site_address], label_merged: [false], source_text: vina.source_text }, null, async (t: string) => { vq.push(t); return { places: [] } })
  assert.ok(vq.length > 0 && vq.every((q) => q.includes('Ninh Xá')), `Vinamilk 검색어에 Ninh Xá: ${JSON.stringify(vq)}`)
  // 실제 근무지 이름(수집기가 회사 이름 AI 읽기와 같은 모듈로 읽은 값)이 오면 고용주 이름 다음 검색어로 쓴다 — 원문 회사 이름·소개소 표시는 그대로
  const wq: string[] = []
  const wv = await precheckLocation(db, async () => null, { company: vina.company, location: vina.location, workplace: 'Vinamilk', addresses: [vina.site_address], label_merged: [false], source_text: vina.source_text }, null,
    async (t: string) => { wq.push(t); return { places: t.startsWith('Vinamilk,') ? [{ id: 'vm1', displayName: { text: 'Vinamilk' }, formattedAddress: 'Ninh Xá, Bắc Ninh', location: { latitude: 21.18, longitude: 106.07 } }] : [] } })
  assert.ok(wq.some((q) => q.startsWith('Vinamilk, ') && q.includes('Ninh Xá')), `실제 근무지 이름 검색어: ${JSON.stringify(wq)}`)
  assert.equal(wv.findable, true); assert.equal(wv.company, vina.company, '원문 회사 이름은 그대로')
  // 매장 수 상한 없음(2026-12-14): 6곳 모두 판정한다 — 6곳 모두 찾으면 지점 공고 6개, 한 곳만 Google 한도면 그 곳만 지점별 보류
  const six = Array.from({ length: 6 }, (_, i) => `- ${i + 1}0 Trần Phú – P. Kinh Bắc`).join('\n')
  const sixInput = { company: 'JOLLIBEE', location: 'Bắc Ninh', source_text: `Cửa hàng JOLLIBEE tuyển\n📍 6 cửa hàng:\n${six}` }
  const sixPlace = (t: string) => ({ places: [{ id: t, displayName: { text: 'Jollibee' }, formattedAddress: `${t.split(', ').slice(1).join(', ')}, Bắc Ninh, Việt Nam`, location: { latitude: 21.18 + Number(t.match(/(\d)0 Trần/)?.[1] ?? 0) / 1000, longitude: 106.07 } }] })
  const allSix = await precheckLocation(db, async () => null, sixInput, null, async (t: string) => sixPlace(t))
  assert.equal(allSix.stores?.length, 6, JSON.stringify(allSix.stores)); assert.ok(!allSix.overflow && !allSix.deferred_stores)
  const oneQuota = await precheckLocation(db, async () => null, sixInput, null, async (t: string) => { if (t.includes('60 Trần Phú')) throw new Error('quota_exhausted'); return sixPlace(t) })
  assert.equal(oneQuota.findable, true); assert.equal(oneQuota.stores?.length, 5, JSON.stringify(oneQuota.stores))
  assert.deepEqual(oneQuota.deferred_stores, [{ address: '60 Trần Phú, P. Kinh Bắc, Bắc Ninh', reason: 'google_quota', workplaceId: 'w6' }], JSON.stringify(oneQuota.deferred_stores)); assert.ok(!oneQuota.unfound) // 2026-12-17: 보류 지점도 자기 근무지 번호(w6)를 달고 온다
  console.log('precheck 종단: 실제 Muaban 원문 — Jollibee 4곳 개별 검색·일부 못 찾음·전부 못 찾음, Vinamilk Ninh Xá 반영, 6곳 상한 없음·한도 지점만 보류')
}

// 회사 코드 붙이기의 지점 값(대표 2026-12-12, #7687·#7691): 회사 이름에 지점명이 없으면 그 공고의 지점 주소를 지점 값으로 넘긴다 —
// 같은 회사의 두 매장 공고가 빈 지점 값 하나(같은 지점 번호)로 묶이지 않는다. 지점명이 있는 이름·지역만 적힌 주소는 예전 그대로.
{
  const { applyDuplicateVerdict } = await import('./_lib/auto-location-runtime.mjs')
  const attach = async (job: Record<string, unknown>) => {
    const calls: Record<string, any>[] = []
    const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { id: 1, duplicate_status: null, ...job }, error: null }) }
    const db = { from: () => q, rpc: async (name: string, args: Record<string, any>) => { if (name === 'job_identity_attach') calls.push(args); return { data: name === 'job_duplicate_check' ? 'new' : null, error: null } } }
    await applyDuplicateVerdict(db, 1)
    return calls[0]
  }
  const vincom = await attach({ company: 'ANTA', location: 'L1 TTTM Vincom Bắc Ninh', employer_phone: '0912345678' })
  const street = await attach({ company: 'ANTA', location: '255 Nguyễn Gia Thiều, Tiền An, Kinh Bắc, Bắc Ninh', employer_phone: '0912345678' })
  assert.equal(vincom.p_core, 'anta'); assert.equal(street.p_core, 'anta')
  assert.equal(vincom.p_branch, 'l1 tttm vincom bac ninh'); assert.equal(street.p_branch, '255 nguyen gia thieu', '지점 주소의 자리(번지+거리, 대표 2026-12-18)')
  assert.notEqual(vincom.p_branch, street.p_branch, '같은 회사의 두 매장은 다른 지점 값')
  assert.equal((await attach({ company: 'Highlands Coffee Mường Thanh Bắc Ninh', location: '12 Lý Thái Tổ, Bắc Ninh' })).p_branch, 'muong thanh bac ninh', '회사 이름의 지점명 우선')
  assert.equal((await attach({ company: 'ANTA', location: 'Bắc Ninh' })).p_branch, '', '지역만 적힌 주소는 지점 값이 아니다')
  console.log('duplicate verdict: 지점명 없는 회사 이름은 지점 주소가 지점 값(매장마다 다른 지점 번호)')
}


// LG 저장 후 핀 누락 모의. 저장 훅과 받는 곳 모두 같은 등록 원본을 사용한다.
{
  const { runLocationJob } = await import('./_lib/auto-location-runtime.mjs')
  const point = { kind: 'exact', address: 'A', lat: 21.18, lng: 106.08, source: 'Google test', checkedAt: new Date().toISOString(), evidence: 'test' }
  let saved, searches = 0
  const snapshot = { id: 8, company: 'Demo', location: 'A', targets: [{ address: 'A', workLocationId: 18 }] }
  const chain = { select(){return this}, eq(){return this}, like(){return this}, gte(){return this}, limit(){return this},
    maybeSingle: async () => ({ data: { company: 'Demo', points: [point] } }) }
  const db = {
    from(table: string) { assert.equal(table, 'job_ingest_raw'); return chain },
    async rpc(name: string, args: any) {
      if (name === 'map_r1_claim_job_v2') return { data: [{ job_id: 8, snapshot, calls: 0 }] }
      if (name === 'map_r1_complete') { saved = args.p_result; return { data: true } }
      searches++; throw Error('unexpected resolution')
    }
  }
  const { createLocationHookHandler } = await import('./location-hook.js')
  const receive = createLocationHookHandler({
    async tokenOk() { return true },
    run: (id: number, force: boolean) => runLocationJob(db, async () => { searches++ }, id, force)
  })
  const response = { setHeader() {}, status(code: number) { assert.equal(code, 200); return this }, json: (body: any) => body }
  const result = await receive({ method: 'POST', headers: { authorization: 'Bearer test' }, body: { job_id: 8 } }, response)
  assert.equal(result.exact, 1)
  assert.equal(searches, 0)
  assert.deepEqual(saved, { ...point, intake: true, workLocationId: 18 })
}

{
  const { precheckLocation, expandMapLink, bindIntakePoints } = await import('./_lib/auto-location-runtime.mjs')
  const addr = 'Cửa hàng, Bắc Ninh'
  const pin = '53GF+H3P'
  const input = { company: 'Demo', source_text: addr + '\n' + pin, ai_addresses: [addr], pins: [{ address: addr, value: pin }] }
  let asked = 0
  const external = async () => { asked++; return null }
  const r = await precheckLocation({}, external, input, external, external)
  assert.equal(r.trace.source, 'employer')
  assert.equal(r.points[0].kind, 'exact')
  assert.equal(asked, 0)
  const redirect = async () => new Response(null, {status:302,headers:{location:'https://www.google.com/maps?q=21.18000,106.08000'}})
  assert.equal(await expandMapLink('https://maps.app.goo.gl/Abc123', redirect), 'https://www.google.com/maps?q=21.18000,106.08000')
  assert.equal(await expandMapLink('https://example.org/Abc', redirect), 'https://example.org/Abc')
  const raw = { company: 'Demo', points: r.points }
  assert.equal(bindIntakePoints({company:'Other',location:addr},raw), null)
  assert.equal(bindIntakePoints({company:'Demo',location:'B'},raw), null)
}

// 지도 후보 AI 판정(대표 2026-12-24 "Zalo에 적용"): 켠 수집원 입력(place_ai)일 때만 부르고, 고른 Google 좌표가 근무지 번호와 함께 저장 쪽으로 넘어간다
{
  const { precheckLocation } = await import('./_lib/auto-location-runtime.mjs')
  const none = () => { const q: any = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (ok: (v: unknown) => void) => ok({ data: null, error: null }) : () => q), apply: () => q }); return q }
  const db: any = { from: none, rpc: none }
  const google = async () => ({ places: [{ id: 'hr1', displayName: { text: '96 Đ. Số 1' }, formattedAddress: '96 Đ. Số 1, An Lạc, Hồ Chí Minh', location: { latitude: 10.7226, longitude: 106.6137 }, types: ['street_address'] }] })
  const input = { company: 'HRTECH', source_text: 'HRTECH tuyển dụng\n96 Đường số 1, P. An Lạc, Q. Bình Tân, TP.HCM', ai_addresses: ['96 Đường số 1, P. An Lạc, Q. Bình Tân, TP.HCM'] }
  const asked: any[] = []
  const read = async (q: any) => { asked.push(q); return { pick: 1, why: 'same_place' } }
  const off = await precheckLocation(db, async () => [], input, null, google, read)
  assert.deepEqual([off.findable, asked.length], [false, 0], '켜지 않은 수집원은 AI를 부르지 않음')
  const on = await precheckLocation(db, async () => [], { ...input, place_ai: true }, null, google, read)
  assert.deepEqual([on.findable, on.kind, on.workplaces?.[0]?.id, on.workplaces?.[0]?.point?.lat], [true, 'exact', 'w1', 10.7226])
  assert(asked.length === 1 && asked[0].company === 'HRTECH' && asked[0].text.includes('tuyển dụng') && asked[0].candidates[0].startsWith('96 Đ. Số 1'))
  const down = await precheckLocation(db, async () => [], { ...input, place_ai: true }, null, google, async () => { throw new Error('AI HTTP 529') })
  assert.deepEqual([down.findable, down.reason], [false, 'provider_failed'], 'AI 장애는 지금 확인 못 함')
}
console.log('auto location runtime: 지도 후보 AI — 통과')

// 회사 이름 없는 공단 공장 글(대표 2026-12-24): 공단 이름이 있는 근무지만 그 공단의 Google 위치(gate)로. 허용 표시가 없으면 예전 그대로 수집 안 함.
{
  const { precheckLocation, bindIntakePoints } = await import('./_lib/auto-location-runtime.mjs')
  const q: any = { select: () => q, eq: () => q, not: () => q, ilike: () => q, limit: async () => ({ data: [], error: null }), in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) }
  const db = { from: () => q, rpc: async () => ({ data: null, error: null }) }
  const asked: string[] = []
  const google = async (text: string) => { asked.push(text); return { places: [{ id: 'kcn', displayName: { text: 'Khu công nghiệp Quang Châu' }, formattedAddress: 'Quang Châu, Việt Yên, Bắc Giang', location: { latitude: 21.2269, longitude: 106.1106 } }] } }
  const post = { company: '', location: '', no_company: true, park_pin: true, source_text: 'CÔNG TY TUYỂN công nhân điện tử tại KCN Quang Châu, Bắc Giang hoặc Hà Nội', ai_addresses: ['KCN Quang Châu, Bắc Giang', 'Hà Nội'] }
  const r = await precheckLocation(db, async () => null, post, null, google)
  assert.deepEqual([r.findable, r.kind, r.reason, r.company, r.location, r.workplaces.length, r.workplaces[0].point.source], [true, 'gate', 'park_gate', '', 'KCN Quang Châu, Bắc Giang', 1, 'Google quang-chau (park)'])
  assert.deepEqual(asked, [], '확인해 고정한 공단은 지도에 묻지 않는다(대표 2026-12-27)')
  for (const off of [{ park_pin: false }, { no_company: false, source_text: 'KCN Quang Châu, Bắc Giang' }, { ai_addresses: ['Hà Nội'] }]) {
    const x = await precheckLocation(db, async () => null, { ...post, ...off }, null, google)
    assert.deepEqual([x.findable, x.reason], [false, 'no_company_text'], JSON.stringify(off))
  }
  // 회사 이름이 없어도 번지·길 이름이 적힌 근무지(대표 2026-12-26): 지도에서 그 번지를 찾으면 받고, 못 찾으면 등록하지 않는다(대략 위치로 대신하지 않음)
  const street = { company: '', location: 'Bắc Ninh', no_company: true, source_text: 'Nhà hàng Hàn Quốc tuyển phục vụ\nĐịa chỉ: 174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh', ai_addresses: ['174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh'] }
  const vm = (found: boolean) => async (action: string) => !found ? [] : action === 'search' ? [{ ref_id: 'vm1', name: '174 Hoàng Hoa Thám', address: 'Phường Võ Cường, Thành phố Bắc Ninh, Tỉnh Bắc Ninh', display: '174 Hoàng Hoa Thám, Phường Võ Cường, Thành phố Bắc Ninh, Tỉnh Bắc Ninh' }]
    : { name: '174 Hoàng Hoa Thám', display: '174 Hoàng Hoa Thám, Phường Võ Cường, Thành phố Bắc Ninh, Tỉnh Bắc Ninh', ward: 'Phường Võ Cường', district: 'Thành phố Bắc Ninh', province: '', city: 'Tỉnh Bắc Ninh', lat: 21.17, lng: 106.05 }
  const s1 = await precheckLocation(db, vm(true), street, null, null)
  assert.deepEqual([s1.findable, s1.kind, s1.company, s1.workplaces?.[0]?.point?.source], [true, 'exact', '', 'VietMap vm1'])
  assert.equal((await precheckLocation(db, vm(false), street, null, null)).findable, false, '번지를 못 찾으면 등록하지 않는다')
  // 공단 주소에 성이 안 적힌 글(대표 2026-12-25, 2026-12-24 Zalo 실제 값): 성은 공단 이름이 아니라 글 전체에서 읽고, 저장하는 주소에는 Google이 답한 성을 붙인다
  const at = (name: string, formattedAddress: string, latitude: number, longitude: number) => async () => ({ places: [{ id: 'k', displayName: { text: name }, formattedAddress, location: { latitude, longitude } }] })
  const none = async () => ({ places: [] })
  const go = (address: string, source_text: string, g: unknown) => precheckLocation(db, async () => null, { ...post, source_text, ai_addresses: [address] }, null, g as never)
  const kb = await go('KCN KIM BẢNG 1', 'Ninh Bình: KCN KIM BẢNG 1 – 10 vị trí.\nĐức Hòa, Long An: 5 vị trí', none)
  assert.deepEqual([kb.findable, kb.kind, kb.location, kb.workplaces?.[0]?.address], [true, 'gate', 'KCN KIM BẢNG 1, Ninh Bình', 'KCN KIM BẢNG 1, Ninh Bình'], '글의 성(지금 성 이름 — 옛 하남 땅)과 맞는 공단')
  assert.equal((await go('KCN Quang Châu', 'KCN Quang Châu, làm việc tại Bình Dương', none)).findable, false, '글의 성과 다른 성의 공단은 쓰지 않는다')
  assert.equal((await go('KCN KIM BẢNG 1, NINH BÌNH', 'KCN KIM BẢNG 1, NINH BÌNH', none)).findable, true, '지금 성 이름만 적힌 옛 하남 공단')
  assert.equal((await go('KCN KIM BẢNG 1', 'KCN KIM BẢNG 1 tuyển dụng', none)).location, 'KCN KIM BẢNG 1, Ninh Bình', '글 어디에도 성이 없으면 고정한 공단의 성')
  // 확인해 고정한 Nam Đình Vũ(바다를 메운 땅이라 단순화한 성 경계 밖)는 지도에 묻지 않고 그 자리, 표에 없는 공단은 지도가 답해도 등록하지 않고 사람 확인 보류로 간다(대표 2026-12-27)
  const ndv = await go('KCN Nam Đình Vũ', 'Hải Phòng: KCN Nam Đình Vũ', none)
  assert.deepEqual([ndv.findable, ndv.kind, ndv.location], [true, 'gate', 'KCN Nam Đình Vũ, Hải Phòng'], JSON.stringify(ndv))
  const unlisted = await go('KCN Yên Lư', 'Bắc Giang: KCN Yên Lư', at('KCN Yên Lư', 'Yên Dũng, Bắc Giang', 21.1922, 106.2015))
  assert.deepEqual([unlisted.findable, unlisted.trace?.reasons?.includes('park:not_in_table')], [false, true], JSON.stringify(unlisted))
  const vsip = await go('VSIP – Bắc Ninh', 'tại VSIP – Bắc Ninh', at('KCN VSip, Từ Sơn, Bắc Ninh', '1 Đường Hữu Nghị, Từ Sơn, Bắc Ninh', 21.0770504, 105.976229))
  assert.deepEqual([vsip.findable, vsip.location], [true, 'VSIP – Bắc Ninh'], '공단 낱말 없이 적은 VSIP')
  // 저장 뒤 위치 쓰기: 회사 칸이 빈 공고도 받는 곳이 확정한 공단 위치를 그대로 잇는다(null과 빈 글자는 같은 '이름 없음')
  const bound = bindIntakePoints({ company: null, location: 'KCN Quang Châu, Bắc Giang', targets: [{ address: 'KCN Quang Châu, Bắc Giang', workLocationId: 5 }] }, { company: '', points: [{ ...r.workplaces[0].point, address: 'KCN Quang Châu, Bắc Giang' }] })
  assert.deepEqual([bound?.kind, bound?.workLocationId], ['gate', 5])
  console.log('precheck: nameless factory in a named industrial park passed')
}
