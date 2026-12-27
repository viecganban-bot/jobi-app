// 받는 곳의 '저장 전 완성'과 '저장 뒤 검사·공개'(작업 그룹 #1503 5-1, 대표 2026-12-11 "저장 즉시 공개 허용 — 안전 트리거 유지").
// 지금까지 등록 뒤 GitHub Actions(job-ocr-check)가 차례로 하던 일을 같은 부품으로 요청 안에서 한다 — 새 판정 규칙은 없다:
//   포스터 글자(ai-reader) → 급여·근무시간(read-pay-time-ai, 쓰기 정책 salary-fill) → 상세요강(jobDescriptionBuild) → 칸·복리후생(aiClassifyGuard)
//   → 포스터 대조(ocr-compare) → [저장] → 위치 원본 쓰기·중복 판정(위치 확인 서버와 같은 함수) → 검사표(jobInspect) → 공개 요청(DB 함수 job_intake_publish)
// 공개 여부는 여기서 정하지 않는다: 검사표가 통과한 공고만 DB 함수에 요청하고, DB의 기존 공개 트리거(게이트·R4·R7·R8·직업분류·중복 보류)가 그대로 막는다.
// 여기서 못 끝낸 공고(AI를 못 부름·검사 실패·읽은 뒤 바뀜)는 비공개로 저장된 채 기존 처리(job-ocr-check)가 이어받는다 — 공개를 서두르려고 검사를 건너뛰지 않는다.
// 이 파일은 DB·AI를 직접 부르지 않는다(부품은 intake-runtime.mjs가 꽂는다 — 시험은 가짜 부품으로).
import { createHash } from 'node:crypto'
import { compareIndependent, compareWithOcr, posterFields } from '../../scripts/ocr/ocr-compare.mjs'
import { planSalaryAmounts, planSalaryFill } from '../../scripts/ocr/salary-fill.mjs'
import { buildDescriptionFromSources, UNSPECIFIED_DUTIES_NOTICE } from '../../src/lib/jobDescriptionBuild.ts'
import { MULTI_ROLE_SALARY } from '../../src/lib/salaryReader.ts'
import { rolePayNote } from '../../scripts/ocr/role-pay.mjs'
import { keepSourceTag } from '../../src/lib/sourceTag.ts'
import { appliedFlags, BENEFIT_CODES, buildPrompt, guardAiResult, lineKey } from '../../src/lib/aiClassifyGuard.ts'
import { adminBenefitReuse, adminLineKinds, reuseRows, strictLine } from '../../src/lib/adminPicks.ts'
import { benefitHash, benefitHashPrefix, benefitSource, CLASSIFY_MODEL, contentHashJs, kindStamp } from '../../scripts/ocr/fill-scope.mjs'
import { INFO_ONLY, inspectDiagnosis, inspectJob, publishDecision } from '../../src/lib/jobInspect.ts'
import { inspectInput } from '../../src/lib/jobInspectInput.ts'

const str = (v) => (v == null ? '' : String(v))
const blank = (v) => str(v).trim() === ''
// 포스터 대조 기록의 판독자·대조 판 이름 — 등록 뒤 대조(scripts/ocr/ocr-check.mjs)가 쓰는 값과 같아야 그 단계가 '이미 대조함'으로 본다.
export const OCR_READER = 'ai-v1'
export const OCR_COMPARE_VERSION = 'source-aware-v3'
// 검사 기록의 판 이름. 검사표 실행기의 판(inspect-v1:…)과 달라서, 그 실행기가 다음 실행에 같은 공고를 한 번 다시 검사해 자기 판으로 기록한다(화면 대조 포함 — 공개는 유지).
export const INSPECT_VERSION = 'intake-v1'

/** 영구로 없어진 사진(만료·삭제 — 우리 저장소가 아닌 주소의 403·404·410, scripts/ocr/ocr-check-write.mjs imageFetchPermanent)을 읽은 결과.
 *  못 읽음(null — 일시 오류, 다음에 다시)과 다르다: 등록 뒤 대조(ocr-check.mjs)처럼 그 사진만 건너뛰고 대조 기록에 장수(unavailable_images)를 남긴다. */
export const IMAGE_GONE = Object.freeze({ gone: true })
export const isGoneImage = (v) => v != null && typeof v === 'object' && v.gone === true

