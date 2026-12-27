// 처리 엔진 판정 흐름 시험 — 예전 크롤러 입구(파이썬, #1503 8단계에서 삭제)의 새 공고 판정 사례를 그대로 옮긴 것이다.
// 부품(AI 판독·위치 확인)은 가짜로 넣고, 순서·사유·지점 나누기·동시 실행만 본다.
import { IntakeEngine, employerSegments, workplacesOf, precheckInput, saveBranches, withOverloadRetry, type IntakeDeps, type IntakeJob } from './intakeEngine.ts'

function eq(a: unknown, b: unknown, name: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`)
}

type Calls = string[]
/** 가짜 위치 확인 답에 실제 위치 확인(precheckLocation)처럼 근무지 번호 목록(workplaces)을 붙인다 — 찾은 지점(stores, 없으면 확인한 위치)마다 w1·w2…,
 *  좌표는 가짜 답이 지점마다 준 것(같은 지점 글자 — 가짜 답을 만드는 쪽의 약속일 뿐, 엔진은 번호만 본다). 이미 workplaces가 있으면 그대로. */
export function withWorkplaces(v: Record<string, unknown>): Record<string, unknown> {
  if (!v || v.findable !== true || Array.isArray(v.workplaces)) return v
  const stores = (Array.isArray(v.stores) && v.stores.length ? v.stores : [v.location]).map(String)
  const points = (Array.isArray(v.points) ? v.points : []) as { address?: string }[]
  return { ...v, workplaces: stores.map((address, i) => ({ id: `w${i + 1}`, address,
    point: points.find((p) => p.address === address) ?? (stores.length === 1 && points.length === 1 ? points[0] : null) })) }
}
function deps(over: Partial<IntakeDeps>, calls: Calls = []): IntakeDeps {
  const log = <T>(name: string, v: T) => { calls.push(name); return Promise.resolve(v) }
  if (over.precheck) { const pc = over.precheck; over = { ...over, precheck: (input) => pc(input).then((v) => (v ? withWorkplaces(v as Record<string, unknown>) : v)) } }
  return {
    readCompany: () => log('company', { name: 'Công ty ABC' }),
    readWorkplace: () => log('workplace', { name: '' }),
    readAddresses: () => log('addresses', { addresses: [] }),
    readOccupation: () => log('occupation', { code: '9329', evidence: 'đóng gói' }),
    readWorkDays: () => log('workdays', { work_days: '' }),
    readPoster: () => log('poster', null),
    readAddress: () => log('readAddress', {}),
    precheck: () => log('precheck', withWorkplaces({ findable: true, location: 'Số 1 Lê Lợi, Bắc Ninh' })),
    ...over,
  }
}
const site = (over: IntakeJob = {}): IntakeJob => ({ title: 'Tuyển công nhân', company: 'Công ty ABC', source_text: 'Tuyển công nhân đóng gói', location: 'Bắc Ninh', ...over })
const fb = (over: IntakeJob = {}): IntakeJob => site({ company: '', description: '[source:facebook] x', ...over })

// 1) 정상: 등록 1건, 직업분류가 붙고 원본은 그대로
{
  const job = site()
  const r = await new IntakeEngine(deps({})).decide(job)
  if (r.kind !== 'register') throw new Error(`정상: ${r.kind}`)
  eq(r.jobs.length, 1, '정상 건수')
  eq(r.jobs[0]!.occupation_code, '9329', '직업분류')
  eq(r.jobs[0]!.location, 'Số 1 Lê Lợi, Bắc Ninh', '근무지 칸 없으면 확인한 위치')
  eq(job.occupation_code, undefined, '원본 불변')
}

// 2) 사이트 공고는 회사 이름을 AI로 읽지 않는다, Facebook은 읽는다
{
  const calls: Calls = []
  await new IntakeEngine(deps({}, calls)).decide(site())
  eq(calls.includes('company'), false, '사이트 공고 회사 AI 안 부름')
  const calls2: Calls = []
  const r = await new IntakeEngine(deps({}, calls2)).decide(fb())
  eq(calls2.includes('company'), true, 'Facebook 회사 AI 부름')
  if (r.kind === 'register') eq(r.jobs[0]!.company, 'Công ty ABC', 'Facebook 회사 이름')
}

// 3) AI 장애는 보류(held), 사유는 입구와 같은 글자
for (const [over, reason] of [
  [{ readCompany: () => Promise.resolve(null) }, 'company_ai_unavailable'],
  [{ readAddresses: () => Promise.resolve(null) }, 'address_ai_unavailable'],
  [{ readOccupation: () => Promise.resolve(null) }, 'occupation_ai_unavailable'],
  [{ precheck: () => Promise.resolve({ findable: false, reason: 'google_quota' }) }, 'google_quota'],
] as const) {
  const r = await new IntakeEngine(deps(over as Partial<IntakeDeps>)).decide(fb({ source_text: 'Tuyển ở Số 1 Lê Lợi' }))
  eq([r.kind, 'reason' in r ? r.reason : ''], ['held', reason], `보류 ${reason}`)
}

// 4) 근무일 AI 실패는 등록을 막지 않는다
{
  const r = await new IntakeEngine(deps({ readWorkDays: () => Promise.reject(new Error('x')) as never })).decide(site())
  eq(r.kind, 'register', '근무일 실패 무시')
}

// 4-1) AI가 답했는데 값이 없던 읽기만 입력을 적어 둔다(job._ai_asked → 저장 때 지문, 저장 뒤 보충이 같은 입력을 다시 묻지 않음 — 2단계 중복 제거).
//      실제 사례: Jollibee 서비스 공고 직업분류 ai_none을 저장 뒤 occupation-fill이 같은 원문으로 다시 물음. 오류(못 부름)는 적지 않는다(다시 물어야 함).
{
  const r = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '', evidence: '' }) })).decide(site())
  if (r.kind !== 'register') throw new Error(`분류 불가 등록: ${r.kind}`)
  eq(r.jobs[0]!._ai_asked, { occupation: 'Tuyển công nhân|Tuyển công nhân đóng gói', work_days: 'Tuyển công nhân đóng gói' }, '답 없음 입력 기록')
  const ok = await new IntakeEngine(deps({ readWorkDays: () => Promise.resolve({ work_days: 'Thứ 2 - Thứ 6' }) })).decide(site())
  if (ok.kind === 'register') eq(ok.jobs[0]!._ai_asked, undefined, '값을 얻은 읽기는 기록 없음')
  const err = await new IntakeEngine(deps({ readWorkDays: () => Promise.resolve(null) })).decide(site())
  if (err.kind === 'register') eq(err.jobs[0]!._ai_asked, undefined, '못 부른 읽기는 기록 없음')
}

// 4-2) 제목: 사이트 칸이 없는 원문 글(Facebook)만 직업분류 읽기의 직무 이름(원문 글자 그대로)을 제목으로 — 추가 AI 호출 없음.
//      사이트 공고는 사이트 제목 칸 그대로, 직무 이름이 없으면 수집기 제목 그대로. 분류 불가여도 직무 이름이 있으면 제목으로(2026-12-16 Trung Nguyên — 코드 판독과 제목 추출은 따로).
{
  const titled = deps({ readOccupation: () => Promise.resolve({ code: '9329', evidence: 'đóng gói', title: 'công nhân đóng gói' }) })
  const f = await new IntakeEngine(titled).decide(fb({ title: 'BẮC NINH TUYỂN DỤNG GẤP', source_text: 'BẮC NINH TUYỂN DỤNG GẤP\nTuyển công nhân đóng gói' }))
  if (f.kind === 'register') eq(f.jobs[0]!.title, 'công nhân đóng gói', 'Facebook 제목 = AI 직무 이름')
  const w = await new IntakeEngine(titled).decide(site())
  if (w.kind === 'register') eq(w.jobs[0]!.title, 'Tuyển công nhân', '사이트 제목 칸 그대로')
  const none = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '', evidence: '', title: 'nhân viên phục vụ' }) })).decide(fb({ title: 'T0' }))
  if (none.kind !== 'register') throw new Error('분류 불가 등록')
  eq(none.jobs[0]!.title, 'nhân viên phục vụ', '분류 불가여도 AI 직무 이름이 제목')
  eq((none.jobs[0]!._ai_asked as Record<string, string>).occupation, 'nhân viên phục vụ|Tuyển công nhân đóng gói', '물은 입력 지문은 저장될 제목으로(저장 뒤 보충이 다시 묻지 않음)')
  const untitled = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '', evidence: '', title: '' }) })).decide(fb({ title: 'T0' }))
  if (untitled.kind === 'register') eq(untitled.jobs[0]!.title, 'T0', '직무 이름이 없으면 수집기 제목 그대로')
}
// 4-2b) 모집 직무 목록(대표 2026-12-18 최신 공고 우선 중복 판정): 같은 읽기의 직무 목록(세부 코드 + 원문 직무 이름)을 저장 칸으로 넘긴다(추가 AI 호출 없음).
//       코드가 없으면(분류 불가) 직무 목록도 없음 — DB 중복 판정이 직무 목록 없는 공고를 자동 교체하지 않는다. 모양이 틀린 항목은 버린다.
{
  const roles = [{ code: '5120', role: 'Bếp phụ' }, { code: '5120', role: 'Bếp chính' }]
  const r = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '5120', evidence: 'Bếp', roles: [...roles, { code: 5120, role: 'x' }, 'Bếp'] }) })).decide(site())
  if (r.kind !== 'register') throw new Error(`직무 목록 등록: ${r.kind}`)
  eq(r.jobs[0]!.occupation_roles, roles, '직무 목록 = 같은 읽기의 답(모양 틀린 항목 버림)')
  const none = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '', evidence: '', roles }) })).decide(site())
  if (none.kind === 'register') eq(none.jobs[0]!.occupation_roles, null, '분류 불가면 직무 목록 없음')
  const empty = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '5120', evidence: 'Bếp' }) })).decide(site())
  if (empty.kind === 'register') eq(empty.jobs[0]!.occupation_roles, null, '직무 목록을 못 받으면 없음')
}
// 4-3) 수집 대상 직무(대표 2026-12-22 — 12-14 A안 폐기): 대분류로 가르지 않는다. 전문가·기술자·사무·관리자·생산·서비스 모두 수집하고 위치 결과를 그대로 따른다.
{
  const occ = (code: string) => deps({ readOccupation: () => Promise.resolve({ code, evidence: 'x' }) })
  for (const code of ['2411', '3313', '4110', '4', '1420', '5131', '9329', '7', '']) {
    const r = await new IntakeEngine(occ(code)).decide(site({ title: 'Tuyển kế toán kho' }))
    eq(r.kind, 'register', `대분류 ${code || '없음'} 수집`)
  }
  const lost = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '2512', evidence: 'x' }), precheck: () => Promise.resolve({ findable: false, reason: 'not_found' }) })).decide(site())
  eq(lost.kind === 'register', false, '전문가도 위치 못 찾음은 위치 결과대로')
  eq('reason' in lost && String(lost.reason).startsWith('office_professional'), false, '사무·전문직 사유 없음')
  const quota = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '3', evidence: 'x' }), precheck: () => Promise.resolve({ findable: false, reason: 'google_quota' }) })).decide(site())
  eq(quota.kind, 'held', '기술자도 한도면 보류')
  // 지도 호출: 대분류와 상관없이 위치 확인을 부른다. 분류 장애면 막지 않고 기존 흐름.
  for (const [code, want] of [['4110', 1], ['1420', 1], ['8121', 1]] as const) {
    let maps = 0
    await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code, evidence: 'x' }), precheck: () => { maps++; return Promise.resolve({ findable: true, location: 'Số 9 Trần Phú, Bắc Ninh' }) } })).decide(site())
    eq(String(maps), String(want), `대분류 ${code[0]} 지도 호출 ${want}번`)
  }
  let mapsDown = 0
  const down = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve(null), precheck: () => { mapsDown++; return Promise.resolve({ findable: true, location: 'Số 9 Trần Phú, Bắc Ninh' }) } })).decide(site())
  eq([down.kind, 'reason' in down ? down.reason : '', String(mapsDown)], ['held', 'occupation_ai_unavailable', '1'], '분류 장애는 위치 확인 뒤 보류(기존 흐름)')
}

// 5) 위치 못 찾음 = 사람 확인 보류(review, 대표 2026-12-23 — 예전 제외를 바꿈), 새 근거 없으면 다시 묻지 않는다
{
  const calls: Calls = []
  const r = await new IntakeEngine(deps({ precheck: () => { calls.push('precheck'); return Promise.resolve({ findable: false, reason: 'not_found' }) } }, calls)).decide(site())
  eq([r.kind, 'reason' in r ? r.reason : ''], ['review', 'not_found'], '못 찾음 → 사람 확인')
  eq(calls.filter((c) => c === 'precheck').length, 1, '새 근거 없음 → 한 번만')
}

// 6) 다시 판독: 포스터가 새 주소를 주면 한 번 더 묻고 찾으면 등록
{
  let n = 0
  const r = await new IntakeEngine(deps({
    readPoster: () => Promise.resolve('Địa chỉ: Số 9 Trần Phú, Bắc Ninh'),
    readAddress: (input) => Promise.resolve({ location: String(input.poster_text ?? '') ? 'Số 9 Trần Phú' : '' }),
    precheck: () => Promise.resolve(++n === 1 ? { findable: false, reason: 'not_found' } : { findable: true, location: 'Số 9 Trần Phú, Bắc Ninh' }),
  })).decide(site({ images: ['https://x/p.jpg'] }))
  eq([r.kind, n], ['register', 2], '다시 판독 뒤 등록')
}

// 7) 회사 이름 없음 = 수집 금지(refused), 대행 표시
{
  const r = await new IntakeEngine(deps({ readCompany: () => Promise.resolve({ name: '' }) })).decide(fb())
  eq([r.kind, 'reason' in r ? r.reason : ''], ['refused', 'no_company_text'], '회사 이름 없음')
  const a = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'L', agency: true, workplace_key: 'kcn que vo' }) })).decide(site())
  if (a.kind !== 'register') throw new Error('대행 등록')
  eq([a.jobs[0]!.recruitment_type, a.jobs[0]!.agency_workplace_key], ['agency', 'kcn que vo'], '소개소 표시')
}

// 8) 여러 매장 = 지점별 독립 공고(첫 지점이 확인한 위치와 같을 때만), 응답 이상이면 나누지 않음
{
  const ok = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'A', stores: ['A', 'B', 'C'], unfound: ['D'] }) })).decide(site())
  if (ok.kind !== 'register') throw new Error('지점')
  eq(ok.jobs.map((j) => [j.location, j.branch_location, (j.work_locations as { raw_address: string }[])[0]!.raw_address]), [['A', 'A', 'A'], ['B', 'B', 'B'], ['C', 'C', 'C']], '지점 3개')
  eq(ok.unfound, ['D'], '못 찾은 지점 기록')
  // 대표 2026-12-23: 못 찾은 지점은 찾은 지점에 합치지 않고 그 지점 자기 보류(사람 확인) 공고로 — 좌표 없음, 근무지 번호·따르지 않은 후보 유지
  const part = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'A', workplaces: [{ id: 'w1', address: 'A', point: { lat: 1 } }], unfound: ['D', 'KCN KCN'],
    unfound_stores: [{ address: 'D', workplaceId: 'w2', reasons: ['google:park_mismatch'], google_candidates: ['X | KCN A'] }, { address: 'KCN KCN', workplaceId: 'w3', reasons: ['address:park_unnamed'] }] }) })).decide(site())
  if (part.kind !== 'register') throw new Error('일부 지점')
  eq(part.jobs.map((j) => j.location), ['A'], '찾은 지점만 등록')
  eq(part.deferred.map((d) => [d.reason, d.job.location, d.job.branch_location, d.job._workplace]), [['not_found', 'D', 'D', { id: 'w2', point: null }]], '못 찾은 지점마다 자기 보류(어느 공단인지 모르는 근무지는 보류도 하지 않음)')
  // 2026-12-17 ①: 나누는 기준은 위치 확인이 준 근무지 번호 목록(workplaces) — 주소 글자 순서를 맞춰 보지 않는다
  const byId = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'A',
    workplaces: [{ id: 'w2', address: 'B', point: { lat: 2 } }, { id: 'w3', address: 'C', point: null }] }) })).decide(site())
  if (byId.kind === 'register') eq(byId.jobs.map((j) => [j.branch_location, (j._workplace as { id: string }).id]), [['B', 'w2'], ['C', 'w3']], '근무지 번호 목록대로 나눔')
}

// 9) 근무지 칸 한 줄 + 본문의 다른 곳 하나만 찾음 → 그곳을 근무지로(입구 apply_single_workplace)
{
  const r = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'Số 9 Trần Phú, Bắc Ninh', stores: ['Số 9 Trần Phú, Bắc Ninh'] }) }))
    .decide(site({ work_locations: [{ raw_address: 'Số 1 Lê Lợi, Bắc Ninh' }] }))
  if (r.kind !== 'register') throw new Error('한 곳')
  eq([r.jobs[0]!.location, (r.jobs[0]!.work_locations as { raw_address: string }[])[0]!.raw_address], ['Số 9 Trần Phú, Bắc Ninh', 'Số 9 Trần Phú, Bắc Ninh'], '다른 곳 한 곳')
}

// 10) 서로 기다릴 필요 없는 읽기는 동시에: 직업분류가 위치 확인을 기다리지 않는다
{
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  let occStarted = false
  const p = new IntakeEngine(deps({
    precheck: async () => { await gate; return { findable: true, location: 'L' } },
    readOccupation: () => { occStarted = true; return Promise.resolve({ code: '9329', evidence: 'đóng gói' }) },
  })).decide(site())
  await new Promise((r) => setTimeout(r, 0))
  eq(occStarted, true, '직업분류 동시 시작')
  release()
  eq((await p).kind, 'register', '동시 실행 결과')
}

// 11) 지점 일부 실패: 성공한 지점은 그대로, 실패한 지점만 보류 사유와 함께(전부 실패면 오류 그대로)
{
  const jobs = ['A', 'B', 'C'].map((a) => ({ branch_location: a }))
  let id = 100
  const r = await saveBranches(jobs, async (j) => { if (j.branch_location === 'B') throw new TypeError('x'); return ++id })
  eq([r.firstId, r.saved, r.failed.map((f) => [f.job.branch_location, f.reason])], [101, [101, 102], [['B', 'branch_register_failed: TypeError']]], '지점 일부 실패')
  let threw = ''
  try { await saveBranches(jobs, async () => { throw new RangeError('all') }) } catch (e) { threw = (e as Error).message }
  eq(threw, 'all', '전부 실패면 첫 오류')
}

// 12) AI 과부하(529)만 2·5·10초 뒤 다시, 한도 초과(429)·그 밖의 오류는 바로 올림
{
  const waited: number[] = []
  const sleep = (ms: number) => { waited.push(ms); return Promise.resolve() }
  let n = 0
  eq(await withOverloadRetry(async () => { if (++n < 3) throw new Error('AI HTTP 529: overloaded'); return 'ok' }, undefined, sleep), 'ok', '과부하 뒤 성공')
  eq(waited, [2000, 5000], '기다린 시간')
  waited.length = 0; n = 0
  let msg = ''
  try { await withOverloadRetry(async () => { n++; throw new Error('AI HTTP 529: overloaded') }, undefined, sleep) } catch (e) { msg = (e as Error).message }
  eq([n, waited, msg.startsWith('AI HTTP 529')], [4, [2000, 5000, 10000], true], '세 번 다시 뒤 오류 그대로')
  n = 0
  try { await withOverloadRetry(async () => { n++; throw new Error('AI HTTP 429: rate') }, undefined, sleep) } catch { /* 올림 */ }
  eq(n, 1, '한도 초과는 다시 부르지 않음')
}


// 포스터는 같은 사진을 실행 하나에서 한 번만 읽는다 — 회사 이름(빈 글)·위치(no_company_text)·다시 판독·기존 공고 보완 사본(locate)이 같은 사진을 다시 읽지 않게
// 7-1) 회사 이름 없는 공단 공장 글(대표 2026-12-24): 공장이면 공단 위치로 등록, 식당·가게는 예전 그대로 수집 안 함
{
  const occ = (env: string, code = '8212') => ({ readOccupation: () => Promise.resolve({ code, evidence: 'Tuyển', photo_class: env ? { env } : undefined }) })
  const none = { readCompany: () => Promise.resolve({ name: '' }), readAddresses: () => Promise.resolve({ addresses: ['KCN Quang Châu, Bắc Giang'] }) }
  const run = async (over: Partial<IntakeDeps>, job = fb({ company: 'Nhà tuyển dụng Facebook' })) => { const sent: Record<string, unknown>[] = []
    const r = await new IntakeEngine(deps({ ...none, precheck: (input) => { sent.push(input); return Promise.resolve({ findable: true, kind: 'gate', location: 'KCN Quang Châu, Bắc Giang' }) }, ...over })).decide(job)
    return { r, sent } }
  const ok = await run(occ('nha_may_dien_tu'))
  if (ok.r.kind !== 'register') throw new Error(`이름 없는 공장: ${ok.r.kind}`)
  eq([ok.r.jobs[0]!.company, ok.r.jobs[0]!.location, ok.sent[0]!.no_company, ok.sent[0]!.park_pin], ['', 'KCN Quang Châu, Bắc Giang', true, true], '공장 → 공단 위치, 회사 칸은 비움')
  eq((await run(occ('', '8212'))).r.kind, 'register', '근무환경을 몰라도 생산직이면 공장')
  for (const code of ['21410', '17220', '4110', '1311']) eq((await run(occ('', code))).r.kind, 'register', `근무환경을 몰라도 공단에서 뽑는 엔지니어·사무·관리직이면 공장(${code}, 대표 2026-12-25)`)
  for (const [env, code] of [['nha_hang', '9412'], ['cafe', '8212'], ['', '5131'], ['', '']] as const) {
    const { r, sent } = await run(occ(env, code))
    eq([r.kind, 'reason' in r ? r.reason : '', sent.length], ['refused', 'no_company_text', 0], `가게·식당·업무 불명은 수집 안 함(${env || code || '-'})`)
  }
  const noPark = await run({ ...occ('nha_may'), readAddresses: () => Promise.resolve({ addresses: ['KCN, Bắc Giang'] }) })
  eq([noPark.r.kind, noPark.sent.length], ['refused', 0], '어느 공단인지 모르면 수집 안 함')
  // 번지·길 이름이 있으면 가게·식당도(대표 2026-12-26, 2026-12-26 Facebook 한국 식당 글). 지역뿐이면 예전 그대로 수집 안 함
  const street = await run({ ...occ('nha_hang', '5131'), readAddresses: () => Promise.resolve({ addresses: ['174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh'] }) }, fb({ company: 'Nhà tuyển dụng Facebook', source_text: 'Nhà hàng tuyển phục vụ\n174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh' }))
  eq([street.r.kind, street.r.kind === 'register' ? street.r.jobs[0]!.company : null, street.sent[0]?.no_company, street.sent[0]?.park_pin ?? null], ['register', '', true, null], '식당 + 상세 주소 → 등록, 회사 칸은 비움')
  const city = await run({ ...occ('nha_hang', '5131'), readAddresses: () => Promise.resolve({ addresses: ['TP Bắc Ninh'] }) })
  eq([city.r.kind, 'reason' in city.r ? city.r.reason : '', city.sent.length], ['refused', 'no_company_text', 0], '식당 + 지역뿐 → 수집 안 함')
  const down = await run({ readOccupation: () => Promise.resolve(null) })
  eq([down.r.kind, 'reason' in down.r ? down.r.reason : ''], ['held', 'occupation_ai_unavailable'], '직업분류를 못 읽으면 버리지 않고 보류')
  // 회사 이름이 있는 글: 공장이면 공단 위치 허용 표시, 식당이면 없음
  const named = { readCompany: () => Promise.resolve({ name: 'HOTRON' }) }
  eq([(await run({ ...named, ...occ('nha_may') })).sent[0]!.park_pin, (await run({ ...named, ...occ('nha_hang', '5131') })).sent[0]!.park_pin ?? null], [true, null], '이름 있는 글의 공단 허용은 공장만')
}

{
  const calls: Calls = []
  const e = new IntakeEngine(deps({ readCompany: (t) => { calls.push('company'); return Promise.resolve({ name: t.includes('CÔNG TY') ? 'CÔNG TY XYZ' : '' }) },
    readPoster: () => { calls.push('poster'); return Promise.resolve('CÔNG TY XYZ') },
    precheck: () => { calls.push('precheck'); return Promise.resolve({ findable: false, reason: 'not_found' }) } }, calls))
  const job = fb({ source_text: 'Tuyển gấp', images: ['https://x.fbcdn.net/p.jpg'] })
  await e.decide(job)
  await e.locate(job)
  await e.locate(job)
  eq(calls.filter((c) => c === 'poster').length, 1, '같은 사진은 한 번만 읽음')
}

// 회사 이름이 글·첫 사진에 없고 뒤 사진에만 있음 → 사진을 차례로 읽어 이름이 나온 사진에서 멈춘다(최대 5장). AI에는 원문 + 읽은 사진 글자만 준다.
{
  const asked: string[] = [], read: string[] = []
  const texts: Record<string, string> = { 'https://x.fbcdn.net/1.jpg': 'Tuyển gấp lương cao', 'https://x.fbcdn.net/2.jpg': '', 'https://x.fbcdn.net/3.jpg': 'CÔNG TY TNHH SAO VIỆT', 'https://x.fbcdn.net/4.jpg': 'CÔNG TY KHÁC' }
  const e = new IntakeEngine(deps({
    readCompany: (t) => { asked.push(t); return Promise.resolve({ name: t.includes('SAO VIỆT') ? 'CÔNG TY TNHH SAO VIỆT' : '' }) },
    readPoster: (url) => { read.push(url); return Promise.resolve(texts[url] ?? null) },
  }))
  const job = fb({ source_text: 'Tuyển gấp', images: Object.keys(texts) })
  const r = await e.decide(job)
  if (r.kind !== 'register') throw new Error(`뒤 사진 회사 이름: ${r.kind}`)
  eq(read, ['https://x.fbcdn.net/1.jpg', 'https://x.fbcdn.net/2.jpg', 'https://x.fbcdn.net/3.jpg'], '이름이 나온 사진에서 멈춤(4번째는 읽지 않음)')
  eq(r.jobs[0]!.company, 'CÔNG TY TNHH SAO VIỆT', '뒤 사진의 회사 이름')
  eq(asked[asked.length - 1], 'Tuyển gấp\nTuyển gấp lương cao\nCÔNG TY TNHH SAO VIỆT', 'AI에 준 글 = 원문 + 지금까지 읽은 사진 글자')
  eq(r.jobs[0]!._poster_reads, { 'https://x.fbcdn.net/1.jpg': 'Tuyển gấp lương cao', 'https://x.fbcdn.net/2.jpg': '', 'https://x.fbcdn.net/3.jpg': 'CÔNG TY TNHH SAO VIỆT' }, '읽은 사진 글자를 사진별로 남김(저장 전 대조가 다시 읽지 않게)')
  // 상한: 사진이 6장이어도 5장까지만, 어디에도 없으면 회사 이름 없음(수집 금지)
  const many = Array.from({ length: 6 }, (_, i) => `https://x.fbcdn.net/m${i}.jpg`), seen: string[] = []
  const none = await new IntakeEngine(deps({ readCompany: () => Promise.resolve({ name: '' }), readPoster: (url) => { seen.push(url); return Promise.resolve('Tuyển gấp') } }))
    .decide(fb({ source_text: 'Tuyển gấp', images: many }))
  eq([none.kind, (none as { reason?: string }).reason, seen.length], ['refused', 'no_company_text', 5], '최대 5장, 없으면 회사 이름 없음')
  // 뒤 사진을 못 읽음(일시 오류) → 지금 확인 못 함(보류, 다음에 다시)
  const later = await new IntakeEngine(deps({ readCompany: () => Promise.resolve({ name: '' }), readPoster: (url) => Promise.resolve(url.endsWith('1.jpg') ? '' : null) }))
    .decide(fb({ source_text: 'Tuyển gấp', images: ['https://x.fbcdn.net/1.jpg', 'https://x.fbcdn.net/2.jpg'] }))
  eq([later.kind, (later as { reason?: string }).reason], ['held', 'poster_read_failed'], '뒤 사진 못 읽음 → 보류')
  // 우리 저장소 경로(보류할 때 옮긴 사진)도 읽는다, http 주소는 읽지 않는다
  const paths: string[] = []
  await new IntakeEngine(deps({ readCompany: () => Promise.resolve({ name: '' }), readPoster: (url) => { paths.push(url); return Promise.resolve('') } }))
    .decide(fb({ source_text: 'Tuyển gấp', images: ['http://x/a.jpg', 'facebook/abc.jpg'] }))
  eq(paths, ['facebook/abc.jpg'], '저장소 경로는 읽고 http 주소는 읽지 않음')
}

