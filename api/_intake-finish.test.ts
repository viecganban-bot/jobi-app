// 받는 곳의 저장 전 완성·저장 뒤 공개 시험(#1503 5-1). 부품(AI·DB)은 가짜로 꽂고, 판정은 실제 부품(상세요강 만들기·복리후생 검사·포스터 대조·검사표)이 한다.
// DB 함수(job_intake_publish)와 기존 공개 트리거까지의 실제 연결은 supabase/tests/job_intake_publish.concurrent.mjs·intake_publish_flow가 실제 PostgreSQL에서 본다.
import { completeBranch, publishSaved, doneMarks, benefitSuggestions, IMAGE_GONE, INSPECT_VERSION, OCR_COMPARE_VERSION, OCR_READER } from './_lib/intake-finish.mjs'
import { benefitHash, benefitHashPrefix, benefitSource, CLASSIFY_MODEL, contentHashJs } from '../scripts/ocr/fill-scope.mjs'
import { BENEFIT_CODES } from '../src/lib/aiClassifyGuard.ts'
import { pinKind, posterUrls } from './_lib/intake-runtime.mjs'
import { lineKey } from '../src/lib/aiClassifyGuard.ts'
import { IntakeEngine, type IntakeDeps } from '../src/lib/intakeEngine.ts'
import { receiveJob, holdName, RAW_ONLY_FIELDS, SOURCE_KIND, type ArtifactRow, type IntakeDb } from './_lib/intake-store.ts'

