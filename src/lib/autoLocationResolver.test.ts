import * as resolver from './autoLocationResolver.ts'
function assert(v: unknown, m: string) { if (!v) throw new Error(m) }
assert(typeof resolver.resolveAutoLocation === 'function', 'shared automatic resolver exists')
let requests = 0
let reserved = 0
const deps = {
  async cached() { return null },
  async cache() {},
  async reserve() { return ++reserved <= 2 },
  async request() { requests++; return [] },
}
const empty = await resolver.resolveAutoLocation({ id: 1, company: 'Fixture', location: 'unknown', targets: [] }, deps)
assert(empty.kind === 'unresolved' && requests === 0, 'no evidence means no invented point and no lookup')
const address = '12 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội'
const miss = await resolver.resolveAutoLocation({ id: 2, company: 'Fixture', location: address, targets: [{address, workLocationId: null}] }, deps)
assert(miss.kind === 'unresolved' && requests <= 2, 'failed exact lookup respects total two requests')
let attempts = 0
const failure = await resolver.resolveAutoLocation({ id: 3, company: 'Fixture', location: address, targets: [{address, workLocationId: null}] }, {
  ...deps, async reserve() { return true }, async request() { attempts++; throw new Error('private upstream message') },
})
assert(failure.kind === 'unresolved' && failure.failed && attempts === 1, 'no blind retries or private error logs')
// 장애는 한 덩어리로 뭉치지 않고 단계·오류 종류를 근거에 남긴다(2026-12-11 Muaban 71435723: 보류 원인을 기록에서 알 수 없었다). 바깥 메시지는 싣지 않는다.
assert(/^vietmap:error_error$/m.test(String(failure.evidence)) && !/private upstream message/.test(String(failure.evidence)), 'outage keeps stage and error kind, not the message: ' + failure.evidence)
const broken = await resolver.resolveAutoLocation({ id: 4, company: 'Fixture', location: address, targets: [{address, workLocationId: null}] }, {
  ...deps, async cached() { throw Object.assign(new TypeError('secret detail'), { code: 'PGRST 301' }) },
})
assert(broken.kind === 'unresolved' && broken.failed && /^resolve:error_typeerror_pgrst301$/m.test(String(broken.evidence)) && !/secret detail/.test(String(broken.evidence)), 'unexpected error keeps its kind: ' + broken.evidence)
requests = 0
const replay = await resolver.resolveAutoLocation({ id: 2, company: 'Fixture', location: address, targets: [{address, workLocationId:null}] }, { ...deps, async cached() { return [] } })
assert(replay.kind === 'unresolved' && requests === 0, 'cached miss prevents repeated calls')
const capped = await resolver.resolveAutoLocation({ id: 4, company: 'Fixture', location: address, targets: [{address,workLocationId:null}] }, { ...deps, async reserve() { return false } })
assert(capped.kind === 'unresolved' && requests === 0, 'storage budget refusal prevents upstream calls')
console.log('autoLocationResolver: no evidence, cache, failures and budget assertions passed')
const job = {id:10,company:'Fixture',location:address,targets:[{address,workLocationId:100}]}
let sequence: string[] = []
const run = (search:unknown,place:unknown) => resolver.resolveAutoLocation(job, {
 ...deps, async reserve(){return true}, async request(action){sequence.push(action);return action==='search'?search:place},
})
const hit={ref_id:'fixture-place',name:'12 Nguyễn Trãi',address}
const place={name:'12 Nguyễn Trãi',display:address,lat:21.0,lng:105.8,ward:'Thanh Xuân Trung',district:'Thanh Xuân',city:'Hà Nội'}
const exact=await run([hit],place)
assert(exact.kind==='exact' && exact.address===address && sequence.join(',')==='search,place','matching street and resolved place approved in two calls')
sequence=[]
const ambiguous=await run([hit,{...hit,ref_id:'other'}],place)
assert(ambiguous.kind==='unresolved' && sequence.length<=2,'ambiguous hit never approved')
sequence=[]
const wrong=await run([hit],{...place,display:'99 Other Road, Hồ Chí Minh',name:'99 Other Road',city:'Hồ Chí Minh'})
assert(wrong.kind==='unresolved','Place response cannot override correct search hit with wrong location')
let total=0
await resolver.resolveAutoLocation({...job,targets:[...job.targets,{address:'20 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội',workLocationId:101}]},{...deps,async reserve(){return true},async request(){total++;return []}})
// 2026-11-11 Lee "한도 안 넘었는데 왜 비용 걱정": 매장마다 같은 찾기(매장마다 2번까지) — 공고당 묶음 한도 없음, 월 한도·DB 예약은 그대로
assert(total<=4,'each workplace keeps its own two-call cap')
console.log('autoLocationResolver: exact match, ambiguity, wrong Place, multi-workplace passed')
const deferred=await resolver.resolveAutoLocation(job,{...deps,async reserve(){return false}})
assert(deferred.deferred===true,'daily budget refusal must defer instead of permanently marking unresolved')

{
  // 2026-10-18 #4828: 새 2단계 주소 + 저장된 동 좌표 → VietMap 호출 0번으로 동 중심
  let calls = 0
  const addr = 'Khu phố Mao Yên, phường Phương Liễu, Bắc Ninh'
  const r = await resolver.resolveAutoLocation({ id: 4828, company: '', location: addr, targets: [{ address: addr, workLocationId: 1 }] }, {
    ...deps, async reserve() { return true }, async request() { calls++; return [] },
  })
  // 2026-11-11 Lee 절대 원칙 "위치를 모르면 마음대로 찍지 마": 대략 위치(동·시·공단 중심)는 핀 없이 못 찾음 — 예전 대략 핀 기대값을 바꿈
  assert(r.kind === 'unresolved' && calls === 0 && !('lat' in r), '2-level address: no ward-centre pin, no VietMap calls')
  console.log('autoLocationResolver: 2-level ward cache assertions passed')
}
{
 const approximate=await resolver.resolveAutoLocation({id:123,company:'Any employer',location:'Bắc Ninh',targets:[]},{
  ...deps,})
 // 2026-11-11 Lee 절대 원칙: 대략 위치는 핀 없이 못 찾음
 assert(approximate.kind==='unresolved'&&!('lat' in approximate),'administrative approximate is not pinned after higher priority misses')
}
{
 const outside=await resolver.resolveAutoLocation({id:124,company:'Any employer',location:'KCN Quế Võ, Bắc Ninh',targets:[]},{
  ...deps,async withinAdministrativeArea(){return false},})
 assert(outside.kind==='unresolved','known park coordinates outside original administrative boundary cannot become an automatic pin')
}
{
 const first={address:'12 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội',workLocationId:100}
 const second={address:'10 Nguyễn Huệ, Hồ Chí Minh',workLocationId:200}
 const result=await resolver.resolveAutoLocation({...job,targets:[first,second]}, {
  ...deps,async reserve(){return true},async request(action){return action==='search'?[hit]:place},
  async withinAdministrativeArea(addresses){return addresses.includes(first.address)&&!addresses.includes(second.address)},
 })
 assert(result.kind==='exact'&&result.workLocationId===100,'concrete exact workplace survives unrelated province target')
 const area=await resolver.resolveAutoLocation({id:125,company:'Any employer',location:'Bắc Ninh',targets:[{address:'Khu A, Bắc Ninh',workLocationId:301},{address:'Khu B, Bắc Ninh',workLocationId:302}]},{
  ...deps,})
 // 2026-11-11 Lee 절대 원칙 "위치를 모르면 마음대로 찍지 마": 근무지 여러 곳 모두 못 찾으면 성 중심 핀 없이 못 찾음(예전 '성 중심 대략 핀' 기대값을 바꿈)
 assert(area.kind==='unresolved'&&!('lat' in area),'multi-workplace with no found store gets no province-centre pin')
}

