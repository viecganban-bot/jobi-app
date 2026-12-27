// 받는 곳 공개(5-1) → 공개 뒤 화면 감사(5-2) → 자동 비공개 연결 검증(작업 그룹 #1503, 대표 2026-12-11 "실제로 탐지하고 자동 비공개 처리하는지 확인").
// 격리 스택 전용 — 운영 DB·운영 열쇠·운영 주소를 쓰지 않는다(로컬 주소가 아니면 시작 전에 중단). 실제로 도는 것:
//   받는 곳의 실제 부품(저장 전 완성 → 등록 입구 ingest_job → 검사표 → DB 공개 함수 job_intake_publish, 서버 열쇠·실제 PostgREST)
//   → 운영과 같은 실행기 그대로(검사표 job-inspect.mjs → 화면 대조 detail-read.mjs SCREEN_CANDIDATES=1 → 검사표 다시, job-ocr-check.yml과 같은 순서)
//   → 실제 브라우저(PC·모바일)가 빌드한 사이트의 공개 상세 화면을 읽는다.
// 가짜인 것: AI 답(급여·근무시간·칸 판정)·위치 조회(확정 핀을 등록 때 함께 줌). 장애는 주입한다(scripts/ci/local-stack-reroute.mjs): 한 공고의 상세 주소만 500 / 자료 조회 전체 500.
// 출력에는 통과 여부·공고 번호·판정 키만 낸다(열쇠·전화번호 숫자는 내지 않는다).
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { ensurePreload, PRELOAD, API, ANON, SERVICE, DB, BASE, local, requireLocalStack, rec, sql, finish } from '../ci/local-stack-kit.mjs'
ensurePreload(import.meta.url)
requireLocalStack()
const state = (id) => JSON.parse(sql(`select jsonb_build_object('active', active, 'inspect', ocr_check->'inspect', 'audit', ocr_check->'screen_audit', 'fresh', (ocr_check->'screen_audit'->>'content_hash') = public.job_inspect_content_hash(j)) from public.local_jobs j where id = ${id}`))
// 화면 대조 기록의 대역(관리자 비공개 상세로 읽는 단계 — 격리 검증에 관리자 로그인을 두지 않음): 화면 대조 실행기와 같은 판정 칸 쓰기 입구(job_judgment_write)·같은 내용 지문 조건으로 쓴다.
const writeAudit = (id, ok, findings) => {
  const n = sql(`select public.job_judgment_write(j.id, jsonb_build_object('expect_content_hash', public.job_inspect_content_hash(j), 'merge', jsonb_build_object('screen_audit',
    jsonb_build_object('content_hash', public.job_inspect_content_hash(j), 'ok', ${ok}, 'checked_at', now(), 'findings', $f$${JSON.stringify(findings)}$f$::jsonb)))) from public.local_jobs j where j.id = ${id}`)
  if (n !== '1') throw new Error(`화면 대조 기록 대역 쓰기 실패(${id}): ${n}`)
}
const publicSees = async (id) => {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(`${API}/rest/v1/local_jobs?select=id&id=eq.${id}`, { headers: { apikey: ANON, authorization: `Bearer ${ANON}` } })
      return r.ok ? (await r.json()).length === 1 : null
    } catch (e) { if (attempt) throw e }   // 끊긴 연결 재사용은 한 번만 다시
  }
}
// 운영과 같은 실행기를 그대로 돌린다(job-ocr-check.yml과 같은 명령). 화면 대조만 브라우저 요청을 격리 스택으로 바꿔 보내는 미리 불러오기를 더한다.
const run = (script, env = {}, more = []) => {
  const r = spawnSync(process.execPath, [...PRELOAD, ...more, script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_DB_URL: DB, BASE_URL: BASE, ...Object.fromEntries(['PLAYWRIGHT_BROWSERS_PATH', 'E2E_CHROMIUM_PATH'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...env } })
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` }
}
const inspect = () => run('scripts/ops/job-inspect.mjs')
const audit = ({ breakIds = [], breakData = false } = {}) => run('scripts/ops/detail-read.mjs',
  { SCREEN_CANDIDATES: '1', LOCAL_API_URL: API, LOCAL_ANON_KEY: ANON, REROUTE_BREAK_JOB_IDS: breakIds.join(','), REROUTE_BREAK_DATA: breakData ? '1' : '' }, ['--import', './scripts/ci/local-stack-reroute.mjs'])
const auditTargets = (out) => Number((out.match(/대상 (\d+)건/) || [])[1] ?? -1)
const tail = (out) => out.trim().split('\n').slice(-6).join(' | ').slice(0, 600)

const RUN = Date.now().toString(36)
const PHONE = '0912345678'
let N, P, D, O
try {
  const { createClient } = await import('@supabase/supabase-js')
  const { finishParts, intakeDb } = await import('../../api/_lib/intake-runtime.mjs')
  const { completeBranch, publishSaved, INSPECT_VERSION } = await import('../../api/_lib/intake-finish.mjs')
  const { buildPayload } = await import('../../api/_lib/intake-store.ts')
  const db = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  // 격리 DB가 등록 때 바깥(위치 확인 서버)을 부르지 않게 출입증을 지운다(격리 DB 전용 — 로컬 주소가 아니면 위에서 이미 중단).
  try { sql(`delete from vault.secrets where name = 'map_r1_hook_token'`) } catch { /* 대역 스키마(PG16 시험 서버)에는 없을 수 있음 */ }

  // ── 준비: 받는 곳의 실제 부품으로 등록·공개(AI 답·위치 조회만 가짜) ──
  const { fillStamps, needsFillSql, classifyNeedSql, benefitHashPrefix, CLASSIFY_MODEL } = await import('../ocr/fill-scope.mjs')
  const { KIND_RULES } = await import('../../src/lib/jobDetailFill.ts')
  const { BENEFIT_CODES } = await import('../../src/lib/aiClassifyGuard.ts')
  const STAMPS = fillStamps(KIND_RULES, readFileSync(new URL('../ocr/detail-fill.mjs', import.meta.url), 'utf8'))
  const asked = (prompt) => JSON.parse(prompt.split('LINES (JSON array; copy each string exactly into "line"):\n')[1].split('\n\nFULL AD:')[0])
  const parts = { ...finishParts(db, { request: async () => { throw new Error('격리 검증에서는 지도 조회를 하지 않는다') } }),
    readPayTime: async () => ({ salary: { salary: '8 - 10 triệu/tháng', period: 'month', evidence: ['8 - 10 triệu/tháng'] }, work: { hours: '8h - 17h', shiftType: 'day' }, reason: 'ok' }),
    classify: async (prompt) => ({ kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [] }),
    fillStamps: () => STAMPS,   // 서버 묶음은 빌드 때 같은 식으로 넣는다(vite.api.config.mjs) — 여기서는 보충 스크립트와 같은 식을 직접 계산
    settleLocation: async () => {} }   // 위치 원본은 등록 때 확정 핀으로 함께 준다 — 위치 조회·중복 판정은 이 검증의 대상이 아니다
  const branchOf = (tag, title) => {
    const company = `CÔNG TY TNHH ${tag} VINA`
    return { source: 'muaban', source_url: `https://src.example/intake-audit/${RUN}/${tag}`, title, company, description: `[source:muaban] ${title}`,
      source_text: [`${company} tuyển công nhân đóng gói`, 'Mô tả công việc:', '- Đóng gói linh kiện điện tử', 'Quyền lợi:', '- Lương 8 - 10 triệu/tháng', 'Thời gian làm việc: 8h - 17h',
        `Địa chỉ: Lô ${tag}, KCN Yên Phong, Bắc Ninh`, `Liên hệ: ${PHONE}`].join('\n'),
      location: `Lô ${tag}, KCN Yên Phong, Bắc Ninh`, employer_phone: PHONE, active: true, occupation_code: '82022', occupation_evidence: 'Đóng gói linh kiện điện tử',
      work_locations: [{ raw_address: `Lô ${tag}, KCN Yên Phong, Bắc Ninh`, lat: 21.2, lng: 105.95, geocode_source: 'google', location_verified: true, address_evidence: `Lô ${tag}, KCN Yên Phong` }] }
  }
  const save = async (tag, title) => {
    const branch = branchOf(`${tag}${RUN}`.toUpperCase(), title)
    if (!(await completeBranch(branch, parts, { imageUrls: [] }))) throw new Error(`저장 전 완성 실패(${tag}): ${branch._finish_failed}`)
    return { branch, id: await intakeDb(db).ingest(buildPayload(branch)) }
  }
  const intake = async (tag, title) => { const { branch, id } = await save(tag, title); return { id, out: await publishSaved(id, branch, parts) } }

  const n = await intake('n', `Tuyển công nhân đóng gói N${RUN}`)
  // 화면에 전화번호가 보이는 공고: 제목에 번호가 든 글(상세 칸의 번호는 화면이 지우지만 제목은 원문 그대로 보인다)
  const p = await intake('p', `Tuyển công nhân đóng gói P${RUN} LH ${PHONE}`)
  const d = await intake('d', `Tuyển công nhân đóng gói D${RUN}`)
  N = n.id; P = p.id; D = d.id
  for (const [k, x] of [['N', n], ['P', p], ['D', d]]) {
    const s = state(x.id)
    rec(`S-${k}`, `받는 곳 공개(${k}): 실제 부품 → ingest_job → job_intake_publish → 공개 + 감사 대상 표시`,
      x.out.published === true && s.active === true && s.inspect?.version === INSPECT_VERSION && s.inspect?.screen_after === true && (await publicSees(x.id)) === true,
      `id ${x.id} · ${JSON.stringify(x.out)} · screen_after ${s.inspect?.screen_after}`)
  }
  // 예전 경로 공고(표시 없음): 등록 → 검사표(화면 대조 대기) → 화면 대조 기록(관리자 비공개 상세로 읽는 단계의 대역 — 격리 스택에 관리자 로그인을 두지 않음) → 검사표가 공개
  const o = await save('o', `Tuyển công nhân đóng gói O${RUN}`)
  O = o.id
  const first = inspect()
  const waiting = state(O)
  writeAudit(O, true, [])
  const second = inspect()
  const so = state(O)
  rec('S-O', '예전 경로 공고(O): 검사표가 화면 대조 뒤 공개, 감사 대상 표시 없음', first.status === 0 && second.status === 0 && waiting.active === false && waiting.inspect?.screen_wait === true && so.active === true && so.inspect?.screen_after !== true,
    `id ${O} · 대조 전 ${waiting.active}/${waiting.inspect?.screen_wait} → 뒤 ${so.active}${so.active ? '' : ' · ' + tail(second.out)}`)

  // ── 0. 등록 뒤 보충이 받는 곳 공고를 다시 판독하지 않는가(#1503 5-4) — 보충 스크립트가 대상을 고르는 바로 그 조건(SQL)으로 본다 ──
  {
    const ids = [N, P, D, O].join(',')
    const fill = sql(`select coalesce(string_agg(j.id::text, ',' order by j.id), '') from public.local_jobs j where j.id in (${ids}) and ${needsFillSql('j', STAMPS)}`)
    const prefix = benefitHashPrefix(CLASSIFY_MODEL(), BENEFIT_CODES).replace(/'/g, "''")
    const classify = sql(`select coalesce(string_agg(id::text, ',' order by id), '') from public.local_jobs where id in (${ids}) and ${classifyNeedSql(`'${prefix}'`)}`)
    rec('F1', '상세요강 보충(detail-fill)의 대상 조건: 받는 곳 공고 3건은 대상이 아니고(다시 만들기·급여·근무시간 AI 없음), 예전 경로 공고만 대상', fill === String(O), `대상 ${fill || '없음'} (예전 경로 공고 ${O})`)
    rec('F2', '복리후생 판정(ai-classify)의 대상 조건: 받는 곳 공고 3건은 대상이 아니고(AI 없음), 예전 경로 공고만 대상', classify === String(O), `대상 ${classify || '없음'}`)
  }

  // ── 1. 검사표(예전 실행기)가 받는 곳 공고를 다시 기록해도 공개·표시가 그대로인가 ──
  {
    const s = [N, P, D].map(state)
    // job-ocr-check.yml은 검사표가 낸 '화면 대조 대기' 건수가 0이 아닐 때만 화면 대조 단계를 돌린다 — 받는 곳이 공개한 공고가 그 건수에 들어가야 감사가 시작된다
    rec('L2', '검사표가 감사 대상 건수(화면 대조 대기)에 받는 곳 공고 3건을 센다 — 운영 워크플로의 화면 대조 단계가 시작되는 조건', /화면 대조 대기 3건/.test(second.out), (second.out.match(/화면 대조 대기 \d+건/) || ['건수 줄 없음'])[0])
    rec('L1', '검사표가 받는 곳 공고를 자기 판으로 다시 기록해도 공개 유지 + 감사 대상 표시(screen_after) 유지',
      s.every((x) => x.active === true && x.inspect?.screen_after === true && String(x.inspect?.version).startsWith('inspect-v1:')), s.map((x) => `${x.active}/${x.inspect?.version}/${x.inspect?.screen_after}`).join(' '))
  }

  // ── 2. 조회 장애(사이트 첫 화면은 뜨는데 모든 상세 화면이 안 뜸): 한 공고의 오류로 기록하지 않고 아무것도 내리지 않는다 ──
  {
    const a0 = audit({ breakData: true })
    const i0 = inspect()
    const s = [N, P, D, O].map(state)
    rec('M1', '조회 장애 중 감사: 어떤 공고에도 열기 실패를 기록하지 않고(다른 공고 상세도 안 열림) 실행은 실패로 끝나 알린다',
      a0.status === 1 && [N, P, D].map(state).every((x) => !x.audit) && /화면 열기 실패/.test(a0.out), `종료 ${a0.status} · 기록 ${s.slice(0, 3).map((x) => (x.audit ? '있음' : '없음')).join('/')}`)
    rec('M2', '조회 장애 뒤 검사표를 돌려도 모두 공개 그대로(한꺼번에 내려가지 않음)', i0.status === 0 && s.every((x) => x.active === true), s.map((x) => x.active).join('/'))
  }

  // ── 3. 화면 감사(운영 실행기 그대로, 실제 브라우저): 대상은 표시 있는 공개 공고 3건뿐 ──
  const a1 = audit({ breakIds: [D] })
  rec('A1', '화면 감사 실행: 대상 = 받는 곳이 공개한 3건(예전 경로 공고 O는 대상 아님)', auditTargets(a1.out) === 3 && !new RegExp(`sb-${O}\\b`).test(a1.out), `대상 ${auditTargets(a1.out)}건 · 종료 ${a1.status} · ${tail(a1.out)}`)
  rec('A2', '감사 출력에 전화번호 숫자가 없다(가린 글자만)', !a1.out.includes(PHONE) && !a1.out.includes(PHONE.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3')))
  {
    const [sn, sp, sd, so2] = [N, P, D, O].map(state)
    const keys = (x) => (x.audit?.findings ?? []).filter((f) => f.sure).map((f) => f.key)
    rec('A3', '정상 공고(N): 확정 오류 없음으로 기록', sn.fresh === true && sn.audit?.ok === true, `확정 오류 ${JSON.stringify(keys(sn))} · 불명확 ${(sn.audit?.findings ?? []).filter((f) => !f.sure).map((f) => f.key).join(',') || '없음'}`)
    rec('A4', '전화번호 노출(P): 실제 화면에서 phone_visible 확정 오류로 탐지', sp.fresh === true && keys(sp).includes('phone_visible'), `확정 오류 ${JSON.stringify(keys(sp))}`)
    rec('A5', '기록에는 가린 번호만 남는다(숫자 원문 없음)', !JSON.stringify(sp.audit ?? {}).includes(PHONE) && /•/.test(JSON.stringify(sp.audit ?? {})))
    rec('A6', '상세 화면 안 뜸(D): 두 번 다 안 열리고 다른 공고 상세는 열림 → open 확정 오류로 기록', sd.fresh === true && keys(sd).includes('open'), `확정 오류 ${JSON.stringify(keys(sd))}`)
    rec('A7', '감사 직후(검사표 전)에는 아직 아무것도 내리지 않는다 + 예전 경로 공고는 감사 기록이 그대로', [sn, sp, sd, so2].every((x) => x.active === true) && so2.audit?.ok === true)
  }

  // ── 4. 검사표 다시: 두 확정 오류만 자동 비공개 ──
  const i2 = inspect()
  {
    const [sn, sp, sd, so2] = [N, P, D, O].map(state)
    const held = (x) => (x.inspect?.items ?? []).find((i) => i.key === 'public')?.detail === '검사 실패로 비공개 보류'
    rec('T1', '전화번호 노출 공고(P) 자동 비공개 + 검사 실패 보류로 남음', i2.status === 0 && sp.active === false && held(sp) && sp.inspect?.screen_after === true, `active ${sp.active}${i2.status === 0 ? '' : ' · ' + tail(i2.out)}`)
    rec('T2', '상세 화면 안 뜨는 공고(D) 자동 비공개 + 검사 실패 보류로 남음', sd.active === false && held(sd), `active ${sd.active}`)
    rec('T3', '정상 공고(N)·예전 경로 공고(O)는 공개 그대로', sn.active === true && so2.active === true)
    rec('T4', '내린 공고는 공개 조회(anon)에서 사라지고 정상 공고는 보인다', (await publicSees(P)) === false && (await publicSees(D)) === false && (await publicSees(N)) === true && (await publicSees(O)) === true)
  }

  // ── 5. 예전 경로 공고는 같은 확정 오류 기록이 있어도 내리지 않는다(기존 공고 보호) ──
  {
    writeAudit(O, false, [{ key: 'phone_visible', sure: true, device: 'PC', detail: '상세 화면에 전화번호가 보임: •••• ••• 678' }])
    const i3 = run('scripts/ops/job-inspect.mjs', { INSPECT_FULL: '1' })
    const so3 = state(O)
    rec('G1', '예전 경로 공고(O)는 전화번호 노출 확정 기록이 있어도 자동으로 내리지 않는다(공개 유지, 알리기만)', i3.status === 0 && so3.active === true && so3.inspect?.publishable === false, `active ${so3.active} · publishable ${so3.inspect?.publishable}`)
  }

  // ── 6. 되풀이: 다시 돌려도 감사한 공고를 또 감사하지 않고 상태가 그대로 ──
  {
    const a2 = audit()
    const i4 = inspect()
    const [sn, sp, sd] = [N, P, D].map(state)
    rec('R1', '다시 실행: 이미 감사한 공개 공고(N)는 대상이 아니고 상태 유지', !new RegExp(`화면 대조 sb-${N}\\b`).test(a2.out) && i4.status === 0 && sn.active === true && sp.active === false && sd.active === false, `대상 ${auditTargets(a2.out)}건`)
  }
} catch (e) { rec('X0', '검증 실행', false, String(e?.message ?? e).slice(0, 300)) }

finish('받는 곳 공개 → 공개 뒤 화면 감사 → 자동 비공개(격리 스택)')