/** 저장 전 완성: 지점 공고 하나(branch)의 급여·근무시간·상세요강·복리후생 칸을 채우고, 저장 뒤 쓸 기록(branch._finish)을 만든다.
 *  하나라도 지금 못 하면(AI·사진 읽기 실패) 칸을 바꾸지 않고 사유만 남긴다(branch._finish_failed) — 등록은 그대로 하고 공개만 기존 처리에 넘긴다.
 *  parts: readImage(url) → 글자 | null(못 읽음) · checkImage(url) → 같은 사진을 따로 다시 읽은 글자(독립 판독) · readPayTime(원문, 포스터 글자) · classify(지시문) · lineKinds() → {줄 키: {section, by}} · saveLineKinds([{line_key, section, example}])
 *         · adminPicks() → 관리자 결정 기록(job_ai_suggestions model 'lee', 대표 2026-12-17 관리자 분류 재사용 — src/lib/adminPicks.ts, 재판정과 같은 함수) */
export async function completeBranch(branch, parts, { imageUrls = [], now = () => new Date().toISOString() } = {}) {
  delete branch._finish
  delete branch._finish_failed
  const stop = (reason) => { branch._finish_failed = reason; return false }
  const source = str(branch.source_text)
  if (blank(source)) return stop('no_source_text')

  // ① 포스터 글자(사진마다) — 하나라도 못 읽으면(일시 오류) 대조를 할 수 없다. 영구로 없어진 사진은 건너뛴다(등록 뒤 대조와 같음 — 공개를 막지 않음).
  //  사진만 있는 글은 원문이 이미 앞 판독의 글자라, 그 판독을 다시 쓰지 않고 따로 새로 읽는다(checkImage) — 대조가 같은 판독끼리가 되지 않게(대표 2026-12-23).
  const fromPoster = branch._source_from_poster === true
  const readAgain = (url) => (parts.checkImage ?? parts.readImage)(url)
  const reads = await Promise.all(imageUrls.map((url) => (fromPoster ? readAgain(url) : parts.readImage(url))))
  if (reads.some((t) => t == null)) return stop('poster_read_failed')
  const gone = reads.filter(isGoneImage).length
  const poster = reads.filter((t) => !isGoneImage(t)).map(str).join('\n')

  // ② 급여·근무시간: AI가 원문 전체를 읽는다(원문 먼저, 원문에 없는 칸만 포스터 글자 — read-pay-time-ai). 수집 공고 쓰기 정책은 salary-fill 'refresh'와 같다.
  let pay
  try { pay = await parts.readPayTime(source, poster) } catch { return stop('pay_time_ai_unavailable') }
  const next = { ...branch }
  const sal = planSalaryFill({ source_text: source, salary: next.salary, origin: 'crawler' }, poster, 'refresh', () => pay.salary ?? null)
  if (sal) { next.salary = sal.salary; next.salary_period = sal.period }
  const amounts = planSalaryAmounts(next.salary)
  for (const [k, v] of Object.entries(amounts ?? {})) if (v != null) next[k] = v
  // 직무마다 급여가 다르면 직무와 급여의 짝을 급여 메모 칸에(상세 상단 표시, 대표 2026-12-26). 못 읽어도 등록·공개는 막지 않는다 — 등록 뒤 판정(ai-classify → role-pay)이 다시 읽는다.
  if (next.salary === MULTI_ROLE_SALARY && blank(next.salary_note) && parts.readRolePay) {
    try { const { items } = await parts.readRolePay(source); if (items.length) next.salary_note = rolePayNote(items) } catch { /* 다음 판정에서 */ }
  }
  const work = pay.work ?? {}
  if (blank(next.hours) && work.hours) next.hours = work.hours
  if (!next.shift_type && work.shiftType) next.shift_type = work.shiftType
  if (next.shift_type === 'rotating' && !next.rotating_shifts && work.shiftType === 'rotating' && work.rotatingShifts) next.rotating_shifts = Number(work.rotatingShifts)

  if (pay.initial) branch._reads = { ...branch._reads, payTime: {
    initial: pay.initial, processed: { salary: next.salary, hours: next.hours, shift: next.shift_type, reason: pay.reason },
  } }

  // ③ 상세요강: 원문에서 다시 만든다(detail-fill.mjs의 원문 있는 공고와 같은 입력). 업종 한 줄(duty)은 등록 뒤 업종 판정이 정하므로 여기서는 없다.
  const current = str(branch.description)
  const kinds = { ...(await parts.lineKinds()) }
  // 관리자가 '다음 공고에도'로 정한 칸·복리후생(표현이 글자 그대로 같을 때만). 못 읽으면 관리자 결정을 빼고 판정하지 않는다 — 등록 뒤 보충이 이어서 한다.
  let picks
  try { picks = parts.adminPicks ? await parts.adminPicks() : [] } catch { return stop('admin_picks_unavailable') }
  const rawSource = [source, poster].filter((x) => !blank(x)).join('\n')
  const addresses = [next.location, ...(Array.isArray(next.work_locations) ? next.work_locations : []).map((w) => w?.raw_address)]
  const sources = [{ name: 'source_text', text: source }, { name: 'ocr_text', text: poster || null }]
  const build = () => buildDescriptionFromSources(sources, {
    title: next.title, company: next.company, contactName: next.contact_name, salary: next.salary,
    dutiesUnspecified: current.split(/\r?\n/).some((line) => line.trim() === UNSPECIFIED_DUTIES_NOTICE),
    values: [next.age_requirement, next.gender_requirement, next.education, next.preference, next.num_hires, next.language_requirement, next.required_documents],
    valueGroups: [[next.hours, next.work_days]], lineKinds: adminLineKinds(kinds, picks, null, rawSource), phones: [next.employer_phone, next.contact_zalo], addresses })
  let built = build()

  // ④ 칸을 못 정한 줄·복리후생: AI 한 번(ai-classify.mjs와 같은 지시문·같은 검사). 새로 정한 칸은 번호표에 저장하고 상세요강을 다시 만든다.
  const fresh = built.unclassified.map((u) => u.line).filter((line) => line && !kinds[lineKey(line)])
  const aiSource = rawSource
  let guarded
  try { guarded = guardAiResult(await parts.classify(buildPrompt(fresh, aiSource)), { lines: fresh, source: aiSource }) } catch { return stop('classify_ai_unavailable') }
  if (guarded.kinds.length) {
    try { await parts.saveLineKinds(guarded.kinds.map((k) => ({ line_key: lineKey(k.line), section: k.section, example: k.line }))) } catch { return stop('line_kinds_store_failed') }
    for (const k of guarded.kinds) kinds[lineKey(k.line)] = { section: k.section, by: 'ai' }
    built = build()
  }
  if (!blank(built.description)) next.description = keepSourceTag(current, built.description)
  const flags = appliedFlags(guarded.benefits, next.description)
  for (const code of flags) next[code] = true

  // ⑤ 포스터 대조(R7): 최종 값이 포스터 글자·원문과 맞는가. 지문(images_hash·compared_hash)은 DB가 계산한다.
  //  원문에 없고 사진에만 있는 값이 있으면 그 값을 뽑은 판독이 아니라 따로 다시 읽은 글자와 맞춰 본다(compareIndependent).
  const facts = { ...next, source_text: source, origin: 'crawler' }
  //  사진에도 없는 값(첫 대조에서 이미 불일치)은 사진에서 온 값이 아니고, 그때는 다시 읽어도 답이 같아 더 읽지 않는다.
  const first = imageUrls.length ? compareWithOcr(facts, poster) : null
  const absent = new Set((first?.mismatches ?? []).map((m) => m.field))
  const fields = first ? posterFields(fromPoster ? { ...facts, source_text: '' } : facts).filter((f) => !absent.has(f)) : []
  let check = null
  if (fields.length && !fromPoster && first.status === 'ok') {
    const again = await Promise.all(imageUrls.map(readAgain))
    if (again.some((t) => t == null)) return stop('poster_read_failed')
    check = again.filter((t) => !isGoneImage(t)).map(str).join('\n')
  }
  const compared = imageUrls.length ? compareIndependent(facts, { read: poster, check, fromPoster }) : null
  // 사진에서 온 칸의 출처 — 등록 원본 기록에 남는다(intake-store buildPayload _poster_source)
  if (fields.length) next._poster_fields = fields

  Object.assign(branch, next)
  branch._finish = {
    original_description: next.description !== current ? current : null,
    ocr: compared ? { text: poster, check: { status: compared.status, reader: OCR_READER, compare_version: OCR_COMPARE_VERSION, checked_at: now(), ...(gone ? { unavailable_images: gone } : {}), mismatches: compared.mismatches } } : null,
    detail_fill: { mode: 'rebuild', by: 'intake', checked_at: now(), unclassified: built.unclassified.map((u) => u.line), still_missing: [],
      dropped: built.dropped.map(({ line, reason }) => ({ line, reason })), annotations: built.annotations },
    benefits_ai: { by: 'intake', found: guarded.benefits, applied: flags, checked_at: now() },
    // 공통 관리자 복리후생을 이 공고 몫으로(저장하지 않음 — 저장 뒤 기록 줄로 남기고 반영은 관리자 선택 반영 lee-benefit-picks가 한다, 재판정과 같은 길)
    admin_reuse: adminBenefitReuse(picks, null, aiSource, next.description),
    // 아래 셋은 저장하지 않는다 — 저장 뒤 '등록 뒤 보충이 다시 하지 않아도 됨' 지문을 만들 때만 쓴다(publishSaved, #1503 5-4)
    built_description: next.description, ai_source: aiSource,
    used: kindStamp([...built.lines, ...built.dropped, ...built.unclassified].map((x) => lineKey(x.line)), kinds),
  }
  return true
}