// ── Goong 두 번째 자료(Lee 2026-10-29): 같은 판정 규칙, 조건 못 채우면 핀 없음 ──
{
  const { findIndustrialPark } = await import('./industrialPark.ts')
  const { insideParkOutline } = await import('./goongLocate.ts')
  const vietmapMiss = { ...deps, async reserve() { return true }, async request() { return [] } }
  const addr = '33 Lý Thái Tổ, P. Ninh Xá, TP. Bắc Ninh'
  const geocode = (n: string) => ({ results: [{ place_id: 'g-1', formatted_address: `${n} Lý Thái Tổ, Ninh Xá, Bắc Ninh`,
    geometry: { location: { lat: 21.1781, lng: 106.0655 } }, compound: { commune: 'Ninh Xá', district: 'Bắc Ninh', province: 'Bắc Ninh' } }] })
  let goongCalls: string[] = []
  const withGoong = (answer: (a: string) => unknown) => ({ ...vietmapMiss, async goong(a: 'geocode' | 'autocomplete' | 'detail') { goongCalls.push(a); return answer(a) } })
  const ok = await resolver.resolveAutoLocation({ id: 20, company: 'Groupe SEB', location: addr, targets: [{ address: addr, workLocationId: 7 }] }, withGoong(() => geocode('33')))
  assert(ok.kind === 'exact' && (ok as { source?: string }).source === 'Goong g-1' && ok.workLocationId === 7, 'Goong address with same house number + street + ward approved')
  goongCalls = []
  const wrongNo = await resolver.resolveAutoLocation({ id: 21, company: 'Groupe SEB', location: addr, targets: [{ address: addr, workLocationId: 7 }] }, withGoong(() => geocode('35')))
  assert(wrongNo.kind !== 'exact', 'Goong address with a different house number is never an exact pin')
  const park = findIndustrialPark('Nhà máy Quế Võ III, Bắc Ninh')!
  assert(park && insideParkOutline(park, { lat: park.lat, lng: park.lng }), 'fixture: park reference point is inside its outline')
  const company = (lat: number, lng: number) => (a: string) => a === 'autocomplete'
    ? { predictions: [{ place_id: 'g-adtek', structured_formatting: { main_text: 'ADTEK' } }] }
    : { result: { name: 'ADTEK', formatted_address: 'KCN Quế Võ III', geometry: { location: { lat, lng } } } }
  const parkAddr = 'Nhà máy Quế Võ III, Bắc Ninh'
  const inside = await resolver.resolveAutoLocation({ id: 22, company: 'ADTEK', location: parkAddr, targets: [{ address: parkAddr, workLocationId: 8 }] }, withGoong(company(park.lat, park.lng)))
  assert(inside.kind === 'exact' && (inside as { source?: string }).source === 'Goong g-adtek', 'Goong company inside the park outline approved')
  const outside = await resolver.resolveAutoLocation({ id: 23, company: 'ADTEK', location: parkAddr, targets: [{ address: parkAddr, workLocationId: 8 }] }, withGoong(company(park.lat + 0.08, park.lng + 0.08)))
  assert(outside.kind !== 'exact', 'Goong company outside the park outline is never an exact pin')
  const twoNames = await resolver.resolveAutoLocation({ id: 24, company: 'ADTEK', location: parkAddr, targets: [{ address: parkAddr, workLocationId: 8 }] },
    withGoong((a) => a === 'autocomplete' ? { predictions: [{ place_id: 'a', structured_formatting: { main_text: 'ADTEK' } }, { place_id: 'b', structured_formatting: { main_text: 'ADTEK' } }] } : null))
  assert(twoNames.kind !== 'exact', 'two same-name Goong places are never chosen')
  goongCalls = []
  const noKey = await resolver.resolveAutoLocation({ id: 25, company: 'Groupe SEB', location: addr, targets: [{ address: addr, workLocationId: 7 }] }, vietmapMiss)
  assert(noKey.kind !== 'exact' && goongCalls.length === 0, 'without a Goong key the resolver behaves as before')
  let cachedHits = 0
  await resolver.resolveAutoLocation({ id: 26, company: 'Groupe SEB', location: addr, targets: [{ address: addr, workLocationId: 7 }] },
    { ...withGoong(() => { throw new Error('upstream private message') }), async cached(k: string) { if (k.includes('goong-v1')) cachedHits++; return null } })
  assert(cachedHits >= 1, 'Goong questions are cached like VietMap ones')
  console.log('autoLocationResolver: Goong address/company-in-park assertions passed')
}

// 2026-11-11 Lee 매장 여러 곳(KRIK·MediaMart) + 절대 원칙 "위치를 모르면 찍지 마": 다른 매장도 첫 매장과 같은 방법으로 찾고, 찾은 매장만 핀
{
  const a1 = '12 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội'
  const a2 = '5 Lê Lợi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội'
  const a3 = 'Ngõ 9, Nơi Không Có'
  const places: Record<string, { name: string; display: string }> = { 'p1': { name: '12 Nguyễn Trãi', display: a1 }, 'p2': { name: '5 Lê Lợi', display: a2 } }
  const multi = await resolver.resolveAutoLocation({ id: 20, company: 'Fixture', location: a1, targets: [{ address: a1, workLocationId: 1 }, { address: a2, workLocationId: 2 }, { address: a3, workLocationId: 3 }] }, {
    ...deps, async reserve() { return true },
    async request(action: string, params: Record<string, string>) {
      if (action === 'search') return params.text.includes('Lê Lợi') ? [{ ref_id: 'p2', name: '5 Lê Lợi', address: a2 }] : params.text.includes('Nguyễn Trãi') ? [{ ref_id: 'p1', name: '12 Nguyễn Trãi', address: a1 }] : []
      const p = places[params.refid]; return p ? { ...p, lat: 21.0, lng: 105.8, ward: 'Thanh Xuân Trung', district: 'Thanh Xuân', city: 'Hà Nội' } : null
    },
    async wardCenter() { return { lat: 21.12, lng: 105.96, at: '2026-11-01' } },
  } as never)
  assert(multi.kind === 'exact' && multi.address === a1, 'first store keeps the existing exact step')
  const others = (multi as { others?: Array<{ kind: string; address?: string; workLocationId?: number | null }> }).others ?? []
  assert(others.length === 1 && others[0].kind === 'exact' && others[0].address === a2 && others[0].workLocationId === 2, 'found second store gets its own verified pin: ' + JSON.stringify(others))
  assert(!others.some((o) => o.address === a3), 'unknown store gets no pin (no ward/city centre guess)')
  // 2026-12-17 ①: 대상에 근무지 번호가 있으면 그 대상으로 찾은 결과가 그 번호를 단다(주소 글자로 다시 맞추지 않음)
  const tagged = await resolver.resolveAutoLocation({ id: 22, company: 'Fixture', location: a1, targets: [{ address: a1, workLocationId: null, workplaceId: 'w1' }, { address: a2, workLocationId: null, workplaceId: 'w2' }, { address: a3, workLocationId: null, workplaceId: 'w3' }] }, {
    ...deps, async reserve() { return true },
    async request(action: string, params: Record<string, string>) {
      if (action === 'search') return params.text.includes('Lê Lợi') ? [{ ref_id: 'p2', name: '5 Lê Lợi', address: a2 }] : params.text.includes('Nguyễn Trãi') ? [{ ref_id: 'p1', name: '12 Nguyễn Trãi', address: a1 }] : []
      const p = places[params.refid]; return p ? { ...p, lat: 21.0, lng: 105.8, ward: 'Thanh Xuân Trung', district: 'Thanh Xuân', city: 'Hà Nội' } : null
    },
    async wardCenter() { return { lat: 21.12, lng: 105.96, at: '2026-11-01' } },
  } as never) as { workplaceId?: string; others?: { workplaceId?: string }[] }
  assert(tagged.workplaceId === 'w1' && tagged.others?.map((o) => o.workplaceId).join() === 'w2', 'results carry their own target workplace id: ' + JSON.stringify([tagged.workplaceId, tagged.others]))
  const single = await resolver.resolveAutoLocation({ id: 21, company: 'Fixture', location: 'unknown', targets: [] }, deps)
  assert(!('others' in single), 'one-store job unchanged')
  // 지점마다 Google 한 번씩(Codex #697): 첫 지점이 Google을 썼어도 다음 지점은 따로 1번 물을 수 있다
  const g1 = '5 Phố A, Phường X, Hà Nội', g2 = '7 Phố B, Phường Y, Hà Nội'
  const asked: string[] = []
  const gm = await resolver.resolveAutoLocation({ id: 22, company: 'Fixture Cafe', location: g1, targets: [{ address: g1, workLocationId: 1 }, { address: g2, workLocationId: 2 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] },
    async google(text: string) { asked.push(text); return { places: [{ id: 'g' + asked.length, displayName: { text: 'Fixture Cafe' }, formattedAddress: text.includes('Phố B') ? g2 : g1, location: { latitude: 21.0 + asked.length / 100, longitude: 105.8 } }] } },
  } as never)
  assert(asked.length === 2, 'each store asks Google once: ' + asked.length)
  assert(((gm as { others?: unknown[] }).others ?? []).length === 1, 'second store found through its own Google call')
  // Codex #697: 첫 매장을 못 찾고 다른 매장들만 찾으면 — 찾은 맨 앞 매장이 대표, 나머지가 others(공고를 버리지 않음)
  const g0 = '9 Phố Z, Phường Q, Hà Nội'
  const asked2: string[] = []
  const fm = await resolver.resolveAutoLocation({ id: 23, company: 'Fixture Cafe', location: g0, targets: [{ address: g0, workLocationId: 1 }, { address: g1, workLocationId: 2 }, { address: g2, workLocationId: 3 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] },
    async google(text: string) { asked2.push(text); return text.includes('Phố Z') ? { places: [] } : { places: [{ id: 'h' + asked2.length, displayName: { text: 'Fixture Cafe' }, formattedAddress: text.includes('Phố B') ? g2 : g1, location: { latitude: 21.0 + asked2.length / 100, longitude: 105.8 } }] } },
  } as never)
  assert(fm.kind !== 'unresolved' && fm.address === g1 && fm.workLocationId === 2, 'first found store becomes main: ' + JSON.stringify(fm).slice(0, 200))
  assert(((fm as { others?: Array<{ address?: string }> }).others ?? []).map((o) => o.address).join('|') === g2, 'other found store kept, unfound first store dropped')
  // Codex #697: 매장 주소에 성 이름이 없으면 공고 지역을 붙여 원래 성 안 검사 근거를 지킨다(매장이 늘어도 찾던 곳이 안 빠짐)
  const ctx: string[] = []
  const pv = await resolver.resolveAutoLocation({ id: 24, company: 'Fixture Cafe', location: 'Bắc Ninh', targets: [{ address: '12 Trần Phú', workLocationId: 1 }, { address: '5 Lê Lợi', workLocationId: 2 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] },
    async google(text: string) { return { places: [{ id: 'k' + text.length, displayName: { text: 'Fixture Cafe' }, formattedAddress: text.replace('Fixture Cafe, ', ''), location: { latitude: 21.18, longitude: 106.07 } }] } },
    async withinAdministrativeArea(a: string[]) { ctx.push(a.join(' | ')); return a.join(' ').includes('Bắc Ninh') },
  } as never)
  assert(ctx.length > 0 && ctx.every((c) => c.includes('Bắc Ninh')), 'province context kept per store: ' + JSON.stringify(ctx))
  assert(pv.kind !== 'unresolved', 'store without province still found with job region')
  // 원래 성 밖이라 따르지 않은 Google 자리: 핀 없이 못 찾음 그대로, 그 자리의 좌표는 근거 줄에만(대표 2026-12-21 #1681 3단계 — 성 경계 원인 확인용)
  const ob = await resolver.resolveAutoLocation({ id: 27, company: 'Fixture Cafe', location: '35 Lý Nhân Tông, Bắc Ninh', targets: [{ address: '35 Lý Nhân Tông, Bắc Ninh', workLocationId: 1 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] },
    async google() { return { places: [{ id: 'ob1', displayName: { text: 'Fixture Cafe' }, formattedAddress: '35 Lý Nhân Tông, Hà Nội', location: { latitude: 21.0285, longitude: 105.8542 } }] } },
    async withinAdministrativeArea() { return false },
  } as never)
  assert(ob.kind === 'unresolved' && !('lat' in ob) && /administrative_boundary:mismatch\nadministrative_boundary:point 21\.0285,105\.8542$/.test(String(ob.evidence)), 'outside point kept in evidence only: ' + JSON.stringify(ob).slice(0, 300))
  // Codex #697: 매장을 하나도 못 찾으면 행정구역 중심 핀 없이 '못 찾음'
  const none = await resolver.resolveAutoLocation({ id: 25, company: 'Fixture Cafe', location: 'Bắc Ninh', targets: [{ address: '1 Phố M, Bắc Ninh', workLocationId: 1 }, { address: '2 Phố N, Bắc Ninh', workLocationId: 2 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] }, async google() { return { places: [] } },
  } as never)
  assert(none.kind === 'unresolved' && !('lat' in none), 'no store found → no approximate pin: ' + JSON.stringify(none).slice(0, 160))
  // Codex #697: 한 매장이 Google 한도에 걸리면 공고 전체 보류(한도 기록 유지 → 기존 보류·재시도)
  const qm = await resolver.resolveAutoLocation({ id: 26, company: 'Fixture Cafe', location: g1, targets: [{ address: g1, workLocationId: 1 }, { address: g2, workLocationId: 2 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] },
    async google(text: string) { if (text.includes('Phố B')) throw new Error('quota_exhausted'); return { places: [{ id: 'q1', displayName: { text: 'Fixture Cafe' }, formattedAddress: g1, location: { latitude: 21.0, longitude: 105.8 } }] } },
  } as never)
  assert(qm.kind === 'unresolved' && qm.deferred && /google:quota/.test(String(qm.evidence)), 'quota-blocked store defers whole posting: ' + JSON.stringify(qm).slice(0, 200))
  // 받는 곳이 지점별로 나눌 때(holdPerStore, 2026-12-14): 찾은 매장은 그대로, 한도 매장만 deferredStores(사유 그대로)
  const qmDeps = { ...deps, holdPerStore: true, async reserve() { return true }, async request() { return [] },
    async google(text: string) { if (text.includes('Phố B')) throw new Error('quota_exhausted'); return { places: [{ id: 'q1', displayName: { text: 'Fixture Cafe' }, formattedAddress: g1, location: { latitude: 21.0, longitude: 105.8 } }] } } }
  const ps = await resolver.resolveAutoLocation({ id: 27, company: 'Fixture Cafe', location: g1, targets: [{ address: g1, workLocationId: 1 }, { address: g2, workLocationId: 2 }] }, qmDeps as never)
  assert(ps.kind !== 'unresolved' && ps.address === g1 && JSON.stringify(ps.deferredStores) === JSON.stringify([{ address: g2, reason: 'google_quota' }]), 'per-store hold keeps found store: ' + JSON.stringify(ps).slice(0, 240))
  // 찾은 매장이 없으면 예전처럼 공고 전체 보류(막힌 매장 목록은 함께)
  const pn = await resolver.resolveAutoLocation({ id: 28, company: 'Fixture Cafe', location: g2, targets: [{ address: g2, workLocationId: 2 }, { address: '1 Phố M, Bắc Ninh', workLocationId: 1 }] }, { ...qmDeps, async google(text: string) { if (text.includes('Phố B')) throw new Error('quota_exhausted'); return { places: [] } } } as never)
  assert(pn.kind === 'unresolved' && pn.deferred && JSON.stringify(pn.deferredStores) === JSON.stringify([{ address: g2, reason: 'google_quota' }]), 'nothing found → whole posting held: ' + JSON.stringify(pn).slice(0, 240))
  console.log('autoLocationResolver: 매장 여러 곳 — 매장마다 같은 방법으로 찾고 모르는 매장은 핀 없음 통과')
}

