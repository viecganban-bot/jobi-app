// 크롤링 받는 곳(api/intake.js)·실행부(api/_lib/intake-runtime.mjs) 시험 — 작업 그룹 #1503 4단계.
// 실제 AI·지도·DB는 부르지 않는다: 열쇠 확인, 받지 않는 칸, DB 통로가 기존 표·입구를 같은 모양으로 부르는지, 원문 1건이 끝까지 가는지.
import { createIntakeHandler, cleanJob, postedOn, DRY_RUN_MODELS, receiveKeyName, RETRY_ROOM_MS } from './intake.js'
import { readFileSync } from 'node:fs'
import { channelFor, holdName, usesIntake } from './_lib/intake-store.ts'
import { archivedSource, countingCalls, readOnlyDb, workplaceAudit, downloadImage, intakeDb, intakeDeps, readPosterText, receiveOne, replayCheck, replayOne, replaySources, storePostImages, tryOne } from './_lib/intake-runtime.mjs'
import { readPlaceByAi } from '../scripts/ocr/read-place-ai.mjs'
import { IMAGE_GONE } from './_lib/intake-finish.mjs'

/** 가짜 위치 확인 답에 실제 위치 확인(precheckLocation)처럼 근무지 번호 목록(workplaces)을 붙인다(2026-12-17 ①) — 찾은 지점마다 w1·w2…, 좌표는 가짜 답이 지점마다 준 것. 이미 있으면 그대로. */
const withWorkplaces = (v: any) => {
  if (!v || v.findable !== true || Array.isArray(v.workplaces)) return v
  const stores = (Array.isArray(v.stores) && v.stores.length ? v.stores : [v.location]).map(String)
  const points = Array.isArray(v.points) ? v.points : []
  return { ...v, workplaces: stores.map((address: string, i: number) => ({ id: `w${i + 1}`, address,
    point: points.find((p: any) => p.address === address) ?? (stores.length === 1 && points.length === 1 ? points[0] : null) })) }
}
const wpPre = (f: any) => (f ? (input: any) => Promise.resolve(f(input)).then(withWorkplaces) : f)

function assert(c: unknown, m: string) { if (!c) throw new Error(`FAIL: ${m}`) }
const same = (a: unknown, b: unknown, m: string) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}\n  got ${JSON.stringify(a)}\n want ${JSON.stringify(b)}`)

// ── 받기 전용 열쇠 ─────────────────────────────────────────────────────────────────────────────────
const KEY_A = 'a'.repeat(40), KEY_B = 'b'.repeat(48)
const KEYS = `muaban:${KEY_A}, facebook:${KEY_B},short:abc,BAD NAME:${'c'.repeat(40)}`
same(receiveKeyName(KEY_A, KEYS), 'muaban', '맞는 열쇠 → 그 수집기 이름')
same(receiveKeyName(KEY_B, KEYS), 'facebook', '수집기마다 다른 열쇠')
same(receiveKeyName('abc', KEYS), null, '짧은 열쇠는 설정에 있어도 쓰지 않는다')
same(receiveKeyName('c'.repeat(40), KEYS), null, '이름 모양이 틀린 항목은 쓰지 않는다')
same(receiveKeyName(KEY_A.slice(0, 39), KEYS), null, '한 글자라도 다르면 거절')
same(receiveKeyName('', KEYS), null, '빈 열쇠 거절')
same(receiveKeyName(KEY_A, ''), null, '설정이 없으면 아무도 못 연다')
same(receiveKeyName(KEY_A, undefined as never), receiveKeyName(KEY_A, process.env.INTAKE_RECEIVE_KEYS), '기본값은 환경 설정')

// ── 받지 않는 칸 ───────────────────────────────────────────────────────────────────────────────────
same(cleanJob({ source: 'muaban', source_text: '원문', title: 't', job_id: 7, refresh: true, update_fields: ['active'], channel: 'admin', _recheck: true, _ai_addresses: ['x'], _company_from_text: true }),
  { source: 'muaban', source_text: '원문', title: 't', _company_from_text: true }, '기존 공고 지정 수정·경로 이름·안쪽 표시는 받지 않는다')
same(cleanJob({ source: 'muaban', title: 't' }), null, '원문 없는 요청 거절')
same(cleanJob({ source_text: '원문' }), null, '수집원 없는 요청 거절')
same(cleanJob({ source: 'zalo', images: ['https://a.zadn.vn/1.jpg'] }), { source: 'zalo', images: ['https://a.zadn.vn/1.jpg'] }, '글 없이 사진만 있는 글은 받는다(엔진이 사진 글자를 원문으로)')
same(cleanJob({ source: 'zalo', images: ['', ' '] }), null, '빈 사진 주소만 있으면 거절')
{
  // 화면에서 뜬 사진(data:)은 사진 모양만 받고, 대표 이미지 칸에는 두지 않는다
  const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`
  same(cleanJob({ source: 'zalo', image_url: jpg, images: [jpg, 'data:text/html;base64,AAAA', 'data:image/jpeg;base64,AAAA'] }), { source: 'zalo', images: [jpg] }, 'data: 사진')
  same(cleanJob({ source: 'zalo', images: ['data:image/svg+xml;base64,AAAA'] }), null, '사진이 아닌 data:만 있으면 거절')
}
same(cleanJob([{ source: 'x', source_text: 'y' }]), null, '목록은 받지 않는다(한 번에 1건)')
same(cleanJob(null), null, '빈 요청 거절')
same(cleanJob({ source: 'facebook', source_text: '원문', occupation_roles: [{ code: '5120', role: 'Bếp' }] }), { source: 'facebook', source_text: '원문' }, '직무 목록은 받는 곳의 직업분류 읽기만 정한다(수집기 값 버림)')
same(cleanJob({ source: 'facebook', source_text: '원문', source_posted_on: '2026-12-15' })?.source_posted_on, '2026-12-15', '원문 게시일은 날짜 모양이면 받는다')
same('source_posted_on' in (cleanJob({ source: 'facebook', source_text: '원문', source_posted_on: '3 ngày trước' }) ?? {}), false, '상대시간·다른 모양은 버린다(공고는 받음)')
{
  const now = new Date('2026-12-18T20:00:00Z')   // 베트남 12-19 03:00
  same(postedOn('2026-12-19', now), '2026-12-19', '베트남 날짜 기준 오늘까지')
  same(postedOn('2026-12-20', now), null, '미래 날짜 버림')
  same(postedOn('2019-12-31', now), null, '2020년 전 버림')
  same(postedOn('2026-02-30', now), null, '없는 날짜 버림')
}

