// 다시 처리할 공고 고르기 시험(폐기용 PGlite DB, 운영 접속 없음) — 기존 공고 1,000건·10,000건이 있어도 바뀐 공고만 고르는지, 고르는 시간은 얼마인지.
// 실행: npm i --no-save @electric-sql/pglite@0.5.8 && node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/fill-scope.test.mjs
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { needsFillSql, contentHashSql, fillStages, kindStamp, classifyNeedSql, fillStamps, executorRules } from './fill-scope.mjs'
import { settledSql } from '../ops/inspect-scope.mjs'
import { canSkipRecord } from '../ops/inspect-scope.mjs'
import { KIND_RULES } from '../../src/lib/jobDetailFill.ts'

const S = { build: 'aaaaaaaa', salary: 'bbbbbbbb', hours: 'cccccccc' }

// ── 순수 함수: 단계 판정·번호표 지문
assert.deepEqual(fillStages({ hash: 'h', stamps: S }, 'h', S), { salary: false, hours: false, urgent: false }, '바뀐 것 없음 → 단계 없음')
assert.deepEqual(fillStages({ hash: 'h', stamps: S }, 'h2', S), { salary: true, hours: true, urgent: true }, '내용 바뀜 → 전부')
assert.deepEqual(fillStages({ hash: 'h', stamps: { ...S, salary: 'x' } }, 'h', S), { salary: true, hours: false, urgent: false }, '급여 규칙만 바뀜 → 급여 단계만')
assert.deepEqual(fillStages({ hash: 'h', stamps: { ...S, hours: 'x' } }, 'h', S), { salary: false, hours: true, urgent: false }, '시간 규칙만 바뀜 → 시간 단계만')
assert.deepEqual(fillStages({ hash: 'h', stamps: { ...S, build: 'x' } }, 'h', S), { salary: true, hours: true, urgent: true }, '만들기 규칙 바뀜 → 전부')
assert.deepEqual(fillStages(null, 'h', S), { salary: true, hours: true, urgent: true }, '처음 → 전부')
assert.deepEqual(kindStamp(['a', 'b', 'a', ''], { a: { section: '03', by: 'ai' } }), { line_keys: ['a', 'b'], kinds: { a: '03:ai' } })
const real = fillStamps(KIND_RULES, 'executor v1')
assert.match(real.build + real.salary + real.hours, /^[0-9a-f]{24}$/)
assert.notEqual(fillStamps(KIND_RULES, 'executor v2').build, real.build, '실행기 글이 바뀌면 build 지문이 바뀜')
assert.equal(fillStamps(KIND_RULES, 'executor v2').salary, real.salary, '실행기 글은 급여·시간 지문에 영향 없음')
// 관리자 분류 재사용(대표 2026-12-17): 관리자 선택 연결 줄(// @admin-picks)은 규칙 지문에 들어가지 않는다 — 연결을 넣어도 기존 공고 전부를 다시 만들지 않는다(일괄 재처리 금지).
assert.equal(fillStamps(KIND_RULES, 'executor v1\nconst x = 1   // @admin-picks').build, real.build, '관리자 선택 연결 줄은 지문 밖')
assert.notEqual(fillStamps(KIND_RULES, 'executor v1\nconst x = 1').build, real.build, '표시 없는 줄은 지문 안')
{
  const executor = readFileSync(new URL('./detail-fill.mjs', import.meta.url), 'utf8')
  const marked = executor.split('\n').filter((l) => l.includes('// @admin-picks'))
  assert.ok(marked.length >= 3, '상세요강 실행기에 관리자 선택 연결 줄이 있음')
  for (const l of marked) assert.doesNotMatch(l.replace(/\/\/ @admin-picks.*$/, ''), /\bLINE_KINDS\s*=|\bSTAMPS\b|kindStamp|job_judgment_write/, '연결 줄은 규칙·지문·저장을 바꾸지 않는다: ' + l.trim())
  assert.equal(executorRules(executor).split('\n').length, executor.split('\n').length - marked.length)
}

// ── 검사표 건너뛰기(2026-12-10): 같은 결과·내용·공개 상태면 보류 공고(비공개)도 다시 기록하지 않는다
const K = { prevHash: 'h', hash: 'h', prevContent: 'c', content: 'c', decidedActive: false, active: false, hold: true }
assert.equal(canSkipRecord(K), true, '보류 공고(비공개·같은 결과) → 건너뜀')
assert.equal(canSkipRecord({ ...K, decidedActive: true }), false, '보류 해제(공개로 바뀜) → 다시 기록')
assert.equal(canSkipRecord({ ...K, hash: 'h2' }), false, '판정 결과가 바뀜 → 다시 기록')
assert.equal(canSkipRecord({ ...K, content: 'c2' }), false, '내용이 바뀜 → 다시 기록')
assert.equal(canSkipRecord({ ...K, prevHash: undefined }), false, '검사 기록 없음 → 기록')
assert.equal(canSkipRecord({ ...K, active: true, decidedActive: true }), false, '공개 중인데 보류 표지가 남음 → 지우려고 다시 기록')
assert.equal(canSkipRecord({ ...K, active: true, decidedActive: true, hold: false }), true, '공개 중 같은 결과 → 건너뜀')
assert.equal(canSkipRecord({ ...K, adminHidden: true }), false, '관리자가 숨겼는데 보류 표지가 남음 → 지우려고 다시 기록')
assert.equal(canSkipRecord({ ...K, adminHidden: true, hold: false }), true, '관리자 숨김·표지 없음 → 건너뜀')