// ── 위치 확인 우선순위(Lee 2026-11-23 확정): ① Google → ② VietMap → ③ Goong → 셋 다 못 찾으면 못 찾음(보류) ──
{
  const company = 'Fixture Cafe'
  const streetAddr = '12 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội'
  const googleOk = (id: string, address: string) => ({ places: [{ id, displayName: { text: company }, formattedAddress: address, location: { latitude: 21.01, longitude: 105.81 } }] })
  const vmHit = [{ ref_id: 'vm-1', name: '12 Nguyễn Trãi', address: streetAddr }]
  const vmPlace = { name: '12 Nguyễn Trãi', display: streetAddr, lat: 21.0, lng: 105.8, ward: 'Thanh Xuân Trung', district: 'Thanh Xuân', city: 'Hà Nội' }
  const run = (calls: string[], opts: { google?: unknown; vietmap?: boolean; goong?: unknown }) => resolver.resolveAutoLocation(
    { id: 40, company, location: streetAddr, targets: [{ address: streetAddr, workLocationId: 1 }] }, {
      ...deps, async reserve() { return true },
      async request(action: string) { calls.push(`vietmap:${action}`); return opts.vietmap ? (action === 'search' ? vmHit : vmPlace) : [] },
      async google() { calls.push('google'); return opts.google ?? { places: [] } },
      async goong(action: string) { calls.push(`goong:${action}`); return typeof opts.goong === 'function' ? (opts.goong as (a: string) => unknown)(action) : null },
    } as never)
  // ① Google이 찾으면 추가 검증 없이 확정(exact) — VietMap·Goong은 부르지 않는다(주소가 번지까지 있어도).
  let calls: string[] = []
  const g = await run(calls, { google: googleOk('g-1', streetAddr), vietmap: true })
  assert(g.kind === 'exact' && (g as { source?: string }).source === 'Google g-1 (company)', 'Google place adopted as confirmed exact: ' + JSON.stringify(g).slice(0, 160))
  assert(calls.join(',') === 'google', 'Google success → no VietMap/Goong call: ' + calls.join(','))
  // Google 주소 글자가 원문과 조금 달라도(같은 이름 1곳·원래 성 안이면) VietMap·Goong 번지 확인 없이 그대로 채택
  calls = []
  const g2 = await run(calls, { google: googleOk('g-2', '12 Nguyễn Trãi, Thanh Xuân, Hà Nội') })
  assert(g2.kind === 'exact' && calls.join(',') === 'google', 'Google place adopted without extra address check')
  // ② Google이 못 찾으면 VietMap
  calls = []
  const v = await run(calls, { google: { places: [] }, vietmap: true })
  assert(v.kind === 'exact' && String((v as { source?: string }).source).startsWith('VietMap') && calls[0] === 'google' && calls.includes('vietmap:search'), 'Google miss → VietMap: ' + calls.join(','))
  assert(!calls.some((c) => c.startsWith('goong')), 'VietMap success → no Goong call')
  // ③ Google·VietMap 모두 못 찾으면 Goong
  calls = []
  const geocode = { results: [{ place_id: 'g-3', formatted_address: streetAddr, geometry: { location: { lat: 21.0, lng: 105.8 } }, compound: { commune: 'Thanh Xuân Trung', district: 'Thanh Xuân', province: 'Hà Nội' } }] }
  const o = await run(calls, { google: { places: [] }, vietmap: false, goong: () => geocode })
  assert(o.kind === 'exact' && String((o as { source?: string }).source) === 'Goong g-3', 'Google+VietMap miss → Goong: ' + JSON.stringify(o).slice(0, 160))
  assert(calls[0] === 'google' && calls.some((c) => c.startsWith('vietmap')) && calls.some((c) => c.startsWith('goong')), 'order google → vietmap → goong: ' + calls.join(','))
  // 셋 다 못 찾으면 좌표 없이 못 찾음(대략 위치 핀 없음) → 호출부(수집기)가 기존 보류·재확인으로 보낸다
  calls = []
  const none = await run(calls, { google: { places: [] }, vietmap: false })
  assert(none.kind === 'unresolved' && !('lat' in none), 'all three miss → unresolved, no approximate pin')
  assert(calls.includes('google') && calls.some((c) => c.startsWith('vietmap')) && calls.some((c) => c.startsWith('goong')), 'all three providers were asked: ' + calls.join(','))
  // 못 찾은 이유 구분(2026-11-28, #701 HƯNG LONG): 실제로 물어보고 못 맞춘 것('no_verified_match')과 주소가 검색 가능한 모양이 아니라 아예 안 물어본 것('no_address_query' — 번지·도로가 있는 주소 검색을 안 한 것, 회사 이름 검색은 따로 했을 수 있음)을 가른다.
  {
    const ev = String((none as { evidence?: string }).evidence ?? '')
    assert(ev.includes('vietmap:no_verified_match') && ev.includes('goong:no_verified_match') && !ev.includes('no_address_query'), 'asked and missed → no_verified_match: ' + ev)
    const vague = 'Bắc Ninh'
    const vcalls: string[] = []
    const skipped = await resolver.resolveAutoLocation({ id: 42, company, location: vague, targets: [{ address: vague, workLocationId: 1 }] }, {
      ...deps, async reserve() { return true },
      async request(action: string) { vcalls.push(`vietmap:${action}`); return [] },
      async google() { vcalls.push('google'); return { places: [] } },
      async goong(action: string) { vcalls.push(`goong:${action}`); return null },
    } as never)
    const sev = String((skipped as { evidence?: string }).evidence ?? '')
    assert(skipped.kind === 'unresolved' && !vcalls.some((c) => c.startsWith('vietmap')) && sev.includes('vietmap:no_address_query') && sev.includes('goong:no_address_query') && !sev.includes('no_verified_match'), 'vague address → no VietMap call, address-query reasons: ' + JSON.stringify({ vcalls, sev }))
  }
  // Google이 한도(429)에 걸리면 못 찾음이 아니라 보류(기존 규칙 그대로)
  const quota = await resolver.resolveAutoLocation({ id: 41, company, location: streetAddr, targets: [{ address: streetAddr, workLocationId: 1 }] }, {
    ...deps, async reserve() { return true }, async request() { return [] }, async google() { throw new Error('quota_exhausted') },
  } as never)
  assert(quota.kind === 'unresolved' && /google:quota/.test(String((quota as { evidence?: string }).evidence)), 'Google quota stays a hold, not not-found')
  // 지도 정상화 C(Lee 2026-11-24): API 장애·한도 초과는 정상 '검색 결과 없음'과 구분 — 앞의 둘은 보류(다시 확인), 뒤는 못 찾음. 순서(Google → VietMap → Goong)는 그대로.
  {
    const { precheckVerdict } = await import('./locationPrecheck.ts')
    const reasonOf = async (opts: { google?: () => unknown; vietmap?: 'ok' | 'throw' | 'budget'; goong?: () => unknown }) => {
      const calls: string[] = []
      const d = await resolver.resolveAutoLocation({ id: 42, company, location: streetAddr, targets: [{ address: streetAddr, workLocationId: 1 }] }, {
        ...deps, async reserve() { return opts.vietmap !== 'budget' },
        async request(a: string) { calls.push('vietmap'); if (opts.vietmap === 'throw') throw new Error('upstream_failed'); return a === 'search' ? [] : null },
        async google() { calls.push('google'); return opts.google ? opts.google() : { places: [] } },
        async goong() { calls.push('goong'); return opts.goong ? opts.goong() : null },
      } as never)
      return { reason: precheckVerdict(d).reason, order: calls.filter((c, i) => calls.indexOf(c) === i).join('>') }
    }
    const nf = await reasonOf({})
    assert(nf.reason === 'not_found' && nf.order === 'google>vietmap>goong', 'normal empty results → not_found, same order: ' + JSON.stringify(nf))
    const gf = await reasonOf({ google: () => { throw new Error('upstream_failed') } })
    assert(gf.reason === 'provider_failed' && gf.order === 'google>vietmap>goong', 'Google outage → provider_failed (held), others still asked: ' + JSON.stringify(gf))
    const g429 = await reasonOf({ google: () => { throw new Error('upstream_failed_429') } })
    assert(g429.reason === 'google_quota', 'Google 429 → google_quota (unchanged): ' + JSON.stringify(g429))
    const vf = await reasonOf({ vietmap: 'throw' })
    assert(vf.reason === 'provider_failed', 'VietMap outage → provider_failed: ' + JSON.stringify(vf))
    const vb = await reasonOf({ vietmap: 'budget' })
    assert(vb.reason === 'provider_quota', 'VietMap monthly budget → provider_quota (held): ' + JSON.stringify(vb))
    const gg = await reasonOf({ goong: () => { throw new Error('upstream_failed') } })
    assert(gg.reason === 'provider_failed', 'Goong outage → provider_failed: ' + JSON.stringify(gg))
    const gq = await reasonOf({ goong: () => { throw new Error('upstream_failed_429') } })
    assert(gq.reason === 'provider_quota', 'Goong 429 → provider_quota: ' + JSON.stringify(gq))
    // 한 곳이 장애여도 다른 경로가 찾으면 찾음(보류 아님)
    const rescued = await reasonOf({ google: () => { throw new Error('upstream_failed') }, goong: () => geocode })
    assert(rescued.reason === 'exact_address', 'outage then another provider finds → found: ' + JSON.stringify(rescued))
  }
  // 이 resolver는 대략 위치(area)를 더 이상 만들지 않는다.
  for (const r of [g, g2, v, o, none, quota]) assert(r.kind !== 'area', 'resolver never returns an approximate (area) decision')
  console.log('autoLocationResolver: 위치 확인 우선순위 Google → VietMap → Goong 통과')
}

