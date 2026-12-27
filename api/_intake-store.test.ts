// 받는 곳의 보관·보류·같은 공고 판정 시험. _intake-store.cases.json = 크롤러 입구(crawler/ingest_gateway.py·job_criteria.py·pin_guard.py)의 같은 함수에
// 같은 입력을 넣어 얻은 출력(대조값)이다 — 옛 길과 새 길이 같은 줄 이름·같은 판정을 내야 전환 동안 같은 공고를 두 번 보류·등록하지 않는다.
import cases from './_intake-store.cases.json' with { type: 'json' }
import { IntakeEngine, type IntakeDeps } from '../src/lib/intakeEngine.ts'
import { intakePoint, segmentIdentity, receiveJob, RAW_ONLY_FIELDS, retryHeld, heldSource, HOLD_RETRY_GAP_MINUTES, archiveSource, buildPayload, canonicalSourceUrl, coreHoldReason, holdJob, holdName, knownJob, locationIdentity, locationRecord, recordUnfound,
  sameLocation, sourceOrigin, supplementUpdates, textHash, HOLD_KIND, SOURCE_KIND, StoreError, LookupError, EXISTING_LOOKUP_FAILED, NO_CONTACT_REASON, TRACKED, type ArtifactRow, type Judged, type ExistingRow, type IntakeDb } from './_lib/intake-store.ts'
import { LOOKUP_COLUMNS } from './_lib/intake-runtime.mjs'

/** 가짜 위치 확인 답에 실제 위치 확인(precheckLocation)처럼 근무지 번호 목록(workplaces)을 붙인다(2026-12-17 ①) — 찾은 지점마다 w1·w2…, 좌표는 가짜 답이 지점마다 준 것. 이미 있으면 그대로. */
const withWorkplaces = (v: any) => {
  if (!v || v.findable !== true || Array.isArray(v.workplaces)) return v
  const stores = (Array.isArray(v.stores) && v.stores.length ? v.stores : [v.location]).map(String)
  const points = Array.isArray(v.points) ? v.points : []
  return { ...v, workplaces: stores.map((address: string, i: number) => ({ id: `w${i + 1}`, address,
    point: points.find((p: any) => p.address === address) ?? (stores.length === 1 && points.length === 1 ? points[0] : null) })) }
}
const wpPre = (f: any) => (f ? (input: any) => Promise.resolve(f(input)).then(withWorkplaces) : f)