function eq(a: unknown, b: unknown, name: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`)
}
const ok = (v: unknown, name: string) => { if (!v) throw new Error(name) }
type Job = Record<string, any>
const NOW = () => '2026-12-11T02:00:00.000Z'

const SOURCE = ['CÔNG TY TNHH ABC VINA tuyển công nhân đóng gói', 'Mô tả công việc:', '- Đóng gói linh kiện điện tử', 'Quyền lợi:', '- Lương 8 - 10 triệu/tháng', '- Có xe đưa đón công nhân',
  'Thời gian làm việc: 8h - 17h', 'Địa chỉ: Lô A1, KCN Quế Võ, Bắc Ninh', 'Liên hệ: 0912345678'].join('\n')
const post = (over: Job = {}): Job => ({ source: 'muaban', source_url: 'https://muaban.net/x-id9.html', title: 'Tuyển công nhân đóng gói', company: 'CÔNG TY TNHH ABC VINA',
  description: '[source:muaban] Tuyển công nhân đóng gói', source_text: SOURCE, location: 'Lô A1, KCN Quế Võ, Bắc Ninh', work_locations: [{ raw_address: 'Lô A1, KCN Quế Võ, Bắc Ninh' }],
  employer_phone: '0912345678', occupation_code: '9321', occupation_evidence: 'đóng gói', ...over })

/** 칸·복리후생 지시문에서 물어본 줄 목록 */
const asked = (prompt: string): string[] => JSON.parse(prompt.split('LINES (JSON array; copy each string exactly into "line"):\n')[1]!.split('\n\nFULL AD:')[0]!)
/** 가짜 부품: 부른 횟수와 저장한 번호표를 남긴다 */
function parts(over: Job = {}) {
  const calls: Job = { image: [] as string[], pay: 0, classify: [] as string[], kinds: [] as Job[] }
  const p = {
    calls,
    readImage: async (url: string) => { calls.image.push(url); return 'ABC VINA\nLương 8 - 10 triệu/tháng\n0912345678' },
    readPayTime: async () => { calls.pay++; return { salary: { salary: '8 - 10 triệu/tháng', period: 'month', evidence: ['8 - 10 triệu/tháng'] }, work: { hours: '8h - 17h', shiftType: 'day' }, reason: 'ok' } },
    // 가짜 AI: 물어본 줄은 전부 기타란(07), 복리후생은 셔틀 하나(근거는 원문 글자 그대로)
    classify: async (prompt: string) => { calls.classify.push(prompt); return { kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [{ code: 'shuttle_bus', evidence: 'Có xe đưa đón công nhân' }] } },
    lineKinds: async () => ({}),
    saveLineKinds: async (rows: Job[]) => { calls.kinds.push(...rows) },
    ...over,
  }
  return p
}

// ── 1. 저장 전 완성: 급여·근무시간·상세요강·복리후생이 원문에서 채워진다 ──
{
  const job = post(), p = parts()
  eq(await completeBranch(job, p, { now: NOW }), true, '완성됨')
  eq([job.salary, job.salary_period, job.salary_min, job.salary_max, job.hours, job.shift_type], ['8 - 10 triệu/tháng', 'month', 8000000, 10000000, '8h - 17h', 'day'], '급여·근무시간(AI 읽기, 쓰기 정책은 salary-fill)')
  ok(job.description.startsWith('[source:muaban] '), '출처 표시는 이어 붙인다')
  ok(job.description.includes('Đóng gói linh kiện điện tử'), '상세요강은 원문에서 다시 만든다')
  eq(job.shuttle_bus, true, '복리후생은 AI 판정이 원문 근거 검사를 통과한 칸만 켠다')
  eq([job.dormitory, job.meal_provided], [undefined, undefined], '없다고 단정하지 않는다')
  eq([job._finish.ocr, job._finish.detail_fill.mode, job._finish.detail_fill.unclassified, job._finish.benefits_ai.applied], [null, 'rebuild', [], ['shuttle_bus']], '저장 뒤 쓸 기록')
  eq(job._finish.original_description, '[source:muaban] Tuyển công nhân đóng gói', '원래 글은 보관용으로 남긴다')
  eq([p.calls.image.length, p.calls.pay, p.calls.classify.length], [0, 1, 1], 'AI는 급여·근무시간 1번 + 칸·복리후생 1번')
}

// ── 1-2. 직무마다 급여가 다르면 짝을 급여 메모 칸에(대표 2026-12-26). 급여 칸은 그대로, 못 읽어도 등록·공개는 계속 ──
{
  const pay = { readPayTime: async () => ({ salary: { salary: 'Theo vị trí — xem chi tiết', period: null, evidence: [] }, work: {}, reason: 'ok' }) }
  const job = post()
  await completeBranch(job, parts({ ...pay, readRolePay: async () => ({ items: [{ role: 'Phục vụ', pay: '35k/h' }, { role: 'Phụ bếp', pay: '8 triệu' }], reason: 'ok' }) }), { now: NOW })
  eq([job.salary, job.salary_note], ['Theo vị trí — xem chi tiết', 'Phục vụ: 35k/h\nPhụ bếp: 8 triệu'], '직무별 급여 메모')
  const down = post()
  eq([await completeBranch(down, parts({ ...pay, readRolePay: async () => { throw new Error('AI HTTP 529') } }), { now: NOW }), down.salary_note], [true, undefined], '짝 읽기 실패는 막지 않는다')
  let askedPay = 0; const plain = post()
  await completeBranch(plain, parts({ readRolePay: async () => { askedPay++; return { items: [], reason: 'x' } } }), { now: NOW })
  eq([askedPay, plain.salary_note], [0, undefined], '급여가 하나면 묻지 않는다')
}

// ── 2. 지금 못 하면 칸을 바꾸지 않고 사유만 남긴다(등록은 계속, 공개는 기존 처리로) ──
for (const [name, over, reason] of [
  ['급여 AI 못 부름', { readPayTime: async () => { throw new Error('AI HTTP 500') } }, 'pay_time_ai_unavailable'],
  ['칸·복리후생 AI 못 부름', { classify: async () => { throw new Error('AI HTTP 429') } }, 'classify_ai_unavailable'],
] as [string, Job, string][]) {
  const job = post(), before = JSON.stringify(job)
  eq(await completeBranch(job, parts(over), { now: NOW }), false, name)
  eq([job._finish_failed, job._finish], [reason, undefined], `${name}: 사유`)
  const { _finish_failed: _f, ...rest } = job
  eq(JSON.stringify(rest), before, `${name}: 칸은 그대로`)
}
{
  const job = post({ images: ['facebook/a.jpg'] })
  eq(await completeBranch(job, parts({ readImage: async () => null }), { imageUrls: ['https://x/storage/a.jpg'], now: NOW }), false, '사진을 못 읽으면 완성 안 함')
  eq(job._finish_failed, 'poster_read_failed', '사진 못 읽음 사유')
  const blankJob = post({ source_text: ' ' })
  eq([await completeBranch(blankJob, parts(), { now: NOW }), blankJob._finish_failed], [false, 'no_source_text'], '원문 없는 공고')
}

// ── 3. 칸을 못 정한 줄: AI가 정한 칸을 번호표에 저장하고 상세요강을 다시 만든다 ──
{
  const odd = SOURCE.split('\n')[0]!   // 단어 규칙이 칸을 못 정하는 줄
  const job = post()
  const p = parts()
  eq(await completeBranch(job, p, { now: NOW }), true, '완성됨')
  ok(asked(p.calls.classify[0]).includes(odd), '칸을 못 정한 줄을 AI에게 묻는다')
  ok(p.calls.kinds.some((k: Job) => k.section === '07' && k.example === odd && k.line_key === lineKey(odd)), '새 줄의 칸을 번호표에 저장')
  eq(job._finish.detail_fill.unclassified, [], '못 정한 줄이 남지 않는다')
  ok(job.description.includes(odd), '정한 칸에 원문 글자 그대로 들어간다')
  // AI가 칸을 답하지 않은 줄은 못 정한 줄로 남는다(검사표 new_kind가 공개를 막는다)
  const silent = post()
  await completeBranch(silent, parts({ classify: async () => ({ kinds: [], benefits: [] }) }), { now: NOW })
  ok(silent._finish.detail_fill.unclassified.includes(odd), '답 없는 줄은 못 정한 줄')
  // 이미 번호표에 있는 줄은 AI에게 다시 묻지 않는다
  const again = post(), known = parts({ lineKinds: async () => ({ [lineKey(odd)]: { section: '07', by: 'lee' } }) })
  await completeBranch(again, known, { now: NOW })
  ok(!asked(known.calls.classify[0]).includes(odd), '정해진 줄은 다시 묻지 않는다')
  ok(!known.calls.kinds.some((k: Job) => k.example === odd), '정해진 줄은 덮어쓰지 않는다')
}

// ── 4. 사진 공고: 포스터 글자를 읽어 최종 값과 대조한다(지문은 DB가 계산하므로 여기서 만들지 않는다) ──
{
  const job = post({ images: ['facebook/a.jpg', 'facebook/b.jpg'] }), p = parts()
  eq(await completeBranch(job, p, { imageUrls: ['https://s/a.jpg', 'https://s/b.jpg'], now: NOW }), true, '완성됨')
  eq(p.calls.image, ['https://s/a.jpg', 'https://s/b.jpg'], '사진마다 읽는다')
  const check = job._finish.ocr.check
  eq([check.status, check.reader, check.compare_version, Object.keys(check).sort()], ['ok', OCR_READER, OCR_COMPARE_VERSION, ['checked_at', 'compare_version', 'mismatches', 'reader', 'status']], '대조 기록(지문 키 없음)')
  // 원문에도 포스터에도 없는 연락처 → 불일치
  const bad = post({ images: ['facebook/a.jpg'], employer_phone: '0999888777', source_text: SOURCE.replace('0912345678', '') })
  await completeBranch(bad, parts({ readImage: async () => 'ABC VINA tuyển công nhân lương 8 - 10 triệu/tháng' }), { imageUrls: ['https://s/a.jpg'], now: NOW })
  eq([bad._finish.ocr.check.status, bad._finish.ocr.check.mismatches.map((m: Job) => m.field)], ['mismatch', ['employer_phone']], '불일치는 기록에 남는다(공개 요청 때 DB가 거부)')
}
// 사진에서 온 값은 그 값을 뽑은 판독이 아니라 따로 다시 읽은 글자와 대조한다(대표 2026-12-23)
{
  const text = 'CÔNG TY TNHH ABC VINA tuyển công nhân\nLương 8 - 10 triệu/tháng\n0912345678'
  const reads = (again: string | null) => { const n = { first: 0, again: 0 }; return { n, p: parts({ readImage: async () => { n.first++; return text }, checkImage: async () => { n.again++; return again } }) } }
  const url = { imageUrls: ['https://s/a.jpg'], now: NOW }
  // 글 있는 공고 — 값이 모두 원문에 있으면 다시 읽지 않는다
  const plain = post({ images: ['zalo/a.jpg'] }), a = reads(text)
  await completeBranch(plain, a.p, url)
  eq([a.n, plain._poster_fields, plain._finish.ocr.check.status], [{ first: 1, again: 0 }, undefined, 'ok'], '원문에 있는 값만 → 판독 한 번')
  // 번호가 사진에만 있으면 한 번 더 읽어 대조하고, 어느 칸이 사진에서 왔는지 남긴다
  const mixed = (over: Job = {}) => post({ images: ['zalo/a.jpg'], source_text: SOURCE.replace('0912345678', 'xem ảnh'), ...over })
  const same1 = mixed(), b = reads(text); await completeBranch(same1, b.p, url)
  eq([b.n, same1._poster_fields, same1._finish.ocr.check.status], [{ first: 1, again: 1 }, ['employer_phone'], 'ok'], '사진에만 있는 번호 → 독립 판독과 일치')
  const wrong = mixed(), c = reads(text.replace('0912345678', '0912345679')); await completeBranch(wrong, c.p, url)
  eq(wrong._finish.ocr.check.status, 'mismatch', '독립 판독이 다른 번호 → 불일치')
  const down = mixed(); eq([await completeBranch(down, reads(null).p, url), down._finish_failed], [false, 'poster_read_failed'], '다시 못 읽으면 공개를 요청하지 않는다')
  // 사진만 있는 글 — 앞 판독(원문)을 다시 쓰지 않는다
  const only = (again: string) => { const job = post({ images: ['zalo/a.jpg'], source_text: text, company: 'CÔNG TY TNHH ABC VINA', _source_from_poster: true }); const r = reads(again); return completeBranch(job, r.p, url).then(() => ({ job, n: r.n })) }
  const good = await only(text), bad2 = await only(text.replace('0912345678', '0912345679'))
  eq([good.n, good.job._finish.ocr.check.status, good.job._poster_fields], [{ first: 0, again: 1 }, 'ok', ['employer_phone', 'salary', 'company']], '사진만 있는 글: 새 판독으로만 대조, 칸 출처 기록')
  eq([bad2.job._finish.ocr.check.status, bad2.job._finish.ocr.check.mismatches.map((m: Job) => m.field)], ['mismatch', ['employer_phone']], '원문이 같은 사진의 잘못 읽은 글자여도 잡는다')
}
// 없어진 사진(만료·삭제 403·404): 그 사진만 건너뛰고 대조 기록에 장수를 남긴다(등록 뒤 대조 ocr-check.mjs와 같음 — 공개를 막지 않음). 일시 오류(null)는 그대로 못 읽음.
{
  const job = post({ images: ['https://x.fbcdn.net/gone.jpg', 'facebook/b.jpg'] })
  const p = parts({ readImage: async (url: string) => (url.includes('gone') ? IMAGE_GONE : 'ABC VINA\nLương 8 - 10 triệu/tháng\n0912345678') })
  eq(await completeBranch(job, p, { imageUrls: ['https://x.fbcdn.net/gone.jpg', 'https://s/b.jpg'], now: NOW }), true, '없어진 사진이 있어도 완성')
  eq([job._finish.ocr.check.status, job._finish.ocr.check.unavailable_images, job._finish.ocr.text], ['ok', 1, 'ABC VINA\nLương 8 - 10 triệu/tháng\n0912345678'], '남은 사진으로 대조, 없어진 장수 기록')
  const allGone = post({ images: ['https://x.fbcdn.net/gone.jpg'] })
  eq(await completeBranch(allGone, parts({ readImage: async () => IMAGE_GONE }), { imageUrls: ['https://x.fbcdn.net/gone.jpg'], now: NOW }), true, '모두 없어져도 완성(읽을 글자 없음)')
  eq([allGone._finish.ocr.check.status, allGone._finish.ocr.check.unavailable_images], ['unreadable', 1], '모두 없어짐 → 읽을 수 없음(등록 뒤 대조와 같음)')
  const flaky = post({ images: ['https://x.fbcdn.net/a.jpg', 'https://x.fbcdn.net/gone.jpg'] })
  eq(await completeBranch(flaky, parts({ readImage: async (url: string) => (url.includes('gone') ? IMAGE_GONE : null) }), { imageUrls: ['https://x.fbcdn.net/a.jpg', 'https://x.fbcdn.net/gone.jpg'], now: NOW }), false, '일시 오류가 섞이면 그대로 못 읽음')
}

// ── 5. 저장 뒤 공개: 검사표 통과 → DB 함수에 요청 ──
const stored = (job: Job, over: Job = {}): Job => {
  const { _finish, _finish_failed, work_locations, ...cols } = job
  return { id: 7, ...cols, category: 'san_xuat', active: false, admin_hidden: false, updated_at: null, ocr_check: { inspect_hold: true }, addresses: [job.location], pin: 'exact', unlocated_reason: null,
    image_count: Array.isArray(job.images) ? job.images.length : 0, ocr_status: null, ...over }
}
function db(row: () => Job | null, answer: (p: Job) => Job = () => ({ published: true })) {
  const calls: Job = { settle: [] as number[], publish: [] as Job[], backup: [] as unknown[], order: [] as string[] }
  return { calls,
    settleLocation: async (id: number) => { calls.settle.push(id); calls.order.push('settle') },
    readRow: async () => { calls.order.push('read'); return row() },
    publish: async (_id: number, p: Job) => { calls.publish.push(p); calls.order.push('publish'); return answer(p) },
    backup: async (id: number, text: string) => { calls.backup.push([id, text]) } }
}
{
  const job = post()
  await completeBranch(job, parts(), { now: NOW })
  const d = db(() => stored(job))
  eq(await publishSaved(7, job, d, { now: NOW }), { published: true }, '공개됨')
  eq(d.calls.order, ['settle', 'read', 'publish'], '위치 원본 쓰기·중복 판정 → 저장된 줄 읽기 → 공개 요청')
  eq(d.calls.backup, [[7, '[source:muaban] Tuyển công nhân đóng gói']], '원래 글 보관')
  const sent = d.calls.publish[0]
  eq([Object.keys(sent).sort(), sent.expect_updated_at, sent.inspect.version, sent.inspect.publishable], [['benefits_ai', 'detail_fill', 'expect_updated_at', 'inspect'], null, INSPECT_VERSION, true], 'DB 함수에 보내는 묶음')
  eq(sent.inspect.screen_after, true, '화면 대조는 공개 뒤 감사 — 검사 기록에 표시를 남겨 등록 뒤 보충이 공개 화면으로 대조하게 한다(5-2)')
  const item = (key: string) => sent.inspect.items.find((i: Job) => i.key === key)
  eq([item('pin').ok, item('public').ok, item('screen'), item('ocr')], [true, true, undefined, undefined], '검사표: 핀 통과, 화면 대조·포스터 항목 없음(사진 없는 공고)')
  ok(!('content_hash' in sent.inspect), '내용 지문은 DB가 계산한다')
}
// 검사표가 막으면 공개는 요청하지 않고, 이미 읽은 기록만 남기라고 보낸다(검사 기록 publishable=false — DB 함수가 공개·검사 기록 없이 기록만 씀, 2026-12-14 20261214130000)
{
  const job = post()
  await completeBranch(job, parts(), { now: NOW })
  const noPin = db(() => stored(job, { pin: null }), () => ({ published: false, reason: 'not_publishable', recorded: true }))
  // 사유에는 공개를 막은 항목(blocking)과 막지 않은 참고 항목(reference)을 코드로만 나눠 싣는다(대표 2026-12-14 — 판정은 jobInspect.blocksPublish 한 곳)
  eq(await publishSaved(7, job, noPin, { now: NOW }), { published: false, reason: 'inspect_failed', blocking: [{ key: 'pin', sub: 'no_location' }],
    reference: [{ key: 'required_fields', sub: 'employment_type+deadline+num_hires', n: 3 }, { key: 'public', sub: 'inactive' }], recorded: true }, '핀 없음 → 공개 요청 안 함, 기록은 남김')
  eq(noPin.calls.publish.map((p: Job) => [p.inspect.publishable, Object.keys(p).sort()]), [[false, ['benefits_ai', 'detail_fill', 'expect_updated_at', 'inspect']]], '기록만 남기는 요청(공개 아님)')
  const closed = db(() => stored(job, { application_deadline: '2020-01-01' }), () => ({ published: false, reason: 'not_publishable' }))
  eq((await publishSaved(7, job, closed, { now: NOW })).reason, 'closed', '마감 지난 공고는 공개 요청 안 함')
  eq(closed.calls.publish.map((p: Job) => p.inspect.publishable), [false], '마감 공고도 기록만')
  const failing = db(() => stored(job, { pin: null }), () => { throw new Error('db down') })
  eq((await publishSaved(7, job, failing, { now: NOW })).reason, 'inspect_failed', '기록 실패는 결과를 바꾸지 않는다')
  const gone = db(() => null)
  eq((await publishSaved(7, job, gone, { now: NOW })).reason, 'missing', '줄이 없음')
}
// 완성 못 한 공고는 아무것도 하지 않는다
{
  const job = post()
  await completeBranch(job, parts({ classify: async () => { throw new Error('x') } }), { now: NOW })
  const d = db(() => stored(job))
  eq(await publishSaved(7, job, d, { now: NOW }), { published: false, reason: 'classify_ai_unavailable' }, '완성 못 한 사유 그대로')
  eq(d.calls.order, [], '위치·검사·공개를 하지 않는다(기존 처리가 이어받음)')
}
// 읽은 뒤 바뀜 → 새 내용으로 한 번만 다시
{
  const job = post()
  await completeBranch(job, parts(), { now: NOW })
  let n = 0
  const d = db(() => stored(job, { updated_at: `2026-12-11T02:00:0${n}Z` }), () => (++n === 1 ? { published: false, reason: 'changed' } : { published: true }))
  eq(await publishSaved(7, job, d, { now: NOW }), { published: true }, '다시 읽어 공개')
  eq(d.calls.publish.map((p: Job) => p.expect_updated_at), ['2026-12-11T02:00:00Z', '2026-12-11T02:00:01Z'], '두 번째는 새로 읽은 시각으로')
  let m = 0
  const never = db(() => stored(job), () => { m++; return { published: false, reason: 'changed' } })
  eq([await publishSaved(7, job, never, { now: NOW }), m], [{ published: false, reason: 'changed' }, 2], '두 번까지만')
}
// 공개 조회 확인(#1503 4-5b): 공개된 뒤에만 비로그인 공개 조회를 한 번 보고 결과를 싣는다. 조회 오류·부품 없음은 기록하지 않을 뿐 공개 결과를 바꾸지 않는다.
{
  const job = post()
  await completeBranch(job, parts(), { now: NOW })
  const asked: number[] = []
  const withList = (listed: (id: number) => Promise<boolean>, publish?: () => Job) => Object.assign(db(() => stored(job), publish), { listed: async (id: number) => { asked.push(id); return listed(id) } })
  eq(await publishSaved(7, job, withList(async () => true), { now: NOW }), { published: true, listed: true }, '공개 조회에 나옴')
  eq(await publishSaved(7, job, withList(async () => false), { now: NOW }), { published: true, listed: false }, '공개됐는데 공개 조회에 없음')
  eq(await publishSaved(7, job, withList(async () => { throw new Error('x') }), { now: NOW }), { published: true }, '조회 오류는 기록 없음')
  eq(asked, [7, 7, 7], '공개된 공고만, 한 번씩')
  eq([await publishSaved(7, job, withList(async () => true, () => ({ published: false, reason: 'held_by_rule' })), { now: NOW }), asked.length], [{ published: false, reason: 'held_by_rule' }, 3], '공개 못 한 공고는 조회하지 않는다')
}
// DB의 다른 공개 규정이 막으면 그 사유를 그대로 돌려준다
{
  const job = post()
  await completeBranch(job, parts(), { now: NOW })
  const d = db(() => stored(job), () => ({ published: false, reason: 'held_by_rule', gate: 'no_contact', duplicate: null }))
  eq(await publishSaved(7, job, d, { now: NOW }), { published: false, reason: 'held_by_rule', gate: 'no_contact' }, '다른 공개 규정이 비공개 유지')
}
// 사진 공고: 포스터 대조 기록을 함께 보내고, 불일치면 검사표에서 멈춘다
{
  const job = post({ images: ['facebook/a.jpg'] })
  await completeBranch(job, parts(), { imageUrls: ['https://s/a.jpg'], now: NOW })
  const d = db(() => stored(job, { ocr_check: null }))
  eq(await publishSaved(7, job, d, { now: NOW }), { published: true }, '사진 공고 공개')
  eq([d.calls.publish[0].ocr.check.status, d.calls.publish[0].inspect.items.find((i: Job) => i.key === 'ocr').ok], ['ok', true], '포스터 대조 기록·검사표 항목')
  const bad = post({ images: ['facebook/a.jpg'], employer_phone: '0999888777', source_text: SOURCE.replace('0912345678', '') })
  await completeBranch(bad, parts({ readImage: async () => 'ABC VINA' }), { imageUrls: ['https://s/a.jpg'], now: NOW })
  const held = db(() => stored(bad, { ocr_check: null }))
  const out = await publishSaved(7, bad, held, { now: NOW })
  // 공개 요청은 안 하고 기록만 보낸다 — 대조 '불일치'는 DB 함수가 기록하지 않는다(기존 OCR 단계가 다시 대조·보류, job_intake_publish.concurrent.mjs 9번)
  eq([out.published, out.reason, (out.blocking as Job[]).some((i) => i.key === 'ocr' && i.sub === 'mismatch'), held.calls.publish.map((p: Job) => [p.inspect.publishable, p.ocr.check.status])], [false, 'inspect_failed', true, [[false, 'mismatch']]], '불일치는 공개 요청 안 함')
}

// ── 6. 받는 곳 흐름: 답·원본 이력에 공개 결과와 시각이 남고, 공개 시도 오류가 등록을 뒤집지 않는다 ──
{
  const engine = new IntakeEngine({ readCompany: async () => ({ name: 'ABC' }), readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
    readOccupation: async () => ({ code: '9321', evidence: 'đóng gói' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null,
    readAddress: async () => ({}), precheck: async () => ({ findable: true, location: 'Lô A1, KCN Quế Võ, Bắc Ninh', stores: ['Lô A1, KCN Quế Võ, Bắc Ninh', 'Lô B2, KCN Yên Phong, Bắc Ninh'],
      workplaces: [{ id: 'w1', address: 'Lô A1, KCN Quế Võ, Bắc Ninh', point: null }, { id: 'w2', address: 'Lô B2, KCN Yên Phong, Bắc Ninh', point: null }] }) } as IntakeDeps)
  const fake = () => {
    const store = new Map<string, ArtifactRow>(); let next = 60
    const d: IntakeDb & { store: typeof store; sent: Job[] } = { store, sent: [],
      async artifactGet(kind, name) { return store.get(`${kind}/${name}`) ?? null },
      async artifactInsertIfAbsent(kind, name, payload, meta) { if (!store.has(`${kind}/${name}`)) store.set(`${kind}/${name}`, structuredClone({ payload, meta })) },
      async artifactSetMeta(kind, name, meta) { store.get(`${kind}/${name}`)!.meta = structuredClone(meta) },
      async artifactsDue() { return [] },
      async artifactClaim() { return false },
      async ingest(p) { d.sent.push(p); return ++next }, async existingRows() { return [] }, async existingRow() { return null }, async hide() {} }
    return d
  }
  const input = post({ work_locations: undefined, location: 'Bắc Ninh' })
  const d = fake()
  const r = await receiveJob(d, engine, input, {
    beforeSave: async (branch) => { branch.salary = '8 triệu'; branch._finish = { any: 1 } },
    afterSave: async (_branch, id) => { if (id === 62) throw new TypeError('x'); return { published: true, listed: true } } })
  const { jobs, ...head } = r as Job
  eq(head, { status: 'registered', job_ids: [61, 62], held_branches: 0, published: [61], unpublished: [{ job_id: 62, reason: 'publish_error: TypeError' }] }, '지점마다 공개 결과')
  // 공고별 결과(대표 2026-12-14): 단계·저장 시각·공개 시각·공개 못 한 사유 — 수집 실행 기록이 SQL 없이 보게
  eq(jobs.map((j: Job) => [j.job_id, j.stage, j.reason, typeof j.saved_at, typeof j.published_at]), [[61, 'published', undefined, 'string', 'string'], [62, 'saved', 'publish_error: TypeError', 'string', 'undefined']], '공고별 결과')
  ok(jobs[0].published_at >= jobs[0].saved_at, '저장 → 공개 순서의 시각')
  eq(d.sent.map((p) => [p.salary, Object.keys(p).some((k) => k.startsWith('_') && !(RAW_ONLY_FIELDS as readonly string[]).includes(k))]), [['8 triệu', false], ['8 triệu', false]], '저장 전 완성한 칸은 입구로, 밑줄 칸은 원본 기록 전용만')
  const names = await Promise.all(['Lô A1, KCN Quế Võ, Bắc Ninh', 'Lô B2, KCN Yên Phong, Bắc Ninh'].map((branch_location) => holdName({ ...input, branch_location })))
  const hist = names.map((n) => (d.store.get(`${SOURCE_KIND}/${n}`)?.meta.history as Job[] | undefined)?.find((h) => h.outcome === 'ingested'))
  ok(hist[0]?.saved_at && hist[0]?.published_at && hist[0].published_at >= hist[0].saved_at, '공개된 지점: 저장 시각·공개 시각')
  ok(hist[0]?.listed_at && hist[0].listed_at >= hist[0].published_at && hist[1]?.listed_at === undefined, '공개 조회에 처음 나온 시각(4-5b) — 공개된 지점만')
  {
    // 공개됐는데 공개 조회에 안 나온 공고는 시각 없이 listed: false로 남는다. 조회를 하지 않았으면(부품 없음·오류) 두 칸 다 없다.
    const one = new IntakeEngine({ readCompany: async () => ({ name: 'ABC' }), readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
      readOccupation: async () => ({ code: '9321', evidence: 'đóng gói' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null,
      readAddress: async () => ({}), precheck: async () => ({ findable: true, location: 'Lô A1, KCN Quế Võ, Bắc Ninh' }) } as IntakeDeps)
    const seen = async (pub: Job) => {
      const f = fake()
      await receiveJob(f, one, input, { afterSave: async () => pub as never })
      const h = ([...f.store.entries()].find(([k]) => k.startsWith(`${SOURCE_KIND}/`))?.[1].meta.history as Job[]).find((x) => x.outcome === 'ingested')!
      return [typeof h.listed_at, h.listed]
    }
    eq([await seen({ published: true, listed: false }), await seen({ published: true }), await seen({ published: true, listed: true })], [['undefined', false], ['undefined', undefined], ['string', undefined]], '공개 조회 기록 세 경우')
  }
  eq([hist[1]?.published_at, hist[1]?.publish_reason], [undefined, 'publish_error: TypeError'], '공개 못 한 지점: 사유')
  // 공개 시도를 꽂지 않으면 예전 답 그대로
  eq(await receiveJob(fake(), engine, input, {}), { status: 'registered', job_ids: [61, 62], held_branches: 0 }, '공개 시도 없음')
}

// ── 6-2. #7780 재현(대표 2026-12-14): 저장은 됐는데 검사표가 공개를 막은 공고 — 받는 곳 답에 단계·막은 항목·참고 항목이 코드로 남고, 원문 글자·번호는 없다 ──
// 실제 부품: 받는 곳 요청 처리(api/intake.js)·receiveJob·저장 전 완성(completeBranch — 상세요강 만들기)·저장 뒤 검사표(publishSaved — jobInspect). 가짜: AI·지도·DB.
{
  const { createIntakeHandler } = await import('./intake.js')
  const PHONE = '0912345678'
  // 원문 끝에 값 없는 이름표 줄("…(xoay ca):") — 아래에 내용이 없어 상세요강에 빈 이름표로 남는다(#7780 실제 원인 junk와 같은 모양, 가짜 회사·번호).
  // 대표 2026-12-17 ⑤ 설계 4: 빈 이름표(junk)는 이제 공개 뒤 보완(참고)이라, 공개를 막는 원인으로 근무시간 오표기(10h - 10h, hours_review)를 같이 둔다
  const text = ['CỬA HÀNG THỬ NGHIỆM ABC tuyển nhân viên bán hàng', 'Mô tả công việc:', '- Bán hàng, sắp xếp quầy kệ', 'Lương 7 - 9 triệu/tháng',
    'Thời gian làm việc: 10h - 10h', 'Địa chỉ: Số 12 Đường Lý Thái Tổ, Bắc Ninh', `Liên hệ: ${PHONE}`, 'Làm ca sáng (xoay ca):'].join('\n')
  const input = post({ source: 'facebook', source_url: 'https://www.facebook.com/100000000000001', company: 'CỬA HÀNG THỬ NGHIỆM ABC', title: 'Tuyển nhân viên bán hàng',
    description: '[source:facebook] Tuyển nhân viên bán hàng', source_text: text, location: 'Số 12 Đường Lý Thái Tổ, Bắc Ninh', work_locations: undefined, employer_phone: PHONE, occupation_code: '5223', occupation_evidence: 'Bán hàng' })
  const engine = new IntakeEngine({ readCompany: async () => ({ name: 'CỬA HÀNG THỬ NGHIỆM ABC' }), readWorkplace: async () => ({ name: '' }), readAddresses: async () => ({ addresses: [] }),
    readOccupation: async () => ({ code: '5223', evidence: 'Bán hàng' }), readWorkDays: async () => ({ work_days: '' }), readPoster: async () => null,
    readAddress: async () => ({}), precheck: async () => ({ findable: true, location: 'Số 12 Đường Lý Thái Tổ, Bắc Ninh' }) } as IntakeDeps)
  const store = new Map<string, ArtifactRow>(), sent: Job[] = []
  const artifacts: IntakeDb = {
    async artifactGet(kind, name) { return store.get(`${kind}/${name}`) ?? null },
    async artifactInsertIfAbsent(kind, name, payload, meta) { if (!store.has(`${kind}/${name}`)) store.set(`${kind}/${name}`, structuredClone({ payload, meta })) },
    async artifactSetMeta(kind, name, meta) { store.get(`${kind}/${name}`)!.meta = structuredClone(meta) },
    async artifactsDue() { return [] }, async artifactClaim() { return false },
    async ingest(p) { sent.push(p); return 7780 }, async existingRows() { return [] }, async existingRow() { return null }, async hide() {} }
  // 저장된 줄 = 입구에 보낸 묶음 그대로(가짜 DB) — 검사표는 그 줄을 다시 읽어 본다
  const pub = db(() => ({ ...stored({ ...sent[0]! }, { id: 7780, category: 'ban_hang' }) }))
  const deps = { keyName: () => 'facebook', accepts: async () => true,
    receive: (job: Job, times: Record<string, string>, newOnly = false) => receiveJob(artifacts, engine, job as never, { times, newOnly,
      beforeSave: async (branch) => { await completeBranch(branch, parts(), { now: NOW }) },
      afterSave: (branch, id) => publishSaved(id, branch, pub as never, { now: NOW }) as never }) }
  const res: Job = { code: 0, body: null, setHeader() {}, status(c: number) { res.code = c; return res }, json(b: unknown) { res.body = b; return res } }
  await createIntakeHandler(deps as never)({ method: 'POST', headers: { authorization: 'Bearer k' }, body: { job: input, read_at: '2026-12-14T01:00:00.000Z', new_only: true } } as never, res as never)
  const body = res.body as Job
  eq([res.code, body.status, body.job_ids, body.published, body.read_at], [200, 'registered', [7780], [], '2026-12-14T01:00:00.000Z'], 'HTTP 200·저장됨(공개 0)·읽은 시각')
  ok(String(sent[0]!.description).includes('Làm ca sáng (xoay ca):'), '상세요강에 값 없는 이름표가 남음(재현 조건)')
  eq(pub.calls.publish.map((p: Job) => p.inspect.publishable), [false], '검사표가 막아 공개 요청 안 함(기록만 남기는 요청)')
  const j = (body.jobs as Job[])[0]!
  eq([j.job_id, j.stage, j.reason, j.blocking], [7780, 'saved', 'inspect_failed', [{ key: 'hours_review', sub: 'equal_hours' }]], '단계 saved(공개 안 됨)·막은 항목 = 근무시간 오표기')
  ok((j.reference as Job[]).some((d) => d.key === 'public' && d.sub === 'inactive') && (j.reference as Job[]).some((d) => d.key === 'junk' && d.sub === 'empty_label'), '참고 항목은 따로(공개 상태·빈 이름표 — 공개 뒤 보완): ' + JSON.stringify(j.reference))
  ok(typeof j.saved_at === 'string' && j.published_at === undefined && typeof body.received_at === 'string', '저장 시각·받은 시각(공개 시각 없음)')
  eq(body.unpublished, [{ job_id: 7780, reason: 'inspect_failed' }], '기존 칸 그대로')
  const all = JSON.stringify(body)
  ok(!all.includes(PHONE) && !all.includes('xoay') && !all.includes('CỬA') && !all.includes('Lý Thái Tổ') && !all.includes('facebook.com'), '답에 원문·번호·주소·글 주소 없음')
  // 원본 이력(crawl-source)의 저장 줄에도 같은 진단이 코드로 남는다(SQL 없이 관리자 원본 화면에서 보임)
  const hist = ([...store.entries()].find(([k]) => k.startsWith(`${SOURCE_KIND}/`))![1].meta.history as Job[]).find((h) => h.outcome === 'ingested')!
  eq([hist.publish_reason, hist.publish_diag.blocking], ['inspect_failed', [{ key: 'hours_review', sub: 'equal_hours' }]], '원본 이력의 공개 못 한 사유·막은 항목')
  ok(!JSON.stringify(hist.publish_diag).includes(PHONE) && !JSON.stringify(hist.publish_diag).includes('xoay'), '이력 진단에도 원문 없음')
}

// ── 7. 작은 부품 ──
eq(posterUrls(['facebook/a.jpg', 'https://x.example/b.png', { path: '/c.webp' }, null], 'https://p.supabase.co/'),
  ['https://p.supabase.co/storage/v1/object/public/job-images/facebook/a.jpg', 'https://x.example/b.png', 'https://p.supabase.co/storage/v1/object/public/job-images/c.webp'], '사진 받을 주소')
eq([pinKind([{ point_kind: 'exact', location_verified: true }], null), pinKind([{ point_kind: 'exact', location_verified: false, lat: 21 }], null), pinKind([{ point_kind: 'gate' }], null),
  pinKind([{ point_kind: 'unresolved' }], 'area'), pinKind([{ point_kind: 'unresolved' }], 'exact'), pinKind([], null)], ['exact', 'area', 'gate', 'area', null, null], '핀 종류(검사표와 같은 식)')

// ── 8. 실제 부품 묶음(finishParts) — DB는 supabase-js 모양의 가짜 ──
{
  type Q = { table: string; op: string; where: Record<string, unknown>; value?: any; opts?: any; range?: [number, number]; single: boolean }
  function fakeDb(answer: (q: Q) => any, rpc: (fn: string, args: any) => any) {
    const log: string[] = []
    const from = (table: string) => {
      const q: Q = { table, op: 'select', where: {}, single: false }
      const b: any = {
        select: () => b, order: () => b, limit: () => b, eq: (k: string, v: unknown) => { q.where[k] = v; return b }, range: (a: number, z: number) => { q.range = [a, z]; return b },
        maybeSingle: () => { q.single = true; return b }, insert: (v: any) => { q.op = 'insert'; q.value = v; return b }, upsert: (v: any, o: any) => { q.op = 'upsert'; q.value = v; q.opts = o; return b },
        then: (res: any, rej: any) => Promise.resolve().then(() => { log.push(`${q.op}:${table}`); return { data: answer(q) ?? (q.single ? null : []), error: null } }).then(res, rej),
      }
      return b
    }
    return { log, db: { from, rpc: async (fn: string, args: any) => { log.push(`rpc:${fn}`); return { data: rpc(fn, args), error: null } } } }
  }
  const { finishParts } = await import('./_lib/intake-runtime.mjs')

  // 번호표는 1000줄씩 끝까지 읽고 한 요청 안에서 한 번만, 저장은 이미 있는 줄을 덮어쓰지 않는 넣기
  {
    const upserts: Q[] = []
    const { db, log } = fakeDb((q) => {
      if (q.table === 'detail_line_kinds' && q.op === 'select') return q.range![0] === 0 ? Array.from({ length: 1000 }, (_, i) => ({ line_key: `k${i}`, section: '01', decided_by: 'ai' })) : [{ line_key: 'last', section: '07', decided_by: 'lee' }]
      if (q.op === 'upsert') upserts.push(q)
    }, () => null)
    const p = finishParts(db, {})
    const kinds = await p.lineKinds(); await p.lineKinds()
    eq([Object.keys(kinds).length, kinds.last, log.filter((l) => l === 'select:detail_line_kinds').length], [1001, { section: '07', by: 'lee' }, 2], '번호표 전부(두 쪽), 한 번만 읽음')
    await p.saveLineKinds([{ line_key: 'a b', section: '05', example: 'A b' }])
    eq([upserts[0]!.value, upserts[0]!.opts], [[{ line_key: 'a b', section: '05', example: 'A b', decided_by: 'ai' }], { onConflict: 'line_key', ignoreDuplicates: true }], '새 줄만 넣는다(대표·기존 판정을 덮어쓰지 않음)')
  }
  // 같은 사진·같은 원문은 한 요청 안에서 한 번만 읽는다(지점 여러 개)
  {
    let reads = 0
    const p = finishParts(fakeDb(() => null, () => null).db, { readPoster: async () => { reads++; return 'x' } })
    await Promise.all([p.readImage('https://s/a.jpg'), p.readImage('https://s/a.jpg'), p.readImage('https://s/b.jpg')])
    eq(reads, 2, '사진 주소마다 한 번')
  }
  // 원래 글 보관은 한 번만(등록 뒤 보충과 같은 사유 글자)
  {
    const inserts: Q[] = []; let had = false
    const { db } = fakeDb((q) => { if (q.op === 'insert') { inserts.push(q); had = true; return null } return q.table === 'local_jobs_description_backup' && had ? [{ job_id: 7 }] : [] }, () => null)
    const p = finishParts(db, {})
    await p.backup(7, '원래 글'); await p.backup(7, '원래 글')
    eq(inserts.map((q) => q.value), [{ job_id: 7, description: '원래 글', reason: 'rebuild-from-source-20261025' }], '보관 한 번')
  }
  // 저장된 줄 읽기: 공고 칸 + 근무지 주소·핀·못 찾은 사유·사진 수·포스터 대조 상태
  {
    const { db } = fakeDb((q) => ({
      local_jobs: { id: 7, title: 'T', images: ['a', 'b'], ocr_check: { status: 'ok' }, updated_at: '2026-12-11T02:00:00+00:00' },
      job_work_locations: [{ raw_address: 'Lô A1', point_kind: 'exact', location_verified: true, lat: 21 }],
      map_r1_location_jobs: { result: { kind: 'area' } }, map_r1_unlocated: null } as any)[q.table], () => null)
    const row = await finishParts(db, {}).readRow(7)
    eq([row.id, row.addresses, row.pin, row.unlocated_reason, row.image_count, row.ocr_status, row.updated_at], [7, ['Lô A1'], 'exact', null, 2, 'ok', '2026-12-11T02:00:00+00:00'], '검사표 입력에 쓰는 줄')
    eq(await finishParts(fakeDb(() => null, () => null).db, {}).readRow(8), null, '없는 공고')
  }
  // 위치 확인 서버가 먼저 잡았을 때: 핀이 생길 때까지 기다린 뒤 위치 판정·중복 판정을 하고, 공개 요청은 그 뒤
  {
    let polls = 0; const waits: number[] = []
    const { db, log } = fakeDb((q) => {
      if (q.table === 'job_work_locations') return ++polls >= 3 ? [{ raw_address: 'Lô A1, KCN Quế Võ', point_kind: 'exact', location_verified: true, lat: 21, industrial_park: null }] : []
      if (q.table === 'local_jobs') return { id: 7, location: 'Lô A1, KCN Quế Võ, Bắc Ninh', source_text: SOURCE, company: 'CÔNG TY TNHH ABC VINA', category: 'san_xuat', employer_phone: '0912345678' }
      if (q.table === 'map_r1_location_jobs') return { state: 'done', failures: 0, calls: 1, source_points: [], provider_result: {} }
    }, (fn) => ({ map_r1_claim_job_v2: [], map_r1_has_exact: true, map_r1_mark_located: null, job_identity_attach: null, job_duplicate_check: 'distinct', job_intake_publish: { published: true } } as any)[fn])
    const p = finishParts(db, { request: async () => ({}), sleep: async (ms: number) => { waits.push(ms) } })
    await p.settleLocation(7)
    eq(waits.length, 2, '핀이 없으면 기다렸다 다시 본다(생기면 멈춤)')
    const rpcs = log.filter((l) => l.startsWith('rpc:'))
    eq(rpcs, ['rpc:map_r1_claim_job_v2', 'rpc:map_r1_has_exact', 'rpc:map_r1_mark_located', 'rpc:job_identity_attach', 'rpc:job_duplicate_check'], '위치 잡기 → 위치 판정 → 회사 코드 붙이기 → 중복 판정')
    eq(await p.publish(7, { inspect: {} }), { published: true }, '공개 요청은 DB 함수 하나')
  }
  // 위치 쓰기가 실패해도 중복 판정은 하고, 던지지 않는다(핀·중복 여부는 검사표와 DB가 다시 본다)
  {
    const { db, log } = fakeDb((q) => (q.table === 'local_jobs' ? { id: 7, company: 'CÔNG TY TNHH ABC VINA', category: 'san_xuat', employer_phone: '0912345678' } : null),
      (fn) => { if (fn === 'map_r1_claim_job_v2') throw new Error('down'); return fn === 'job_duplicate_check' ? 'distinct' : null })
    await finishParts(db, { request: async () => ({}), sleep: async () => {} }).settleLocation(7)
    ok(log.includes('rpc:job_duplicate_check'), '중복 판정은 그대로')
  }
}

// ── 등록 뒤 보충이 다시 판독하지 않게 남기는 지문(#1503 5-4) ──
{
  const STAMPS = { build: 'aaaaaaaa', salary: 'bbbbbbbb', hours: 'cccccccc' }
  const job = post()
  await completeBranch(job, parts(), { now: NOW })
  const row = stored(job)
  // 지문을 만들 부품이 없으면(예전 그대로) 적지 않는다 — 보충이 한 번 더 한다
  const plain = doneMarks(job._finish, row)
  eq([plain.detail_fill.hash, plain.detail_fill.stamps, plain.benefits_ai.hash], [undefined, undefined, undefined], '부품 없으면 지문 없음')
  eq(Object.keys(plain.detail_fill).some((k) => ['built_description', 'ai_source', 'used'].includes(k)), false, '안쪽 표시는 저장하지 않는다')
  // 저장된 글·원문이 여기서 만든 것과 같으면: 보충의 대상 조건(needsFillSql·classifyNeedSql)이 비교하는 값 그대로
  const done = doneMarks(job._finish, row, { stamps: STAMPS, suggested: true })
  eq(done.detail_fill.stamps, STAMPS, '규칙 지문')
  eq(done.detail_fill.hash, contentHashJs({ description: row.description, source_text: row.source_text, ocr_text: undefined, duty: undefined }), '내용 지문 = 보충과 같은 식')
  ok(Array.isArray(done.detail_fill.line_keys) && done.detail_fill.line_keys.length > 0 && typeof done.detail_fill.kinds === 'object', '참고한 줄 키·번호표')
  eq([done.benefits_ai.model, done.benefits_ai.hash], [CLASSIFY_MODEL(), benefitHash(benefitHashPrefix(CLASSIFY_MODEL(), BENEFIT_CODES), benefitSource(row.source_text, null))], '복리후생 판정 지문 = 등록 뒤 판정과 같은 식')
  // 저장된 글이 다르면(입구·다른 처리가 고침) 상세 지문을 적지 않는다
  eq(doneMarks(job._finish, { ...row, description: row.description + '\nx' }, { stamps: STAMPS, suggested: true }).detail_fill.hash, undefined, '글이 다르면 상세 지문 없음')
  // 제안 기록을 못 남겼거나 저장된 원문이 판정한 원문과 다르면 복리후생 지문을 적지 않는다
  eq(doneMarks(job._finish, row, { stamps: STAMPS, suggested: false }).benefits_ai.hash, undefined, '제안 기록 실패면 복리후생 지문 없음')
  eq(doneMarks(job._finish, { ...row, source_text: row.source_text + ' x' }, { stamps: STAMPS, suggested: true }).benefits_ai.hash, undefined, '원문이 다르면 복리후생 지문 없음')
  // 공개 요청에 실림 + 제안 기록 줄 모양
  const saved: Job[] = []
  const d = { ...db(() => stored(job)), fillStamps: () => STAMPS, saveSuggestions: async (_id: number, rows: Job[]) => { saved.push(...rows) } }
  eq(await publishSaved(7, job, d, { now: NOW }), { published: true }, '공개됨')
  eq([d.calls.publish[0].detail_fill.stamps, typeof d.calls.publish[0].benefits_ai.hash], [STAMPS, 'string'], '공개 요청에 지문이 실린다')
  eq(saved.map((r) => [r.field, r.status, r.role, r.model]), [['shuttle_bus', 'applied_by_rule', null, CLASSIFY_MODEL()]], '제안 기록(켠 칸은 applied_by_rule)')
  eq(benefitSuggestions({ found: [{ code: 'meal_provided', evidence: 'cơm' }], applied: [] }, 'Phục vụ full-time — 8tr\nBếp part-time — 25k'), [{ field: 'meal_provided', evidence: 'cơm', role: 'multi_role', model: CLASSIFY_MODEL(), status: 'suggested' }], '복수직무·안 켠 칸은 suggested')
  const failing = { ...db(() => stored(job)), fillStamps: () => STAMPS, saveSuggestions: async () => { throw new Error('x') } }
  eq(await publishSaved(7, job, failing, { now: NOW }), { published: true }, '제안 기록 실패는 공개를 막지 않는다')
  eq(failing.calls.publish[0].benefits_ai.hash, undefined, '대신 복리후생 지문을 적지 않아 등록 뒤 판정이 한 번 더 한다')
}

// ── 관리자 분류 재사용(대표 2026-12-17): 새 등록도 재판정(detail-fill·ai-classify)과 같은 함수(src/lib/adminPicks.ts)로 관리자 '다음 공고에도' 결정을 쓴다 ──
{
  const odd = SOURCE.split('\n')[0]!   // 단어 규칙이 칸을 못 정하는 줄
  const picks = [
    { job_id: 50, field: 'line_kind', evidence: odd, value: { section: '01', scope: 'common' }, status: 'applied_by_lee', created_at: '2026-12-17T01:00:00Z' },
    { job_id: 50, field: 'shuttle_bus', evidence: 'Có xe đưa đón công nhân', value: { scope: 'common' }, status: 'applied_by_lee', created_at: '2026-12-17T01:00:00Z' },
    { job_id: 51, field: 'fuel', evidence: 'Liên hệ: 0912345678', value: { scope: 'job' }, status: 'suggested', created_at: '2026-12-17T01:00:00Z' },
  ]
  const job = post(), p = parts({ adminPicks: async () => picks })
  eq(await completeBranch(job, p, { now: NOW }), true, '완성됨')
  eq(p.calls.classify.length, 1, '추가 AI 호출 없음(칸·복리후생 1번 그대로)')
  ok(!asked(p.calls.classify[0]).includes(odd), '관리자가 정한 줄은 AI에 묻지 않는다')
  ok(!p.calls.kinds.some((k: Job) => k.example === odd), '관리자 값 줄을 AI 값으로 번호표에 저장하지 않는다')
  const { FILL_HEADINGS } = await import('../src/lib/jobDetailFill.ts')
  const lines = job.description.split('\n'), at = lines.findIndex((l: string) => l.endsWith(odd))
  const heads = Object.entries(FILL_HEADINGS).filter(([, h]) => lines.slice(0, at).some((l: string) => l === h || l.endsWith('] ' + h)))
  eq(heads.length ? heads[heads.length - 1]![0] : null, '01', '관리자 공통 결정 칸(01)에 원문 글자 그대로')
  eq(job._finish.used.kinds[lineKey(odd)], undefined, '규칙 지문(번호표 기록)은 기존 표만 — 관리자 값으로 재처리 고리가 생기지 않음')
  eq(job._finish.admin_reuse, [{ field: 'shuttle_bus', evidence: 'Có xe đưa đón công nhân', from: 50 }], '공통 복리후생만 옮김(이번 공고만 결정은 안 옮김)')
  const saved: Job[] = []
  const d = { ...db(() => stored(job)), fillStamps: () => null, saveSuggestions: async (_id: number, rows: Job[]) => { saved.push(...rows) } }
  await publishSaved(8, job, d, { now: NOW })
  eq(saved.map((r) => [r.field, r.model, r.status, JSON.stringify(r.value)]), [['shuttle_bus', 'lee', 'suggested', '{"scope":"reused","from":50}']], '관리자 몫 기록이 먼저, 같은 근거의 AI 제안은 빼고(관리자 값 우선) — 반영은 lee-benefit-picks(재판정과 같은 길)')
  eq(Object.keys(doneMarks(job._finish, stored(job))).sort(), ['benefits_ai', 'detail_fill'], '옮김 기록은 공고 판정 칸에 따로 저장하지 않음')
  // 관리자 결정을 못 읽으면 관리자 값을 빼고 판정하지 않는다(등록 뒤 보충이 이어서)
  const down = post()
  eq([await completeBranch(down, parts({ adminPicks: async () => { throw new Error('db') } }), { now: NOW }), down._finish_failed], [false, 'admin_picks_unavailable'], '결정 못 읽음')
  // 같은 원문·같은 결정이면 새 등록과 재판정이 같은 상세요강(재판정 detail-fill은 jobId만 다름)
  const { adminLineKinds } = await import('../src/lib/adminPicks.ts')
  eq(adminLineKinds({}, picks as never, null, SOURCE), adminLineKinds({}, picks as never, 777, SOURCE), '새 등록 칸 표 = 재판정 칸 표')
}

console.log('intake-finish: 통과')
