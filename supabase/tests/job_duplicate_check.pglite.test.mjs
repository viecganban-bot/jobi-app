// 중복 판정 사전 점검(PGlite, 운영 DB 접속 없음). Lee 2026-11-07 중복 4단계 + 대표 2026-12-18 최신 공고 우선(20261218120000_latest_posting_dedupe.sql) + 2026-12-20 일부 직무·게시일 불확실(20261220120000_dedupe_partial_posted.sql).
// 실행: npm i --no-save @electric-sql/pglite@0.5.8 && node supabase/tests/job_duplicate_check.pglite.test.mjs
// 필요한 칸만 재구성했다(실제 운영 확인은 job_duplicate_check_production_check.sql·latest_posting_dedupe_production_check.sql).
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create function auth.role() returns text language sql as $$ select null::text $$;
create function public.is_admin() returns boolean language sql as $$ select false $$;
create table public.local_jobs (
  id bigint primary key, title text, company text, occupation_code text, recruitment_type text, source_url text,
  active boolean not null default true, admin_hidden boolean not null default false,
  created_at timestamptz not null default now());
create table public.job_work_locations (
  id bigint generated always as identity primary key, job_id bigint not null references public.local_jobs(id),
  lat double precision, lng double precision, point_kind text not null default 'unresolved',
  point_authority text not null default 'unresolved', industrial_park text);