// 사진 분류(대표 2026-12-14): 직업분류와 같은 AI 호출이 읽은 근무환경·생산 제품이 새 공고에 실리고, 코드가 먼저 있는 글은 단독 호출로 채운다 — 못 불러도 등록은 막지 않는다.
{
  const pc = { env: 'nha_may_nhua', product: null, evidence: 'ép nhựa', v: 1 }
  const calls: Calls = []
  const r = await new IntakeEngine(deps({ readOccupation: () => { calls.push('occupation'); return Promise.resolve({ code: '9329', evidence: 'đóng gói', photo_class: pc }) }, readPhotoClass: () => { calls.push('photoclass'); return Promise.resolve({ photo_class: { ...pc, env: 'cafe' } }) } }, calls)).decide(site())
  if (r.kind !== 'register') throw new Error('사진 분류: 등록 아님')
  eq(r.jobs[0]!.photo_class, pc, '직업분류 호출이 읽은 사진 분류가 공고에 실림')
  eq(calls.includes('photoclass'), false, '같은 호출에서 받았으면 단독 호출 안 함(중복 AI 호출 없음)')
  // 코드가 이미 있는 글: 사진 분류만 단독 호출
  const calls2: Calls = []
  const r2 = await new IntakeEngine(deps({ readPhotoClass: () => { calls2.push('photoclass'); return Promise.resolve({ photo_class: pc }) } }, calls2)).decide(site({ occupation_code: '9329', occupation_evidence: 'đóng gói' }))
  if (r2.kind !== 'register') throw new Error('사진 분류: 코드 있는 글 등록 아님')
  eq([calls2.includes('occupation'), calls2.includes('photoclass'), r2.jobs[0]!.photo_class], [false, true, pc], '코드가 있으면 직업분류는 안 부르고 사진 분류만')
  // 사진 분류 AI를 못 불러도 등록·공개는 막지 않는다(칸은 비워 둠 → 다음 채우기)
  const r3 = await new IntakeEngine(deps({ readPhotoClass: () => Promise.resolve(null) })).decide(site({ occupation_code: '9329', occupation_evidence: 'đóng gói' }))
  if (r3.kind !== 'register') throw new Error('사진 분류 못 불러도 등록은 그대로')
  eq(r3.jobs[0]!.photo_class, undefined, '못 불렀으면 칸 비움')
}