/** 복리후생 제안 기록 줄(등록 뒤 판정 ai-classify.mjs가 남기는 것과 같은 모양): 켠 칸은 applied_by_rule, 나머지는 suggested, 복수직무 글은 multi_role 표시. */
export function benefitSuggestions(benefitsAi, description) {
  const roles = new Set(str(description).split(/\r?\n/).map((l) => (l.match(/^(.+\s+(?:full|part)[ -]?time)\s+—/i) || [])[1]).filter(Boolean))
  return (benefitsAi?.found ?? []).map((b) => ({ field: b.code, evidence: b.evidence, role: roles.size >= 2 ? 'multi_role' : null,
    model: CLASSIFY_MODEL(), status: (benefitsAi.applied ?? []).includes(b.code) ? 'applied_by_rule' : 'suggested' }))
}

/** 저장 뒤 남길 기록 줄: 관리자 공통 선택을 옮긴 줄(model 'lee')이 먼저, 같은 번호표·근거의 AI 제안은 뺀다(관리자 값 우선). */
export function suggestionRows(fin) {
  const lee = reuseRows(fin.admin_reuse ?? [])
  return [...lee, ...benefitSuggestions(fin.benefits_ai, fin.built_description).filter((r) => !lee.some((l) => l.field === r.field && strictLine(l.evidence) === strictLine(r.evidence)))]
}

