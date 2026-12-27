// 20261128120000_local_jobs_trust_fields_and_contact_recheck.sql 사전 점검(PGlite, 운영 DB 접속 없음) — 대표 2026-11-28 지시(V1·V2).
// 실행: npm i --no-save @electric-sql/pglite@0.5.8 && node supabase/tests/local_jobs_trust_fields_and_contact_recheck.pglite.test.mjs
// 이전 동작(20261113000000 본문)을 먼저 만들어 보이고, 새 migration 파일을 그대로 적용한 뒤 같은 경로를 다시 시험한다.
//  ① 관리자 전용 신뢰 정보 칸: 고객 권한(anon·authenticated 비관리자)은 직접 수정·등록 모두 되돌려지고, 관리자·서비스·소유자 경로는 그대로 쓴다
//  ② 공개 후 중요 정보 변경: 고객 권한이 연락처·이미지·본문 속 새 연락 수단을 바꿀 때만 검사 대기로 — 오타·마감일·모집 인원·급여·설명 문장 수정은 그대로 공개 유지
//     서버·관리자 경로와 crawler 공고는 영향 없음
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const mig = (f) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8')
const db = new PGlite()
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create table public.local_jobs (
  id bigint generated always as identity primary key, origin text not null default 'employer', title text, description text,
  employer_phone text, contact_zalo text, image_url text, images jsonb, salary text, num_hires text, application_deadline date,
  active boolean not null default false, admin_hidden boolean not null default false, ocr_check jsonb,
  company_verified boolean default false, company_founded_year integer, hire_count integer, urgent boolean default false);