// 2026-12-16 감사 F5: 새 공고는 사이트 근무지 칸이 여러 줄이어도 찾은 지점마다 독립 공고(예전에는 칸 줄 수로 한 공고에 묶었다).
//  이미 등록된 공고의 위치 보완(locate)만 위치 확인에 keep_site_rows를 보내 기존 다중 근무지 줄을 그대로 둔다.
{
  const asked: Record<string, unknown>[] = []
  const three = ['Số 1 Lê Lợi, Bắc Ninh', 'Số 9 Trần Phú, Bắc Ninh', 'Số 3 Ngô Quyền, Bắc Ninh']
  const e = new IntakeEngine(deps({ precheck: (input) => { asked.push(input); return Promise.resolve({ findable: true, location: three[0], stores: three }) } }))
  const r = await e.decide(site({ work_locations: three.map((a) => ({ raw_address: a })) }))
  if (r.kind !== 'register') throw new Error('F5: ' + r.kind)
  eq(r.jobs.map((j) => [j.branch_location, (j.work_locations as unknown[]).length]), three.map((a) => [a, 1]), 'F5 새 공고 다중 근무지 칸 → 지점별 3개')
  eq(asked[0]!.keep_site_rows, undefined, 'F5 새 공고 판정은 칸을 나눔')
  await e.locate(site({ work_locations: three.map((a) => ({ raw_address: a })) }))
  eq(asked[1]!.keep_site_rows, true, 'F5 기존 공고 위치 보완은 칸 그대로')
}