// ── 지도 정상화 W3a: 외부 API 장애·한도는 결과의 failed/deferred 플래그로도 남는다(지도 처리 저장 상태 done→failed/deferred) — 정상 '결과 없음'은 그대로 플래그 없음 ──
{
  const company = 'Fixture Cafe'
  const addr = '12 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội'
  const flags = async (o: { google?: () => unknown; goong?: () => unknown; budget?: boolean }) => {
    const d = await resolver.resolveAutoLocation({ id: 50, company, location: addr, targets: [{ address: addr, workLocationId: 1 }] }, {
      ...deps, async reserve() { return o.budget !== true }, async request() { return [] },
      async google() { return o.google ? o.google() : { places: [] } },
      async goong() { return o.goong ? o.goong() : null },
    } as never)
    return { kind: d.kind, failed: !!d.failed, deferred: !!d.deferred }
  }
  const empty = await flags({})
  assert(empty.kind === 'unresolved' && !empty.failed && !empty.deferred, 'normal empty results → no flags: ' + JSON.stringify(empty))
  const gOut = await flags({ google: () => { throw new Error('upstream_failed') } })
  assert(gOut.kind === 'unresolved' && gOut.failed && !gOut.deferred, 'Google outage → failed flag: ' + JSON.stringify(gOut))
  const g429 = await flags({ google: () => { throw new Error('upstream_failed_429') } })
  assert(g429.kind === 'unresolved' && g429.deferred && !g429.failed, 'Google quota → deferred flag: ' + JSON.stringify(g429))
  const goongOut = await flags({ goong: () => { throw new Error('upstream_failed') } })
  assert(goongOut.failed && !goongOut.deferred, 'Goong outage → failed flag: ' + JSON.stringify(goongOut))
  const goong429 = await flags({ goong: () => { throw new Error('upstream_failed_429') } })
  assert(goong429.deferred && !goong429.failed, 'Goong 429 → deferred flag: ' + JSON.stringify(goong429))
  console.log('autoLocationResolver: W3a 장애·한도 플래그 통과')
}