// ── SQL: 기존 공고 규모별
async function run(total) {
  const db = new PGlite()
  await db.exec(`create table public.detail_line_kinds(line_key text primary key, section text, decided_by text);
    create table public.local_jobs(id bigint primary key, origin text, description text, source_text text, ocr_text text, ocr_check jsonb, active boolean, created_at timestamptz default now());
    create function public.job_inspect_content_hash(j public.local_jobs) returns text language sql stable as $$ select md5(coalesce(j.description,'') || coalesce(j.source_text,'')) $$;`)
  await db.exec(`alter table public.local_jobs add column admin_hidden boolean default false`)
  await db.exec(`create table public.job_ai_suggestions(job_id bigint, field text, value jsonb, evidence text, role text, model text, status text, created_at timestamptz default now(), primary key (job_id, field, evidence))`)
  await db.exec(`insert into public.detail_line_kinds select 'k' || g, '03', 'ai' from generate_series(1, 300) g`)
  // 공고마다 자기 줄 키 30개(k1~k300 중 겹쳐서) — 처리 끝난 기록
  const stampsJson = JSON.stringify(S)
  await db.exec(`insert into public.local_jobs(id, origin, description, source_text, ocr_text, active)
    select g, 'crawler', 'd' || g, 's' || g, null, true from generate_series(1, ${total}) g`)
  await db.exec(`update public.local_jobs j set ocr_check = jsonb_build_object('detail_fill', jsonb_build_object(
      'hash', ${contentHashSql('j')}, 'stamps', '${stampsJson}'::jsonb,
      'line_keys', (select jsonb_agg('k' || (((j.id * 7 + n) % 300) + 1)) from generate_series(1, 30) n),
      'kinds', (select jsonb_object_agg('k' || (((j.id * 7 + n) % 300) + 1), '03:ai') from generate_series(1, 30) n)))`)
  const count = async (sql = '') => Number((await db.query(`select count(*)::int n from public.local_jobs j where ${needsFillSql('j', S)} ${sql}`)).rows[0].n)
  const timed = async () => { const t = Date.now(); const n = await count(); return [n, Date.now() - t] }
  const out = {}
  let [n, ms] = await timed(); assert.equal(n, 0, `${total}건 모두 처리됨 → 대상 0`); out.idle = ms
  // 새 공고 3건
  await db.exec(`insert into public.local_jobs(id, origin, description, source_text, active) values (${total + 1}, 'crawler', 'n', 'n', false), (${total + 2}, 'crawler', 'n', 'n', false), (${total + 3}, 'crawler', 'n', 'n', false)`)
  ;[n, ms] = await timed(); assert.equal(n, 3, '새 공고 3건만'); out.newJobs = ms
  await db.exec(`delete from public.local_jobs where id > ${total}`)
  // 번호표 한 줄 추가: 그 줄을 쓰는 공고만(예전에는 전부)
  await db.exec(`insert into public.detail_line_kinds values ('knew', '05', 'ai')`)
  assert.equal(await count(), 0, '아무 공고도 안 쓰는 새 줄 → 0건')
  await db.exec(`update public.local_jobs set ocr_check = jsonb_set(ocr_check, '{detail_fill,line_keys}', (ocr_check->'detail_fill'->'line_keys') || '"knew"'::jsonb) where id in (5, 6)`)
  ;[n, ms] = await timed(); assert.equal(n, 2, '새 줄을 쓰는 공고 2건만'); out.oneKind = ms
  // 번호표 칸이 바뀜(Lee가 고침): 그 줄을 쓰는 공고만
  await db.exec(`update public.detail_line_kinds set section = '09', decided_by = 'lee' where line_key = 'knew'`)
  assert.equal(await count(), 2, '칸이 바뀐 줄을 쓰는 공고 2건')
  // 관리자 분류 재사용(대표 2026-12-17): 관리자가 한 공고의 줄 칸을 정하면(이번 공고만·다음에도 모두) 그 공고 하나만 다시 만든다.
  // 복리후생 선택(field = 복리후생 번호표)과 AI 제안은 상세요강을 다시 만들 이유가 아니다. 지난 만들기 뒤의 결정만(수정·해제는 시각을 새로 적음).
  await db.exec(`update public.local_jobs set ocr_check = jsonb_set(ocr_check, '{detail_fill,checked_at}', '"2026-12-17T00:00:00Z"') where id in (7, 8, 10)`)
  await db.exec(`insert into public.job_ai_suggestions values (7, 'line_kind', '{"section":"02","scope":"common"}', 'x', null, 'lee', 'applied_by_lee', '2026-12-17T01:00:00Z'),
    (8, 'line_kind', '{"section":"02","scope":"job"}', 'x', null, 'lee', 'applied_by_lee', '2026-12-16T23:00:00Z'),
    (10, 'meal_provided', '{"scope":"common"}', 'y', null, 'lee', 'suggested', '2026-12-17T01:00:00Z'),
    (10, 'line_kind', '{"section":"02"}', 'z', null, 'claude-haiku-5-5', 'suggested', '2026-12-17T01:00:00Z')`)
  assert.equal(await count(), 3, '지난 만들기 뒤 관리자 칸 결정이 붙은 공고 1건(7번)만 추가 — 공통 선택이라도 다른 공고는 다시 만들지 않는다')
  await db.exec(`update public.local_jobs set ocr_check = jsonb_set(ocr_check, '{detail_fill,admin_at}', '"2026-12-17T02:00:00Z"') where id = 7`)
  assert.equal(await count(), 2, '다시 만든 뒤(읽은 시각 기록)에는 대상 아님')
  await db.exec(`update public.job_ai_suggestions set status = 'rejected', created_at = '2026-12-17T03:00:00Z' where job_id = 7`)
  assert.equal(await count(), 3, '해제하면 그 공고만 다시 만든다')
  // 기존 기록 호환: #1633 중간 커밋이 만들던 unlinked 표시 줄(지금은 만들지 않음)이 남아 있어도 그 공고를 다시 만들지 않는다
  await db.exec(`insert into public.job_ai_suggestions values (8, 'line_kind', '{"section":"05","scope":"common","legacy":true,"unlinked":true}', 'old line', null, 'lee', 'rejected', '2026-12-17T05:00:00Z'),
    (10, 'line_kind', '{"section":"04","scope":"common","unlinked":true}', 'old line 2', null, 'lee', 'applied_by_lee', '2026-12-17T05:00:00Z')`)
  assert.equal(await count(), 3, '번호 없는 예전 칸 수정·해제 기록(unlinked)은 다시 만들 이유가 아님')
  // 대표 2026-12-18 #1633 최종 수정: 공고 번호 없는 관리자 결정(research_artifacts admin-line-pick)은 어떤 공고도 다시 만들지 않는다
  await db.exec(`create table if not exists public.research_artifacts (kind text not null, name text not null, payload jsonb, meta jsonb, unique (kind, name));
    insert into public.research_artifacts values ('admin-line-pick', 'old line', '{"line":"old line","section":"03","released":false,"at":"2026-12-18T05:00:00Z"}', '{}'),
      ('admin-line-pick', 'old line 2', '{"line":"old line 2","section":"04","released":true,"at":"2026-12-18T05:00:00Z"}', '{}')`)
  assert.equal(await count(), 3, '공고 번호 없는 결정의 수정·해제는 다시 만들 이유가 아님')
  await db.exec(`delete from public.job_ai_suggestions; update public.local_jobs set ocr_check = ocr_check #- '{detail_fill,admin_at}' #- '{detail_fill,checked_at}' where id in (7, 8, 10)`)
  assert.equal(await count(), 2, '원래대로')
  // 내용 변경 1건
  await db.exec(`update public.local_jobs set description = 'changed' where id = 9`)
  assert.equal(await count(), 3, '내용이 바뀐 1건 추가')
  // 규칙 지문 변경: 전부(maintenance)
  const total2 = Number((await db.query(`select count(*)::int n from public.local_jobs j where ${needsFillSql('j', { ...S, salary: 'dddddddd' })}`)).rows[0].n)
  assert.equal(total2, total, '규칙 지문이 바뀌면 전부')
  // 예전 방식 비교(계산): 번호표 전체가 지문에 들어 있어 줄 하나만 늘어도 대상 = 전체
  out.oldWouldSelect = total
  // 검사표 정리된 공고 조건
  const V = 'inspect-v1:abc12345'
  await db.exec(`update public.local_jobs j set ocr_check = ocr_check || jsonb_build_object('inspect', jsonb_build_object('version', '${V}', 'content_hash', public.job_inspect_content_hash(j), 'ok', true))`)
  const settled = async () => Number((await db.query(`select count(*)::int n from public.local_jobs j where ${settledSql(V)}`)).rows[0].n)
  assert.equal(await settled(), total, '검사 통과·공개 중·지문 같음 → 모두 정리됨')
  await db.exec(`update public.local_jobs set description = 'edited' where id = 11`)
  assert.equal(await settled(), total - 1, '내용이 바뀌면 다시 검사 대상')
  await db.exec(`update public.local_jobs set active = false where id = 12; update public.local_jobs set ocr_check = ocr_check || '{"inspect_hold": true}'::jsonb where id = 13`)
  assert.equal(await settled(), total - 3, '비공개·검사 보류는 정리 안 됨')
  // 2026-12-10: 공개 중이면 검사 통과(ok) 여부와 무관하게 정리됨(공개 공고는 내려가지 않음) — ok=false로 저장된 공개 공고가 매 실행 조회되던 문제
  await db.exec(`update public.local_jobs set active = true where id = 12; update public.local_jobs set ocr_check = ocr_check || '{"inspect_hold": false}'::jsonb where id = 13; update public.local_jobs set ocr_check = jsonb_set(ocr_check, '{inspect,ok}', 'false') where id in (12, 13, 14)`)
  assert.equal(await settled(), total - 1, '공개 중이면 ok=false여도 정리됨(내용이 바뀐 11번만 남음)')
  await db.exec(`update public.local_jobs set active = false, admin_hidden = true where id = 12`)
  assert.equal(await settled(), total - 1, '관리자 숨김 비공개는 정리됨')
  await db.exec(`update public.local_jobs set admin_hidden = false where id = 12`)
  assert.equal(await settled(), total - 2, '그냥 비공개(검사 보류 포함)는 매 실행 판정을 다시 계산하므로 정리 안 됨')
  await db.exec(`update public.local_jobs set active = true where id = 12`)
  await db.exec(`update public.local_jobs set ocr_check = ocr_check || '{"ocr_hold": true}'::jsonb where id = 15`)
  assert.equal(await settled(), total - 2, '공개 중인데 OCR 보류 표지가 남은 공고는 지워야 하므로 정리 안 됨')
  await db.exec(`update public.local_jobs set ocr_check = ocr_check || '{"ocr_hold": false}'::jsonb where id = 15`)
  await db.exec(`update public.local_jobs set active = true where id = 12`)
  assert.equal(Number((await db.query(`select count(*)::int n from public.local_jobs j where ${settledSql('inspect-v1:zzzz')}`)).rows[0].n), 0, '규칙 버전이 바뀌면 전부 다시')
  // AI 칸 판정 대상
  await db.exec(`update public.local_jobs set ocr_check = ocr_check || jsonb_build_object('benefits_ai', jsonb_build_object('hash', md5('P|' || concat_ws(E'\\n', nullif(source_text, ''), nullif(ocr_text, ''))))), source_text = source_text`)
  const cls = async () => Number((await db.query(`select count(*)::int n from public.local_jobs where ${classifyNeedSql("'P|'")}`)).rows[0].n)
  assert.equal(await cls(), 0, '판정 끝난 공고는 대상 아님')
  await db.exec(`update public.local_jobs set ocr_check = jsonb_set(ocr_check, '{detail_fill,unclassified}', '["새 줄"]'::jsonb) where id = 21`)
  assert.equal(await cls(), 1, '새 줄이 있는 공고만')
  await db.exec(`update public.local_jobs set source_text = 'new text' where id = 22`)
  assert.equal(await cls(), 2, '원문이 바뀐 공고(복리후생 지문 다름)')
  await db.close()
  return out
}
// 2026-12-16 감사 F7: 검사는 통과했는데 공개를 요청하자 다른 공개 규정(DB)이 막은 수집 공고는 다시 공개를 시도할 자격(hold)을 잃지 않는다.
//  관리자 숨김·마감은 publishDecision이, 중복 확정·의심·정책 제외/검토·고용주 공고는 holdSql이 막는다. 공개 여부는 여전히 DB 공개 규정이 정한다.
{
  const { holdSql, OTHER_RULE_HOLD } = await import('../ops/inspect-scope.mjs')
  const { publishDecision } = await import('../../src/lib/jobInspect.ts')
  const db = new PGlite()
  await db.exec(`create table public.local_jobs(id bigint primary key, origin text, ocr_check jsonb, active boolean, admin_hidden boolean default false,
    duplicate_status text, policy_decision text, application_deadline date)`)
  const rec = (detail, publishable = true) => JSON.stringify({ inspect: { publishable, ok: false, items: [{ key: 'pin', ok: true }, { key: 'public', ok: false, detail }] } })
  const rows = [
    [1, 'crawler', rec(OTHER_RULE_HOLD), null, null],          // 게이트·R8 등으로 막힘 → 다시 시도
    [2, 'crawler', rec(OTHER_RULE_HOLD), 'suspect', null],     // 중복 의심 → 안 함
    [3, 'crawler', rec(OTHER_RULE_HOLD), 'duplicate', null],   // 중복 확정 → 안 함
    [4, 'crawler', rec(OTHER_RULE_HOLD), null, 'review:unclear_b2b_role@v1'],   // 정책 검토 → 안 함
    [5, 'employer', rec(OTHER_RULE_HOLD), null, null],         // 고용주 공고(소유자가 직접 내림·대기 표지로만) → 안 함
    [6, 'crawler', rec('비공개'), null, null],                  // 검사 통과 뒤 그냥 비공개(공개 요청 기록 없음) → 안 함
    [7, 'crawler', rec(OTHER_RULE_HOLD, false), null, null],   // 그 뒤 검사 실패 → 이 사유로는 안 함
    [8, 'crawler', rec(OTHER_RULE_HOLD), 'cleared', null],     // 중복 아님으로 정리됨 → 다시 시도
  ]
  for (const [id, origin, check, dup, pol] of rows) {
    await db.query('insert into public.local_jobs(id, origin, ocr_check, active, duplicate_status, policy_decision) values ($1, $2, $3::jsonb, false, $4, $5)', [id, origin, check, dup, pol])
  }
  const held = async () => (await db.query(`select j.id from public.local_jobs j where ${holdSql} order by j.id`)).rows.map((r) => Number(r.id))
  assert.deepEqual(await held(), [1, 8], 'F7 다른 공개 규정에 막힌 수집 공고만 다시 시도 자격 유지')
  // 검사 통과 + 자격 → 공개 요청, 관리자 숨김·마감은 그대로 안 함
  const pass = { ok: true, items: [{ key: 'pin', label: 'pin', ok: true }] }
  assert.equal(publishDecision(pass, { active: false, hold: true }).active, true, 'F7 자격 있으면 공개 요청')
  assert.equal(publishDecision(pass, { active: false, hold: true, admin_hidden: true }).active, false, 'F7 관리자 숨김은 안 함')
  assert.equal(publishDecision(pass, { active: false, hold: true, application_deadline: '2020-01-01' }).active, false, 'F7 마감은 안 함')
  assert.equal(publishDecision(pass, { active: false, hold: false }).active, false, 'F7 자격 없으면 안 함(예전 결함: 막힌 뒤 자격이 사라짐)')
  await db.close()
  console.log('검사표 공개 재시도 자격(F7): 다른 공개 규정에 막힌 수집 공고만 유지, 중복·정책·고용주·숨김·마감 제외 통과')
}