function eq(a: unknown, b: unknown, name: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`)
}
type Job = Record<string, unknown>

// 1) 줄 이름·원문 해시·원본 식별자·입구 묶음이 파이썬과 같다
for (const c of cases.jobs as { job: Job; name: string; hash: string; canon: string | null; payload: Job; refresh: Job; origin: string | null }[]) {
  eq(await holdName(c.job), c.name, `줄 이름(${c.job.source})`)
  eq(await textHash(c.job), c.hash, `원문 해시(${c.job.source})`)
  eq(canonicalSourceUrl(c.job.source_url), c.canon, `원본 식별자(${c.job.source})`)
  eq(buildPayload(c.job), c.payload, `입구 묶음(${c.job.source})`)
  eq(buildPayload(c.job, { jobId: 7, updateFields: ['salary'] }), c.refresh, `다시 수집 묶음(${c.job.source})`)
  eq(sourceOrigin(String(c.job.source ?? ''), c.job.source_url), c.origin, `사이트 주소(${c.job.source})`)
}

// 1-1) 받는 곳이 AI에 물어 값이 없던 입력은 지문만 원본 기록(submitted._ai_reads)에 간다 — 원문 글자를 다시 싣지 않고, 다시 수집(job_id)에는 넣지 않는다.
{
  const { askedHash } = await import('../scripts/ocr/fill-scope.mjs')
  const job: Job = { source: 'facebook', title: 'T', source_text: 'S', _ai_asked: { occupation: 'T|S', work_days: 'S' } }
  eq(buildPayload(job)._ai_reads, { occupation: askedHash('T|S'), work_days: askedHash('S') }, '물은 입력 지문')
  eq(buildPayload(job, { jobId: 7 })._ai_reads, undefined, '다시 수집에는 지문 없음')
  // 사진 판독에서 온 값의 출처(대표 2026-12-23): 원문 전체가 사진 글자면 그 원문 지문, 사진에만 있던 칸 이름. 원본 기록에만 간다
  eq([buildPayload({ ...job, _source_from_poster: true, _poster_fields: ['salary'] })._poster_source, buildPayload({ ...job, _poster_fields: ['employer_phone'] })._poster_source, buildPayload(job)._poster_source],
    [{ text: askedHash('S'), fields: ['salary'] }, { fields: ['employer_phone'] }, undefined], '사진 출처 기록')
  eq('_ai_asked' in buildPayload(job), false, '내부 칸은 입구에 안 감')
}

// 2) 위치 식별자·같은 지점 판정이 파이썬(pin_guard)과 같다
for (const [text, key] of cases.ident as [string, string][]) eq(locationIdentity(text), key, `위치 식별자(${text})`)
for (const [a, b, same] of cases.same as [string, string, boolean][]) eq(sameLocation(a, b), same, `같은 지점(${a} | ${b})`)

// 3) 핵심 정보 사전 검사(마감·연락처)
for (const [job, today, want] of cases.core as [Job, string, string | null][]) eq(coreHoldReason(job, today), want, `사전 검사(${JSON.stringify(job)})`)

// 4) 위치 제외 기록
for (const [reason, verdict, job, want] of cases.records as [string, Job, Job, Job][]) eq(locationRecord(reason, verdict, job), want, `제외 기록(${reason})`)

// 4-1) 원문에서 읽어 지도에 물은 주소가 있으면 그 주소로 제외 사유를 적는다(수집기 지역 칸만 보고 '위치 근거 없음'으로 적지 않는다)
eq(locationRecord('not_found', { location: 'Huyện Thuận Thành, Bắc Ninh', trace: { external_attempts: { vietmap: 1, goong: 1 } } }, { location: 'Huyện Thuận Thành, Bắc Ninh', _ai_addresses: ['Đội 15 thôn Ngọc Nội, xã Trạm Lộ'] }),
  { exclusion: 'address_not_found', stage: 'map', codes: [], candidates: [], reread: false }, '제외 기록: 읽어 낸 주소로 판정')
eq(locationRecord('not_found', { location: 'Huyện Thuận Thành, Bắc Ninh', trace: { external_attempts: { vietmap: 1 } } }, { location: 'Huyện Thuận Thành, Bắc Ninh', _ai_addresses: [] }).exclusion,
  'no_location_evidence', '제외 기록: 읽어 낸 주소가 없으면 지역 칸 그대로')

// 가짜 DB(좁은 통로)
function fakeDb(rows: ExistingRow[] = []) {
  const store = new Map<string, ArtifactRow>()
  const db: IntakeDb & { store: Map<string, ArtifactRow>; fail?: boolean; hidden: number[]; hideFails?: boolean } = {
    store,
    async artifactGet(kind, name) { if (db.fail) throw new Error('db'); return store.get(`${kind}/${name}`) ?? null },
    async artifactInsertIfAbsent(kind, name, payload, meta) { if (db.fail) throw new Error('db'); if (!store.has(`${kind}/${name}`)) store.set(`${kind}/${name}`, structuredClone({ payload, meta })) },
    async artifactSetMeta(kind, name, meta, payload) {
      if (db.fail) throw new Error('db')
      const row = store.get(`${kind}/${name}`)!
      row.meta = structuredClone(meta)
      if (payload) row.payload = structuredClone(payload)
    },
    async artifactsDue(kind, statuses, before, limit, opt = {}) {
      const offset = opt.offset ?? 0
      return [...store].filter(([k, r]) => k.startsWith(`${kind}/`) && statuses.includes(String(r.meta.status)) && String(r.meta.next_at ?? '') < before && r.meta.next_at != null
        && (opt.reason == null || r.meta.reason === opt.reason))
        .sort((a, b) => String(a[1].meta.next_at).localeCompare(String(b[1].meta.next_at))).slice(offset, offset + limit).map(([k, r]) => ({ name: k.slice(kind.length + 1), ...structuredClone(r) }))
    },
    async artifactClaim(kind, name, nextAt, meta) {
      const row = store.get(`${kind}/${name}`)
      if (!row || String(row.meta.next_at) !== nextAt) return false
      row.meta = structuredClone(meta)
      return true
    },
    async judgedByContent(key) {
      if (db.fail) throw new Error('db')
      return [...store].filter(([k]) => k.startsWith(`${SOURCE_KIND}/`)).map(([, r]) => r.meta.judged as Judged | undefined).filter((j): j is Judged => j?.key === key)
        .sort((a, b) => b.at.localeCompare(a.at))[0] ?? null
    },
    async ingest() { return 1 },
    // 실제 통로처럼 목록에는 판정 칸만, 찾은 한 줄은 전체 칸으로
    async existingRows() { if (db.fail) throw new Error('db'); return rows.map(({ id, title, company, location, source_url }) => ({ id, title, company, location, source_url })) },
    async existingRow(id) { if (db.fail) throw new Error('db'); return rows.find((r) => r.id === id) ?? null },
    async hide(id) { if (db.hideFails) throw new Error('db'); db.hidden.push(id) },
    hidden: [],
  }
  return db
}

// 5) 같은 공고 판정(원본 글 + 지점)이 수집기의 기존 공고 대조(match_existing_row)와 같다
{
  const db = fakeDb(cases.rows as ExistingRow[])
  for (const [probe, want] of cases.known as [Job, number | null][]) eq((await knownJob(db, probe))?.id ?? null, want, `같은 공고(${probe.title} @ ${probe.location})`)
  db.fail = true
  // 조회 실패를 '없음(새 공고)'으로 보지 않는다 — 예전 기대값(null)은 실패를 삼켜 같은 공고를 새로 등록하던 결함을 담고 있었다.
  let failed: unknown = null
  try { await knownJob(db, (cases.known as [Job, number | null][])[0]![0]) } catch (e) { failed = e }
  eq(failed instanceof LookupError, true, '조회 실패는 오류(새 공고로 진행하지 않음)')
}

// 6) 보류함: 내부 칸은 빼고(판독 표지 _company_from_text·_occupation_v·_title_from_ai만 남김 — 다시 확인 때 같은 판 코드만 재사용, 2026-12-16 ④), 이미 있는 줄은 덮어쓰지 않으며, 보관 실패는 StoreError
{
  const db = fakeDb()
  const job = { source: 'facebook', source_url: 'https://fb.com/p/1', title: 'T', _company_from_text: true, _occupation_v: 'v1', _poster_text: 'x' }
  await holdJob(db, job, 'google_quota')
  const row = db.store.get(`${HOLD_KIND}/${await holdName(job)}`)!
  eq(Object.keys(row.payload).sort(), ['_company_from_text', '_occupation_v', 'source', 'source_url', 'title'], '보류 원본 칸')
  eq([row.meta.status, row.meta.reason, row.meta.attempts, String(row.meta.next_at) > new Date(Date.now() + (HOLD_RETRY_GAP_MINUTES - 1) * 60000).toISOString()], ['held', 'google_quota', 0, true], '보류 상태(다시 확인은 간격 뒤부터)')
  await holdJob(db, job, 'not_found', 'rejected', { stage: 'map' })
  eq(db.store.get(`${HOLD_KIND}/${await holdName(job)}`)!.meta.status, 'held', '이미 있는 보류 줄은 덮어쓰지 않음')
  const other = { ...job, source_url: 'https://fb.com/p/2' }
  await holdJob(db, other, 'not_found', 'rejected', { stage: 'map' })
  const r2 = db.store.get(`${HOLD_KIND}/${await holdName(other)}`)!.meta
  eq([r2.status, r2.location_check, String(r2.next_at) > String(r2.held_at)], ['rejected', { stage: 'map' }, true], '제외 줄(위치 기록 포함)')
  // 검증 저장(숨김)은 보류하지 않고 원본만 보관
  const hidden = { ...job, source_url: 'https://fb.com/p/3', admin_hidden: true }
  await holdJob(db, hidden, 'google_quota')
  eq([db.store.has(`${HOLD_KIND}/${await holdName(hidden)}`), db.store.has(`${SOURCE_KIND}/${await holdName(hidden)}`)], [false, true], '숨김 저장은 원본만')
  db.fail = true
  let code = ''
  try { await holdJob(db, { ...job, source_url: 'https://fb.com/p/4' }, 'x') } catch (e) { code = e instanceof StoreError ? e.code : '' }
  eq(code, 'hold_store_failed', '보관 실패는 오류(글을 처리 완료로 세지 않음)')
}

// 7) 원본 보관: 처음은 원문 그대로, 같은 사건 반복은 한 줄(횟수), 바뀐 원문은 versions에 한 번만, 지점마다 다른 줄
{
  const db = fakeDb()
  const job = { source: 'muaban', source_url: 'https://muaban.net/a-id1.html', source_text: '원문 1', _x: 1 }
  const name = await archiveSource(db, job, { stage: 'ingest', outcome: 'registered', job_id: 5, note: '' })
  await archiveSource(db, job, { stage: 'ingest', outcome: 'registered', job_id: 5 })
  await archiveSource(db, { ...job, source_text: '원문 2' }, { stage: 'ingest', outcome: 'refreshed', job_id: 5 })
  await archiveSource(db, { ...job, source_text: '원문 2' }, { stage: 'ingest', outcome: 'refreshed', job_id: 5 })
  const row = db.store.get(`${SOURCE_KIND}/${name}`)!
  const history = row.meta.history as Job[], versions = row.meta.versions as Job[]
  eq([row.payload.source_text, '_x' in row.payload, 'note' in history[0]!], ['원문 1', false, false], '처음 원문 그대로·내부 칸·빈 값 제외')
  eq(history.map((h) => [h.outcome, h.count ?? 1]), [['registered', 2], ['refreshed', 2]], '같은 사건은 한 줄로 접음(원문이 바뀌면 새 줄)')
  eq(versions.map((v) => v.source_text ?? null), [null, '원문 2'], '바뀐 원문 글자는 한 번만')
  const branch = await archiveSource(db, { ...job, branch_location: 'Số 9 Trần Phú' }, { stage: 'ingest', outcome: 'registered' })
  eq(branch !== name, true, '지점마다 다른 줄')
  const bh = db.store.get(`${SOURCE_KIND}/${branch}`)!.meta.history as Job[]
  eq([bh[0]!.source, bh[0]!.source_name, (row.meta.history as Job[])[0]!.source_name ?? null], ['muaban', name, null], '지점 줄 이력에 원래 글 줄 이름(원래 글 줄에는 없음)')
  // 예전에 수집원(source) 없이 보관된 원본 줄(Facebook 미리보기): 다시 받으면 빈 식별 칸만 채우고 있는 값은 그대로
  {
    const pre = { source_url: 'https://fb.com/p/77', source_text: '원문', title: 'Cũ' }
    const n = await holdName(pre)
    db.fail = false
    db.store.set(`${SOURCE_KIND}/${n}`, { payload: { ...pre, note: 'giữ' }, meta: { first_at: 'x', history: [] } })
    await archiveSource(db, { ...pre, source: 'facebook', title: 'Mới', company: 'ABC' }, { stage: 'collected' })
    eq(db.store.get(`${SOURCE_KIND}/${n}`)!.payload, { ...pre, note: 'giữ', source: 'facebook', company: 'ABC' }, '빠진 수집원·회사만 채움(제목 등 있는 값은 그대로)')
  }
  // 못 찾은 지점 기록(상한 초과 기록은 없음 — 상한 없음, 2026-12-14), 기록 실패는 막지 않음
  await recordUnfound(db, job, { unfound: ['A', ' '], unfound_kinds: ['no_number'], overflow: ['F', 'G'], trace: { reasons: ['google:not_found'] } })
  const outcomes = (db.store.get(`${SOURCE_KIND}/${name}`)!.meta.history as Job[]).map((h) => h.outcome)
  eq(outcomes.slice(-1), ['stores_not_found'], '지점 기록'); eq(outcomes.includes('stores_over_limit'), false, '상한 초과 기록 없음')
  db.fail = true
  await recordUnfound(db, job, { unfound: ['A'] })
}

// 8) 받은 공고 1건 처리 — 입구 ingest_job(새 공고)과 같은 순서·같은 사유
{
  const engine = (over: Partial<IntakeDeps> = {}) => new IntakeEngine({
    readCompany: async () => ({ name: 'ABC' }), readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
    readOccupation: async () => ({ code: '9329', evidence: 'đóng gói' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null,
    readAddress: async () => ({}), ...over, precheck: wpPre(over.precheck ?? (async () => ({ findable: true, location: 'Số 1 Lê Lợi, Bắc Ninh' }))) })
  const post = (over: Job = {}): Job => ({ source: 'muaban', source_url: 'https://muaban.net/x-id9.html', title: 'Tuyển công nhân', company: 'ABC',
    source_text: 'Tuyển công nhân đóng gói', location: 'Bắc Ninh', employer_phone: '0912345678', ...over })
  const history = async (db: ReturnType<typeof fakeDb>, job: Job) => ((db.store.get(`${SOURCE_KIND}/${await holdName(job)}`)?.meta.history ?? []) as Job[]).map((h) => h.outcome ?? h.stage)
  const held = async (db: ReturnType<typeof fakeDb>, job: Job) => db.store.get(`${HOLD_KIND}/${await holdName(job)}`)?.meta

  // 정상 등록: 원본 먼저 보관 → 입구에 내부 칸 없이 → 이력에 받은 시각·저장 시각
  {
    const db = fakeDb(); const sent: Job[] = []
    db.ingest = async (p) => { sent.push(p); return 41 }
    const r = await receiveJob(db, engine(), post(), { times: { read_at: '2026-12-11T01:00:00Z', received_at: '2026-12-11T01:00:02Z' } })
    eq(r, { status: 'registered', job_ids: [41], held_branches: 0 }, '정상 등록')
    // 밑줄 칸은 원본 기록 전용 두 칸(확인한 좌표 _intake_points·물은 입력 지문 _ai_reads)만 — 공고 칸으로는 가지 않는다(입구가 local_jobs 칸만 받음)
    eq([sent[0]!.channel, sent[0]!.occupation_code, Object.keys(sent[0]!).filter((k) => k.startsWith('_') && !(RAW_ONLY_FIELDS as readonly string[]).includes(k))], ['crawler_muaban', '9329', []], '입구 묶음')
    const h = db.store.get(`${SOURCE_KIND}/${await holdName(post())}`)!.meta.history as Job[]
    eq([h[0]!.stage, h[0]!.read_at, h[1]!.outcome, h[1]!.job_id, typeof h[1]!.saved_at], ['collected', '2026-12-11T01:00:00Z', 'ingested', 41, 'string'], '이력: 받음 → 저장')
    eq([h[1]!.read_at, h[1]!.received_at], ['2026-12-11T01:00:00Z', '2026-12-11T01:00:02Z'], '결과 줄에도 읽은·받은 시각(결과 줄 하나로 읽음→공개 시간을 센다)')
  }
  // 대표 2026-12-17 ⑤: 원본 보관 전에 사진 복사(제외·수집 안 함 글도), 판정 때 읽은 포스터 글자는 원본 보관 줄에 남긴다
  {
    const db = fakeDb()
    const fbPost = post({ source_url: 'https://fb.com/p/77', source: 'facebook', company: '', description: '[source:facebook] x', images: ['https://x.fbcdn.net/a.jpg'] })
    const order: string[] = []
    const beforeArchive = async (of: Job) => { order.push(db.store.has(`${SOURCE_KIND}/${await holdName(of)}`) ? 'after' : 'before'); of.images = ['facebook/a.jpg'] }
    const r = await receiveJob(db, engine({ readCompany: async () => ({ name: '' }), readPoster: async () => 'CÔNG TY POSTER - KCN Quế Võ' }), fbPost, { beforeArchive })
    const row = db.store.get(`${SOURCE_KIND}/${await holdName(fbPost)}`)!
    eq([r.status, order, row.payload.images, row.meta.poster_reads], ['refused', ['before'], ['facebook/a.jpg'], { 'facebook/a.jpg': 'CÔNG TY POSTER - KCN Quế Võ' }],
      '보관 전 사진 복사 → 보관 줄에 우리 사진, 수집 안 함 글도 포스터 글자 보관')
    const failing = post({ source_url: 'https://fb.com/p/78', source: 'facebook', company: '', description: '[source:facebook] x' })
    eq((await receiveJob(db, engine({ readCompany: async () => ({ name: '' }) }), failing, { beforeArchive: async () => { throw new Error('storage') } })).status, 'refused', '사진 복사 실패는 보관·판정을 막지 않는다')
    eq(db.store.get(`${SOURCE_KIND}/${await holdName(failing)}`)!.meta.poster_reads, undefined, '읽은 포스터가 없으면 칸을 만들지 않는다')
  }
  // 똑같은 글(대표 2026-12-26): 글 주소만 다른 재게시는 AI·지도 전에 지난 판정으로 끝낸다
  {
    const make = (rows: ExistingRow[] = []) => {
      const db = fakeDb(rows), n = { ai: 0, sent: [] as Job[] }
      db.ingest = async (p) => { n.sent.push(p); return p.job_id ? Number(p.job_id) : 41 }
      const e = (name = 'ABC') => engine({ readPoster: async () => 'poster', readCompany: async () => { n.ai++; return { name } }, precheck: async () => { n.ai++; return { findable: true, location: 'Số 1 Lê Lợi, Bắc Ninh' } } })
      return { db, n, e }
    }
    const again = (i: number, over: Job = {}) => post({ source_url: `https://muaban.net/again-id${i}.html`, images: ['zalo/a.jpg'], ...over })
    const saved = (over: Partial<ExistingRow> = {}): ExistingRow => ({ id: 41, active: true, origin: 'crawler', source_text: 'Tuyển công nhân đóng gói', source_posted_on: '2026-12-01', ...over })

    // 거절된 글: 같은 규칙 판이면 건너뛰고(이력은 남김), 규칙 판이 바뀌거나 모르면 다시 판정
    {
      const { db, n, e } = make(), none = (i: number) => again(i, { source: 'facebook', company: '', description: '[source:facebook] x' })
      eq((await receiveJob(db, e(''), none(1), { rules: 'v1' })).status, 'refused', '첫 글 거절')
      const first = n.ai, r = await receiveJob(db, e(''), none(2), { rules: 'v1' })
      eq([r.status, n.ai, (await history(db, none(2))).at(-1)], ['refused', first, 'ingest_rejected'], '거절된 똑같은 글은 AI 없이 같은 사유')
      await receiveJob(db, e(''), none(3), { rules: 'v2' })
      eq(n.ai > first, true, '규칙 판이 바뀌면 다시 판정')
      const second = n.ai
      await receiveJob(db, e(''), none(4), {})
      eq(n.ai > second, true, '규칙 판을 모르면 다시 판정')
      const third = n.ai
      await receiveJob(db, e(''), none(5), { rules: 'v2', keep: async () => undefined })
      eq(n.ai > third, true, '보류함 다시 확인은 건너뛰지 않는다')
    }
    // 등록된 글: 공개 중이면 게시일만 더 늦은 날로, 이른 날·숨김·비공개는 그대로
    {
      const rows: ExistingRow[] = []
      const { db, n, e } = make(rows)
      eq((await receiveJob(db, e(), again(1))).status, 'registered', '첫 글 등록')
      const ai = n.ai, sentFirst = n.sent.length
      rows.push(saved())
      eq(await receiveJob(db, e(), again(2, { source_posted_on: '2026-12-20' })), { status: 'existing', job_id: 41 }, '똑같은 글은 기존 공고')
      eq([n.ai, n.sent.slice(sentFirst).map((p) => [p.job_id, p.update_fields, p.source_posted_on])], [ai, [[41, ['source_posted_on'], '2026-12-20']]], 'AI 없이 게시일만 고침')
      const sent = n.sent.length
      await receiveJob(db, e(), again(3, { source_posted_on: '2026-11-20' }))
      await receiveJob(db, e(), again(4))
      await receiveJob(db, e(), again(5, { source_posted_on: '2026-12-20' }), { newOnly: true })
      rows[0] = saved({ active: false, admin_hidden: true, application_deadline: '2020-01-01' })
      eq((await receiveJob(db, e(), again(6, { source_posted_on: '2026-12-20' }))).status, 'existing', '관리자가 숨긴 공고는 되살리지 않는다')
      eq([n.ai, n.sent.length], [ai, sent], '더 이른 날·날짜 없음·새 공고만·숨김은 아무것도 고치지 않는다')
      db.ingest = async () => { throw new Error('db') }
      rows[0] = saved()
      eq((await receiveJob(db, e(), again(7, { source_posted_on: '2026-12-20' }))).status, 'existing', '게시일을 못 고쳐도 새로 등록하지 않는다')
    }
    // 끝난 공고(마감 지남·대신한 공고까지 끝난 중복·지워진 공고)의 재게시 = 재모집 → 다시 판정. 대신한 공고가 살아 있으면 건너뜀
    for (const [name, rows, judged] of [
      ['마감 지남', [saved({ active: false, application_deadline: '2020-01-01' })], true],
      ['없어진 공고', [], true],
      ['중복 — 대신한 공고가 공개 중', [saved({ active: false, duplicate_status: 'duplicate', duplicate_of: 50 }), saved({ id: 50 })], false],
      ['중복 — 대신한 공고도 끝남', [saved({ active: false, duplicate_status: 'duplicate', duplicate_of: 50 }), saved({ id: 50, active: false })], true],
      ['중복 의심(결정 전)', [saved({ active: false, duplicate_status: 'suspect', duplicate_of: 50 }), saved({ id: 50, active: false })], false],
    ] as [string, ExistingRow[], boolean][]) {
      const live: ExistingRow[] = [], { db, n, e } = make(live)
      await receiveJob(db, e(), again(1))
      const ai = n.ai
      live.push(...rows)
      await receiveJob(db, e(), again(2))
      eq(n.ai > ai, judged, `똑같은 글 재판정: ${name}`)
    }
    // 하나라도 다르면 다른 글: 사진만 같고 글이 다름 · 글은 같고 사진·연락처가 다름
    {
      const live: ExistingRow[] = [], { db, n, e } = make(live)
      await receiveJob(db, e(), again(1))
      live.push(saved())
      for (const over of [{ source_text: 'Tuyển công nhân may' }, { images: ['zalo/b.jpg'] }, { employer_phone: '0987654321' }] as Job[]) {
        const before = n.ai
        await receiveJob(db, e(), again(2 + Object.keys(over)[0]!.length, over))
        eq(n.ai > before, true, `다른 글은 판정한다(${Object.keys(over)[0]})`)
      }
    }
    // 지금 확인 못 함(보류)은 지난 판정으로 쓰지 않는다
    {
      const { db } = make()
      let asked = 0
      const down = () => engine({ readPoster: async () => 'poster', readAddresses: async () => { asked++; return null } })
      eq((await receiveJob(db, down(), again(1), { rules: 'v1' })).status, 'held', 'AI 장애 보류')
      const n1 = asked
      await receiveJob(db, down(), again(2), { rules: 'v1' })
      eq(asked > n1, true, '보류된 똑같은 글은 다시 판정')
    }
  }
  // 이미 있는 같은 공고: 새로 등록·보류하지 않음(AI·위치 확인도 부르지 않음)
  {
    const db = fakeDb([{ id: 7, title: 'Tuyển công nhân', company: 'ABC', location: 'Bắc Ninh', source_url: 'https://muaban.net/x-id9.html', description: 'Tuyển công nhân đóng gói', occupation_code: '93', active: true, origin: 'crawler' }])
    let asked = 0
    const r = await receiveJob(db, engine({ precheck: async () => { asked++; return { findable: true, location: 'L' } } }), post())
    eq([r, asked, await history(db, post()), await held(db, post())], [{ status: 'existing', job_id: 7 }, 0, ['collected', 'branches_scanned', 'existing'], undefined], '이미 있는 공고(새 지점 점검 기록만, 지도 조회 없음)')
  }
  // 마감 지남 → 제외 줄, 연락처 없음 → 판단 보류 줄(위치 확인 전에)
  {
    const db = fakeDb(); let asked = 0
    const e = engine({ precheck: async () => { asked++; return { findable: true, location: 'L' } } })
    const old = post({ application_deadline: '2020-01-01' }), mute = post({ source_url: 'https://muaban.net/y-id8.html', employer_phone: '', admin_hidden: false })
    eq((await receiveJob(db, e, old)).status, 'rejected', '마감 지남')
    eq([(await held(db, old))!.status, String((await held(db, old))!.reason)], ['rejected', 'deadline_expired: 2020-01-01'], '마감 줄')
    eq(await receiveJob(db, e, mute), { status: 'review', reason: 'no_contact' }, '연락처 없음')
    eq([(await held(db, mute))!.status, asked], ['review', 0], '연락처 줄·위치 확인 안 함')
  }
  // 지금 확인 못 함 → 보류(held), 위치 못 찾음 → 사람 확인(review, 위치 기록 포함 — 대표 2026-12-23), 회사 이름 없음 → 보관 없이 이력만
  {
    const db = fakeDb()
    const a = post({ source_url: 'https://muaban.net/a-id1.html' }), b = post({ source_url: 'https://muaban.net/b-id2.html' })
    const c = post({ source_url: 'https://fb.com/p/3', source: 'facebook', company: '', description: '[source:facebook] x' })
    eq(await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'google_quota' }) }), a), { status: 'held', reason: 'google_quota' }, '보류')
    eq(await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'not_found', location: 'Số 5 Ngô Gia Tự' }) }), b), { status: 'review', reason: 'not_found' }, '못 찾음 → 사람 확인')
    eq([(await held(db, a))!.status, (await held(db, b))!.status, ((await held(db, b))!.location_check as Job).exclusion], ['held', 'review', 'address_not_found'], '보류·사람 확인 줄')
    eq(String((await held(db, b))!.next_at).slice(0, 4), '2999', '사람 확인 줄은 자동으로 다시 볼 차례가 없다')
    // 일부 지점만 찾은 글: 못 찾은 지점은 지점마다 사람 확인 줄(후보 기록 포함), 등록은 찾은 지점만
    const many = post({ source_url: 'https://muaban.net/b-id12.html' })
    const res = await receiveJob(db, engine({ precheck: async () => ({ findable: true, location: 'KCN Quế Võ 3', workplaces: [{ id: 'w1', address: 'KCN Quế Võ 3', point: null }], unfound: ['KCN Tiên Sơn'],
      unfound_stores: [{ address: 'KCN Tiên Sơn', workplaceId: 'w2', reasons: ['google:park_mismatch'], google_candidates: ['ADTEK | KCN Quế Võ 3'] }] }) }), many)
    const line = await held(db, { ...many, branch_location: 'KCN Tiên Sơn' })
    eq([res.status, (res as { job_ids: number[] }).job_ids.length, line?.status, line?.reason, (line?.location_check as Job)?.codes, (line?.location_check as Job)?.candidates],
      ['registered', 1, 'review', 'not_found', ['google:park_mismatch'], ['ADTEK | KCN Quế Võ 3']], '못 찾은 지점은 자기 보류 줄')
    // 장애로 보류한 줄에는 위치 확인이 돌려준 사유 코드(어느 단계의 무슨 장애였는지)가 남는다 — 코드가 없으면 기록 칸을 만들지 않는다
    const d = post({ source_url: 'https://muaban.net/a-id9.html' })
    await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'provider_failed', trace: { reasons: ['google:no_exact_name', 'vietmap:error_typeerror'] } }) }), d)
    eq([(await held(db, d))!.location_check, (await held(db, a))!.location_check ?? null], [{ stage: 'map', codes: ['google:no_exact_name', 'vietmap:error_typeerror'] }, null], '보류 줄의 장애 기록')
    // 같은 이름의 장소가 여러 곳(대표 2026-12-21): 제외가 아니라 판단 보류(review) 줄 — 후보 기록과 함께, 다시 확인이 자동으로 다시 묻지 않는다
    const amb = post({ source_url: 'https://muaban.net/a-id11.html' })
    eq(await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'not_found', location: 'Cụm CN Hiệp Hòa', trace: { reasons: ['google:short_name_ambiguous'], google_candidates: ['CPT 02 | Hiệp Hòa'] } }) }), amb),
      { status: 'review', reason: 'location_ambiguous' }, '같은 이름 여러 곳 → 판단 보류')
    eq([(await held(db, amb))!.status, ((await held(db, amb))!.location_check as Job).candidates], ['review', ['CPT 02 | Hiệp Hòa']], '판단 보류 줄에 지도 후보')
    eq(await receiveJob(db, engine({ readCompany: async () => ({ name: '' }) }), c), { status: 'refused', reason: 'no_company_text' }, '회사 이름 없음')
    eq([await held(db, c), await history(db, c)], [undefined, ['collected', 'ingest_rejected']], '수집 금지는 보류함 없이 이력만')
  }
  // 지점 일부 실패: 성공한 지점은 등록, 실패한 지점만 지점별 보류 줄
  {
    const db = fakeDb(); let n = 50
    db.ingest = async (p) => { if (p.branch_location === 'B') throw new Error('network'); return ++n }
    const j = post({ source_url: 'https://muaban.net/c-id3.html' })
    const r = await receiveJob(db, engine({ precheck: async () => ({ findable: true, location: 'A', stores: ['A', 'B', 'C'] }) }), j)
    eq(r, { status: 'registered', job_ids: [51, 52], held_branches: 1 }, '지점 일부 실패')
    eq([(await held(db, { ...j, branch_location: 'B' }))!.reason, await held(db, { ...j, branch_location: 'A' })], ['branch_register_failed: Error', undefined], '실패한 지점만 보류')
  }
  // 한도·장애로 지금 확인 못 한 지점(2026-12-14 수집 3단계): 찾은 지점은 등록, 막힌 지점만 지점별 보류 줄(사유 그대로) — 다시 확인이 그 지점 하나만 다시 판정
  {
    const db = fakeDb(); let n = 60
    db.ingest = async () => ++n
    const j = post({ source_url: 'https://muaban.net/c-id9.html' })
    const r = await receiveJob(db, engine({ precheck: async () => ({ findable: true, location: 'A', stores: ['A', 'B'], deferred_stores: [{ address: 'C', reason: 'google_quota' }, { address: 'D', reason: 'not_a_reason' }] }) }), j)
    eq(r, { status: 'registered', job_ids: [61, 62], held_branches: 1 }, '찾은 지점 등록 + 막힌 지점 보류')
    const c = (await held(db, { ...j, branch_location: 'C' }))!
    eq([c.reason, c.status, await held(db, { ...j, branch_location: 'D' }), await held(db, { ...j, branch_location: 'A' })], ['google_quota', 'held', undefined, undefined], '막힌 지점만, 보류 사유가 아닌 값은 무시')
  }
  // 수집 대상 직무(대표 2026-12-22 — 12-14 A안 폐기): 전문가·관리자도 등록한다
  {
    const db = fakeDb(); db.ingest = async () => 71
    const o = post({ source_url: 'https://muaban.net/o-id11.html' })
    eq((await receiveJob(db, engine({ readOccupation: async () => ({ code: '2411', evidence: 'kế toán' }) }), o)).status, 'registered', '전문가 등록')
    const m = post({ source_url: 'https://muaban.net/m-id12.html' })
    eq((await receiveJob(db, engine({ readOccupation: async () => ({ code: '1420', evidence: 'quản lý cửa hàng' }) }), m)).status, 'registered', '관리자 등록')
  }
  // 입구 규칙 거부 → 제외 줄(사유 코드), 그 밖의 오류 → 오류로 답하고 보류하지 않음(수집기가 다시 보냄)
  {
    const db = fakeDb()
    const j = post({ source_url: 'https://muaban.net/d-id4.html' }), k = post({ source_url: 'https://muaban.net/e-id5.html' })
    db.ingest = async () => { throw new Error('job_rule_R4: 연락처 필요') }
    eq(await receiveJob(db, engine(), j), { status: 'rejected', reason: 'job_rule_R4' }, '규칙 거부')
    eq((await held(db, j))!.reason, 'job_rule_R4: 연락처 필요', '규칙 거부 줄')
    db.ingest = async () => { throw new Error('fetch failed') }
    eq([(await receiveJob(db, engine(), k)).status, await held(db, k)], ['error', undefined], '그 밖의 오류')
  }
  // 보류함 다시 확인(입구 retry_held와 같은 상태 흐름): 같은 줄의 상태만 바뀌고 새 보류 줄은 생기지 않는다
  {
    const yes = { accepts: () => true }
    const past = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
    const metaOf = (db: ReturnType<typeof fakeDb>, name: string) => db.store.get(`${HOLD_KIND}/${name}`)!.meta
    const holds = (db: ReturnType<typeof fakeDb>) => [...db.store.keys()].filter((k) => k.startsWith(`${HOLD_KIND}/`)).length
    // 지도 장애로 보류됐던 글 → 다시 확인해 등록: 같은 줄이 registered(공고 번호 포함), 이력에 이전 상태
    {
      const db = fakeDb(); db.ingest = async () => 77
      const j = post({ source_url: 'https://muaban.net/r-id1.html' })
      await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'provider_failed' }) }), j)
      const name = await holdName(j)
      eq([metaOf(db, name).status, metaOf(db, name).reason], ['held', 'provider_failed'], '다시 확인 전: 보류')
      eq([await retryHeld(db, engine(), yes), metaOf(db, name).attempts], [null, 0], '방금 보류한 줄은 곧바로 다시 확인하지 않는다(같은 요청·같은 수집 실행)')
      metaOf(db, name).next_at = past(0.01)
      const got = await retryHeld(db, engine(), yes)
      const m = metaOf(db, name)
      eq([got, m.status, m.job_id, m.attempts, (m.history as Job[])[0]!.status, (m.history as Job[])[0]!.reason, holds(db)],
        [{ name, status: 'registered', reason: 'provider_failed' }, 'registered', 77, 1, 'held', 'provider_failed', 1], '다시 확인 → 등록(같은 줄)')
      eq(await history(db, j), ['collected', 'held', 'rechecked', 'ingested'], '원본 이력에 다시 확인과 그 결과가 이어짐(수집 시각은 다시 적지 않음)')
      eq(await retryHeld(db, engine(), yes), null, '끝난 줄은 다시 보지 않음')
    }
    // 수집기가 받는 곳에 닿지 못해 서버 보류함에 넣은 글(GitHub 저장 단계, 사유 intake_undelivered): 다시 확인이 원문을 읽은 시각 그대로 처리한다
    {
      const db = fakeDb(); db.ingest = async () => 78
      const j = post({ source_url: 'https://muaban.net/r-id9.html' })
      const name = await holdName(j)
      db.store.set(`${HOLD_KIND}/${name}`, { payload: { ...j }, meta: { status: 'held', reason: 'intake_undelivered', held_at: past(0.02), attempts: 0, next_at: past(0.01), read_at: '2026-12-13T01:02:03.000Z' } })
      eq((await retryHeld(db, engine(), yes))!.status, 'registered', '닿지 못한 글 → 받는 곳이 이어받아 등록')
      const h = db.store.get(`${SOURCE_KIND}/${name}`)!.meta.history as Job[]
      eq([h[0]!.stage, h[0]!.read_at], ['rechecked', '2026-12-13T01:02:03.000Z'], '원문을 읽은 시각을 그대로(다시 확인한 시각이 아님)')
    }
    // 같은 공고의 기존 보류 줄이 이미 끝난 상태(registered)여도, 닿지 못한 새 원문은 자기 줄(수집기 _undelivered_name)로 보존돼 다시 확인이 이어받는다 — 기존 줄은 그대로
    {
      const db = fakeDb(); db.ingest = async () => 79
      const j = post({ source_url: 'https://muaban.net/r-id10.html' })
      const done = { status: 'registered', job_id: 5, next_at: past(1), admin: 'kept' }
      db.store.set(`${HOLD_KIND}/${await holdName(j)}`, { payload: { ...j, source_text: 'cũ' }, meta: { ...done } })
      db.store.set(`${HOLD_KIND}/undelivered-1`, { payload: { ...j }, meta: { status: 'held', reason: 'intake_undelivered', held_at: past(0.02), attempts: 0, next_at: past(0.01), read_at: '2026-12-13T02:00:00.000Z' } })
      eq(await retryHeld(db, engine(), yes), { name: 'undelivered-1', status: 'registered', reason: 'intake_undelivered' }, '새 원문 줄을 다시 확인해 등록')
      eq(metaOf(db, await holdName(j)), done, '기존 줄의 상태·일정·관리자 처리 결과는 그대로')
    }
    // 아직 장애 → 보류 그대로·다음 확인은 간격 뒤, 3번째 장애에 종결(줄은 남김)
    {
      const db = fakeDb()
      const j = post({ source_url: 'https://muaban.net/r-id2.html' })
      const down = engine({ precheck: async () => ({ findable: false, reason: 'provider_failed' }) })
      await receiveJob(db, down, j)
      const name = await holdName(j)
      metaOf(db, name).next_at = past(0.01)
      eq((await retryHeld(db, down, yes))!.status, 'held', '아직 장애 1')
      eq([metaOf(db, name).tech_failures, String(metaOf(db, name).next_at) > new Date(Date.now() + (HOLD_RETRY_GAP_MINUTES - 1) * 60000).toISOString(), await retryHeld(db, down, yes)], [1, true, null], '간격 안에는 다시 보지 않음')
      for (const n of [2, 3]) { metaOf(db, name).next_at = past(0.01); eq((await retryHeld(db, down, yes))!.status, n < 3 ? 'held' : 'rejected', `장애 ${n}번째`) }
      eq([metaOf(db, name).reason, holds(db)], ['technical_failure', 1], '장애 상한 → 종결')
    }
    // 한도 초과는 횟수 상한 없이 기간 상한(14일) — 지나면 expired
    {
      const db = fakeDb()
      const j = post({ source_url: 'https://muaban.net/r-id3.html' })
      const quota = engine({ precheck: async () => ({ findable: false, reason: 'google_quota' }) })
      await receiveJob(db, quota, j)
      const name = await holdName(j)
      for (let i = 0; i < 4; i++) { metaOf(db, name).next_at = past(0.01); await retryHeld(db, quota, yes) }
      eq([metaOf(db, name).status, metaOf(db, name).tech_failures ?? null, metaOf(db, name).attempts], ['held', null, 4], '한도 초과는 계속 보류')
      Object.assign(metaOf(db, name), { next_at: past(0.01), held_at: past(15) })
      eq((await retryHeld(db, quota, yes))!.status, 'expired', '기간 지남')
    }
    // 다시 확인해도 위치를 못 찾음 → 사람 확인으로(자동 재검색 없음, 위치 기록 포함), 등록 오류 3번 → 종결
    {
      const db = fakeDb()
      const j = post({ source_url: 'https://muaban.net/r-id4.html' }), k = post({ source_url: 'https://muaban.net/r-id5.html' })
      await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'google_quota' }) }), j)
      metaOf(db, await holdName(j)).next_at = past(0.01)
      eq((await retryHeld(db, engine({ precheck: async () => ({ findable: false, reason: 'not_found', location: 'Số 5 Ngô Gia Tự' }) }), yes))!.status, 'review', '못 찾음 → 사람 확인')
      eq([metaOf(db, await holdName(j)).reason, (metaOf(db, await holdName(j)).location_check as Job).exclusion], ['not_found', 'address_not_found'], '사람 확인 줄에 위치 기록')
      await receiveJob(db, engine({ precheck: async () => ({ findable: false, reason: 'google_quota' }) }), k)
      db.ingest = async () => { throw new Error('fetch failed') }
      const name = await holdName(k), seen: string[] = []
      for (let i = 0; i < 3; i++) { metaOf(db, name).next_at = past(0.01); seen.push((await retryHeld(db, engine(), yes))!.reason) }
      eq([seen, metaOf(db, name).status, holds(db)], [['retry_error', 'retry_error', 'retry_error_limit'], 'rejected', 2], '등록 오류 상한')
    }
    // '못 찾음'으로 미뤄 둔 줄은 지도에 새로 묻는다(recheck), 전환하지 않은 수집원·다른 판단 보류 줄은 건드리지 않는다
    {
      const db = fakeDb(); const asked: unknown[] = []
      const j = post({ source_url: 'https://muaban.net/r-id6.html' })
      await holdJob(db, j, 'company_unconfirmed', 'unfound')
      const name = await holdName(j)
      metaOf(db, name).next_at = past(0.01)
      await retryHeld(db, engine({ precheck: async (input) => { asked.push(input.recheck); return { findable: true, location: 'L' } } }), yes)
      eq([asked, metaOf(db, name).status], [[true], 'registered'], '새로 묻기')
      const other = fakeDb()
      await holdJob(other, post({ source: 'topcv', source_url: 'https://www.topcv.vn/x' }), 'google_quota')
      await holdJob(other, post({ source_url: 'https://muaban.net/r-id7.html' }), 'ambiguous_role', 'review')
      for (const r of other.store.values()) r.meta.next_at = past(0.01)
      eq(await retryHeld(other, engine(), { accepts: (source) => source === 'muaban' }), null, '전환 안 한 수집원·수집기 판단 보류 줄은 대상 아님')
      // 옛 입구가 보관한 줄(source 칸 없이 본문 머리표만)도 수집원을 알아본다
      eq([heldSource({ description: '[source:facebook] Tuyển' }), heldSource({ source: 'muaban', description: 'x' }), heldSource({ description: 'x' })], ['facebook', 'muaban', ''], '보류 줄 수집원')
    }
    // 종결 줄 복구(수집기 retry_held only가 맨 앞에 세우고 recovering을 표시한 줄, Lee 2026-11-30): 등록돼도 공개 시도 없이 비활성·관리자 숨김
    {
      const db = fakeDb(); const sent: Job[] = []; let tried = 0
      db.ingest = async (p) => { sent.push(p as Job); return 88 }
      const j = post({ source_url: 'https://muaban.net/r-id9.html' })
      await holdJob(db, j, 'company_unconfirmed', 'unfound')
      const name = await holdName(j)
      Object.assign(metaOf(db, name), { next_at: '1970-01-01T00:00:00+00:00', recovering: true, recoveries: 1 })
      db.hideFails = true
      const hooks = { ...yes, afterSave: async () => { tried++; return { published: true } } }
      const first = await retryHeld(db, engine(), hooks)
      eq([first!.status, sent[0]!.active, tried, metaOf(db, name).hide_pending, metaOf(db, name).recovering, db.hidden], ['unfound', false, 0, [88], true, []],
        '숨김 실패: 등록 완료로 세지 않고 번호를 줄에 남김(공개 시도 없음·비활성 등록)')
      db.hideFails = false; metaOf(db, name).next_at = past(0.01)
      const again = await retryHeld(db, engine(), hooks)
      const m = metaOf(db, name)
      eq([again!.status, m.job_id, m.hidden_registered, m.recovering, m.hide_pending, db.hidden, sent.length, tried], ['registered', 88, true, undefined, undefined, [88], 1, 0],
        '다음 확인: 다시 등록하지 않고 숨김만 → 등록(숨김)')
    }
    // 종결 줄 복구에서 입구가 이미 있던 공고 번호를 돌려줌(공개 중·오래된 줄) → 받은 글 처리(not_new_intake)와 같이 기존 공고로 남기고 숨기지 않는다
    {
      const live = { id: 4321, title: 'x', company: 'y', location: 'z', source_url: 'https://other.invalid/1', origin: 'crawler', active: true, admin_hidden: false, created_at: past(30) } as ExistingRow
      const db = fakeDb([live]); db.ingest = async () => 4321
      const j = post({ source_url: 'https://muaban.net/r-id11.html' })
      await holdJob(db, j, 'company_unconfirmed', 'unfound')
      const name = await holdName(j)
      Object.assign(metaOf(db, name), { next_at: '1970-01-01T00:00:00+00:00', recovering: true, recoveries: 1 })
      const got = await retryHeld(db, engine(), yes)
      eq([got!.status, metaOf(db, name).job_id, db.hidden, metaOf(db, name).hidden_registered ?? null], ['registered', 4321, [], null], '이미 있던 공고는 숨기지 않고 기존 공고로')
      eq((db.store.get(`${SOURCE_KIND}/${name}`)!.meta.history as Job[]).some((v) => v.outcome === 'existing' && v.job_id === 4321), true, '원본 이력에 기존 공고로')
      // 방금 새로 등록된 줄(10분 안·비공개·수집 공고)은 예전대로 숨긴다
      const fresh = { ...live, id: 4400, active: false, created_at: new Date().toISOString() } as ExistingRow
      const db2 = fakeDb([fresh]); db2.ingest = async () => 4400
      await holdJob(db2, j, 'company_unconfirmed', 'unfound')
      Object.assign(metaOf(db2, name), { next_at: '1970-01-01T00:00:00+00:00', recovering: true, recoveries: 1 })
      await retryHeld(db2, engine(), yes)
      eq([db2.hidden, metaOf(db2, name).hidden_registered], [[4400], true], '새로 등록된 복구 공고는 숨김')
    }
    // 회사 이름을 지정한 다시 확인(수집기 HOLD_ONLY): 회사 칸(앞뒤 공백 제외)이 글자 그대로 같은 줄만 — 다른 줄은 차례가 먼저여도 건드리지 않는다
    {
      const db = fakeDb(); db.ingest = async () => 95
      const a = post({ source_url: 'https://muaban.net/c-id1.html', company: 'Công ty A' }), b = post({ source_url: 'https://muaban.net/c-id2.html', company: ' Công ty B ' })
      await holdJob(db, a, 'google_quota'); await holdJob(db, b, 'google_quota')
      metaOf(db, await holdName(a)).next_at = past(0.02); metaOf(db, await holdName(b)).next_at = past(0.01)
      eq(await retryHeld(db, engine(), { ...yes, company: 'Công ty' }), null, '글자가 같지 않으면(일부만 같음) 대상 아님')
      const got = await retryHeld(db, engine(), { ...yes, company: 'Công ty B' })
      eq([got?.name, metaOf(db, await holdName(a)).status], [await holdName(b), 'held'], '지정한 회사 줄만 다시 확인, 앞 차례의 다른 줄은 그대로')
      eq((await retryHeld(db, engine(), yes))?.name, await holdName(a), '지정이 없으면 예전과 같이 차례대로')
    }
    // 다시 확인에서 또 보류 → 페이스북 사진을 우리 저장소로 옮겼으면 보류 줄 원문의 사진 칸도 바꾼다(다른 칸은 그대로)
    {
      const db = fakeDb()
      const j = post({ source_url: 'https://muaban.net/p-id1.html', images: ['https://x.fbcdn.net/a.jpg'] })
      await holdJob(db, j, 'google_quota')
      const name = await holdName(j)
      metaOf(db, name).next_at = past(0.01)
      const beforeHold = async (of: Job) => { of.images = ['facebook/a.jpg']; of.image_url = 'https://p/storage/v1/object/public/job-images/facebook/a.jpg' }
      const got = await retryHeld(db, engine({ precheck: async () => ({ findable: false, reason: 'google_quota' }) }), { ...yes, beforeHold })
      const row = db.store.get(`${HOLD_KIND}/${name}`)!
      eq([got!.status, row.payload.images, row.payload.title, row.payload.source_url], ['held', ['facebook/a.jpg'], j.title, j.source_url], '보류 줄 사진 칸만 우리 저장소 경로로')
    }
    // 연락처 없는 판단 보류 줄: 다시 확인해도 위치 확인·등록으로 넘기지 않고 하루 뒤로
    {
      const db = fakeDb(); let asked = 0
      const mute = post({ source_url: 'https://muaban.net/r-id8.html', employer_phone: '' })
      await receiveJob(db, engine(), mute)
      const name = await holdName(mute)
      metaOf(db, name).next_at = past(0.01)
      const got = await retryHeld(db, engine({ precheck: async () => { asked++; return { findable: true, location: 'L' } } }), yes)
      eq([got!.status, got!.reason, asked, String(metaOf(db, name).next_at) > new Date(Date.now() + 23 * 3600000).toISOString()], ['review', 'no_contact', 0, true], '연락처 없음은 그대로')
    }
    // 받는 곳이 처리 못 하는 판단 보류 줄 20개가 앞을 차지해도 뒤의 보류 줄이 차례를 받는다(조회에서 미리 거름) — 받지 않는 수집원 줄 20개도 쪽을 넘겨 지나간다
    {
      const db = fakeDb(); db.ingest = async () => 91
      for (let i = 0; i < 20; i++) db.store.set(`${HOLD_KIND}/review-${i}`, { payload: post({ source_url: `https://muaban.net/v-id${i}.html` }), meta: { status: 'review', reason: 'ambiguous_role', next_at: past(2 - i * 0.001) } })
      for (let i = 0; i < 20; i++) db.store.set(`${HOLD_KIND}/korea-${i}`, { payload: post({ source: 'korea_facebook', source_url: `https://fb.com/k${i}` }), meta: { status: 'held', reason: 'google_quota', next_at: past(1.5 - i * 0.001) } })
      const j = post({ source_url: 'https://muaban.net/late-id1.html' })
      db.store.set(`${HOLD_KIND}/${await holdName(j)}`, { payload: { ...j }, meta: { status: 'held', reason: 'google_quota', held_at: past(0.5), attempts: 0, next_at: past(0.01) } })
      const got = await retryHeld(db, engine())
      eq([got?.name, got?.status], [await holdName(j), 'registered'], '앞의 처리 못 할 줄 뒤에 있는 보류 줄을 다시 확인')
      const h = db.store.get(`${SOURCE_KIND}/${await holdName(j)}`)!.meta.history as Job[]
      eq(h.every((v) => v.hold_name === got?.name && v.route === 'intake-retry' && v.source === 'muaban'), true, '다시 확인 이력에 보류 줄 이름·수집원')
    }
  }
  // 원본 보관 실패는 그대로 오류(아무것도 처리하지 않음)
  {
    const db = fakeDb(); db.fail = true
    let code = ''
    try { await receiveJob(db, engine(), post()) } catch (e) { code = e instanceof StoreError ? e.code : '' }
    eq(code, 'source_store_failed', '원본 보관 실패')
  }
}

