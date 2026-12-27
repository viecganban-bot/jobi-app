// AI 칸·복리후생 판정 실행기(2026-10-25 Lee 결정). job-ocr-check.yml에서 상세요강 만들기(detail-fill) 앞에 실행.
// ① 단어 규칙이 칸을 못 정한 줄(지난 실행의 detail_fill.unclassified) 중 아직 번호표가 없는 줄 → AI가 01~07 중 고름 → detail_line_kinds에 저장
//    (같은 줄은 다음부터 AI 없이 바로 그 칸. Lee가 정한 줄은 AI가 못 바꿈)
// ② 원문이 바뀐 공고 → AI가 복리후생 번호표 고름(근거는 원문 글자 그대로) → job_ai_suggestions에 제안 저장, 검사(원문 근거·부정문·복수직무 식사 제외)를 통과한 칸을 공고에 "있음" 기록
//    (Lee 2026-12-07: 낱말표에 없다는 이유로는 거부하지 않음 — aiClassifyGuard.appliedFlags)
//    (없다고 단정하지 않는다: false로 바꾸지 않음)
// AI 답은 aiClassifyGuard.ts가 검사(목록 밖·준 적 없는 줄·원문에 없는 근거·부정 문장 버림). 필요: SUPABASE_DB_URL, ANTHROPIC_API_KEY
import pg from 'pg'
import { buildPrompt, guardAiResult, lineKey, BENEFIT_CODES, appliedFlags } from '../../src/lib/aiClassifyGuard.ts'
import { applyLeeBenefitPicks } from './lee-benefit-picks.mjs'
import { adminDecidedKeys, adminBenefitReuse, reuseRows, decisionArtifactPicks, DECISION_ARTIFACT_KIND } from '../../src/lib/adminPicks.ts'
import { autoScope, testJobSql } from '../ops/auto-cutoff.mjs'
import { fillRolePay } from './role-pay.mjs'
import { BASELINE_FRAME_JOB_IDS } from '../../src/lib/jobQuyenLoi.ts'
import { askJSON } from './ai-ask.mjs'
import { openLimits } from './ai-limits.mjs'
import { classifyNeedSql, benefitHashPrefix, benefitSource, benefitHash, CLASSIFY_MODEL } from './fill-scope.mjs'

const { SUPABASE_DB_URL, ANTHROPIC_API_KEY } = process.env
// 2026-11-08 Lee "진행": Sonnet→Haiku(PR #546 비교 시험 10/10 같음, 1건 약 $0.009→$0.0015). 모델이 hash에 들어가므로 바꾸면 한 번 다시 판정한다.
const MODEL = CLASSIFY_MODEL()
if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }
if (!ANTHROPIC_API_KEY) { console.log('::warning::ANTHROPIC_API_KEY 없음 — AI 판정 건너뜀'); process.exit(0) }

// AI 부르기는 ai-ask.askJSON 한 곳(회사 이름 확인 read-company-ai와 같은 코드, 2026-11-17)
const ask = (prompt) => askJSON(prompt, { model: MODEL, maxTokens: 3000, apiKey: ANTHROPIC_API_KEY })

