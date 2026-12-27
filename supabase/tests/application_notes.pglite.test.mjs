// 20261129020000_application_notes.sql 사전 점검(PGlite, 운영 DB 접속 없음) — 지원자 메모 접근 제어(이슈 #1226).
// 실행: npm i --no-save @electric-sql/pglite@0.5.8 && node supabase/tests/application_notes.pglite.test.mjs
// ① 기업 본인: 자기 공고 지원서에 메모 저장·수정·조회·삭제 ② 다른 기업: 조회 0·저장·수정·삭제 거절 ③ 구직자(지원자 본인 포함): 조회 0·저장 거절
// ④ 비로그인: 접근 권한 없음 ⑤ 길이(1~1000자)·빈 메모 거절 ⑥ 지원서 삭제 시 메모 정리 ⑦ 수정 시각은 서버가 정함 ⑧ 지원서 하나에 메모 1개
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const mig = readFileSync(new URL('../migrations/20261129020000_application_notes.sql', import.meta.url), 'utf8')
const E1 = '00000000-0000-0000-0000-0000000000b1', E2 = '00000000-0000-0000-0000-0000000000b2', S1 = '00000000-0000-0000-0000-0000000000a1'
const A1 = '00000000-0000-0000-0000-0000000000c1', A2 = '00000000-0000-0000-0000-0000000000c2'
const db = new PGlite()
await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.applications (id uuid primary key, employer_id uuid, seeker_id uuid);
grant select on public.applications to authenticated;
insert into public.applications values ('${A1}', '${E1}', '${S1}'), ('${A2}', '${E2}', '${S1}');
`)
await db.exec(mig)
const as = async (uid, fn) => { await db.exec(`set role ${uid ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`); try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false)`) } }
const run = (uid, sql, params = []) => as(uid, () => db.query(sql, params).then((r) => ({ ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }), (e) => ({ ok: false, code: e.code, msg: e.message })))

// ① 기업 본인
assert.equal((await run(E1, `insert into public.application_notes(application_id, note) values ($1, '면접 잘 봄')`, [A1])).ok, true, '① 기업 본인 메모 저장')
assert.equal((await run(E1, `select note from public.application_notes where application_id = $1`, [A1])).rows[0]?.note, '면접 잘 봄', '① 기업 본인 메모 조회')
assert.equal((await run(E1, `update public.application_notes set note = '재면접 필요' where application_id = $1`, [A1])).n, 1, '① 기업 본인 메모 수정')
// ② 다른 기업
assert.equal((await run(E2, `select * from public.application_notes`)).rows.length, 0, '② 다른 기업은 남의 메모를 못 봄')
assert.equal((await run(E2, `insert into public.application_notes(application_id, note) values ($1, '남의 지원서 메모')`, [A1])).ok, false, '② 다른 기업은 남의 지원서에 메모 저장 거절')
assert.equal((await run(E2, `update public.application_notes set note = '위조' where application_id = $1`, [A1])).n, 0, '② 다른 기업 수정은 0건')
assert.equal((await run(E2, `delete from public.application_notes where application_id = $1`, [A1])).n, 0, '② 다른 기업 삭제는 0건')
// ③ 구직자(지원자 본인 포함)
assert.equal((await run(S1, `select * from public.application_notes`)).rows.length, 0, '③ 구직자(지원자 본인)는 메모를 못 봄')
assert.equal((await run(S1, `insert into public.application_notes(application_id, note) values ($1, '내가 쓴 메모')`, [A1])).ok, false, '③ 구직자는 메모 저장 거절')
// ④ 비로그인
assert.equal((await run(null, `select * from public.application_notes`)).ok, false, '④ 비로그인은 접근 권한 없음')
// ⑤ 길이·빈 메모
assert.equal((await run(E2, `insert into public.application_notes(application_id, note) values ($1, repeat('가', 1000))`, [A2])).ok, true, '⑤ 1000자는 저장됨')
assert.equal((await run(E2, `update public.application_notes set note = repeat('가', 1001) where application_id = $1`, [A2])).ok, false, '⑤ 1001자 수정 거절')
assert.equal((await run(E1, `update public.application_notes set note = '   ' where application_id = $1`, [A1])).ok, false, '⑤ 빈 메모로 수정 거절')
// ⑧ 지원서 하나에 메모 1개
assert.equal((await run(E1, `insert into public.application_notes(application_id, note) values ($1, '두 번째')`, [A1])).ok, false, '⑧ 같은 지원서에 두 번째 메모 거절')
// ⑦ 수정 시각은 서버가 정함
await run(E1, `update public.application_notes set note = '시각 확인', updated_at = '2000-01-01' where application_id = $1`, [A1])
assert.ok(new Date((await run(E1, `select updated_at from public.application_notes where application_id = $1`, [A1])).rows[0].updated_at).getFullYear() >= 2026, '⑦ 클라이언트가 보낸 수정 시각은 무시됨')
// ① 삭제, ⑥ 지원서 삭제 시 메모 정리
assert.equal((await run(E1, `delete from public.application_notes where application_id = $1`, [A1])).n, 1, '① 기업 본인 메모 삭제')
await db.exec(`delete from public.application_notes; delete from public.applications where id = '${A2}'`)
await db.exec(`insert into public.application_notes(application_id, note) values ('${A1}', '정리 확인'); delete from public.applications where id = '${A1}'`)
assert.equal((await db.query(`select count(*)::int c from public.application_notes`)).rows[0].c, 0, '⑥ 지원서가 지워지면 메모도 정리됨')
console.log('application_notes pglite test passed')