`)
for (const f of ['20261106230000_job_company_codes.sql', '20261107070000_job_duplicate_check.sql', '20261108000000_agency_workplace_dedup.sql', '20261218120000_latest_posting_dedupe.sql', '20261218160000_workplace_dedupe.sql', '20261220120000_dedupe_partial_posted.sql'])
  await db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'))
// 다른 공개 규칙의 대역: 제목이 'blocked'인 공고는 공개되지 못한다(연락처·직업분류 게이트처럼 BEFORE에서 active를 끔)
await db.exec(`create function public.fake_gate() returns trigger language plpgsql as $$ begin if new.title = 'blocked' then new.active := false; end if; return new; end $$;
  create trigger trg_a_fake_gate before update of active on public.local_jobs for each row execute function public.fake_gate();`)

const NEW = `'2026-12-18 10:00+07'`
// 원문 게시일 기본값: 공고 번호 차례의 서로 다른 날(새 공고가 더 늦음) — 대표 2026-12-20 A안은 게시일이 둘 다 있고 다를 때만 자동 교체하므로,
// 다른 조건(직무·지점·소개소)을 보는 사례는 날짜를 주고, 게시일 없음·같은 날 사례는 posted: null·같은 날짜를 직접 적는다.
const day = (id) => new Date(Date.UTC(2026, 5, 1) + (id - 100) * 86400000).toISOString().slice(0, 10)
const R = (...pairs) => JSON.stringify(pairs.map(([code, role]) => ({ code, role })))
async function job(id, { company = 'Haidilao', occ = '5131', roles = null, active = true, created = NEW, pts = [], park = null, url = null, posted = day(id), title = `t${id}` } = {}) {
  await db.query(`insert into public.local_jobs(id,title,company,occupation_code,occupation_roles,active,created_at,source_url,source_posted_on)
    values ($1,$2,$3,$4,$5::jsonb,$6,${created},$7,$8)`, [id, title, company, occ, roles, active, url, posted])
  for (const [lat, lng, kind] of pts) await db.exec(`insert into public.job_work_locations(job_id,lat,lng,point_kind,industrial_park) values (${id},${lat},${lng},'${kind}',${park ? `'${park}'` : 'null'})`)
  if (!pts.length && park) await db.exec(`insert into public.job_work_locations(job_id,point_kind,industrial_park) values (${id},'area','${park}')`)
}
const attach = (id, core, branch = '', kind = 'nha_hang', cat = 'am_thuc_do_uong', phones = '{}') =>
  db.query(`select public.job_identity_attach($1, $2, $3, $4, $5, 'n', $6::text[]) as c`, [id, core, kind, cat, branch, phones])
const check = async (id) => (await db.query(`select public.job_duplicate_check(${id}) as r`)).rows[0].r
const state = async (id) => (await db.query(`select active, duplicate_status s, duplicate_of::text o from public.local_jobs where id=${id}`)).rows[0]
const publish = (id) => db.exec(`update public.local_jobs set active = true where id = ${id}`)
const decide = async (id, d) => (await db.query(`select public.job_duplicate_decide(${id}, '${d}') r`)).rows[0].r
const P = [21.1752386, 106.0643009]                 // JoyThai 100 Huyền Quang
const near = (m) => [P[0] + m / 111320, P[1], 'exact']   // 북쪽으로 m미터

// ── JoyThai(대표 2026-12-18 사례, 2026-12-20 가안): 같은 식당·같은 지점의 예전 공고(서빙·바리스타·주방) → 새 공고(주방만) = 일부 직무만 겹침.
//    자동 교체하지 않고 관리자 확인(겹친 직무 코드 기록), 기존 공고는 그대로 공개. 관리자 '신규 유지'면 새 공고 공개 순간 기존 공고 비공개.
await job(100, { company: 'JOY THÁI', roles: R(['5131', 'NHÂN VIÊN PHỤC VỤ'], ['5132', 'NHÂN VIÊN PHA CHẾ'], ['5120', 'Bếp phụ'], ['5120', 'Bếp chính']), pts: [[...P, 'exact']] })
await attach(100, 'joythai', '100 huyen quang')
await job(101, { company: 'JOYTHAI', occ: '5120', roles: R(['5120', 'Bếp Phụ'], ['5120', 'Bếp chính'], ['5120', 'Bếp Trưởng']), active: false, pts: [near(3)] })
await attach(101, 'joythai', '100 huyen quang')
assert.equal(await check(101), 'suspect:100:partial_role_overlap:5120', '일부 직무만 겹침 → 관리자 확인(겹친 코드)')
assert.deepEqual(await state(100), { active: true, s: null, o: null }, '관리자 결정 전에는 기존 공고를 내리지 않는다')
await publish(101)
assert.equal((await state(101)).active, false, '중복 의심은 공개되지 않는다')
assert.equal(await decide(101, 'keep_new'), 'replaces')
assert.deepEqual(await state(100), { active: false, s: 'duplicate', o: '101' }, '신규 유지 → 새 공고 공개 뒤 기존 공고 비공개(기록 남김)')

// ── 기존 공고의 직무가 모두 새 공고에 있음 + 새 글 게시일이 더 늦음 → 자동 교체(공개 순간)
await job(102, { company: 'JOY THÁI', roles: R(['5120', 'Bếp phụ']), pts: [[22.0, 106.0, 'exact']] })
await attach(102, 'joythai', '7 tran phu')
await job(103, { company: 'JOYTHAI', occ: '5120', roles: R(['5120', 'Bếp Phụ'], ['5131', 'Phục vụ']), active: false, pts: [[22.0, 106.0, 'exact']] })
await attach(103, 'joythai', '7 tran phu')
assert.match(await check(103), /^replaces:102:same_job_branch_latest_post$/)
assert.deepEqual(await state(102), { active: true, s: null, o: null }, '새 공고가 공개되기 전에는 기존 공고를 내리지 않는다')
assert.deepEqual(await state(103), { active: false, s: null, o: null }, '교체는 공개 순간에 다시 판정해 적는다(등록 뒤 판정은 적지 않음)')
await publish(103)
assert.deepEqual(await state(103), { active: true, s: 'cleared', o: '102' })
assert.deepEqual(await state(102), { active: false, s: 'duplicate', o: '103' }, '새 공고 공개 뒤 기존 공고 비공개(기록 남김)')
await publish(102)
assert.equal((await state(102)).active, false, '교체된 공고는 다른 작업이 공개로 바꿔도 비공개 유지')

// ── 새 공고가 다른 공개 규칙에 막히면 기존 공고는 그대로
await job(110, { roles: R(['5131', 'Phục vụ']), pts: [[21.0, 105.8, 'exact']] }); await attach(110, 'haidilao', '12 ly thai to')
await job(111, { roles: R(['5131', 'phục vụ ']), active: false, title: 'blocked', pts: [[21.0, 105.8, 'exact']] }); await attach(111, 'haidilao', '12 ly thai to')
assert.match(await check(111), /^replaces:110:/, '직무 이름은 대소문자·띄어쓰기만 무시')
await publish(111)
assert.equal((await state(111)).active, false); assert.deepEqual(await state(110), { active: true, s: null, o: null }, '공개 실패 → 기존 유지')

// ── 직무: 3자리만 같거나 세부 코드가 같아도 직무 이름이 다르면 확정하지 않는다(애매 → 게시판)
await job(120, { roles: R(['5120', 'Bếp trưởng']), pts: [[22.0, 105.0, 'exact']] }); await attach(120, 'haidilao', '5 tran phu')
await job(121, { roles: R(['5120', 'Bếp phụ']), active: false, pts: [[22.0, 105.0, 'exact']] }); await attach(121, 'haidilao', '5 tran phu')
assert.match(await check(121), /^suspect:120:job_unclear$/, '같은 세부 코드·다른 직무 이름 = 애매')
await job(122, { roles: R(['5131', 'Phục vụ']), pts: [[22.1, 105.0, 'exact']] }); await attach(122, 'haidilao', '7 tran phu')
await job(123, { roles: R(['5132', 'Pha chế']), active: false, pts: [[22.1, 105.0, 'exact']] }); await attach(123, 'haidilao', '7 tran phu')
assert.match(await check(123), /^suspect:122:job_unclear$/, '3자리(513)만 같음 = 애매')
await job(124, { roles: R(['8211', 'Công nhân lắp ráp']), occ: '8211', active: false, pts: [[22.1, 105.0, 'exact']] }); await attach(124, 'haidilao', '7 tran phu')
assert.equal(await check(124), 'new', '겹치는 직무 없음 = 다른 공고(모두 유지)')

// ── 다중 직무: 겹치는 직무(세부 코드 + 이름)가 있어도 기존 공고에 새 공고가 다루지 않는 직무(서빙)가 남으면 일부 겹침 → 관리자 확인(대표 2026-12-20 가안)
await job(130, { roles: R(['5131', 'Phục vụ'], ['5230', 'Thu ngân']), pts: [[22.2, 105.0, 'exact']] }); await attach(130, 'haidilao', '9 tran phu')
await job(131, { roles: R(['5230', 'Thu ngân'], ['5120', 'Bếp']), active: false, pts: [[22.2, 105.0, 'exact']] }); await attach(131, 'haidilao', '9 tran phu')
assert.equal(await check(131), 'suspect:130:partial_role_overlap:5230')

// ── 지점: 좌표 200m만으로 확정하지 않는다
await job(140, { roles: R(['5131', 'Phục vụ']), pts: [[23.0, 105.0, 'exact']] }); await attach(140, 'haidilao', '100 le loi')
await job(141, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[23.0 + 80 / 111320, 105.0, 'exact']] }); await attach(141, 'haidilao', '102 le loi')
assert.match(await check(141), /^suspect:140:location_unclear$/, '이웃 번지 80m = 다른 지점 값 → 애매(자동 교체 안 함)')
await job(142, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[23.05, 105.0, 'exact']] }); await attach(142, 'haidilao', '100 le loi')
assert.equal(await check(142), 'new', '같은 번지·거리 글자라도 5km 떨어지면 다른 지점(다른 도시)')
await job(143, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[23.0, 105.0, 'area']] }); await attach(143, 'haidilao', '100 le loi')
assert.match(await check(143), /^suspect:\d+:location_unclear$/, '정확한 점이 없으면 애매')
await job(144, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[23.0, 105.0, 'exact']] }); await attach(144, 'haidilao', '')
assert.match(await check(144), /^suspect:140:location_unclear$/, '지점 값이 비면(지역만) 애매')
// 같은 공단의 다른 공장(공단 이름만 같음 — 예전 규칙은 같은 위치로 봤다)
await job(150, { company: 'Hojeong', occ: '8212', roles: R(['8212', 'Công nhân lắp ráp']), park: 'KCN Quế Võ', pts: [[21.15, 106.15, 'gate']] }); await attach(150, 'hojeong', 'lo a1 que vo', 'san_xuat_xay_dung', 'san_xuat_xay_dung')
await job(151, { company: 'Hojeong', occ: '8212', roles: R(['8212', 'Công nhân lắp ráp']), active: false, park: 'kcn quế võ', pts: [[21.15, 106.15, 'gate']] }); await attach(151, 'hojeong', 'lo a2 que vo', 'san_xuat_xay_dung', 'san_xuat_xay_dung')
assert.match(await check(151), /^suspect:150:location_unclear$/, '같은 공단 정문 좌표·다른 로트 = 애매')
await job(152, { company: 'Hojeong', occ: '8212', roles: R(['8212', 'Công nhân lắp ráp']), active: false, park: 'kcn quế võ' }); await attach(152, 'hojeong', 'kcn que vo bac ninh', 'san_xuat_xay_dung', 'san_xuat_xay_dung')
assert.match(await check(152), /^suspect:150:location_unclear$/, '공단 이름만 같음 = 애매')

// ── 다중 지점(같은 원문 글의 지점별 공고)은 서로 중복이 아니다
await job(160, { roles: R(['5131', 'Phục vụ']), url: 'https://fb.example/post/1', pts: [[24.0, 105.0, 'exact']] }); await attach(160, 'haidilao', '1 a')
await job(161, { roles: R(['5131', 'Phục vụ']), url: 'https://fb.example/post/1', active: false, pts: [[24.0, 105.0, 'exact']] }); await attach(161, 'haidilao', '1 a')
assert.equal(await check(161), 'new')
for (const [id, oldUrl, url] of [[162, 'https://fb.example/post/1', null], [163, null, 'https://zalo.example/2'], [164, '', '']]) {
  await db.query('update public.local_jobs set source_url = $1 where id = 160', [oldUrl])
  await job(id, { roles: R(['5131', 'Phục vụ']), url, active: false, pts: [[24.0, 105.0, 'exact']] })
  await attach(id, 'haidilao', '1 a')
  assert.match(await check(id), /^replaces:160:/, 'URL 누락은 형제 지점 면제 근거가 아님')
}

// ── 연쇄 교체 금지: 같은 공고 후보가 둘이면 게시판
await job(170, { roles: R(['5131', 'Phục vụ']), pts: [[25.0, 105.0, 'exact']] }); await attach(170, 'haidilao', '3 b')
await job(171, { roles: R(['5131', 'Phục vụ']), pts: [[25.0, 105.0, 'exact']] }); await attach(171, 'haidilao', '3 b')
await job(172, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[25.0, 105.0, 'exact']] }); await attach(172, 'haidilao', '3 b')
assert.match(await check(172), /^suspect:170:multiple_same$/)
await publish(172)
assert.equal((await state(170)).active, true); assert.equal((await state(171)).active, true); assert.equal((await state(172)).active, false, '게시판 공고는 비공개, 기존 둘 다 그대로')
// 같은 공고 하나 + 애매한 후보 하나 → 게시판
await job(173, { roles: R(['5131', 'Phục vụ']), pts: [[25.5, 105.0, 'exact']] }); await attach(173, 'haidilao', '4 b')
await job(174, { roles: R(['5132', 'Pha chế']), pts: [[25.5, 105.0, 'exact']] }); await attach(174, 'haidilao', '4 b')
await job(175, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[25.5, 105.0, 'exact']] }); await attach(175, 'haidilao', '4 b')
assert.match(await check(175), /^suspect:173:same_with_unclear$/)

// ── 원문 게시일(대표 2026-12-20 A안): 둘 다 있고 다르면 날짜가 최신 판단(나중에 수집된 옛 글은 기존을 이기지 못함).
//    한쪽이라도 없거나 같은 날이면 들어온 차례로 정하지 않고 관리자 확인(posted_unclear) — 기존 공고는 그대로
await job(180, { roles: R(['5131', 'Phục vụ']), posted: '2026-12-15', pts: [[26.0, 105.0, 'exact']] }); await attach(180, 'haidilao', '5 c')
await job(181, { roles: R(['5131', 'Phục vụ']), posted: '2026-12-10', active: false, pts: [[26.0, 105.0, 'exact']] }); await attach(181, 'haidilao', '5 c')
assert.match(await check(181), /^duplicate:180:same_job_branch_newer_existing$/); assert.equal((await state(181)).active, false)
assert.equal((await state(180)).active, true, '더 최신 원문인 기존 공고 유지')
await job(182, { roles: R(['5131', 'Phục vụ']), posted: '2026-12-15', pts: [[26.5, 105.0, 'exact']] }); await attach(182, 'haidilao', '6 c')
await job(183, { roles: R(['5131', 'Phục vụ']), posted: null, active: false, pts: [[26.5, 105.0, 'exact']] }); await attach(183, 'haidilao', '6 c')
assert.equal(await check(183), 'suspect:182:posted_unclear', '새 공고 게시일을 모르면 관리자 확인')
await publish(183)
assert.equal((await state(183)).active, false); assert.equal((await state(182)).active, true, '관리자 결정 전 기존 공고 유지')
await job(176, { roles: R(['5131', 'Phục vụ']), posted: null, pts: [[26.6, 105.0, 'exact']] }); await attach(176, 'haidilao', '6 d')
await job(177, { roles: R(['5131', 'Phục vụ']), posted: '2026-12-15', active: false, pts: [[26.6, 105.0, 'exact']] }); await attach(177, 'haidilao', '6 d')
assert.equal(await check(177), 'suspect:176:posted_unclear', '기존 공고 게시일을 모르면(수집일만) 관리자 확인')
await job(178, { roles: R(['5131', 'Phục vụ']), posted: '2026-12-15', pts: [[26.7, 105.0, 'exact']] }); await attach(178, 'haidilao', '6 e')
await job(179, { roles: R(['5131', 'Phục vụ']), posted: '2026-12-15', active: false, pts: [[26.7, 105.0, 'exact']] }); await attach(179, 'haidilao', '6 e')
assert.equal(await check(179), 'suspect:178:posted_unclear', '같은 날 게시 = 최신을 정하지 못함 → 관리자 확인')
assert.equal(await decide(179, 'keep_new'), 'replaces')
assert.deepEqual(await state(178), { active: false, s: 'duplicate', o: '179' }, '관리자 신규 유지 → 기존 비공개')

// ── 직무 목록이 없는 예전 공고(이 판정 전 등록): 대표 코드가 같든 다르든 같은 일·다른 일을 확정하지 않는다 → 관리자 확인(소급 자동 교체 없음)
await job(190, { occ: '5131', pts: [[27.0, 105.0, 'exact']] }); await attach(190, 'haidilao', '8 d')
await job(191, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[27.0, 105.0, 'exact']] }); await attach(191, 'haidilao', '8 d')
assert.match(await check(191), /^suspect:190:job_unclear$/)
await job(192, { occ: '5120', roles: R(['5120', 'Bếp']), active: false, pts: [[27.0, 105.0, 'exact']] }); await attach(192, 'haidilao', '8 d')
assert.match(await check(192), /^suspect:190:job_unclear$/, '예전 공고의 대표 코드가 다르다는 이유만으로 비교를 끝내지 않는다(대표 2026-12-18 보완)')

// ── JoyThai 실제 예전 공고 구조(#5342 — 2026-11-03 등록, 2026-11-06 회사 코드 붙이기 실행 기록: 회사 joythai·지점 값 "-"(빈 값),
//    대표 코드 5131 하나·직무 목록 없음·게시일 없음, 서빙·바리스타·주방 모집) → 새 글(#7970 — 주방만, 세부 코드 51200, 지점 값 '100 huyen quang')
const JP = [27.5, 105.5]
await job(195, { company: 'JOY THÁI', occ: '5131', created: `'2026-11-03 09:00+07'`, pts: [[...JP, 'exact']] }); await attach(195, 'joythaix', '')
await job(196, { company: 'JOYTHAI', occ: '51200', roles: R(['51200', 'Bếp phụ'], ['51200', 'Bếp chính']), active: false, pts: [[JP[0] + 3 / 111320, JP[1], 'exact']] })
await attach(196, 'joythaix', '100 huyen quang')
assert.match(await check(196), /^suspect:195:job_and_location_unclear$/, '예전 공고(직무 목록·지점 값 없음)는 new로 통과시키지 않고 관리자 확인')
assert.deepEqual(await state(195), { active: true, s: null, o: null }, '관리자 결정 전에는 예전 공고 그대로')
assert.equal(await decide(196, 'keep_new'), 'replaces')
assert.deepEqual(await state(196), { active: true, s: 'cleared', o: '195' }); assert.deepEqual(await state(195), { active: false, s: 'duplicate', o: '196' }, '신규 유지 → 예전 공고 비공개(기록 남김)')
// 예전 공고에 정확한 점이 없어도(지역만) 관리자 확인
await job(197, { company: 'JOY THÁI', occ: '5131', created: `'2026-11-03 09:00+07'` }); await attach(197, 'joythaiy', '')
await job(198, { company: 'JOYTHAI', occ: '51200', roles: R(['51200', 'Bếp phụ']), active: false, pts: [[27.6, 105.6, 'exact']] }); await attach(198, 'joythaiy', '100 huyen quang')
assert.match(await check(198), /^suspect:197:/)

// ── 직무의 실질적 동일성: 같은 최세분(5자리) 코드면 직무 이름 표현이 달라도 같은 직무(관리자 확인 반복 없음), 4자리는 이름까지 같아야
await job(185, { roles: R(['51310', 'NHÂN VIÊN PHỤC VỤ']), pts: [[27.8, 105.0, 'exact']] }); await attach(185, 'haidilao', '3 x')
await job(186, { roles: R(['51310', 'Phục vụ bàn']), active: false, pts: [[27.8, 105.0, 'exact']] }); await attach(186, 'haidilao', '3 x')
assert.match(await check(186), /^replaces:185:same_job_branch_latest_post$/, '같은 5자리 코드 = 같은 직무')
await job(187, { roles: R(['51310', 'Phục vụ'], ['51320', 'Pha chế']), pts: [[27.9, 105.0, 'exact']] }); await attach(187, 'haidilao', '4 x')
await job(188, { roles: R(['51320', 'Barista']), active: false, pts: [[27.9, 105.0, 'exact']] }); await attach(188, 'haidilao', '4 x')
assert.equal(await check(188), 'suspect:187:partial_role_overlap:51320', '같은 5자리 코드로 겹치지만 기존 공고에 서빙이 남음 = 일부 겹침 → 관리자 확인')
await job(189, { roles: R(['51390', 'Thu ngân']), active: false, pts: [[27.9, 105.0, 'exact']] }); await attach(189, 'haidilao', '4 x')
assert.match(await check(189), /^suspect:187:job_unclear$/, '다른 5자리 코드·같은 3자리 묶음 = 애매')
await job(184, { roles: R(['51200', 'Bếp']), active: false, pts: [[27.9, 105.0, 'exact']] }); await attach(184, 'haidilao', '4 x')
assert.equal(await check(184), 'new', '다른 3자리 묶음(512 주방 vs 513 서빙·바리스타) = 다른 일')

// ── 채용대행사: 같은 소개소·같은 사무실이라도 실제 근무 공장이 다르면 다른 공고, 같으면 최신 우선, 모르면 애매. 다른 소개소도 실제 회사·지점·직무로 비교.
const agency = async (id, plant, core = 'nhanlucminhanh', active = true, branch = '12 nguyen trai', url = null) => {
  await job(id, { url, company: 'Nhân lực Minh Anh', occ: '8212', roles: R(['8212', 'Công nhân lắp ráp']), active, pts: [[21.3, 106.3, 'exact']] })
  await db.exec(`update public.local_jobs set recruitment_type = 'agency', agency_workplace_key = ${plant ? `'${plant}'` : 'null'} where id = ${id}`)
  await attach(id, core, branch, null, null)
}
await agency(200, 'samsung', undefined, true, undefined, 'https://fb.example/post/200')
await agency(201, 'canon', undefined, false); assert.equal(await check(201), 'new')
await agency(202, 'samsung', undefined, false); assert.match(await check(202), /^replaces:200:/)
await agency(203, null, undefined, false); assert.match(await check(203), /^suspect:200:location_unclear$/)
await agency(204, 'samsung', 'nhanlucthanhcong', false, undefined, 'https://zalo.example/204')
assert.match(await check(204), /^replaces:200:/, 'Facebook ↔ Zalo, 다른 소개소·같은 근무 회사와 지점')
await agency(205, 'samsung', 'otheragency', false, '14 nguyen trai')
assert.match(await check(205), /^suspect:200:location_unclear$/)
await agency(206, 'canon', 'otheragency', false)
assert.equal(await check(206), 'new')
await agency(207, 'kcn que vo', 'agencypark', true)
await agency(208, 'kcn que vo', 'agencypark', false)
assert.match(await check(208), /^suspect:207:/, '공단만 같으면 같은 소개소도 확정 금지')
await agency(252, 'kcn yen phong', 'agencypark', false)
assert.equal(await check(252), 'new', '같은 대행사·다른 공단은 별개')
await agency(209, 'kcn que vo', 'agencyotherpark', false)
assert.equal(await check(209), 'new')
await job(250, { roles: R(['8212', 'Công nhân lắp ráp']), active: false, pts: [[21.3, 106.3, 'exact']] })
await attach(250, 'samsung', '12 nguyen trai', null, null)
assert.match(await check(250), /^replaces:200:/, '직접 채용과 대행사')
await job(251, { roles: R(['51200', 'Bếp']), active: false, pts: [[21.3, 106.3, 'exact']] })
await attach(251, 'samsung', '12 nguyen trai', null, null)
assert.equal(await check(251), 'new')

// ── 관리자 게시판 3가지: 신규 유지(기존 비공개) / 기존 유지(신규 제외) / 중복 아님(모두 유지)
assert.equal(await decide(141, 'keep_new'), 'replaces')
assert.deepEqual(await state(141), { active: true, s: 'cleared', o: '140' }); assert.deepEqual(await state(140), { active: false, s: 'duplicate', o: '141' })
assert.equal(await decide(121, 'duplicate'), 'duplicate')
assert.equal((await state(121)).active, false); assert.equal((await state(120)).active, true)
assert.equal(await decide(123, 'not_duplicate'), 'cleared')
assert.equal((await state(123)).active, true); assert.equal((await state(122)).active, true)
// 신규 유지인데 신규가 다른 공개 규칙에 막히면 기존은 그대로(공개되는 순간 내림)
await job(210, { roles: R(['5131', 'Phục vụ']), pts: [[28.0, 105.0, 'exact']] }); await attach(210, 'haidilao', '9 e')
await job(211, { roles: R(['5132', 'Pha chế']), active: false, title: 'blocked', pts: [[28.0, 105.0, 'exact']] }); await attach(211, 'haidilao', '9 e')
assert.match(await check(211), /^suspect:210:/)
assert.equal(await decide(211, 'keep_new'), 'replaces_pending')
assert.equal((await state(210)).active, true, '신규가 공개되지 못하면 기존 유지')
await db.exec(`update public.local_jobs set title = 'ok' where id = 211`); await publish(211)
assert.deepEqual(await state(210), { active: false, s: 'duplicate', o: '211' }, '나중에 신규가 공개되는 순간 기존 비공개')
await assert.rejects(db.query(`select public.job_duplicate_decide(100, 'keep_new')`), /중복 의심 공고가 아님/)
await assert.rejects(db.query(`select public.job_duplicate_decide(175, 'merge')`), /알 수 없는 결정/)

// ── 예전 규칙 유지: 이름 없는 공고는 번호로 후보만 찾음, 다른 업종 같은 이름은 다른 회사, 규칙 전 공고 제외, 공개 순간 판정, 등록 때 판정 칸 무시
await job(220, { company: 'Quán Phở X', occ: '5131', roles: R(['5131', 'Phục vụ']), pts: [[29.0, 105.9, 'exact']] }); await attach(220, 'phox', '1 pho', 'quan_an_binh_dan', 'am_thuc_do_uong', '{0912345678}')
await job(221, { company: '', occ: '5131', roles: R(['5131', 'Phục vụ']), active: false, pts: [[29.0, 105.9001, 'exact']] }); await attach(221, 'p0912345678', '1 pho', null, null, '{0912345678}')
assert.match(await check(221), /^suspect:220:/, '이름 없는 공고는 번호로 후보만 찾음(같은 지점 값·같은 직무라도 회사 불명)')
await job(222, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[21.0, 105.8, 'exact']] }); await attach(222, 'haidilao', '12 ly thai to', 'quan_ca_phe', 'am_thuc_do_uong')
assert.equal(await check(222), 'new', '다른 업종 같은 이름(카페 vs 식당) = 다른 회사')
await job(223, { created: `'2026-11-01 10:00+07'`, roles: R(['5131', 'Phục vụ']), pts: [[30.0, 105.8, 'exact']] }); await attach(223, 'haidilao', '12 ly thai to')
assert.equal(await check(223), 'before_rule'); assert.equal((await state(223)).active, true)
await job(224, { roles: R(['5131', 'Phục vụ']), active: false, pts: [[21.0, 105.8, 'exact']] }); await attach(224, 'haidilao', '12 ly thai to')
await publish(224)
assert.deepEqual(await state(224), { active: true, s: 'cleared', o: '110' }, '공개 순간에도 같은 판정(교체 표시)')
assert.deepEqual(await state(110), { active: false, s: 'duplicate', o: '224' })
await db.exec(`insert into public.local_jobs(id,title,company,duplicate_status) values (230,'t','x','cleared')`)
assert.equal((await state(230)).s, null)

// ── 새 칸 모양·권한
await assert.rejects(db.query(`update public.local_jobs set occupation_roles = '[{"code":"51","role":"x"}]' where id = 230`), /occupation_roles_shape/)
await assert.rejects(db.query(`update public.local_jobs set occupation_roles = '[{"code":"5131"}]' where id = 230`), /occupation_roles_shape/)
await assert.rejects(db.query(`update public.local_jobs set occupation_roles = '[]' where id = 230`), /occupation_roles_shape/)
await db.query(`update public.local_jobs set occupation_roles = '[{"code":"5131","role":"Phục vụ"}]' where id = 230`)
await assert.rejects(db.query(`update public.local_jobs set source_posted_on = current_date + 3 where id = 230`), /source_posted_on_range/)
for (const c of ['occupation_roles', 'source_posted_on'])
  assert.equal((await db.query(`select has_column_privilege('anon', 'public.local_jobs', '${c}', 'select') p`)).rows[0].p, false, `${c} 비공개`)
assert.equal((await db.query(`select has_function_privilege('anon', 'public.job_duplicate_check(bigint)', 'execute') p`)).rows[0].p, false)
assert.equal((await db.query(`select has_function_privilege('anon', 'public.job_identity_attach(bigint,text,text,text,text,text,text[])', 'execute') p`)).rows[0].p, false)
console.log('job_duplicate_check: 최신 공고 우선·일부 직무 겹침(JoyThai)·게시일 불확실 관리자 확인·공개 뒤에만 기존 비공개·직무(세부 코드+이름)·지점(지점 값+좌표)·다중 직무·다중 지점·채용대행사·연쇄 금지·게시일·예전 공고 소급 없음·관리자 3가지 통과')