for (const total of [1000, 10000]) {
  const r = await run(total)
  console.log(`기존 공고 ${total}건: 처리 끝난 공고만 있을 때 고르는 시간 ${r.idle}ms · 새 공고 3건일 때 ${r.newJobs}ms · 줄 하나 추가 때 ${r.oneKind}ms · 예전 방식이면 대상 ${r.oldWouldSelect}건(계산)`)
}
// ── 워크플로 연결: 새 공고 후처리는 DB 신호 한 곳(job_signal_dispatch)이 시작한다 — 수집 워크플로 끝남(workflow_run) 트리거를 다시 넣거나 psql을 매번 설치하지 않는다
import { readFileSync } from 'node:fs'
const wf = readFileSync(new URL('../../.github/workflows/job-ocr-check.yml', import.meta.url), 'utf8')
assert.ok(!/^\s{2}workflow_run:/m.test(wf), 'job-ocr-check.yml에 workflow_run 트리거 없음(저장 0건·미리 보기 실행에서 후처리가 시작되던 중복)')
assert.ok(!/apt-get install[^\n]*postgresql-client/.test(wf), '매 실행 psql 설치 없음')
assert.ok(/INSPECT_FULL:/.test(wf), '전체 재검사는 규칙 변경 실행에서만 켜는 값이 있음')
assert.ok(/job-ocr-check\.yml/.test(readFileSync(new URL('../../supabase/migrations/20261025160000_job_signal_dispatch.sql', import.meta.url), 'utf8')), 'DB 신호가 이 워크플로를 시작')
// ── 시험 공고 분리(대표 2026-12-10): 명확히 식별된 시험 공고만 실제 공고 처리에서 빠지고, 실제 공고·식별 불명 공고는 그대로 처리된다.
//    판정 한 곳 = auto-cutoff(afterCutoff·autoScope·testJobSql·isTestJob). 실제 처리 코드(직업분류 AI 대상 고르기 pendingRows)를 폐기용 DB로 돌린다.
{
  const { afterCutoff, autoScope, testJobSql, isTestJob, AUTO_CUTOFF } = await import('../ops/auto-cutoff.mjs')
  const { pendingRows } = await import('./occupation-fill.mjs')
  const REPO_OPS = 'https://github.com/KHOAILANG0926/jobi-app/blob/master/scripts/ops/'
  const jobs = [
    [1, '실제 수집 공고', 'Công ty ABC tuyển công nhân', 'https://vieclam24h.vn/x/123'],
    [2, '명확한 시험 공고(줄 고르기 E2E)', 'E2E private validation\nE2E kiem tra muc tuyen dung 0a1b2c3d4e5f', REPO_OPS + 'admin-line-pick-e2e.mjs#0a1b2c3d4e5f'],
    [3, '명확한 시험 공고(위치 검토 E2E)', 'E2E PRIVATE TEST\nLocation E2E 1a2b3c4d 0', REPO_OPS + 'admin-location-review-e2e.mjs#Location-E2E-1a2b3c4d-0'],
    [4, '식별 불명: 회사 이름만 E2E', 'E2E PRIVATE TEST\nTuyển nhân viên', null],
    [5, '식별 불명: 시험 스크립트가 아닌 저장소 주소', 'Tuyển nhân viên', REPO_OPS + 'run-sql-plan.mjs#x'],
    [6, '식별 불명: 표지 없는 시험 스크립트 주소', 'Tuyển nhân viên', REPO_OPS + 'admin-line-pick-e2e.mjs'],
    [7, '식별 불명: 다른 저장소의 같은 경로', 'Tuyển nhân viên', 'https://github.com/other/jobi-app/blob/master/scripts/ops/admin-line-pick-e2e.mjs#abc'],
    [8, '식별 불명: 제목에 test', 'Test tuyển dụng nhân viên kho', 'https://www.topcv.vn/viec-lam/x'],
  ]
  const db = new PGlite()
  await db.exec(`create table public.local_jobs(id bigint primary key, origin text default 'crawler', title text, source_text text, description text, images jsonb default '[]',
    occupation_code text, admin_hidden boolean default false, ocr_check jsonb, created_at timestamptz, source_url text);
    create table public.job_ingest_raw(id bigint primary key, channel text, submitted jsonb, job_id bigint);
    create table public.job_ingest_log(raw_id bigint, step text, outcome text)`)
  for (const [id, title, text, url] of jobs) await db.query(`insert into public.local_jobs(id, title, source_text, source_url, created_at) values ($1, $2, $3, $4, $5::timestamptz + interval '1 day')`, [id, title, text, url, AUTO_CUTOFF])
  const ids = async (where) => (await db.query(`select id from public.local_jobs j where ${where} order by id`)).rows.map((r) => Number(r.id))
  // ① 실제 처리 경로(직업분류 AI 대상 고르기): 시험 공고 2·3만 빠지고 실제(1)·식별 불명(4~8)은 그대로 대상
  const picked = (await pendingRows(db, autoScope())).map((r) => Number(r.id))
  assert.deepEqual(picked, [1, 4, 5, 6, 7, 8], '직업분류 AI 대상: 명확한 시험 공고만 빠짐')
  // ①-1 받는 곳이 저장 전에 같은 제목|원문으로 물어 '분류 불가'였던 수집 신규 줄(원본 기록 _ai_reads.occupation)은 빠진다 — 실제 SQL(fill-scope intakeAskedSql).
  //      관리자 경로 원본·다시 수집 원본·다른 지문은 빼지 않는다(2단계 AI 판독 중복 제거).
  {
    const { askedHash } = await import('./fill-scope.mjs')
    const raw = async (id, ch, job, hash, outcome = 'new') => {
      await db.query('insert into public.job_ingest_raw values ($1, $2, $3::jsonb, $4)', [id, ch, JSON.stringify({ _ai_reads: { occupation: hash } }), job])
      await db.query(`insert into public.job_ingest_log values ($1, 'dedup', $2)`, [id, outcome])
    }
    await raw(101, 'crawler_muaban', 1, askedHash('실제 수집 공고|Công ty ABC tuyển công nhân'))
    await raw(104, 'admin', 4, askedHash('E2E PRIVATE TEST\nTuyển nhân viên|' + jobs[3][2]))
    await raw(105, 'crawler_other', 5, askedHash('다른 글|x'))
    await raw(106, 'crawler_topcv', 6, askedHash('식별 불명: 표지 없는 시험 스크립트 주소|Tuyển nhân viên'), 'refresh:6:changed')
    assert.deepEqual((await pendingRows(db, autoScope())).map((r) => Number(r.id)), [4, 5, 6, 7, 8], '받는 곳이 같은 원문으로 물은 1번만 빠짐')
    await db.exec('delete from public.job_ingest_log; delete from public.job_ingest_raw')
  }
  // ①-2 원문이 사진 판독에서 온 공고 표시(대표 2026-12-23, 원본 기록 _poster_source.text = 그 원문의 지문): 등록 뒤 포스터 대조가 원문을 근거로 치지 않는다.
  //      칸만 사진에서 온 공고·원문이 나중에 바뀐 공고·기록 없는 공고는 아니다.
  {
    const { askedHash, posterSourceSql } = await import('./fill-scope.mjs')
    const raw = async (id, job, src) => {
      await db.query(`insert into public.job_ingest_raw values ($1, 'crawler_zalo', $2::jsonb, $3)`, [id, JSON.stringify({ _poster_source: src }), job])
      await db.query(`insert into public.job_ingest_log values ($1, 'dedup', 'new')`, [id])
    }
    await raw(201, 1, { text: askedHash(jobs[0][2]), fields: ['employer_phone'] })
    await raw(202, 4, { fields: ['salary'] })
    await raw(203, 5, { text: askedHash('예전 원문') })
    const { rows } = await db.query(`select id, ${posterSourceSql('local_jobs')} as p from public.local_jobs order by id`)
    assert.deepEqual(rows.filter((r) => r.p === true).map((r) => Number(r.id)), [1], '원문이 사진 글자인 공고만')
    assert.ok(rows.every((r) => typeof r.p === 'boolean'))
    await db.exec('delete from public.job_ingest_log; delete from public.job_ingest_raw')
  }
  // ② 다른 자동 단계가 쓰는 같은 조건(OCR·검사표·업종·대표 이미지·다시 읽기 = afterCutoff/autoScope)도 같은 결과
  assert.deepEqual(await ids(afterCutoff('j')), [1, 4, 5, 6, 7, 8], 'afterCutoff: 명확한 시험 공고만 빠짐')
  assert.deepEqual(await ids(autoScope('j')), [1, 4, 5, 6, 7, 8], 'autoScope: 명확한 시험 공고만 빠짐')
  // ③ 상세요강 다시 만들기(시험 자체가 확인하는 단계)는 시험 공고도 포함하되 AI는 부르지 않는다(test_job 표시)
  assert.deepEqual(await ids(autoScope('j', { testJobs: true })), [1, 2, 3, 4, 5, 6, 7, 8], '상세요강 다시 만들기: 시험 공고 포함')
  assert.deepEqual(await ids(testJobSql('j')), [2, 3], 'SQL 판정: 시험 공고 2건만')
  assert.deepEqual(jobs.filter(([, , , url]) => isTestJob({ source_url: url })).map(([id]) => id), [2, 3], 'JS 판정 = SQL 판정')
  // ④ 기준 시각 이전 공고는 시험 여부와 상관없이 그대로 제외(기존 보호 유지)
  await db.query(`insert into public.local_jobs(id, title, source_text, source_url, created_at) values (9, '예전 공고', 'x', null, $1::timestamptz - interval '1 day')`, [AUTO_CUTOFF])
  assert.ok(!(await ids(afterCutoff('j'))).includes(9), '기준 시각 이전 공고는 계속 제외')
  // ⑤ 상세요강 단계 연결: 시험 공고 표시를 읽어 근무일 AI를 건너뛴다(관리자 줄 고르기 E2E가 확인하는 다시 만들기는 유지)
  const df = readFileSync(new URL('./detail-fill.mjs', import.meta.url), 'utf8')
  assert.ok(/\$\{testJobSql\('j'\)\} as test_job/.test(df) && /autoScope\('j', \{ testJobs: true \}\)/.test(df), 'detail-fill: 시험 공고 표시를 읽고 다시 만들기는 포함')
  assert.ok(/if \(job\.test_job\) return null/.test(df.slice(df.indexOf('async function readWorkDaysOnce'), df.indexOf('async function readWorkDaysOnce') + 400)), 'detail-fill: 시험 공고는 근무일 AI를 부르지 않음')
  console.log('fill-scope: 시험 공고 분리 시험 통과(명확 2건 제외·실제 1건·식별 불명 5건 그대로)')
}
// ── 공개 뒤 화면 감사(#1503 5-2, 대표 2026-12-11): 받는 곳이 공개한 공고(검사 기록 screen_after)만 공개 상태로 화면 대조 대상이 되고, 대조 기록이 생기면 검사표가 한 번 다시 본다.
{
  const { SCREEN_CANDIDATES } = await import('../ops/screen-collect.mjs')
  const { AUTO_CUTOFF } = await import('../ops/auto-cutoff.mjs')
  const db = new PGlite()
  await db.exec(`create table public.local_jobs(id bigint primary key, origin text default 'crawler', description text, source_text text, ocr_check jsonb, active boolean default true,
      admin_hidden boolean default false, created_at timestamptz, source_url text);
    create function public.job_inspect_content_hash(j public.local_jobs) returns text language sql stable as $$ select md5(coalesce(j.description,'') || coalesce(j.source_text,'')) $$;`)
  const V = 'inspect-v1:abc12345'
  const T0 = '2026-12-11T01:00:00.000Z', T1 = '2026-12-11T01:05:00.000Z'
  const put = (id, o = {}, check = {}) => db.query(`insert into public.local_jobs(id, origin, description, active, admin_hidden, created_at, ocr_check)
    values ($1, $2, $7, $3, $4, $5::timestamptz + interval '1 day', $6::jsonb)`, [id, o.origin ?? 'crawler', o.active ?? true, o.admin_hidden ?? false, AUTO_CUTOFF, JSON.stringify(check), 'd' + id])
  const hashOf = async (id) => (await db.query(`select public.job_inspect_content_hash(j) h from public.local_jobs j where id = $1`, [id])).rows[0].h
  const setCheck = async (id, make) => db.query(`update public.local_jobs set ocr_check = $2::jsonb where id = $1`, [id, JSON.stringify(make(await hashOf(id)))])
  const inspect = (h, o = {}) => ({ version: V, content_hash: h, ok: true, checked_at: T0, ...o })
  await put(1); await setCheck(1, (h) => ({ inspect: inspect(h, { version: 'intake-v1', screen_after: true }) }))                       // 받는 곳이 방금 공개
  await put(2); await setCheck(2, (h) => ({ inspect: inspect(h) }))                                                                      // 예전 경로로 공개된 공고(표시 없음)
  await put(3); await setCheck(3, (h) => ({ inspect: inspect(h, { screen_after: true }), screen_audit: { content_hash: h, ok: true, checked_at: T0 } }))   // 이미 감사함
  await put(4, { admin_hidden: true }); await setCheck(4, (h) => ({ inspect: inspect(h, { screen_after: true }) }))                      // 관리자가 숨김
  await put(5, { origin: 'employer' }); await setCheck(5, (h) => ({ inspect: inspect(h, { screen_after: true }) }))                      // 수집 공고가 아님
  await put(6, { active: false }); await setCheck(6, (h) => ({ inspect: inspect(h, { screen_wait: true }) }))                            // 기존: 화면 대조만 남은 비공개 공고
  await put(7); await setCheck(7, (h) => ({ inspect: inspect(h, { screen_after: true }), screen_audit: { content_hash: 'old', ok: true, checked_at: T0 } }))   // 감사 뒤 내용이 바뀜
  const ids = async (cond) => (await db.query(`select id from public.local_jobs j where ${cond} order by id`)).rows.map((r) => Number(r.id))
  assert.deepEqual(await ids(SCREEN_CANDIDATES), [1, 6, 7], '공개 뒤 감사 = 표시 있는 공개 수집 공고 중 지금 내용의 대조 기록이 없는 것(+ 기존 비공개 대기)')
  // 검사표가 다시 볼 공고: 감사 기록이 검사보다 새로운 표시 공고만 정리 안 됨
  await db.exec(`update public.local_jobs j set ocr_check = jsonb_set(ocr_check, '{inspect,version}', '"${V}"') where id = 1`)
  assert.deepEqual(await ids(`not ${settledSql(V)} and j.active`), [], '감사 전에는 공개 공고 모두 정리됨(매 실행 다시 보지 않음)')
  await setCheck(1, (h) => ({ inspect: inspect(h, { screen_after: true }), screen_audit: { content_hash: h, ok: false, checked_at: T1, findings: [{ key: 'phone_visible', sure: true }] } }))
  await setCheck(2, (h) => ({ inspect: inspect(h), screen_audit: { content_hash: h, ok: false, checked_at: T1 } }))
  assert.deepEqual(await ids(`not ${settledSql(V)} and j.active`), [1], '감사 기록이 새로 생긴 표시 공고만 다시 검사(표시 없는 예전 경로 공고는 그대로)')
  await setCheck(1, (h) => ({ inspect: inspect(h, { screen_after: true, checked_at: '2026-12-11T01:06:00.000Z' }), screen_audit: { content_hash: h, ok: true, checked_at: T1 } }))
  assert.deepEqual(await ids(`not ${settledSql(V)} and j.active`), [], '감사 뒤 다시 검사했으면 정리됨')
  await db.close()
  console.log('fill-scope: 공개 뒤 화면 감사 대상·재검사 범위 시험 통과')
}
// 복리후생 판정 지문(#1503 5-4): 식을 한 곳으로 옮겨도 값은 예전 그대로 — 달라지면 기준 시각 이후 공고를 전부 다시 판정하게 된다
{
  const { benefitHash, benefitHashPrefix, benefitSource, BENEFIT_RULE_VERSION } = await import('./fill-scope.mjs')
  const { createHash } = await import('node:crypto')
  const codes = ['shuttle_bus', 'dormitory']
  const before = createHash('md5').update('claude-haiku-5-5' + '|' + JSON.stringify(codes) + '|' + 'benefit-ai-apply-20261207' + '|' + ['원문', '포스터'].filter(Boolean).join('\n')).digest('hex')
  assert.equal(BENEFIT_RULE_VERSION, 'benefit-ai-apply-20261207')
  assert.equal(benefitHash(benefitHashPrefix('claude-haiku-5-5', codes), benefitSource('원문', '포스터')), before, '지문 값이 예전 식과 같다')
  assert.equal(benefitSource('원문', null), '원문'); assert.equal(benefitSource('', '포스터'), '포스터')
}
// 수집 규칙 판(대표 2026-12-26): 거절된 똑같은 글은 이 판이 바뀔 때만 다시 판정한다 — 규칙 줄이 바뀌면 달라지고, 설명 줄만 바뀌면 그대로
{
  const { judgeStamp } = await import('./fill-scope.mjs')
  const files = [], text = (extra = {}) => (f) => { files.push(f); return extra[f] ?? `// 설명\nexport const rule = 1` }
  const base = judgeStamp(text())
  assert.ok(files.includes('src/lib/intakeEngine.ts') && files.includes('scripts/ocr/read-company-ai.mjs') && files.includes('scripts/ocr/read-occupation-ai.mjs'))
  assert.equal(judgeStamp(text({ 'src/lib/intakeEngine.ts': '// 다른 설명\n/** 덧붙임 */\nexport const rule = 1' })), base, '설명 줄만 바뀜')
  assert.notEqual(judgeStamp(text({ 'src/lib/intakeEngine.ts': '// 설명\nexport const rule = 2' })), base, '규칙이 바뀜')
  assert.notEqual(judgeStamp(text({ 'scripts/ocr/read-company-ai.mjs': 'export const rule = 2' })), base, 'AI 지시문이 바뀜')
  assert.match(judgeStamp(), /^[0-9a-f]{12}$/, '실제 파일을 모두 읽을 수 있다')
}
console.log('fill-scope: 시험 통과')