// ── 받는 곳 요청 처리 ──────────────────────────────────────────────────────────────────────────────
function makeRes() {
  const res: { code: number; body: Record<string, unknown>; setHeader: (k: string, v: string) => void; status: (c: number) => typeof res; json: (b: Record<string, unknown>) => typeof res } = {
    code: 0, body: {}, setHeader() {}, status(c) { res.code = c; return res }, json(b) { res.body = b; return res } }
  return res
}
let got: { job: Record<string, unknown>; times: Record<string, string> }[] = []
const deps = { keyName: (t: string) => receiveKeyName(t, KEYS), accepts: () => true, async receive(job: Record<string, unknown>, times: Record<string, string>) { got.push({ job, times }); return { status: 'registered', job_ids: [101], held_branches: 0 } } }
const call = async (req: Record<string, unknown>, d: unknown = deps) => { const res = makeRes(); await createIntakeHandler(d as never)(req as never, res as never); return res }
const JOB = { source: 'muaban', source_url: 'https://muaban.net/x-id1.html', title: 'Tuyển nhân viên', source_text: 'Tuyển nhân viên bán hàng' }
assert((await call({ method: 'GET' })).code === 405, 'POST만')
assert((await call({ method: 'POST', headers: {}, body: { job: JOB } })).code === 401 && got.length === 0, '열쇠 없으면 처리하지 않는다')
assert((await call({ method: 'POST', headers: { authorization: 'Bearer wrong-key' }, body: { job: JOB } })).code === 401 && got.length === 0, '틀린 열쇠 → 처리하지 않는다')
assert((await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: { title: 'x' } } })).code === 400 && got.length === 0, '원문 없는 요청 400')
assert((await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: '{not json' })).code === 400, '깨진 요청 400')
const ok = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: JSON.stringify({ job: { ...JOB, job_id: 5 }, read_at: '2026-12-11T01:02:03.000Z' }) })
assert(ok.code === 200 && ok.body.status === 'registered' && got.length === 1, '맞는 열쇠 → 처리 결과를 그대로 답한다')
assert(!('job_id' in got[0]!.job), '기존 공고 번호를 보내도 처리에 넘기지 않는다')
assert(got[0]!.times.read_at === '2026-12-11T01:02:03.000Z' && got[0]!.times.collector === 'muaban' && typeof got[0]!.times.received_at === 'string', '읽은 시각·받은 시각·수집기 이름을 처리에 넘긴다')
assert(typeof ok.body.received_at === 'string' && typeof ok.body.done_at === 'string' && String(ok.body.done_at) >= String(ok.body.received_at), '응답에 받은 시각·끝난 시각')
got = []
await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_B}` }, body: { job: JOB, read_at: 'yesterday' } })
assert(got.length === 1 && !('read_at' in got[0]!.times), '시각 모양이 아닌 값은 기록하지 않는다')
const stored = Object.assign(new Error('hold_store_failed'), { code: 'hold_store_failed' })
const failed = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB } }, { ...deps, async receive() { throw stored } })
assert(failed.code === 503 && failed.body.error === 'hold_store_failed', '보관 실패 → 503(수집기가 다시 보낸다)')
const crashed = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB } }, { ...deps, async receive() { throw new Error('secret detail') } })
assert(crashed.code === 503 && crashed.body.error === 'intake_unavailable' && !JSON.stringify(crashed.body).includes('secret'), '예상 못 한 오류 → 503, 오류 내용은 답에 싣지 않는다')

// 보류함 다시 확인(#1503 7-3): 받은 글 처리를 끝낸 뒤 다시 볼 때가 된 보류 줄 하나를 다시 확인한다 — 답에는 상태만, 받은 글의 결과·끝난 시각은 그대로.
// 받은 글이 거절·실패면 다시 확인하지 않고, 다시 확인이 실패해도 받은 글의 답은 200 그대로다. 남은 시간이 없으면(받은 지 RETRY_ROOM_MS 넘음) 건너뛴다.
{
  const post = (d: unknown) => call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB } }, d)
  let retries = 0
  const withRetry = { ...deps, async retry() { retries += 1; return { name: 'private-name', status: 'registered', reason: 'private reason' } } }
  const ok = await post(withRetry)
  assert(ok.code === 200 && ok.body.status === 'registered' && ok.body.retried === 'registered' && retries === 1 && !JSON.stringify(ok.body).includes('private'), '받은 글 처리 뒤 보류 줄 하나를 다시 확인, 답에는 상태만')
  assert(Date.parse(String(ok.body.done_at)) >= Date.parse(String(ok.body.received_at)), '끝난 시각은 받은 글 기준')
  const none = await post({ ...deps, async retry() { return null } })
  assert(none.code === 200 && !('retried' in none.body), '다시 볼 줄이 없으면 답에 없다')
  const broken = await post({ ...deps, async retry() { throw new Error('secret detail') } })
  assert(broken.code === 200 && broken.body.status === 'registered' && !('retried' in broken.body) && !JSON.stringify(broken.body).includes('secret'), '다시 확인 실패는 받은 글의 답을 바꾸지 않는다')
  await post({ ...withRetry, accepts: () => false })
  await post({ ...withRetry, async receive() { throw new Error('x') } })
  assert(retries === 1, '거절·실패한 요청은 다시 확인하지 않는다')
  const realNow = Date.now
  try {
    Date.now = () => realNow() + RETRY_ROOM_MS + 1000
    const slow = await post(withRetry)
    assert(slow.code === 200 && !('retried' in slow.body) && retries === 1, '받은 글 처리에 시간을 다 썼으면 다시 확인하지 않는다')
  } finally { Date.now = realNow }
}

// 새 공고만(new_only, 수동 1건 저장 — 대표 2026-12-14): 받은 글만 처리하고 보류함 다시 확인을 하지 않는다. 받는 처리에 표시가 넘어간다. 표시가 없으면 그대로.
{
  let retries = 0; const seen: unknown[] = []
  const d = { ...deps, async receive(_job: unknown, _times: unknown, newOnly?: boolean) { seen.push(newOnly ?? null); return { status: 'registered', job_ids: [1] } }, async retry() { retries += 1; return { status: 'held' } } }
  const r = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB, new_only: true } }, d)
  assert(r.code === 200 && r.body.status === 'registered' && !('retried' in r.body) && retries === 0 && seen[0] === true, 'new_only → 보류함 다시 확인 없음, 받는 처리에 표시')
  const plain = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB, new_only: 'yes' } }, d)
  assert(plain.code === 200 && plain.body.retried === 'held' && retries === 1 && seen[1] === null, 'true가 아니면 표시 없음(기존대로 다시 확인)')
}

// 보류함 다시 확인만 하는 요청(글 없이 {"retry_held": true}): 같은 열쇠로만, 다시 확인을 한 번 하고 상태만 답한다(수집기 수집 실행 끝에서 부른다)
{
  got = []
  let retries = 0
  const d = { ...deps, async retry() { retries += 1; return { name: 'private-name', status: 'held', reason: 'private reason' } } }
  const only = (headers: Record<string, string>, body: unknown, dd: unknown = d) => call({ method: 'POST', headers, body }, dd)
  assert((await only({}, { retry_held: true })).code === 401 && retries === 0, '다시 확인 요청도 열쇠 필요')
  assert((await only({ authorization: 'Bearer wrong-key' }, { retry_held: true })).code === 401 && retries === 0, '틀린 열쇠 → 다시 확인 안 함')
  const r = await only({ authorization: `Bearer ${KEY_A}` }, JSON.stringify({ retry_held: true }))
  assert(r.code === 200 && r.body.retried === 'held' && retries === 1 && got.length === 0 && typeof r.body.received_at === 'string' && typeof r.body.done_at === 'string' && !JSON.stringify(r.body).includes('private'),
    '글 없이 다시 확인 한 번 → 200, 상태만(받은 글 처리는 부르지 않음)')
  const none = await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: true }, { ...d, async retry() { retries += 1; return null } })
  assert(none.code === 200 && none.body.retried === null, '다시 볼 줄이 없으면 null')
  const broke = await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: true }, { ...d, async retry() { throw new Error('secret detail') } })
  assert(broke.code === 503 && !JSON.stringify(broke.body).includes('secret'), '다시 확인 실패 → 503(내용 없이)')
  assert((await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: 'yes' })).code === 400, 'true가 아니면 다시 확인 요청이 아니다(글 없는 요청 400)')
  // 회사 이름 지정(수집기 HOLD_ONLY): 글자면 그대로 넘기고, 없으면 예전과 같이 인자 없이. 글자가 아니거나 비었거나 200자를 넘으면 400(다시 확인 안 함).
  const asked: unknown[][] = []
  const pick = { ...d, async retry(...a: unknown[]) { asked.push(a); return { name: 'n', status: 'registered', reason: 'r' } } }
  const named = await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: true, company: 'Công ty TNHH Sao Việt' }, pick)
  assert(named.code === 200 && named.body.retried === 'registered', '회사 이름 지정 다시 확인 → 200')
  await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: true }, pick)
  same(asked, [['Công ty TNHH Sao Việt'], []], '회사 이름은 그대로 넘기고, 없으면 인자 없이(예전과 같음)')
  for (const company of [7, '', '   ', 'x'.repeat(201), ['a'], { a: 1 }]) {
    assert((await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: true, company }, pick)).code === 400, `잘못된 회사 이름 → 400: ${JSON.stringify(company).slice(0, 20)}`)
  }
  same(asked.length, 2, '잘못된 회사 이름이면 다시 확인을 부르지 않는다')
  assert((await only({ authorization: `Bearer ${KEY_A}` }, { retry_held: true, company: 'x'.repeat(200) }, pick)).code === 200, '200자까지는 받는다')
}

// 저장 없는 시험 실행: 같은 열쇠, 처리(receive)는 부르지 않는다. 모델은 정해 둔 목록에서만.
{
  got = []
  const tried: unknown[] = []
  const dry = { ...deps, async dryRun(job: Record<string, unknown>, model?: string) { tried.push([job.source, model]); return { status: 'dry_run', kind: 'register', reason: '', ms: 5 } } }
  const a = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB, dry_run: true } }, dry)
  assert(a.code === 200 && a.body.status === 'dry_run' && got.length === 0, '시험 실행은 저장 처리를 부르지 않는다')
  const b = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB, dry_run: true, model: DRY_RUN_MODELS[1] } }, dry)
  assert(b.code === 200, '목록에 있는 모델로 비교 실행')
  const c = await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB, dry_run: true, model: 'some-other-model' } }, dry)
  assert(c.code === 400, '목록 밖 모델은 받지 않는다')
  same(tried, [['muaban', undefined], ['muaban', DRY_RUN_MODELS[1]]], '모델은 시험 실행에만 넘어간다')
  assert((await call({ method: 'POST', headers: { authorization: 'Bearer wrong' }, body: { job: JOB, dry_run: true } }, dry)).code === 401, '시험 실행도 열쇠 필요')
  await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: JOB, model: DRY_RUN_MODELS[2] } }, dry)
  assert(got.length === 1 && Object.keys(got[0]!.times).every((k) => k !== 'model'), '평소 처리는 요청으로 모델을 못 바꾼다')
}

// 보관 원문 다시 판정(저장 없음, 대표 2026-12-17): 글 없이 ① 대상 목록(수집원·공고 번호) ② 원문 보관 줄 이름 하나 — 처리(receive)·시험 실행(dryRun)을 부르지 않는다, 같은 열쇠
{
  got = []
  const asked: unknown[] = []
  const NAME = 'a'.repeat(64)
  const rp = { ...deps, async dryRun() { throw new Error('부르면 안 됨') },
    async replayList(pick: unknown) { asked.push(['list', pick]); return [{ name: NAME, text_sha256: 'h', job_ids: [], first_at: null }] },
    async replay(name: string) { asked.push(['one', name]); return { status: 'dry_run', kind: 'register', name, before: [], after: [], calls: { anthropic: 3 }, ms: 1 } } }
  const post = (body: Record<string, unknown>, auth = `Bearer ${KEY_A}`) => call({ method: 'POST', headers: { authorization: auth }, body }, rp)
  const list = await post({ dry_run: true, replay_list: { source: 'facebook' } })
  assert(list.code === 200 && (list.body.sources as unknown[]).length === 1 && got.length === 0, '대상 목록 → replayList만, 저장 처리 없음')
  assert((await post({ dry_run: true, replay_list: { job_ids: [7806, 7807] } })).code === 200, '공고 번호로 고르기')
  assert((await post({ dry_run: true, replay_list: { source: 'facebook:2' } })).code === 200, '수집원 둘째 묶음(21~40번째)')
  const one = await post({ dry_run: true, replay_name: NAME })
  assert(one.code === 200 && one.body.kind === 'register' && (one.body.calls as Row).anthropic === 3, '원문 줄 하나 다시 판정 + 실제 호출 수')
  for (const bad of [{ replay_name: 'x' }, { replay_name: NAME.toUpperCase() }, { replay_list: {} }, { replay_list: { source: 'Face Book' } }, { replay_list: { source: 'facebook:0' } }, { replay_list: { source: 'facebook:x' } }, { replay_list: { job_ids: ['1'] } },
    { replay_list: { job_ids: Array.from({ length: 21 }, (_, n) => n + 1) } }, { replay_list: { source: 'facebook' }, replay_name: NAME }])
    assert((await post({ dry_run: true, ...bad })).code === 400, `요청 모양이 아니면 400: ${JSON.stringify(bad).slice(0, 60)}`)
  assert((await post({ dry_run: true, replay_name: NAME }, 'Bearer wrong')).code === 401, '다시 판정도 열쇠 필요')
  assert((await post({ replay_name: NAME })).code === 400 && got.length === 0, '저장 없는 시험 실행 표시(dry_run) 없이는 다시 판정하지 않는다')
  same(asked, [['list', { source: 'facebook', jobIds: [] }], ['list', { source: '', jobIds: [7806, 7807] }], ['list', { source: 'facebook:2', jobIds: [] }], ['one', NAME]], 'replay는 올바른 요청에만')
  const down = { ...rp, async replay() { throw Object.assign(new Error('x'), { code: 'artifact_get' }) } }
  assert((await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { dry_run: true, replay_name: NAME } }, down)).code === 503, '조회 실패 → 503')
}

// 보관 원문 등록(대표 2026-12-23): 원문 보관함의 글 하나를 새 글과 같은 처리(receive)로, 새 공고만. 이미 나온 공고가 있으면 처리하지 않고 번호만
{
  got = []
  const NAME = 'b'.repeat(64), only: unknown[] = []
  const photo = { source: 'zalo', images: ['zalo/x.jpg'], _company_from_text: true, occupation_roles: [{ code: '1' }], job_id: 5 }
  let found: unknown = { job: photo, job_ids: [] }
  const ar = { ...deps, async archived(name: string) { assert(name === NAME, '보관 줄 이름 그대로'); return found },
    async receive(job: Row, _times: Row, newOnly: boolean) { only.push([job, newOnly]); return { status: 'registered', job_ids: [1] } } }
  const post = (body: Record<string, unknown>, auth = `Bearer ${KEY_A}`) => call({ method: 'POST', headers: { authorization: auth }, body }, ar)
  const ok = await post({ register_name: NAME })
  assert(ok.code === 200 && ok.body.status === 'registered', '보관 원문 → 같은 등록 처리')
  same(only, [[{ source: 'zalo', images: ['zalo/x.jpg'], _company_from_text: true }, true]], '받은 글과 같은 칸 거름(cleanJob) + 새 공고만')
  found = { job: photo, job_ids: [77, 78] }
  const again = await post({ register_name: NAME })
  assert(again.body.status === 'existing' && again.body.job_id === 78 && only.length === 1, '이미 이 원문에서 나온 공고가 있으면 다시 등록하지 않는다')
  found = null
  assert((await post({ register_name: NAME })).body.error === 'no_archived_source', '보관 줄 없음')
  for (const bad of [{ register_name: 'x' }, { register_name: 5 }, { register_name: NAME, job: JOB }, { register_name: NAME, dry_run: true }])
    assert((await post(bad)).code === 400, '요청 모양이 아니면 400')
  assert((await post({ register_name: NAME }, 'Bearer wrong')).code === 401 && only.length === 1, '열쇠 필요')
}

// 받는 곳 판정: 받지 않는 수집원(한국)의 글은 저장 처리하지 않는다 — 판정을 못 읽어도 받지 않는다.
{
  got = []
  const post = (d: unknown, body: Record<string, unknown> = { job: JOB }) => call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body }, d)
  const real = { ...deps, accepts: (source: unknown) => usesIntake(source) }
  const off = await post(real, { job: { ...JOB, source: 'korea_facebook' } })
  assert(off.code === 409 && off.body.error === 'source_not_switched' && got.length === 0, '한국 수집원 → 409, 저장 처리 안 함')
  const { accepts: _none, ...noSwitch } = deps
  assert((await post(noSwitch)).code === 409 && got.length === 0, '판정을 못 읽으면 받지 않는다')
  assert((await post(real)).code === 200 && got.length === 1, '베트남 수집원 → 받는 곳이 처리')
  const dry = { ...deps, accepts: () => false, async dryRun() { return { status: 'dry_run', kind: 'register', reason: '', ms: 1 } } }
  assert((await post(dry, { job: JOB, dry_run: true })).code === 200 && got.length === 1, '저장 없는 시험 실행은 받는 판정과 무관')
  // 옛 입구(crawler/ingest_gateway.py uses_intake)와 같은 판정 — crawler/test_ingest_gateway.py run_intake_switch
  for (const source of ['muaban', 'facebook', 'topcv', 'chotot', 'vieclam24h', 'site3']) assert(usesIntake(source), `베트남 수집원은 모두 받는 곳: ${source}`)
  assert(!usesIntake('korea_facebook') && !usesIntake('Korea-FB'), '한국 일자리는 베트남 받는 곳이 받지 않는다(이름에 facebook이 있어도)')
  // 대표 제공 글 실행(crawler/intake_manual.py, 대표 2026-12-12)이 보내는 묶음(기준 사례 — crawler/test_intake_manual.py가 실제 변환 결과와 대조): 요청 모양 거절(400)도
  // 받지 않는 수집원 거절(409)도 아니어야 한다. 회사 이름을 원문에서 읽으라는 표시는 받는 곳 안까지 간다.
  const sample = JSON.parse(readFileSync(new URL('../crawler/fixtures/intake_manual_sample.json', import.meta.url), 'utf8')) as { job: Record<string, unknown> }
  got = []
  const manual = await post(real, { job: sample.job, read_at: '2026-12-12T01:02:03.000Z' })
  assert(manual.code === 200 && got.length === 1, `대표 제공 글 묶음 → 받는 곳이 처리(거절 아님): ${manual.code} ${JSON.stringify(manual.body)}`)
  assert(channelFor(sample.job.source) === 'crawler_facebook' && got[0]!.job.source === '대표 제공(원문 Facebook 등)' && got[0]!.job._company_from_text === true
    && String(got[0]!.job.description).startsWith('[source:facebook] ') && got[0]!.job.source_url === 'https://www.facebook.com/123456789012345' && got[0]!.job.source_text, '출처·글 주소·원문·회사 읽기 표시가 그대로 전달')
}

// ── 가짜 DB(supabase-js 모양) ──────────────────────────────────────────────────────────────────────
type Row = Record<string, unknown>
function fakeSupabase(opt: { jobs?: Row[]; ingest?: (p: Row) => { data?: unknown; error?: Row | null }; failTable?: string } = {}) {
  const artifacts: Row[] = []
  const calls: { rpc: Row[]; uploads: { path: string; opts: Row }[]; likes: string[]; selects: string[] } = { rpc: [], uploads: [], likes: [], selects: [] }
  const table = (name: string) => {
    const where: [string, unknown][] = []
    let op: 'select' | 'update' | 'upsert' = 'select', value: Row = {}, like: [string, string] | null = null, sort = '', span: [number, number] | null = null
    const page = <T,>(rows: T[]) => (span ? rows.slice(span[0], span[1] + 1) : rows)
    const among: [string, unknown[]][] = [], below: [string, string][] = []
    const run = () => {
      if (opt.failTable === name) return { data: null, error: { message: 'boom', code: 'XX000' } }
      if (name === 'local_jobs' && !like) return { data: (opt.jobs ?? []).filter((r) => where.every(([k, v]) => r[k] === v) && among.every(([k, v]) => v.includes(r[k]))), error: null }
      if (name === 'local_jobs') {
        calls.likes.push(`${like?.[0]}:${like?.[1]}`)
        const pattern = String(like?.[1] ?? '').replaceAll('%', '')
        return { data: page((opt.jobs ?? []).filter((r) => (like?.[1].startsWith('%') ? String(r[like[0]] ?? '').includes(pattern) : String(r[like?.[0] ?? ''] ?? '').startsWith(pattern)))), error: null }
      }
      const cell = (r: Row, k: string) => (k.startsWith('meta->judged->>') ? ((r.meta as Row | undefined)?.judged as Row | undefined)?.[k.slice(15)] : k.startsWith('meta->>') ? (r.meta as Row | undefined)?.[k.slice(7)] : k.startsWith('payload->>') ? (r.payload as Row | undefined)?.[k.slice(10)] : r[k])
      const hit = (r: Row) => where.every(([k, v]) => cell(r, k) === v) && among.every(([k, v]) => v.includes(cell(r, k))) && below.every(([k, v]) => cell(r, k) != null && String(cell(r, k)) < v)
      if (op === 'upsert') { if (!artifacts.some((r) => r.kind === value.kind && r.name === value.name)) artifacts.push(structuredClone(value)); return { data: null, error: null } }
      if (op === 'update') { const rows = artifacts.filter(hit); for (const r of rows) Object.assign(r, structuredClone(value)); return { data: rows.map((r) => ({ name: r.name })), error: null } }
      const rows = artifacts.filter(hit)
      if (sort) rows.sort((a, b) => String(cell(a, sort) ?? '').localeCompare(String(cell(b, sort) ?? '')))
      return { data: page(rows).map((r) => ({ name: r.name, payload: r.payload, meta: r.meta })), error: null }
    }
    const q: Record<string, unknown> = {
      select: (cols: string) => { if (name === 'local_jobs') calls.selects.push(cols); return q }, eq: (k: string, v: unknown) => { where.push([k, v]); return q }, limit: () => q,
      in: (k: string, v: unknown[]) => { among.push([k, v]); return q }, lt: (k: string, v: string) => { below.push([k, v]); return q }, order: (k: string) => { sort = k; return q },
      like: (k: string, v: string) => { like = [k, v]; return q }, range: (a: number, b: number) => { span = [a, b]; return q },
      update: (v: Row) => { op = 'update'; value = v; return q },
      upsert: (v: Row, o: Row) => { assert(o.onConflict === 'kind,name' && o.ignoreDuplicates === true, '보류함·원본은 같은 줄을 덮어쓰지 않는 넣기'); op = 'upsert'; value = v; return q },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    }
    return q
  }
  const db = {
    from: table,
    rpc: async (fn: string, args: { p: Row }) => { assert(fn === 'ingest_job', '등록은 입구(ingest_job) 하나로만'); calls.rpc.push(args.p); return opt.ingest ? opt.ingest(args.p) : { data: 100 + calls.rpc.length, error: null } },
    storage: { from: (bucket: string) => ({ upload: async (path: string, _data: unknown, opts: Row) => { assert(bucket === 'job-images', '사진은 기존 저장소'); calls.uploads.push({ path, opts }); return { error: null } } }) },
  }
  return { db, artifacts, calls }
}

// ── 똑같은 글(대표 2026-12-26): 실제 DB 통로로 판정 기록을 남기고, 글 주소만 다른 재게시는 등록 입구를 부르지 않는다 ──
{
  const jobs: Row[] = []
  const { db, artifacts, calls } = fakeSupabase({ jobs, ingest: () => ({ data: 41, error: null }) })
  const send = (n: number) => receiveOne(db, { source: 'muaban', source_url: `https://muaban.net/viec-lam/repeat-id${n}.html`, title: 'Tuyển công nhân', source_text: 'Tuyển công nhân đóng gói', employer_phone: '0912345678', location: 'Bắc Ninh', application_deadline: '2020-01-01' },
    { precheck: async () => ({ findable: false }), readAddress: async () => ({}), rules: 'v1' })
  assert((await send(1)).status === 'rejected' && (await send(2)).status === 'rejected', '거절된 똑같은 글은 같은 답')
  const holds = artifacts.filter((r) => r.kind === 'location-hold').length, sources = artifacts.filter((r) => r.kind === 'crawl-source')
  assert(holds === 1 && sources.length === 2 && calls.rpc.length === 0, `둘째 글은 판정하지 않고 원본만 보관(보류함 ${holds}줄 · 원본 ${sources.length}줄)`)
}