/** 공개 요청에 실을 상세 채우기·복리후생 기록. 저장된 줄(row)이 여기서 만든 것과 같을 때만 등록 뒤 보충의 지문(내용 지문·규칙 지문·줄 번호표 / 복리후생 판정 지문)을 붙인다.
 *  식은 scripts/ocr/fill-scope.mjs 한 곳(needsFillSql·classifyNeedSql이 비교하는 값). 포스터 글자는 이 요청이 DB 함수로 같이 쓰는 값이다. */
export function doneMarks(fin, row, { stamps = null, suggested = false } = {}) {
  const { built_description, ai_source, used, admin_reuse, ...rest } = fin
  const ocrText = rest.ocr ? rest.ocr.text : row.ocr_text
  const detail_fill = stamps && str(row.description) === str(built_description)
    ? { ...rest.detail_fill, stamps, ...used, hash: contentHashJs({ description: row.description, source_text: row.source_text, ocr_text: ocrText, duty: row.ocr_check?.business_type?.duty }) }
    : rest.detail_fill
  const model = CLASSIFY_MODEL()
  const benefits_ai = suggested && benefitSource(row.source_text, ocrText) === ai_source
    ? { ...rest.benefits_ai, model, hash: benefitHash(benefitHashPrefix(model, BENEFIT_CODES), ai_source) }
    : rest.benefits_ai
  return { detail_fill, benefits_ai }
}


/** 저장 뒤: 위치 원본 쓰기·중복 판정 → 저장된 줄을 다시 읽어 검사표 → 통과하면 DB 함수(job_intake_publish)에 공개 요청.
 *  돌려줌: { published: true } 또는 { published: false, reason, … } — 공개 못 한 공고는 비공개로 남아 기존 처리가 이어받는다.
 *  parts: settleLocation(id) · readRow(id) → 공고 줄(+addresses·pin·unlocated_reason·image_count) | null · publish(id, 묶음) → DB 함수 답 · backup(id, 원래 글) */
