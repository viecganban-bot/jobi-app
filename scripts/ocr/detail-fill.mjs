// 상세요강 빠진 줄 자동 보충 실행기(2026-10-20 Lee 결정). GitHub Actions(job-ocr-check.yml)에서 OCR 대조 바로 뒤에 실행.
// 원문(source_text) + AI 판독 포스터 글자(ocr_text, reader=ai-v1만)에 있는데 공고 글(description)에 없는 줄을
// 원문 글자 그대로 맞는 칸에 붙인다. 공개를 막지 않는다. 칸을 못 정한 줄은 07에 넣고 ocr_check.detail_fill.unclassified에 남긴다
// → 매일 예약 점검이 Lee에게 알리고, Lee가 칸을 정하면 KIND_RULES에 새 규정으로 추가한 뒤 이 실행기가 다시 옮긴다.
// 필요 환경변수: SUPABASE_DB_URL
import pg from 'pg'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fillMissingLines, KIND_RULES } from '../../src/lib/jobDetailFill.ts'
import { buildDescriptionFromSources, UNSPECIFIED_DUTIES_NOTICE } from '../../src/lib/jobDescriptionBuild.ts'
import { fillSalary } from './salary-fill.mjs'
import { fillStamps, needsFillSql, contentHashSql, contentHashJs, fillStages, kindStamp, intakeAskedSql } from './fill-scope.mjs'
import { lineKey } from '../../src/lib/aiClassifyGuard.ts'
import { adminLineKinds, decisionArtifactPicks, DECISION_ARTIFACT_KIND } from '../../src/lib/adminPicks.ts'   // @admin-picks 관리자 칸 결정(대표 2026-12-17 관리자 분류 재사용) — 이 표시 줄들은 규칙 지문 밖(fill-scope executorRules)
import { fillUrgent } from './urgent-fill.mjs'
import { openLimits } from './ai-limits.mjs'   // @run-limit 1회 건수·실패 횟수 상한(대표 2026-12-27) — 이 표시 줄들은 규칙 지문 밖(fill-scope ruleSource)
import { readWorkTime } from '../../src/lib/jobDescriptionExtract.ts'
import { readWorkDaysByAi } from './read-workdays-ai.mjs'
import { aiSalaryReader, readPayTimeOnce } from './read-pay-time-ai.mjs'
import { readSalary } from '../../src/lib/salaryReader.ts'
import { autoScope, ALL_JOBS, testJobSql } from '../ops/auto-cutoff.mjs'
import { keepSourceTag } from '../../src/lib/sourceTag.ts'

const { SUPABASE_DB_URL } = process.env
if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }
// 다시 처리할 공고 고르기는 fill-scope.mjs(Lee 2026-12-09 구조 정상화): 처음 / 내용 바뀜 / 기능별 규칙 지문 바뀜 / 자기 줄의 칸 번호표 바뀜.
// 예전에는 번호표 전체가 FILL_VERSION에 들어 줄 하나만 늘어도 모든 공고를 다시 만들었다(실측 54~57건). 이 실행기 자신과 급여 규칙은 지문(stamps)에 계속 들어 있다(2026-10-25 #4879).
const BACKUP_REASON = 'rebuild-from-source-20261025'

const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
await client.connect()
// 저장된 줄 번호표(AI·Lee가 정한 칸)
const kindRows = await client.query('select line_key, section, decided_by from public.detail_line_kinds order by line_key').then((r) => r.rows, () => [])
const LINE_KINDS = Object.fromEntries(kindRows.map((r) => [r.line_key, { section: r.section, by: r.decided_by }]))
const ADMIN_AT = new Date().toISOString()   // @admin-picks 읽기 전 시각을 기록 — 이 뒤에 생긴 결정은 다음 실행이 그 공고만 다시 만든다(fill-scope adminPickChangedSql)
const ADMIN_PICKS = (await client.query(`select job_id, field, evidence, value, status, created_at from public.job_ai_suggestions where model = 'lee' and field = 'line_kind'`)).rows   // @admin-picks 못 읽으면 실행 실패(관리자 결정을 빼고 만들지 않음)
  .concat(decisionArtifactPicks((await client.query(`select payload from public.research_artifacts where kind = $1`, [DECISION_ARTIFACT_KIND])).rows))   // @admin-picks 공고 번호 없는 관리자 결정(그 공고가 다음에 판정될 때만 쓰임)