// 2026-12-16 감사 F3: 보류한 지점 하나(branch_location)를 다시 판정할 때 원문 전체를 다시 읽어 다른 지점을 등록 후보로 만들지 않는다 — 그 지점만, 주소 AI도 다시 안 부름
{
  const calls: Calls = []
  const abc = ['Số 1 Lê Lợi, Bắc Ninh', 'Số 9 Trần Phú, Bắc Ninh', 'Số 3 Ngô Quyền, Bắc Ninh']
  const text = `Tuyển công nhân đóng gói\n${abc.join('\n')}`
  const asked: Record<string, unknown>[] = []
  const e = new IntakeEngine(deps({
    readAddresses: () => { calls.push('addresses'); return Promise.resolve({ addresses: abc }) },
    precheck: (input) => { asked.push(input); const list = (input.ai_addresses as string[]) ?? []
      return Promise.resolve({ findable: true, location: list[0], ...(list.length > 1 ? { stores: list } : {}) }) },
  }, calls))
  const b = abc[1]!
  const r = await e.decide(site({ source_text: text, location: b, work_locations: [{ raw_address: b }], branch_location: b }))
  if (r.kind !== 'register') throw new Error('F3: ' + r.kind)
  eq(r.jobs.map((j) => j.branch_location), [b], 'F3 보류 지점 하나만 등록 후보')
  eq([calls.includes('addresses'), asked[0]!.ai_addresses], [false, [b]], 'F3 주소 AI 다시 안 부르고 그 지점만 위치 확인')
  // 지점이 정해지지 않은 새 글은 예전대로 원문 전체를 읽어 지점마다 나눈다
  const fresh = await e.decide(site({ source_text: text }))
  eq(fresh.kind === 'register' ? fresh.jobs.map((j) => j.branch_location) : fresh.kind, abc, 'F3 새 글은 지점 3개')
}

