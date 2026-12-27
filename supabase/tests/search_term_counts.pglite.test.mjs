// 인기 검색어 집계(이슈 #1225) 사전 점검(PGlite, 운영 DB 접속 없음).
// 실행: npm i --no-save @electric-sql/pglite@0.5.8 && node supabase/tests/search_term_counts.pglite.test.mjs
// 기록·집계(7일·최소 5회)·정규화·제외 규칙(금지어·전화·이메일)·검색어/전체 일일 상한·표 직접 접근 차단·빈 상태.
import { PGlite } from '@electric-sql/pglite'
import { existsSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const name = '20261129000000_search_term_counts.sql'
const migPath = new URL('../migrations/' + name, import.meta.url)
const mig = readFileSync(existsSync(migPath) ? migPath : new URL('../pending/' + name, import.meta.url), 'utf8') // 적용 전에는 pending, 옮긴 뒤에는 migrations
const db = new PGlite()
await db.exec('create role anon nologin; create role authenticated nologin;')
await db.exec(mig)
const rec = async (t) => (await db.query('select public.record_search_term($1) as ok', [t])).rows[0].ok
const top = async () => (await db.query('select term, hits::int as hits from public.top_search_terms(8)')).rows
const asAnon = async (fn) => { await db.exec('set role anon'); try { return await fn() } finally { await db.exec('reset role') } }

// 빈 상태
assert.deepEqual(await top(), [], '빈 상태는 0줄')
// 정규화 + 최소 횟수(5)
for (let i = 0; i < 4; i++) assert.equal(await rec('  Nhân   VIÊN  Kho '), true)
assert.deepEqual(await top(), [], '5회 미만은 노출 안 됨')
await rec('nhân viên kho')
assert.deepEqual(await top(), [{ term: 'nhân viên kho', hits: 5 }], '정규화 후 합산, 성조 유지')
// 제외 규칙·길이
for (const bad of ['0912 345 678', '+84 912 345 678', 'a@b.com', 'abc.com', 'https x', 'fuck', 'địt', '시발', 'x', 'a'.repeat(41), '<b>', null, '']) assert.equal(await rec(bad), false, '제외: ' + bad)
assert.equal((await db.query('select count(*)::int c from public.search_term_daily')).rows[0].c, 1, '제외어는 저장되지 않음')
// 호출 한 번 = 증가 1
assert.equal((await db.query(`select hits from public.search_term_day_totals`)).rows[0].hits, 5, '전체 합 = 성공 호출 수')
// 7일 기준: 오래된 줄은 집계에서 빠진다
await db.exec(`insert into public.search_term_daily(term, day, hits) values ('ca đêm', (now() at time zone 'utc')::date - 7, 50), ('ca sáng', (now() at time zone 'utc')::date - 6, 6)`)
assert.deepEqual((await top()).map((r) => r.term), ['ca sáng', 'nhân viên kho'], '7일 밖은 제외, 6일 전은 포함(많은 순)')
// 검색어 하나 일일 상한 200 — 넘으면 저장 안 되고 전체 몫도 돌려준다
await db.exec(`update public.search_term_daily set hits = 200 where term = 'nhân viên kho'`)
const before = (await db.query(`select hits from public.search_term_day_totals`)).rows[0].hits
assert.equal(await rec('nhân viên kho'), false, '검색어 일일 상한')
assert.equal((await db.query(`select hits from public.search_term_day_totals`)).rows[0].hits, before, '상한 거절은 전체 몫을 쓰지 않음')
// 하루 전체 상한 20000
await db.exec(`update public.search_term_day_totals set hits = 20000`)
assert.equal(await rec('kho vận'), false, '하루 전체 상한')
// 표는 클라이언트 직접 접근 차단, 함수만 통과
await asAnon(async () => {
  for (const sql of ['select * from public.search_term_daily', `insert into public.search_term_daily values ('xx', now(), 1)`, 'select * from public.search_term_day_totals', 'delete from public.search_term_daily'])
    await assert.rejects(db.query(sql), /permission denied/, '직접 접근 차단: ' + sql)
  await assert.rejects(db.query(`select public.search_term_normalize('abc')`), /permission denied/, '보조 함수 차단')
  await db.query('select * from public.top_search_terms(8)')
  await db.query(`select public.record_search_term('kho vận')`)
})
assert.equal((await db.query(`select relrowsecurity from pg_class where relname = 'search_term_daily'`)).rows[0].relrowsecurity, true, 'RLS 켜짐')
console.log('search_term_counts pglite test passed')