// 2단계 주소 판독·위치 검색(Lee 2026-12-06): 검색어 차례 회사 이름 → (가) 찾아갈 곳 이름 → (나) 회사 약칭, 판정은 pickCompanyPlace 하나(맞춰 볼 이름 = 회사 + 찾아갈 곳).
{
  const P = (id: string, name: string, addr: string, lat = 21.08, lng = 105.97) => ({ id, displayName: { text: name }, formattedAddress: addr, location: { latitude: lat, longitude: lng } })
  const parkHits = [P('kcn', 'KCN VSip, Từ Sơn, Bắc Ninh', 'Phù Chẩn, Từ Sơn, Bắc Ninh'), P('mp4', 'Công Ty Tnhh Mapletree Logistics Park Bac Ninh Phase 4 (Viet Nam)', 'Đường số 6, KCN VSIP Bắc Ninh, Phù Chẩn, Từ Sơn, Bắc Ninh', 21.081, 105.973),
    P('mp', 'Công Ty Mapletree', 'KCN VSIP, Từ Sơn, Bắc Ninh', 21.079, 105.976)]
  const lfCompany = 'CÔNG TY TNHH LF LOGISTICS (VIỆT NAM)'
  const lfAddr = 'Kho Maersk, Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Thành phố Từ Sơn, Bắc Ninh'
  const base = { async cached() { return null }, async cache() {}, async reserve() { return true }, async request() { return [] } }
  const go = (company: string, addr: string, google: (t: string) => unknown, asked: string[], intake = false) => resolver.resolveAutoLocation({ id: intake ? 0 : 1, company, location: addr, targets: [{ address: addr, workLocationId: null }] },
    { ...base, intake, async google(t: string) { asked.push(t.split(',')[0]); return google(t) } })
  // 회사와 근무 장소가 다른 공고(LF): 회사 이름으로 못 찾고, 찾아갈 곳 이름 'Maersk'로 같은 이름 1곳 → Google 확정(11-23 그대로)
  const a1: string[] = []
  const lf = await go(lfCompany, lfAddr, (t) => ({ places: t === lfAddr ? [P('mk', 'Maersk Vietnam', '3XJF+3QW, Đường 6, Phù Chẩn, Từ Sơn, Bắc Ninh', 21.08021, 105.97448), ...parkHits] : parkHits }), a1, true)
  const oldQueries: string[] = []
  const saved = await go(lfCompany, lfAddr, t => ({ places: t === 'Maersk, ' + lfAddr ? [P('mk', 'Maersk Vietnam', lfAddr)] : parkHits }), oldQueries)
  assert(saved.kind === 'exact' && oldQueries.join('|') === lfCompany + '|Maersk', 'existing job retains original query on retry')
  assert(lf.kind === 'exact' && /^Google mk/.test(String((lf as { source?: string }).source)) && /Tên tìm: Maersk/.test(String(lf.evidence)), 'visit place name finds the warehouse: ' + JSON.stringify(lf).slice(0, 200))
  assert(a1.join('|') === `${lfCompany}|Kho Maersk`, 'company query first, then visit place name; stops when found: ' + a1.join('|'))
  // 회사와 근무 장소가 같은 공고: 첫 검색어(지금까지와 같은 글자 — 저장 결과 재사용)로 찾으면 Google 1번 그대로
  const a2: string[] = []
  const same = await go('Fixture Cafe', '12 Nguyễn Trãi, Thanh Xuân, Hà Nội', () => ({ places: [P('fc', 'Fixture Cafe', '12 Nguyễn Trãi, Thanh Xuân, Hà Nội', 21.0, 105.8)] }), a2)
  assert(same.kind === 'exact' && a2.length === 1, 'normal posting: one Google call, unchanged: ' + a2.join('|'))
  // 회사 약칭으로만 나오는 장소: (나) 약칭 검색어로 찾음
  const a3: string[] = []
  const short = await go(lfCompany, 'Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh', (t) => ({ places: t.startsWith('lf logistics,') ? [P('lf', 'LF Logistics (Vietnam) Limited- A Maersk Company', 'KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh')] : parkHits }), a3)
  assert(short.kind === 'exact' && a3.join('|') === `${lfCompany}|lf logistics`, 'short company name is the last query: ' + a3.join('|'))
  // 2026-12-15 Muaban(소개소의 코카콜라 영업 모집): 원문 근무지가 유통 거점 'NPP Minh Đức - Gần cầu Ngà'면 그 이름(Minh Đức)도 맞춰 볼 이름이다 —
  // 예전에는 찾아갈 곳 이름으로 읽히지 않아 Google 첫 결과에 같은 이름 1곳이 있어도 '이름 없음'으로 제외됐다.
  const nppAsked: string[] = []
  const nppAddr = 'NPP Minh Đức - Gần cầu Ngà, Thành phố Bắc Ninh'
  const npp = await go('Công Ty TNHH Sức Bật', nppAddr, () => ({ places: [P('md', 'Công ty TNHH Minh Đức', '54G2+4F8, P. Tú Mỡ, Phương Liễu, Bắc Ninh', 21.1753, 106.1012),
    P('may', 'CÔNG TY MAY MINH ĐỨC', 'Thôn Kè, Viet Yen, Bac Ninh', 21.25, 106.1), P('tm', 'Công Ty TNHH Dịch Vụ Và Thương Mại Minh Đức Bắc Ninh', '5534+H3X, Khu I, Quế Võ, Bắc Ninh', 21.154, 106.155)] }), nppAsked, true)
  assert(npp.kind === 'exact' && /^Google md/.test(String((npp as { source?: string }).source)) && nppAsked.length === 1, 'distributor name in the address is matched: ' + JSON.stringify(npp).slice(0, 200) + ' ' + nppAsked.join('|'))
  // 같은 이름이 둘 이상이고 원문으로 가를 근거가 없으면 지금처럼 고르지 않는다(근거 부족 위치를 확정하지 않음)
  const twoAsked: string[] = []
  const twoNpp = await go('Công Ty TNHH Sức Bật', nppAddr, () => ({ places: [P('md', 'Công ty TNHH Minh Đức', '54G2+4F8, P. Tú Mỡ, Phương Liễu, Bắc Ninh', 21.1753, 106.1012),
    P('mp', 'Công Ty TNHH Minh Đức Plywood', '7PH88MFJ+83, Đèo Gia, Bắc Ninh', 21.3, 106.6)] }), twoAsked, true)
  assert(twoNpp.kind === 'unresolved', 'two same-name places without source evidence stay unresolved: ' + JSON.stringify(twoNpp).slice(0, 200))
  // 찾아갈 곳 이름이 창고 단지 이름이면(Mapletree 회사 여럿) 같은 이름이 여럿이라 기존 좁히기가 막는다 — 단지 운영사 사무실을 집지 않음(새 규칙 없음)
  const a4: string[] = []
  const complex = await go(lfCompany, 'Kho Mapletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh', () => ({ places: parkHits }), a4)
  assert(complex.kind === 'unresolved' && /google:multiple_/.test(String(complex.evidence)) && a4.length === 3, 'complex name with several same-name places is not adopted: ' + String(complex.evidence).slice(0, 200))
  // 원문 철자 'Mappletree'는 오타 허용(#1428, Lee 2026-12-06)으로 'Mapletree'와 가까운 이름이지만 같은 공단에 가까운 이름이 둘이라 고르지 않는다 — 찾지 못함으로 남고 후보·좌표를 근거에 남긴다
  const a5: string[] = []
  const typo = await go(lfCompany, 'Kho Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh', () => ({ places: parkHits }), a5)
  assert(typo.kind === 'unresolved' && /google:multiple_typo_name/.test(String(typo.evidence)) && /google:candidates .*\d+\.\d{5},\d+\.\d{5}/.test(String(typo.evidence)), 'typo name not matched; candidates with coordinates recorded')
  // 같은 공단에 같은 회사 지점이 여럿: 번지·공단 좁히기 그대로(다른 지점 집지 않음)
  const a6: string[] = []
  const multi = await go('Fixture Tech', 'Lô CN5, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh', () => ({ places: [P('b1', 'Fixture Tech', 'Lô CN1, KCN VSIP, Từ Sơn, Bắc Ninh'), P('b2', 'Fixture Tech', 'Lô CN9, KCN VSIP, Từ Sơn, Bắc Ninh')] }), a6)
  assert(multi.kind === 'unresolved' && a6.length <= resolver.GOOGLE_CALLS_PER_STORE, 'several same-name branches stay unresolved within the Google cap')
  console.log('autoLocationResolver: 2단계 검색어 차례(회사 → 찾아갈 곳 → 약칭)·판정 이름 통과')
}