// 2026-12-16 크롤링 마무리 ③(LG·JMT): 사이트 칸이 짧은 지역(공단 이름만)이고 위치 확인이 원문의 자세한 주소로 좌표를 확정했으면
//  확정한 주소를 근무지 줄로 — 저장 뒤 위치 쓰기가 그 주소 글자로 좌표를 이어 받는다(buildPayload _intake_points). 다른 지점 좌표는 쓰지 않는다.
{
  const point = { address: 'Lô C2, KCN Quế Võ, Bắc Ninh', lat: 21.1, lng: 106.1 }
  const r = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: point.address, points: [point] }) }))
    .decide(site({ work_locations: [{ raw_address: 'KCN Quế Võ' }] }))
  if (r.kind !== 'register') throw new Error('③ ' + r.kind)
  eq([r.jobs[0]!.location, (r.jobs[0]!.work_locations as { raw_address: string }[])[0]!.raw_address, r.jobs[0]!._workplace], [point.address, point.address, { id: 'w1', point }], '③ 확정 주소가 근무지 줄, 좌표는 근무지 번호에')
  // 여러 지점이면 이 길을 쓰지 않는다(지점 나누기가 맡음)
  const many = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'A', stores: ['A', 'B'], points: [{ address: 'A', lat: 1, lng: 1 }] }) }))
    .decide(site({ work_locations: [{ raw_address: 'KCN Quế Võ' }] }))
  if (many.kind === 'register') eq(many.jobs.map((j) => j.branch_location), ['A', 'B'], '③ 여러 지점은 지점별')
}

// 2026-12-16 ④(ATINO): 보류 줄에 남은 지난 판독의 코드는 같은 판독기 판일 때만 다시 쓴다 — 판이 다르거나 없으면 다시 읽는다.
{
  const calls: Calls = []
  const read = () => { calls.push('occupation'); return Promise.resolve({ code: '52302', evidence: 'Thu ngân' }) }
  const held = site({ occupation_code: '42119', occupation_evidence: 'Thu ngân' })
  // 대표 2026-12-21: 다시 읽은 코드의 대분류(5)가 지난 판정(4)과 다르면 등록 가능으로 넘기지 않고 판정 불일치(사람 확인 review)
  const old = await new IntakeEngine(deps({ readOccupation: read, occupationVersion: 'v2' })).decide(held)
  eq([old.kind, 'reason' in old ? old.reason : '', calls.length, old.kind === 'review' ? old.job._occupation_inconsistent : ''],
    ['review', 'occupation_inconsistent', 1, '42119→52302'], '④ 판이 없는 예전 코드는 다시 읽고, 대분류가 다르면 판정 불일치')
  const sameGroup = await new IntakeEngine(deps({ readOccupation: read, occupationVersion: 'v2' })).decide(site({ occupation_code: '52301', occupation_evidence: 'Thu ngân' }))
  if (sameGroup.kind !== 'register') throw new Error('④ 같은 대분류 ' + sameGroup.kind)
  eq([calls.length, sameGroup.jobs[0]!.occupation_code, sameGroup.jobs[0]!._occupation_v], [2, '52302', 'v2'], '④ 같은 대분류면 다시 읽은 코드로 등록')
  const same = await new IntakeEngine(deps({ readOccupation: read, occupationVersion: 'v2' })).decide({ ...held, _occupation_v: 'v2' })
  if (same.kind !== 'register') throw new Error('④ 같은 판 ' + same.kind)
  eq([calls.length, same.jobs[0]!.occupation_code], [2, '42119'], '④ 같은 판이면 다시 묻지 않음(정상 판독 재사용)')
}