const STAMPS = fillStamps(KIND_RULES, readFileSync(new URL(import.meta.url), 'utf8'))
let changed = 0, same = 0, failed = 0
const limits = openLimits(client)   // @run-limit
const limitInput = (job) => `${job.content_now}|${JSON.stringify(STAMPS)}`   // @run-limit 내용이나 규칙이 바뀌면 실패 횟수를 처음부터 센다
// 근무일 AI 읽기: 같은 원문(지점 형제 공고)은 한 실행 안에서 한 번만 부른다. 열쇠가 없거나 AI 오류면 빈칸 그대로(없음으로 단정하지 않음).
const daysRead = new Map()
let daysAsked = 0, daysReused = 0, daysFailed = 0
async function readWorkDaysOnce(job) {
  if (!process.env.ANTHROPIC_API_KEY) return null
  if (job.test_job) return null   // 명확히 식별된 시험 공고(auto-cutoff.testJobSql)는 AI를 부르지 않는다(대표 2026-12-10, 실제 공고 처리와 분리)
  const text = [job.source_text, job.ocr_text].filter((x) => String(x ?? '').trim()).join('\n')
  if (!text.trim()) return null
  const key = createHash('md5').update(text).digest('hex')
  if (job.intake_days === key) { daysReused++; return null }   // 받는 곳이 저장 전에 같은 글로 물어 '근무일 없음'이었다(fill-scope intakeAskedSql)
  if (daysRead.has(key)) { daysReused++; return daysRead.get(key) }
  let got = null
  try { daysAsked++; got = (await readWorkDaysByAi({ text })).work_days || null } catch (e) { daysFailed++; console.log(`#${job.id} 근무일 AI 읽기 못 함: ${String(e?.message ?? '').slice(0, 60)}`) }
  daysRead.set(key, got)
  return got
}
try {
  const { rows } = await client.query(`
    select j.id, j.origin, j.title, j.company, j.contact_name, j.salary, j.salary_period, j.salary_min, j.salary_max, j.salary_currency, j.salary_negotiable, j.urgent, j.age_requirement, j.gender_requirement, j.education, j.preference, j.num_hires, j.language_requirement, j.required_documents, j.hours, j.work_days, j.shift_type, j.rotating_shifts, j.employer_phone, j.contact_zalo, j.location, j.description, j.source_text, j.images, j.ocr_check->'detail_fill'->>'block' as prev_block, j.ocr_check->'business_type'->>'duty' as duty_line, j.ocr_text as raw_ocr_text, j.ocr_check->'detail_fill' as detail_fill, ${contentHashSql('j')} as content_now,
           case when j.ocr_check->>'reader' = 'ai-v1' then j.ocr_text end as ocr_text,
           coalesce((select array_agg(w.raw_address) from public.job_work_locations w where w.job_id = j.id), '{}') as addresses,
           ${testJobSql('j')} as test_job, ${intakeAskedSql('j', 'work_days')} as intake_days
    from public.local_jobs j
    -- 시험 공고(관리자 줄 고르기 E2E)도 상세요강 다시 만들기는 한다 — 그 시험이 이 단계를 확인한다. AI 호출(근무일)만 뺀다(readWorkDaysOnce).
    where j.origin in ('crawler','admin') and ${autoScope('j', { testJobs: true })}   -- Lee 2026-11-01: 기존 공고는 건드리지 않는다(수동 all_jobs 한 번 정리만 예외, auto-cutoff.mjs)
      -- 사진 공고는 OCR 기록 뒤에 채운다. 기존 공고 한 번 정리(all_jobs)는 OCR을 다시 하지 않으므로 원문 글이 있으면 원문으로 다시 만든다(Codex #719).
      and (jsonb_typeof(j.images) is distinct from 'array' or jsonb_array_length(j.images) = 0 or j.ocr_check->>'status' is not null${ALL_JOBS ? " or coalesce(j.source_text, '') <> ''" : ''})
      and ${needsFillSql('j', STAMPS)}
    order by j.id limit 500`)
  console.log(`보충 검사 대상 ${rows.length}건`)
  for (const job of rows) {
    try {
      // 급여 읽는 곳 하나(readSalary, 2026-11-01). 수집 공고(기준 시각 이후)의 급여 칸은 이 함수만 쓰므로 규칙이 바뀌면 다시 읽어 맞춘다.
      // 관리자·Lee 등록 공고는 사람이 쓴 값이라 비어 있을 때만 채운다. 계산·추정 없음.
      const stages = fillStages(job.detail_fill, job.content_now, STAMPS)   // 단계별로 다시 할 이유가 있을 때만(번호표만 바뀐 공고는 상세요강 만들기만)
      if (!job.test_job && (stages.salary || stages.hours) && !(await limits.allow(job.id, 'detail-fill', limitInput(job)))) continue   // @run-limit AI를 부르는 공고만(시험 공고·번호표만 바뀐 공고는 그대로)
      // 급여·근무시간은 AI가 원문 전체를 읽는다(Lee 2026-12-10, read-pay-time-ai — 한 번 불러 두 칸이 나눠 씀, 원문 글자 그대로만 인정). 명확히 식별된 시험 공고는 AI를 부르지 않고 규칙 그대로(대표 2026-12-10).
      //  AI 오류는 그 공고만 실패(아래 catch)로 두고 칸을 바꾸지 않는다 — 다음 실행에 다시(없음으로 단정하지 않음).
      const filled = stages.salary ? await fillSalary(client, job, job.ocr_text, 'refresh', job.test_job ? readSalary : aiSalaryReader()) : null   // 급여 확정·저장은 salary-fill 한 곳(R2 #753): 수집 공고는 읽는 기준이 바뀌면 다시 읽고, 사람이 쓴 값은 빈칸만
      if (filled) { console.log(`#${job.id} 급여 칸(원문): ${job.salary || '(빈칸)'} → ${filled.salary}`); job.salary = filled.salary }
      if (stages.urgent && await fillUrgent(client, job)) { console.log(`#${job.id} 급구 표시(원문 "tuyển gấp")`); job.urgent = true }   // 수집 때 판정 못 받은 급구 보완(false→true만, urgent-fill.mjs)
      // 근무시간·교대(#622): 원문에 있으면 빈칸만 채운다(사람이 쓴 값·이미 있는 값은 그대로). 읽는 곳 하나 readWorkTime.
      // 원문 글이 먼저, 원문에 시간이 없을 때만 포스터 글자(급여 읽기와 같은 순서, 상세 ④ "원문 있으면 포스터 글자 안 넣음").
      //  2026-11-12 sb-5157: 원문·포스터를 함께 읽어 같은 교대가 표기만 달리 두 번(06h30 – 14h30 / 6h30 - 14h30) 들어갔다.
      //  예전에 이 함수가 원문+포스터로 채운 값(사람이 쓴 값 아님)은 새 값으로 바꾼다.
      if (stages.hours) {
        const fromPost = readWorkTime(job.source_text)
        const both = readWorkTime(job.source_text, job.ocr_text)
        // 근무시간·교대는 AI가 읽는다(Lee 2026-12-10, 급여와 같은 한 번의 읽기 — 원문 먼저, 원문에 없는 칸만 포스터 글자). 명확히 식별된 시험 공고만 AI 없이 규칙. AI 오류면 이번엔 칸을 바꾸지 않는다(규칙 값으로 대신 채우지 않음).
        //  규칙 읽기(both)는 '예전에 이 함수가 써 둔 값인지'를 가리는 데만 쓴다(사람이 쓴 값 보호, 아래 oldMachine).
        let wt = null
        if (job.test_job) wt = { hours: fromPost.hours ?? both.hours, shiftType: fromPost.shiftType ?? both.shiftType, rotatingShifts: fromPost.rotatingShifts ?? both.rotatingShifts }
        else { try { wt = (await readPayTimeOnce(job)).work } catch (e) { console.log(`#${job.id} 근무시간 AI 읽기 못 함: ${String(e?.message ?? '').slice(0, 60)} — 칸 그대로, 다음 실행에 다시`) } }
        wt ??= {}
        const now = String(job.hours ?? '').trim()
        const oldMachine = now && now === (both.hours ?? '') && now !== (wt.hours ?? now)
        const hours = (!now || oldMachine) && wt.hours ? wt.hours : null
        const shift = !job.shift_type && wt.shiftType ? wt.shiftType : null
        // 교대 수는 교대 유형과 따로 빈칸만(이미 rotating인데 수가 비었을 때도, Codex #628)
        const rotatingNow = (shift ?? job.shift_type) === 'rotating'
        const count = rotatingNow && !job.rotating_shifts && wt.shiftType === 'rotating' && wt.rotatingShifts ? wt.rotatingShifts : null
        // 근무일(2026-12-10): 등록 입구와 같은 AI 읽기(read-workdays-ai) — 원문 전체의 문맥을 읽고 원문 글자 그대로만 인정, 빈칸일 때만(이미 있는 값·관리자 값은 건드리지 않음). 원문에 없으면 빈칸 그대로.
        const days = !String(job.work_days ?? '').trim() ? await readWorkDaysOnce(job) : null
        if (hours || shift || count || days) {
          // 판정 칸 쓰기 입구(#1171 B단계 2차) — 정한 값만 넘긴다(교대 수는 위에서 빈칸일 때만 정함)
          await client.query('select public.job_judgment_write($1, $2::jsonb)',
            [job.id, JSON.stringify({ ...(hours ? { hours } : {}), ...(shift ? { shift_type: shift } : {}), ...(count ? { rotating_shifts: Number(count) } : {}), ...(days ? { work_days: days } : {}) })])
          console.log(`#${job.id} 근무시간·교대·근무일(원문): ${hours ?? '-'} / ${shift ?? '-'} / ${count ?? '-'} / ${days ?? '-'}`)
          if (hours) job.hours = hours
          if (days) job.work_days = days
        }
      }
      const current = String(job.description ?? '')
      const ctx = { title: job.title, company: job.company, contactName: job.contact_name, salary: job.salary,
        // Preserve the explicit reviewed notice on rebuild. Never infer factory status from VSIP/KCN.
        dutiesUnspecified: current.split(/\r?\n/).some(line => line.trim() === UNSPECIFIED_DUTIES_NOTICE),
        dutyLine: job.duty_line || undefined,
        values: [job.age_requirement, job.gender_requirement, job.education, job.preference, job.num_hires, job.language_requirement, job.required_documents],
        valueGroups: [[job.hours, job.work_days]], lineKinds: LINE_KINDS, phones: [job.employer_phone, job.contact_zalo], addresses: [job.location, ...job.addresses] }
      ctx.lineKinds = adminLineKinds(LINE_KINDS, ADMIN_PICKS, job.id, [job.source_text, job.ocr_text].filter(Boolean).join('\n'))   // @admin-picks 이 공고 결정 > 공통 결정(표현이 글자 그대로 같을 때) > 기존 칸 표
      const sources = [{ name: 'source_text', text: job.source_text }, { name: 'ocr_text', text: job.ocr_text }]
      let next = current, record, usedLines = []
      if (String(job.source_text ?? '').trim()) {
        // 원문이 있으면: AI가 쓴 글을 쓰지 않고 원문에서 다시 만든다(글자 그대로, 화면 글자·중복·위쪽 정보 반복 제거).
        const b = buildDescriptionFromSources(sources, ctx)
        // 맨 앞 출처 표시([source:…])는 이어 붙인다 — 수집기 기존 공고 조회·출처 구분이 이 표시를 쓴다(#6454).
        if (b.description.trim()) next = keepSourceTag(current, b.description)
        usedLines = [...b.lines.map((l) => lineKey(l.line)), ...b.dropped.map((d) => lineKey(d.line)), ...b.unclassified.map((u) => lineKey(u.line))]
        record = { mode: 'rebuild', checked_at: new Date().toISOString(),
          unclassified: b.unclassified.map((u) => u.line), still_missing: [],
          dropped: b.dropped.map(({ line, reason }) => ({ line, reason })), annotations: b.annotations }
        if (next !== current) {
          // 처음 한 번만 원래 글을 보관(되돌릴 수 있게). 공개 접근 없는 백업 표.
          await client.query(
            `insert into public.local_jobs_description_backup(job_id, description, reason)
             select $1, $2, $3 where not exists (select 1 from public.local_jobs_description_backup where job_id = $1 and reason = $3)`,
            [job.id, current, BACKUP_REASON])
        }
      } else {
        // 원문이 없으면(직접 등록 공고): 예전처럼 빠진 줄만 보충. 예전에 붙인 부분은 떼고 다시 계산한다.
        const base = job.prev_block && current.endsWith(job.prev_block) ? current.slice(0, -job.prev_block.length) : current
        const r = fillMissingLines(base, sources, ctx)
        next = r.description
        usedLines = [...r.added.map((x) => lineKey(x.line)), ...r.unclassified.map((u) => lineKey(u.line))]
        record = { mode: 'fill', checked_at: new Date().toISOString(),
          added: r.added.map(({ line, key, how, rule }) => ({ line, key, how, rule })),
          unclassified: r.unclassified.map((u) => u.line), still_missing: r.stillMissing,
          block: r.description.slice(base.replace(/\s+$/, '').length) }
        if (r.stillMissing.length) console.log(`::warning::#${job.id} 붙인 뒤에도 빠진 줄 ${r.stillMissing.length} — 코드 수정 필요`)
      }
      const descChanged = next !== current
      // hash는 바뀐 description 기준(다음 실행에서 같은 공고를 다시 처리하지 않도록) — 위 HASH(대상 고르기)와 같은 식을 읽은 원문 값으로 계산한다.
      // 판정 칸 쓰기 입구(#1171 B단계 2차): 글과 detail_fill 기록을 한 문장으로.
      const fillHash = contentHashJs({ description: next, source_text: job.source_text, ocr_text: job.raw_ocr_text, duty: job.duty_line })
      Object.assign(record, { stamps: STAMPS }, kindStamp(usedLines, LINE_KINDS))
      record.admin_at = ADMIN_AT   // @admin-picks
      await client.query('select public.job_judgment_write($1, $2::jsonb)',
        [job.id, JSON.stringify({ description: next, merge: { detail_fill: { ...record, hash: fillHash } } })])
      if (descChanged) { changed++; console.log(`#${job.id} ${record.mode === 'rebuild' ? '원문에서 다시 만듦' : '빠진 줄 보충'} (새 종류 ${record.unclassified.length})`) } else same++
    } catch (e) {
      failed++
      await limits.fail(job.id, 'detail-fill', limitInput(job), e)   // @run-limit
      console.error(`#${job.id} 실패: ${e.message}`)
    }
  }
} finally {
  await client.end()
}
limits.report('상세 채우기')   // @run-limit
console.log(`보충 완료: 붙임 ${changed} · 그대로 ${same} · 실패 ${failed}`)
if (daysAsked || daysReused || daysFailed) console.log(`근무일 AI 읽기: 호출 ${daysAsked}번 · 같은 원문 재사용 ${daysReused}번 · 못 읽음 ${daysFailed}번`)
if (failed) process.exit(2)