export async function publishSaved(id, branch, parts, { now = () => new Date().toISOString() } = {}) {
  const fin = branch._finish
  if (!fin) return { published: false, reason: str(branch._finish_failed) || 'not_completed' }
  if (fin.original_description != null) await Promise.resolve(parts.backup(id, fin.original_description)).catch(() => undefined)   // 되돌릴 수 있게 원래 글 보관(실패해도 원문 전체는 source_text에 있다)
  await parts.settleLocation(id)
  // 등록 뒤 보충(job-ocr-check)이 같은 공고를 다시 판독하지 않게, 그 단계들이 '이미 했다'고 알아보는 지문을 같이 남긴다(#1503 5-4).
  // 지문은 실제로 같은 일을 했을 때만 적는다: 저장된 글·원문이 여기서 만든 것과 같고(doneMarks), 복리후생 제안 기록까지 남겼을 때만. 아니면 적지 않아 보충이 한 번 더 한다.
  const stamps = await Promise.resolve(parts.fillStamps?.()).catch(() => null)
  const suggested = fin.ai_source != null && parts.saveSuggestions
    ? await Promise.resolve(parts.saveSuggestions(id, suggestionRows(fin))).then(() => true, () => false) : false
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await parts.readRow(id)
    if (!row) return { published: false, reason: 'missing' }
    // 아직 저장 전인 기록(포스터 대조·못 정한 줄)은 지금 쓰려는 값으로 본다 — DB 함수가 같은 값을 같은 문장에서 쓴다
    const checked = inspectJob(inspectInput({ ...row, ocr_status: fin.ocr?.check.status ?? row.ocr_status, unclassified: fin.detail_fill.unclassified, still_missing: fin.detail_fill.still_missing }))
    const decided = publishDecision(checked, { active: false, admin_hidden: row.admin_hidden, hold: true, application_deadline: row.application_deadline })
    // 사유 기록: 공개를 막은 항목(blocking)과 막지 않은 참고 항목(reference)을 코드로만(원문 글자 없음) — 판정과 같은 한 곳(jobInspect.blocksPublish)
    const blocked = !decided.publishable ? { reason: 'inspect_failed', ...inspectDiagnosis(checked) } : !decided.active ? { reason: 'closed' } : null
    const items = checked.items.map((i) => (i.key === 'public' ? { key: i.key, label: i.label, ok: true } : i))
    const result = { ok: items.every((i) => i.ok || INFO_ONLY.includes(i.key)), items }
    const inspect = { version: INSPECT_VERSION, hash: createHash('md5').update(INSPECT_VERSION + JSON.stringify(result)).digest('hex'),
      required_fields_enforced: true, publishable: !blocked, ok: result.ok, checked_at: now(), items,
      screen_after: true }   // 화면 대조는 공개 뒤 감사(#1503 5-2) — 이 표시가 있는 공개 공고를 등록 뒤 보충의 화면 대조가 공개 화면으로 읽는다(screen-collect SCREEN_AFTER_PUBLISH)
    // 공개하지 못해도(검사 실패·마감) 같은 요청을 보낸다 — DB 함수는 공개·검사 기록 없이 이미 읽은 기록(포스터 글자·대조·상세 채우기·복리후생)만 남겨,
    // 등록 뒤 보충이 같은 사진·원문을 AI로 다시 읽지 않게 한다(2026-12-14, 20261214130000). 기록 실패는 공개 결과를 바꾸지 않는다.
    const out = await Promise.resolve().then(() => parts.publish(id, { expect_updated_at: row.updated_at ?? null, inspect, ...(fin.ocr ? { ocr: fin.ocr } : {}), ...doneMarks(fin, row, { stamps, suggested }) }))
      .catch((e) => { if (blocked) return null; throw e })
    if (blocked) return { published: false, ...blocked, ...(out?.recorded ? { recorded: true } : {}) }
    // 공개 조회 확인(#1503 4-5b): 공개 직후 비로그인 공개 조회(앱이 공고 목록을 받는 것과 같은 표·같은 권한)에 이 공고가 나오는지 한 번 본다 — 결과는 시각 기록에만 쓰고 공개를 뒤집지 않는다
    if (out?.published === true) {
      const listed = parts.listed ? await Promise.resolve(parts.listed(id)).catch(() => null) : null
      return { published: true, ...(listed == null ? {} : { listed }) }
    }
    if (out?.reason !== 'changed') return { published: false, reason: str(out?.reason) || 'publish_failed', ...(out?.gate ? { gate: str(out.gate) } : {}), ...(out?.duplicate ? { duplicate: str(out.duplicate) } : {}), ...(out?.recorded ? { recorded: true } : {}) }
    // 읽은 뒤 바뀜(위치 확인 서버의 로고 찾기·중복 판정이 같은 줄을 고침) — 새 내용으로 한 번만 다시 검사한다
  }
  return { published: false, reason: 'changed' }
}