// ── DB 통로 ────────────────────────────────────────────────────────────────────────────────────────
{
  const { db, artifacts, calls } = fakeSupabase({ jobs: [{ id: 1, description: '[source:muaban] a', source_url: 'https://muaban.net/a' }, { id: 2, description: 'b', source_url: 'https://muaban.net/b' }, { id: 3, description: '[source:topcv] c', source_url: 'https://topcv.vn/c' }] })
  const store = intakeDb(db)
  same(await store.artifactGet('location-hold', 'n1'), null, '없는 줄은 null')
  await store.artifactInsertIfAbsent('location-hold', 'n1', { title: 'a' }, { status: 'held' })
  await store.artifactInsertIfAbsent('location-hold', 'n1', { title: 'b' }, { status: 'rejected' })
  same(await store.artifactGet('location-hold', 'n1'), { payload: { title: 'a' }, meta: { status: 'held' } }, '같은 줄은 덮어쓰지 않는다')
  await store.artifactSetMeta('location-hold', 'n1', { status: 'held', attempts: 1 })
  same(artifacts[0]!.meta, { status: 'held', attempts: 1 }, '기록만 고친다')
  same(artifacts[0]!.payload, { title: 'a' }, '원문은 그대로')
  // 보류함 다시 확인 통로: 다시 볼 때가 된 줄만(상태·시각), 오래된 것부터. 집을 때는 읽은 시각 그대로일 때만 고친다(두 요청이 같은 줄을 같이 집지 않게).
  await store.artifactInsertIfAbsent('location-hold', 'n2', { title: 'c' }, { status: 'unfound', next_at: '2026-01-02T00:00:00.000Z' })
  await store.artifactInsertIfAbsent('location-hold', 'n3', { title: 'd' }, { status: 'held', next_at: '2026-01-01T00:00:00.000Z' })
  await store.artifactInsertIfAbsent('location-hold', 'n4', { title: 'e' }, { status: 'rejected', next_at: '2026-01-01T00:00:00.000Z' })
  await store.artifactInsertIfAbsent('location-hold', 'n5', { title: 'f' }, { status: 'held', next_at: '2999-01-01T00:00:00.000Z' })
  await store.artifactInsertIfAbsent('crawl-source', 'n6', { title: 'g' }, { status: 'held', next_at: '2026-01-01T00:00:00.000Z' })
  same((await store.artifactsDue('location-hold', ['held', 'unfound', 'review'], '2026-06-01T00:00:00.000Z', 20)).map((r) => r.name), ['n3', 'n2'], '다시 볼 때가 된 보류 줄만, 오래된 것부터')
  same((await store.artifactsDue('location-hold', ['held', 'unfound', 'review'], '2026-06-01T00:00:00.000Z', 1, { offset: 1 })).map((r) => r.name), ['n2'], '건너뛸 줄 수(쪽 넘기기)')
  await store.artifactInsertIfAbsent('location-hold', 'n7', { title: 'h' }, { status: 'review', reason: 'no_contact', next_at: '2026-01-01T00:00:00.000Z' })
  await store.artifactInsertIfAbsent('location-hold', 'n8', { title: 'i' }, { status: 'review', reason: 'ambiguous_role', next_at: '2026-01-01T00:00:00.000Z' })
  same((await store.artifactsDue('location-hold', ['review'], '2026-06-01T00:00:00.000Z', 20, { reason: 'no_contact' })).map((r) => r.name), ['n7'], '사유까지 거른 판단 보류 줄만')
  await store.artifactSetMeta('location-hold', 'n8', { status: 'review' }, { title: 'i', source: 'facebook' })
  same(artifacts.find((r) => r.name === 'n8')?.payload, { title: 'i', source: 'facebook' }, '원문 칸을 같이 줄 때만 원문도 고친다')
  same([await store.artifactClaim('location-hold', 'n3', '2026-01-01T00:00:00.000Z', { status: 'held', next_at: '2026-06-01T00:30:00.000Z', attempts: 1 }),
    await store.artifactClaim('location-hold', 'n3', '2026-01-01T00:00:00.000Z', { status: 'held', next_at: '2026-06-01T00:31:00.000Z', attempts: 2 })], [true, false], '같은 줄은 한 요청만 집는다')
  same((await store.artifactGet('location-hold', 'n3'))?.meta, { status: 'held', next_at: '2026-06-01T00:30:00.000Z', attempts: 1 }, '먼저 집은 기록 그대로')
  same((await store.existingRows('muaban', 'https://muaban.net/')).map((r) => r.id), [1, 2], '수집원 표시 줄 + 그 사이트 주소 줄(겹치면 한 번)')
  same(calls.likes, ['description:%[source:muaban]%', 'source_url:https://muaban.net/%'], '기존 공고 조회는 크롤러 입구와 같은 두 조건')
  same((await store.existingRows('facebook', null)).map((r) => r.id), [], '사이트 주소가 없으면 표시 줄만')
  assert(calls.selects.every((c) => !c.split(',').includes('description')), '수집원 전체 목록에는 본문을 싣지 않는다(글 한 건마다 조회)')
  same((await store.existingRow(2))?.source_url, 'https://muaban.net/b', '찾은 한 줄만 전체 칸으로')
  assert(calls.selects.at(-1)!.split(',').includes('description') && calls.selects.at(-1)!.split(',').includes('application_deadline'), '보완 판정 칸(본문·마감 등)')
  same(await store.existingRow(999), null, '없는 공고')
  for (const f of ['preference', 'education', 'work_period', 'num_hires', 'hours', 'work_days', 'recruitment_regions', 'source_text']) assert(calls.selects.at(-1)!.split(',').includes(f), `보완 비교 칸 조회: ${f}`)
  same(await store.ingest({ title: 'x' }), 101, '입구가 돌려준 공고 번호')
  same(calls.rpc, [{ title: 'x' }], '보낸 묶음 그대로 입구에')
}
// 기존 공고 목록이 한 번에 받는 상한(1000줄)보다 많아도 끝까지 읽는다(뒤쪽 공고를 새 공고로 잘못 보지 않게)
{
  const jobs = Array.from({ length: 2345 }, (_, i) => ({ id: i + 1, description: `[source:muaban] ${i}`, source_url: `https://muaban.net/${i}` }))
  const rows = await intakeDb(fakeSupabase({ jobs }).db).existingRows('muaban', 'https://muaban.net/')
  same([rows.length, rows.at(-1)?.id], [2345, 2345], '나눠 읽어 모든 줄(겹치는 줄은 한 번)')
}
{
  const refuse = intakeDb(fakeSupabase({ ingest: () => ({ data: null, error: { message: 'job_rule_R2: 연락처 없음', code: 'P0001' } }) }).db)
  let message = ''
  try { await refuse.ingest({}) } catch (e) { message = (e as Error).message }
  assert(/job_rule_R2/.test(message), 'DB 규칙 거부 사유가 그대로 올라온다(제외 줄에 남길 수 있게)')
  const none = intakeDb(fakeSupabase({ ingest: () => ({ data: null, error: null }) }).db)
  let threw = false
  try { await none.ingest({}) } catch { threw = true }
  assert(threw, '공고 번호를 못 받으면 성공으로 보지 않는다')
  const broken = intakeDb(fakeSupabase({ failTable: 'research_artifacts' }).db)
  threw = false
  try { await broken.artifactGet('crawl-source', 'x') } catch { threw = true }
  assert(threw, 'DB 오류는 없음으로 삼키지 않는다')
}

