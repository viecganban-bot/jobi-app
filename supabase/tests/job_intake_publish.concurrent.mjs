// 20261211100000_job_intake_publish.sql — 실제 migration 전체를 올린 시험용 PostgreSQL에서 하는 시험(#1503 5-1). 운영 DB 접속 없음.
// 실행: PG_TEST_URL=<폐기용 서버> node supabase/tests/job_intake_publish.concurrent.mjs  (CI는 check-postgres-migrations.sh가 이름 규칙으로 호출)
// 확인하는 것: ① 받는 곳(서버 열쇠)이 방금 등록한 수집 공고만, 검사 기록과 함께 공개된다 ② 범위 밖 공고·권한 없는 역할·바뀐 공고·핀 없는 공고는 아무것도 쓰지 않는다
// ③ 지문(내용·사진·대조 칸)은 DB가 계산해 기존 검사표·OCR 단계가 그대로 '이미 처리함'으로 본다 ④ 기존 공개 트리거(R7 사진 대조 등)가 막으면 비공개로 남는다.
// ⑤ 받는 곳의 실제 부품(저장 전 완성·검사표·공개 요청, api/_lib/intake-finish.mjs)이 만든 묶음이 이 함수와 기존 트리거를 통과해 공개된다(8번 — AI·위치 조회만 가짜).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { makeChain } from './lib/pg-chain.mjs'
import { IDS, jobPayload, callSql, lastNum, isErr } from './lib/pg-race.mjs'

// 8번이 TypeScript 부품을 불러오므로, 그 준비(글자 벗기기·확장자 없는 불러오기) 없이 실행됐으면 같은 파일을 준비와 함께 다시 실행한다(CI는 이 파일을 node로 바로 부른다).
if (!process.execArgv.some((a) => a.includes('ts-extensionless-register'))) {
  const again = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs', fileURLToPath(import.meta.url)], { stdio: 'inherit' })
  process.exit(again.status ?? 1)
}

