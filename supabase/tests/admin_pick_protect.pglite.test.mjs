// 관리자 확정값 보호 시험(대표 2026-12-17 관리자 분류 재사용, 폐기용 DB — 운영 접속 없음).
// AI·자동 처리·재판정이 관리자 값(detail_line_kinds decided_by 'lee' / job_ai_suggestions model 'lee')을 덮어쓰지 못하는지 실제 쓰기 문장으로 본다:
//  - AI 칸 저장(scripts/ocr/ai-classify.mjs): ON CONFLICT ... where decided_by <> 'lee' — DB 트리거(detail_line_kinds_keep_lee)를 빼도 문장 자체가 막는다
//  - AI 복리후생 제안 저장·공통 선택 옮기기(같은 파일): ON CONFLICT ... where model <> 'lee'
//  - 관리자 저장(api/_lib/admin-users.js): 같은 줄의 AI 제안이 먼저 있어도 관리자 값으로 바꾼다
// 순서 두 가지(관리자 먼저 / AI 먼저)를 모두 본다. PG_TEST_URL(폐기용 PostgreSQL)이 있으면 실제 연결 2개로 겹친 저장(행 잠금 대기)도 본다.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const classify = read('../../scripts/ocr/ai-classify.mjs')
// 실제 실행기 글에서 쓰기 문장을 그대로 꺼낸다(시험용으로 다시 적지 않음)
const sqlAt = (start) => { const i = classify.indexOf(start); assert.ok(i >= 0, start); return classify.slice(i, classify.indexOf('`', i)) }
const AI_KIND = sqlAt('insert into public.detail_line_kinds')
const AI_SUGGEST = sqlAt(`insert into public.job_ai_suggestions(job_id, field, value, evidence, role, model, status)
             values ($1, $2, 'true'::jsonb`)
const REUSE = sqlAt(`insert into public.job_ai_suggestions(job_id, field, value, evidence, role, model, status)
             values ($1, $2, $3::jsonb`)
assert.match(AI_KIND, /where public\.detail_line_kinds\.decided_by <> 'lee'/, 'AI 칸 저장 문장이 관리자 칸을 건너뜀')
assert.match(AI_SUGGEST, /where public\.job_ai_suggestions\.model <> 'lee'/)
assert.match(REUSE, /where public\.job_ai_suggestions\.model <> 'lee'/)
// 관리자 저장 = 같은 열쇠 줄을 관리자 값으로 바꾸는 upsert(api/_lib/admin-users.js — supabase upsert onConflict 'job_id,field,evidence')
const ADMIN = `insert into public.job_ai_suggestions(job_id, field, value, evidence, role, model, status, created_at) values ($1, $2, $3::jsonb, $4, null, 'lee', $5, now())
  on conflict (job_id, field, evidence) do update set value = excluded.value, model = excluded.model, status = excluded.status, created_at = excluded.created_at`
const ADMIN_KIND = `insert into public.detail_line_kinds(line_key, section, example, decided_by) values ($1, $2, $3, 'lee')
  on conflict (line_key) do update set section = excluded.section, example = excluded.example, decided_by = 'lee'`

const kindsMig = read('../migrations/20261025140000_detail_line_kinds.sql')
const gateway = read('../migrations/20261028160000_ingest_gateway.sql')
const suggestionsDdl = gateway.slice(gateway.indexOf('create table public.job_ai_suggestions'), gateway.indexOf(');', gateway.indexOf('create table public.job_ai_suggestions')) + 2)
  .replace(/references public\.local_jobs\(id\) on delete cascade/, '')

async function setup(db, run) {
  await run(`do $$ begin if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if; end $$;`)
  await run(kindsMig)
  await run(suggestionsDdl)
}
const kindOf = async (q, key) => (await q(`select section, decided_by from public.detail_line_kinds where line_key = $1`, [key])).rows[0]
const sugOf = async (q, job, field, ev) => (await q(`select model, status, value from public.job_ai_suggestions where job_id = $1 and field = $2 and evidence = $3`, [job, field, ev])).rows[0]