// ── 사진 ───────────────────────────────────────────────────────────────────────────────────────────
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const response = (body: Buffer, type: string, ok = true) => ({ ok, headers: { get: (k: string) => (k === 'content-type' ? type : k === 'content-length' ? String(body.length) : null) }, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) })
same(await downloadImage('http://x.fbcdn.net/a.jpg', (async () => response(jpeg, 'image/jpeg')) as never), null, 'https가 아니면 받지 않는다')
same(await downloadImage('https://x.fbcdn.net/a.gif', (async () => response(jpeg, 'image/gif')) as never), null, '허용하지 않는 그림 종류')
same(await downloadImage('https://x.fbcdn.net/a.jpg', (async () => response(jpeg, 'image/jpeg', false)) as never), null, '받기 실패')
same(await downloadImage('https://x.fbcdn.net/a.jpg', (async () => { throw new Error('net') }) as never), null, '연결 오류는 없음으로')
same((await downloadImage('https://x.fbcdn.net/a.jpg', (async () => response(jpeg, 'image/jpeg; charset=x')) as never))?.type, 'image/jpeg', '그림 받기')
// 없어진 사진(만료·삭제): 우리 저장소가 아닌 주소의 403·404·410 → IMAGE_GONE(등록 뒤 대조 imageFetchPermanent와 같은 판정). 5xx·429·우리 저장소의 404는 일시 오류(null)
{
  const status = (code: number) => (async () => ({ ...response(jpeg, 'image/jpeg', false), status: code })) as never
  for (const code of [403, 404, 410]) same(await downloadImage('https://x.fbcdn.net/a.jpg', status(code)), IMAGE_GONE, `HTTP ${code} → 없어짐`)
  for (const code of [500, 503, 429]) same(await downloadImage('https://x.fbcdn.net/a.jpg', status(code)), null, `HTTP ${code} → 일시 오류`)
  same(await downloadImage('https://p.supabase.co/storage/v1/object/public/job-images/a.jpg', status(404), { own: 'https://p.supabase.co' }), null, '우리 저장소 404는 없어짐이 아니다(열쇠·저장 문제)')
}
{
  const { db, calls } = fakeSupabase()
  const download = async () => ({ data: jpeg, type: 'image/jpeg' })
  const fb = { images: ['https://scontent.fhan1-1.fna.fbcdn.net/a.jpg', 'https://x.fbcdn.net/b.jpg'] } as Record<string, unknown>
  same(await storePostImages(db, fb, { download, baseUrl: 'https://p.supabase.co/' }), 2, '페이스북 사진을 우리 저장소로')
  assert((fb.images as string[]).every((p) => /^facebook\/[0-9a-f]{32}\.jpg$/.test(p)) && fb.image_url === `https://p.supabase.co/storage/v1/object/public/job-images/${(fb.images as string[])[0]}`, '저장 경로·대표 사진 주소는 크롤러 입구와 같은 모양')
  same(calls.uploads[0]!.opts, { contentType: 'image/jpeg', upsert: true, cacheControl: '31536000' }, '저장 옵션')
  const other = { images: ['https://cdn.muaban.net/a.jpg'] }
  same(await storePostImages(db, other, { download }), 0, '다른 출처 사이트 그림은 복사하지 않는다')
  same(other.images, ['https://cdn.muaban.net/a.jpg'], '원래 값 그대로')
  const mixed = { images: ['https://x.fbcdn.net/a.jpg', 'https://evil.example/fbcdn.net.jpg'] }
  same(await storePostImages(db, mixed, { download }), 0, '하나라도 페이스북 사진이 아니면 복사하지 않는다')
  const lost = { images: ['https://x.fbcdn.net/a.jpg'] }
  same(await storePostImages(db, lost, { download: async () => null }), 0, '받기 실패 → 원래 값 그대로')
  same(lost.images, ['https://x.fbcdn.net/a.jpg'], '실패하면 바꾸지 않는다')
  // Zalo 사진(대표 2026-12-23): zadn.vn 주소와 화면에서 뜬 사진(data:) 모두 zalo/ 아래로
  const inline = `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`
  const zalo = { images: [inline, 'https://photo-stal-1.zadn.vn/a.jpg'] } as Record<string, unknown>
  same(await storePostImages(db, zalo, { download: async (u: string) => (u.startsWith('data:') ? downloadImage(u) : download()) }), 2, 'Zalo 사진을 우리 저장소로')
  assert((zalo.images as string[]).every((p) => /^zalo\/[0-9a-f]{32}\.jpg$/.test(p)), 'zalo/ 경로')
  same(await storePostImages(db, { images: ['https://evilzadn.vn/a.jpg'] }, { download }), 0, '비슷한 이름의 다른 호스트는 복사하지 않는다')
  same(await downloadImage('data:image/png;base64,/9j/AAAA'), IMAGE_GONE, '머리가 다른 사진은 읽지 않는다')
  // 없어진 사진은 건너뛰고 남은 사진만 복사(원래 주소 순서를 같이 남김), 모두 없어졌으면 바꾸지 않는다
  const partly = { images: ['https://x.fbcdn.net/gone.jpg', 'https://x.fbcdn.net/ok.jpg'] } as Record<string, unknown>
  same(await storePostImages(db, partly, { download: async (u: string) => (u.includes('gone') ? IMAGE_GONE : { data: jpeg, type: 'image/jpeg' }) }), 1, '없어진 사진만 건너뜀')
  same([(partly.images as string[]).length, partly._images_from], [1, ['https://x.fbcdn.net/ok.jpg']], '복사한 사진의 원래 주소')
  const allGone = { images: ['https://x.fbcdn.net/gone.jpg'] }
  same([await storePostImages(db, allGone, { download: async () => IMAGE_GONE }), allGone.images], [0, ['https://x.fbcdn.net/gone.jpg']], '모두 없어졌으면 그대로')
}
same(await readPosterText('https://x/a.jpg', { download: async () => null }), null, '포스터를 못 받으면 읽지 못함')
same(await readPosterText('https://x/a.jpg', { download: async () => ({ data: jpeg, type: 'image/jpeg' }), read: async () => 'CÔNG TY ABC' }), 'CÔNG TY ABC', '포스터 글자')
same(await readPosterText('https://x/a.jpg', { download: async () => ({ data: jpeg, type: 'image/jpeg' }), read: async () => { throw new Error('AI 판독 HTTP 500') } }), null, '판독 오류는 읽지 못함(보류 사유)')
same(await readPosterText('https://x/a.jpg', { download: async () => IMAGE_GONE, read: async () => { throw new Error('부르면 안 됨') } }), IMAGE_GONE, '없어진 사진은 판독하지 않고 없어짐')
// 엔진 부품: 없어진 사진은 빈 글자(다음 사진으로 넘어감), 우리 저장소 경로는 받을 주소로 바꿔 읽는다
{
  const urls: unknown[] = []
  const d = intakeDeps({ precheck: async () => ({}), readAddress: async () => ({}), baseUrl: 'https://p.supabase.co',
    readPoster: async (url: string, o: unknown) => { urls.push([url, o]); return url.includes('gone') ? IMAGE_GONE : 'chữ' } })
  same([await d.readPoster('https://x.fbcdn.net/gone.jpg'), await d.readPoster('facebook/a.jpg')], ['', 'chữ'], '없어짐 → 빈 글자, 저장소 경로 → 읽음')
  same(urls, [['https://x.fbcdn.net/gone.jpg', { own: 'https://p.supabase.co' }], ['https://p.supabase.co/storage/v1/object/public/job-images/facebook/a.jpg', { own: 'https://p.supabase.co' }]], '받을 주소·우리 저장소 주소')
}