const FLAG = { shuttle_bus: 'shuttle_bus', dormitory: 'dormitory', meal_provided: 'meal_provided' }
const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
await client.connect()
// 2026-11-02 Lee: 식비 수당도 식사 혜택으로 확인(lib/mealBenefit.ts). 규칙이 바뀌었으니 기준 시각 이후 공고는 한 번 다시 판정한다.
const HASH_PREFIX = benefitHashPrefix(MODEL, BENEFIT_CODES)   // 식·규칙 판은 fill-scope.mjs 한 곳(받는 곳과 같이 씀, #1503 5-4)
let kinds = 0, benefits = 0, failed = 0, leePicks = 0, reused = 0
const limits = openLimits(client)   // 1회 건수·실패 횟수 상한(대표 2026-12-27)
try {
  // 관리자가 고른 복리후생 반영(#1171 B단계 2차) — R7 때문에 관리자 API는 선택만 기록하고 이 작업(DB 소유자)이 반영한다(lee-benefit-picks.mjs)
  const picked = await applyLeeBenefitPicks(client, { flags: FLAG })
  leePicks = picked.applied; failed += picked.failed
  const known = new Set((await client.query('select line_key from public.detail_line_kinds')).rows.map((r) => r.line_key))
  // 관리자 분류 재사용(대표 2026-12-17, src/lib/adminPicks.ts): 관리자가 정한 줄은 AI에 다시 묻지 않고, 공통으로 정한 복리후생은 재판정하는 공고에 옮겨 단다.
  const adminPicks = (await client.query(`select job_id, field, evidence, value, status, created_at from public.job_ai_suggestions where model = 'lee'`)).rows
    .concat(decisionArtifactPicks((await client.query(`select payload from public.research_artifacts where kind = $1`, [DECISION_ARTIFACT_KIND])).rows))   // 공고 번호 없는 관리자 결정
  const { rows } = await client.query(`
    select id, source_text, ocr_text, description, shuttle_bus, dormitory, meal_provided, benefit_tags,
           coalesce(ocr_check->'detail_fill'->'unclassified', '[]'::jsonb) as unclassified,
           ocr_check->'benefits_ai'->>'hash' as benefits_hash
    from public.local_jobs
    where origin in ('crawler','admin') and coalesce(source_text, '') <> ''
      and ${autoScope()}   -- Lee 2026-11-01: 기존 공고는 건드리지 않는다(2026-11-08 한 번 다시 판정만 예외)
      -- 2026-12-09 구조 정상화: 일할 공고만 DB에서 고른다(새 줄이 있거나 복리후생 판정 지문이 다름). 예전에는 대상 공고 전부를 읽어 와 코드에서 건너뛰었다 — 지문 식은 아래 hash와 같다.
      and ${classifyNeedSql()}
    order by id`, [HASH_PREFIX])
  for (const job of rows) {
    const source = benefitSource(job.source_text, job.ocr_text)
    const hash = benefitHash(HASH_PREFIX, source)
    const decided = adminDecidedKeys(adminPicks, job.id, source)
    const lines = job.unclassified.filter((l) => l && !known.has(lineKey(l)) && !decided.has(lineKey(l)))
    const needBenefits = job.benefits_hash !== hash
    if (!lines.length && !needBenefits) continue
    const limitInput = (left) => `${hash}|${left.map(lineKey).sort().join('|')}`
    if (!(await limits.allow(job.id, 'ai-classify', limitInput(lines)))) continue
    try {
      const g = guardAiResult(await ask(buildPrompt(lines, source)), { lines, source })
      for (const r of g.rejected) console.log(`::warning::#${job.id} AI 답 버림 — ${r}`)
      for (const k of g.kinds) {
        await client.query(
          `insert into public.detail_line_kinds(line_key, section, example, decided_by) values ($1, $2, $3, 'ai')
           on conflict (line_key) do update set section = excluded.section, example = excluded.example, decided_by = 'ai'
           where public.detail_line_kinds.decided_by <> 'lee'`,   // 관리자가 정한 칸은 AI가 덮어쓰지 않는다(DB 트리거 detail_line_kinds_keep_lee와 같은 원칙을 쓰기 문장에서도)
          [lineKey(k.line), k.section, k.line])
        known.add(lineKey(k.line)); kinds++
      }
      // AI가 칸을 정하지 못한 줄은 다음 실행이 또 묻는다 — 같은 줄을 되풀이해 묻는 것도 실패로 센다
      const left = lines.filter((l) => !known.has(lineKey(l)))
      if (left.length) await limits.fail(job.id, 'ai-classify', limitInput(left), 'no_answer')
      if (needBenefits) {
        // 수집 입구 결정(Lee 2026-10-28 ②): AI 판정은 job_ai_suggestions에 제안으로 저장한다.
        // 공고 칸은 AI 판정이 검사(원문 근거·부정문)를 통과한 3개 칸(셔틀·기숙사·식사)만 켜고, 복수직무 식사는 켜지 않는다(낱말표 동의는 요구하지 않음, 2026-12-07).
        // 번호표만 있는 복리후생(benefit_tags)은 제안으로만 남긴다(Lee 선택 시 반영).
        const flags = appliedFlags(g.benefits, job.description)
        const roles = new Set(String(job.description ?? '').split(/\r?\n/).map((l) => (l.match(/^(.+\s+(?:full|part)[ -]?time)\s+—/i) || [])[1]).filter(Boolean))
        for (const b of g.benefits) {
          const applied = flags.includes(b.code)
          await client.query(
            `insert into public.job_ai_suggestions(job_id, field, value, evidence, role, model, status)
             values ($1, $2, 'true'::jsonb, $3, $4, $5, $6)
             on conflict (job_id, field, evidence) do update set model = excluded.model, status = excluded.status, created_at = now()
             where public.job_ai_suggestions.model <> 'lee'`,   // 대표가 고른 줄은 AI가 덮어쓰지 않는다(detail_line_kinds와 같은 원칙)
            [job.id, b.code, b.evidence, roles.size >= 2 ? 'multi_role' : null, MODEL, applied ? 'applied_by_rule' : 'suggested'])
        }
        // 공통으로 정한 관리자 복리후생(같은 표현·원문 근거·부정문·직무별 조건 검사 통과)을 이 공고 몫으로 남긴다 — 반영은 아래 applyLeeBenefitPicks(관리자 선택과 같은 길)
        for (const r of reuseRows(adminBenefitReuse(adminPicks, job.id, source, job.description))) {
          await client.query(
            `insert into public.job_ai_suggestions(job_id, field, value, evidence, role, model, status)
             values ($1, $2, $3::jsonb, $4, null, 'lee', 'suggested')
             on conflict (job_id, field, evidence) do update set value = excluded.value, model = 'lee', status = 'suggested', created_at = now()
             where public.job_ai_suggestions.model <> 'lee'`,   // 이 공고에서 관리자가 이미 정하거나 해제한 줄은 그대로
            [job.id, r.field, JSON.stringify(r.value), r.evidence])
          reused++
        }
        // AI 복리후생 판정 칸과 판정 기록을 한 문장으로 — 판정 칸 쓰기 입구(#1171 B단계)
        await client.query('select public.job_judgment_write($1, $2::jsonb)', [job.id, JSON.stringify({
          ...Object.fromEntries(flags.map((c) => [FLAG[c], true])),
          merge: { benefits_ai: { hash, model: MODEL, found: g.benefits, applied: flags, checked_at: new Date().toISOString() } } })])
        benefits += g.benefits.length
      }
      console.log(`#${job.id} 칸 ${g.kinds.length}줄 · 복리후생 ${needBenefits ? g.benefits.map((b) => b.code).join(',') || '없음' : '(그대로)'}`)
    } catch (e) {
      failed++
      await limits.fail(job.id, 'ai-classify', limitInput(lines), e)
      console.log(`::warning::#${job.id} AI 판정 실패: ${String(e.message).slice(0, 300)}`)
    }
  }
  if (reused) { const again = await applyLeeBenefitPicks(client, { flags: FLAG }); leePicks += again.applied; failed += again.failed }
  // 직무별 급여(대표 2026-12-26, role-pay.mjs): 급여 칸이 'Theo vị trí' 문구뿐인 공고의 직무·급여 짝을 급여 메모 칸에 — 상세 상단이 읽는다. 저장 없는 시험(#1876)에서 원문과 대조 완료.
  failed += (await fillRolePay(client, { write: true, limits, skipIds: [...BASELINE_FRAME_JOB_IDS].map((x) => Number(String(x).replace(/^sb-/, ''))), notTest: `not (${testJobSql()})` })).failed
} finally {
  await client.end()
}
limits.report('칸·복리후생·직무별 급여')
console.log(`::notice::AI 판정 완료: 줄 칸 ${kinds} · 복리후생 ${benefits} · 관리자 선택 반영 ${leePicks}(공통 선택 옮김 ${reused}) · 실패 ${failed}`)