// 소개소·위탁 모집 글의 실제 근무지 이름(Lee 2026-12-09, 실제 Muaban 71404059 Vinamilk — 고용주 "Sức Bật - Spiral", 일하는 곳 Vinamilk, 주소는 동 단위 "Ninh Xá, TP. Bắc Ninh").
// 검색 가능 조건(어떤 API가 무엇으로 묻는가)과 위치 확정 조건(같은 이름 1곳·원래 성 안·VietMap judge)은 따로다 — 확정 기준은 그대로.
{
  const P = (id: string, name: string, addr: string, lat = 21.18, lng = 106.06) => ({ id, displayName: { text: name }, formattedAddress: addr, location: { latitude: lat, longitude: lng } })
  const company = 'Công ty TNHH Sức Bật - Spiral', addr = 'Ninh Xá, TP. Bắc Ninh'
  const base = { async cached() { return null }, async cache() {}, async reserve() { return true }, async request() { return [] } }
  const run = (workplace: string | undefined, hits: (t: string) => unknown, asked: string[]) => resolver.resolveAutoLocation(
    { id: 1, company, location: addr, ...(workplace ? { workplace } : {}), targets: [{ address: addr, workLocationId: null }] },
    { ...base, async google(t: string) { asked.push(t); return hits(t) } } as never)
  // 실제 근무지 이름이 있으면 고용주 이름 다음 검색어로 쓴다(첫 검색어는 그대로 — 상세 Google 버튼과 같은 말·저장 결과 재사용). 같은 이름 1곳이면 기존 규칙대로 확정.
  const a1: string[] = []
  const vina = await run('Vinamilk', (t) => ({ places: t.startsWith('Vinamilk,') ? [P('vm', 'Vinamilk - Giấc Mơ Sữa Việt', 'Ninh Xá, TP. Bắc Ninh', 21.1789, 106.0701)] : [] }), a1)
  assert(vina.kind === 'exact' && /^Google vm/.test(String((vina as { source?: string }).source)) && /Tên tìm: Vinamilk/.test(String(vina.evidence)), 'workplace name finds the store: ' + JSON.stringify(vina).slice(0, 220))
  assert(a1[0]!.startsWith(company) && a1[1] === 'Vinamilk, Ninh Xá, TP. Bắc Ninh' && a1.length === 2, 'employer query first, workplace second, stops when found: ' + a1.join(' | '))
  // 일하는 곳 이름이 없으면 예전 그대로(고용주 이름 + 약칭, 이름이 없는 곳을 지어내지 않음)
  const a2: string[] = []
  const none = await run(undefined, () => ({ places: [] }), a2)
  assert(none.kind === 'unresolved' && !a2.some((q) => q.startsWith('Vinamilk')), 'no workplace name → unchanged queries: ' + a2.join(' | '))
  // 같은 이름이 여럿(Vinamilk 매장 여러 곳)이면 기존 좁히기 그대로 — 번지 없는 동 단위 주소는 한 곳을 고르지 않는다(확정 기준 완화 없음)
  const a3: string[] = []
  const many = await run('Vinamilk', () => ({ places: [P('a', 'Vinamilk', 'Phường Vũ Ninh, TP. Bắc Ninh'), P('b', 'Vinamilk', 'Phường Suối Hoa, TP. Bắc Ninh', 21.19, 106.05)] }), a3)
  assert(many.kind === 'unresolved', 'several same-name stores are not guessed: ' + JSON.stringify(many).slice(0, 200))
  // 검색 가능 조건: 번지·공단이 없어도 회사 이름 + 동·구·성이면 VietMap에 묻는다(확정은 strategy.judge의 기존 기준 — 이름만 같은 결과는 채택되지 않음). 성 이름만이면 묻지 않는다.
  const calls: string[] = []
  const vm = { ...base, async request(action: string) { calls.push(action); return [] } } as never
  const ward = await resolver.resolveAutoLocation({ id: 2, company: 'Fixture Cafe', location: addr, targets: [{ address: addr, workLocationId: null }] }, vm)
  assert(ward.kind === 'unresolved' && calls.includes('search') && /vietmap:no_verified_match/.test(String(ward.evidence)) && !/vietmap:no_address_query/.test(String(ward.evidence)), 'ward-level address + company → VietMap asked (searched, not verified): ' + JSON.stringify(ward))
  calls.length = 0
  await resolver.resolveAutoLocation({ id: 3, company: 'Fixture Cafe', location: 'Bắc Ninh', targets: [{ address: 'Bắc Ninh', workLocationId: null }] }, vm)
  assert(!calls.length, 'province-only address is not searched: ' + calls.join(','))
  console.log('autoLocationResolver: 실제 근무지 이름 검색어·같은 이름 여럿은 고르지 않음·VietMap 검색 가능 조건(동·구·성)과 확정 조건 구분 통과')
}

// #1681 3단계(대표 2026-12-21): Google이 원래 성 밖의 같은 이름 지점을 집으면 '못 찾음'으로 보고 VietMap → Goong으로 이어 간다(Facebook 원문 OK MOKCHANG — Google은 옛 Bắc Giang 지점).
{
  const { withinOriginalProvince } = await import('./administrativeArea.ts')
  const address = '35 Lý Nhân Tông, P. Võ Cường, TP. Bắc Ninh'
  const other = { id: 'g1', displayName: { text: 'Ok Mokchang Bắc Giang' }, formattedAddress: '342, 344 Nguyễn Thị Lưu, Bắc Giang, Bắc Ninh 230000', location: { latitude: 21.2839494, longitude: 106.2038184 } }
  const run = async (vietmap: boolean, goongAt: [number, number] | null) => {
    const order: string[] = []
    const r = await resolver.resolveAutoLocation({ id: 0, company: 'OK MOKCHANG', location: address, targets: [{ address, workLocationId: null }] }, {
      ...deps, intake: true, async reserve() { return true },
      async withinAdministrativeArea(a: string[], p: { lat: number; lng: number }) { return withinOriginalProvince(a[0]!, a[1] ?? '', p) },
      async google() { order.push('google'); return { places: [other] } },
      async request(action: string) { order.push('vietmap'); return !vietmap ? [] : action === 'search' ? [{ ref_id: 'v1', name: '35 Lý Nhân Tông', address: 'Phường Võ Cường, Thành phố Bắc Ninh, Tỉnh Bắc Ninh', display: '35 Lý Nhân Tông, Phường Võ Cường, Thành phố Bắc Ninh, Tỉnh Bắc Ninh' }]
        : { name: '35 Lý Nhân Tông', display: '35 Lý Nhân Tông, Phường Võ Cường, Thành phố Bắc Ninh, Tỉnh Bắc Ninh', lat: 21.17, lng: 106.05, ward: 'Phường Võ Cường', district: 'Thành phố Bắc Ninh', city: 'Tỉnh Bắc Ninh' } },
      async goong(action: string) { order.push('goong'); return action === 'geocode' && goongAt ? { results: [{ place_id: 'o1', name: '35 Lý Nhân Tông', formatted_address: '35 Lý Nhân Tông, Võ Cường, Bắc Ninh, Bắc Ninh', geometry: { location: { lat: goongAt[0], lng: goongAt[1] } }, compound: { commune: 'Võ Cường', district: 'Bắc Ninh', province: 'Bắc Ninh' } }] } : {} },
    } as never)
    return { r, order: [...new Set(order)] }
  }
  const viaVietmap = await run(true, null)
  assert(viaVietmap.r.kind === 'exact' && /VietMap v1/.test(String((viaVietmap.r as { source?: string }).source)) && viaVietmap.order.join() === 'google,vietmap', '성 밖 Google 뒤 VietMap: ' + JSON.stringify(viaVietmap))
  const viaGoong = await run(false, [21.17, 106.05])
  assert(viaGoong.r.kind === 'exact' && /Goong o1/.test(String((viaGoong.r as { source?: string }).source)) && viaGoong.order.join() === 'google,vietmap,goong', 'VietMap도 없으면 Goong: ' + JSON.stringify(viaGoong))
  const none = await run(false, null)
  assert(none.r.kind === 'unresolved' && !('lat' in none.r) && String(none.r.evidence).includes('administrative_boundary:mismatch') && String(none.r.evidence).includes('Ok Mokchang Bắc Giang'), '모두 없으면 핀 없음·이유 남김: ' + JSON.stringify(none))
  const outside = await run(false, [21.2839494, 106.2038184])
  assert(outside.r.kind === 'unresolved' && !('lat' in outside.r), 'Goong도 성 밖이면 따르지 않음: ' + JSON.stringify(outside))
}

// 대표 2026-12-23 "경계 검사 수정": Google 주소의 공단·성이 원문과 같으면 단순화한 경계 밖이어도 확정(저장 없는 다시 판정의 실제 Google 답).
{
  const { withinOriginalProvince } = await import('./administrativeArea.ts')
  const address = 'KCN Nam Đình Vũ, Hải Phòng'
  const run = (formattedAddress: string) => resolver.resolveAutoLocation({ id: 0, company: 'TRẠNG BÙNG METAL', location: address, targets: [{ address, workLocationId: null }] }, {
    ...deps, intake: true, async reserve() { return true }, async request() { return [] }, async goong() { return {} },
    async withinAdministrativeArea(a: string[], p: { lat: number; lng: number; resolvedAddress?: string }) { return withinOriginalProvince(a[0]!, a[1] ?? '', p) },
    async google() { return { places: [{ id: 'tb', displayName: { text: 'CÔNG TY TNHH KIM KHÍ TRẠNG BÙNG' }, formattedAddress, location: { latitude: 20.8092351, longitude: 106.8084733 } }] } },
  } as never)
  const got = await run('Lô CN3-03, Khu phi thuế quan và Khu công nghiệp Nam Đình Vũ, Khu 1, Đông Hải, Hải Phòng')
  assert(got.kind === 'exact' && /Google tb/.test(String((got as { source?: string }).source)), '같은 공단·같은 성: ' + JSON.stringify(got))
  const other = await run('Khu công nghiệp Nam Đình Vũ, Quảng Ninh')
  assert(other.kind === 'unresolved', '성이 다르면 확정하지 않음: ' + JSON.stringify(other))
}