// ── 엔진 부품: AI를 못 부르면 null(보류), 위치 확인에 닿지 못하면 크롤러 입구와 같은 사유 ─────────
{
  const boom = async () => { throw new Error('ANTHROPIC_API_KEY 없음') }
  const d = intakeDeps({ precheck: async () => { throw new Error('x') }, readAddress: async () => { throw new Error('x') },
    readers: { readCompanyByAi: boom, readWorkplaceByAi: boom, readAddressesByAi: boom, readOccupationByAi: boom, readWorkDaysByAi: boom } })
  same([await d.readCompany('t'), await d.readWorkplace('t', 'c'), await d.readAddresses('t', []), await d.readOccupation('h', 't'), await d.readWorkDays('t')], [null, null, null, null, null], 'AI 오류 → 지금 못 부름')
  same(await d.precheck({}), { findable: false, reason: 'precheck_unavailable' }, '위치 확인 오류 → 지금 확인 못 함')
  same(await d.readAddress({}), { reason: 'precheck_unavailable' }, '주소 읽기 오류')
  let asked: unknown[] = []
  const pass = intakeDeps({ precheck: async (i: unknown) => ({ findable: true, got: i }), readAddress: async () => ({ location: 'x' }),
    readers: { readCompanyByAi: async (a: unknown) => { asked.push(a); return { name: 'ABC' } }, readWorkplaceByAi: async (a: unknown) => { asked.push(a); return { name: '' } },
      readAddressesByAi: async (a: unknown) => { asked.push(a); return { addresses: [] } }, readOccupationByAi: async (a: unknown) => { asked.push(a); return { code: '' } }, readWorkDaysByAi: async (a: unknown) => { asked.push(a); return { work_days: '' } } } })
  await pass.readCompany('글'); await pass.readWorkplace('글', '회사'); await pass.readAddresses('글', ['칸']); await pass.readOccupation('제목', '글'); await pass.readWorkDays('글')
  same(asked, [{ text: '글' }, { text: '글', company: '회사' }, { text: '글', site: ['칸'] }, { title: '제목', text: '글' }, { text: '글' }], '판독기에 넘기는 입력 모양(크롤러 입구가 넘기던 것과 같음)')
}

// ── 원문 1건이 끝까지: 받기 → AI 판독 → 위치 확인 → 입구 등록 → 이력 ─────────────────────────────
const TEXT = 'Công ty TNHH ABC Vina tuyển công nhân may. Địa chỉ: Lô 5 KCN Quế Võ, Bắc Ninh. Làm thứ 2 đến thứ 7. Liên hệ 0912345678'
const post = () => ({ source: 'muaban', source_url: 'https://muaban.net/viec-lam/abc-id99.html', title: 'Tuyển công nhân may', company: 'Công ty TNHH ABC Vina', location: 'Bắc Ninh',
  description: `[source:muaban] ${TEXT}`, source_text: TEXT, employer_phone: '0912345678', images: [] as string[] })
const readers = {
  readCompanyByAi: async () => ({ name: 'Công ty TNHH ABC Vina' }), readWorkplaceByAi: async () => ({ name: '' }),
  readAddressesByAi: async () => ({ addresses: ['Lô 5 KCN Quế Võ, Bắc Ninh'] }),
  readOccupationByAi: async () => ({ code: '8153', evidence: 'công nhân may' }), readWorkDaysByAi: async () => ({ work_days: 'thứ 2 đến thứ 7' }),
}
{
  const { db, artifacts, calls } = fakeSupabase()
  let checked: Row | null = null
  const result = await receiveOne(db, post(), { readers, times: { read_at: '2026-12-11T01:00:00.000Z', received_at: '2026-12-11T01:00:01.000Z' },
    precheck: async (input: Row) => { checked = input; return { findable: true, kind: 'exact', reason: 'google_company_place', location: 'Lô 5 KCN Quế Võ, Bắc Ninh', company: 'Công ty TNHH ABC Vina' } },
    readAddress: async () => ({}) })
  same(result, { status: 'registered', job_ids: [101], held_branches: 0 }, '찾은 공고는 입구로 등록')
  same((checked as Row | null)?.ai_addresses, ['Lô 5 KCN Quế Võ, Bắc Ninh'], '위치 확인에는 AI가 읽은 주소가 간다')
  const sent = calls.rpc[0]!
  assert(sent.channel === 'crawler_muaban' && sent.occupation_code === '8153' && sent.occupation_evidence === 'công nhân may' && sent.location === 'Lô 5 KCN Quế Võ, Bắc Ninh', '입구에 보낸 묶음: 경로·직업코드·확인된 위치')
  assert(!Object.keys(sent).some((k) => k.startsWith('_')) && !('job_id' in sent), '안쪽 표시·공고 번호는 입구에 보내지 않는다')
  const source = artifacts.find((r) => r.kind === 'crawl-source')!
  const history = ((source.meta as Row).history as Row[])
  same(history.map((h) => h.outcome ?? h.stage), ['collected', 'ingested'], '원본 이력: 받음 → 등록')
  assert(history[0]!.read_at === '2026-12-11T01:00:00.000Z' && history[0]!.received_at === '2026-12-11T01:00:01.000Z' && history[1]!.job_id === 101 && typeof history[1]!.saved_at === 'string', '읽은 시각·받은 시각·저장 시각이 같은 원본 줄에 남는다')
  assert(!artifacts.some((r) => r.kind === 'location-hold'), '등록된 공고는 보류함에 넣지 않는다')
}
{
  const { db, artifacts, calls } = fakeSupabase()
  const result = await receiveOne(db, post(), { readers, precheck: async () => ({ findable: false, kind: 'unresolved', reason: 'not_found', location: '' }), readAddress: async () => ({}) })
  same(result, { status: 'review', reason: 'not_found' }, '세 경로 모두 못 찾은 위치 → 등록하지 않고 사람 확인')
  same(calls.rpc.length, 0, '입구를 부르지 않는다')
  same((artifacts.find((r) => r.kind === 'location-hold')!.meta as Row).status, 'review', '원문·사유는 보류함 줄에 남는다(지우지 않음)')
}
{
  const { db, artifacts, calls } = fakeSupabase()
  const result = await receiveOne(db, post(), { readers: { ...readers, readAddressesByAi: async () => { throw new Error('AI HTTP 429: rate') } }, precheck: async () => ({ findable: true }), readAddress: async () => ({}) })
  same(result, { status: 'held', reason: 'address_ai_unavailable' }, 'AI를 못 부르면 지금 확인 못 함으로 보류(규칙으로 대신 읽지 않음)')
  assert(calls.rpc.length === 0 && (artifacts.find((r) => r.kind === 'location-hold')!.meta as Row).status === 'held', '보류 줄만 남는다')
}
{
  const { db } = fakeSupabase({ failTable: 'research_artifacts' })
  let code = ''
  try { await receiveOne(db, post(), { readers, precheck: async () => ({ findable: true }), readAddress: async () => ({}) }) } catch (e) { code = String((e as { code?: string }).code) }
  same(code, 'source_store_failed', '원본 보관 실패는 그대로 올라간다(받는 곳이 503으로 답해 수집기가 다시 보낸다)')
}

// 지점 여러 곳 공고의 페이스북 사진: 요청 하나에서 한 번만 받아 올리고 모든 지점이 같은 저장 경로를 쓴다
{
  const { db, calls } = fakeSupabase()
  let downloads = 0
  const download = async () => { downloads += 1; return { data: jpeg, type: 'image/jpeg' } }
  const job = { ...post(), source_url: 'https://muaban.net/viec-lam/abc-id98.html', images: ['https://x.fbcdn.net/a.jpg', 'https://x.fbcdn.net/b.jpg'] }
  const result = await receiveOne(db, job, { readers, download, readAddress: async () => ({}),
    precheck: wpPre(async () => ({ findable: true, kind: 'exact', location: 'A', stores: ['A', 'B', 'C'] })) })
  assert(result.status === 'registered' && (result as { job_ids: number[] }).job_ids.length === 3, '세 지점 등록')
  same([downloads, calls.uploads.length], [2, 2], '사진 두 장을 한 번씩만 받아 올림(지점마다 다시 하지 않음)')
  const sent = calls.rpc.map((p) => JSON.stringify(p.images))
  assert(new Set(sent).size === 1 && sent[0]!.includes('facebook/'), '모든 지점이 같은 저장 경로')
}

// 보류할 때도 페이스북 사진을 우리 저장소로 옮긴다(만료되는 주소 — 다시 확인 때 사진이 없어지지 않게).
// 2026-12-17 대표 승인 설계 ③-2: 원본 보관 때 판정 결과와 상관없이 옮기므로 제외 줄의 사진도 우리 저장소 경로다(다시 판정 때 포스터를 읽을 수 있게).
{
  const { db, artifacts, calls } = fakeSupabase()
  const download = async () => ({ data: jpeg, type: 'image/jpeg' })
  const job = { ...post(), source_url: 'https://muaban.net/viec-lam/abc-id97.html', images: ['https://x.fbcdn.net/a.jpg'] }
  const result = await receiveOne(db, job, { readers, download, readAddress: async () => ({}), precheck: async () => ({ findable: false, reason: 'provider_quota' }) })
  same(result, { status: 'held', reason: 'provider_quota' }, '지도 한도 → 보류')
  const hold = artifacts.find((r) => r.kind === 'location-hold')!
  assert((hold.payload as Row).images && ((hold.payload as Row).images as string[])[0]!.startsWith('facebook/') && calls.uploads.length === 1, '보류 줄 원문의 사진은 우리 저장소 경로')
  const { db: db2, artifacts: a2 } = fakeSupabase()
  await receiveOne(db2, { ...job, source_url: 'https://muaban.net/viec-lam/abc-id96.html' }, { readers, download, readAddress: async () => ({}), precheck: async () => ({ findable: false, reason: 'not_found' }) })
  assert( ((a2.find((r) => r.kind === 'location-hold')!.payload as Row).images as string[])[0]!.startsWith('facebook/'), '제외 줄도 원본 보관 때 옮긴 저장소 경로')
}
// 판정 때 읽은 사진 글자(회사 이름 — 뒤 사진까지)는 저장 전 대조가 다시 읽지 않는다(우리 저장소로 옮긴 뒤에도 원래 주소로 찾는다)
{
  const { db } = fakeSupabase()
  // 2026-12-17 설계 ③-2: 사진은 판정 전(원본 보관 때) 우리 저장소로 옮겨지므로 판정도 옮긴 사진을 읽는다 — 사진마다 다른 내용
  const download = async (url: string) => ({ data: Buffer.concat([jpeg, Buffer.from(url)]), type: 'image/jpeg' })
  const stored: string[] = []
  const reread: string[] = []
  const fbJob = { ...post(), source: 'facebook', source_url: 'https://facebook.com/groups/1/posts/2', company: '', description: `[source:facebook] ${TEXT}`, _company_from_text: true,
    source_text: 'Tuyển công nhân may. Liên hệ 0912345678', images: ['https://x.fbcdn.net/1.jpg', 'https://x.fbcdn.net/2.jpg'] }
  const posterText: Record<string, string> = { 'https://x.fbcdn.net/1.jpg': 'Lương 8 triệu', 'https://x.fbcdn.net/2.jpg': 'Công ty TNHH ABC Vina' }
  const finish = { readImage: async (url: string) => { reread.push(url); return 'x' }, readPayTime: async () => { throw new Error('stop here') } }
  const result = await receiveOne(db, fbJob, { readers: { ...readers, readCompanyByAi: async ({ text }: { text: string }) => ({ name: text.includes('ABC Vina') ? 'Công ty TNHH ABC Vina' : '' }) },
    download, readPoster: async (url: string) => { if (!stored.includes(url)) stored.push(url); return Object.values(posterText)[stored.indexOf(url)] ?? null }, finish: finish as never, readAddress: async () => ({}),
    precheck: async () => ({ findable: true, kind: 'exact', location: 'Lô 5 KCN Quế Võ, Bắc Ninh' }) })
  assert(result.status === 'registered', '뒤 사진의 회사 이름으로 등록: ' + JSON.stringify(result))
  same(reread, [], '판정 때 읽은 두 사진은 저장 전 대조가 다시 읽지 않는다')
  assert(stored.length === 2 && stored.every((u) => !u.includes('fbcdn')), '판정은 우리 저장소로 옮긴 사진을 읽는다: ' + JSON.stringify(stored))
}