grant select, insert, update on public.local_jobs to anon, authenticated, service_role;
grant usage on all sequences in schema public to anon, authenticated, service_role;
create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.admin', true), '') = '1' $$;
grant execute on function public.is_admin() to authenticated;
`)
const hashSql = mig('20261101110000_job_inspect_content_hash.sql')
await db.exec(hashSql.match(/create or replace function public\.job_inspect_content_hash[\s\S]*?\$\$;/)[0])
// 이전 동작: 20261113000000의 공개 판정 본문 + 트리거
const old = mig('20261113000000_inspect_gate_employer_legacy.sql')
await db.exec(old.match(/create or replace function public\.enforce_job_inspect_current[\s\S]*?end \$\$;/)[0])
await db.exec(`create trigger trg_zzz_inspect_current before insert or update on public.local_jobs for each row execute function public.enforce_job_inspect_current();`)

const as = async (role, fn, admin = false) => {
  await db.exec(`select set_config('test.admin', '${admin ? 1 : 0}', false)`)
  if (role) await db.exec(`set role ${role}`)
  try { return await fn() } finally { await db.exec('reset role') }
}
const row = async (id) => (await db.query(`select * from public.local_jobs where id = $1`, [id])).rows[0]
// 검사 통과 기록이 지금 내용과 같은 공개 공고(소유자 경로로 만든다)
const publicJob = async (o = {}) => {
  const id = (await db.query(`insert into public.local_jobs(origin, title, description, employer_phone, salary, num_hires, images, active) values ($1,'t','Mo ta cong viec cho nhan vien', $2, '9 trieu', '3', '[]'::jsonb, false) returning id`, [o.origin ?? 'employer', o.phone ?? '0912345678'])).rows[0].id
  await db.exec(`update public.local_jobs j set ocr_check = jsonb_build_object('inspect', jsonb_build_object('content_hash', public.job_inspect_content_hash(j), 'publishable', true)), active = true where id = ${id}`)
  assert.equal((await row(id)).active, true, '시험 공고 공개 준비')
  return id
}
const upd = (id, set, role = 'authenticated', admin = false) => as(role, () => db.query(`update public.local_jobs set ${set} where id = $1`, [id]), admin)

// ── 적용 전(이전 동작) ──
{
  const id = await publicJob()
  await upd(id, `company_verified = true, hire_count = 99`)
  const r = await row(id)
  assert.equal(r.company_verified, true, '적용 전: 신뢰 정보 칸을 고객 권한이 바꿀 수 있음')
  await upd(id, `employer_phone = '0987654321'`)
  assert.equal((await row(id)).active, true, '적용 전: 공개 후 연락처가 바뀌어도 검사 없이 공개 유지')
}
await db.exec(`delete from public.local_jobs`)

// ── 적용 ──
await db.exec(mig('20261128120000_local_jobs_trust_fields_and_contact_recheck.sql'))

// ① 신뢰 정보 칸
{
  const id = await publicJob()
  await upd(id, `company_verified = true, hire_count = 99, company_founded_year = 1999`)
  let r = await row(id)
  assert.deepEqual([r.company_verified, r.hire_count, r.company_founded_year], [false, null, null], '① 고객 권한 직접 수정은 되돌려짐')
  await upd(id, `title = 'tieu de moi'`)
  assert.equal((await row(id)).title, 'tieu de moi', '① 다른 칸 수정은 그대로')
  const ins = (role, extra = '', admin = false) => as(role, async () => (await db.query(`insert into public.local_jobs(origin, title, company_verified, hire_count, company_founded_year) values ('employer','x', true, 5, 2001) returning id`)).rows[0].id, admin)
  for (const [label, role, admin, expectVerified] of [['anon 등록', 'anon', false, false], ['authenticated 등록', 'authenticated', false, false], ['관리자 등록', 'authenticated', true, true], ['서비스 등록', 'service_role', false, true], ['소유자 등록', null, false, true]]) {
    const nid = await ins(role, '', admin); r = await row(nid)
    assert.equal(r.company_verified, expectVerified, `① ${label}: 신뢰 표시 ${expectVerified ? '허용' : '되돌림'}`)
    assert.equal(r.hire_count, expectVerified ? 5 : null, `① ${label}: hire_count`)
  }
  await upd(id, `company_verified = true, hire_count = 7`, 'authenticated', true)
  r = await row(id); assert.deepEqual([r.company_verified, r.hire_count], [true, 7], '① 관리자 수정은 그대로 쓴다')
  await upd(id, `company_verified = false`, 'service_role')
  assert.equal((await row(id)).company_verified, false, '① 서비스 경로 수정은 그대로')
}
await db.exec(`delete from public.local_jobs`)

// ② 공개 후 중요 정보 변경
const stays = async (label, set, opts = {}) => {
  const id = await publicJob(opts.job)
  await upd(id, set, 'role' in opts ? opts.role : 'authenticated', !!opts.admin)
  const r = await row(id)
  assert.equal(r.active, true, `② ${label}: 공개 유지`)
  return id
}
const held = async (label, set, opts = {}) => {
  const id = await publicJob(opts.job)
  await upd(id, set, 'role' in opts ? opts.role : 'authenticated', !!opts.admin)
  const r = await row(id)
  assert.equal(r.active, false, `② ${label}: 검사 대기로`)
  assert.equal(r.ocr_check?.inspect_hold, true, `② ${label}: inspect_hold 표지`)
  return id
}
// 정상 수정은 막지 않는다
await stays('오타 수정', `description = 'Mo ta cong viec cho nhan vien moi'`)
await stays('마감일 연장', `application_deadline = '2027-01-31'`)
await stays('모집 인원', `num_hires = '10'`)
await stays('급여 수정', `salary = '12 trieu'`)
await stays('설명에 급여 숫자 추가', `description = 'Mo ta. Luong 12.000.000 dong, tang ca 100.000'`)
await stays('급구 토글', `urgent = true`)
await stays('이미지 제거', `images = '[]'::jsonb`)
await stays('같은 전화번호 표기만 다름', `employer_phone = '0912 345 678'`)
// 중요 정보 변경은 검사 대기
const h1 = await held('연락처 변경', `employer_phone = '0987654321'`)
await held('Zalo 변경', `contact_zalo = '0987654321'`)
await held('이미지 추가', `images = '["a.jpg"]'::jsonb`)
await held('대표 이미지 주소 변경', `image_url = 'https://img.example/x.jpg'`)
await held('본문에 새 전화번호 추가', `description = 'Mo ta. Lien he 0911 222 333'`)
await held('본문에 새 링크 추가', `description = 'Mo ta. Dang ky tai https://example.vn/apply'`)
// 대기 중인 공고는 소유자(검사기)가 지금 내용으로 통과 기록을 쓰면 다시 공개된다(기존 검사기 경로)
await db.exec(`update public.local_jobs j set ocr_check = jsonb_build_object('inspect', jsonb_build_object('content_hash', public.job_inspect_content_hash(j), 'publishable', true)), active = true where id = ${h1}`)
assert.equal((await row(h1)).active, true, '② 검사기 통과 기록 뒤 다시 공개')
// 이미 있던 번호·링크를 그대로 둔 수정, 번호를 지우는 수정은 막지 않는다
{
  const id = await publicJob({ job: { phone: '0912345678' } })
  await db.exec(`update public.local_jobs j set description = 'Lien he 0911 222 333 www.abc.vn', ocr_check = jsonb_build_object('inspect', jsonb_build_object('content_hash', public.job_inspect_content_hash(j), 'publishable', true)) where id = ${id}`)
  await upd(id, `description = 'Lien he 0911 222 333 www.abc.vn. Bo sung mo ta'`)
  assert.equal((await row(id)).active, true, '② 기존 번호·링크 유지한 설명 수정은 공개 유지')
  await upd(id, `description = 'Chi con mo ta'`)
  assert.equal((await row(id)).active, true, '② 번호를 지우는 수정은 이 규칙이 막지 않음(연락처 완전 삭제 거부는 기존 공개 게이트)')
}
// 관리자·서비스·소유자·crawler 공고는 영향 없음
await stays('관리자 연락처 변경', `employer_phone = '0987654321'`, { admin: true })
await stays('서비스 경로 연락처 변경', `employer_phone = '0987654321'`, { role: 'service_role' })
await stays('소유자 경로 연락처 변경', `employer_phone = '0987654321'`, { role: null })
await stays('crawler 공고', `employer_phone = '0987654321'`, { job: { origin: 'crawler' } })
await stays('anon 이 연락처 외 수정', `title = 'tieu de'`, { role: 'anon' })
await held('anon(게스트 경로) 연락처 변경', `employer_phone = '0987654321'`, { role: 'anon' })
console.log('local_jobs trust fields + contact recheck: before/after behaviors match the intended scope')