// 규칙이 모두 못 찾은 근무지의 Google 후보를 AI가 고른다(대표 2026-12-24 "Zalo에 적용") — 켠 때만, 기존 안전장치 안에서만
{
  const place = (id: string, name: string, formattedAddress: string, types: string[] = ['establishment']) => ({ id, displayName: { text: name }, formattedAddress, location: { latitude: 10.72, longitude: 106.61 }, types })
  const hr = '96 Đường số 1, P. An Lạc, Q. Bình Tân, TP.HCM'
  const run = async (address: string, places: unknown[], more: Record<string, unknown> = {}) => {
    const asked: { address: string; candidates: string[] }[] = []
    const r = await resolver.resolveAutoLocation({ id: 60, company: 'HRTECH', location: address, targets: [{ address, workLocationId: 1 }] }, {
      ...deps, intake: true, async reserve() { return true }, async request() { return [] }, async google() { return { places } },
      async pickPlace(t: { address: string; candidates: string[] }) { asked.push(t); return 1 }, ...more } as never)
    return { r, asked }
  }
  const spot = place('hr1', '96 Đ. Số 1', '96 Đ. Số 1, An Lạc, Hồ Chí Minh')
  const got = await run(hr, [spot])
  assert(got.r.kind === 'exact' && got.r.source === 'Google hr1 (company)' && got.r.lat === 10.72 && /Cách chọn: ai_same_place/.test(String(got.r.evidence)), 'AI가 고른 Google 후보의 좌표 그대로: ' + JSON.stringify(got.r))
  assert(got.asked.length === 1 && got.asked[0]!.candidates.length === 1, '같은 후보는 한 번, 근무지마다 한 번만 물음')
  assert((await run(hr, [spot], { pickPlace: undefined })).r.kind === 'unresolved', '켜지 않은 수집원은 예전 그대로 못 찾음')
  const none = await run(hr, [spot], { async pickPlace() { return 0 } })
  assert(none.r.kind === 'unresolved' && !none.r.failed && /place_ai:no_same_place/.test(String(none.r.evidence)), 'AI가 안 고르면 못 찾음')
  const down = await run(hr, [spot], { async pickPlace() { throw new Error('AI HTTP 529') } })
  assert(down.r.kind === 'unresolved' && down.r.failed && !/529/.test(String(down.r.evidence)), 'AI 장애는 못 찾음이 아니라 지금 확인 못 함')
  assert((await run(hr, [spot], { async withinAdministrativeArea() { return false } })).r.kind === 'unresolved', 'AI가 골라도 원래 성 밖은 채택하지 않음')
  assert((await run(hr, [place('rd', 'Đường số 1', 'An Lạc', ['route']), place('wd', 'An Lạc', 'HCM', ['political'])])).asked.length === 0, '거리·동 자체는 후보가 아님')
  assert((await run('Huyện Quế Võ, Bắc Ninh', [place('y3', 'YUZHAN 3', 'Quế Võ, Bắc Ninh')])).asked.length === 0, '지역만 적힌 주소는 AI에 묻지 않음')
  assert((await run('KCN Tiên Sơn, Bắc Ninh', [place('q3', 'ADTEK QV', 'KCN Quế Võ 3, Bắc Ninh')])).asked.length === 0, '다른 공단 후보는 AI에 보이지 않음')
  const blocked = await run('12 Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Thanh Xuân, Hà Nội', [spot], { async request() { throw new Error('upstream') } })
  assert(blocked.asked.length === 0 && blocked.r.failed, '지도 장애 중에는 AI로 대신하지 않고 보류')
}
console.log('auto location: AI picks among rejected Google places only when enabled')