// ── 사진만 있는 Zalo 글: 수집기가 보낸 묶음(crawler/fixtures/zalo_photo_only.json — crawler/test_crawl_zalo.py가 실제 수집 결과와 대조) → 받는 곳 요청 → 저장소 보관 → 포스터 판독 → 등록 ──
{
  const sample = JSON.parse(readFileSync(new URL('../crawler/fixtures/zalo_photo_only.json', import.meta.url), 'utf8')) as { job: Row }
  const POSTER = 'Công ty TNHH ABC Vina tuyển công nhân may\nLô 5 KCN Quế Võ, Bắc Ninh\nLương 9 triệu\nHotline: 0912 345 678'
  const run = async (opt: { poster?: string | null; upload?: boolean; times?: number; again?: string } = {}) => {
    const fake = fakeSupabase(), read: string[] = [], seen: Row[] = []
    if (opt.upload === false) fake.db.storage = { from: () => ({ upload: async () => ({ error: { message: 'down' } }) }) } as never
    const finish = { readImage: async () => { throw new Error('앞 판독을 다시 쓰면 안 됨') }, checkImage: async (u: string) => { read.push(`check ${u}`); return opt.again ?? POSTER },
      readPayTime: async () => ({ salary: { salary: '9 triệu', period: 'month', evidence: ['9 triệu'] }, work: {}, reason: 'ok' }), lineKinds: async () => ({}), saveLineKinds: async () => {},
      classify: async () => ({ kinds: [], benefits: [] }), backup: async () => {}, settleLocation: async () => {}, readRow: async () => null }
    const d = { ...deps, accepts: (x: unknown) => usesIntake(x), async receive(job: Row, times: Record<string, string>) {
      return receiveOne(fake.db, job, { times, readers, baseUrl: 'https://p.supabase.co', finish: { ...finish, publish: async () => ({}) } as never, readAddress: async () => ({}),
        readPoster: async (u: string) => { read.push(u); return opt.poster === undefined ? POSTER : opt.poster },
        precheck: async (i: Row) => { seen.push(i); return withWorkplaces({ findable: true, kind: 'exact', location: 'Lô 5 KCN Quế Võ, Bắc Ninh' }) } }) } }
    const send = () => call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: sample.job, read_at: '2026-12-23T01:02:03.000Z' } }, d)
    return { ...fake, read, seen, res: await send() }
  }
  const r = await run()
  assert(r.res.code === 200 && r.res.body.status === 'registered', `사진만 있는 글이 등록된다: ${JSON.stringify(r.res.body)}`)
  const saved = r.calls.rpc[0]!, path = r.calls.uploads[0]!.path
  assert(/^zalo\/[0-9a-f]{32}\.jpg$/.test(path) && r.calls.uploads.length === 1, '사진은 받자마자 한 번 저장소로')
  same([saved.images, saved.image_url], [[path], `https://p.supabase.co/storage/v1/object/public/job-images/${path}`], '저장 줄의 사진은 우리 저장소')
  same([saved.source_text, saved.employer_phone, saved.company, saved.source], [POSTER, '0912345678', 'Công ty TNHH ABC Vina', 'zalo'], '원문·연락처·회사는 포스터에서')
  same(r.read, [`https://p.supabase.co/storage/v1/object/public/job-images/${path}`, `check https://p.supabase.co/storage/v1/object/public/job-images/${path}`], '원문용 판독 한 번 + 대조용 독립 판독 한 번')
  assert((saved._poster_source as Row).text && ((saved._poster_source as Row).fields as string[]).includes('employer_phone'), '값의 출처 기록')
  assert(!JSON.stringify([r.artifacts, r.calls.rpc]).includes('base64'), '사진 원본 글자는 DB에 남지 않는다')
  // 못 읽으면 보류(사진은 저장소 경로로 남아 나중에 다시 읽는다)
  const held = await run({ poster: null })
  same([held.res.body.status, held.res.body.reason, held.calls.rpc.length], ['held', 'poster_read_failed', 0], '포스터 못 읽음 → 보류')
  assert(((held.artifacts.find((x) => x.kind === 'location-hold')!.payload as Row).images as string[])[0]!.startsWith('zalo/'), '보류 줄 사진은 저장소 경로')
  // 포스터에도 연락처가 없으면 기존 규정대로 검토 보류(지도·AI 전)
  const mute = await run({ poster: 'Công ty TNHH ABC Vina tuyển công nhân may' })
  same([mute.res.body.status, mute.res.body.reason, mute.seen.length], ['review', 'no_contact', 0], '연락처 없는 포스터 → 검토 보류')
  assert((mute.artifacts.find((x) => x.kind === 'location-hold')!.payload as Row)._source_from_poster === true, '보류 줄에도 사진에서 온 원문 표시')
  // 저장소에 못 올리면 받지 않은 것으로 답한다(수집기가 다시 보냄) — 사진을 잃지 않게
  const lost = await run({ upload: false })
  same([lost.res.code, lost.res.body.error, lost.artifacts.length], [503, 'source_store_failed', 0], '사진 보관 실패 → 503')
  // 글도 사진도 없는 묶음은 거절
  same((await call({ method: 'POST', headers: { authorization: `Bearer ${KEY_A}` }, body: { job: { ...sample.job, images: [] } } })).code, 400, '사진도 없으면 처리하지 않는다')
  // 저장 없는 시험 실행도 같은 순서(사진 → 연락처 → 판정), 저장소에 올리지 않는다
  const dry = await tryOne(sample.job, { readers, readPoster: async () => POSTER, readAddress: async () => ({}), precheck: async () => ({ findable: true, kind: 'exact', location: 'Lô 5 KCN Quế Võ, Bắc Ninh' }) })
  same(dry.kind, 'register', '저장 없는 시험도 사진 글자로 판정')
}

// ── 저장 없는 시험 실행: 판정은 같고 DB에는 아무것도 쓰지 않는다 ─────────────────────────────────
{
  const found = await tryOne(post(), { readers, precheck: async () => ({ findable: true, kind: 'exact', reason: 'google_company_place', location: 'Lô 5 KCN Quế Võ, Bắc Ninh', company: 'Công ty TNHH ABC Vina' }), readAddress: async () => ({}) })
  assert(found.status === 'dry_run' && found.kind === 'register' && found.branches === 1 && found.occupation === 1 && found.work_days === 1 && typeof found.ms === 'number', '등록 대상 판정 + 걸린 시간')
  assert(!JSON.stringify(found).includes('ABC') && !JSON.stringify(found).includes('Quế Võ'), '답에 회사 이름·주소를 싣지 않는다')
  const lost = await tryOne(post(), { readers, precheck: async () => ({ findable: false, kind: 'unresolved', reason: 'not_found', location: '' }), readAddress: async () => ({}) })
  same([lost.kind, lost.reason], ['review', 'not_found'], '못 찾음 판정')
  const expired = await tryOne({ ...post(), application_deadline: '2020-01-01' }, { readers, precheck: async () => { throw new Error('부르면 안 됨') }, readAddress: async () => ({}) })
  same([expired.kind, expired.reason], ['rejected', 'deadline_expired'], '마감 지난 글은 위치 확인 전에 제외(받는 곳과 같은 순서)')
  const silent = await tryOne({ ...post(), employer_phone: '', source_text: 'Tuyển công nhân may tại Bắc Ninh', description: '[source:muaban] Tuyển công nhân may tại Bắc Ninh' }, { readers, precheck: async () => ({ findable: true }), readAddress: async () => ({}) })
  same([silent.kind, silent.reason], ['review', 'no_contact'], '연락처 없는 글은 검토 보류')
}