// 대표 2026-12-21 #1681 3단계: 같은 이름의 장소가 여러 곳이라 못 찾았으면 '못 찾음 제외'가 아니라 사람 확인(review — 자동 재검색 없음).
//  같은 이름 후보 여럿이 아닌 못 찾음도 사람 확인(사유 not_found, 대표 2026-12-23). (CPT Group 원문 — Google 후보 공장 02·03·STEEL)
{
  const miss = (codes: string[]) => () => Promise.resolve({ findable: false, reason: 'not_found', trace: { reasons: codes } })
  const many = await new IntakeEngine(deps({ precheck: miss(['google:short_name_ambiguous', 'goong:no_address_query', 'administrative_boundary:mismatch']) })).decide(site())
  eq([many.kind, 'reason' in many ? many.reason : ''], ['review', 'location_ambiguous'], '같은 이름 여러 곳 → 사람 확인')
  for (const c of ['google:multiple_no_street', 'goong:multiple_no_street_match', 'vietmap:multiple_same_street', 'google:multiple_typo_name', 'google:multiple_shared_name', 'google:shared_name_unclear']) {
    const r = await new IntakeEngine(deps({ precheck: miss([c]) })).decide(site())
    eq([r.kind, 'reason' in r ? r.reason : ''], ['review', 'location_ambiguous'], `같은 이름 여러 곳 ${c}`)
  }
  const none = await new IntakeEngine(deps({ precheck: miss(['google:no_core_name', 'vietmap:no_verified_match']) })).decide(site())
  eq([none.kind, 'reason' in none ? none.reason : ''], ['review', 'not_found'], '이름 없는 못 찾음도 사람 확인')
  const bare = await new IntakeEngine(deps({ precheck: miss(['address:park_unnamed']) })).decide(site())
  eq([bare.kind, 'reason' in bare ? bare.reason : ''], ['refused', 'park_unnamed'], '어느 공단인지 안 적힌 주소 → 수집 안 함(대표 2026-12-25)')
  const quota = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: false, reason: 'google_quota', trace: { reasons: ['google:short_name_ambiguous'] } }) })).decide(site())
  eq([quota.kind, 'reason' in quota ? quota.reason : ''], ['held', 'google_quota'], '한도·장애는 그대로 보류')
}

// 2026-12-16 ⑤(Trung Nguyên): 수집기 제목이 주소 줄이고 AI가 직무 이름을 주지 않았으면 같은 읽기의 근거 구절(원문 그대로)을 제목으로 — 근거도 없으면 그대로.
{
  const addr = 'TRUNG NGUYÊN COFFEE - 09 NGỌC HÂN CÔNG CHÚA, TP. BẮC NINH'
  const text = `${addr}\nTuyển NHÂN VIÊN PHỤC VỤ`
  const r = await new IntakeEngine(deps({
    readAddresses: () => Promise.resolve({ addresses: [addr] }),
    readOccupation: () => Promise.resolve({ code: '51312', evidence: 'NHÂN VIÊN PHỤC VỤ', title: '' }),
    precheck: () => Promise.resolve({ findable: true, location: addr }),
  })).decide(fb({ title: addr, source_text: text }))
  if (r.kind !== 'register') throw new Error('⑤ ' + r.kind)
  eq(r.jobs[0]!.title, 'NHÂN VIÊN PHỤC VỤ', '⑤ 주소 제목 → 원문 직무 구절')
  const plain = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '51312', evidence: 'NHÂN VIÊN PHỤC VỤ', title: '' }) }))
    .decide(fb({ title: 'Quán cà phê tuyển gấp', source_text: 'Quán cà phê tuyển gấp\nNHÂN VIÊN PHỤC VỤ' }))
  if (plain.kind === 'register') eq(plain.jobs[0]!.title, 'Quán cà phê tuyển gấp', '⑤ 주소가 아닌 제목은 그대로')
}

// 2026-12-16 ①(AN café·BOSCH): 원문 목록 줄의 매장들을 위치 확인이 각각 찾으면 매장마다 독립 공고 — 주소·좌표는 지점별, 제목·직업분류·급여는 같은 글이라 같다.
{
  const shops = ['Số 2 Võ Cường, Bắc Ninh', 'Số 5 Ngô Sĩ Liên, Bắc Ninh', 'Số 7 Lý Thái Tổ, Bắc Ninh', 'Số 1 Trần Phú, Từ Sơn, Bắc Ninh']
  const r = await new IntakeEngine(deps({
    readAddresses: () => Promise.resolve({ addresses: shops }),
    readOccupation: () => Promise.resolve({ code: '51312', evidence: 'pha chế', title: 'nhân viên pha chế' }),
    precheck: () => Promise.resolve({ findable: true, location: shops[0], stores: shops, points: shops.map((a, i) => ({ address: a, lat: 21 + i / 100, lng: 106 })) }),
  })).decide(fb({ title: 'AN café tuyển', source_text: `AN café tuyển nhân viên pha chế\n${shops.join('\n')}`, salary_text: '25k/giờ' }))
  if (r.kind !== 'register') throw new Error('① ' + r.kind)
  eq(r.jobs.map((j) => (j.work_locations as { raw_address: string }[])[0]!.raw_address), shops, '① 매장마다 공고, 주소 각각')
  eq([...new Set(r.jobs.map((j) => `${j.title}|${j.occupation_code}|${j.salary_text}`))], ['nhân viên pha chế|51312|25k/giờ'], '① 제목·직업분류·급여 같음')
}

console.log('intakeEngine: 판정 흐름 시험 통과')

// 2026-12-17 판정 구조 개선 ① 근무지 번호: 엔진은 위치 확인 단계가 붙여 준 번호 목록(verdict.workplaces)만 쓴다 — 주소 글자로 좌표를 고르지 않는다.
{
  const p1 = { address: 'Lô C2, KCN Quế Võ, Bắc Ninh', lat: 21.1, lng: 106.1 }
  // 근무지 주소와 좌표 주소 글자가 달라도 번호로 묶인 좌표 그대로
  eq(workplacesOf({ findable: true, workplaces: [{ id: 'w1', address: 'KCN Quế Võ, Bắc Ninh', point: p1 }] }), [{ id: 'w1', address: 'KCN Quế Võ, Bắc Ninh', point: p1 }], '① 번호로 묶인 좌표')
  // 같은 글자의 좌표가 응답에 있어도 번호 목록에 없는 좌표는 쓰지 않는다(글자 대조 없음)
  eq(workplacesOf({ findable: true, points: [p1], workplaces: [{ id: 'w1', address: p1.address, point: null }] })[0]!.point, null, '① 번호에 없는 좌표는 안 씀')
  eq(workplacesOf({ findable: true, workplaces: [{ id: 'w1', address: 'A', point: null }] }, 2)[0]!.id, 'e2-w1', '① 업체별 판정은 업체 순번이 번호 앞에(업체끼리 번호 안 겹침)')
  const r = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'Số 9 Trần Phú, Bắc Ninh',
    workplaces: [{ id: 'w1', address: 'Số 9 Trần Phú, Bắc Ninh', point: { address: 'Số 9 Trần Phú, Bắc Ninh, Việt Nam', lat: 3, lng: 3 } }] }) }))
    .decide(site({ work_locations: [{ raw_address: 'Trần Phú' }] }))
  if (r.kind !== 'register') throw new Error('① ' + r.kind)
  eq([(r.jobs[0]!._workplace as { id: string; point: { lat: number } }).id, (r.jobs[0]!._workplace as { point: { lat: number } }).point.lat], ['w1', 3], '① 근무지 줄 글자가 달라도 확정 좌표 유지')
  const a = { address: 'A', lat: 1, lng: 1 }, b = { address: 'B', lat: 2, lng: 2 }
  const many = await new IntakeEngine(deps({ precheck: () => Promise.resolve({ findable: true, location: 'A', stores: ['A', 'B'], points: [b, a],
    workplaces: [{ id: 'w1', address: 'A', point: a }, { id: 'w2', address: 'B', point: b }] }) })).decide(site({ source_text: 'A và B' }))
  if (many.kind !== 'register') throw new Error('① many ' + many.kind)
  eq(many.jobs.map((j) => [j.branch_location, (j._workplace as { id: string }).id, (j._workplace as { point: { lat: number } }).point.lat]), [['A', 'w1', 1], ['B', 'w2', 2]], '① 지점별 자기 번호·좌표')
}