// 9) 기존 공고 보완·마감 연장(Lee 2026-12-09)
{
  const engine = (over: Partial<IntakeDeps> = {}) => new IntakeEngine({
    readCompany: async () => ({ name: 'CTY R' }), readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
    readOccupation: async () => ({ code: '93', evidence: 'công nhân' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null,
    readAddress: async () => ({}), precheck: async (input) => ({ findable: true, location: (input.addresses as string[])[0] ?? input.location }), ...over })
  // 실제 조회처럼 보완 비교 칸(TRACKED)은 모두 실려 온다(값이 없으면 null)
  const row = (id: number, location: string, over: Job = {}): ExistingRow => ({ id, title: 'Công nhân', company: 'CTY R', location, source_url: 'https://site.invalid/tin/9', description: 'Tuyển công nhân',
    source_text: 'Tuyển công nhân', ...Object.fromEntries(TRACKED.filter((f) => !['description', 'location', 'source_url'].includes(f)).map((f) => [f, null])),
    occupation_code: '93', active: true, origin: 'crawler', admin_hidden: false, application_deadline: '2099-01-01', ...over })
  const base: Job = { title: 'Công nhân', company: 'CTY R', location: 'KCN Quế Võ, Bắc Ninh', source: 'siteX', source_url: 'https://site.invalid/tin/9',
    source_text: 'Tuyển công nhân', description: 'Tuyển công nhân', employer_phone: '0912345678' }
  const run = async (rows: ExistingRow[], job: Job, e = engine()) => {
    const db = fakeDb(rows); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); return Number(p.job_id ?? 900 + calls.length) }
    const r = await receiveJob(db, e, job)
    return { r, db, updated: calls.filter((p) => p.job_id).map((p) => [p.job_id, [...(p.update_fields as string[])].sort()]), fresh: calls.filter((p) => !p.job_id), calls }
  }
  const longer = 'Tuyển công nhân nam nữ, làm ca ngày, có cơm trưa'
  // 보완할 게 없으면 existing(새로 등록·보류 안 함)
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh')], base); eq([x.r.status, x.updated], ['existing', []], '보완할 것 없음') }
  // 사진 분류(대표 2026-12-14): 코드는 있는데 분류가 비어 있는 기존 공고는 다시 수집될 때 한 번 채운다(이미 분류된 줄은 그대로)
  { const pc = { env: 'nha_may', product: null, evidence: 'công nhân', v: 1 }
    const e = engine({ readPhotoClass: async () => ({ photo_class: pc }) })
    const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh')], base, e)
    eq([x.r.status, x.updated], ['refreshed', [[1, ['photo_class']]]], '사진 분류 비어 있으면 채움')
    eq(x.calls[0]!.photo_class, pc, '읽은 분류 그대로')
    const y = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { photo_class: pc })], base, e)
    eq([y.r.status, y.updated], ['existing', []], '이미 분류된 줄은 그대로') }
  // 새 공고만(수동 1건 저장, 대표 2026-12-14): 같은 공고가 있으면 보완할 것이 있어도 기존 공고를 바꾸지 않고 existing으로 끝낸다(새 지점 점검·등록도 없음)
  { const db = fakeDb([row(1, 'KCN Quế Võ, Bắc Ninh', { salary: '10 triệu' })]); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); return 900 }
    const r = await receiveJob(db, engine(), { ...base, source_text: longer, description: longer }, { newOnly: true })
    eq([r, calls.length], [{ status: 'existing', job_id: 1 }, 0], 'newOnly: 기존 공고 변경 없음') }
  // 더 충분한 설명은 보완(새 원문으로 같은 틀의 상세요강을 만들어 비교, 원문도 같이), 빈 값·짧아진 글은 기존 유지
  // (예전 시험은 수집기 description 글자만 길면 보완으로 봤다 — 원문 그대로의 글이 정리된 상세요강을 덮던 결함. 이제 새 원문(source_text)이 기준이다.)
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { salary: '10 triệu' })], { ...base, source_text: longer, description: longer, salary: '' })
    eq([x.r, x.updated], [{ status: 'refreshed', job_id: 1 }, [[1, ['description', 'source_text']]]], '설명 보완')
    eq(String(x.calls[0]!.description).includes('có cơm trưa'), true, '보완한 글은 같은 틀로 만든 상세요강') }
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { description: longer })], base); eq(x.updated, [], '짧아진 글로 덮지 않음') }
  // 원문 그대로의 긴 description(Facebook·Muaban 수집기)은 정리된 상세요강을 덮지 않는다 — 원문이 같으면 더할 정보가 없다
  {
    const curated = 'Thông tin khác\nTuyển công nhân'
    const raw = `[source:facebook] Tuyển công nhân ${'#tuyendung #vieclam '.repeat(20)}`
    const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { description: curated })], { ...base, description: raw })
    eq([x.r.status, x.updated], ['existing', []], '긴 원문 글자가 정리본을 덮지 않음')
    const y = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { description: curated, source_text: 'cũ' })], { ...base, source_text: 'Tuyển công nhân\n#tuyendung', description: raw })
    eq(y.updated, [], '원문이 바뀌어도 같은 틀로 만든 글이 더 충분하지 않으면 그대로')
  }
  // 비교 칸 규칙(Lee 2026-12-09 — crawler/job_quality.compute_job_updates와 같음): 빈 칸만 채우고, 값이 다르다는 것만으로 바꾸지 않으며, 마감은 늦어질 때만
  {
    const filled = { salary: null, preference: '', education: null, work_period: null, num_hires: null, hours: null, work_days: null, recruitment_regions: [] }
    const next = { salary: '12 triệu', preference: 'Ưu tiên nữ', education: 'THPT', work_period: 'Dài hạn', num_hires: 5, hours: '8h-17h', work_days: 'T2-T7', recruitment_regions: ['Bắc Ninh'] }
    eq(Object.keys(supplementUpdates({ ...row(1, 'L'), ...filled }, { ...base, ...next })).sort(), Object.keys(next).sort(), '빈 칸은 모두 채움(조회한 칸을 그대로 비교)')
    eq(supplementUpdates({ ...row(1, 'L'), ...next }, { ...base, ...next, salary: '15 triệu', hours: '7h-19h' }), {}, '값이 다르다는 것만으로 바꾸지 않음')
    eq(supplementUpdates({ id: 1, description: 'x' }, { ...base, hours: '8h-17h' }), {}, '조회하지 않은 칸은 모르는 값 — 빈 칸으로 보지 않음')
    eq(supplementUpdates(row(1, 'L', { application_deadline: '2099-02-01' }), { ...base, application_deadline: '2099-01-15' }), {}, '앞당겨진 마감으로 바꾸지 않음')
    eq(supplementUpdates(row(1, 'L', { application_deadline: null }), { ...base, application_deadline: '2099-01-15' }), { application_deadline: '2099-01-15' }, '빈 마감은 채움')
    // 실제 조회 칸에 비교 칸이 모두 있다(빠진 칸을 빈 칸으로 보지 않게)
    eq(TRACKED.filter((f) => !LOOKUP_COLUMNS.split(',').includes(f)), [], '조회 칸 ⊇ 비교 칸')
    eq(LOOKUP_COLUMNS.split(',').includes('source_text'), true, '상세요강 보완 판정용 원문')
  }
  // 마감으로 닫힌 줄: 연장되면 다시 시도, 연장 없으면·새 마감이 지났으면 되살리지 않음
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { active: false, application_deadline: '2020-01-01' })], { ...base, application_deadline: '2099-06-30' }); eq(x.updated, [[1, ['active', 'application_deadline']]], '마감 연장') }
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { active: false, application_deadline: '2020-01-01' })], { ...base, application_deadline: '' }); eq(x.updated, [], '연장 근거 없이 되살리지 않음') }
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { active: false, application_deadline: '2020-01-01' })], { ...base, application_deadline: '2021-01-01', description: longer }); eq([x.r.status, x.updated], ['existing', []], '지난 마감은 갱신 안 함') }
  // 관리자 숨김 줄은 active를 보내지 않는다
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { active: false, admin_hidden: true, application_deadline: '2020-01-01' })], { ...base, application_deadline: '2099-06-30' }); eq(x.updated.every(([, f]) => !(f as string[]).includes('active')), true, '숨김 줄은 다시 열지 않음') }
  // 큰 지역 → 상세 주소: 위치 확인을 거친 주소로만(못 찾으면 위치 보완 없음)
  {
    const detail = 'Lô 5, KCN Quế Võ, Bắc Ninh'
    const x = await run([row(1, 'Bắc Ninh')], { ...base, location: detail }, engine({ precheck: async () => ({ findable: true, location: detail }) }))
    eq([x.updated, x.calls[0]!.work_locations], [[[1, ['location']]], [{ raw_address: detail }]], '상세 주소 보완')
    const y = await run([row(1, 'Bắc Ninh')], { ...base, location: detail }, engine({ precheck: async () => ({ findable: false, reason: 'not_found' }) }))
    eq([y.r.status, y.updated], ['existing', []], '못 찾으면 위치 보완 없음')
  }
  // 같은 글의 다른 실제 근무지 = 독립 새 공고(기존 줄은 건드리지 않음)
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh')], { ...base, location: 'KCN VSIP, Từ Sơn, Bắc Ninh' }); eq([x.r.status, x.updated, x.fresh.length], ['registered', [], 1], '다른 지점은 새 공고') }
  // 여러 지점 중 한 지점만 바뀜 → 그 지점 줄만 갱신(빈 급여 칸 채움)
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh'), row(2, 'KCN VSIP, Từ Sơn, Bắc Ninh')], { ...base, location: 'KCN VSIP, Từ Sơn, Bắc Ninh', salary: '12 triệu' }); eq(x.updated, [[2, ['salary']]], '그 지점만 갱신') }
  // 보완과 새 지점 점검을 둘 다 한다(보완이 있었다고 새 지점 점검을 건너뛰지 않음)
  {
    const e = engine({ readAddress: async () => ({ location: 'KCN Quế Võ, Bắc Ninh', locations: ['KCN Quế Võ, Bắc Ninh', 'KCN VSIP, Từ Sơn, Bắc Ninh'] }) })
    const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh')], { ...base, salary: '12 triệu' }, e)
    eq([x.updated, x.fresh.map((p) => p.branch_location), x.r], [[[1, ['salary']]], ['KCN VSIP, Từ Sơn, Bắc Ninh'], { status: 'refreshed', job_id: 1, new_job_id: 902 }], '보완 + 새 지점 등록')
    const h = x.db.store.get(`${SOURCE_KIND}/${await holdName(base)}`)!.meta.history as Job[]
    eq(h.some((v) => v.outcome === 'refreshed' && v.job_id === 1 && v.new_job_id === 902), true, '이력에 고친 공고와 새 지점 공고')
  }
  // 기존 공고 조회 실패 → 새 공고로 등록하지 않고 '지금 확인 못 함'으로 보류
  {
    const db = fakeDb([row(1, 'KCN Quế Võ, Bắc Ninh')]); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); return 5 }
    db.existingRows = async () => { throw new Error('timeout') }
    eq([await receiveJob(db, engine(), base), calls.length], [{ status: 'held', reason: EXISTING_LOOKUP_FAILED }, 0], '조회 실패 → 보류(새 공고로 진행 안 함)')
    eq(db.store.get(`${HOLD_KIND}/${await holdName(base)}`)!.meta.status, 'held', '보류 줄')
    const db2 = fakeDb([row(1, 'KCN Quế Võ, Bắc Ninh')]); db2.existingRow = async () => { throw new Error('timeout') }
    eq((await receiveJob(db2, engine(), base)).status, 'held', '찾은 줄을 못 읽어도 보류')
  }
  // 입구가 새 공고 대신 이미 있던 공고 번호를 돌려줌(공개 함수 not_new_intake) → 새 저장으로 세지 않고 기존 공고로
  {
    const db = fakeDb(); db.ingest = async () => 4321
    const r = await receiveJob(db, engine(), { ...base, source_url: 'https://site.invalid/tin/10' }, { afterSave: async () => ({ published: false, reason: 'not_new_intake' }) })
    eq(r, { status: 'existing', job_id: 4321 }, '이미 있던 공고 번호 → existing')
    const h = db.store.get(`${SOURCE_KIND}/${await holdName({ ...base, source_url: 'https://site.invalid/tin/10' })}`)!.meta.history as Job[]
    eq([h.some((v) => v.outcome === 'ingested'), h.some((v) => v.outcome === 'existing' && v.job_id === 4321)], [false, true], '이력에도 기존 공고로')
  }
  // 기존 글에 새 지점이 생김 → 새 지점만 독립 공고로, 같은 원문 글자로는 다시 점검 안 함, 못 찾은 새 지점은 기록만
  {
    let asked = 0
    const e = engine({ readAddress: async () => ({ location: 'KCN Quế Võ, Bắc Ninh', locations: ['KCN Quế Võ, Bắc Ninh', 'KCN VSIP, Từ Sơn, Bắc Ninh'] }),
      precheck: async (input) => { asked++; return { findable: true, location: (input.addresses as string[])[0] ?? input.location } } })
    const db = fakeDb([row(1, 'KCN Quế Võ, Bắc Ninh')]); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); return 901 }
    eq(await receiveJob(db, e, base), { status: 'refreshed', job_id: 901 }, '새 지점 등록')
    eq([calls.length, calls[0]!.branch_location, calls[0]!.job_id ?? null, asked], [1, 'KCN VSIP, Từ Sơn, Bắc Ninh', null, 1], '새 지점만 독립 공고')
    await receiveJob(db, e, base)
    eq(asked, 1, '같은 원문 글자는 새 지점 점검을 되풀이하지 않음')
    const lost = engine({ readAddress: async () => ({ locations: ['KCN Quế Võ, Bắc Ninh', 'KCN VSIP, Từ Sơn, Bắc Ninh'] }), precheck: async () => ({ findable: false, reason: 'not_found' }) })
    const z = await run([row(1, 'KCN Quế Võ, Bắc Ninh')], base, lost)
    const h = z.db.store.get(`${SOURCE_KIND}/${await holdName(base)}`)!.meta.history as Job[]
    eq([z.fresh.length, h.some((x) => x.outcome === 'branches_scanned' && String(x.reason).includes('못 찾음'))], [0, true], '못 찾은 새 지점은 등록하지 않고 기록')
    const later = engine({ readAddress: async () => ({ locations: ['KCN Quế Võ, Bắc Ninh', 'KCN VSIP, Từ Sơn, Bắc Ninh'] }), precheck: async () => ({ findable: false, reason: 'google_quota' }) })
    const w = await run([row(1, 'KCN Quế Võ, Bắc Ninh')], base, later)
    eq(((w.db.store.get(`${SOURCE_KIND}/${await holdName(base)}`)!.meta.history as Job[]).some((x) => x.outcome === 'branches_scanned')), false, '지금 확인 못 함은 점검 기록을 남기지 않음(다음에 다시)')
  }
  // 코드가 없는 줄만 직업분류를 채운다(원문도 새 글로 — 근거가 저장된 원문에 있어야 함)
  { const x = await run([row(1, 'KCN Quế Võ, Bắc Ninh', { occupation_code: '' })], base); eq(x.updated, [[1, ['occupation_code', 'occupation_evidence', 'source_text']]], '직업코드 채움') }
}