// ── 보관 원문 다시 판정(저장 없음, 대표 2026-12-17): 원문 보관함의 원래 글 줄 → 지금 판정 코드로, 저장된 공고(실제 공개)와 나란히. DB에는 아무것도 쓰지 않는다 ──
{
  const url = post().source_url
  const saved = { id: 7806, source_url: url, title: 'Võ Cường, Ngô Sĩ Liên', company: 'Công ty TNHH ABC Vina', location: 'Võ Cường, Ngô Sĩ Liên, Bắc Ninh', occupation_code: '81530',
    active: true, admin_hidden: false, job_work_locations: [{ raw_address: 'Võ Cường, Ngô Sĩ Liên, Bắc Ninh', point_kind: 'exact', location_verified: true, lat: 21.1 }] }
  const { db, artifacts, calls } = fakeSupabase({ jobs: [saved, { id: 9001, source_url: 'https://facebook.com/other' }] })
  const store = intakeDb(db)
  const fb = { ...post(), source: 'facebook' }
  const name = await holdName({ source_url: url })
  await store.artifactInsertIfAbsent('crawl-source', name, fb, { text_sha256: 't1', first_at: '2026-12-14T10:18:00Z', history: [{ stage: 'save', job_id: 7806 }, { stage: 'save', job_id: 7806 }] })
  // 등록되지 않은 원문(공고 번호 없음)·지점 줄·다른 수집원
  const lone = { ...fb, source_url: '', source_id: 'p2', title: 'Tuyển phụ bếp', source_text: 'Tuyển phụ bếp. Liên hệ 0987654321' }
  const loneName = await holdName(lone)
  await store.artifactInsertIfAbsent('crawl-source', loneName, lone, { text_sha256: 't2', history: [{ stage: 'save', outcome: 'rejected' }] })
  await store.artifactInsertIfAbsent('crawl-source', await holdName({ ...fb, branch_location: 'Lô 1' }), { ...fb, branch_location: 'Lô 1' }, { history: [{ job_id: 7806 }] })
  await store.artifactInsertIfAbsent('crawl-source', 'm1', { ...post() }, { history: [] })
  const listed = await replaySources(db, { source: 'facebook' })
  same(listed.map((e: Row) => e.name).sort(), [name, loneName].sort(), '수집원 이름으로 원래 글 줄만(지점 줄·다른 수집원 빼고, 공고 번호 없는 원문 포함)')
  same(listed.find((e: Row) => e.name === name), { name, text_sha256: 't1', job_ids: [7806], first_at: '2026-12-14T10:18:00Z' }, '목록에는 이름·지문·공고 번호(한 번씩)·처음 받은 시각만')
  assert(!JSON.stringify(listed).includes('Liên hệ') && !JSON.stringify(listed).includes('0987'), '목록에 원문 글자 없음')
  same((await replaySources(db, { jobIds: [7806, 9001] })).map((e: Row) => e.name), [name], '공고 번호로 고르기 — 보관 원본이 없는 공고는 빠짐')
  same((await replaySources(db, { source: 'facebook', jobIds: [7806] })).length, 2, '수집원·번호를 같이 써도 같은 줄은 한 번')
  // 사진만 있는 글은 본문 지문이 모두 같다 — 보관한 사진 글자로 서로 다른 글을 가른다(같은 포스터는 같은 지문)
  for (const [n, t] of [['p1', 'KCN A'], ['p2', 'KCN B'], ['p3', 'KCN A']] as const) await store.artifactInsertIfAbsent('crawl-source', n, { ...fb, source: 'zalo', source_text: '' }, { text_sha256: 'blank', poster_reads: { [n]: t }, history: [] })
  const digest = Object.fromEntries((await replaySources(db, { source: 'zalo' })).map((e: Row) => [e.name, e.text_sha256]))
  assert(digest.p1 !== digest.p2 && digest.p1 === digest.p3 && digest.p1 !== 'blank', '사진만 있는 글의 지문')
  const kept = await archivedSource(db, name)
  assert(kept?.job.source === 'facebook' && kept.job_ids.includes(7806), '보관 원문 등록 대상: 받은 묶음 + 이 글에서 나온 공고 번호')
  assert(await archivedSource(db, 'f'.repeat(64)) === null, '보관 줄이 없으면 null')
  same((await replaySources(db, { source: 'facebook:1' })).length, 2, '첫 묶음 = 쪽 번호 없음과 같음')
  same((await replaySources(db, { source: 'facebook:2' })).length, 0, '둘째 묶음 = 21번째부터(2건뿐이라 없음)')
  const before = JSON.stringify(artifacts)
  const two = ['Lô 1 KCN Quế Võ, Bắc Ninh', 'Lô 2 KCN Quế Võ, Bắc Ninh']
  const r = await replayOne(db, name, { readers, readAddress: async () => ({}),
    precheck: wpPre(async () => ({ findable: true, kind: 'exact', location: two[0], stores: two, points: [{ address: two[0], lat: 21, lng: 106 }], company: 'Công ty TNHH ABC Vina' })) })
  same([r.status, r.kind, r.name], ['dry_run', 'register', name], '다시 판정 = 저장 없는 시험 실행')
  same(r.before, [{ id: 7806, title: saved.title, company: saved.company, location: saved.location, occupation_code: '81530', public: true, pin: 'exact' }], '수정 전 = 지금 저장된 같은 글의 공고(실제 공개 여부 포함)')
  same(r.after.map((j: Row) => [j.location, j.pin]), [[two[0], true], [two[1], false]], '수정 뒤 = 등록 가능 판정의 지점별 공고·핀은 그 지점 근거가 있을 때만')
  same(Object.keys(r.calls).sort(), ['anthropic', 'google', 'goong', 'other', 'vietmap'], '실제 호출 수를 받는 곳별로')
  same([r.check.company, Array.isArray(r.check.addresses)], ['Công ty TNHH ABC Vina', true], '등록 판정도 읽은 회사·주소를 같이(지역만 위치가 된 글의 원인 확인)')
  assert(!JSON.stringify(r).includes('Liên hệ') && !JSON.stringify(r).includes('0912'), '답에 원문 글자·전화번호를 싣지 않는다')
  same([JSON.stringify(artifacts), calls.rpc.length, calls.uploads.length], [before, 0, 0], '보관·보류함·등록·사진 저장 없음')
  // 사진 주소가 만료돼도 판정 때 보관한 포스터 글자로 다시 판정한다(대표 2026-12-23 — Zalo 사진 글). 보관 글자가 없으면 예전처럼 사진을 읽는다.
  const pic = { source: 'zalo', source_id: 'z1', source_url: 'https://x.invalid/z1', images: ['https://x.invalid/p1.jpg'], source_text: '', description: '' }
  const picName = await holdName(pic)
  await store.artifactInsertIfAbsent('crawl-source', picName, pic, { poster_reads: { 'https://x.invalid/p1.jpg': 'Tuyển công nhân may. Liên hệ 0987654321' } })
  let reads = 0
  const again = { readers, readAddress: async () => ({}), readPoster: async () => { reads++; return null }, precheck: async () => ({ findable: false, kind: 'unresolved', reason: 'not_found', location: '' }) }
  const zalo = await replayOne(db, picName, again)
  same([zalo.kind, zalo.reason, reads], ['review', 'not_found', 0], '보관한 포스터 글자로 판정(사진을 다시 읽지 않음)')
  ;(artifacts.find((a) => a.name === picName)!.meta as Row).poster_reads = {}
  same([(await replayOne(db, picName, again)).reason, reads > 0], ['poster_read_failed', true], '보관 글자가 없으면 사진을 읽음')
  artifacts.splice(artifacts.findIndex((a) => a.name === picName), 1)
  const unreg = await replayOne(db, loneName, { readers, readAddress: async () => ({}), precheck: async () => ({ findable: false, kind: 'unresolved', reason: 'not_found', location: '' }) })
  same([unreg.kind, unreg.reason, unreg.before], ['review', 'not_found', []], '공고 번호 없는 원문도 다시 판정(수정 전 공고 없음)')
  same([unreg.check.stage, Object.keys(unreg.check).filter((k) => k !== 'occupation').sort()], ['query', ['addresses', 'candidates', 'codes', 'company', 'exclusion', 'reread', 'stage', 'workplace']], '못 찾은 원문은 판정 근거(단계·코드·후보·읽은 회사·주소)를 같이')
  // 원인 확인용(대표 2026-12-21 #1681 3단계): 따르지 않은 Google 장소(이름·주소·좌표)와 AI 직업분류 답(코드·근거·직무) — 다시 판정 답에만, 전화번호 모양은 가림
  const outside = await replayOne(db, loneName, { readers, readAddress: async () => ({}), precheck: async () => ({ findable: false, kind: 'unresolved', reason: 'not_found', location: '',
    trace: { reasons: ['administrative_boundary:mismatch'], google_place: { name: 'OK Mokchang Hà Nội', address: '12 Phố X, Hà Nội', lat: 21.0285, lng: 105.8542 } } }) })
  same(outside.check.google_place, { name: 'OK Mokchang Hà Nội', address: '12 Phố X, Hà Nội', lat: 21.0285, lng: 105.8542 }, '따르지 않은 Google 장소의 이름·주소·좌표')
  same(Object.keys(unreg.check).includes('google_place'), false, 'Google 장소가 없으면 싣지 않음')
  // 지도 후보를 AI가 고르는 답의 모양(대표 2026-12-24)
  const q = { company: 'DELI', workplace: '', address: 'x', text: 'y', candidates: ['a', 'b'] }
  same(await readPlaceByAi(q, async () => ({ pick: 2, why: 'same_place' })), { pick: 2, why: 'same_place' }, '후보 번호로만 답')
  same(await readPlaceByAi(q, async () => ({ pick: 2, why: 'not_enough' })), { pick: 0, why: 'not_enough' }, '확실하지 않으면 고르지 않은 것')
  for (const bad of [{ pick: 3, why: 'same_place' }, { pick: '1', why: 'same_place' }, { pick: 1, why: 'sure' }, null])
    same(await readPlaceByAi(q, async () => bad).catch((e: Error) => e.message), 'bad_answer', '지도에 없는 번호·모르는 답은 오류')
  const office = await replayOne(db, loneName, { readers: { ...readers, readOccupationByAi: async () => ({ code: '33220', evidence: 'Tuyển phụ bếp', roles: [{ code: '33220', role: 'NVKD 0987654321' }] }) },
    readAddress: async () => ({}), precheck: async () => ({ findable: true, kind: 'exact', location: 'Lô 5 KCN Quế Võ, Bắc Ninh', points: [{ address: 'Lô 5 KCN Quế Võ, Bắc Ninh', lat: 21, lng: 106 }], company: 'Công ty TNHH ABC Vina' }) })
  same(office.kind, 'register', '대분류 3도 수집(대표 2026-12-22)')
  same(office.check.occupation, { code: '33220', evidence: 'Tuyển phụ bếp', roles: [{ code: '33220', role: 'NVKD (숫자 가림)' }] }, 'AI 직업분류 답(코드·근거 구절·직무)을 같이, 전화번호 모양은 가림')
  // AI가 처음 준 답(묶음·코드·직무)을 부른 순서대로 같이 — 코드가 빈 까닭이 AI의 답인지 코드의 처리인지 가른다(2026-12-24)
  same(replayCheck({ job: { occupation_code: '21', occupation_evidence: 'Kỹ sư', _reads: { occupation: { initial: [{ group: '21', title: 'x', roles: [{ group: '21', role: 'Kỹ sư 0901234567' }] }, { code: null, roles: [] }] } } } }).occupation.answers,
    ['{"group":"21","roles":[["21","Kỹ sư (숫자 가림)"]]}', '{"code":null,"roles":[]}'], 'AI 원래 답 요약, 전화번호 모양은 가림')
  assert(!JSON.stringify(unreg).includes('Liên hệ') && !JSON.stringify(unreg).includes('0912'), '판정 근거에도 원문 글자·전화번호 없음')
  // 판정 불일치(대표 2026-12-21): 저장된 같은 글 공고의 직업 대분류(8 — 81530)와 이번 판정(3)이 다르면 등록 가능·수집 안 함으로 세지 않고 불일치로
  const flip = await replayOne(db, name, { readers: { ...readers, readOccupationByAi: async () => ({ code: '33220', evidence: 'Tuyển phụ bếp' }) }, readAddress: async () => ({}),
    precheck: wpPre(async () => ({ findable: true, kind: 'exact', location: two[0], points: [{ address: two[0], lat: 21, lng: 106 }], company: 'Công ty TNHH ABC Vina' })) })
  same([flip.kind, flip.reason, flip.occupation_mismatch], ['review', 'occupation_inconsistent', { before: ['81530'], after: ['33220'] }], '저장된 공고와 대분류가 다르면 판정 불일치')
  same([flip.after.length, flip.after[0].pin, flip.workplaces.statuses, Array.isArray(flip.deferred)], [1, true, { match: 1 }, true], '불일치로 멈춰도 지점별 위치 결과는 같이 답한다')
  same(r.kind, 'register', '같은 대분류(저장 81530·판정 8153)면 불일치 아님')
  // 단계별 결과(대표 2026-12-22 #1681 2단계): 기존 공고 → 연락처 → 지점별 기존 공고 → 공개 판정(쓰기 경로라 부르지 않음)
  same([r.gates.contact, r.gates.publish, r.gates.branches.length], [{ ok: true, reason: 'ok' }, { status: 'not_run', reason: 'write_path_isolated_only' }, 2], '단계별 결과: 연락처 통과·공개 판정은 격리 DB에서만·지점마다 기존 공고 대조')
  assert(['existing', 'new'].includes(r.gates.existing.status) && r.gates.branches.every((b: Row) => ['existing', 'new'].includes(b.existing.status)), '기존 공고 대조 결과는 기존/새 공고 둘 중 하나')
  same([flip.gates.contact.ok, unreg.gates.publish.status], [true, 'not_run'], '불일치·제외 판정에도 단계별 결과')
  const silent = { ...lone, source_id: 'p3', employer_phone: '', source_text: 'Tuyển phụ bếp', description: '[source:facebook] Tuyển phụ bếp' }
  const silentName = await holdName(silent)
  await store.artifactInsertIfAbsent('crawl-source', silentName, silent, { history: [] })
  const quiet = await replayOne(db, silentName, { readers, readAddress: async () => ({}), precheck: async () => { throw new Error('연락처 없으면 위치 확인을 부르지 않는다') } })
  same([quiet.kind, quiet.reason, quiet.gates.contact, quiet.gates.existing.status, quiet.calls], ['review', 'no_contact', { ok: false, reason: 'no_contact', hold: 'review' }, 'new', undefined], '연락처 없는 원문: 받는 곳처럼 AI·지도 없이 검토 보류')
  const expired = { ...lone, source_id: 'p4', application_deadline: '2020-01-01' }
  const expiredName = await holdName(expired)
  await store.artifactInsertIfAbsent('crawl-source', expiredName, expired, { history: [] })
  same((await replayOne(db, expiredName, { readers, readAddress: async () => ({}), precheck: async () => { throw new Error('부르면 안 됨') } })).gates.contact, { ok: false, reason: 'deadline_expired', hold: 'rejected' }, '마감 지남: 제외(날짜 글자 없이 사유 코드만)')
  // 읽기 전용 DB: 기존 공고 조회(select)는 그대로, 쓰기 함수·쓰기 요청은 보내지 않고 센다
  {
    const { db: raw, calls: rawCalls } = fakeSupabase({ jobs: [saved] })
    const ro = readOnlyDb(raw)
    const before = rawCalls.rpc.length
    const tries = await Promise.all(['ingest_job', 'job_intake_publish', 'job_duplicate_check', 'job_judgment_write'].map((fn) => ro.rpc(fn, { p_job: 7806 })))
    await ro.from('local_jobs').update({ active: false }).eq('id', 7806)
    await ro.from('research_artifacts').insert({ kind: 'location-hold' })
    same([tries.map((t: Row) => (t.error as Row)?.message), ro.blocked.writes, ro.blocked.rpc, rawCalls.rpc.length - before],
      [Array(4).fill('blocked_in_replay'), 6, ['ingest_job', 'job_intake_publish', 'job_duplicate_check', 'job_judgment_write'], 0], '쓰기 경로는 실제로 부르지 않고 막은 수를 센다')
    same(saved.active, true, '막은 고치기는 공고에 닿지 않는다')
  }
  same((await replayOne(db, 'f'.repeat(64), { readers, readAddress: async () => ({}), precheck: async () => { throw new Error('부르면 안 됨') } })).reason, 'no_archived_source', '보관 줄이 없으면 판정하지 않는다')
  same((await replayOne(db, await holdName({ ...fb, branch_location: 'Lô 1' }), { readers, readAddress: async () => ({}), precheck: async () => { throw new Error('부르면 안 됨') } })).reason, 'branch_row', '지점 줄은 원래 글이 아니다')
}
// 실제 호출 세기: 받는 곳(주소)별, 끝나면 원래 fetch로 돌아간다
{
  const real = globalThis.fetch
  globalThis.fetch = (async () => new Response('{}')) as typeof fetch
  const inner = globalThis.fetch
  try {
    const { value, calls } = await countingCalls(async () => {
      for (const u of ['https://api.anthropic.com/v1/messages', 'https://api.anthropic.com/v1/messages', 'https://places.googleapis.com/v1/places:searchText', 'https://maps.vietmap.vn/api/search/v4?x', 'https://rsapi.goong.io/Place', 'https://x.supabase.co/rest/v1/a'])
        await fetch(u)
      await fetch(new Request('https://maps.googleapis.com/maps/api/geocode/json'))
      return 7
    })
    same([value, calls], [7, { anthropic: 2, google: 2, vietmap: 1, goong: 1, other: 1 }], 'AI·지도 실제 호출 수')
    assert(globalThis.fetch === inner, '세기가 끝나면 원래 fetch')
  } finally { globalThis.fetch = real }
}