// ② 고용주가 여럿인 글: 업체마다 글 부분 + 공통 부분으로 따로 판정 — 회사·근무지·직무가 섞이지 않는다
{
  const body = 'CTY AAA PACK - KCN QV1\nNgày 350\nCTY BBB TECH - KCN QV2\nNgày 330\nLH/Zalo: 0900000000'
  const parts = employerSegments(body, [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH' }], 'LH/Zalo')
  eq(parts, ['CTY AAA PACK - KCN QV1\nNgày 350\nLH/Zalo: 0900000000', 'CTY BBB TECH - KCN QV2\nNgày 330\nLH/Zalo: 0900000000'], '② 업체별 부분 + 공통 연락처')
  eq(employerSegments(body, [{ name: 'X', start: 'CTY BBB TECH' }, { name: 'Y', start: 'CTY AAA PACK' }], null), [], '② 순서가 어긋나면 나누지 않음')
  eq(employerSegments(body, [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }], null), [], '② 업체 하나는 나누지 않음')
  const seen: string[] = []
  const r = await new IntakeEngine(deps({
    readCompany: (text) => Promise.resolve(text === body
      ? { name: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH' }], shared_from: 'LH/Zalo' }
      : { name: text.startsWith('CTY BBB') ? 'CTY BBB TECH' : 'CTY AAA PACK' }),
    readAddresses: (text) => { seen.push(text); return Promise.resolve({ addresses: [text.includes('QV2') ? 'KCN QV2' : 'KCN QV1'] }) },
    precheck: (input) => { const at = (input.ai_addresses as string[])[0]!; return Promise.resolve({ findable: true, location: at, points: [{ address: at, lat: at.endsWith('2') ? 2 : 1, lng: 1 }] }) },
  })).decide(fb({ source_text: body }))
  if (r.kind !== 'register') throw new Error('② ' + r.kind)
  eq(r.jobs.map((j) => [j.company, j.location, (j._workplace as { point: { lat: number } }).point.lat]), [['CTY AAA PACK', 'KCN QV1', 1], ['CTY BBB TECH', 'KCN QV2', 2]], '② 업체별 공고, 근무지·좌표 섞이지 않음')
  eq(seen.every((t) => !(t.includes('QV1') && t.includes('QV2'))), true, '② 업체마다 자기 부분만 읽음')
  eq(r.parts?.map((p) => p.kind), ['register', 'register'], '② 업체별 결과 기록')
  eq(r.jobs.map((j) => (j._workplace as { id: string }).id), ['e1-w1', 'e2-w1'], '② 업체끼리 근무지 번호가 겹치지 않음')
  // ③ 같은 공단 글자의 다른 업체가 저장 때 같은 공고로 판정되지 않게: 둘째 업체부터 원본 식별자에 업체 순번, 업체 공고는 자기 지점 글자를 가짐
  const same = await new IntakeEngine(deps({
    readCompany: (text) => Promise.resolve(text === body
      ? { name: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH' }] }
      : { name: text.startsWith('CTY BBB') ? 'CTY BBB TECH' : 'CTY AAA PACK' }),
    readAddresses: () => Promise.resolve({ addresses: ['KCN Quế Võ 1'] }),
    precheck: () => Promise.resolve({ findable: true, location: 'KCN Quế Võ 1', points: [{ address: 'KCN Quế Võ 1', lat: 1, lng: 1 }] }),
  })).decide(fb({ source_text: body }))
  if (same.kind !== 'register') throw new Error('③ ' + same.kind)
  eq(same.jobs.map((j) => [j.company, j._segment, j.branch_location]), [['CTY AAA PACK', 1, 'KCN Quế Võ 1'], ['CTY BBB TECH', 2, 'KCN Quế Võ 1']], '③ 같은 공단 두 업체 = 업체 순번·자기 지점 글자')
  eq(same.workplaces?.map((w) => w.id), ['e1-w1', 'e2-w1'], '③ 처음 확정한 근무지 목록(대조 기준)')
  // 한 업체라도 지금 확인 못 함이면 원래 글 전체를 보류(업체 부분만 남기지 않음)
  const half = await new IntakeEngine(deps({
    readCompany: (text) => Promise.resolve(text === body
      ? { name: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH' }] }
      : { name: text.startsWith('CTY BBB') ? 'CTY BBB TECH' : 'CTY AAA PACK' }),
    precheck: (input) => Promise.resolve(String(input.source_text).startsWith('CTY BBB') ? { findable: false, reason: 'google_quota' } : { findable: true, location: 'A' }),
  })).decide(fb({ source_text: body }))
  eq([half.kind, 'job' in half ? half.job.source_text : ''], ['held', body], '③ 보류는 원래 글 전체')
}

// 2026-12-17 보류 지점은 그 업체·근무지 번호로 만든다 — 두 번째 업체의 일부 지점만 보류돼도 첫 업체 정보가 섞이지 않는다
{
  const body = 'CTY AAA PACK - KCN QV1\nNgày 350\nCTY BBB TECH - Lô 7 KCN Yên Phong; Lô 9 KCN VSIP\nNgày 330\nLH/Zalo: 0900000000'
  const r = await new IntakeEngine(deps({
    readCompany: (text) => Promise.resolve(text === body
      ? { name: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH' }], shared_from: 'LH/Zalo' }
      : { name: text.startsWith('CTY BBB') ? 'CTY BBB TECH' : 'CTY AAA PACK' }),
    precheck: (input) => Promise.resolve(String(input.source_text).startsWith('CTY BBB')
      ? { findable: true, location: 'Lô 7 KCN Yên Phong', workplaces: [{ id: 'w1', address: 'Lô 7 KCN Yên Phong', point: { lat: 7, lng: 7 } }],
          deferred_stores: [{ address: 'Lô 9 KCN VSIP', reason: 'google_quota', workplaceId: 'w2' }] }
      : { findable: true, location: 'KCN QV1', workplaces: [{ id: 'w1', address: 'KCN QV1', point: { lat: 1, lng: 1 } }] }),
  })).decide(fb({ source_text: body }))
  if (r.kind !== 'register') throw new Error('보류 지점 ' + r.kind)
  eq(r.jobs.map((j) => [j.company, (j._workplace as { id: string }).id]), [['CTY AAA PACK', 'e1-w1'], ['CTY BBB TECH', 'e2-w1']], '보류 지점: 찾은 지점은 업체별 등록')
  const d = r.deferred[0]!
  eq([r.deferred.length, d.job.company, d.job.branch_location, (d.job._workplace as { id: string }).id, d.job._segment, String(d.job.source_text).includes('CTY AAA')],
    [1, 'CTY BBB TECH', 'Lô 9 KCN VSIP', 'e2-w2', 2, false], '보류 지점 = 두 번째 업체 자기 정보·자기 근무지 번호(첫 업체 글 없음)')
}

// ③ 채용 글이 아님(학원·상품 광고): 직업분류 읽기가 not_hiring → 지도 조회 없이 수집 안 함. 채용 글은 그대로.
{
  const calls: Calls = []
  const r = await new IntakeEngine(deps({ readOccupation: () => Promise.resolve({ code: '', evidence: '', not_hiring: true }) }, calls)).decide(fb({ source_text: 'Khóa học tiếng Trung' }))
  eq([r.kind, 'reason' in r ? r.reason : '', calls.includes('precheck')], ['refused', 'not_job_posting', false], '③ 광고는 수집 안 함, 지도 호출 없음')
  const ok = await new IntakeEngine(deps({})).decide(fb())
  eq(ok.kind, 'register', '③ 채용 글은 그대로 등록 가능')
}
console.log('intakeEngine 2026-12-17 판정 구조(근무지 번호·업체 분리·채용 글 아님) — 통과')

// 2026-12-17 ⑤ 꾸밈 글자 원문(Facebook 원문 26 — 실제 글과 같은 모양): AI가 보통 글자로 답한 주소·회사가 원문 대조를 통과한다, 받은 글은 그대로
{
  const styled = 'Cửa hàng quần áo tuyển nhân viên\n𝐇𝐈𝐄𝐔 𝐉𝐈𝐆𝐌𝐄𝐍\nĐ𝐢̣𝐚 đ𝐢𝐞̂̉𝐦 : 𝟏𝟐𝟗 𝐓𝐫𝐚̂̀𝐧 𝐇𝐮̛𝐧𝐠 Đ𝐚̣𝐨 - 𝐓𝐢𝐞̂̀𝐧 𝐀𝐧 - 𝐓𝐏 𝐁𝐍'
  const job = fb({ source_text: styled })
  const seen: string[] = []
  const r = await new IntakeEngine(deps({
    readCompany: (body) => { seen.push(body); return Promise.resolve({ name: 'HIEU JIGMEN' }) },
    readAddresses: () => Promise.resolve({ addresses: ['129 Trần Hưng Đạo - Tiền An - TP BN'] }),
    precheck: (input) => Promise.resolve({ findable: true, location: String((input.ai_addresses as string[] | undefined)?.[0] ?? '') }),
  })).decide(job)
  eq([r.kind, r.kind === 'register' ? r.jobs[0]!.company : '', r.kind === 'register' ? r.jobs[0]!.location : ''], ['register', 'HIEU JIGMEN', '129 Trần Hưng Đạo - Tiền An - TP BN'], '꾸밈 글자 원문 → 보통 글자 답이 대조 통과')
  eq(seen[0]?.includes('129 Trần Hưng Đạo'), true, 'AI에는 보통 글자로 보낸다')
  eq(job.source_text, styled, '받은 글(보관 원문)은 그대로')
}
console.log('intakeEngine 2026-12-17 꾸밈 글자 원문 — 통과')

// 사진만 있는 글(대표 2026-12-23, Zalo 채용 방): 사진 글자를 원문으로 써서 글 있는 공고와 같은 판정을 거친다.
//  못 읽으면 보류(다음에 다시), 사진에 글자가 없으면 수집 안 함, 글이 있으면 이 경로를 타지 않는다.
{
  const shots: Record<string, string> = { 'https://a.zadn.vn/1.jpg': 'CÔNG TY TNHH SAO VIỆT tuyển công nhân đóng gói', 'https://a.zadn.vn/2.jpg': 'Liên hệ 0912 345 678' }
  const read: string[] = []
  const r = await new IntakeEngine(deps({ readCompany: (t) => Promise.resolve({ name: t.includes('SAO VIỆT') ? 'CÔNG TY TNHH SAO VIỆT' : '' }),
    readPoster: (url) => { read.push(url); return Promise.resolve(shots[url] ?? null) } }))
    .decide({ title: '', company: '', source_text: '', location: '', _company_from_text: true, images: Object.keys(shots) })
  if (r.kind !== 'register') throw new Error(`사진만 있는 글: ${r.kind} ${(r as { reason?: string }).reason}`)
  eq(r.jobs[0]!.source_text, 'CÔNG TY TNHH SAO VIỆT tuyển công nhân đóng gói\nLiên hệ 0912 345 678', '사진 글자 = 원문')
  eq(r.jobs[0]!.company, 'CÔNG TY TNHH SAO VIỆT', '사진 글자에서 회사 이름')
  eq(read.length, 2, '사진은 한 번씩만 읽음')
  const held = await new IntakeEngine(deps({ readPoster: () => Promise.resolve(null) }))
    .decide({ source_text: '', company: '', _company_from_text: true, images: ['https://a.zadn.vn/1.jpg'] })
  eq([held.kind, (held as { reason?: string }).reason], ['held', 'poster_read_failed'], '못 읽으면 보류')
  const blank = await new IntakeEngine(deps({ readPoster: () => Promise.resolve('  ') }))
    .decide({ source_text: '', company: '', _company_from_text: true, images: ['https://a.zadn.vn/1.jpg'] })
  eq([blank.kind, (blank as { reason?: string }).reason], ['refused', 'poster_no_text'], '사진에 글자 없음 → 수집 안 함')
  const calls: Calls = []
  await new IntakeEngine(deps({}, calls)).decide(fb({ images: ['https://a.zadn.vn/1.jpg'] }))
  eq(calls.filter((c) => c === 'poster').length, 0, '글이 있으면 사진을 원문으로 읽지 않음')
}
// 수집기가 붙인 출처 표시만 있는 설명은 빈 글이다. 사진에서 연락처·마감을 읽고, 원문이 사진에서 왔다는 표시를 남긴다. 다시 판정해도 사진을 또 읽지 않는다.
{
  let n = 0
  const engine = new IntakeEngine(deps({ readPoster: () => { n++; return Promise.resolve('Tuyển công nhân\nHạn nộp hồ sơ: 05/01/2027\nHotline 0912.345.678\nZalo: 0987 654 321\nMã 0972 000000') } }))
  const raw = { source: 'zalo', source_text: null, description: '[source:zalo] ', employer_phone: '', images: ['zalo/a.jpg'] }
  const { job, stop } = await engine.withPosterText(raw)
  eq([stop, job.employer_phone, job.contact_zalo, job.application_deadline, job._source_from_poster], [undefined, '0912345678', '0987654321', '2027-01-05', true], '사진에서 읽은 연락처·마감·출처')
  if (!String(job.description).startsWith('[source:zalo] Tuyển')) throw new Error('출처 표시 유지')
  eq([(await engine.withPosterText(job)).job === job, n, raw.source_text], [true, 1, null], '원문이 생긴 글은 그대로, 받은 글은 바꾸지 않음')
  const none = { source: 'zalo', description: '[source:zalo] ' }
  eq((await engine.withPosterText(none)).job === none, true, '사진도 없으면 그대로')
}
console.log('intakeEngine 2026-12-23 사진만 있는 글 — 통과')
// 지도 후보 AI 판정은 모든 수집원에(대표 2026-12-25)
eq(['zalo', 'facebook', 'muaban', 'chotot'].map((source) => precheckInput({ source }).place_ai), [true, true, true, true], '지도 후보 AI는 모든 수집원(대표 2026-12-25)')
console.log('intakeEngine 2026-12-24 지도 후보 AI 모든 수집원 — 통과')