// 2026-12-16 크롤링 독립 감사 F1~F4·F6 — 기존 시험이 놓친 경계 조건(감사 10-2)
{
  const engine = (over: Partial<IntakeDeps> = {}) => new IntakeEngine({
    readCompany: async () => ({ name: 'CTY R' }), readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
    readOccupation: async () => ({ code: '93', evidence: 'công nhân' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null,
    readAddress: async () => ({}), precheck: async (input) => ({ findable: true, location: (input.addresses as string[])[0] ?? input.location }), ...over })
  const A = 'KCN Quế Võ, Bắc Ninh', B = 'KCN VSIP, Từ Sơn, Bắc Ninh', C = 'KCN Yên Phong, Bắc Ninh'
  const url = 'https://site.invalid/tin/9'
  const base: Job = { title: 'Công nhân', company: 'CTY R', location: A, source: 'siteX', source_url: url,
    source_text: `Tuyển công nhân\n${A}\n${B}\n${C}`, description: 'Tuyển công nhân', employer_phone: '0912345678' }
  const row = (id: number, location: string, over: Job = {}): ExistingRow => ({ id, title: 'Công nhân', company: 'CTY R', location, source_url: url, description: 'Tuyển công nhân',
    source_text: base.source_text, ...Object.fromEntries(TRACKED.filter((f) => !['description', 'location', 'source_url'].includes(f)).map((f) => [f, null])),
    occupation_code: '93', active: true, origin: 'crawler', admin_hidden: false, application_deadline: '2099-01-01', ...over })
  const holds = (db: ReturnType<typeof fakeDb>) => [...db.store].filter(([k]) => k.startsWith(`${HOLD_KIND}/`)).map(([, r]) => r)
  const scanned = async (db: ReturnType<typeof fakeDb>) => ((db.store.get(`${SOURCE_KIND}/${await holdName(base)}`)?.meta.history ?? []) as Job[]).filter((h) => h.outcome === 'branches_scanned')

  // F1: 원문 주소가 없는 글(Facebook 등)도 지금 확인 못 한 지점마다 자기 보류 줄 — 예전에는 지점이 줄 이름에서 빠져 B·C가 한 줄로 합쳐졌다
  {
    const bare: Job = { ...base, source: 'facebook', source_url: null, source_id: 'p77' }
    eq(new Set([await holdName({ ...bare, branch_location: B }), await holdName({ ...bare, branch_location: C }), await holdName(bare)]).size, 3, 'F1 주소 없는 글의 지점별 줄 이름')
    const db = fakeDb(); db.ingest = async () => 501
    const r = await receiveJob(db, engine({ precheck: async () => ({ findable: true, location: A, stores: [A], deferred_stores: [{ address: B, reason: 'google_quota' }, { address: C, reason: 'provider_failed' }] }) }), bare)
    eq([r.status, (r as { held_branches?: number }).held_branches], ['registered', 2], 'F1 지점 2곳 보류')
    eq(holds(db).map((h) => [h.payload.branch_location, h.meta.reason]).sort(), [[B, 'google_quota'], [C, 'provider_failed']], 'F1 보류 줄 2개가 각각 남음')
  }

  // F2: 기존 글에서 새로 발견한 지점도 새 공고와 같은 판정 — 기술자(대분류 3)도 새 지점 등록(대표 2026-12-22), 연락처 없으면 판단 보류
  {
    let maps = 0
    const office = engine({ readAddress: async () => ({ locations: [A, B] }), readOccupation: async () => ({ code: '3313', evidence: 'kế toán' }),
      precheck: async (input) => { maps++; return { findable: true, location: (input.addresses as string[])[0] } } })
    const db = fakeDb([row(1, A, { occupation_code: '9329' })]); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); return 600 + calls.length }
    const r = await receiveJob(db, office, base)
    eq([r.status, calls.filter((p) => !p.job_id).length, maps], ['refreshed', 1, 1], 'F2 새 지점은 대분류와 상관없이 같은 판정으로 등록')
    const noContact = fakeDb([row(1, A)]); const sent: Job[] = []
    noContact.ingest = async (p) => { sent.push(p); return 700 }
    await receiveJob(noContact, engine({ readAddress: async () => ({ locations: [A, B] }) }), { ...base, employer_phone: '' })
    eq([sent.filter((p) => !p.job_id).length, holds(noContact).map((h) => [h.payload.branch_location, h.meta.status, h.meta.reason])], [0, [[B, 'review', NO_CONTACT_REASON]]], 'F2 연락처 없는 새 지점은 판단 보류')
  }

  // F3: 보류한 지점 B만 다시 판정 — 원문에 A·B·C가 있고 A·C는 이미 등록돼 있어도 B 하나만 등록(주소 AI 다시 안 부름)
  {
    let aiAddr = 0
    const e = engine({ readAddresses: async () => { aiAddr++; return { addresses: [A, B, C] } },
      precheck: async (input) => { const list = (input.ai_addresses as string[]) ?? []; return { findable: true, location: list[0], ...(list.length > 1 ? { stores: list } : {}) } } })
    const db = fakeDb([row(1, A), row(3, C)]); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); return 800 + calls.length }
    const branch: Job = { ...base, location: B, work_locations: [{ raw_address: B }], branch_location: B }
    await holdJob(db, branch, 'google_quota', 'held')
    const name = await holdName(branch)
    db.store.get(`${HOLD_KIND}/${name}`)!.meta.next_at = new Date(Date.now() - 60000).toISOString()
    const got = await retryHeld(db, e, { accepts: () => true })
    eq([got?.name, got?.status, calls.map((p) => p.branch_location), aiAddr], [name, 'registered', [B], 0], 'F3 그 지점 하나만 다시 등록')
  }

  // F4: 기존 글의 새 지점 B·C 중 C만 지도 한도 → B는 등록, C는 자기 보류 줄(예전에는 기록 없이 사라지고 원문 점검 완료로 남았다)
  {
    const rows = [row(1, A)]
    const e = engine({ readAddress: async () => ({ locations: [A, B, C] }),
      precheck: async (input) => { const a = (input.addresses as string[])[0]!; return a === C ? { findable: false, reason: 'google_quota' } : { findable: true, location: a } } })
    const db = fakeDb(rows); const calls: Job[] = []
    db.ingest = async (p) => { calls.push(p); const id = 900 + calls.length; if (!p.job_id) rows.push(row(id, String(p.branch_location))); return id }
    const r = await receiveJob(db, e, base)
    eq([r, calls.map((p) => p.branch_location)], [{ status: 'refreshed', job_id: 901 }, [B]], 'F4 찾은 새 지점 B만 등록')
    eq([holds(db).map((h) => [h.payload.branch_location, h.meta.status, h.meta.reason]), (await scanned(db)).length], [[[C, 'held', 'google_quota']], 0], 'F4 한도 지점 C는 보류 줄, 점검 완료로 남기지 않음')
    // 같은 원문을 다시 받으면: C는 보류 줄의 다시 확인이 맡는다(다시 지도에 묻지 않음) → 점검 완료 기록
    let asked = 0
    const again = engine({ readAddress: async () => ({ locations: [A, B, C] }), precheck: async () => { asked++; return { findable: true, location: C } } })
    await receiveJob(db, again, base)
    eq([asked, calls.length, (await scanned(db)).length], [0, 1, 1], 'F4 보류 중인 지점은 다시 판정하지 않고 점검 완료')
  }

  // F6: 양쪽 원문 글 주소가 있고 서로 다르면 제목·회사·위치가 같아도 다른 글 — 기존 공고 보완이 아니라 새 공고 판정(실제 중복은 DB 중복 판정이 막는다)
  {
    const db = fakeDb([row(1, A)])
    eq(await knownJob(db, { ...base, source_url: 'https://site.invalid/tin/10' }), null, 'F6 다른 글 주소 → 다른 공고')
    eq((await knownJob(db, base))?.id, 1, 'F6 같은 글 주소 → 같은 공고')
    eq((await knownJob(fakeDb([row(1, A, { source_url: null })]), { ...base, source_url: 'https://site.invalid/tin/10' }))?.id, 1, 'F6 기존 줄에 글 주소 없음 → 예전대로 대조')
    const calls: Job[] = []; db.ingest = async (p) => { calls.push(p); return 990 }
    eq([(await receiveJob(db, engine(), { ...base, source_url: 'https://site.invalid/tin/10' })).status, calls.length], ['registered', 1], 'F6 새 공고로 판정')
  }
}


