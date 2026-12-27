// 격리 실제 스택 E2E(대표 2026-11-26 지시 5·6번): 실제 GoTrue 로그인 + 실제 PostgREST 권한 + 웹·앱 화면까지 이어서 확인한다.
// 운영 DB·운영 열쇠는 쓰지 않는다 — 로컬 스택(127.0.0.1) 주소·로컬 열쇠만 받고, 아니면 시작 전에 중단한다.
// 웹 코드는 운영 Supabase 주소가 고정돼 있어, 브라우저의 그 주소 요청을 로컬 스택으로 바꿔 보낸다(앱 코드 변경 없음). 운영 주소로는 한 건도 나가지 않는다(바꿔 보내거나 막음).
// 출력에는 상태 코드·오류 코드·통과 여부만 낸다(토큰·열쇠·계정 비밀번호는 내지 않는다).
import { openEmailLogin } from './web-login.mjs'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const API = process.env.LOCAL_API_URL, ANON = process.env.LOCAL_ANON_KEY, SERVICE = process.env.LOCAL_SERVICE_KEY, DB = process.env.LOCAL_DB_URL
const BASE = process.env.BASE_URL, SHOTS = process.env.SCREENSHOT_DIR || 'isolated-stack-proof'
if (![API, DB].every((u) => u && /(127\.0\.0\.1|localhost)/.test(u)) || !ANON || !SERVICE) { console.error('로컬 격리 스택 주소·열쇠(LOCAL_API_URL·LOCAL_DB_URL·LOCAL_ANON_KEY·LOCAL_SERVICE_KEY)가 필요 — 로컬이 아니면 중단'); process.exit(2) }
mkdirSync(SHOTS, { recursive: true })
const PROD_HOST = 'edhuesdnuxlbcfephutq.supabase.co'
const results = []
const rec = (id, label, pass, note = '') => { results.push({ id, label, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${label}${note ? ' — ' + note : ''}`) }
const observe = (id, label, note) => { results.push({ id, label, pass: null, note }); console.log(`OBSERVE ${id} ${label} — ${note}`) }

const call = async (method, path, { token, body, headers } = {}) => {
  const r = await fetch(API + path, { method, headers: { apikey: ANON, authorization: `Bearer ${token ?? ANON}`, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* 본문이 JSON이 아닐 수 있음 */ }
  return { status: r.status, json, code: json?.code ?? json?.error_code ?? '', msg: (json?.message ?? json?.msg ?? '').slice(0, 120) }
}
const sql = (q) => { const r = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`psql 실패: ${(r.stderr.match(/ERROR:.*/) || [''])[0]}`); return r.stdout.trim() }

const RUN = Date.now()
const PW = `Pw-${RUN}-aA1!`
const COMPANY = 'E2E Isolated Co', TITLE = 'E2E Isolated Role'
const users = {}
const makeUser = async (key, role = 'seeker') => {
  const email = `e2e-${key}-${RUN}@example.com`
  const c = await call('POST', '/auth/v1/admin/users', { token: SERVICE, body: { email, password: PW, email_confirm: true, user_metadata: { role } } })
  if (c.status !== 200 || !c.json?.id) throw new Error(`계정 생성 실패(${key}): ${c.status} ${c.code}`)
  const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email, password: PW } })
  if (l.status !== 200 || !l.json?.access_token) throw new Error(`로그인 실패(${key}): ${l.status} ${l.code}`)
  users[key] = { email, id: c.json.id, token: l.json.access_token }
  return l
}

// ── 1. 실제 인증(GoTrue) ──
try {
  const l = await makeUser('employer', 'employer'); await makeUser('employer2', 'employer'); await makeUser('seeker'); await makeUser('seeker2'); await makeUser('seeker3'); for (const k of ['chain', 'retry', 'upd', 'cvs']) await makeUser(k)
  rec('A1', '실제 GoTrue 로그인(비밀번호) → 사용자 토큰', l.status === 200)
  const me = await call('GET', '/auth/v1/user', { token: users.seeker.token })
  rec('A2', '발급 토큰으로 사용자 조회', me.status === 200 && me.json?.email === users.seeker.email)
  const bad = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: users.seeker.email, password: 'wrong-password' } })
  rec('A3', '틀린 비밀번호는 거부', bad.status === 400, `status ${bad.status}`)
  const forged = await call('GET', '/rest/v1/local_jobs?select=id&limit=1', { token: users.seeker.token.slice(0, -4) + 'AAAA' })
  rec('A4', '서명이 다른 토큰은 거부', forged.status === 401, `status ${forged.status}`)
  const st = sql(`select count(*) from public.account_statuses where user_id in ('${users.seeker.id}','${users.employer.id}') and status='active'`)
  rec('A5', '가입(auth.users 생성) 때 계정 상태 active 자동 기록(트리거)', st === '2', `active ${st}/2`)
} catch (e) { rec('A0', '인증 준비', false, e.message) }

// ── 2. 시험 데이터(격리 DB 전용): 등록 관문은 별도 시험이 검증하므로 여기선 사용자 트리거를 잠시 끄고 고정 공고 1건을 둔다 ──
let jobId
try {
  const r = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-v', `employer_id=${users.employer.id}`, '-f', 'supabase/tests/baseline/isolated_stack_fixture.sql'], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`psql 실패: ${(r.stderr.match(/ERROR:.*/) || [''])[0]}`)
  jobId = Number(r.stdout.split('\n').find((l) => /^\d+$/.test(l)))
  rec('B0', '시험 공고 1건 준비(격리 DB)', Number.isInteger(jobId) && jobId > 0, `id ${jobId}`)
} catch (e) { rec('B0', '시험 공고 준비', false, e.message) }

// ── 3. 실제 PostgREST: 노출·권한·흐름 ──
const openapi = await call('GET', '/rest/v1/')
const paths = Object.keys(openapi.json?.paths ?? {})
rec('C1', 'PostgREST 노출 스키마에 ingest_private 도우미 없음(OpenAPI 경로)', openapi.status === 200 && !paths.some((p) => /\/rpc\/(open_raw|job_state|branch_key|find_existing|audit_admin_create)$/.test(p) || /\/rpc\/link$/.test(p) || /\/rpc\/log$/.test(p)), `경로 ${paths.length}개`)
const priv = await call('POST', '/rest/v1/rpc/job_state', { body: { p_id: 1 }, headers: { 'accept-profile': 'ingest_private', 'content-profile': 'ingest_private' } })
rec('C2', 'ingest_private 스키마로 직접 호출하면 거부(스키마 미노출)', priv.status === 406 || priv.status === 404 || priv.status === 403, `status ${priv.status} ${priv.code}`)

const GUEST_TOKEN = 'g'.repeat(24)
const flows = (label) => [
  ['익명: 공개 공고 목록', async () => { const r = await call('GET', `/rest/v1/local_jobs?select=id,title,company&id=eq.${jobId}`); return r.status === 200 && r.json?.length === 1 }],
  ['익명: 원문 주소(source_url) 열은 못 읽음', async () => { const r = await call('GET', `/rest/v1/local_jobs?select=source_url&id=eq.${jobId}`); return r.status === 401 || r.status === 403 || (r.status === 200 && (r.json ?? []).every((x) => x.source_url == null)) }],
  ['익명: 게스트 등록(ingest_job)', async () => { const r = await call('POST', '/rest/v1/rpc/ingest_job', { body: { p: { channel: 'employer', guest_manage_token: GUEST_TOKEN + label, source_text: `${COMPANY} tuyen ${label}. LH 0912345678`, company: COMPANY, title: `guest-${label}`, employer_phone: '0912345678', location: 'KCN Yên Phong, Bắc Ninh', active: true } } }); flows.guestId = r.json; return r.status === 200 && Number.isInteger(r.json) }],
  ['익명: 게스트 관리 링크 조회(get_guest_job)', async () => { const r = await call('POST', '/rest/v1/rpc/get_guest_job', { body: { p_job_id: flows.guestId, p_token: GUEST_TOKEN + label } }); return r.status === 200 && r.json?.length === 1 }],
  ['익명: 지원 insert는 거부', async () => { const r = await call('POST', '/rest/v1/applications', { body: { job_id: jobId, seeker_id: users.seeker.id, employer_id: users.employer.id } }); return r.status === 401 || r.status === 403 }],
  // 운영에는 0020 초안(관리자 함수 anon 회수)이 적용돼 있지 않아 anon이 실행 권한을 가진다(#1070 구조 대조) — 실행 권한이 있어도 함수 안 관리자 확인이 막는지 실제 PostgREST로 본다.
  ['익명: 관리자 함수(admin_set_job_hidden) 호출은 거부되고 공고는 그대로', async () => { const r = await call('POST', '/rest/v1/rpc/admin_set_job_hidden', { body: { target_job_id: jobId, hidden: true, reason: 'e2e' } }); const s = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`); return r.status >= 400 && s.json?.length === 1 }],
  ['익명: 관리자 목록(admin_list_users) 호출은 거부', async () => { const r = await call('POST', '/rest/v1/rpc/admin_list_users', { body: {} }); return r.status >= 400 }],
  ['일반 구직자: 관리자 함수(admin_set_job_hidden) 호출은 거부되고 공고는 그대로', async () => { const u = users[`seeker${label === 'after' ? '2' : ''}`]; const r = await call('POST', '/rest/v1/rpc/admin_set_job_hidden', { token: u.token, body: { target_job_id: jobId, hidden: true, reason: 'e2e' } }); const s = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`); return r.status >= 400 && s.json?.length === 1 }],
  ['익명·일반 구직자: 관리자 함수(admin_set_account_status) 호출은 거부되고 계정 상태 그대로', async () => { const u = users[`seeker${label === 'after' ? '2' : ''}`]; const a = await call('POST', '/rest/v1/rpc/admin_set_account_status', { body: { target_user_id: users.employer.id, next_status: 'suspended', reason: 'e2e' } }); const b = await call('POST', '/rest/v1/rpc/admin_set_account_status', { token: u.token, body: { target_user_id: users.employer.id, next_status: 'suspended', reason: 'e2e' } }); return a.status >= 400 && b.status >= 400 && sql(`select status from public.account_statuses where user_id = '${users.employer.id}'`) === 'active' }],
  ['익명·일반 구직자: 관리자 함수(admin_handle_report) 호출은 거부', async () => { const u = users[`seeker${label === 'after' ? '2' : ''}`]; const id = '00000000-0000-0000-0000-000000000000'; const a = await call('POST', '/rest/v1/rpc/admin_handle_report', { body: { target_report_id: id, next_status: 'resolved', note: 'e2e' } }); const b = await call('POST', '/rest/v1/rpc/admin_handle_report', { token: u.token, body: { target_report_id: id, next_status: 'resolved', note: 'e2e' } }); return a.status >= 400 && b.status >= 400 && /admin access required|42501/.test(JSON.stringify([a.json, b.json])) }],
  ['구직자: 공고 목록', async () => { const r = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`, { token: users[`seeker${label === 'after' ? '2' : ''}`].token }); return r.status === 200 && r.json?.length === 1 }],
  ['구직자: 사이트 안 지원(applications insert)', async () => { const u = users[`seeker${label === 'after' ? '2' : ''}`]; const r = await call('POST', '/rest/v1/applications', { token: u.token, body: { job_id: jobId, seeker_id: u.id, employer_id: users.employer.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E', seeker_phone: '0900000000' } }); flows.apply = r.status; return r.status === 201 }],
  ['구직자: 남의 이름으로 지원은 거부', async () => { const u = users[`seeker${label === 'after' ? '2' : ''}`]; const r = await call('POST', '/rest/v1/applications', { token: u.token, body: { job_id: jobId, seeker_id: users.employer.id, employer_id: users.employer.id } }); return r.status === 401 || r.status === 403 }],
  ['구직자: 본인 활성 여부(is_account_active)', async () => { const u = users[`seeker${label === 'after' ? '2' : ''}`]; const r = await call('POST', '/rest/v1/rpc/is_account_active', { token: u.token, body: { user_id: u.id } }); return r.status === 200 && r.json === true }],
  ['고용주: 내 공고의 지원자 보기', async () => { const r = await call('GET', `/rest/v1/applications?select=id,seeker_id&job_id=eq.${jobId}`, { token: users.employer.token }); return r.status === 200 && r.json?.length >= 1 }],
  ['고용주: 남의 지원 내역은 못 봄(구직자 토큰으로 전체 조회 시 본인 것만)', async () => { const r = await call('GET', '/rest/v1/applications?select=seeker_id', { token: users.seeker.token }); return r.status === 200 && (r.json ?? []).every((x) => x.seeker_id === users.seeker.id) }],
]
const runFlows = async (label) => { const out = {}; for (const [name, fn] of flows(label)) { try { out[name] = await fn() } catch (e) { out[name] = false } } return out }
let before = {}, after = {}
if (jobId) {
  before = await runFlows('before')
  for (const [n, ok] of Object.entries(before)) rec('D', `현재 권한: ${n}`, ok)
  // 비로그인(anon)이 is_account_active를 부를 수 있는지 — 값만 관찰(대표 결정 항목: 막으면 어떤 흐름이 깨지는지)
  const anonActive = await call('POST', '/rest/v1/rpc/is_account_active', { body: { user_id: users.seeker?.id } })
  observe('E1', '비로그인의 is_account_active 호출', `status ${anonActive.status}${anonActive.status === 200 ? ' (임의 사용자 번호의 활성 여부 조회 가능)' : ' ' + anonActive.code}`)
  // 격리 DB에서만: anon·public 실행 권한을 회수한 뒤 같은 흐름을 다시 돌려 영향을 본다(복구함)
  // 정책이 is_account_active를 맨 앞에서 부르는 storage.objects(cv-photos 정책): anon이 사진 저장소를 조회·저장할 때 회수 전후가 다른지 — 익명 저장소 사용(게스트 사진 올리기 등)의 영향 근거
  const storageProbe = () => { let r6 = '', r7 = ''; try { r6 = '조회 ' + sql(`set local role anon; select count(*) from storage.objects`) } catch (e) { r6 = '조회 오류: ' + e.message.slice(0, 120) } try { sql(`set local role anon; insert into storage.objects (bucket_id, name) values ('cv-photos', 'applications/1/x/e2e-${Date.now()}.png')`); r7 = '삽입 성공' } catch (e) { r7 = '삽입 오류: ' + e.message.slice(0, 120) } return r6 + ' / ' + r7 }
  observe('E6a', 'anon 회수 전 storage.objects 조회·삽입(기준)', storageProbe())
  const had = sql(`select has_function_privilege('anon','public.is_account_active(uuid)','execute')`) === 't'
  sql(`revoke execute on function public.is_account_active(uuid) from anon, public`)
  try {
    after = await runFlows('after')
    const broke = Object.keys(before).filter((n) => before[n] && !after[n])
    observe('E2', 'anon 실행 권한을 회수하면 깨지는 흐름', broke.length ? broke.join(' / ') : '없음(모든 흐름 동일)')
    // 실험 결과(관찰): 격리 DB에서 anon 실행 권한을 회수해 본 것이므로 통과·실패가 아니라 '무엇이 깨지는지'를 남긴다 — 대표 결정 항목(0020 초안)의 근거.
    // 왜 깨지는지(2단계 설계 근거): 회수 상태에서 anon 역할로 get_guest_job을 직접 불러 DB가 돌려주는 오류 원문과 함수 소유자를 본다
    try { const own = sql(`select pg_get_userbyid(proowner) || ' / secdef=' || prosecdef from pg_proc where oid = 'public.get_guest_job(bigint,text)'::regprocedure`); let err = '오류 없음'; try { err = '행 수 ' + sql(`set local role anon; select count(*) from public.get_guest_job(${flows.guestId}, '${GUEST_TOKEN}after')`) } catch (e) { err = e.message.slice(0, 200) } const rest = await call('POST', '/rest/v1/rpc/get_guest_job', { body: { p_job_id: flows.guestId, p_token: GUEST_TOKEN + 'after' } }); err += ` / REST ${rest.status} ${rest.code} ${rest.msg} 행 ${Array.isArray(rest.json) ? rest.json.length : '?'} guestId ${flows.guestId}`; observe('E4', 'anon 회수 상태의 get_guest_job 직접 호출', `소유자 ${own} / ${err}`) } catch (e) { observe('E4', 'anon 회수 상태의 get_guest_job 직접 호출', '조회 실패 ' + e.message.slice(0, 100)) }
    // anon에게 적용되는 정책(roles에 public·anon)이 is_account_active를 부르는지 + 그 표에 anon 권한이 있는지 — 회수해도 되는지의 DB 쪽 근거
    try { const pol = sql(`select coalesce(string_agg(p.tablename || '.' || p.policyname || '[' || p.cmd || ';anon권한=' || coalesce((select string_agg(privilege_type, ',') from information_schema.role_table_grants g where g.grantee = 'anon' and g.table_schema = p.schemaname and g.table_name = p.tablename), '없음') || ']', ' | '), '없음') from pg_policies p where (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%is_account_active%' and (p.roles && array['public', 'anon']::name[])`); observe('E5', 'anon에게 적용되는 정책 중 is_account_active를 부르는 것', pol.slice(0, 700)) } catch (e) { observe('E5', 'anon에게 적용되는 정책 조회', '실패 ' + e.message.slice(0, 100)) }
    observe('E6', 'anon 회수 상태에서 storage.objects 조회·삽입', storageProbe())
    observe('E3', 'anon 회수 뒤에도 유지되는 익명 흐름', ['익명: 공개 공고 목록', '익명: 게스트 등록(ingest_job)', '익명: 게스트 관리 링크 조회(get_guest_job)'].filter((n) => after[n]).join(' / ') || '없음')
  } finally { if (had) sql(`grant execute on function public.is_account_active(uuid) to anon`) }
}

// ── 3-2. 기업 이용 과정(실제 인증·PostgREST·DB): 등록 → 공개 전 검사 대기 → 수정 → 남의 수정 차단 → 마감, 지원 중복 방지, 세션 만료 뒤 재로그인 ──
if (jobId) {
  const E = users.employer, E2 = users.employer2, S = users.seeker
  try {
    const reg = await call('POST', '/rest/v1/rpc/ingest_job', { token: E.token, body: { p: { channel: 'employer', employer_id: E.id, source_text: 'E2E Life Co\nTuyen nhan vien chay ban nha hang\nKCN Yen Phong, Bac Ninh\nLH 0912345678', company: 'E2E Life Co', title: 'Nhan vien chay ban nha hang', description: 'Phuc vu ban an tai nha hang', location: 'KCN Yen Phong, Bac Ninh', employer_phone: '0912345678', active: true, occupation_code: '5', occupation_evidence: 'Tuyen nhan vien chay ban nha hang' } } })
    const lifeId = reg.json
    rec('H1', '기업회원 공고 등록(실제 ingest_job, 기업 토큰)', reg.status === 200 && Number.isInteger(lifeId), `status ${reg.status} ${reg.code}`)
    if (Number.isInteger(lifeId)) {
      const pub = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${lifeId}`)
      rec('H2', '새 기업 공고는 검사 통과 전 비로그인에게 공개되지 않음(공개 전 검사 대기 정책)', pub.status === 200 && pub.json?.length === 0, `익명 조회 ${pub.json?.length}건`)
      const own = await call('GET', `/rest/v1/local_jobs?select=id,active&id=eq.${lifeId}`, { token: E.token })
      rec('H3', '등록한 기업은 자기 공고를 조회', own.status === 200 && own.json?.length === 1)
      // 웹 코드(JobsContext.deleteJob·updateJob)와 같은 호출: 결과 행을 돌려받지 않는 PATCH
      const upd = await call('PATCH', `/rest/v1/local_jobs?id=eq.${lifeId}`, { token: E.token, body: { salary: '9 triệu/tháng' } })
      const mine = await call('GET', `/rest/v1/local_jobs?select=salary&id=eq.${lifeId}`, { token: E.token })
      rec('H4', '기업이 자기 공고 수정(급여)', upd.status < 300 && mine.json?.[0]?.salary === '9 triệu/tháng', `status ${upd.status} ${upd.code}`)
      const other = await call('PATCH', `/rest/v1/local_jobs?id=eq.${lifeId}`, { token: E2.token, body: { salary: '1 triệu' } })
      const after = await call('GET', `/rest/v1/local_jobs?select=salary&id=eq.${lifeId}`, { token: E.token })
      rec('H5', '다른 기업은 남의 공고를 수정할 수 없음(요청이 거부되거나 아무 행도 안 바뀜)', after.json?.[0]?.salary === '9 triệu/tháng', `status ${other.status}`)
    }
    // 공개 중인 시험 공고로: 중복 지원 방지 → 기업 마감 → 마감 뒤 지원·공개 목록
    const dup = await call('POST', '/rest/v1/applications', { token: S.token, body: { job_id: jobId, seeker_id: S.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E', seeker_phone: '0900000000' } })
    const first = await call('GET', `/rest/v1/applications?select=id&job_id=eq.${jobId}&seeker_id=eq.${S.id}`, { token: S.token })
    rec('H6', '같은 공고에 중복 지원은 거부(이미 지원한 구직자)', first.json?.length >= 1 && dup.status === 409, `status ${dup.status} ${dup.code}`)
    const close = await call('PATCH', `/rest/v1/local_jobs?id=eq.${jobId}`, { token: E.token, body: { active: false } })
    rec('H7', '기업이 자기 공고를 마감(active=false)', close.status < 300, `status ${close.status} ${close.code}`)
    const gone = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`)
    rec('H8', '마감한 공고는 공개 목록에서 즉시 빠짐', gone.status === 200 && gone.json?.length === 0)
    const S2 = users.seeker3
    const late = await call('POST', '/rest/v1/applications', { token: S2.token, body: { job_id: jobId, seeker_id: S2.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E', seeker_phone: '0900000001' } })
    rec('H9', '마감한 공고에는 새 지원이 거부됨', late.status >= 400, `status ${late.status} ${late.code}`)
    // 다음 화면 단계가 쓰므로 다시 연다(기업이 다시 공개로 되돌리는 것은 검사 정책 대상이라, 격리 DB 고정 공고를 직접 되돌린다)
    sql(`alter table public.local_jobs disable trigger user; update public.local_jobs set active = true where id = ${jobId}; alter table public.local_jobs enable trigger user;`)
    // 세션: 로그아웃하면 새로고침 토큰이 더 이상 통하지 않고, 다시 로그인하면 정상
    const sess = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: S.email, password: PW } })
    const rt = sess.json?.refresh_token
    const out = await call('POST', '/auth/v1/logout?scope=global', { token: sess.json?.access_token })
    const refreshed = await call('POST', '/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: rt } })
    const again = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: S.email, password: PW } })
    rec('H10', '로그아웃 뒤 예전 새로고침 토큰은 거부되고 다시 로그인하면 정상', out.status < 300 && refreshed.status >= 400 && again.status === 200, `logout ${out.status} refresh ${refreshed.status} relogin ${again.status}`)
  } catch (e) { rec('H0', '기업 이용 과정', false, e.message) }
}

// ── 3-3. 구직자 이력서·프로필·메시지·면접 흐름(웹 accountCvStorage·accountProfileStorage·messagesStorage·interviewStorage와 같은 호출) ──
// 세션 만료 시험(H10)이 전체 로그아웃을 했으므로 새로 로그인해 쓴다.
if (jobId) {
  const fresh = async (u) => { const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: u.email, password: PW } }); if (l.status !== 200) throw new Error(`재로그인 실패: ${l.status}`); return l.json.access_token }
  try {
    const S = users.seeker, S3 = users.seeker3, E = users.employer, E2 = users.employer2
    const st = await fresh(S), s3t = await fresh(S3), et = await fresh(E), e2t = await fresh(E2)
    // 웹·앱의 저장(lib/ownRowSave.saveOwnRow)과 같은 호출: 본인 줄을 먼저 고치고(PATCH), 줄이 없으면 넣는다(POST). upsert는 user_id 열 UPDATE 권한이 없어 거부된다.
    const own = async (table, token, userId, values) => {
      const u = await call('PATCH', `/rest/v1/${table}?user_id=eq.${userId}`, { token, headers: { prefer: 'return=representation' }, body: values })
      if (u.status < 300 && (u.json ?? []).length > 0) return u
      return call('POST', `/rest/v1/${table}`, { token, headers: { prefer: 'return=minimal' }, body: { user_id: userId, ...values } })
    }
    const rawUpsert = (table, token, body) => call('POST', `/rest/v1/${table}?on_conflict=user_id`, { token, headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body })
    // 프로필·이력서: 저장(upsert) → 다시 읽기 → 남의 것은 못 읽고 못 덮어씀
    const up = await own('user_profiles', st, S.id, { full_name: 'E2E Seeker', phone: '0900000000', email: S.email, city: 'Bắc Ninh', bio: 'e2e', updated_at: new Date().toISOString() })
    const rd = await call('GET', `/rest/v1/user_profiles?select=full_name,city&user_id=eq.${S.id}`, { token: st })
    rec('I1', '구직자 프로필 저장 → 다시 읽기', up.status < 300 && rd.json?.[0]?.full_name === 'E2E Seeker', `저장 ${up.status} ${up.code}`)
    const other = await call('GET', `/rest/v1/user_profiles?select=user_id&user_id=eq.${S.id}`, { token: s3t })
    const forge = await own('user_profiles', s3t, S.id, { full_name: 'HACK', updated_at: new Date().toISOString() })
    const still = await call('GET', `/rest/v1/user_profiles?select=full_name&user_id=eq.${S.id}`, { token: st })
    rec('I2', '다른 구직자는 남의 프로필을 읽지도 덮어쓰지도 못함', (other.json ?? []).length === 0 && forge.status >= 400 && still.json?.[0]?.full_name === 'E2E Seeker', `읽기 ${(other.json ?? []).length}건 / 덮어쓰기 status ${forge.status}`)
    // 메인 지도에서 고른 지역(#1691, lib/accountProfileStorage.saveMapRegion과 같은 호출): 이름만 본인 줄에 저장, 좌표는 DB가 거부, 프로필 값은 그대로
    const region = await own('user_profiles', st, S.id, { map_region: 'Bắc Ninh' })
    const coord = await call('PATCH', `/rest/v1/user_profiles?user_id=eq.${S.id}`, { token: st, body: { map_region: '21.0285,105.8542' } })
    const regionRead = await call('GET', `/rest/v1/user_profiles?select=map_region,full_name&user_id=eq.${S.id}`, { token: st })
    const regionAnon = await call('GET', '/rest/v1/user_profiles?select=map_region')
    const regionOther = await call('GET', `/rest/v1/user_profiles?select=map_region&user_id=eq.${S.id}`, { token: s3t })
    rec('I2a', '지도에서 고른 지역 이름은 본인 계정에 저장·읽기, 좌표는 거부, 남·비로그인은 못 읽음', region.status < 300 && coord.status === 400 && regionRead.json?.[0]?.map_region === 'Bắc Ninh' && regionRead.json[0].full_name === 'E2E Seeker' && regionAnon.status >= 400 && (regionOther.json ?? []).length === 0, `저장 ${region.status} ${region.code} / 좌표 ${coord.status} ${coord.code} / 비로그인 ${regionAnon.status}`)
    const ups = await rawUpsert('user_cvs', st, { user_id: S.id, cv_data: { summary: 'x' }, photo_path: null, updated_at: new Date().toISOString() })
    observe('I2b', '이력서를 upsert(ON CONFLICT)로 저장하면', `status ${ups.status} ${ups.code} — 웹·앱은 고치고→넣기(saveOwnRow)를 씀`)
    const cvData = { fullName: 'E2E Seeker', summary: 'e2e cv', experiences: [] }
    const cv = await own('user_cvs', st, S.id, { cv_data: cvData, photo_path: null, updated_at: new Date().toISOString() })
    const cvRead = await call('GET', `/rest/v1/user_cvs?select=cv_data&user_id=eq.${S.id}`, { token: st })
    rec('I3', '이력서 저장 → 다시 읽기(수정 후 재저장 포함)', cv.status < 300 && cvRead.json?.[0]?.cv_data?.summary === 'e2e cv', `저장 ${cv.status} ${cv.code}`)
    const cv2 = await own('user_cvs', st, S.id, { cv_data: { ...cvData, summary: 'e2e cv v2' }, photo_path: null, updated_at: new Date().toISOString() })
    const cvRead2 = await call('GET', `/rest/v1/user_cvs?select=cv_data&user_id=eq.${S.id}`, { token: st })
    rec('I4', '이력서 수정 저장이 한 줄로 갱신됨(중복 줄 없음)', cv2.status < 300 && cvRead2.json?.length === 1 && cvRead2.json[0].cv_data.summary === 'e2e cv v2')
    const cvOther = await call('GET', `/rest/v1/user_cvs?select=user_id&user_id=eq.${S.id}`, { token: s3t })
    const cvForge = await own('user_cvs', s3t, S.id, { cv_data: { summary: 'HACK' }, photo_path: null, updated_at: new Date().toISOString() })
    const cvAfter = await call('GET', `/rest/v1/user_cvs?select=cv_data&user_id=eq.${S.id}`, { token: st })
    rec('I5', '다른 구직자는 남의 이력서를 읽지도 덮어쓰지도 못함', (cvOther.json ?? []).length === 0 && cvForge.status >= 400 && cvAfter.json?.[0]?.cv_data?.summary === 'e2e cv v2', `읽기 ${(cvOther.json ?? []).length}건 / 덮어쓰기 status ${cvForge.status}`)

    // 메시지: 구직자가 스레드를 열고 첫 글 → 고용주가 보고 답글 → 구직자가 읽음 처리, 제3자는 못 봄
    const th = await call('POST', '/rest/v1/message_threads', { token: st, headers: { prefer: 'return=representation' }, body: { job_id: jobId, seeker_id: S.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E', unread_by_employer: true } })
    const threadId = th.json?.[0]?.id
    const m1 = threadId ? await call('POST', '/rest/v1/messages', { token: st, body: { thread_id: threadId, from_role: 'seeker', body: 'Xin chào, tôi muốn ứng tuyển' } }) : { status: 0 }
    rec('I6', '구직자가 대화를 열고 첫 메시지 전송', th.status === 201 && !!threadId && m1.status === 201, `스레드 ${th.status} ${th.code} / 메시지 ${m1.status}`)
    const eSee = await call('GET', `/rest/v1/message_threads?select=id,unread_by_employer&job_id=eq.${jobId}`, { token: et })
    const eMsgs = threadId ? await call('GET', `/rest/v1/messages?select=body,from_role&thread_id=eq.${threadId}`, { token: et }) : { json: [] }
    rec('I7', '고용주가 자기 공고의 대화와 메시지를 봄(읽지 않음 표시)', eSee.json?.some((t) => t.id === threadId && t.unread_by_employer === true) && eMsgs.json?.length === 1)
    const eRe = threadId ? await call('POST', '/rest/v1/messages', { token: et, body: { thread_id: threadId, from_role: 'employer', body: 'Mời bạn đến phỏng vấn' } }) : { status: 0 }
    const eUp = threadId ? await call('PATCH', `/rest/v1/message_threads?id=eq.${threadId}`, { token: et, body: { unread_by_seeker: true, unread_by_employer: false, updated_at: new Date().toISOString() } }) : { status: 0 }
    const sSee = await call('GET', `/rest/v1/message_threads?select=id,unread_by_seeker&seeker_id=eq.${S.id}`, { token: st })
    const sMsgs = threadId ? await call('GET', `/rest/v1/messages?select=body,from_role&thread_id=eq.${threadId}&order=sent_at.asc`, { token: st }) : { json: [] }
    rec('I8', '고용주 답글 → 구직자가 두 메시지를 순서대로 봄(읽지 않음 표시)', eRe.status === 201 && eUp.status < 300 && sSee.json?.some((t) => t.id === threadId && t.unread_by_seeker === true) && sMsgs.json?.map((m) => m.from_role).join() === 'seeker,employer', `답글 ${eRe.status} 갱신 ${eUp.status}`)
    const readUp = await call('PATCH', `/rest/v1/message_threads?job_id=eq.${jobId}&seeker_id=eq.${S.id}`, { token: st, body: { unread_by_seeker: false } })
    const readNow = await call('GET', `/rest/v1/message_threads?select=unread_by_seeker&id=eq.${threadId}`, { token: st })
    rec('I9', '구직자가 읽음 처리', readUp.status < 300 && readNow.json?.[0]?.unread_by_seeker === false)
    const t3 = await call('GET', `/rest/v1/message_threads?select=id&id=eq.${threadId}`, { token: s3t })
    const t3m = await call('GET', `/rest/v1/messages?select=id&thread_id=eq.${threadId}`, { token: s3t })
    const e2 = await call('GET', `/rest/v1/message_threads?select=id&id=eq.${threadId}`, { token: e2t })
    const e2m = await call('GET', `/rest/v1/messages?select=id&thread_id=eq.${threadId}`, { token: e2t })
    const inject = await call('POST', '/rest/v1/messages', { token: s3t, body: { thread_id: threadId, from_role: 'seeker', body: 'HACK' } })
    const inject2 = await call('POST', '/rest/v1/messages', { token: e2t, body: { thread_id: threadId, from_role: 'employer', body: 'HACK' } })
    rec('I10', '제3자(다른 구직자·다른 기업)는 남의 대화·메시지를 읽지도 끼어들지도 못함', [t3, t3m, e2, e2m].every((r) => (r.json ?? []).length === 0) && inject.status >= 400 && inject2.status >= 400, `끼어들기 구직자 ${inject.status} / 기업 ${inject2.status}`)

    // 면접: 기업이 일정 등록 → 구직자가 확인·수락 → 취소하면 목록에서 빠짐, 제3자는 못 봄·못 바꿈
    const when = new Date(Date.now() + 3 * 86400_000).toISOString()
    const iv = await call('POST', '/rest/v1/interviews', { token: et, headers: { prefer: 'return=representation' }, body: { job_id: jobId, seeker_id: S.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E', datetime: when, location: 'KCN Yên Phong', notes: 'e2e', status: 'pending' } })
    const ivId = iv.json?.[0]?.id
    rec('I11', '기업이 지원자에게 면접 일정 등록', iv.status === 201 && !!ivId, `status ${iv.status} ${iv.code}`)
    const ivDup = await call('POST', '/rest/v1/interviews', { token: et, body: { job_id: jobId, seeker_id: S.id, employer_id: E.id, job_title: TITLE, company: COMPANY, datetime: when, location: 'x', notes: '', status: 'pending' } })
    const sIv = await call('GET', `/rest/v1/interviews?select=id,status&seeker_id=eq.${S.id}&status=neq.cancelled`, { token: st })
    rec('I12', '같은 공고·지원자의 면접이 두 줄로 생기지 않고, 구직자가 자기 면접을 봄', ivDup.status === 409 && sIv.json?.length === 1 && sIv.json[0].id === ivId, `중복 등록 status ${ivDup.status}`)
    // 면접 상태는 기업만 바꾼다(웹·앱 모두 구직자 수락 화면 없음 — updateInterviewStatus는 기업 화면 전용)
    const acc = await call('PATCH', `/rest/v1/interviews?id=eq.${ivId}`, { token: et, body: { status: 'confirmed' } })
    const accNow = await call('GET', `/rest/v1/interviews?select=status&id=eq.${ivId}`, { token: st })
    rec('I13', '기업이 면접을 확정으로 바꾸면 구직자 화면에 확정으로 보임', acc.status < 300 && accNow.json?.[0]?.status === 'confirmed', `status ${acc.status} ${acc.code}`)
    const iv3 = await call('GET', `/rest/v1/interviews?select=id&id=eq.${ivId}`, { token: s3t })
    const iv3p = await call('PATCH', `/rest/v1/interviews?id=eq.${ivId}`, { token: s3t, body: { status: 'cancelled' } })
    const ivSp = await call('PATCH', `/rest/v1/interviews?id=eq.${ivId}`, { token: st, body: { status: 'cancelled' } })
    const iv2p = await call('PATCH', `/rest/v1/interviews?id=eq.${ivId}`, { token: e2t, body: { status: 'cancelled' } })
    const ivKeep = await call('GET', `/rest/v1/interviews?select=status&id=eq.${ivId}`, { token: et })
    const ivForge = await call('POST', '/rest/v1/interviews', { token: s3t, body: { job_id: jobId, seeker_id: S3.id, employer_id: E.id, job_title: TITLE, company: COMPANY, datetime: when, location: 'x', notes: '', status: 'confirmed' } })
    rec('I14', '면접 상태는 기업만 바꿈(구직자·제3자 시도는 반영 안 됨), 제3자는 보지 못하고 기업 이름으로 면접을 만들 수 없음', (iv3.json ?? []).length === 0 && ivKeep.json?.[0]?.status === 'confirmed' && ivForge.status >= 400, `취소 시도 제3자 ${iv3p.status} / 지원자 ${ivSp.status} / 다른 기업 ${iv2p.status}, 위조 등록 ${ivForge.status}`)
    const cancel = await call('PATCH', `/rest/v1/interviews?id=eq.${ivId}`, { token: et, body: { status: 'cancelled' } })
    const gone = await call('GET', `/rest/v1/interviews?select=id&seeker_id=eq.${S.id}&status=neq.cancelled`, { token: st })
    rec('I15', '기업이 면접 취소 → 구직자 면접 목록에서 빠짐', cancel.status < 300 && gone.json?.length === 0)
  } catch (e) { rec('I0', '이력서·메시지·면접 흐름', false, e.message) }
}

// ── 3-4. 공고 유형(경로)별 등록·덮어쓰기 규칙(실제 PostgREST·실제 토큰): 수집(crawler_*)·기업(employer)·관리자(admin)·SQL/Lee 확인 경로가 서로의 공고를 덮어쓰지 못하고, 경로 사칭이 막히는지 ──
if (jobId) {
  try {
    const login = async (u) => (await call('POST', '/auth/v1/token?grant_type=password', { body: { email: u.email, password: PW } })).json.access_token
    const et = await login(users.employer), st = await login(users.seeker)
    const reg = (token, p) => call('POST', '/rest/v1/rpc/ingest_job', { token, body: { p } })
    const base = (tag) => ({ source_text: `E2E Type Co ${tag}\nTuyen nhan vien chay ban nha hang\nKCN Yen Phong, Bac Ninh\nLH 0912345678`, company: `E2E Type Co ${tag}`, title: `Nhan vien chay ban ${tag}`, description: 'Phuc vu ban an', location: 'KCN Yen Phong, Bac Ninh', employer_phone: '0912345678', active: true, occupation_code: '5', occupation_evidence: 'Tuyen nhan vien chay ban nha hang' })
    // 경로 사칭: 수집·관리자·SQL·Lee 확인 경로는 일반 사용자·비로그인이 쓸 수 없다
    const imp = []
    for (const [who, token] of [['비로그인', undefined], ['구직자', st], ['기업', et]]) for (const ch of ['crawler_topcv', 'crawler_facebook', 'admin', 'sql_file', 'lee_confirmed']) { const r = await reg(token, { ...base('imp'), channel: ch }); if (!(r.status >= 400 && /42501|insufficient/.test(JSON.stringify(r.json)))) imp.push(`${who}→${ch}:${r.status}`) }
    rec('K1', '수집·관리자·SQL·Lee 확인 경로를 비로그인·구직자·기업이 쓰면 모두 권한 거부(15개 조합)', imp.length === 0, imp.join(' / '))
    const unk = await reg(et, { ...base('unk'), channel: 'made_up' })
    rec('K2', '알 수 없는 경로 이름은 거부', unk.status >= 400)
    // 기업 경로: 같은 내용 두 번 등록 → 같은 공고(중복), source_url은 무시
    const pe = { ...base('emp'), channel: 'employer', employer_id: users.employer.id, source_url: 'https://example.com/e2e-squat' }
    const a = await reg(et, pe), b = await reg(et, pe)
    rec('K3', '기업 경로 같은 내용 재등록은 같은 공고로 돌아옴(중복 판정)', a.status === 200 && b.status === 200 && a.json === b.json, `${a.json} / ${b.json}`)
    const row = await call('GET', `/rest/v1/local_jobs?select=id,origin,source_url&id=eq.${a.json}`, { token: SERVICE }) // origin·source_url은 일반 로그인 사용자에게 열 권한이 없어 서버 키로 읽는다
    rec('K4', '기업 경로는 origin=employer로 저장되고 원문 주소(source_url)를 받지 않음', row.json?.[0]?.origin === 'employer' && row.json?.[0]?.source_url == null, JSON.stringify(row.json?.[0] ?? {}).slice(0, 100))
    // 수집 경로(서버 키)가 기업 공고를 다시 수집으로 덮어쓰지 못함
    const over = await reg(SERVICE, { ...base('emp'), channel: 'crawler_topcv', job_id: a.json, refresh: true, title: 'CRAWLER OVERWRITE', salary: '1 triệu', update_fields: ['title', 'salary'] })
    const after = await call('GET', `/rest/v1/local_jobs?select=title,salary&id=eq.${a.json}`, { token: et })
    rec('K5', '수집 경로가 기업 공고를 다시 수집(job_id 지정)해도 제목·급여가 바뀌지 않음', over.status === 200 && after.json?.[0]?.title === base('emp').title && after.json?.[0]?.salary !== '1 triệu', `status ${over.status} 제목 "${after.json?.[0]?.title}"`)
    // 수집 경로 자기 공고: 새로 등록 → 같은 수집 경로의 다시 수집은 갱신됨 → 기업 경로는 수집 공고를 바꾸지 못함
    const cr = await reg(SERVICE, { ...base('crw'), channel: 'crawler_topcv', source_url: `https://example.com/e2e-crw-${RUN}` })
    rec('K6', '수집 경로(서버 키) 새 공고 등록', cr.status === 200 && Number.isInteger(cr.json), `status ${cr.status} ${cr.code}`)
    const crRow = await call('GET', `/rest/v1/local_jobs?select=origin&id=eq.${cr.json}`, { token: SERVICE })
    rec('K7', '수집 경로 공고는 origin=crawler로 저장', crRow.json?.[0]?.origin === 'crawler')
    const refresh = await reg(SERVICE, { ...base('crw'), channel: 'crawler_topcv', job_id: cr.json, refresh: true, salary: '9 triệu/tháng', update_fields: ['salary'] })
    const crAfter = await call('GET', `/rest/v1/local_jobs?select=salary&id=eq.${cr.json}`, { token: SERVICE })
    rec('K8', '수집 경로의 자기 공고 다시 수집은 지정한 칸만 갱신', refresh.status === 200 && crAfter.json?.[0]?.salary === '9 triệu/tháng', `status ${refresh.status}`)
    const empOverCrawler = await reg(et, { ...base('crw'), channel: 'employer', employer_id: users.employer.id, job_id: cr.json, refresh: true, title: 'EMPLOYER OVERWRITE', update_fields: ['title'] })
    const crTitle = await call('GET', `/rest/v1/local_jobs?select=title&id=eq.${cr.json}`, { token: SERVICE })
    rec('K9', '기업 경로로 수집 공고(남의 공고)를 고칠 수 없음', crTitle.json?.[0]?.title !== 'EMPLOYER OVERWRITE', `status ${empOverCrawler.status}`)
    // 다른 기업이 내 공고를 job_id로 다시 등록해 덮어쓰기
    const e2 = await login(users.employer2)
    const hij = await reg(e2, { ...base('emp'), channel: 'employer', employer_id: users.employer2.id, job_id: a.json, refresh: true, title: 'HIJACK', update_fields: ['title'] })
    const hijAfter = await call('GET', `/rest/v1/local_jobs?select=title&id=eq.${a.json}`, { token: et })
    rec('K10', '다른 기업이 남의 공고 번호로 다시 등록해도 내용이 바뀌지 않음', hijAfter.json?.[0]?.title === base('emp').title, `status ${hij.status} ${hij.code}`)
    // 공개 판정: 기업·수집 공고는 직업분류 근거가 있어도 검사 전에는 익명에게 안 보임(공개 규칙은 경로와 무관한 한 곳)
    const pubE = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${a.json}`)
    observe('K11', '익명이 보는 공개 상태', `기업 공고 ${pubE.json?.length ?? 0}건`)
  } catch (e) { rec('K0', '공고 유형별 등록 규칙', false, e.message) }
}

// ── 3-5. 등록→공개→지원→메시지→면접 한 줄 연결 + 폐기된 세션의 권한(대표 추가 검토 3·2번) ──
// 기존 시험이 따로 본 것: 등록(H)·공개 조회·지원(D)·메시지(I6~)·면접(I11~)·세션 폐기 화면(L4). 여기서는 같은 (공고, 구직자) 한 쌍으로 이어서 보고, 공개 단계(관리자)와 폐기된 접근 토큰을 본다.
if (jobId) {
  try {
    const login = async (u) => (await call('POST', '/auth/v1/token?grant_type=password', { body: { email: u.email, password: PW } })).json.access_token
    const E = users.employer, C = users.chain
    const et = await login(E), ct = await login(C)
    // 공개 단계: 기업이 등록한 새 공고를 관리자(JWT app_metadata.role=admin)가 공개로 돌릴 수 있는지 — 공개 규칙은 DB 트리거 한 곳
    const adminEmail = `e2e-admin-${RUN}@example.com`
    const ac = await call('POST', '/auth/v1/admin/users', { token: SERVICE, body: { email: adminEmail, password: PW, email_confirm: true, app_metadata: { role: 'admin' } } })
    const adminTok = (await call('POST', '/auth/v1/token?grant_type=password', { body: { email: adminEmail, password: PW } })).json?.access_token
    const reg = await call('POST', '/rest/v1/rpc/ingest_job', { token: et, body: { p: { channel: 'employer', employer_id: E.id, source_text: `E2E Chain Co ${RUN}\nTuyen nhan vien chay ban\nKCN Yen Phong, Bac Ninh\nLH 0912345678`, company: `E2E Chain Co ${RUN}`, title: `Chain ${RUN}`, description: 'Phuc vu ban', location: 'KCN Yen Phong, Bac Ninh', employer_phone: '0912345678', active: true, occupation_code: '5', occupation_evidence: 'Tuyen nhan vien chay ban' } } })
    const pubBefore = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${reg.json}`)
    const pub = await call('PATCH', `/rest/v1/local_jobs?id=eq.${reg.json}`, { token: adminTok, headers: { prefer: 'return=representation' }, body: { active: true } })
    const pubAfter = await call('GET', `/rest/v1/local_jobs?select=id,active&id=eq.${reg.json}`)
    // 공개 전환(DB 규칙 한 곳: enforce_job_inspect_current): 고용주 공고는 '지금 내용'의 검사 통과 기록(ocr_check.inspect.content_hash + publishable)이 있어야 공개가 시작된다.
    // 검사 통과 기록은 서버 검사기(scripts/ops/job-inspect.mjs, 서비스 키)가 쓴다 — 여기서는 같은 기록을 DB가 직접 계산하는 지문(job_inspect_content_hash)으로 써서 DB 규칙의 공개 전환 구간을 본다(검사기 코드 자체는 기존 단위 시험이 검증). 격리 DB 안에서만 — 운영 공개와 무관.
    const stateOf = (id) => call('GET', `/rest/v1/local_jobs?select=active,ocr_check,publish_gate_reason&id=eq.${id}`, { token: SERVICE }).then((r) => r.json?.[0])
    const own = await call('PATCH', `/rest/v1/local_jobs?id=eq.${reg.json}`, { token: et, body: { active: true } })
    const afterOwn = await stateOf(reg.json)
    rec('M0a', '검사 통과 기록 없이 기업이 직접 공개로 바꿔도 비공개로 되돌려지고 검사 대기(inspect_hold)가 표시됨', afterOwn?.active === false && afterOwn?.ocr_check?.inspect_hold === true, `수정 ${own.status} / active ${afterOwn?.active} hold ${afterOwn?.ocr_check?.inspect_hold}`)
    // 검사기는 서버 DB 연결(소유자 권한)로 쓴다 — REST 서비스 키로는 이 칸을 못 쓰므로(403) 격리 DB에 같은 방식으로 연결한다.
    const pass = (id, hash) => { try { sql(`update public.local_jobs set ocr_check = coalesce(ocr_check, '{}'::jsonb) || jsonb_build_object('inspect', jsonb_build_object('content_hash', '${hash}', 'publishable', true)), active = true where id = ${id}`); return { status: 200, code: '' } } catch (e) { return { status: 0, code: e.message.slice(0, 80) } } }
    const hashOf = (id) => sql(`select public.job_inspect_content_hash(j) from public.local_jobs j where id = ${id}`)
    const reg2 = await call('POST', '/rest/v1/rpc/ingest_job', { token: et, body: { p: { channel: 'employer', employer_id: E.id, source_text: `E2E Stale Co ${RUN}\nTuyen nhan vien chay ban\nKCN Yen Phong, Bac Ninh\nLH 0912345678`, company: `E2E Stale Co ${RUN}`, title: `Stale ${RUN}`, description: 'Phuc vu ban', location: 'KCN Yen Phong, Bac Ninh', employer_phone: '0912345678', active: true, occupation_code: '5', occupation_evidence: 'Tuyen nhan vien chay ban' } } })
    await pass(reg2.json, 'stale-hash-0000')
    const stale = await stateOf(reg2.json)
    rec('M0b', '다른 내용(옛 지문)의 검사 통과 기록으로는 공개되지 않음', stale?.active === false, `active ${stale?.active}`)
    const ps = await pass(reg.json, hashOf(reg.json))
    const nowPub = await stateOf(reg.json)
    const anonSees = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${reg.json}`)
    rec('M0c', '지금 내용의 검사 통과 기록이 있으면 공개되고 비로그인에게 보임(검사 → 공개 전환)', nowPub?.active === true && anonSees.json?.length === 1, `기록 ${ps.status} ${ps.code} / active ${nowPub?.active} gate ${nowPub?.publish_gate_reason} / 익명 ${anonSees.json?.length ?? '?'}건`)
    if (nowPub?.active === true) {
      const ct2 = await login(C)
      const a1 = await call('POST', '/rest/v1/applications', { token: ct2, headers: { prefer: 'return=representation' }, body: { job_id: reg.json, seeker_id: C.id, employer_id: E.id, job_title: `Chain ${RUN}`, company: `E2E Chain Co ${RUN}`, seeker_name: 'E2E Chain', seeker_phone: '0900000009' } })
      const t1 = await call('POST', '/rest/v1/message_threads', { token: ct2, headers: { prefer: 'return=representation' }, body: { job_id: reg.json, seeker_id: C.id, employer_id: E.id, job_title: `Chain ${RUN}`, company: `E2E Chain Co ${RUN}`, seeker_name: 'E2E Chain', unread_by_employer: true } })
      const m1 = t1.json?.[0]?.id ? await call('POST', '/rest/v1/messages', { token: ct2, body: { thread_id: t1.json[0].id, from_role: 'seeker', body: 'hello published' } }) : { status: 0 }
      const i1 = await call('POST', '/rest/v1/interviews', { token: et, body: { job_id: reg.json, seeker_id: C.id, employer_id: E.id, job_title: `Chain ${RUN}`, company: `E2E Chain Co ${RUN}`, datetime: new Date(Date.now() + 3 * 86400_000).toISOString(), location: 'KCN Yên Phong', notes: 'e2e', status: 'pending' } })
      const seen = await Promise.all(['applications', 'message_threads', 'interviews'].map((t) => call('GET', `/rest/v1/${t}?select=job_id&job_id=eq.${reg.json}&seeker_id=eq.${C.id}`, { token: et })))
      rec('M0d', '기업이 등록한 그 공고가 공개된 뒤 지원 → 대화 → 면접이 같은 (공고, 구직자)로 이어지고 기업이 모두 봄', a1.status === 201 && t1.status === 201 && m1.status === 201 && i1.status === 201 && seen.every((r) => r.json?.length === 1), `지원 ${a1.status} 대화 ${t1.status} 메시지 ${m1.status} 면접 ${i1.status} / 기업이 본 줄 ${seen.map((r) => r.json?.length).join(',')}`)
    }
    // 한 쌍 연결(공개 중인 고정 공고로): 지원 → 중복 거부 → 기업이 지원자로 봄 → 메시지 → 면접이 모두 같은 (job_id, seeker_id)
    const ap = await call('POST', '/rest/v1/applications', { token: ct, headers: { prefer: 'return=representation' }, body: { job_id: jobId, seeker_id: C.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E Chain', seeker_phone: '0900000009' } })
    const dup = await call('POST', '/rest/v1/applications', { token: ct, body: { job_id: jobId, seeker_id: C.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E Chain', seeker_phone: '0900000009' } })
    const rowsMine = await call('GET', `/rest/v1/applications?select=id&job_id=eq.${jobId}&seeker_id=eq.${C.id}`, { token: ct })
    rec('M1', '지원 → 같은 공고 중복 지원은 거부되고 지원 줄은 1개', ap.status === 201 && dup.status === 409 && rowsMine.json?.length === 1, `지원 ${ap.status} 중복 ${dup.status}`)
    const th = await call('POST', '/rest/v1/message_threads', { token: ct, headers: { prefer: 'return=representation' }, body: { job_id: jobId, seeker_id: C.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E Chain', unread_by_employer: true } })
    const thId = th.json?.[0]?.id
    const msg = thId ? await call('POST', '/rest/v1/messages', { token: ct, body: { thread_id: thId, from_role: 'seeker', body: 'chain hello' } }) : { status: 0 }
    const thDup = await call('POST', '/rest/v1/message_threads', { token: ct, body: { job_id: jobId, seeker_id: C.id, employer_id: E.id, job_title: TITLE, company: COMPANY, unread_by_employer: true } })
    rec('M2', '같은 공고·지원자의 대화는 한 줄만 생김(두 번째 만들기는 거부)', th.status === 201 && msg.status === 201 && thDup.status === 409, `대화 ${th.status} 중복 ${thDup.status}`)
    const when = new Date(Date.now() + 2 * 86400_000).toISOString()
    const iv = await call('POST', '/rest/v1/interviews', { token: et, headers: { prefer: 'return=representation' }, body: { job_id: jobId, seeker_id: C.id, employer_id: E.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E Chain', datetime: when, location: 'KCN Yên Phong', notes: 'chain', status: 'pending' } })
    const eApps = await call('GET', `/rest/v1/applications?select=job_id,seeker_id&job_id=eq.${jobId}&seeker_id=eq.${C.id}`, { token: et })
    const eThreads = await call('GET', `/rest/v1/message_threads?select=job_id,seeker_id&job_id=eq.${jobId}&seeker_id=eq.${C.id}`, { token: et })
    const eIv = await call('GET', `/rest/v1/interviews?select=job_id,seeker_id&job_id=eq.${jobId}&seeker_id=eq.${C.id}`, { token: et })
    const sIv = await call('GET', `/rest/v1/interviews?select=job_id&seeker_id=eq.${C.id}&status=neq.cancelled`, { token: ct })
    rec('M3', '기업이 같은 (공고, 구직자) 한 쌍의 지원·대화·면접을 모두 보고, 구직자도 자기 면접을 봄', iv.status === 201 && eApps.json?.length === 1 && eThreads.json?.length === 1 && eIv.json?.length === 1 && sIv.json?.some((x) => x.job_id === jobId), `면접 ${iv.status} / 지원 ${eApps.json?.length} 대화 ${eThreads.json?.length} 면접 ${eIv.json?.length}`)

    // 폐기된 세션(서버에서 전체 로그아웃)의 접근 토큰: GoTrue는 거부하지만 PostgREST는 서명·만료만 보므로 남은 유효시간 동안 통할 수 있다 — 실제로 어떤지와 권한 경계(RLS·관리자)가 그대로인지 본다
    const l2 = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: C.email, password: PW } })
    const oldTok = l2.json?.access_token
    const outR = await call('POST', '/auth/v1/logout?scope=global', { token: oldTok })
    const gt = await call('GET', '/auth/v1/user', { token: oldTok })
    rec('R1', '폐기된 세션의 접근 토큰은 GoTrue(/auth/v1/user)에서 거부됨', outR.status < 300 && gt.status >= 400, `logout ${outR.status} / 조회 ${gt.status} ${gt.code}`)
    const rd = await call('GET', `/rest/v1/applications?select=id&seeker_id=eq.${C.id}`, { token: oldTok })
    const wr = await call('POST', '/rest/v1/messages', { token: oldTok, body: { thread_id: thId, from_role: 'seeker', body: 'after-logout' } })
    const adm = await call('POST', '/rest/v1/rpc/admin_list_users', { token: oldTok, body: {} })
    const other = await call('GET', `/rest/v1/applications?select=seeker_id`, { token: oldTok })
    observe('R2', '폐기된 세션의 접근 토큰으로 PostgREST 호출', `내 지원 읽기 ${rd.status} / 메시지 쓰기 ${wr.status} (실제 서버가 거부했는지 확인용)`)
    rec('R3', '폐기된 토큰이어도 권한 경계는 그대로(관리자 함수 거부, 남의 지원 못 봄)', adm.status >= 400 && (other.json ?? []).every((x) => x.seeker_id === C.id))
    // 쓰기가 통했다면 정리(시험 데이터라 영향 없음)
  } catch (e) { rec('M0x', '연결 과정·폐기 세션', false, e.message) }
}

// ── 4. 웹·앱 화면(실제 브라우저, 실제 로컬 스택) ──
if (BASE && jobId) {
  const browser = await chromium.launch()
  const outside = new Set()
  const prepare = async (context) => {
    await context.route('**/*', async (route) => {
    try {
      const u = new URL(route.request().url())
      if (u.host === PROD_HOST) {
        const headers = { ...route.request().headers() }
        const bearer = (headers.authorization ?? '').replace(/^Bearer /, '')
        let ref = ''; try { ref = JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString()).ref ?? '' } catch { /* 토큰 모양이 아니면 그대로 */ }
        headers.apikey = ANON
        // 운영 anon 열쇠(웹 코드에 박혀 있음)로 온 요청만 로컬 anon 열쇠로 바꾼다. 사용자 로그인 토큰은 로컬 GoTrue가 발급한 것이라 그대로 둔다.
        if (!bearer || ref === 'edhuesdnuxlbcfephutq') headers.authorization = `Bearer ${ANON}`
        try { return await route.fetch({ url: API + u.pathname + u.search, headers }).then((resp) => route.fulfill({ response: resp })) } catch { return await route.abort() }
      }
      if (u.host === new URL(BASE).host || u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.protocol === 'data:' || u.protocol === 'blob:') return await route.continue()
      outside.add(u.host); return await route.abort()
    } catch { /* 페이지가 닫히는 중에 이미 처리된 요청 — 무시 */ }
    })
  }
  const reachedProd = () => [...outside].some((h) => /supabase\.co$|viecganban\.vn$/.test(h))
  for (const [name, vp] of [['pc', { width: 1366, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport: vp }); await prepare(context)
    const page = await context.newPage()
    const authCalls = []
    page.on('response', (r) => { if (/\/auth\/v1\/token/.test(r.url())) authCalls.push(r.status()) })
    try {
      await page.goto(`${BASE}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(users.seeker.email)
      await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
      const session = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); try { return JSON.parse(localStorage.getItem(k)).user?.email } catch { return null } })
      rec('F1', `웹(${name}) 화면 로그인 → 실제 GoTrue 토큰 발급·세션 저장`, session === users.seeker.email && authCalls.includes(200), `토큰 요청 ${authCalls.join(',')}`)
      await page.goto(`${BASE}/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction((t) => document.body.innerText.includes(t), COMPANY, { timeout: 30_000 })
      rec('F2', `웹(${name}) 공고 상세가 로컬 스택 데이터로 열림`, true)
      await page.screenshot({ path: `${SHOTS}/web-detail-${name}.png` })
      await page.goto(`${BASE}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-detail"][data-job-id]').first().waitFor({ state: 'visible', timeout: 30_000 })
      rec('F3', `앱(${name}) 공고 상세가 같은 데이터로 열림(웹 로그인 세션 공유 환경)`, true)
      const appSession = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); try { return JSON.parse(localStorage.getItem(k)).user?.email } catch { return null } })
      rec('F4', `앱(${name})에서도 같은 로그인 세션이 보임(웹→앱 교차)`, appSession === users.seeker.email)
      await page.screenshot({ path: `${SHOTS}/app-detail-${name}.png` })
      await page.goto(`${BASE}/app/`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-tabbar"]').first().waitFor({ state: 'visible', timeout: 30_000 })
      const card = page.locator(`[data-job-id="sb-${jobId}"], a[href$="/viec-lam/sb-${jobId}"]`)
      await card.first().waitFor({ state: 'attached', timeout: 30_000 }).then(() => rec('F5', `앱(${name}) 홈에 시험 공고 카드가 보임`, true), async () => rec('F5', `앱(${name}) 홈에 시험 공고 카드가 보임`, false, `홈에 나온 공고 카드 ${await page.locator('[data-job-id]').count()}개 중 없음`))
    } catch (e) { rec('F0', `웹·앱 화면(${name})`, false, e.message.split('\n')[0]) }
    await context.close()
  }
  // ── 고용주 화면 가입 → 공고 작성(#1681): 가입 화면(/dang-ky)을 실제로 눌러 만든 새 계정이 기업 역할을 받고, 그 로그인 그대로 공고를 등록할 수 있는지. 등록 뒤 검사·공개 단계는 아래 J·P 검사가 본다.
  {
    const email = `e2e-signup-${RUN}@example.com`, title = `Nhan vien kho ${RUN}`
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } }); await prepare(context)
    const page = await context.newPage()
    try {
      await page.goto(`${BASE}/dang-ky`, { waitUntil: 'domcontentloaded' })
      await page.locator('button.signup-role-card--employer').click()
      await openEmailLogin(page) // 이메일 칸은 단추를 눌러야 열린다
      await page.locator('input[autocomplete="name"]').fill('E2E Signup Co')
      await page.locator('.login-page__agree input').check() // 약관 동의(필수, 대표 2026-12-25)
      await page.locator('input[type="email"]').fill(email)
      const passwords = page.locator('input[autocomplete="new-password"]')
      await passwords.nth(0).fill(PW); await passwords.nth(1).fill(PW + 'x')
      await page.locator('button[type="submit"]').click()
      const mismatch = await page.locator('.form-error').waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false)
      rec('S1', '가입 화면: 비밀번호 확인이 다르면 계정을 만들지 않고 안내', mismatch && sql(`select count(*) from auth.users where email = '${email}'`) === '0')
      await passwords.nth(1).fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL(/\/bang-dieu-khien/, { timeout: 30_000 })
      const session = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); try { const v = JSON.parse(localStorage.getItem(k)); return { id: v.user?.id, email: v.user?.email, token: v.access_token } } catch { return null } })
      rec('S2', '가입 화면에서 기업 계정 생성 → 바로 로그인되어 기업 관리 화면으로 이동', session?.email === email)
      const role = sql(`select r.role || '/' || s.status from public.account_roles r join public.account_statuses s using (user_id) join auth.users u on u.id = r.user_id where u.email = '${email}'`)
      rec('S3', '새 계정의 역할은 기업, 상태는 사용 중', role === 'employer/active', role)
      const reg = await call('POST', '/rest/v1/rpc/ingest_job', { token: session.token, body: { p: { channel: 'employer', employer_id: session.id, source_text: `E2E Signup Co\nTuyen nhan vien kho\nKCN Yen Phong, Bac Ninh\nLH 0912345678`, company: 'E2E Signup Co', title, description: 'Sap xep hang trong kho', location: 'KCN Yen Phong, Bac Ninh', employer_phone: '0912345678', active: true } } })
      const own = await call('GET', `/rest/v1/local_jobs?select=id,active,employer_id&id=eq.${reg.json}`, { token: session.token })
      const anon = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${reg.json}`)
      rec('S4', '화면으로 가입한 로그인 그대로 공고 등록 → 본인 공고로 저장되고 검사 전에는 비로그인에게 안 보임', reg.status === 200 && own.json?.length === 1 && own.json[0].employer_id === session.id && anon.status === 200 && (anon.json ?? []).length === 0, `등록 ${reg.status} ${reg.code} ${reg.msg}`)
    } catch (e) { rec('S0', '고용주 화면 가입 → 공고 등록', false, e.message.split('\n')[0]) }
    await context.close()
  }
  // ── 앱 등록 → 웹 확인 교차(실제 브라우저·실제 로컬 스택): 기업이 앱(/app/biz/dang-tin)에서 공고를 등록하면 같은 계정의 앱 관리 화면·웹 관리 화면·DB에 같은 공고가 보이고, 비로그인에게는 검사 전이라 안 보인다.
  {
    const APP_TITLE = `Nhan vien phuc vu ${RUN}`.slice(0, 40)
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(context)
    const page = await context.newPage()
    try {
      await page.goto(`${BASE}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(users.employer.email)
      await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
      await page.goto(`${BASE}/app/biz/dang-tin`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-pj"]').waitFor({ state: 'visible', timeout: 30_000 })
      // 6단계 마법사(V3 d13): 단계마다 그 단계 칸을 채우고 '다음(Tiếp tục)'으로 넘어간다. 마지막 6단계의 'Đăng tin'이 기존 저장 입구를 부른다.
      const nextStep = async (n) => { await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click(); await page.locator('[data-testid="app-wz-label"]', { hasText: 'Bước ' + n }).waitFor({ state: 'visible', timeout: 10_000 }) }
      await page.locator('#app-pj-title').fill(APP_TITLE)
      await page.getByLabel('Ngành nghề', { exact: true }).selectOption('am_thuc_do_uong')
      await page.getByLabel('Chi tiết ngành nghề').selectOption('phuc_vu_ban')
      await page.getByRole('button', { name: 'Chính thức', exact: true }).click()
      await page.locator('#app-pj-hires').fill('5')
      await nextStep(2)
      await page.locator('#app-pj-salary').fill('8000000')
      const pickTime = async (label, re) => { const sel = page.getByLabel(label); const v = await sel.evaluate((el, src) => { const r = new RegExp(src); const o = [...el.options].find((x) => r.test(x.value || x.text)); return o ? o.value || o.text : null }, re.source); await sel.selectOption(v) }
      await pickTime('Giờ bắt đầu', /^08/); await pickTime('Giờ kết thúc', /^17/)
      await nextStep(3)
      await page.locator('#app-pj-company').fill('E2E App Co')
      await page.getByLabel('Tỉnh / Thành phố').selectOption({ index: 1 })
      // 3단계 지역: 구/군(옛 군·구)을 고르면 동·사 목록이 그 구/군 것으로 좁혀지고, 지도 칸(핀은 작성자가 누른 곳만 — 안 눌렀으면 핀 없음)이 같은 3단계 화면에 있다
      const wardCountAll = await page.getByLabel('Phường / Xã').locator('option').count()
      await page.getByLabel('Quận / Huyện / Thị xã').selectOption({ index: 1 })
      const wardCountNarrow = await page.getByLabel('Phường / Xã').locator('option').count()
      rec('J1b', '앱 공고 등록 3단계: 구/군을 고르면 동·사 목록이 그 구/군 것으로 좁혀지고 지도 칸이 있음', wardCountNarrow > 1 && wardCountNarrow <= wardCountAll && await page.locator('[data-testid="app-pj-map"]').isVisible())
      await page.getByLabel('Phường / Xã').selectOption({ index: 1 })
      await page.locator('#app-pj-street').fill('12 Nguyễn Văn Cừ')
      await nextStep(4)
      await page.locator('#app-pj-deadline').fill(new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10))
      await nextStep(5)
      await page.locator('#app-pj-phone').fill('0912345678')
      await nextStep(6)
      await page.locator('#app-pj-description').fill('Phục vụ bàn tại nhà hàng, làm theo ca')
      await page.getByRole('button', { name: 'Đăng tin', exact: true }).click()
      const ok = await page.locator('[data-testid="app-pj-done"]').waitFor({ state: 'visible', timeout: 45_000 }).then(() => true, () => false)
      const err = ok ? '' : (await page.locator('#app-pj-error').textContent({ timeout: 2000 }).catch(() => '')) || ''
      rec('J1', '앱 공고 등록 화면에서 필수 칸을 채워 등록(실제 ingest_job)', ok, err.slice(0, 120))
      const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: users.employer.email, password: PW } })
      const et = l.json?.access_token
      const mine = await call('GET', `/rest/v1/local_jobs?select=id,title,active,employer_id&title=eq.${encodeURIComponent(APP_TITLE)}`, { token: et })
      const appJobId = mine.json?.[0]?.id
      rec('J2', '웹과 같은 DB 줄로 저장됨(작성 기업 소유, 기업 토큰으로 조회)', mine.json?.length === 1 && mine.json[0].employer_id === users.employer.id, `${mine.json?.length ?? 0}건`)
      const pub = await call('GET', `/rest/v1/local_jobs?select=id&title=eq.${encodeURIComponent(APP_TITLE)}`)
      rec('J3', '앱에서 등록한 새 공고도 검사 전에는 비로그인에게 안 보임(웹과 같은 공개 규칙)', pub.status === 200 && (pub.json ?? []).length === 0)
      // ── 작업 핀 저장·표시 경로(#1264, API 수준 검증) ──
      // 클릭 검증 못 함(명시): 격리 스택 빌드에는 VietMap 지도 열쇠(VITE_VIETMAP_TILEMAP_KEY)가 없어 PinPickerMap이 지도 대신 안내(app-pj-map-off)를 그린다 — 실제 지도 클릭으로 핀을 찍는 단계는 이 시험에서 못 한다.
      // 그래서 앱 화면의 저장 호출(src/lib/postJobSubmit.saveJobPin)이 부르는 같은 RPC(set_job_pinned_location, p_token=null)를 기업 토큰으로 직접 불러, 위치 원본(job_work_locations)에 poster_pin으로 저장·읽힘을 확인한다.
      // 별도 새 공고를 쓴다(아래 P1이 앱 등록 공고에 확정 위치를 따로 쓰기 때문). 이 공고도 검사 전이라 비공개 그대로여야 한다.
      try {
        const PIN = { lat: 21.2051, lng: 106.0123 }, PIN_ADDR = 'KCN Yen Phong, Bac Ninh'
        const preg = await call('POST', '/rest/v1/rpc/ingest_job', { token: et, body: { p: { channel: 'employer', employer_id: users.employer.id, source_text: `E2E Pin Co ${RUN}\nTuyen nhan vien chay ban\n${PIN_ADDR}\nLH 0912345678`, company: `E2E Pin Co ${RUN}`, title: `Pin ${RUN}`, description: 'Phuc vu ban', location: PIN_ADDR, employer_phone: '0912345678', active: true, occupation_code: '5', occupation_evidence: 'Tuyen nhan vien chay ban' } } })
        const pid = preg.json
        const pre = await call('GET', `/rest/v1/job_work_locations?select=point_authority&job_id=eq.${pid}&point_authority=eq.poster_pin`, { token: et })
        const saved = await call('POST', '/rest/v1/rpc/set_job_pinned_location', { token: et, body: { p_job_id: pid, p_token: null, p_address: PIN_ADDR, p_lat: PIN.lat, p_lng: PIN.lng } })
        const own = await call('GET', `/rest/v1/job_work_locations?select=lat,lng,point_authority,location_verified&job_id=eq.${pid}&point_authority=eq.poster_pin`, { token: et })
        const row = own.json?.[0]
        rec('PIN1', '앱 핀 저장 RPC(기업 본인 토큰) → 위치 원본에 poster_pin 줄로 저장되고 같은 좌표로 읽힘 (지도 클릭은 검증 못 함, API 수준)', preg.status === 200 && Number.isInteger(pid) && (pre.json ?? []).length === 0 && saved.status === 200 && saved.json === true && own.json?.length === 1 && Math.abs(row.lat - PIN.lat) < 1e-6 && Math.abs(row.lng - PIN.lng) < 1e-6, `등록 ${preg.status} 저장 ${saved.status} ${saved.code} 줄 ${own.json?.length} ${row ? `${row.lat},${row.lng} ${row.point_authority} verified ${row.location_verified}` : ''}`)
        const stillHidden = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${pid}`)
        rec('PIN2', '핀을 저장해도 새 공고는 검사 전이라 비로그인에게 비공개 그대로(공개 규칙 약화 없음)', stillHidden.status === 200 && (stillHidden.json ?? []).length === 0)
        const other = await call('POST', '/rest/v1/rpc/set_job_pinned_location', { token: (await call('POST', '/auth/v1/token?grant_type=password', { body: { email: users.employer2.email, password: PW } })).json?.access_token, body: { p_job_id: pid, p_token: null, p_address: PIN_ADDR, p_lat: 10.5, p_lng: 106.5 } })
        const kept = await call('GET', `/rest/v1/job_work_locations?select=lat,lng&job_id=eq.${pid}&point_authority=eq.poster_pin`, { token: et })
        rec('PIN3', '다른 기업은 남의 공고 핀을 바꿀 수 없고 기존 핀 좌표 그대로', other.status >= 400 && kept.json?.length === 1 && Math.abs(kept.json[0].lat - PIN.lat) < 1e-6, `다른 기업 ${other.status} ${other.code}`)
        const anonPin = await call('GET', `/rest/v1/job_work_locations?select=lat,lng&job_id=eq.${pid}&point_authority=eq.poster_pin`)
        observe('PIN4', '비로그인의 위치 원본 읽기(검사 전 공고의 핀)', `status ${anonPin.status} / 줄 ${Array.isArray(anonPin.json) ? anonPin.json.length : '?'} — 공개 화면 표시는 공고가 공개된 뒤의 경로라 이 시험에서 단언하지 않음`)
      } catch (e) { rec('PIN0', '핀 저장 경로', false, e.message.slice(0, 200)) }
      await page.goto(`${BASE}/app/biz/quan-ly-tin`, { waitUntil: 'domcontentloaded' })
      // V3 관리 화면은 상태 탭(Đang đăng·Chờ duyệt·Đã đóng)으로 나뉜다. 방금 등록한 공고는 검사 전이라 "Chờ duyệt" 탭에 있다 — 그 탭을 누른 뒤 같은 공고가 보이는지 본다.
      const tabClicked = await page.getByRole('tab', { name: /Chờ duyệt/ }).click({ timeout: 30_000 }).then(() => true, () => false)
      const inAppRow = await page.locator('[data-testid="app-biz-job"]', { hasText: APP_TITLE }).first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      const inApp = tabClicked && inAppRow
      rec('J4', '앱 관리 화면(Quản lý tin)의 Chờ duyệt 탭에 방금 등록한 같은 공고가 보임', inApp, `탭 선택 ${tabClicked} / 공고 표시 ${inAppRow}`)
      await page.goto(`${BASE}/bang-dieu-khien`, { waitUntil: 'domcontentloaded' })
      const inWeb = await page.waitForFunction((t) => document.body.innerText.includes(t), APP_TITLE, { timeout: 30_000 }).then(() => true, () => false)
      rec('J5', '웹 기업 관리 화면(/bang-dieu-khien)에도 같은 공고가 보임(앱 등록 → 웹 확인)', inWeb)
      await page.screenshot({ path: `${SHOTS}/web-dashboard-after-app-post.png` })
      // 실제 검사기 경로: 앱에서 등록한 공고(필수 칸 전부 채움)에 확정 위치(Google 확인 좌표 쓰기와 같은 DB 쓰기 함수)를 주고 실제 검사기(job-inspect.mjs)를 격리 DB에 그대로 실행 → 검사기가 직접 판정·기록·공개 → 지원 → 대화 → 면접.
      // 위의 직접 기록(M0c)은 DB 공개 조건 검증으로만 본다. 격리 DB 안에서만 — 운영 공개와 무관, 열쇠·알림 없음.
      if (appJobId) {
        try {
          const loc = sql(`select location from public.local_jobs where id = ${appJobId}`)
          sql(`select location_private.write_location(${appJobId}, 'upsert', jsonb_build_object('address', '${loc.replace(/'/g, "''")}', 'lat', 21.2, 'lng', 106.0, 'authority', 'source_verified', 'evidence', jsonb_build_object('source', 'Google place', 'checkedAt', now(), 'evidence', 'e2e same name one place')))`)
          // 직업분류 채우기(저장 뒤 보충, 12-09 일원화): 운영에서는 검사 전에 occupation-fill이 AI 답으로 코드를 채운다. 격리 환경에는 AI 열쇠가 없어 AI 답만 대역으로 주고
          // 쓰기는 실제 채우기 코드(fillOne → 등록 입구 ingest_job·DB 근거 검사)를 그대로 돌린다(#1508: 이 단계가 없어 검사기가 '직업 코드 없음'으로 막았다). 검사기 판정은 건드리지 않는다. 화면 대조 기록(아래)은 내용 지문을 담으므로 코드가 채워진 뒤에 쓴다.
          {
            const pg = (await import('pg')).default
            const { pendingRows, fillOne } = await import('../ocr/occupation-fill.mjs')
            const client = new pg.Client({ connectionString: DB }); await client.connect()
            try { for (const row of await pendingRows(client, `id = ${appJobId}`)) await fillOne(client, row, async () => ({ code: '5131', evidence: 'Phục vụ bàn', reason: 'ok', calls: 0, tokens_in: 0, tokens_out: 0 })) } finally { await client.end() }
          }
          // 화면 대조(detail-read.mjs)는 실제 사이트의 관리자 상세를 브라우저로 보는 별도 단계라 격리 환경에서 돌리지 않는다 — 그 단계의 결과 기록(지금 내용 지문 + 확정 오류 없음)만 같은 칸에 쓴다. 검사기 실행·판정·공개는 실제 코드.
          sql(`update public.local_jobs j set ocr_check = coalesce(ocr_check, '{}'::jsonb) || jsonb_build_object('screen_audit', jsonb_build_object('content_hash', public.job_inspect_content_hash(j), 'findings', '[]'::jsonb)) where id = ${appJobId}`)
          const insp = spawnSync('node', ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs', 'scripts/ops/job-inspect.mjs'], { encoding: 'utf8', env: { ...process.env, SUPABASE_DB_URL: DB, GH_TOKEN: '', REPO: '' }, timeout: 180_000 })
          const st = await call('GET', `/rest/v1/local_jobs?select=active,ocr_check,publish_gate_reason&id=eq.${appJobId}`, { token: SERVICE }).then((r) => r.json?.[0])
          const why = sql(`select left(coalesce(ocr_check->'inspect'->'items', '[]'::jsonb)::text, 1800) from public.local_jobs where id = ${appJobId}`)
          const anon = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${appJobId}`)
          rec('P1', '실제 검사기 실행 → 검사기가 직접 판정·기록(publishable)하고 공개 → 비로그인에게 보임', insp.status === 0 && st?.ocr_check?.inspect?.publishable === true && st?.active === true && anon.json?.length === 1, `종료 ${insp.status} / 검사기록 publishable ${st?.ocr_check?.inspect?.publishable} active ${st?.active} gate ${st?.publish_gate_reason} / 익명 ${anon.json?.length}건 ${why}`)
          if (st?.active === true) {
            const C = users.chain, ct = (await call('POST', '/auth/v1/token?grant_type=password', { body: { email: C.email, password: PW } })).json.access_token
            const body = (x) => ({ job_id: appJobId, seeker_id: C.id, employer_id: users.employer.id, job_title: APP_TITLE, company: 'E2E App Co', ...x })
            const a1 = await call('POST', '/rest/v1/applications', { token: ct, body: body({ seeker_name: 'E2E Chain', seeker_phone: '0900000009' }) })
            const t1 = await call('POST', '/rest/v1/message_threads', { token: ct, headers: { prefer: 'return=representation' }, body: body({ seeker_name: 'E2E Chain', unread_by_employer: true }) })
            const m1 = t1.json?.[0]?.id ? await call('POST', '/rest/v1/messages', { token: ct, body: { thread_id: t1.json[0].id, from_role: 'seeker', body: 'hello inspected' } }) : { status: 0 }
            const i1 = await call('POST', '/rest/v1/interviews', { token: et, body: body({ datetime: new Date(Date.now() + 3 * 86400_000).toISOString(), location: 'KCN Yên Phong', notes: 'e2e', status: 'pending' }) })
            const seen = await Promise.all(['applications', 'message_threads', 'interviews'].map((t) => call('GET', `/rest/v1/${t}?select=job_id&job_id=eq.${appJobId}&seeker_id=eq.${C.id}`, { token: et })))
            rec('P2', '검사기가 공개한 그 공고에서 지원 → 대화 → 면접이 같은 (공고, 구직자)로 이어지고 기업이 모두 봄', a1.status === 201 && t1.status === 201 && m1.status === 201 && i1.status === 201 && seen.every((r) => r.json?.length === 1), `지원 ${a1.status} 대화 ${t1.status} 메시지 ${m1.status} 면접 ${i1.status} / 기업이 본 줄 ${seen.map((r) => r.json?.length).join(',')}`)

            // ── 지원자 메모(#1226): 같은 지원서에서 기업 본인만 저장·조회, 구직자(지원자 본인)·비로그인은 못 봄·못 씀, 1001자 거절
            try {
              const aid = await call('GET', `/rest/v1/applications?select=id&job_id=eq.${appJobId}&seeker_id=eq.${C.id}`, { token: SERVICE }).then((r) => r.json?.[0]?.id)
              const nUrl = `/rest/v1/application_notes?select=note&application_id=eq.${aid}`
              const n1 = await call('POST', '/rest/v1/application_notes', { token: et, headers: { prefer: 'return=minimal' }, body: { application_id: aid, note: 'E2E memo' } })
              const n1r = await call('GET', nUrl, { token: et })
              rec('R1', '기업이 자기 공고 지원서에 메모를 저장하고 다시 읽음', !!aid && n1.status === 201 && n1r.json?.[0]?.note === 'E2E memo', `저장 ${n1.status} 조회 ${n1r.json?.[0]?.note}`)
              const sSee = await call('GET', nUrl, { token: ct })
              const sWrite = await call('POST', '/rest/v1/application_notes', { token: ct, headers: { prefer: 'return=minimal' }, body: { application_id: aid, note: 'seeker note' } })
              const aSee = await call('GET', '/rest/v1/application_notes?select=note')
              rec('R2', '지원자 본인(구직자)·비로그인은 메모를 볼 수도 쓸 수도 없음', sSee.status === 200 && sSee.json?.length === 0 && sWrite.status >= 400 && aSee.status >= 400, `구직자 조회 ${sSee.status}/${sSee.json?.length} 쓰기 ${sWrite.status} 비로그인 ${aSee.status}`)
              const tooLong = await call('PATCH', `/rest/v1/application_notes?application_id=eq.${aid}`, { token: et, headers: { prefer: 'return=minimal' }, body: { note: 'x'.repeat(1001) } })
              const kept = await call('GET', nUrl, { token: et })
              rec('R3', '1001자 메모는 거절되고 기존 메모는 그대로', tooLong.status >= 400 && kept.json?.[0]?.note === 'E2E memo', `수정 ${tooLong.status} 기존 ${kept.json?.[0]?.note}`)
            } catch (e) { rec('R0', '지원자 메모 시험', false, e.message.slice(0, 200)) }

            // ── 신뢰 정보 칸 보호·공개 후 중요 정보 변경 재검사(대표 2026-11-28 V1·V2): 같은 공고에서 정상 수정은 공개 유지, 중요 정보 변경은 검사 대기, 기존 검사기가 통과시키면 다시 공개 ──
            try {
              const own = (body) => call('PATCH', `/rest/v1/local_jobs?id=eq.${appJobId}`, { token: et, headers: { prefer: 'return=minimal' }, body })
              const now = () => call('GET', `/rest/v1/local_jobs?select=active,ocr_check,company_verified,hire_count,company_founded_year,description&id=eq.${appJobId}`, { token: SERVICE }).then((r) => r.json?.[0])
              const before = await now()
              const t1 = await own({ company_verified: true, hire_count: 99, company_founded_year: 1999 })
              const t = await now()
              rec('Q1', '고용주가 직접 수정해도 신뢰 정보 칸(인증 표시·채용 수·설립 연도)은 바뀌지 않음', t1.status < 300 && t?.company_verified === before?.company_verified && t?.hire_count === before?.hire_count && t?.company_founded_year === before?.company_founded_year, `수정 ${t1.status} ${t1.code}`)
              const reg3 = await call('POST', '/rest/v1/rpc/ingest_job', { token: et, body: { p: { channel: 'employer', employer_id: users.employer.id, source_text: `E2E Trust Co ${RUN}\nTuyen nhan vien\nKCN Yen Phong, Bac Ninh\nLH 0912345678`, company: `E2E Trust Co ${RUN}`, title: `Trust ${RUN}`, description: 'Phuc vu', location: 'KCN Yen Phong, Bac Ninh', employer_phone: '0912345678', company_verified: true, hire_count: 5, occupation_code: '5', occupation_evidence: 'Tuyen nhan vien' } } })
              const r3 = reg3.status === 200 ? await call('GET', `/rest/v1/local_jobs?select=company_verified,hire_count&id=eq.${reg3.json}`, { token: SERVICE }).then((r) => r.json?.[0]) : null
              rec('Q2', '등록 입구로 신뢰 정보 칸 값을 넣어도 저장되지 않음(고용주 등록)', reg3.status === 200 && r3?.company_verified === false && r3?.hire_count === null, `등록 ${reg3.status} ${reg3.code}`)
              const e1 = await own({ num_hires: '7', description: `${before?.description ?? ''} Bo sung mo ta.` })
              const e1s = await now()
              rec('Q3', '정상 수정(모집 인원·설명 문장)은 공개 유지', e1.status < 300 && e1s?.active === true, `수정 ${e1.status} active ${e1s?.active}`)
              const e2 = await own({ employer_phone: '0987654321' })
              const e2s = await now()
              rec('Q4', '공개 후 연락처를 바꾸면 검사 대기(inspect_hold)로 — 지금 내용의 검사 통과 전까지 비공개', e2.status < 300 && e2s?.active === false && e2s?.ocr_check?.inspect_hold === true, `수정 ${e2.status} active ${e2s?.active}`)
              sql(`update public.local_jobs j set ocr_check = coalesce(ocr_check, '{}'::jsonb) || jsonb_build_object('screen_audit', jsonb_build_object('content_hash', public.job_inspect_content_hash(j), 'findings', '[]'::jsonb)) where id = ${appJobId}`)
              const insp2 = spawnSync('node', ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs', 'scripts/ops/job-inspect.mjs'], { encoding: 'utf8', env: { ...process.env, SUPABASE_DB_URL: DB, GH_TOKEN: '', REPO: '' }, timeout: 180_000 })
              const e3s = await now()
              rec('Q5', '기존 검사기가 지금 내용으로 통과시키면 다시 공개(검사 대기 → 공개)', insp2.status === 0 && e3s?.active === true, `종료 ${insp2.status} active ${e3s?.active}`)
            } catch (e) { rec('Q0', '신뢰 정보·공개 후 변경 시험', false, e.message.slice(0, 200)) }
          }
        } catch (e) { rec('P0', '실제 검사기 경로', false, e.message.slice(0, 200)) }
      }
    } catch (e) { rec('J0', '앱 등록→웹 확인 교차', false, e.message.split('\n')[0]) }
    await context.close()
  }
  // ── 새 기기 CV 동기화(#1263, 실제 앱 화면): 구직자가 앱 CV 화면에서 저장 → 완전히 새 브라우저(빈 localStorage = 새 기기)로 같은 계정 로그인 → 마이·CV 화면에 저장한 CV가 보임
  //    → 새 기기에서 모든 칸을 비워 저장 시도해도 서버 CV가 덮어써지지 않음(저장 거절) → 또 다른 새 기기로 다시 로그인해도 원래 내용. 서버 값은 서비스 키로 읽어 대조한다.
  {
    const S = users.cvs
    const CV = { fullName: `E2E CV Sync ${RUN % 100000}`, phone: '0911222333', email: `e2e-cv-${RUN % 100000}@example.com`, city: 'Bắc Ninh', headline: 'Nhan vien phuc vu', objective: `e2e cv sync ${RUN}` }
    const field = (page, label, tag = 'input') => page.locator('label.app-field', { hasText: label }).locator(tag).first()
    const serverCv = async () => (await call('GET', `/rest/v1/user_cvs?select=cv_data&user_id=eq.${S.id}`, { token: SERVICE })).json?.[0]?.cv_data
    const sameAsOriginal = (d) => !!d && Object.entries(CV).every(([k, v]) => d[k] === v)
    const newDevice = async () => { // 완전히 새 브라우저 컨텍스트(저장된 것 없음)에서 같은 계정으로 로그인
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(context)
      const page = await context.newPage()
      await page.goto(`${BASE}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(S.email)
      await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
      return { context, page }
    }
    const meCount = async (page) => { // 마이 탭 CV 칸: 숫자 1 + '미완성 CV' 안내 없음 (useCvSaved)
      await page.goto(`${BASE}/app/ho-so`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-me-stats"]').waitFor({ state: 'visible', timeout: 30_000 })
      const one = await page.waitForFunction(() => document.querySelector('[data-testid="app-me-stats"] a b')?.textContent?.trim() === '1', null, { timeout: 20_000 }).then(() => true, () => false)
      return one && (await page.locator('[data-testid="app-me-cvnotice"]').count()) === 0
    }
    const cvFormHas = async (page) => {
      await page.goto(`${BASE}/app/ho-so/cv`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-cv"]').waitFor({ state: 'visible', timeout: 30_000 })
      return await page.waitForFunction(({ n, h }) => { const v = (t) => [...document.querySelectorAll('label.app-field')].find((l) => l.textContent.includes(t))?.querySelector('input')?.value; return v('Họ và tên') === n && v('Vị trí mong muốn') === h }, { n: CV.fullName, h: CV.headline }, { timeout: 20_000 }).then(() => true, () => false)
    }
    let A, B, C
    try {
      // 기기 A: 저장
      A = await newDevice()
      await A.page.goto(`${BASE}/app/ho-so/cv`, { waitUntil: 'domcontentloaded' })
      await A.page.locator('[data-testid="app-cv"]').waitFor({ state: 'visible', timeout: 30_000 })
      await A.page.waitForLoadState('networkidle').catch(() => {})
      await field(A.page, 'Họ và tên').fill(CV.fullName); await field(A.page, 'Số điện thoại').fill(CV.phone); await field(A.page, 'Email').fill(CV.email); await field(A.page, 'Thành phố / tỉnh').fill(CV.city)
      await field(A.page, 'Vị trí mong muốn').fill(CV.headline); await field(A.page, 'Giới thiệu ngắn', 'textarea').fill(CV.objective)
      await A.page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
      await A.page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
      const done = await A.page.locator('[data-testid="app-cv-done"]').waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      const first = await serverCv()
      rec('CV1', '구직자가 앱 CV 화면에서 저장 → 서버(user_cvs)에 같은 내용이 저장됨', done && sameAsOriginal(first), `완료 화면 ${done} / 서버 이름 ${first?.fullName === CV.fullName}`)
      await A.context.close(); A = null

      // 기기 B(새 기기): 로그인만 했는데 마이·CV 화면에 저장한 CV가 보임
      B = await newDevice()
      const meOk = await meCount(B.page)
      const local = await B.page.evaluate((n) => Object.keys(localStorage).some((k) => /vgb_cv_draft/.test(k) && (localStorage.getItem(k) ?? '').includes(n)), CV.fullName)
      rec('CV2', '새 기기(빈 localStorage)에서 같은 계정 로그인 → 마이 화면 CV 칸 1·미완성 안내 없음, 기기 칸에 서버 CV가 채워짐(syncAccountCvOnLogin)', meOk && local, `마이 CV 칸 ${meOk} / 기기 칸 ${local}`)
      const formOk = await cvFormHas(B.page)
      await B.page.screenshot({ path: `${SHOTS}/app-cv-new-device.png` })
      rec('CV3', '새 기기의 CV 화면에 저장한 이름·희망 직무가 입력 칸에 보임', formOk)

      // 새 기기에서 '빈 저장 시도': 칸을 모두 비우고 저장 → 거절(오류 안내), 서버 CV는 그대로
      for (const [l, t] of [['Họ và tên', 'input'], ['Số điện thoại', 'input'], ['Email', 'input'], ['Thành phố / tỉnh', 'input'], ['Vị trí mong muốn', 'input'], ['Giới thiệu ngắn', 'textarea']]) await field(B.page, l, t).fill('')
      await B.page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
      await B.page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
      const blocked = await B.page.locator('.app-form__error[role="alert"]', { hasText: 'Không lưu được CV' }).waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
      const doneBlank = await B.page.locator('[data-testid="app-cv-done"]').count()
      const afterBlank = await serverCv()
      rec('CV4', '새 기기에서 빈 CV 저장 시도는 거절되고 서버 CV는 원래 내용 그대로(데이터 손실 없음)', blocked && doneBlank === 0 && sameAsOriginal(afterBlank), `거절 안내 ${blocked} / 완료 화면 ${doneBlank} / 서버 원본 유지 ${sameAsOriginal(afterBlank)}`)
      await B.context.close(); B = null

      // 기기 C(또 다른 새 기기): 다시 로그인해도 원래 내용
      C = await newDevice()
      const meOk2 = await meCount(C.page), formOk2 = await cvFormHas(C.page), finalCv = await serverCv()
      rec('CV5', '빈 저장 시도 뒤 또 다른 새 기기로 재로그인해도 마이·CV 화면과 서버 모두 원래 CV', meOk2 && formOk2 && sameAsOriginal(finalCv), `마이 ${meOk2} / CV 화면 ${formOk2} / 서버 ${sameAsOriginal(finalCv)}`)
    } catch (e) { rec('CV0', '새 기기 CV 동기화', false, e.message.split('\n')[0]) }
    for (const d of [A, B, C]) await d?.context.close().catch(() => {})
  }
  // ── 앱·웹 업데이트 뒤 호환(G): 새 빌드가 올라간 뒤에도 ① 옛 캐시 조각이 새 화면을 가리지 않고 ② 옛 모양·깨진 저장값이 있어도 화면이 죽지 않고 ③ 만료된 접근 토큰은 새로고침 토큰으로 조용히 이어진다 ──
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)))
    const tokenCalls = []
    page.on('response', (r) => { if (/\/auth\/v1\/token\?grant_type=refresh_token/.test(r.url())) tokenCalls.push(r.status()) })
    const alive = async (label, url, ready) => {
      errors.length = 0
      await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded' })
      const ok = await page.locator(ready).first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      const rootText = await page.evaluate(() => (document.getElementById('root')?.innerText ?? '').length)
      return { ok: (ok || rootText > 200) && rootText > 20 && errors.length === 0, note: `${label}: 화면 ${ok ? '뜸' : '안 뜸'} / 글자 ${rootText} / 스크립트 오류 ${errors.length}${errors[0] ? ' ' + errors[0] : ''}` }
    }
    try {
      await page.goto(`${BASE}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(users.seeker.email)
      await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
      // ① 옛 버전 캐시 조각(가짜 화면)을 심고 새로고침 — 서비스 워커는 항상 네트워크(sw.js), 옛 캐시는 쓰지 않아야 한다
      await page.evaluate(async () => { for (const n of ['viecganban-v1', 'viecganban-v2']) { const c = await caches.open(n); await c.put('/', new Response('<html><body>STALE-BUILD</body></html>', { headers: { 'content-type': 'text/html' } })) } })
      const staleBefore = await page.evaluate(async () => (await caches.keys()).filter((k) => /^viecganban-v[12]$/.test(k)).length)
      const w = await alive('웹 홈', '/', 'header, [data-testid], main')
      const stale = await page.evaluate(() => document.body.innerText.includes('STALE-BUILD'))
      rec('L1', '옛 버전 캐시 조각이 남아 있어도 새 화면이 그대로 뜸(캐시가 화면을 가리지 않음)', staleBefore === 2 && w.ok && !stale, w.note)
      // ② 옛 모양·깨진 저장값: 같은 키에 JSON이 아닌 글, 모양이 다른 값(배열↔객체), null을 넣는다
      const uid = users.seeker.id
      await page.evaluate((id) => {
        const bad = ['{not json', '"str"', '123', '[]', '{"x":1}', 'null', '[1,"a",null]']
        const keys = ['vgb:app:region', 'vgb:map-r1:viewport', 'vgb_notifications', 'vgb_notif_seen_statuses', 'vgb_notif_seen_deadlines', 'vgb_jobs_view_mode', 'vgb_posted_jobs', 'vgb_profile', 'vgb_saved_job_ids', 'vgb_near_me_address_history', 'vgb_location_prompt_v1', 'vgb_local_profile_cv_claimed_by', 'vgb_cv_draft', 'vgb:postjob-preview', 'vgb:postjob-draft', 'vgb:postjob-contact', 'vgb_account_import:' + id]
        let i = 0
        for (const k of keys) for (const scope of ['', ':' + id, ':guest']) localStorage.setItem(k + scope, bad[i++ % bad.length])
      }, uid)
      const results = []
      for (const [label, url, ready] of [['웹 홈', '/', 'header, main'], ['웹 프로필', '/ho-so', 'header, main'], ['웹 공고 상세', `/viec-lam/sb-${jobId}`, 'header, main'], ['앱 홈', '/app/', '[data-testid="app-tabbar"]'], ['앱 내 정보', '/app/ho-so', '[data-testid="app-tabbar"]'], ['앱 기업', '/app/biz', '[data-testid="app-tabbar"]']]) results.push(await alive(label, url, ready))
      rec('L2', '옛 모양·깨진 저장값(JSON 아님·모양 다름·null)이 있어도 웹 3화면·앱 3화면이 죽지 않음', results.every((r) => r.ok), results.filter((r) => !r.ok).map((r) => r.note).join(' / ') || `${results.length}화면 모두 정상`)
      // ③ 접근 토큰 만료 + 새로고침 토큰 유효 → 새로고침 뒤 자동 갱신으로 로그인 유지
      await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); const v = JSON.parse(localStorage.getItem(k)); v.expires_at = 1; v.expires_in = 0; localStorage.setItem(k, JSON.stringify(v)) })
      tokenCalls.length = 0
      await page.goto(`${BASE}/app/ho-so`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-tabbar"]').first().waitFor({ state: 'visible', timeout: 30_000 })
      await page.waitForTimeout(3000)
      const after = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); try { const v = JSON.parse(localStorage.getItem(k)); return { email: v.user?.email, exp: v.expires_at } } catch { return {} } })
      rec('L3', '접근 토큰이 만료돼도 새로고침 토큰으로 조용히 갱신되어 로그인 유지(앱)', tokenCalls.includes(200) && after.email === users.seeker.email && after.exp > Math.floor(Date.now() / 1000), `갱신 요청 ${tokenCalls.join(',') || '없음'} / 만료 ${after.exp}`)
      // ④ 새로고침 토큰까지 못 쓰게 된 세션(서버에서 전체 로그아웃) → 화면이 죽지 않고 로그아웃 상태로 열림
      const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: users.seeker.email, password: PW } })
      await call('POST', '/auth/v1/logout?scope=global', { token: l.json?.access_token })
      const dead = await alive('앱 홈(세션 폐기)', '/app/', '[data-testid="app-tabbar"]')
      const deadWeb = await alive('웹 홈(세션 폐기)', '/', 'header, main')
      rec('L4', '서버에서 세션이 폐기돼도(옛 기기) 웹·앱이 죽지 않고 열림', dead.ok && deadWeb.ok, `${dead.note} / ${deadWeb.note}`)
    } catch (e) { rec('L0', '업데이트 뒤 캐시·세션 호환', false, e.message.split('\n')[0]) }
    await context.close()
  }
  // ── 저장 실패 재시도(앱 화면): 지원·메시지 보내기 요청이 한 번 끊기면 오류가 보이고, 다시 시도하면 정확히 한 줄만 저장된다(중복 저장 없음) ──
  {
    const loginUi = async (page, u) => {
      await page.goto(`${BASE}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(u.email); await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
    }
    const cutOnce = async (page, re) => { let cut = 0; await page.route(re, async (route) => { if (route.request().method() === 'POST' && cut === 0) { cut++; return route.abort('failed') } return route.fallback() }); return () => cut }
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(context)
    const page = await context.newPage()
    try {
      // 지원
      await loginUi(page, users.retry)
      await page.goto(`${BASE}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-actionbar"]').waitFor({ state: 'visible', timeout: 30_000 })
      const kind = await page.locator('[data-testid="app-actionbar"]').getAttribute('data-action')
      if (kind !== 'internal') observe('N1', '앱 사이트 안 지원 재시도', `이 시험 공고의 지원 방식이 '${kind}'라 건너뜀`)
      else {
        const cuts = await cutOnce(page, '**/rest/v1/applications*')
        await page.getByRole('button', { name: 'Ứng tuyển ngay', exact: true }).click()
        await page.getByRole('button', { name: 'Xác nhận ứng tuyển' }).click()
        const sawError = await page.locator('[data-testid="app-apply"][data-phase="error"]').waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
        const none = await call('GET', `/rest/v1/applications?select=id&job_id=eq.${jobId}&seeker_id=eq.${users.retry.id}`, { token: SERVICE })
        await page.getByRole('button', { name: 'Thử lại' }).click()
        await page.getByRole('button', { name: 'Xác nhận ứng tuyển' }).click()
        const ok = await page.locator('[data-testid="app-apply"][data-phase="success"]').waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
        const rows = await call('GET', `/rest/v1/applications?select=id&job_id=eq.${jobId}&seeker_id=eq.${users.retry.id}`, { token: SERVICE })
        rec('N1', '앱 지원: 요청이 끊기면 오류 → 다시 시도하면 성공, 저장된 지원은 정확히 1줄(끊긴 동안 0줄)', cuts() === 1 && sawError && none.json?.length === 0 && ok && rows.json?.length === 1, `끊김 ${cuts()} 오류 ${sawError} 끊긴 뒤 ${none.json?.length}줄 성공 ${ok} 최종 ${rows.json?.length}줄`)
        await page.reload({ waitUntil: 'domcontentloaded' })
        const applied = await page.getByText('Đã ứng tuyển', { exact: true }).first().waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
        rec('N2', '지원한 공고를 다시 열면 "Đã ứng tuyển"(재지원 버튼 없음)', applied)
      }
      // 메시지(스레드는 위 연결 시험에서 만든 chain 사용자 것)
      await page.context().clearCookies(); await page.evaluate(() => localStorage.clear())
      await loginUi(page, users.chain)
      await page.goto(`${BASE}/app/ho-so/tin-nhan?job=sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      const box = page.getByLabel('Tin nhắn')
      await box.waitFor({ state: 'visible', timeout: 30_000 })
      const body = `retry-msg-${RUN}`
      const cutsM = await cutOnce(page, '**/rest/v1/messages*')
      await box.fill(body); await page.getByRole('button', { name: 'Gửi' }).click()
      const err = await page.getByText('Không gửi được tin nhắn').waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
      const restored = (await box.inputValue()) === body
      const before = await call('GET', `/rest/v1/messages?select=id&body=eq.${body}`, { token: SERVICE })
      await page.getByRole('button', { name: 'Gửi' }).click()
      const shown = await page.locator('.app-conv__bubble p', { hasText: body }).first().waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
      const after = await call('GET', `/rest/v1/messages?select=id&body=eq.${body}`, { token: SERVICE })
      rec('N3', '앱 메시지: 보내기가 끊기면 오류+쓴 글 복원 → 다시 보내면 1개만 저장(끊긴 동안 0개)', cutsM() === 1 && err && restored && before.json?.length === 0 && shown && after.json?.length === 1, `끊김 ${cutsM()} 오류 ${err} 복원 ${restored} 끊긴 뒤 ${before.json?.length}개 화면 ${shown} 최종 ${after.json?.length}개`)
    } catch (e) { rec('N0', '저장 실패 재시도', false, e.message.split('\n')[0]) }
    await context.close()
  }
  // ── 실제 구버전 → 신버전 업데이트(같은 주소에서 옛 빌드를 새 빌드로 바꿔 끼움): 로그인·저장값 유지, 새 코드가 실제로 뜸, 옛 탭에서 안 받은 화면으로 가도 안 죽음 ──
  if (process.env.UPDATE_BASE) {
    const UB = process.env.UPDATE_BASE
    const sw = (to) => fetch(`${UB}/__switch?to=${to}`).then((r) => r.text())
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(context)
    const page = await context.newPage()
    const errors = []; page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 140)))
    const diag = []; page.on('response', (r) => { if (/\/assets\//.test(r.url()) && (r.status() >= 400 || /html/.test(r.headers()['content-type'] ?? ''))) diag.push(`${r.status()} ${r.url().split('/').pop()} ${(r.headers()['content-type'] ?? '').slice(0, 20)}`) })
    page.on('console', (m) => { if (m.type() === 'error') diag.push('console: ' + m.text().slice(0, 100)) })
    let navs = 0; page.on('framenavigated', (f) => { if (f === page.mainFrame()) { navs++; errors.length = 0 } })  // 새로고침 전 옛 탭에서 난 오류는 복구 전 순간 오류라 새로고침 뒤 상태만 본다
    const mainScript = () => page.evaluate(() => [...document.scripts].map((x) => x.src).find((x) => /\/assets\/.*\.js/.test(x)) ?? '')
    try {
      // 옛 버전은 연락처·설명 칸을 표에서 직접 읽던 때의 DB와 함께 돌았다 — 그 권한은 옛 버전 동안만 되살리고 배포(new) 순간 다시 회수한다(대표 2026-12-22 연락처 노출 차단).
      const OLD_COLS = '(employer_phone, contact_zalo, contact_name, description, description_html)'
      sql(`grant select ${OLD_COLS} on public.local_jobs to anon, authenticated`)
      await sw('old')
      await page.goto(`${UB}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(users.upd.email); await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
      await page.goto(`${UB}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-actionbar"]').waitFor({ state: 'visible', timeout: 30_000 })
      await page.locator('[data-testid="app-actionbar"] button[aria-label="Lưu tin"]').click()
      await page.locator('[data-testid="app-actionbar"] button[aria-label="Bỏ lưu tin"]').waitFor({ state: 'visible', timeout: 10_000 })
      const oldScript = await mainScript()
      await page.goto(`${UB}/app/`, { waitUntil: 'domcontentloaded' })   // 옛 버전 홈(메시지 화면 조각은 아직 안 받음)
      await page.locator('[data-testid="app-tabbar"]').first().waitFor({ state: 'visible', timeout: 30_000 })
      const oldHome = await mainScript()
      // 홈이 지도 조각(HomeMapCanvas) 등 다른 지연 조각을 다 받은 뒤에 배포로 바꾼다 — 안 받은 조각이 배포 뒤에 요청되면 이 시험이 보려는 '메시지 화면 조각'이 아닌 다른 조각 오류가 끼어
      // 옛 홈이 다시 그려지는 동안 탭 클릭이 30초 내내 못 눌리던 간헐 실패(U0, 같은 SHA에서 성공·실패가 섞임)의 원인이다. 시험 대상(안 받은 화면으로 이동)은 그대로다.
      await page.waitForLoadState('networkidle')
      sql(`revoke select ${OLD_COLS} on public.local_jobs from anon, authenticated`)
      await sw('new')   // ← 배포: 같은 주소가 이제 새 빌드를 준다. 열려 있는 탭은 옛 코드 그대로.
      // (a) 옛 탭에서 아직 안 받은 화면(앱 메시지)으로 이동 — 옛 조각 파일이 새 배포에는 없다
      errors.length = 0
      await page.locator('[data-testid="app-tabbar"] a[href$="/ho-so"]').first().click()
      await page.waitForTimeout(6000)
      const recovered = await page.locator('[data-testid="app-me"]').first().isVisible().catch(() => false)
      const txt = await page.evaluate(() => (document.getElementById('root')?.innerText ?? '').length)
      observe('U1', '옛 버전(복구 장치 없는 2a6b249) 탭에서 배포 뒤 안 받은 화면으로 이동', `화면 ${recovered ? '뜸' : '안 뜸'} / 글자 ${txt} / 오류 ${errors.length}${errors[0] ? ' ' + errors[0] : ''} / 조각·콘솔 ${diag.slice(0, 5).join(' | ')} — 복구 장치는 이 PR 이후 버전부터 들어가므로 예전 버전 탭은 구조상 복구 못 함(새로고침 필요)`)
      // (b) 새로고침: 새 빌드가 실제로 뜨고, 로그인·저장값이 그대로
      await page.goto(`${UB}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-actionbar"]').waitFor({ state: 'visible', timeout: 30_000 })
      const newScript = await mainScript()
      rec('U2', '새로고침하면 새 빌드(다른 파일 이름)가 실제로 떠 있음', !!oldScript && !!newScript && oldScript !== newScript, `옛 ${oldScript.split('/').pop()} → 새 ${newScript.split('/').pop()}`)
      const sess = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); try { return JSON.parse(localStorage.getItem(k)).user?.email } catch { return null } })
      const saved = await page.locator('[data-testid="app-actionbar"] button[aria-label="Bỏ lưu tin"]').waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false)
      rec('U3', '업데이트 뒤에도 로그인이 유지되고 옛 버전에서 저장한 공고가 그대로 저장됨', sess === users.upd.email && saved, `세션 ${sess === users.upd.email} / 저장표시 ${saved}`)
      errors.length = 0
      await page.goto(`${UB}/`, { waitUntil: 'domcontentloaded' })
      const webOk = await page.locator('header, main').first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      rec('U4', '업데이트 뒤 웹 화면도 정상(같은 세션)', webOk && errors.length === 0, `오류 ${errors.length}`)
      // 현재 버전(복구 장치 있음) 탭이 열려 있는 상태에서 그다음 배포가 올라오는 경우 — 복구 장치가 실제로 동작해야 한다
      await page.goto(`${UB}/app/`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="app-tabbar"]').first().waitFor({ state: 'visible', timeout: 30_000 })
      const curScript = await mainScript()
      await page.waitForLoadState('networkidle')   // 위와 같은 이유: 홈의 다른 지연 조각을 다 받은 뒤 다음 배포로 바꾼다
      await sw('next')
      errors.length = 0; diag.length = 0; navs = 0
      await page.locator('[data-testid="app-tabbar"] a[href$="/ho-so"]').first().click()
      const reached = await page.locator('[data-testid="app-me"]').waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
      const nextScript = await mainScript()
      rec('U5', '현재 버전 탭에서 그다음 배포 뒤 안 받은 화면으로 이동하면 자동 새로고침으로 새 빌드를 받아 화면이 정상 표시됨', reached && nextScript !== curScript && errors.length === 0, `화면 ${reached} / ${curScript.split('/').pop()} → ${nextScript.split('/').pop()} / 오류 ${errors.length}${errors[0] ? ' ' + errors[0] : ''} / 주소 이동 ${navs}번 / 조각·콘솔 ${diag.slice(0, 5).join(' | ')}`)
      // 세션 저장소가 막힌 브라우저(프라이빗 모드 등)에서 조각 파일이 계속 안 받아질 때 새로고침을 무한 반복하지 않아야 한다(복구 함수의 1분 1회 제한이 저장소 없이도 지켜지는지)
      await sw('new')
      const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(ctx2)
      await ctx2.addInitScript(() => { Object.defineProperty(window, 'sessionStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError') } }) })
      await ctx2.route('**/assets/MeScreen-*.js', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' }))   // 조각 파일이 계속 안 받아지는 상태(깨진 배포)
      const p2 = await ctx2.newPage()
      let loads = 0; p2.on('framenavigated', (f) => { if (f === p2.mainFrame()) loads++ })
      await p2.goto(`${UB}/app/`, { waitUntil: 'domcontentloaded' })
      await p2.locator('[data-testid="app-tabbar"]').first().waitFor({ state: 'visible', timeout: 30_000 })
      await p2.locator('[data-testid="app-tabbar"] a[href$="/ho-so"]').first().click()
      await p2.waitForTimeout(12_000)
      rec('U6', '세션 저장소가 막히고 조각 파일이 계속 안 받아져도 새로고침은 1번만(무한 반복 없음)', loads <= 6, `주소 이동 ${loads}번(수정 전 12초에 101번 반복 — 처음 열기·탭 이동·새로고침 1번 안팎이면 정상)`)
      await ctx2.close()
      void oldHome
    } catch (e) { rec('U0', '구버전→신버전 업데이트', false, e.message.split('\n')[0]) }
    await context.close()
  }
  // ── 앱 지원 버튼 실제 클릭(대표 2026-11-28 A): 구직자 로그인 → 앱 상세에서 지원 → DB 저장 → 다시 열면 '지원함' → 기업이 앱 지원자 탭에서 접수 확인 → 기업 계정은 지원 불가. 시험 데이터는 이 격리 스택에서만 만들고 아래 정리 단계(W)가 지운다. ──
  {
    const loginApp = async (page, u) => {
      await page.goto(`${BASE}/dang-nhap`, { waitUntil: 'domcontentloaded' })
      await openEmailLogin(page)
      await page.locator('input[type="email"]').fill(u.email)
      await page.locator('input[type="password"]').fill(PW)
      await page.locator('button[type="submit"]').click()
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => /auth-token/.test(k)), null, { timeout: 30_000 })
    }
    const countApps = (uid) => Number(sql(`select count(*) from public.applications where job_id = ${jobId} and seeker_id = '${uid}'`))
    try {
      await makeUser('uiseeker')
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(ctx)
      const page = await ctx.newPage()
      await loginApp(page, users.uiseeker)
      await page.goto(`${BASE}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: /Ứng tuyển ngay/ }).first().click()
      await page.locator('[data-testid="app-apply"][data-phase="confirm"]').waitFor({ state: 'visible', timeout: 20_000 })
      await page.getByRole('button', { name: 'Xác nhận ứng tuyển' }).click()
      const done = await page.locator('[data-testid="app-apply"][data-phase="success"]').waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      rec('AP1', '앱 지원 버튼 → 확인 시트 → 제출 성공(구직자 로그인)', done)
      await page.screenshot({ path: `${SHOTS}/app-apply-success.png` })
      rec('AP2', '지원이 DB에 정확히 1줄 저장됨(구직자·공고·기업 연결)', countApps(users.uiseeker.id) === 1, `${countApps(users.uiseeker.id)}줄`)
      await page.goto(`${BASE}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      const applied = await page.locator('.app-actionbar__main--off', { hasText: 'Đã ứng tuyển' }).first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      rec('AP3', '다시 열면 지원 버튼이 "지원함"으로 바뀌어 중복 지원 단추가 없음', applied && (await page.getByRole('button', { name: /Ứng tuyển ngay/ }).count()) === 0)
      await ctx.close()
      const ectx = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(ectx)
      const ep = await ectx.newPage()
      await loginApp(ep, users.employer)
      await ep.goto(`${BASE}/app/biz/quan-ly-tin`, { waitUntil: 'domcontentloaded' })
      await ep.getByRole('tab', { name: /Ứng viên/ }).click()
      const seen = await ep.locator('[data-testid="app-biz-applicant"]').first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
      rec('AP4', '기업이 앱 지원자 탭(Ứng viên)에서 접수된 지원을 봄', seen)
      await ep.screenshot({ path: `${SHOTS}/app-biz-applicants.png` })
      // AP4b(#1276): 기업이 앱 화면에서 지원자와의 대화에 답장 → 구직자 앱 화면에 그 메시지가 보임(I6~I10은 API만 본 단계). 대화는 위 연결 시험(chain 구직자·고정 공고)에서 만든 것.
      try {
        const threadId = sql(`select id from public.message_threads where job_id = ${jobId} and seeker_id = '${users.chain.id}' and employer_id = '${users.employer.id}' limit 1`)
        const reply = `biz-reply-${RUN}`
        await ep.goto(`${BASE}/app/biz/tin-nhan?thread=${threadId}`, { waitUntil: 'domcontentloaded' })
        const rbox = ep.getByLabel('Tin nhắn')
        await rbox.waitFor({ state: 'visible', timeout: 30_000 })
        await rbox.fill(reply)
        await ep.getByRole('button', { name: 'Gửi' }).click()
        const mine = await ep.locator('.app-conv__bubble--me p', { hasText: reply }).first().waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
        const saved = Number(sql(`select count(*) from public.messages where thread_id = '${threadId}' and from_role = 'employer' and body = '${reply}'`))
        await ep.screenshot({ path: `${SHOTS}/app-biz-reply.png` })
        const sctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); await prepare(sctx)
        const sp = await sctx.newPage()
        await loginApp(sp, users.chain)
        await sp.goto(`${BASE}/app/ho-so/tin-nhan?job=sb-${jobId}`, { waitUntil: 'domcontentloaded' })
        const seekerSees = await sp.locator('.app-conv__bubble:not(.app-conv__bubble--me) p', { hasText: reply }).first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
        await sp.screenshot({ path: `${SHOTS}/app-seeker-sees-reply.png` })
        await sctx.close()
        rec('AP4b', '기업이 앱 대화 화면에서 답장 → DB에 1줄 저장 → 구직자 앱 대화 화면에 그 답장이 상대 말풍선으로 보임', !!threadId && mine && saved === 1 && seekerSees, `기업 화면 ${mine} / 저장 ${saved}줄 / 구직자 화면 ${seekerSees}`)
      } catch (e) { rec('AP4b', '기업 앱 답장 → 구직자 앱 화면', false, e.message.split('\n')[0]) }
      // AP4c(#1276): 기업이 앱 지원자 탭에서 '면접 잡기'(Hẹn phỏng vấn 시트)로 면접을 등록(I11~I15는 API만 본 단계). 방금 지원한 uiseeker 한 명을 대상으로 한다.
      try {
        const nm = sql(`select seeker_name from public.applications where job_id = ${jobId} and seeker_id = '${users.uiseeker.id}' limit 1`)
        const ivCount = () => Number(sql(`select count(*) from public.interviews where job_id = ${jobId} and seeker_id = '${users.uiseeker.id}' and employer_id = '${users.employer.id}'`))
        const ivBefore = ivCount()
        await ep.goto(`${BASE}/app/biz/quan-ly-tin?tab=ung-vien`, { waitUntil: 'domcontentloaded' })
        const row = nm ? ep.locator('[data-testid="app-biz-applicant"]', { hasText: nm }).first() : ep.locator('[data-testid="app-biz-applicant"]').first()
        await row.getByRole('button', { name: /Hẹn phỏng vấn/ }).click({ timeout: 30_000 })
        await ep.locator('[data-testid="app-interview-form"]').waitFor({ state: 'visible', timeout: 20_000 })
        const day = new Date(Date.now() + 3 * 86400_000).toISOString().split('T')[0]
        await ep.getByLabel('Ngày').fill(day)
        await ep.getByRole('button', { name: 'Xác nhận lịch' }).click()
        const ok = await ep.getByText('Đã đặt lịch phỏng vấn thành công!').waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
        const ivAfter = ivCount()
        await ep.screenshot({ path: `${SHOTS}/app-biz-interview.png` })
        await ep.goto(`${BASE}/app/biz/quan-ly-tin?tab=ung-vien`, { waitUntil: 'domcontentloaded' })
        const slot = await ep.locator('[data-testid="app-biz-applicant"]', { hasText: nm ?? '' }).first().locator('.app-bizapp__slot').waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)
        rec('AP4c', '기업이 앱 지원자 탭에서 면접 시트로 일정 등록 → 성공 안내 → DB에 1줄 → 다시 열면 지원자 줄에 일정 표시', ok && ivBefore === 0 && ivAfter === 1 && slot, `성공 안내 ${ok} / 면접 ${ivBefore}→${ivAfter}줄 / 일정 표시 ${slot}`)
      } catch (e) { rec('AP4c', '기업 앱 면접 잡기 화면', false, e.message.split('\n')[0]) }
      await ep.goto(`${BASE}/app/viec-lam/sb-${jobId}`, { waitUntil: 'domcontentloaded' })
      await ep.getByRole('button', { name: /Ứng tuyển ngay/ }).first().click().catch(() => {})
      const before = Number(sql(`select count(*) from public.applications where job_id = ${jobId} and seeker_id = '${users.employer.id}'`))
      await ep.getByRole('button', { name: 'Xác nhận ứng tuyển' }).click({ timeout: 10_000 }).catch(() => {})
      const errPhase = await ep.locator('[data-testid="app-apply"][data-phase="error"]').waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
      const after = Number(sql(`select count(*) from public.applications where job_id = ${jobId} and seeker_id = '${users.employer.id}'`))
      // 기업 계정의 지원은 거절된다(20261128060000_applications_insert_not_employer — applications_insert 정책의 기업 역할 거절 조건). 격리 스택은 저장소 migration 전체를 올리므로 이 migration이 적용된 상태다.
      rec('AP5', '기업 계정은 앱에서 지원할 수 없음(오류 안내, 지원 줄 생기지 않음)', before === 0 && after === 0 && errPhase, `오류 ${errPhase} / 저장된 줄 ${after}`)
      await ectx.close()
    } catch (e) { rec('AP0', '앱 지원 클릭 흐름', false, e.message.split('\n')[0]) }
  }
  rec('G1', '브라우저에서 운영 주소(Supabase·서비스)로 나간 요청 없음(전부 로컬로 바꿔 보내거나 막음)', !reachedProd(), `바깥 호스트 ${[...outside].join(',') || '없음'}`)
  await browser.close()
} else observe('F', '웹·앱 화면 단계', 'BASE_URL 없음 또는 시험 공고 없음 — 건너뜀')

// ── W. 시험 데이터 정리 경로(#1192, scripts/ops/e2e-cleanup.mjs)를 실제 GoTrue·Storage·PostgREST 스택에서 확인 ──
// 운영 --full 실행이 쓸 순서 그대로: 저장소 경로 읽기·소유 검증 → 저장소 API 삭제(되풀이 안전) → cleanupSql(deleteUsers:false) → GoTrue 관리자 API로 계정 삭제 → 잔존 0(인증 내부 표 포함).
// 같은 순서를 함수 하나(runSequence)로 두어 부분 실패 뒤 재실행(두 번째 호출)도 같은 코드로 시험한다.
// 실제 이용자 역할(위에서 쓴 users.* 와 고정 공고 jobId)은 그대로여야 한다. 격리 스택 전용, 운영 접속 없음.
try {
  const { createClient } = await import('@supabase/supabase-js')
  const { cleanupSql, storagePlanSql, removeStorageObjects, removeTestUsers } = await import('./e2e-cleanup.mjs')
  const sb = createClient(API, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } })
  const m = RUN.toString(16).padStart(10, '0').slice(-10)
  const mk = async (role) => {
    const email = `vgb-e2e-${m}-${role}@example.invalid`
    const c = await call('POST', '/auth/v1/admin/users', { token: SERVICE, body: { email, password: PW, email_confirm: true, user_metadata: { role }, app_metadata: { e2e_marker: m } } })
    const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email, password: PW } })   // 세션·새로고침 토큰 생성
    if (c.status !== 200 || l.status !== 200) throw new Error(`시험 계정 준비 실패(${role}): ${c.status}/${l.status}`)
    return { id: c.json.id, token: l.json.access_token }
  }
  const kE = await mk('employer'), kS = await mk('seeker')
  const fx = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-v', `employer_id=${kE.id}`, '-f', 'supabase/tests/baseline/isolated_stack_fixture.sql'], { encoding: 'utf8' })
  const kJob = Number(fx.stdout.split('\n').find((l) => /^\d+$/.test(l)))
  sql(`alter table public.local_jobs disable trigger user; update public.local_jobs set company = 'VGB-E2E ${m}', images = '["k1-${m}.png"]'::jsonb where id = ${kJob}; alter table public.local_jobs enable trigger user;`)
  const ap = await call('POST', '/rest/v1/applications', { token: kS.token, body: { job_id: kJob, seeker_id: kS.id, employer_id: kE.id, job_title: TITLE, company: 'VGB-E2E ' + m, seeker_name: 'E2E', seeker_phone: '0900000000' } })
  const th = await call('POST', '/rest/v1/message_threads', { token: kS.token, headers: { prefer: 'return=representation' }, body: { job_id: kJob, seeker_id: kS.id, employer_id: kE.id, job_title: TITLE, company: 'VGB-E2E ' + m, seeker_name: 'E2E' } })
  const kThread = th.json?.[0]?.id
  const msg = kThread ? await call('POST', '/rest/v1/messages', { token: kS.token, body: { thread_id: kThread, from_role: 'seeker', body: 'e2e cleanup' } }) : { status: 0 }
  const iv = await call('POST', '/rest/v1/interviews', { token: kE.token, body: { job_id: kJob, seeker_id: kS.id, employer_id: kE.id, job_title: TITLE, company: 'VGB-E2E ' + m, seeker_name: 'E2E', datetime: new Date(Date.now() + 86400000).toISOString(), location: 'x', notes: 'e2e', status: 'pending' } })
  rec('W1', '시험 계정·공고·지원·대화·메시지·면접을 실제 스택(GoTrue·PostgREST)으로 준비', Number.isInteger(kJob) && ap.status === 201 && !!kThread && msg.status === 201 && iv.status === 201, `공고 ${kJob} 지원 ${ap.status} ${ap.code} ${ap.msg} / 대화 ${th.status} ${th.code} / 메시지 ${msg.status} / 면접 ${iv.status} ${iv.code}`)
  // 저장소 파일(실제 Storage): 지원 시 CV 사진 스냅샷 경로·공고 사진
  for (const b of ['cv-photos', 'job-images']) { const { error } = await sb.storage.createBucket(b, { public: b === 'job-images' }); if (error && !/exist/i.test(error.message)) throw new Error(`버킷 준비 실패 ${b}: ${error.message}`) }
  const snapPath = `applications/${kJob}/${kS.id}/photo.png`
  const up1 = await sb.storage.from('cv-photos').upload(snapPath, new Uint8Array([137, 80, 78, 71]), { contentType: 'image/png', upsert: true })
  const up2 = await sb.storage.from('job-images').upload(`k1-${m}.png`, new Uint8Array([137, 80, 78, 71]), { contentType: 'image/png', upsert: true })
  sql(`update public.applications set cv_photo_snapshot_path = '${snapPath}' where job_id = ${kJob} and seeker_id = '${kS.id}'`)
  rec('W2', '시험 저장소 파일 2개를 실제 Storage에 올림(CV 스냅샷·공고 사진)', !up1.error && !up2.error, `${up1.error?.message ?? ''} ${up2.error?.message ?? ''}`.trim())
  const authRows = (ids) => sql(`select (select count(*) from auth.identities where user_id in (${ids})) || '/' || (select count(*) from auth.sessions where user_id in (${ids})) || '/' || (select count(*) from auth.refresh_tokens where user_id::text in (${ids}))`)
  const idList = [kE.id, kS.id].map((x) => `'${x}'`).join(',')
  const before = authRows(idList)
  rec('W3', '정리 전: 인증 내부 표(identities·sessions·refresh_tokens)에 시험 계정 행이 실제로 있음', before.split('/').every((n) => Number(n) > 0), before)
  // 실제 이용자 역할: 보존돼야 하는 저장소 파일 1개와 전표 스냅샷(시험 계정·시험 공고 행 제외, 실제 역할의 모든 관련 표)
  const realFile = `real-${m}.png`
  await sb.storage.from('job-images').upload(realFile, new Uint8Array([137, 80, 78, 71]), { contentType: 'image/png', upsert: true })
  const realSnap = () => sql(`select (select count(*) from auth.users where id in ('${users.employer.id}', '${users.seeker.id}')) || '/' || (select count(*) from public.local_jobs where id = ${jobId}) || '/' || (select count(*) from public.applications where id not in (select id from public.applications where job_id = ${kJob})) || '/' || (select count(*) from public.message_threads where job_id <> ${kJob}) || '/' || (select count(*) from public.interviews where job_id <> ${kJob}) || '/' || (select count(*) from public.messages where thread_id::text <> '${kThread ?? ''}') || '/' || (select count(*) from public.admin_audit_logs) || '/' || (select count(*) from public.job_alert_notifications) || '/' || (select count(*) from storage.objects where bucket_id = 'job-images' and name = '${realFile}') || '/' || (select count(*) from auth.identities where user_id in ('${users.employer.id}', '${users.seeker.id}')) || '/' || (select count(*) from auth.sessions where user_id in ('${users.employer.id}', '${users.seeker.id}'))`)
  const realBefore = realSnap()
  const runSequence = async () => {
    const out = sql(storagePlanSql(m)).split('\n').filter(Boolean).map((l) => l.split('|'))
    const rows = out.map(([bucket, name, ok]) => ({ bucket, name, ok: ok === 't' }))
    console.log('저장소 계획(정리 전 기록):', JSON.stringify(rows.map((r) => `${r.bucket}/${r.name}`)))
    await removeStorageObjects(sb, rows)
    const cl = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: cleanupSql(m, { deleteUsers: false }), encoding: 'utf8' })
    if (cl.status !== 0) throw new Error('정리 SQL 실패: ' + (cl.stderr.match(/ERROR:.*/) || [''])[0])
    return rows
  }
  const planRows = sql(storagePlanSql(m)).split('\n').filter(Boolean).map((l) => l.split('|')).map(([bucket, name, ok]) => ({ bucket, name, ok: ok === 't' }))
  rec('W4', '정리 전 저장소 경로 계획이 시험 파일 2개만 가리키고 모두 소유 검증 통과(ok)', planRows.length === 2 && planRows.every((r) => r.ok) && planRows.some((r) => r.name === snapPath) && planRows.some((r) => r.name === `k1-${m}.png`), JSON.stringify(planRows.map((r) => `${r.bucket}/${r.name}:${r.ok}`)))
  // W9 실제 스택에서 소유권 중단: 실제 이용자(users.seeker)가 시험 공고에 지원해 둔 상태면 정리 SQL은 중단·전체 취소되어야 한다(삭제 0건). 지원 행을 치우면 정상 정리.
  const mixed = await call('POST', '/rest/v1/applications', { token: users.seeker.token, body: { job_id: kJob, seeker_id: users.seeker.id, employer_id: kE.id, job_title: TITLE, company: 'VGB-E2E ' + m, seeker_name: 'E2E', seeker_phone: '0900000000' } })
  const countsNow = () => sql(`select (select count(*) from public.local_jobs where id = ${kJob}) || '/' || (select count(*) from public.applications where job_id = ${kJob}) || '/' || (select count(*) from public.message_threads where job_id = ${kJob}) || '/' || (select count(*) from public.interviews where job_id = ${kJob}) || '/' || (select count(*) from auth.users where id in (${idList}))`)
  const beforeAbort = countsNow()
  const abortRun = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: cleanupSql(m, { deleteUsers: false }), encoding: 'utf8' })
  rec('W9', '실제 이용자가 시험 공고에 지원해 둔 상태에서는 정리가 소유권 검사로 중단되고 아무것도 지워지지 않음(전체 취소)', mixed.status === 201 && abortRun.status !== 0 && /시험 계정이 아닌 이용자/.test(abortRun.stderr) && countsNow() === beforeAbort, `지원 ${mixed.status} / 중단 ${abortRun.status !== 0} / 개수 ${beforeAbort} → ${countsNow()}`)
  sql(`delete from public.applications where seeker_id = '${users.seeker.id}' and job_id = ${kJob}`)
  // 부분 실패 모사: 첫 호출에서 계정 삭제를 한 명만 하고 끝났다고 가정 → 같은 순서를 다시 호출해도 안전하게 끝나야 한다
  const rows1 = await runSequence()
  rec('W5', '저장소 파일 삭제 → 공개 데이터 정리 SQL(단일 트랜잭션, 계정 제외)이 오류 없이 끝남', rows1.length === 2, `파일 ${rows1.length}개`)
  await sb.auth.admin.deleteUser(kE.id)   // 계정 삭제 도중 중단된 상태(고용주만 삭제)
  const rows2 = await runSequence()       // 재실행: 계획은 비어 있고(이미 지움) SQL은 통과
  await removeTestUsers(sb, [kE.id, kS.id])   // 이미 없는 계정은 건너뛰고 나머지를 삭제, 조회로 잔존 0 확인
  const left = sql(`select (select count(*) from auth.users where id in (${idList})) || '/' || (select count(*) from public.local_jobs where id = ${kJob}) || '/' || (select count(*) from public.applications where job_id = ${kJob}) || '/' || (select count(*) from public.message_threads where job_id = ${kJob}) || '/' || (select count(*) from public.interviews where job_id = ${kJob}) || '/' || (select count(*) from public.messages where thread_id::text = '${kThread ?? ''}') || '/' || (select count(*) from storage.objects where (bucket_id = 'cv-photos' and name = '${snapPath}') or (bucket_id = 'job-images' and name = 'k1-${m}.png'))`)
  rec('W6', '정리 뒤 계정·공고·지원·대화·면접·메시지·저장소 파일 잔존 0(부분 실패 뒤 재실행 포함, 재실행 계획 비어 있음)', left.split('/').every((n) => Number(n) === 0) && rows2.length === 0, `${left} / 재실행 계획 ${rows2.length}`)
  rec('W7', '정리 뒤 인증 내부 표(identities·sessions·refresh_tokens)에도 시험 계정 행 0', authRows(idList).split('/').every((n) => Number(n) === 0), authRows(idList))
  const realAfter = realSnap()
  rec('W8', '실제 이용자 역할 데이터(계정·고정 공고·지원·대화·면접·메시지·감사 기록·알림·저장소 파일·인증 내부 표)는 그대로', realAfter === realBefore, `${realBefore} → ${realAfter}`)
  await sb.storage.from('job-images').remove([realFile])
  // W10 운영 비공개 시험(scripts/ops/employer-seeker-e2e.mjs)과 같은 경로: 시험 기업이 정식 입구(ingest_job)로 비공개 공고를 등록 → 같은 정리 절차로 삭제 → 잔존 0.
  // 위 W1~W9는 고정 공고(SQL 준비)로 정리를 봤고, 여기서는 입구가 실제로 만드는 모든 행(원문·로그·트리거 결과)을 정리가 빠짐없이 지우는지(어긋나면 정리 SQL이 중단) 본다.
  {
    const m2 = (m[0] === 'a' ? 'b' : 'a') + m.slice(1)
    const mk2 = async (role) => {
      const email = `vgb-e2e-${m2}-${role}@example.invalid`
      const c = await call('POST', '/auth/v1/admin/users', { token: SERVICE, body: { email, password: PW, email_confirm: true, user_metadata: { role, e2e_marker: m2 }, app_metadata: { e2e_marker: m2 } } })
      const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email, password: PW } })
      if (c.status !== 200 || l.status !== 200) throw new Error(`W10 시험 계정 준비 실패(${role}): ${c.status}/${l.status}`)
      return { id: c.json.id, token: l.json.access_token }
    }
    const pE = await mk2('employer'), pS = await mk2('seeker')
    const CO = `VGB-E2E ${m2}`, TT = `${CO} Nhan vien chay ban`
    const preg = await call('POST', '/rest/v1/rpc/ingest_job', { token: pE.token, body: { p: { channel: 'employer', employer_id: pE.id, source_text: `${CO}\n${TT}\nTin thu nghiem noi bo, khong cong khai`, company: CO, title: TT, description: 'Tin thu nghiem noi bo, khong cong khai', active: false } } })
    const pj = preg.json
    rec('W10a', '시험 기업이 정식 입구(ingest_job)로 비공개 공고 등록(운영 시험과 같은 입력)', preg.status === 200 && Number.isInteger(pj), `status ${preg.status} ${preg.code ?? ''} ${preg.msg ?? ''}`.trim())
    const anonSees = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${pj}`)
    const seekerSees = await call('GET', `/rest/v1/local_jobs?select=id&id=eq.${pj}`, { token: pS.token })
    const ownSees = await call('GET', `/rest/v1/local_jobs?select=id,active&id=eq.${pj}`, { token: pE.token })
    rec('W10b', '비공개 공고는 비로그인·구직자에게 0건, 등록한 기업에게만 1건(active=false)', anonSees.json?.length === 0 && seekerSees.json?.length === 0 && ownSees.json?.length === 1 && ownSees.json[0].active === false, `비로그인 ${anonSees.json?.length} 구직자 ${seekerSees.json?.length} 기업 ${ownSees.json?.length} active ${ownSees.json?.[0]?.active}`)
    const apTry = await call('POST', '/rest/v1/applications', { token: pS.token, body: { job_id: pj, seeker_id: pS.id, employer_id: pE.id, job_title: TT, company: CO, seeker_name: 'E2E', seeker_phone: '0900000000' } })
    const thTry = await call('POST', '/rest/v1/message_threads', { token: pS.token, body: { job_id: pj, seeker_id: pS.id, employer_id: pE.id, job_title: TT, company: CO, seeker_name: 'E2E' } })
    const made = sql(`select (select count(*) from public.applications where job_id = ${pj}) || '/' || (select count(*) from public.message_threads where job_id = ${pj})`)
    rec('W10c', '구직자의 비공개 공고 지원·대화 시작은 거부되고 저장 행 0', apTry.status >= 400 && thTry.status >= 400 && made === '0/0', `${apTry.status}/${thTry.status} 행 ${made}`)
    const realBefore10 = realSnap()
    const out10 = sql(storagePlanSql(m2)).split('\n').filter(Boolean).map((l) => l.split('|')).map(([bucket, name, ok]) => ({ bucket, name, ok: ok === 't' }))
    await removeStorageObjects(sb, out10)
    const cl10 = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: cleanupSql(m2, { maxJobs: 1, maxUsers: 2, deleteUsers: false }), encoding: 'utf8' })
    await removeTestUsers(sb, [pE.id, pS.id])
    const left10 = sql(`select (select count(*) from public.local_jobs where id = ${pj}) || '/' || (select count(*) from public.job_ingest_raw where job_id = ${pj}) || '/' || (select count(*) from auth.users where id in ('${pE.id}','${pS.id}')) || '/' || (select count(*) from public.account_roles where user_id in ('${pE.id}','${pS.id}'))`)
    rec('W10d', '정식 입구로 만든 비공개 공고·원문·계정을 승인된 정리 절차가 빠짐없이 지움(공고·원문·계정·역할 잔존 0), 실제 이용자 데이터 그대로', cl10.status === 0 && left10 === '0/0/0/0' && realSnap() === realBefore10, `${cl10.status === 0 ? '' : (cl10.stderr.match(/ERROR:.*/) || [''])[0] + ' '}${left10}`)
  }
} catch (e) { rec('W0', '시험 데이터 정리 경로(실제 스택)', false, String(e.message).split('\n')[0]) }

const failed = results.filter((r) => r.pass === false)
writeFileSync(`${SHOTS}/result.json`, JSON.stringify(results, null, 1))
const summary = `## 격리 실제 스택 E2E\n통과 ${results.filter((r) => r.pass).length} / 실패 ${failed.length} / 관찰 ${results.filter((r) => r.pass === null).length}\n\n${results.map((r) => `- ${r.pass === null ? '👁' : r.pass ? '✅' : '❌'} ${r.id} ${r.label}${r.note ? ' — ' + r.note : ''}`).join('\n')}\n`
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
process.exit(failed.length ? 1 : 0)