// ── PGlite: 저장 순서 두 가지
{
  const db = new PGlite()
  const run = (s) => db.exec(s)
  const q = (s, p) => db.query(s, p)
  await setup(db, run)
  // ① 칸 번호표: 관리자 먼저 → AI 저장이 못 바꿈(트리거를 빼도 문장의 where가 막음)
  await q(ADMIN_KIND, ['luong thoa thuan', '04', 'Lương thỏa thuận'])
  await run(`drop trigger if exists detail_line_kinds_keep_lee on public.detail_line_kinds`)
  await q(AI_KIND, ['luong thoa thuan', '07', 'Lương thỏa thuận'])
  assert.deepEqual(await kindOf(q, 'luong thoa thuan'), { section: '04', decided_by: 'lee' }, 'AI는 관리자 칸을 못 바꿈(트리거 없이도)')
  // AI 먼저 → 관리자가 바꿈
  await q(AI_KIND, ['co thuong tet', '07', 'Có thưởng Tết'])
  await q(ADMIN_KIND, ['co thuong tet', '04', 'Có thưởng Tết'])
  assert.deepEqual(await kindOf(q, 'co thuong tet'), { section: '04', decided_by: 'lee' }, 'AI가 먼저 정해도 관리자 값이 이김')
  await q(AI_KIND, ['co thuong tet', '07', 'Có thưởng Tết'])
  assert.deepEqual(await kindOf(q, 'co thuong tet'), { section: '04', decided_by: 'lee' }, '뒤의 재판정도 못 바꿈')
  // ② 복리후생·칸 결정 기록: 관리자 먼저 → AI 제안·공통 옮기기가 못 바꿈
  await q(ADMIN, [1, 'meal_provided', '{"scope":"job"}', 'Bao ăn trưa', 'suggested'])
  await q(AI_SUGGEST, [1, 'meal_provided', 'Bao ăn trưa', null, 'claude-haiku-5-5', 'applied_by_rule'])
  await q(REUSE, [1, 'meal_provided', '{"scope":"reused","from":9}', 'Bao ăn trưa'])
  assert.deepEqual(await sugOf(q, 1, 'meal_provided', 'Bao ăn trưa'), { model: 'lee', status: 'suggested', value: { scope: 'job' } }, 'AI·자동 옮기기는 관리자 결정을 못 바꿈')
  // 관리자가 해제한 줄도 그대로(해제가 자동 처리로 되살아나지 않음)
  await q(ADMIN, [1, 'fuel', '{"scope":"job"}', 'Hỗ trợ xăng xe', 'rejected'])
  await q(REUSE, [1, 'fuel', '{"scope":"reused","from":9}', 'Hỗ trợ xăng xe'])
  await q(AI_SUGGEST, [1, 'fuel', 'Hỗ trợ xăng xe', null, 'claude-haiku-5-5', 'suggested'])
  assert.equal((await sugOf(q, 1, 'fuel', 'Hỗ trợ xăng xe')).status, 'rejected', '해제한 관리자 결정은 AI·옮기기가 되살리지 못함')
  // AI 먼저 → 관리자 저장이 이김, 그 뒤 AI 재판정도 못 바꿈
  await q(AI_SUGGEST, [2, 'shuttle_bus', 'Có xe đưa đón', null, 'claude-haiku-5-5', 'applied_by_rule'])
  await q(ADMIN, [2, 'shuttle_bus', '{"scope":"common"}', 'Có xe đưa đón', 'suggested'])
  await q(AI_SUGGEST, [2, 'shuttle_bus', 'Có xe đưa đón', null, 'claude-haiku-5-5', 'suggested'])
  assert.deepEqual(await sugOf(q, 2, 'shuttle_bus', 'Có xe đưa đón'), { model: 'lee', status: 'suggested', value: { scope: 'common' } })
  // 공통 선택 옮기기는 AI 제안 줄은 관리자 몫으로 바꾼다(관리자 값 우선)
  await q(AI_SUGGEST, [3, 'shuttle_bus', 'Có xe đưa đón', null, 'claude-haiku-5-5', 'suggested'])
  await q(REUSE, [3, 'shuttle_bus', '{"scope":"reused","from":2}', 'Có xe đưa đón'])
  assert.deepEqual(await sugOf(q, 3, 'shuttle_bus', 'Có xe đưa đón'), { model: 'lee', status: 'suggested', value: { scope: 'reused', from: 2 } })
  // 관리자 기록은 삭제 권한이 없다(지우지 않음 — 해제는 상태로)
  assert.equal((await q(`select has_table_privilege('service_role', 'public.detail_line_kinds', 'delete') p`)).rows[0].p, false)
  await db.close()
  console.log('admin_pick_protect(PGlite): 관리자 먼저/AI 먼저 두 순서 모두 관리자 값 유지, 해제 유지, 삭제 권한 없음')
}