// 2026-12-17 ① 저장 직전 묶음: 좌표는 근무지 번호로 묶인 것을 저장할 근무지 줄 글자에 맞춰 보낸다(주소 글자 대조 없음)
{
  const point = { address: 'Lô C2, KCN Quế Võ, Bắc Ninh', lat: 21.1, lng: 106.1, kind: 'exact' }
  const job = { title: 'T', company: 'C', source: 'facebook', location: 'KCN Quế Võ', work_locations: [{ raw_address: 'KCN Quế Võ' }], _workplace: { id: 'w1', point } }
  eq(buildPayload(job)._intake_points, [{ ...point, address: 'KCN Quế Võ' }], '① 표현이 달라도 좌표 전달(근무지 줄 글자로)')
  eq(intakePoint({ ...job, work_locations: [] }), { ...point, address: 'KCN Quế Võ' }, '① 근무지 줄 없으면 공고 위치 글자로')
  eq(buildPayload({ ...job, _workplace: { id: 'w1', point: null } })._intake_points, undefined, '① 좌표 없는 근무지는 보내지 않음')
  eq(buildPayload({ ...job, work_locations: [{ raw_address: 'A' }, { raw_address: 'B' }] })._intake_points, undefined, '① 줄이 여럿이면 한 좌표를 나눠 주지 않음')
  eq(buildPayload(job, { jobId: 7 })._intake_points, undefined, '① 다시 수집에는 좌표 없음')
}