console.log('intake: 받기 전용 열쇠·받지 않는 칸·요청 처리·시험 실행·DB 통로·사진·엔진 부품·끝에서 끝까지 — all assertions passed')

// 지점별 최초 답과 가공값은 비공개 이력에만, 지도 판정은 같은 지점 원본에만 남긴다.
{
  const { db, artifacts, calls } = fakeSupabase()
  const a = 'KCN Quế Võ, Bắc Ninh', b = 'Bắc Ninh'
  const raw = { addresses: [a, a, 'not-in-source', b] }
  const d = intakeDeps({ ask: async () => raw })
  const read = await d.readAddresses(TEXT, [])
  same(read.initial, [raw], '최초 AI 답 보존')
  same(read.addresses, [a, b], '가공 뒤 유효 주소')
  const result = await receiveOne(db, post(), { readers: { ...readers, readAddressesByAi: async () => read },
    precheck: wpPre(async () => ({ findable: true, location: a, stores: [a, b],
      points: [a, b].map((address, i) => ({ address, lat: 21 + i, lng: 106 })) })), readAddress: async () => ({}) })
  same(calls.rpc.map(p => p._intake_points), [[{address:a,lat:21,lng:106}], [{address:b,lat:22,lng:106}]], '지점별 좌표 연결')
  const events = artifacts.filter(r => r.kind === 'crawl-source').flatMap(r => (r.meta as any).history)
  const saved = events.find(e => e.branch === a)
  same(saved.readings.addresses.initial, [raw], '비공개 이력에서 최초 응답 확인')
  same(saved.readings.addresses.processed.addresses, [a,b], '비공개 이력에서 가공값 확인')
  assert(!JSON.stringify([calls.rpc, result]).includes('not-in-source'), '미검증 응답은 등록·공개 응답에 없음')
}

// AI 근거는 원문 검증에서만 쓰고 공개 저장 payload에는 분류 필드만 허용한다.
{
  const rows: Array<Record<string, unknown>> = []
  const store = intakeDb({
    from: (table: string) => ({ select: () => ({ eq: () => ({ data: table === 'job_brands'
      ? [{ id: 7, name: 'Demo', category: 'retail', domain: 'example.org' }] : [{ brand_id: 7, alias: 'Demo Store' }] }) }) }),
    rpc: (_: string, { p }: { p: Record<string, unknown> }) => { rows.push(p); return { data: 101 } },
  })
  await store.ingest({ company: 'Demo Store', photo_class: { v: 1, env: 'cafe', product: null, evidence: 'private', raw: 'private' } })
  same(rows[0].photo_class, { v: 1, env: 'cafe', product: null, brand_id: 7 }, '원문은 공개되지 않고 브랜드는 재사용')
}
{
  const calls: string[] = []
  const store = intakeDb({ rpc: (name: string, args: { p: Record<string, unknown> }) => {
    calls.push(name)
    if (name === 'job_judgment_write') assert(args.p.only_if_no_photo_class, 'existing class is protected')
    return { data: 101 }
  } })
  const payload = { job_id: 101, refresh: true, photo_class: { v: 1, env: 'cafe', product: null } }
  await store.ingest({ ...payload, update_fields: ['photo_class'] })
  await store.ingest({ ...payload, update_fields: ['salary','photo_class'] })
  same(calls, ['job_judgment_write', 'ingest_job', 'job_judgment_write'], '기존 공고는 사진만 빈칸 조건으로 쓰고 다른 보완은 그대로')
}

// 2026-12-17 ⑤ 무저장 검증: 읽기 전용 DB(쓰기 막음, 지도 월 한도 예약은 운영과 같이 거침)와 근무지 번호별 좌표 대조(운영과 같은 buildPayload)
{
  const sent: string[] = []
  const real = { from: (t: string) => ({ select: () => ({ eq: async () => ({ data: [t], error: null }) }), upsert: () => { sent.push('upsert'); return Promise.resolve({}) }, insert: () => { sent.push('insert'); return Promise.resolve({}) } }),
    rpc: async (name: string) => { sent.push(`rpc:${name}`); return { data: name === 'external_api_reserve' ? false : 'r', error: null } } }
  const ro = readOnlyDb(real)
  same(await (ro.from('x') as any).select().eq(), { data: ['x'], error: null }, '읽기는 그대로')
  same(await (ro.from('research_artifacts') as any).upsert({}, {}), { data: null, error: null }, '쓰기는 보내지 않음')
  // 지도 검색 결과 저장만 보낸다(대표 2026-12-25) — 보류함·원본 등 같은 표의 다른 종류, 다른 표, 다른 쓰기는 그대로 막음
  {
    const kept: string[] = []
    const cacheDb = { from: (t: string) => ({ upsert: async (r: Row) => { kept.push(`${t}:upsert:${r.kind}`); return { error: null } }, insert: async () => { kept.push(`${t}:insert`); return {} } }), rpc: async () => ({}) }
    const c = readOnlyDb(cacheDb)
    await (c.from('research_artifacts') as any).upsert({ kind: 'map-r1-query', name: 'k' }, { onConflict: 'kind,name' })
    await (c.from('research_artifacts') as any).upsert({ kind: 'location-hold' }, {})
    await (c.from('research_artifacts') as any).upsert([{ kind: 'map-r1-query' }], {})
    await (c.from('research_artifacts') as any).insert({ kind: 'map-r1-query' })
    await (c.from('local_jobs') as any).upsert({ kind: 'map-r1-query' }, {})
    same([kept, c.blocked.writes], [['research_artifacts:upsert:map-r1-query'], 4], '지도 검색 결과만 저장')
  }
  same(await (ro.from('t') as any).insert({}).select('id').single(), { data: null, error: null }, '이어 붙인 쓰기도 보내지 않음')
  same(await ro.rpc('external_api_reserve', {}), { data: false, error: null }, '월 한도 예약은 실제 DB가 판정(한도면 지도 안 부름)')
  same((await ro.rpc('location_site_memory', {})).data, 'r', '읽기 함수는 보냄')
  assert((await ro.rpc('ingest_job', {})).error != null, '등록 함수는 막음')
  same([sent, ro.blocked.writes, ro.blocked.reserve, ro.blocked.rpc], [['rpc:external_api_reserve', 'rpc:location_site_memory'], 3, 1, ['ingest_job']], '막은 쓰기 수·예약 수')
  const p = { address: 'Lô C2, KCN Quế Võ', lat: 21.1, lng: 106.1, kind: 'exact', source: 'google_places' }, q = { ...p, address: 'B', lat: 9 }
  const job = (id: string, point: unknown, rows = [{ raw_address: 'KCN Quế Võ' }]) => ({ title: 'T', company: 'C', source: 'facebook', location: 'KCN Quế Võ', work_locations: rows, _workplace: { id, point } })
  same(workplaceAudit({ workplaces: [{ id: 'w1', point: p }], jobs: [job('w1', p)] }).map((a: any) => a.status), ['match'], '확정 좌표가 근무지 줄로 전달 = 일치')
  same(workplaceAudit({ workplaces: [{ id: 'w1', point: p }], jobs: [job('w1', p, [{ raw_address: 'A' }, { raw_address: 'B' }])] }).map((a: any) => a.status), ['lost'], '전달 안 되면 유실')
  same(workplaceAudit({ workplaces: [{ id: 'w1', point: p }, { id: 'w2', point: q }], jobs: [job('w1', p)] }).map((a: any) => a.status), ['match', 'lost'], '공고에 안 잡힌 번호도 유실로 셈')
  same(workplaceAudit({ workplaces: [{ id: 'w1', point: p }], jobs: [job('w1', q)] }).map((a: any) => a.status), ['other_branch'], '다른 좌표 = 다른 지점 연결')
  same(workplaceAudit({ workplaces: [{ id: 'w1', point: null }], jobs: [job('w1', null)] }).map((a: any) => a.status), ['none'], '확정 좌표 없음')
}
console.log('intake 2026-12-17 무저장 검증(읽기 전용 DB·근무지 대조) — 통과')