{
  // 공단 위치 핀(대표 2026-12-24): 공장 글(parkPin)이고 회사 위치를 끝내 못 찾았을 때만 Google이 아는 공단 자체의 위치
  const addr = 'Lô C2, KCN Thuận Thành 3, Thuận Thành, Bắc Ninh'
  const P = (id: string, name: string, lat: number, lng: number) => ({ id, displayName: { text: name }, formattedAddress: 'Trí Quả, Thuận Thành, Bắc Ninh', location: { latitude: lat, longitude: lng }, types: [] })
  const park = P('kcn', 'Khu công nghiệp Thuận Thành 3', 21.042, 106.057)
  const asked: string[] = []
  const go = (company: string, places: (t: string) => unknown[], more: Partial<resolver.ResolverDeps> = {}) => { asked.length = 0
    return resolver.resolveAutoLocation({ id: 0, company, location: addr, targets: [{ address: addr, workLocationId: null, workplaceId: 'w1' }] },
      { ...deps, async reserve() { return true }, async request() { return [] }, async google(t) { asked.push(t); return { places: places(t) } }, intake: true, parkPin: true, ...more }) }
  const onlyPark = (t: string) => (t === 'KCN Thuận Thành 3, Thuận Thành, Bắc Ninh' ? [P('x', 'Công ty ABC - KCN Thuận Thành 3', 21.05, 106.06), park] : [])
  const nameless = await go('', onlyPark)
  assert(nameless.kind === 'gate' && nameless.lat === 21.042 && nameless.source === 'Google kcn (park)' && nameless.workplaceId === 'w1', 'nameless factory → park: ' + JSON.stringify(nameless))
  assert(asked.length === 1, 'nameless factory asks Google once')
  assert((await go('HOTRON', onlyPark)).kind === 'gate', 'named company not found → park')
  assert((await go('HOTRON', (t) => (t.startsWith('HOTRON') ? [P('co', 'HOTRON', 21.043, 106.058)] : onlyPark(t)))).kind === 'exact', 'company place wins over the park')
  assert((await go('HOTRON', onlyPark, { parkPin: false })).kind === 'unresolved', 'not a factory post → no park pin')
  assert((await go('', () => [P('far', 'Khu công nghiệp Thuận Thành 3', 21.042, 106.057), P('far2', 'KCN Thuận Thành 3', 20.9, 106.4)])).kind === 'gate', '멀리 떨어진 같은 이름은 경계 자료로 가른다')
  assert((await go('', onlyPark, { async withinAdministrativeArea() { return false } })).kind === 'unresolved', 'park outside the original province is not used')
  const quota = await go('', () => { throw new Error('quota_exhausted') })
  assert(quota.kind === 'unresolved' && quota.deferred === true, 'quota → held, not "not found"')
  // 확인해 고정한 공단은 지도에 묻지 않고 늘 그 자리(예전 핀이 1.2km 밖이던 Yên Bình 포함), 표에 없는 공단은 지도가 답해도 핀을 찍지 않고 사람 확인(대표 2026-12-27)
  {
    const parkOnly = async (address: string, company = '') => { asked.length = 0; return resolver.resolveAutoLocation({ id: 0, company, location: address, targets: [{ address, workLocationId: null, workplaceId: 'w1' }] },
      { ...deps, async reserve() { return true }, async request() { return [] }, async google(t) { asked.push(t); return { places: [{ ...P('m', address.split(',')[0]!, 21.4104851, 105.89168), formattedAddress: 'Phổ Yên, Thái Nguyên' }] } }, intake: true, parkPin: true }) }
    const yb = await parkOnly('KCN Yên Bình, phường Phổ Yên, tỉnh Thái Nguyên')
    assert(yb.kind === 'gate' && yb.lat === 21.430531 && yb.workplaceId === 'w1' && asked.length === 0, '고정 자리: ' + JSON.stringify(yb))
    // 경계 면이 없어도 확인해 고정한 두 곳은 늘 그 자리
    for (const [address, lat] of [['KCN Tam Sơn, Từ Sơn, Bắc Ninh', 21.1438976], ['KCN Nam Đình Vũ, Hải Phòng', 20.8157463], ['KCN Yên Phong, Bắc Ninh', 21.1977478]] as const) {
      const got = await parkOnly(address)
      assert(got.kind === 'gate' && got.lat === lat && asked.length === 0, address + ' 고정 자리: ' + JSON.stringify(got))
    }
    for (const address of ['KCN Yên Phong 2, Bắc Ninh', 'KCN Yên Lư, Bắc Giang', 'KCN Bá Thiện II, Vĩnh Phúc']) {
      const none = await parkOnly(address)
      assert(none.kind === 'unresolved' && !none.deferred && !none.failed && String(none.evidence).includes('park:not_in_table') && asked.length === 0, address + ' → 사람 확인: ' + JSON.stringify(none))
    }
  }
  // 실제 성 경계 검사로(2026-12-24 Zalo 재판정에서 공단을 찾고도 '성 밖'으로 버려진 값 그대로): 통합 뒤 새 성 이름·바다를 메운 공단
  const { withinOriginalProvince: within } = await import('./administrativeArea.ts')
  const real = (address: string, places: unknown[]) => resolver.resolveAutoLocation({ id: 1, company: '', location: address, targets: [{ address, workLocationId: null, workplaceId: 'w1' }] },
    { ...deps, async reserve() { return true }, async request() { return [] }, async google() { return { places } }, async googlePark() { return { places } }, intake: true, parkPin: true,
      async withinAdministrativeArea(a: string[], p: { lat: number; lng: number; resolvedAddress?: string }) { return within(a[0]!, a[1] ?? '', p) } } as never)
  const DINH_VU = (await import('./industrialPark.ts')).findIndustrialPark('KCN Đình Vũ, Hải Phòng')!
  for (const [address, ...p] of [
    ['KCN Đình Vũ, Hải Phòng', 'Khu Công Nghiệp Đình Vũ', 'ĐT356, Đông Hải, Hải Phòng 35000', DINH_VU.lat, DINH_VU.lng],
  ] as [string, string, string, number, number][]) {
    const place = { id: 'k', displayName: { text: p[0] }, formattedAddress: p[1], location: { latitude: p[2], longitude: p[3] } }
    const got = await real(address, [place])
    assert(got.kind === 'gate' && got.lat === p[2] && got.resolvedAddress === p[1], address + ' → park: ' + JSON.stringify(got))
    const elsewhere = { ...place, id: 'z', formattedAddress: 'Long Hồ, Vĩnh Long', location: { latitude: 10.2, longitude: 105.95 } }
    assert((await real(address, [elsewhere])).kind === 'unresolved', address + ': same-name park in another province is not used')
    assert((await real(address, [elsewhere, place])).kind === 'gate', address + ': same-name park in another province does not block the right one')
  }
  // 이름은 같은 공단인데 점이 공단 밖 도로에 찍힌 답(대표 2026-12-27, #8446처럼 국도 위)은 쓰지 않고 다음 지도의 정문을 쓴다
  {
    const vsip = 'KCN Đại Đồng Hoàn Sơn, Bắc Ninh', name = 'Khu công nghiệp Đại Đồng Hoàn Sơn'
    const at = (id: string, lat: number, lng: number) => ({ id, displayName: { text: name }, formattedAddress: 'Từ Sơn, Bắc Ninh', location: { latitude: lat, longitude: lng } })
    const ask = (google: unknown[], goong: [number, number] | null) => resolver.resolveAutoLocation({ id: 1, company: '', location: vsip, targets: [{ address: vsip, workLocationId: null, workplaceId: 'w1' }] },
      { ...deps, async reserve() { return true }, async request() { return [] }, async google() { return { places: google } }, async googlePark() { return { places: google } }, intake: true, parkPin: true,
        async goong(action: string) { return !goong ? { predictions: [] } : action === 'autocomplete' ? { predictions: [{ place_id: 'g', structured_formatting: { main_text: name, secondary_text: 'Từ Sơn, Bắc Ninh' } }] }
          : { result: { name, formatted_address: 'Từ Sơn, Bắc Ninh', geometry: { location: { lat: goong[0], lng: goong[1] } } } } },
        async withinAdministrativeArea(a: string[], p: { lat: number; lng: number; resolvedAddress?: string }) { return within(a[0]!, a[1] ?? '', p) } } as never)
    const road = at('road', 21.0922239270001, 105.962810404), gate = [21.10946, 105.99033] as [number, number]
    const right = await ask([road], gate)
    assert(right.kind === 'gate' && right.lat === gate[0], '공단 밖 점은 버리고 다음 지도의 정문: ' + JSON.stringify(right))
    const none = await ask([road], null)
    assert(none.kind === 'unresolved' && String(none.evidence).includes('google:park_off_outline'), '공단 밖 점뿐이면 핀을 찍지 않음: ' + JSON.stringify(none))
    assert((await ask([at('g1', ...gate)], null)).kind === 'gate', '경계선 바로 밖 정문은 그 공단')
  }
  // 구글이 막히면 VietMap → Goong이 같은 공단을 찾는다(대표 2026-12-25). VietMap 검색 답은 2026-10-20 실제 응답 모양(같은 이름 둘 중 분류 있는 실제 공단만)
  {
    const yp = 'KCN Yên Phong mở rộng, Bắc Ninh'
    const vmHits = [
      { ref_id: 'yt', name: 'Khu Công Nghiệp Yên Phong Mở Rộng', address: 'Xã Yên Trung, Tỉnh Bắc Ninh', categories: [] },
      { ref_id: 'yp', name: 'Khu Công Nghiệp Yên Phong Mở Rộng', address: 'Xã Yên Phong, Tỉnh Bắc Ninh', categories: ['6005'] },
      { ref_id: 'y1', name: 'Khu Công Nghiệp Yên Phong 1', address: 'Xã Yên Phong, Tỉnh Bắc Ninh', categories: ['6005'] },
      { ref_id: 'mr', name: 'Khu Công Nghiệp Yên Phong', address: 'Xã Yên Trung, Tỉnh Bắc Ninh', categories: ['6005'] },
    ]
    const calls: string[] = []
    const run = (over: Partial<resolver.ResolverDeps> = {}, company = '') => { calls.length = 0
      return resolver.resolveAutoLocation({ id: 1, company, location: yp, targets: [{ address: yp, workLocationId: null, workplaceId: 'w1' }] }, { ...deps,
        async reserve() { return true }, intake: true, parkPin: true,
        async withinAdministrativeArea(a: string[], p: { lat: number; lng: number; resolvedAddress?: string }) { return within(a[0]!, a[1] ?? '', p) },
        async google() { calls.push('google'); throw new Error('upstream_failed_429') },
        async request(action: string, params: Record<string, string>) { calls.push(`vietmap:${action}:${params.text ?? params.refid}`); return action === 'search' ? vmHits : { lat: 21.23, lng: 106.005, display: 'Xã Yên Phong, Tỉnh Bắc Ninh' } },
        async goong(action: string) { calls.push(`goong:${action}`); return action === 'autocomplete' ? { predictions: [{ place_id: 'g1', structured_formatting: { main_text: 'KCN Yên Phong mở rộng', secondary_text: 'Yên Phong, Bắc Ninh' } }] } : { result: { name: 'KCN Yên Phong mở rộng', formatted_address: 'Yên Phong, Bắc Ninh', geometry: { location: { lat: 21.231, lng: 106.006 } } } } },
        ...over } as never) }
    const vm = await run()
    assert(vm.kind === 'gate' && vm.source === 'VietMap yp (park)' && vm.workplaceId === 'w1', 'Google 한도 → VietMap 공단: ' + JSON.stringify(vm))
    assert(calls.join('|') === 'google|vietmap:search:Khu công nghiệp Yên Phong, Bắc Ninh|vietmap:place:yp', '구글이 먼저, VietMap이 찾으면 Goong은 안 부름: ' + calls.join('|'))
    const g = await run({ async request() { return [] } } as never)
    assert(g.kind === 'gate' && g.source === 'Goong g1 (park)', 'VietMap도 못 찾으면 Goong: ' + JSON.stringify(g))
    // Goong은 한 공단을 여러 줄로 답한다(2026-12-25 실제) — 서로 가까우면 그 공단, 멀리 떨어지면 고르지 않음
    const many = (b: [number, number]) => run({ async request() { return [] }, async goong(action: string, p: Record<string, string>) { return action === 'autocomplete'
      ? { predictions: ['a', 'b'].map((id) => ({ place_id: id, structured_formatting: { main_text: 'Khu Công Nghiệp Yên Phong Mở Rộng', secondary_text: 'Bắc Ninh' } })) }
      : { result: { name: 'Khu Công Nghiệp Yên Phong Mở Rộng', formatted_address: 'Yên Phong, Bắc Ninh', geometry: { location: p.place_id === 'a' ? { lat: 21.23, lng: 106.005 } : { lat: b[0], lng: b[1] } } } } } } as never)
    const near = await many([21.232, 106.007])
    assert(near.kind === 'gate' && near.source === 'Goong a (park)', 'Goong 같은 공단 여러 줄 → 그 공단: ' + JSON.stringify(near))
    assert((await many([21.05, 106.2])).kind === 'gate', 'Goong 같은 이름이 멀리 떨어져 있으면 경계 안인 점만')
    const none = await run({ async request() { return [vmHits[2], vmHits[3]] }, async goong() { return { predictions: [] } } } as never)
    assert(none.kind === 'unresolved' && none.deferred === true, '다른 번호·확장 공단은 쓰지 않고, 구글이 막힌 동안은 보류')
    const twins = await run({ async request(action: string) { return action === 'search' ? [vmHits[1], { ...vmHits[1], ref_id: 'x2' }] : null }, async goong() { return { predictions: [] } } } as never)
    assert(twins.kind === 'unresolved', '같은 이름 실제 공단이 여럿이면 고르지 않음')
    const far = await run({ async request(action: string) { return action === 'search' ? [vmHits[1]] : { lat: 10.2, lng: 105.95, display: 'Vĩnh Long' } }, async goong() { return { predictions: [] } } } as never)
    assert(far.kind === 'unresolved', '다른 성에 찍힌 답은 쓰지 않음')
    const named = await run({}, 'HOTRON')
    assert(named.kind === 'unresolved' && named.deferred === true, '회사 이름이 있는 글은 구글이 막힌 동안 공단으로 대신하지 않고 보류(회사 위치가 먼저)')
    const ok = await run({ async google() { calls.push('google'); return { places: [P('gg', 'Khu công nghiệp Yên Phong mở rộng', 21.23, 106.005)].map((x) => ({ ...x, formattedAddress: 'Yên Phong, Bắc Ninh' })) } } } as never)
    assert(ok.kind === 'gate' && ok.source === 'Google gg (park)' && calls.join() === 'google', '구글이 찾으면 다른 지도는 부르지 않음')
  }
  console.log('autoLocationResolver: industrial park pin passed')
}