// ── 실제 PostgreSQL 연결 2개가 겹쳐 저장(행 잠금 대기 뒤 ON CONFLICT 다시 판정) — PG_TEST_URL이 있을 때만(로컬·격리 서버)
if (process.env.PG_TEST_URL) {
  const pg = (await import('pg')).default
  const base = process.env.PG_TEST_URL
  const name = `admin_pick_${process.pid}_${Date.now()}`
  const root = new pg.Client({ connectionString: base }); await root.connect()
  await root.query(`create database ${name}`)
  const url = base.replace(/\/[^/?]*(\?|$)/, `/${name}$1`)
  const A = new pg.Client({ connectionString: url }), B = new pg.Client({ connectionString: url })
  try {
    await A.connect(); await B.connect()
    await setup(null, (s) => A.query(s))
    const race = async (first, firstArgs, second, secondArgs) => {
      await A.query('begin'); await A.query(first, firstArgs)
      const waiting = B.query(second, secondArgs)   // 같은 줄 — A가 끝날 때까지 기다린다
      await new Promise((r) => setTimeout(r, 300))
      const pid = (await A.query('select pg_backend_pid() p')).rows[0].p
      const blocked = (await root.query(`select count(*)::int n from pg_stat_activity a, pg_database d where a.datname = d.datname and d.datname = $1 and a.wait_event_type = 'Lock' and a.pid <> $2`, [name, pid])).rows[0].n
      await A.query('commit'); await waiting
      return blocked
    }
    assert.equal(await race(ADMIN, [5, 'meal_provided', '{"scope":"job"}', 'Bao ăn', 'suggested'], AI_SUGGEST, [5, 'meal_provided', 'Bao ăn', null, 'm', 'applied_by_rule']), 1, '겹친 저장(관리자 먼저)')
    assert.equal((await sugOf((s, p) => A.query(s, p), 5, 'meal_provided', 'Bao ăn')).model, 'lee', '관리자 먼저 겹침 → 관리자 값')
    assert.equal(await race(AI_SUGGEST, [6, 'meal_provided', 'Bao ăn', null, 'm', 'applied_by_rule'], ADMIN, [6, 'meal_provided', '{"scope":"job"}', 'Bao ăn', 'suggested']), 1, '겹친 저장(AI 먼저)')
    assert.equal((await sugOf((s, p) => A.query(s, p), 6, 'meal_provided', 'Bao ăn')).model, 'lee', 'AI 먼저 겹침 → 관리자 값')
    await A.query(`drop trigger if exists detail_line_kinds_keep_lee on public.detail_line_kinds`)
    assert.equal(await race(ADMIN_KIND, ['x1', '04', 'X1'], AI_KIND, ['x1', '07', 'X1']), 1)
    assert.deepEqual(await kindOf((s, p) => A.query(s, p), 'x1'), { section: '04', decided_by: 'lee' }, '칸: 관리자 먼저 겹침 → 관리자 값')
    assert.equal(await race(AI_KIND, ['x2', '07', 'X2'], ADMIN_KIND, ['x2', '04', 'X2']), 1)
    assert.deepEqual(await kindOf((s, p) => A.query(s, p), 'x2'), { section: '04', decided_by: 'lee' }, '칸: AI 먼저 겹침 → 관리자 값')
    console.log('admin_pick_protect(PostgreSQL 연결 2개): 겹친 저장 4가지 모두 관리자 값 유지')
  } finally {
    await A.end().catch(() => {}); await B.end().catch(() => {})
    await root.query(`drop database if exists ${name}`).catch(() => {}); await root.end()
  }
}
