// 20261221160000_public_contact_hide.sql 사전 점검(PGlite, 운영 DB 접속 없음) — 공개 응답 연락처 노출 차단(대표 2026-12-21·12-22).
// 실행: npm i --no-save @electric-sql/pglite@0.5.8 && node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs supabase/tests/public_contact_hide.pglite.test.mjs
// ① 공개 글: 번호가 든 문장·연락 문장의 담당자 이름만 빠지고 다른 글은 글자 그대로(실제 공고 사례 r2Oracle 원문 포함)
// ② 비로그인·로그인 모두 연락처 칸·번역 짝 직접 조회 거절, 공개 행만, 연락처는 공고 하나·종류 하나씩
// ③ 기업 본인·관리자만 원래 칸
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { phonesIn } from '../../src/lib/jobDetailSections.ts'
import { R2_ORACLE } from '../../src/lib/r2Oracle.fixtures.ts'

const db = new PGlite()
const OWNER = '00000000-0000-0000-0000-000000000001', OTHER = '00000000-0000-0000-0000-000000000002'
await db.exec(`
create role anon nologin; create role authenticated nologin; create schema auth; grant usage on schema auth to anon, authenticated;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), '') = '1' $$;
create table public.local_jobs (id bigint primary key, title text, active boolean, admin_hidden boolean, employer_id uuid,
  employer_phone text, contact_zalo text, contact_name text, description text, description_html text, source_text text);
create table public.job_translations (job_id bigint, lang text, title text, card jsonb, pairs jsonb);
grant select (id, title, active, admin_hidden, employer_id, employer_phone, contact_zalo, contact_name, description, description_html) on public.local_jobs to anon, authenticated;
grant select (job_id, lang, title, card, pairs) on public.job_translations to anon, authenticated;
`)
await db.exec(readFileSync(new URL('../migrations/20261221160000_public_contact_hide.sql', import.meta.url), 'utf8'))

// ①
const clean = async (text, name = null) => (await db.query('select public.public_contact_free_text($1, $2) t', [text, name])).rows[0].t
const shapes = [
  ['Liên hệ: 0912 345 678', null, ''],
  ['Ibox hoặc liên hệ Mr Tuấn Minh: 0912345678', 'Tuấn Minh', ''],
  ['Chị Hoa:  0912 345 678', 'Chị Hoa', ''],
  ['LIÊN HỆ ỨNG TUYỂN: 0912 345 678 · 0987 654 321 · Ms Dung - Mr Hoàng', 'Hoàng', ''],
  ['Lương 8.000.000đ/tháng. Bao ăn ở. Liên hệ chị Mai 0912 345 678. Làm giờ hành chính.', null, 'Lương 8.000.000đ/tháng. Bao ăn ở. Làm giờ hành chính.'],
  ['Gửi CV: hr@abc.vn hoặc gọi 0912345678', null, 'Email: hr@abc.vn'],
  ['Ứng tuyển: Liên hệ qua Zalo (Phương Dung) gửi tin nhắn', null, 'Ứng tuyển: Liên hệ qua Zalo gửi tin nhắn'],
  ['Inbox mình (Uyên) với nội dung: Họ tên', null, 'Inbox mình với nội dung: Họ tên'],
  // 연락 줄이 아니면 한 낱말 이름과 같은 지명·회사 이름은 그대로
  ['Làm việc tại Bình Dương, đường Dương Nội', 'Dương', 'Làm việc tại Bình Dương, đường Dương Nội'],
  // 담당자 칸에 이름이 아닌 말
  ['Vui lòng liên hệ trực tiếp để được ỨNG TUYỂN sớm', 'ỨNG TUYỂN', 'Vui lòng liên hệ trực tiếp để được ỨNG TUYỂN sớm'],
  ['Lương 8.500.000đ - 10.000.000đ', null, 'Lương 8.500.000đ - 10.000.000đ'], ['Mã 012345678901234', null, 'Mã 012345678901234'],
  ['Địa chỉ: Lô 0912, KCN Quế Võ', null, 'Địa chỉ: Lô 0912, KCN Quế Võ'], ['## Liên hệ', null, '## Liên hệ'],
]
for (const [text, name, want] of shapes) assert.equal(await clean(text, name), want, text)
for (const { source } of R2_ORACLE) {
  const got = await clean(source)
  assert.ok(!got.split('\n').some((l) => phonesIn(l).length), '공개 글에 번호가 남음')
  const kept = new Set(got.split('\n'))
  for (const l of source.split('\n')) if (!phonesIn(l).length && !/zalo|inbox|ibox|liên hệ|gặp|hotline|sđt|\bib\b|\blh\b/i.test(l.normalize('NFC'))) assert.ok(kept.has(l), `연락 줄이 아닌데 바뀜: ${l}`)
}