const c = await makeChain()
const opened = []
const sess = (n) => { const s = c.sess(n); opened.push(s); return s }
try {
  assert.ok(c.has(`to_regprocedure('public.job_intake_publish(bigint,jsonb)') is not null`), '함수가 올라와 있어야 함')
  c.admin(`do $r$ begin if not exists (select from pg_roles where rolname = 'authenticator') then create role authenticator nologin; end if; end $r$;
    grant anon, authenticated, service_role to authenticator;
    insert into auth.users(id) values ('${IDS.E1}') on conflict do nothing;
    insert into public.account_statuses(user_id,status) values ('${IDS.E1}','active') on conflict (user_id) do update set status='active';
    insert into public.account_roles(user_id,role) values ('${IDS.E1}','employer') on conflict (user_id) do update set role=excluded.role;`)

  const as = async (role, sub, sql) => { const S = sess('s'); await S.begin(role, sub); const out = await S.run(sql); await S.run(isErr(out) ? 'rollback' : 'commit'); S.close(); return out }
  const OCC = { occupation_code: '82022', occupation_evidence: 'làm linh kiện tai nghe' }
  const PIN = (tag) => [{ raw_address: `Lô ${tag}, KCN Yên Phong, Bắc Ninh`, lat: 21.2, lng: 105.95, geocode_source: 'google', location_verified: true, address_evidence: `Lô ${tag}, KCN Yên Phong` }]
  const job = (tag, o = {}) => jobPayload(tag, { channel: 'crawler_muaban', source_url: `https://src.example/${tag}`, source_text: `CTY ${tag} tuyển làm linh kiện tai nghe tại KCN Yên Phong`,
    description: 'Công nhân lắp ráp linh kiện tai nghe tại nhà máy, làm theo ca', ...OCC, work_locations: PIN(tag), ...o })
  const register = async (tag, o) => { const out = await as('service_role', null, callSql(job(tag, o))); assert.ok(!isErr(out), `등록 실패(${tag}): ${out}`); return lastNum(out) }
  const row = (id) => JSON.parse(c.scalar(`select jsonb_build_object('active', active, 'hold', ocr_check->>'inspect_hold', 'inspect', ocr_check->'inspect', 'check', ocr_check, 'ocr_text', ocr_text,
    'updated_at', updated_at, 'hash', public.job_inspect_content_hash(l)) from public.local_jobs l where id = ${id}`))
  const INSPECT = { version: 'intake-test', publishable: true, ok: true, checked_at: '2026-12-11T00:00:00.000Z', items: [{ key: 'pin', label: '지도 핀', ok: true }, { key: 'public', label: '공개됨', ok: true }] }
  const publish = async (id, p, role = 'service_role', sub = null) => {
    const out = await as(role, sub, `select public.job_intake_publish(${id}, $j$${JSON.stringify(p)}$j$::jsonb);`)
    return isErr(out) ? out : JSON.parse(out.trim().split('\n').filter(Boolean).pop())
  }
  const body = (id, o = {}) => ({ expect_updated_at: row(id).updated_at, inspect: INSPECT, ...o })

  // ── 1. 정상: 방금 등록한 수집 공고 → 비공개+검사 대기 → 검사 기록과 함께 공개 ──
  {
    const id = await register('ok1')
    const before = row(id)
    assert.deepEqual([before.active, before.hold, before.inspect], [false, 'true', null], '등록 직후는 비공개 + 검사 대기(기존 동작 그대로)')
    assert.deepEqual(await publish(id, body(id, { detail_fill: { mode: 'rebuild', unclassified: [] }, benefits_ai: { applied: [] } })), { published: true })
    const after = row(id)
    assert.equal(after.active, true, '공개됨')
    assert.equal(after.hold, null, '검사 대기 표지 제거')
    assert.equal(after.inspect.content_hash, after.hash, '검사 기록의 내용 지문은 DB가 계산한 지금 내용 지문')
    assert.equal(after.inspect.publishable, true)
    assert.equal(after.check.detail_fill.mode, 'rebuild', '상세 채우기 기록을 합침')
    assert.deepEqual(after.check.benefits_ai, { applied: [] }, '복리후생 판정 기록을 합침')
    // 한 번 공개된 공고는 다시 쓸 수 없다
    assert.deepEqual(await publish(id, body(id)), { published: false, reason: 'not_new_intake' })
    // 기존 검사표(DB 소유자)가 같은 공고를 다시 기록해도 그대로 공개(지문 일치)
    c.admin(`update public.local_jobs l set ocr_check = ocr_check || jsonb_build_object('inspect', (ocr_check->'inspect') || '{"version":"inspect-v1:x"}'::jsonb) where id = ${id}`)
    assert.equal(row(id).active, true)
  }

  // ── 2. 권한: 서버 열쇠만 ──
  {
    const id = await register('perm')
    for (const [role, sub] of [['anon', null], ['authenticated', IDS.E1]]) {
      assert.match(String(await publish(id, body(id), role, sub)), /permission denied for function job_intake_publish/, `${role}는 실행 거부`)
    }
    assert.equal(row(id).active, false)
  }

  // ── 3. 범위 밖 공고는 쓰지 않는다 ──
  {
    // 관리자 경로 공고
    const adm = lastNum(await as('service_role', null, callSql(jobPayload('adm', { channel: 'admin', source_text: 'CTY adm tuyển làm linh kiện tai nghe', description: 'Công nhân lắp ráp linh kiện tai nghe tại nhà máy', source_url: 'https://src.example/adm', ...OCC }))))
    assert.ok(adm > 0)
    assert.deepEqual(await publish(adm, body(adm)), { published: false, reason: 'not_new_intake' }, '관리자 공고는 대상 아님')
    // 고용주 공고
    const empOut = await as('authenticated', IDS.E1, callSql(jobPayload('emp', { employer_id: IDS.E1, description: 'Công nhân lắp ráp linh kiện tai nghe tại nhà máy' })))
    const emp = lastNum(empOut)
    assert.ok(emp > 0, `고용주 등록 실패: ${empOut}`)
    assert.deepEqual(await publish(emp, body(emp)), { published: false, reason: 'not_new_intake' }, '고용주 공고는 대상 아님')
    // 등록한 지 10분 넘은 보류 공고(기존 검사표 몫)
    const old = await register('old')
    c.admin(`alter table public.local_jobs disable trigger user; update public.local_jobs set created_at = now() - interval '11 minutes' where id = ${old}; alter table public.local_jobs enable trigger user;`)
    assert.deepEqual(await publish(old, body(old)), { published: false, reason: 'not_new_intake' }, '오래된 보류 공고는 대상 아님')
    // 이미 검사 기록이 있는 공고(기존 검사표가 실패로 기록)
    const seen = await register('seen')
    c.admin(`update public.local_jobs set ocr_check = ocr_check || '{"inspect":{"publishable":false}}'::jsonb where id = ${seen}`)
    assert.deepEqual(await publish(seen, body(seen)), { published: false, reason: 'not_new_intake' }, '이미 검사된 공고는 대상 아님')
    // 관리자가 숨긴 공고
    const hid = await register('hid')
    c.admin(`update public.local_jobs set admin_hidden = true where id = ${hid}`)
    assert.deepEqual(await publish(hid, body(hid)), { published: false, reason: 'not_new_intake' }, '관리자 숨김은 대상 아님')
    // 연락처가 없어 공개 게이트가 막은 공고: 검사 대기 표지가 없다 → 대상 아님
    const gate = await register('gate', { employer_phone: '' })
    assert.equal(row(gate).hold, null)
    assert.deepEqual(await publish(gate, body(gate)), { published: false, reason: 'not_new_intake' }, '공개 게이트가 막은 공고는 대상 아님')
    assert.deepEqual(await publish(999999, { expect_updated_at: '2026-01-01T00:00:00Z', inspect: INSPECT }), { published: false, reason: 'missing' })
    for (const id of [adm, emp, old, seen, hid, gate]) assert.equal(row(id).active, false, `#${id} 비공개 그대로`)
  }

  // ── 4. 읽은 뒤 바뀜·검사 실패·핀 없음·직업분류 없음 ──
  {
    const id = await register('chg')
    const stale = body(id)
    c.admin(`update public.local_jobs set title = 't-chg 2' where id = ${id}`)
    assert.notEqual(row(id).updated_at, stale.expect_updated_at, '수정하면 updated_at이 바뀐다')
    assert.deepEqual(await publish(id, stale), { published: false, reason: 'changed' }, '읽은 뒤 바뀐 공고는 쓰지 않음')
    assert.deepEqual(await publish(id, body(id, { inspect: { ...INSPECT, publishable: false } })), { published: false, reason: 'not_publishable' })
    assert.deepEqual([row(id).active, row(id).inspect], [false, null], '검사 기록도 쓰지 않음')

    const nopin = await register('nopin', { work_locations: [{ raw_address: 'Lô X, KCN Yên Phong, Bắc Ninh' }] })
    assert.deepEqual(await publish(nopin, body(nopin)), { published: false, reason: 'no_pin' }, '확정 좌표 핀이 없으면 공개하지 않음')
    assert.equal(row(nopin).active, false)

    const noocc = await register('noocc', { occupation_code: null, occupation_evidence: null })
    assert.deepEqual(await publish(noocc, body(noocc)), { published: false, reason: 'unclassified' }, '직업 코드가 없으면 공개하지 않음')
    assert.equal(row(noocc).active, false)
  }

  // ── 5. 사진 공고: 포스터 대조 기록 필수, 지문은 DB가 계산, 기존 R7 트리거가 그대로 판정 ──
  {
    const images = ['facebook/aaaa.jpg']
    const check = { status: 'ok', reader: 'ai-v1', compare_version: 'source-aware-v3', checked_at: '2026-12-11T00:00:00.000Z', mismatches: [] }
    const a = await register('img1', { images })
    assert.deepEqual(await publish(a, body(a)), { published: false, reason: 'ocr_required' }, '사진이 있는데 대조 기록이 없으면 공개하지 않음')
    assert.deepEqual(await publish(a, body(a, { ocr: { text: 'x', check: { ...check, status: 'mismatch' } } })), { published: false, reason: 'ocr_mismatch' })
    assert.equal(row(a).check?.status, undefined, '불일치는 기록하지 않음(기존 OCR 단계가 다시 대조·보류)')
    assert.deepEqual(await publish(a, body(a, { ocr: { text: 'CTY img1 tuyển dụng\nLương 8 triệu', check } })), { published: true })
    const r = row(a)
    assert.equal(r.active, true)
    assert.equal(r.ocr_text, 'CTY img1 tuyển dụng\nLương 8 triệu', '포스터 글자 저장')
    assert.equal(r.inspect.content_hash, r.hash, '내용 지문은 포스터 글자까지 넣어 계산')
    assert.equal(c.scalar(`select (ocr_check->>'images_hash' = md5(images::text))::text || '/' || (ocr_check->>'compared_hash' = md5(to_jsonb(array[employer_phone, contact_zalo, salary, contact_name, company, age_min::text, age_max::text])::text))::text from public.local_jobs where id = ${a}`),
      'true/true', '사진·대조 칸 지문은 기존 OCR 단계와 같은 식')
    // 글자 없는 사진(no_text)은 검사표는 통과지만 기존 R7 트리거가 공개를 막는다 → 비공개로 남고 기록을 실제 상태로 맞춤
    const b = await register('img2', { images })
    assert.deepEqual(await publish(b, body(b, { ocr: { text: '', check: { ...check, status: 'no_text' } } })), { published: false, reason: 'held_by_rule', gate: 'ok', duplicate: null })
    const rb = row(b)
    assert.equal(rb.active, false, '기존 공개 규정이 막으면 비공개')
    assert.equal(rb.inspect.ok, false)
    assert.equal(rb.inspect.items.find((i) => i.key === 'public').detail, '다른 공개 규정이 비공개 유지')
    assert.equal(rb.inspect.items[0].key, 'pin', '항목 순서 유지')
    // 받지 않는 키
    const d = await register('img3', { images })
    assert.match(String(await publish(d, body(d, { ocr: { text: 'x', check: { ...check, images_hash: 'forged' } } }))), /ocr\.check가 받지 않는 키 images_hash/, '지문을 넘겨받지 않음')
  }

  // ── 6. 입력 모양 ──
  {
    const id = await register('shape')
    assert.match(String(await publish(id, { ...body(id), active: true })), /받지 않는 키 active/)
    assert.match(String(await publish(id, { expect_updated_at: row(id).updated_at })), /inspect\(검사 기록\)가 필요함/)
    assert.match(String(await publish(id, { inspect: INSPECT })), /expect_updated_at이 필요함/)
    assert.match(String(await publish(id, body(id, { detail_fill: 'x' }))), /detail_fill 는 객체/)
    assert.equal(row(id).active, false)
  }

  // ── 7. 서버 열쇠는 여전히 검사 기록을 직접 쓸 수 없다(R7 그대로) ──
  {
    const id = await register('r7')
    const out = await as('service_role', null, `select public.job_judgment_write(${id}, '{"merge":{"inspect":{"publishable":true}},"active":true}'::jsonb);`)
    assert.match(out, /job_rule_R7/, '판정 칸 입구로는 서버 열쇠가 검사 기록을 못 씀')
    assert.equal(row(id).active, false)
  }
  // ── 8. 받는 곳 흐름: 저장 전 완성 → 등록 입구 → 검사표 → 공개 함수(실제 부품, AI·위치 조회만 가짜) ──
  {
    const { completeBranch, publishSaved, INSPECT_VERSION } = await import('../../api/_lib/intake-finish.mjs')
    const { buildPayload } = await import('../../api/_lib/intake-store.ts')
    const source = (tag) => [`CÔNG TY TNHH ${tag} VINA tuyển công nhân đóng gói`, 'Mô tả công việc:', '- Đóng gói linh kiện điện tử', 'Quyền lợi:', '- Lương 8 - 10 triệu/tháng', '- Có xe đưa đón công nhân',
      'Thời gian làm việc: 8h - 17h', `Địa chỉ: Lô ${tag}, KCN Yên Phong, Bắc Ninh`, 'Liên hệ: 0912345678'].join('\n')
    const asked = (prompt) => JSON.parse(prompt.split('LINES (JSON array; copy each string exactly into "line"):\n')[1].split('\n\nFULL AD:')[0])
    const ai = {
      readImage: async (url) => `${url.split('/').pop().split('.')[0]} VINA\nLương 8 - 10 triệu/tháng\nLiên hệ: 0912345678`,
      readPayTime: async () => ({ salary: { salary: '8 - 10 triệu/tháng', period: 'month', evidence: ['8 - 10 triệu/tháng'] }, work: { hours: '8h - 17h', shiftType: 'day' }, reason: 'ok' }),
      classify: async (prompt) => ({ kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [{ code: 'shuttle_bus', evidence: 'Có xe đưa đón công nhân' }] }),
      lineKinds: async () => Object.fromEntries(JSON.parse(c.scalar(`select coalesce(jsonb_agg(jsonb_build_array(line_key, section, decided_by)), '[]') from public.detail_line_kinds`)).map(([k, section, by]) => [k, { section, by }])),
      saveLineKinds: async (rows) => { for (const r of rows) assert.ok(!isErr(await as('service_role', null, `insert into public.detail_line_kinds(line_key, section, example, decided_by) values ($a$${r.line_key}$a$, '${r.section}', $a$${r.example}$a$, 'ai') on conflict (line_key) do nothing;`))) },
    }
    // 저장된 줄 읽기 — 검사표 실행기(scripts/ops/job-inspect.mjs selectJobs)와 같은 식으로 핀을 본다(받는 곳은 같은 것을 REST로 읽는다)
    const readRow = async (id) => {
      const out = await as('service_role', null, `select to_jsonb(j) || jsonb_build_object(
          'addresses', coalesce((select jsonb_agg(w.raw_address) from public.job_work_locations w where w.job_id = j.id), '[]'::jsonb),
          'pin', (select case when bool_or(w.point_kind = 'exact' and w.location_verified) then 'exact' when bool_or(w.point_kind = 'gate') then 'gate'
                    when bool_or(w.point_kind in ('exact','area') and w.lat is not null) then 'area' end from public.job_work_locations w where w.job_id = j.id),
          'unlocated_reason', (select u.reason from public.map_r1_unlocated u where u.job_id = j.id),
          'image_count', coalesce(jsonb_array_length(case when jsonb_typeof(j.images) = 'array' then j.images end), 0), 'ocr_status', j.ocr_check->>'status')
        from public.local_jobs j where j.id = ${id};`)
      assert.ok(!isErr(out), out)
      return JSON.parse(out.trim().split('\n').filter(Boolean).pop())
    }
    const db = { settleLocation: async () => {}, readRow, backup: async () => {}, publish: (job, p) => publish(job, p) }
    const flow = async (tag, over = {}, imageUrls = []) => {
      const branch = { source: 'muaban', source_url: `https://src.example/${tag}`, title: `Tuyển công nhân đóng gói ${tag}`, company: `CÔNG TY TNHH ${tag} VINA`,
        description: '[source:muaban] Tuyển công nhân đóng gói', source_text: source(tag), location: `Lô ${tag}, KCN Yên Phong, Bắc Ninh`, employer_phone: '0912345678', active: true,
        occupation_code: '82022', occupation_evidence: 'Đóng gói linh kiện điện tử', work_locations: PIN(tag), ...over }
      assert.equal(await completeBranch(branch, ai, { imageUrls }), true, `저장 전 완성(${tag}): ${branch._finish_failed}`)
      const saved = await as('service_role', null, callSql(buildPayload(branch)))
      assert.ok(!isErr(saved), `등록 실패(${tag}): ${saved}`)
      const id = lastNum(saved)
      return { id, out: await publishSaved(id, branch, db), branch }
    }
    // 사진 없는 공고
    const a = await flow('flow1')
    assert.deepEqual(a.out, { published: true }, `받는 곳 흐름 공개: ${JSON.stringify(a.out)}`)
    const ra = row(a.id)
    assert.deepEqual([ra.active, ra.hold, ra.inspect.version, ra.inspect.publishable, ra.inspect.content_hash === ra.hash], [true, null, INSPECT_VERSION, true, true], '공개 + 검사 기록(내용 지문 일치)')
    assert.deepEqual([ra.check.detail_fill.mode, ra.check.detail_fill.unclassified, ra.check.benefits_ai.applied], ['rebuild', [], ['shuttle_bus']], '상세 채우기·복리후생 기록')
    assert.ok(c.has(`(select salary = '8 - 10 triệu/tháng' and salary_min = 8000000 and salary_max = 10000000 and hours = '8h - 17h' and shuttle_bus and description like '[source:muaban] %Đóng gói linh kiện điện tử%' from public.local_jobs where id = ${a.id})`), '저장 전 완성한 칸이 그대로 저장됨')
    // 사진 있는 공고: 포스터 대조 기록과 함께 공개(R7 통과)
    const b = await flow('flow2', { images: ['facebook/flow2.jpg'] }, ['https://store.example/flow2.jpg'])
    assert.deepEqual(b.out, { published: true }, `사진 공고 공개: ${JSON.stringify(b.out)}`)
    const rb = row(b.id)
    assert.deepEqual([rb.active, rb.check.status, rb.check.reader, rb.ocr_text.includes('flow2 VINA')], [true, 'ok', 'ai-v1', true], '포스터 대조 기록·글자 저장')
    assert.equal(rb.check.images_hash, c.scalar(`select md5(images::text) from public.local_jobs where id = ${b.id}`), '사진 지문은 DB가 계산')
    // 포스터와 어긋난 연락처: 검사표에서 멈추고 비공개로 남는다(기존 처리가 이어받음)
    const bad = await flow('flow3', { images: ['facebook/flow3.jpg'], employer_phone: '0999888777', source_text: source('flow3').replace('0912345678', 'hỏi sau') }, ['https://store.example/flow3.jpg'])
    assert.deepEqual([bad.out.published, bad.out.reason, row(bad.id).active, row(bad.id).inspect], [false, 'inspect_failed', false, null], `불일치는 공개 요청 안 함: ${JSON.stringify(bad.out)}`)
    // 중복 판정이 공개 전에 '중복'으로 정한 공고: DB의 기존 중복 보류가 막고 사유가 돌아온다(받는 곳은 공개 요청 전에 중복 판정을 먼저 한다)
    const dupDb = { ...db, settleLocation: async (id) => { c.admin(`update public.local_jobs set duplicate_status = 'duplicate' where id = ${id}`) } }
    const branch = { source: 'muaban', source_url: 'https://src.example/flow4', title: 'Tuyển công nhân đóng gói flow4', company: 'CÔNG TY TNHH flow4 VINA', description: '[source:muaban] Tuyển công nhân đóng gói',
      source_text: source('flow4'), location: 'Lô flow4, KCN Yên Phong, Bắc Ninh', employer_phone: '0912345678', active: true, occupation_code: '82022', occupation_evidence: 'Đóng gói linh kiện điện tử', work_locations: PIN('flow4') }
    assert.equal(await completeBranch(branch, ai, {}), true)
    const dupId = lastNum(await as('service_role', null, callSql(buildPayload(branch))))
    const held = await publishSaved(dupId, branch, dupDb)
    assert.deepEqual([held.published, held.reason, held.duplicate, row(dupId).active], [false, 'held_by_rule', 'duplicate', false], `중복 보류는 공개되지 않음: ${JSON.stringify(held)}`)
  }
  // ── 9. 공개 못 함(검사 실패·핀 없음·직업분류 없음)이어도 이미 읽은 기록은 남긴다(2026-12-14 20261214130000 — 저장 뒤 보충이 같은 사진·원문을 AI로 다시 읽지 않게) ──
  //      공개·검사 기록은 쓰지 않고 검사 대기 표지는 그대로, 불일치 대조는 기록하지 않음, 범위 밖·바뀐 공고는 여전히 아무것도 안 씀.
  {
    const images = ['facebook/rec.jpg']
    const check = { status: 'ok', reader: 'ai-v1', compare_version: 'source-aware-v3', checked_at: '2026-12-14T00:00:00.000Z', mismatches: [] }
    const records = { detail_fill: { mode: 'rebuild', by: 'intake', unclassified: [] }, benefits_ai: { by: 'intake', applied: [] } }
    // 직업분류 없음(실제 사례: 서비스 공고 AI '분류 불가') — 사진 공고
    const occ = await register('rec-occ', { occupation_code: null, occupation_evidence: null, images })
    assert.deepEqual(await publish(occ, body(occ, { ...records, ocr: { text: 'CTY rec-occ tuyển dụng', check } })), { published: false, reason: 'unclassified', recorded: true })
    const r1 = row(occ)
    assert.deepEqual([r1.active, r1.inspect, r1.ocr_text, r1.check.status, r1.check.detail_fill.by, r1.check.benefits_ai.by], [false, null, 'CTY rec-occ tuyển dụng', 'ok', 'intake', 'intake'], '기록만 남고 비공개·검사 기록 없음')
    assert.equal(c.scalar(`select (ocr_check->>'images_hash' = md5(images::text))::text from public.local_jobs where id = ${occ}`), 'true', '사진 지문은 DB가 계산(기존 OCR 단계가 이미 대조함으로 봄)')
    assert.deepEqual(await publish(occ, body(occ, records)), { published: false, reason: 'not_new_intake' }, '한 번 기록한 사진 공고는 다시 쓰지 않음')
    // 핀 없음 — 사진 없는 공고: 검사 대기 표지 그대로
    const nopin = await register('rec-pin', { work_locations: [{ raw_address: 'Lô R, KCN Yên Phong, Bắc Ninh' }] })
    assert.deepEqual(await publish(nopin, body(nopin, records)), { published: false, reason: 'no_pin', recorded: true })
    assert.deepEqual([row(nopin).active, row(nopin).hold, row(nopin).inspect, row(nopin).check.detail_fill.mode], [false, 'true', null, 'rebuild'], '검사 대기 표지 유지')
    // 검사 실패 + 대조 불일치: 상세 기록만, 불일치 대조는 기록하지 않음
    const bad = await register('rec-bad', { images })
    assert.deepEqual(await publish(bad, body(bad, { ...records, inspect: { ...INSPECT, publishable: false }, ocr: { text: 'x', check: { ...check, status: 'mismatch' } } })), { published: false, reason: 'not_publishable', recorded: true })
    assert.deepEqual([row(bad).active, row(bad).ocr_text, row(bad).check.status, row(bad).check.detail_fill.mode], [false, null, undefined, 'rebuild'], '불일치는 기록 안 함')
    // 범위 밖(관리자 숨김)·읽은 뒤 바뀜은 여전히 아무것도 쓰지 않음
    const hid = await register('rec-hid', { occupation_code: null, occupation_evidence: null })
    c.admin(`update public.local_jobs set admin_hidden = true where id = ${hid}`)
    assert.deepEqual(await publish(hid, body(hid, records)), { published: false, reason: 'not_new_intake' })
    assert.equal(row(hid).check.detail_fill, undefined)
    const chg = await register('rec-chg', { occupation_code: null, occupation_evidence: null })
    const stale = body(chg, records)
    c.admin(`update public.local_jobs set title = 't-rec 2' where id = ${chg}`)
    assert.deepEqual(await publish(chg, stale), { published: false, reason: 'changed' })
    assert.equal(row(chg).check.detail_fill, undefined)
    // 그 뒤 직업분류가 채워지면 기존 검사표(DB 소유자)가 그대로 공개할 수 있다 — 기록이 공개를 막지 않음
    c.admin(`update public.local_jobs set occupation_code = '82022', occupation_evidence = 'làm linh kiện tai nghe' where id = ${occ}`)
    c.admin(`update public.local_jobs l set ocr_check = ocr_check || jsonb_build_object('inspect', jsonb_build_object('version','inspect-v1:x','publishable',true,'ok',true,'items','[]'::jsonb,'content_hash', public.job_inspect_content_hash(l))), active = true where id = ${occ}`)
    assert.equal(row(occ).active, true, '기존 검사표 경로로 공개')
  }
  console.log('job_intake_publish: 실제 PostgreSQL 시험 통과')
} finally {
  for (const s of opened) { try { s.close() } catch {} }
  c.drop()
}