// 2026-12-17 ③ 업체 공고 원본 식별자: 둘째 업체부터 원문 글 주소에 업체 순번 — 같은 공단 글자의 다른 업체가 같은 공고 판정에 걸리지 않게
{
  const url = 'https://www.facebook.com/groups/1/posts/2'
  eq([segmentIdentity({ source_url: url, _segment: 1 }).source_url, segmentIdentity({ source_url: url, _segment: 2 }).source_url, segmentIdentity({ source_url: url }).source_url], [url, `${url}#e2`, url], '③ 업체 순번 원본 식별자')
  eq(segmentIdentity({ source_url: `${url}#e2`, _segment: 2 }).source_url, `${url}#e2`, '③ 두 번 붙이지 않음')
}

// 2026-12-17 다중 업체 공고에서 두 번째 업체의 일부 지점만 보류 → 보류 줄은 그 업체·지점 자기 정보(첫 업체와 섞이지 않음) → 다시 판정 때 그 지점만 그 업체로 등록
{
  const body = 'CTY AAA PACK - KCN QV1\nNgày 350\nCTY BBB TECH - Lô 7 KCN Yên Phong; Lô 9 KCN VSIP\nNgày 330\nLH/Zalo: 0912345678'
  const url = 'https://www.facebook.com/groups/1/posts/77'
  let quota = true
  const eng = () => new IntakeEngine({
    readCompany: async (text: string) => (text === body
      ? { name: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH' }], shared_from: 'LH/Zalo' }
      : { name: text.startsWith('CTY BBB') ? 'CTY BBB TECH' : 'CTY AAA PACK' }),
    readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
    readOccupation: async () => ({ code: '9329', evidence: 'Ngày' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null, readAddress: async () => ({}),
    precheck: async (input: Record<string, unknown>) => {
      const branch = ((input.ai_addresses as string[] | undefined) ?? [])[0]
      if (branch === 'Lô 9 KCN VSIP') return quota ? { findable: false, reason: 'google_quota' }
        : { findable: true, location: branch, workplaces: [{ id: 'w1', address: branch, point: { address: branch, lat: 9, lng: 9, kind: 'exact' } }] }
      return String(input.source_text).startsWith('CTY BBB')
        ? { findable: true, location: 'Lô 7 KCN Yên Phong', workplaces: [{ id: 'w1', address: 'Lô 7 KCN Yên Phong', point: { address: 'Lô 7 KCN Yên Phong', lat: 7, lng: 7, kind: 'exact' } }],
            deferred_stores: [{ address: 'Lô 9 KCN VSIP', reason: 'google_quota', workplaceId: 'w2' }] }
        : { findable: true, location: 'KCN QV1', workplaces: [{ id: 'w1', address: 'KCN QV1', point: { address: 'KCN QV1', lat: 1, lng: 1, kind: 'exact' } }] }
    } } as unknown as IntakeDeps)
  const db = fakeDb(); const sent: Job[] = []
  db.ingest = async (p) => { sent.push(p); return 900 + sent.length }
  const post: Job = { source: 'facebook', source_url: url, title: 'Tuyển', company: 'Nhà tuyển dụng Facebook', source_text: body,
    description: `[source:facebook] ${body}`, location: 'Bắc Ninh', employer_phone: '0912345678' }
  const r = await receiveJob(db, eng(), post)
  eq([r.status, (r as { held_branches?: number }).held_branches, sent.map((p) => [p.company, p.source_url, p.branch_location])],
    ['registered', 1, [['CTY AAA PACK', url, 'KCN QV1'], ['CTY BBB TECH', `${url}#e2`, 'Lô 7 KCN Yên Phong']]], '업체별 등록 + 두 번째 업체 한 지점 보류')
  const hold = [...db.store].filter(([k]) => k.startsWith(`${HOLD_KIND}/`)).map(([, v]) => v)
  eq(hold.map((h) => [h.payload.company, h.payload.source_url, h.payload.branch_location, String(h.payload.source_text).includes('CTY AAA')]),
    [['CTY BBB TECH', `${url}#e2`, 'Lô 9 KCN VSIP', false]], '보류 줄 = 두 번째 업체 자기 정보(첫 업체 글·이름 없음)')
  // 다시 판정: 한도가 풀리면 그 지점 하나만 그 업체로 등록
  quota = false
  for (const h of hold) h.meta.next_at = new Date(Date.now() - 60000).toISOString()
  const got = await retryHeld(db, eng(), { accepts: () => true })
  eq([got?.status, sent.slice(2).map((p) => [p.company, p.source_url, p.branch_location])], ['registered', [['CTY BBB TECH', `${url}#e2`, 'Lô 9 KCN VSIP']]], '다시 판정 = 그 업체 그 지점만')
}
console.log('intakeStore: 파이썬 입구 대조(줄 이름·묶음·사전 검사·제외 기록·같은 공고 판정)·보류함·원본 보관·받은 공고 처리·기존 공고 보완 시험 통과')