// ②
const ins = 'insert into public.local_jobs values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)'
await db.query(ins, [1, 'A', true, false, OWNER, '0912345678', '0987654321', 'Lan Anh', 'Bốc xếp\nLiên hệ chị Lan Anh: 0912 345 678', '<p>Gọi 0912345678</p>', 'x'])
await db.query(ins, [2, 'B', false, false, null, '0911111111', null, null, 'Liên hệ 0911111111', null, 'x'])
await db.query(ins, [3, 'C', true, true, null, '0922222222', null, null, 'Liên hệ 0922222222', null, 'x'])
await db.query(ins, [4, 'D', true, false, null, '', '0933333333', null, 'Không có số', null, 'x'])
await db.query('insert into public.job_translations values (1, $1, $2, null, $3)', ['ko', '제목', JSON.stringify({ 'Bốc xếp': '하역', 'Liên hệ chị Lan Anh': 'Lan Anh 씨에게 연락', 'Quyền lợi': '복리후생' })])
const as = async (role, sql, params = [], { uid = '', admin = '' } = {}) => {
  await db.query("select set_config('t.uid', $1, false), set_config('t.admin', $2, false)", [uid, admin]); await db.exec(`set role ${role}`)
  try { return await db.query(sql, params).then((r) => ({ ok: true, rows: r.rows }), (e) => ({ ok: false, msg: e.message })) } finally { await db.exec('reset role') }
}
for (const role of ['anon', 'authenticated']) {
  for (const col of ['employer_phone', 'contact_zalo', 'contact_name', 'description', 'description_html'])
    assert.equal((await as(role, `select ${col} from public.local_jobs`, [], { uid: OWNER, admin: '1' })).ok, false, `${role}이 ${col}을 직접 읽음`)
  assert.equal((await as(role, "select id from public.local_jobs where employer_phone like '09%'")).ok, false, `${role}이 번호로 골라 봄`)
  assert.equal((await as(role, 'select pairs from public.job_translations')).ok, false, `${role}이 번역 짝을 직접 읽음`)
  assert.equal((await as(role, 'select id, title from public.local_jobs')).ok, true, '다른 공개 칸 조회는 그대로')
  const texts = await as(role, 'select * from public.public_job_texts($1) order by id', [[1, 2, 3, 4]])
  assert.deepEqual(texts.rows.map((r) => [r.id, r.description, r.description_html, r.has_phone, r.has_contact]), [[1, 'Bốc xếp', '', true, true], [4, 'Không có số', null, false, true]], '공개 행만, 번호·담당자 없음')
  assert.deepEqual((await as(role, "select public.public_job_pairs(1, 'ko') p")).rows[0].p, { 'Bốc xếp': '하역', 'Quyền lợi': '복리후생' }, '연락 줄의 번역 짝은 빠짐')
  const contact = async (id, kind) => (await as(role, 'select public.public_job_contact($1, $2) c', [id, kind])).rows[0].c
  assert.deepEqual([await contact(1, 'phone'), await contact(1, 'zalo'), await contact(4, 'phone'), await contact(4, 'zalo'), await contact(1, 'x')], ['0912345678', '0987654321', null, '0933333333', null], '공고 하나·종류 하나씩')
  for (const id of [2, 3, 99]) assert.equal(await contact(id, 'phone'), null, `비공개·없는 공고(${id})는 연락처 없음`)
  assert.equal((await as(role, "select public.public_contact_free_text('0912345678')")).ok, false, '내부 함수는 직접 부르지 못함')
}
assert.equal((await as('anon', 'select * from public.public_job_texts($1)', [Array.from({ length: 1001 }, (_, i) => i)])).ok, false, '1000개 넘으면 거절')

// ③
const priv = async (role, ctx) => await as(role, 'select id, employer_phone, contact_name from public.job_private_fields($1) order by id', [[1, 2, 3, 4]], ctx)
assert.equal((await priv('anon', {})).ok, false, '비로그인은 본인·관리자 함수를 못 부름')
assert.deepEqual((await priv('authenticated', { uid: OTHER })).rows, [], '남의 공고는 0행')
assert.deepEqual((await priv('authenticated', { uid: OWNER })).rows, [{ id: 1, employer_phone: '0912345678', contact_name: 'Lan Anh' }], '기업 본인 공고만')
assert.equal((await priv('authenticated', { uid: OTHER, admin: '1' })).rows.length, 4, '관리자는 비공개 공고까지')
console.log(`public_contact_hide: 글 모양 ${shapes.length}건·실제 원문 ${R2_ORACLE.length}건·직접 조회 거절·누른 연락처 하나·본인/관리자만 — 통과`)
