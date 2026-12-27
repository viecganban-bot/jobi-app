// 고용주·구직자 실제 로그인 시험(운영 화면, 일회용 시험 계정). 계정은 기존 Supabase 관리자 계정 생성 경로(auth.admin.createUser,
// scripts/e2e-p0-foundation.mjs와 같은 방식)로 이 실행 안에서만 만들고 끝에 지운다 — 대표가 가입하거나 비밀번호를 저장할 필요가 없다.
// 비밀값은 GitHub ops-keys 환경(SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY·SUPABASE_DB_URL)만 쓴다. 공고를 공개하지 않는다(신규 공개 금지 유지).
// 비공개 시험 공고(#1031 08~10, 대표 2026-12-03): 시험 기업이 정식 입구(ingest_job, 앱 등록 제출과 같은 호출)로 비공개(active=false) 공고를 등록 → 공개 목록·구직자에게 안 보이고
// 지원이 거부되는지 확인 → 기존 승인된 정리 절차(scripts/ops/e2e-cleanup.mjs: 저장소 계획 → 정리 SQL → 계정 삭제)로 지우고 잔존 0을 확인한다. 공개·지원·대화·면접 단계는 공고가 공개돼야만 가능해
// (가짜 공고를 구직자에게 노출하지 않으려고) 여기서 하지 않고 격리 실제 스택 E2E가 같은 migration·정책으로 검증한다.
// 추가 구간(#1031 01·03, 대표 2026-12-04): ① 신규 기기 이력서 서버 동기화 — 일회용 구직자가 기기 A에서 이력서를 저장하고, 빈 저장소의 기기 B(새 브라우저 문맥)로 로그인하면 서버의 이력서가 내려오는지 + 빈 기기가 서버 이력서를 덮지 않는지 확인
//   ② 기업 공고 등록 화면 6단계를 실제로 채워 정식 제출까지 — 제출 호출(ingest_job)을 요청 단계에서 active=false로 고쳐 보내 공개될 수 없게 하고, 공개 목록 노출 감시·정리 직전/후 잔존 0을 확인한다(공고 공개 없음).
import { cleanupSql, storagePlanSql, removeStorageObjects, removeTestUsers } from './e2e-cleanup.mjs'
import pg from 'pg'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { openEmailLogin } from './web-login.mjs'

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_DB_URL) {
  console.log('FAILED: 비밀값 없음 (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_DB_URL)')
  process.exit(1)
}
const base = process.env.E2E_BASE_URL || 'https://www.viecganban.vn'
const ANON = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8').match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]   // 사이트 번들에 이미 공개된 anon 키
const rest = async (method, path, { token, body, headers } = {}) => {
  const r = await fetch(`${SUPABASE_URL}${path}`, { method, headers: { apikey: ANON, Authorization: `Bearer ${token || ANON}`, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch { /* 본문이 JSON이 아님 */ }
  return { status: r.status, json, text }
}
const login = async (u) => (await rest('POST', '/auth/v1/token?grant_type=password', { body: { email: u.email, password } })).json?.access_token
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
const db = new pg.Client({ connectionString: SUPABASE_DB_URL, connectionTimeoutMillis: 15000 })
const SWEEP_ONLY = process.argv.includes('--sweep')
const marker = randomUUID().replace(/-/g, '').slice(0, 10)
const password = `${randomUUID()}aA1!`
const users = [] // { id, email, role }
let browser
const results = []
const pass = (m) => { results.push(['PASS', m]); console.log('PASS:', m) }

async function createUser(role) {
  const email = `vgb-e2e-${marker}-${role}@example.invalid`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { role, name: `E2E ${role} ${marker}`, e2e_marker: marker }, app_metadata: { e2e_marker: marker } })   // 정리 SQL은 가입자가 못 쓰는 app_metadata 표식을 본다
  if (error) throw error
  users.push({ id: data.user.id, email, role })
  return users[users.length - 1]
}

async function uiLogin(page, u) {
  await page.goto(base + '/dang-nhap', { waitUntil: 'domcontentloaded' })
  await openEmailLogin(page)
  await page.locator('input[type="email"]').fill(u.email)
  await page.locator('input[type="password"]').fill(password)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/dang-nhap'), { timeout: 30000 })
  const hasSession = await page.evaluate(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)))
  if (!hasSession) throw Error(`${u.role}: 로그인 뒤 브라우저에 세션 없음`)
}

// 승인된 정리 절차(scripts/ops/e2e-cleanup.mjs, #1192) 그대로: 저장소 경로 읽기·소유 검증 → 저장소 파일 삭제 → 정리 SQL(단일 트랜잭션, 계정 제외) → GoTrue 관리자 API로 계정 삭제 → 잔존 0 확인.
// 새 삭제 문장은 없다. 어느 단계든 소유권·상한이 어긋나면 정리 SQL이 RAISE로 전체 취소(fail-closed)하고 이 실행은 실패로 끝난다.
async function cleanupMarker(m, { maxJobs = 1 } = {}) {
  const tx = new pg.Client({ connectionString: SUPABASE_DB_URL, connectionTimeoutMillis: 15000 })   // 실패 시 열린 트랜잭션이 남지 않게 정리 SQL 전용 연결
  await tx.connect()
  try {
    const ids = (await tx.query("select id from auth.users where email like $1 and raw_app_meta_data->>'e2e_marker' = $2", [`vgb-e2e-${m}-%@example.invalid`, m])).rows.map((r) => r.id)
    const plan = (await tx.query(storagePlanSql(m))).rows
    await removeStorageObjects(admin, plan)
    await tx.query(cleanupSql(m, { maxJobs, maxUsers: 2, deleteUsers: false }))
    await removeTestUsers(admin, ids)
    const left = await tx.query("select (select count(*) from public.local_jobs where company = $1 or company like $1 || ' %')::int as jobs, (select count(*) from auth.users where id = any($2::uuid[]))::int as users, (select count(*) from public.account_roles where user_id = any($2::uuid[]))::int as roles", [`VGB-E2E ${m}`, ids])
    if (left.rows[0].jobs !== 0 || left.rows[0].users !== 0 || left.rows[0].roles !== 0) throw Error('잔존 시험 데이터 ' + JSON.stringify(left.rows[0]))
    return { users: ids.length, storage: plan.length }
  } catch (e) { await tx.query('rollback').catch(() => {}); throw e } finally { await tx.end().catch(() => {}) }
}

// 이전 실행이 강제 종료(취소·시간 초과·실행기 중단)돼 남긴 시험 데이터를 먼저 지운다. 이 실행기가 만든 것만 지운다:
// 계정 = 이메일 vgb-e2e-*@example.invalid 이고 e2e_marker가 있는 것, 공고 = 회사 이름 'VGB-E2E <표식>' (실제 회원·공고는 이 조건에 걸리지 않는다).
async function sweepLeftovers() {
  const rows = await db.query("select distinct m from (select substring(email from '^vgb-e2e-([0-9a-f]{8,32})-') as m from auth.users where email like 'vgb-e2e-%@example.invalid' and raw_user_meta_data ? 'e2e_marker' union all select substring(company from '^VGB-E2E ([0-9a-f]{8,32})( |$)') from public.local_jobs where company like 'VGB-E2E %') x where m is not null")
  for (const { m } of rows.rows) {
    try { const r = await cleanupMarker(m, { maxJobs: 5 }); console.log(`SWEEP: 남아 있던 시험 데이터 정리(표식 ${m}, 계정 ${r.users}·저장소 파일 ${r.storage})`) }
    catch (e) { console.error('SWEEP error:', m, e.message); process.exitCode = 1 }
  }
  const left = await db.query("select (select count(*) from auth.users where email like 'vgb-e2e-%@example.invalid' and raw_user_meta_data ? 'e2e_marker')::int as users, (select count(*) from public.local_jobs where company like 'VGB-E2E %')::int as jobs")
  if (left.rows[0].users !== 0 || left.rows[0].jobs !== 0) { console.error('CRITICAL: 잔존 시험 데이터 삭제 확인 실패', JSON.stringify(left.rows[0])); process.exitCode = 1 }
  else console.log('PASS: 잔존 시험 계정·공고 0건 확인')
}
let cleaned = false
async function cleanup() {
  if (cleaned) return
  cleaned = true
  if (browser) await browser.close().catch(() => {})
  if (!users.length) return
  try {
    const r = await cleanupMarker(marker, { maxJobs: 2 })
    console.log(`PASS: 시험 계정 ${r.users}개·시험 공고(비공개)·저장소 파일 ${r.storage}개를 승인된 정리 절차로 삭제하고 잔존 0 확인`)
  } catch (e) { console.error('CRITICAL: 시험 데이터 정리 실패 —', e.message); process.exitCode = 1 }
}
// 실행 취소·종료 신호가 오면 계정부터 지우고 끝낸다(GitHub Actions 취소는 SIGINT→SIGTERM으로 온다).
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { console.error('신호', sig, '— 시험 계정 정리 후 종료'); await cleanup().catch(() => {}); await db.end().catch(() => {}); process.exit(1) })

try {
  await db.connect()
  await sweepLeftovers()
  if (SWEEP_ONLY) { await db.end(); process.exit(process.exitCode ?? 0) }
  const employer = await createUser('employer')
  const seeker = await createUser('seeker')
  pass(`일회용 시험 계정 2개 생성(기존 관리자 계정 생성 경로) — 표식 ${marker}`)
  const roles = await db.query('select user_id, role from public.account_roles where user_id = any($1::uuid[])', [users.map((u) => u.id)])
  const roleOf = Object.fromEntries(roles.rows.map((r) => [r.user_id, r.role]))
  if (roleOf[employer.id] !== 'employer' || roleOf[seeker.id] !== 'seeker') throw Error('account_roles 역할 불일치: ' + JSON.stringify(roleOf))
  pass('DB 역할 확인: 고용주=employer, 구직자=seeker(가입 시 역할 메타데이터 → 기존 트리거)')

  // ── 비공개 시험 공고(#1031 08~10): 등록 → 비노출 확인 → 지원 거부 확인. 공개·지원 성공·대화·면접은 가짜 공고를 노출해야만 가능해 여기서 하지 않는다(격리 실제 스택 E2E가 검증). ──
  const COMPANY = `VGB-E2E ${marker}`
  const TITLE = `${COMPANY} Nhan vien chay ban`
  const et = await login(employer), st = await login(seeker)
  if (!et || !st) throw Error('시험 계정 로그인 토큰 발급 실패')
  const reg = await rest('POST', '/rest/v1/rpc/ingest_job', { token: et, body: { p: { channel: 'employer', employer_id: employer.id, source_text: `${COMPANY}\n${TITLE}\nTin thu nghiem noi bo, khong cong khai`, company: COMPANY, title: TITLE, description: 'Tin thu nghiem noi bo, khong cong khai', active: false } } })
  const jobId = reg.json
  if (reg.status !== 200 || !Number.isInteger(jobId)) throw Error(`비공개 시험 공고 등록 실패 ${reg.status} ${reg.text.slice(0, 200)}`)
  pass(`시험 기업이 정식 입구(ingest_job, 앱 등록 제출과 같은 호출)로 비공개(active=false) 공고 등록 — 회사 ${COMPANY}`)
  const stateRow = async () => (await db.query('select active, admin_hidden, employer_id, company from public.local_jobs where id = $1', [jobId])).rows[0]
  const sees = async () => ({
    anon: (await rest('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`)).json?.length,
    anonList: (await rest('GET', `/rest/v1/local_jobs?select=id&company=like.${encodeURIComponent(COMPANY + '*')}`)).json?.length,
    seeker: (await rest('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`, { token: st })).json?.length,
    employer: (await rest('GET', `/rest/v1/local_jobs?select=id&id=eq.${jobId}`, { token: et })).json?.length,
  })
  // 노출 감시: 시험 공고가 한 순간이라도 공개 상태이거나 구직자·비로그인에게 보이면 즉시 실패(finally의 정리가 곧바로 지운다)
  const assertPrivate = async (when) => {
    const r = await stateRow(), v = await sees()
    if (r?.active !== false || v.anon !== 0 || v.anonList !== 0 || v.seeker !== 0) throw Error(`노출 감시 실패(${when}): active=${r?.active} 비로그인 ${v.anon}/${v.anonList} 구직자 ${v.seeker}`)
    return v
  }
  const before = await assertPrivate('등록 직후')
  const row0 = await stateRow()
  if (row0.employer_id !== employer.id || row0.company !== COMPANY) throw Error('등록된 공고의 기업·회사 값이 시험 값과 다름 ' + JSON.stringify(row0))
  if (before.employer !== 1) throw Error('등록한 기업이 자기 비공개 공고를 조회하지 못함')
  pass('비공개 확인: 비로그인·구직자 조회 0건(공개 목록 포함), 등록한 기업만 자기 공고 조회 1건, active=false')
  const attempt = await rest('POST', '/rest/v1/applications', { token: st, body: { job_id: jobId, seeker_id: seeker.id, employer_id: employer.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E', seeker_phone: '0900000000' } })
  const thAttempt = await rest('POST', '/rest/v1/message_threads', { token: st, body: { job_id: jobId, seeker_id: seeker.id, employer_id: employer.id, job_title: TITLE, company: COMPANY, seeker_name: 'E2E' } })
  const created = (await db.query('select (select count(*) from public.applications where job_id = $1)::int as a, (select count(*) from public.message_threads where job_id = $1)::int as t', [jobId])).rows[0]
  if (attempt.status < 400 || thAttempt.status < 400 || created.a !== 0 || created.t !== 0) throw Error(`구직자가 비공개 공고에 지원·대화 시작에 성공함 ${attempt.status}/${thAttempt.status} 행 ${JSON.stringify(created)}`)
  pass(`구직자의 비공개 공고 지원·대화 시작은 거부됨(HTTP ${attempt.status}/${thAttempt.status}, 저장 행 0)`)

  browser = await chromium.launch({ headless: true })
  for (const [u, protectedPath, label] of [[employer, '/bang-dieu-khien', '고용주 대시보드'], [seeker, '/ho-so', '구직자 프로필']]) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await uiLogin(page, u)
    pass(`${u.role} 실제 화면 로그인 성공(세션 저장 확인)`)
    await page.goto(base + protectedPath, { waitUntil: 'networkidle', timeout: 45000 })
    const url = new URL(page.url())
    if (url.pathname.startsWith('/dang-nhap')) throw Error(`${label}: 로그인 상태인데 로그인 화면으로 되돌아감(${protectedPath})`)
    const text = (await page.innerText('body')).replace(/\s+/g, ' ')
    if (text.length < 200) throw Error(`${label}: 화면 내용 너무 짧음`)
    if (errors.length) throw Error(`${label}: 스크립트 오류 ${errors[0]}`)
    await page.screenshot({ path: `employer-seeker-e2e-${u.role}.png`, fullPage: true })
    pass(`${label} 접근·표시 확인(${protectedPath}, 글자 ${text.length}자, 스크립트 오류 0)`)
    await ctx.close()
  }

  // ── 앱(/app) 실제 화면(Lee 2026-11-28, #1031 (2)~(5)): 모바일 폭에서 기업·구직자 로그인 연결, 지도, 한국 일자리 칸, 상세 고정 하단 버튼 ──
  const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  const appLogin = async (page, u) => {
    await page.goto(base + '/app/dang-nhap', { waitUntil: 'domcontentloaded' })
    await page.locator('input[type="email"]').fill(u.email)
    await page.locator('input[type="password"]').fill(password)
    await page.locator('button[type="submit"]').click()
    await page.waitForURL((url) => !url.pathname.startsWith('/app/dang-nhap'), { timeout: 30000 })
  }
  const tabCount = async (page) => Number(await page.locator('[data-testid="app-tabbar"]').first().getAttribute('data-tab-count', { timeout: 30000 }))
  {
    const ctx = await browser.newContext(mobile)
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(base + '/app/', { waitUntil: 'networkidle', timeout: 60000 })
    if ((await tabCount(page)) !== 5) throw Error('앱 구직자 탭이 5개가 아님')
    // (4) 한국 일자리 칸: 사진이 실제로 받아지고 링크가 열린다
    const kr = page.locator('.app-kr').first()
    await kr.waitFor({ state: 'visible', timeout: 30000 })
    const bg = await kr.locator('.app-kr__photo').evaluate((el) => getComputedStyle(el).backgroundImage)
    const m = /url\("?([^")]+)"?\)/.exec(bg)
    if (!m) throw Error('한국 일자리 칸에 사진 배경이 없음')
    const img = await page.request.get(new URL(m[1], base).toString())
    if (!img.ok() || !String(img.headers()['content-type']).startsWith('image/')) throw Error('한국 일자리 사진 받기 실패 ' + img.status())
    const krHref = await kr.getAttribute('href')
    const krPage = await page.request.get(new URL(krHref, base).toString())
    if (!krPage.ok()) throw Error('한국 일자리 페이지가 열리지 않음 ' + krPage.status())
    pass(`앱 홈: 탭 5개 · 한국 일자리 칸(배너 사진 ${img.status()} · 링크 ${krHref} ${krPage.status()})`)
    // 배너 사진(정적 파일)과 실제 한국 공고 사진 데이터는 구분한다: 공개 한국 공고 수, 한국 공고 뷰에 사진 칸이 있는지, 목록 화면에 공고가 표시되는지.
    const kc = await db.query('select count(*)::int as n from public.korea_jobs_public')
    const kcols = await db.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'korea_jobs_public' and column_name ~* '(image|photo|logo|picture|thumb)'")
    await page.goto(base + '/viec-han-quoc/tim-viec', { waitUntil: 'networkidle', timeout: 60000 })
    const krLinks = await page.locator('a[href^="/viec-han-quoc/"]:not([href$="/tim-viec"])').count()
    if (kc.rows[0].n > 0 && krLinks === 0) throw Error(`한국 공고 ${kc.rows[0].n}건이 있는데 목록 화면에 공고 링크가 없음`)
    pass(`한국 일자리: 공개 공고 ${kc.rows[0].n}건 · 목록 화면 공고 링크 ${krLinks}개 · 공고 사진 칸 ${kcols.rows.length}개(0이면 실제 공고 사진 데이터 없음, 배너 사진만 있음)`)
    await page.goto(base + '/app/', { waitUntil: 'networkidle', timeout: 60000 })
    // (3) 지도: 앱 지도 화면에 지도 캔버스와 핀이 있다(웹 홈 지도는 app-smoke가 같은 데이터로 확인)
    await page.goto(base + '/app/ban-do', { waitUntil: 'networkidle', timeout: 60000 })
    const mapEl = page.locator('[data-testid="app-map"]').first()
    await mapEl.waitFor({ state: 'visible', timeout: 45000 })
    await page.locator('[data-testid="app-map"] canvas').first().waitFor({ state: 'attached', timeout: 45000 })
    const pins = Number(await mapEl.getAttribute('data-pins'))
    if (!(pins > 0)) throw Error('앱 지도 핀 0개')
    pass(`앱 지도: 캔버스 표시 · 핀 ${pins}개`)
    // (5) 상세 하단 고정 버튼: 공고 상세를 열어 스크롤해도 하단 바가 화면 아래에 붙어 있다
    await page.goto(base + '/app/', { waitUntil: 'networkidle' })
    const href = await page.locator('a[href^="/app/viec-lam/"], a[href^="/viec-lam/"]').first().getAttribute('href')
    await page.goto(new URL(href.startsWith('/app/') ? href : '/app' + href, base).toString(), { waitUntil: 'networkidle', timeout: 60000 })
    const bar = page.locator('[data-testid="app-actionbar"]').first()
    await bar.waitFor({ state: 'visible', timeout: 30000 })
    const kind = await bar.getAttribute('data-action')
    const box1 = await bar.boundingBox()
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)); await page.waitForTimeout(400)
    const box2 = await bar.boundingBox()
    if (!box1 || !box2 || Math.abs(box1.y - box2.y) > 2 || box2.y + box2.height < 800) throw Error(`상세 하단 바가 고정되지 않음 ${JSON.stringify([box1, box2])}`)
    if (!(await bar.locator('a, button').count())) throw Error('상세 하단 바에 단추가 없음')
    await page.screenshot({ path: 'employer-seeker-e2e-app-detail.png' })
    pass(`앱 상세: 하단 고정 바(동작 ${kind}) 스크롤 후에도 같은 위치`)
    // 지원 버튼 클릭 연결: 내부 지원 공고(employer_id 있는 공개 공고)에서 비로그인이면 로그인으로 가고(되돌아올 주소 포함), 없으면 '표본 없음'으로 기록한다.
    const internal = await db.query('select id from public.local_jobs where active and not admin_hidden and employer_id is not null order by id desc limit 1')
    if (internal.rows[0]) {
      await page.goto(`${base}/app/viec-lam/sb-${internal.rows[0].id}`, { waitUntil: 'networkidle', timeout: 60000 })
      await page.getByRole('button', { name: /Ứng tuyển ngay/ }).first().click()
      await page.waitForURL((url) => url.pathname.startsWith('/app/dang-nhap') && url.searchParams.get('redirect')?.includes('/viec-lam/'), { timeout: 20000 })
      pass('앱 상세 지원 버튼(비로그인) → 로그인 화면(되돌아올 주소 포함)')
    } else pass('내부 지원 공개 공고 0건 — 지원 버튼 클릭 시험 대상 없음(표본 없음, 기능 결함 아님)')
    if (errors.length) throw Error('앱 비로그인 화면 스크립트 오류 ' + errors[0])
    await ctx.close()
  }
  for (const u of [employer, seeker]) {
    const ctx = await browser.newContext(mobile)
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await appLogin(page, u)
    if (u.role === 'employer') {
      await page.waitForURL((url) => url.pathname.replace(/\/$/, '') === '/app/biz', { timeout: 30000 })   // (2) 기업 로그인 → 기업 홈 자동 전환
      await page.locator('[data-testid="app-biz-home"]').first().waitFor({ state: 'visible', timeout: 30000 })
      if ((await tabCount(page)) !== 4) throw Error('기업 탭이 4개가 아님')
      await page.screenshot({ path: 'employer-seeker-e2e-app-biz.png' })
      pass('앱 기업 로그인 → /app/biz 기업 홈 · 기업 탭 4개')
      for (const to of ['/app/biz/quan-ly-tin', '/app/biz/dang-tin', '/app/biz/doanh-nghiep', '/app/biz']) {
        await page.locator(`[data-testid="app-tabbar"] a[href="${to}"]`).first().click()
        await page.waitForURL((url) => url.pathname.replace(/\/$/, '') === to, { timeout: 20000 })
        await page.waitForLoadState('networkidle')
        if (await page.locator('[data-testid="app-biz-denied"]').count()) throw Error(`기업 탭 ${to}에서 접근 거절 화면`)
        if ((await tabCount(page)) !== 4) throw Error(`기업 탭 ${to}에서 탭이 4개가 아님`)
      }
      pass('앱 기업 탭 4개 모두 눌러서 이동·표시(관리·등록·기업정보·홈)')
      await page.goto(base + '/app/biz/quan-ly-tin', { waitUntil: 'networkidle', timeout: 45000 })
      await page.waitForFunction((t) => document.body.innerText.includes(t), COMPANY, { timeout: 30000 }).catch(() => {})
      if (!(await page.innerText('body')).includes(COMPANY)) throw Error('기업 공고 관리 화면에 등록한 비공개 시험 공고가 보이지 않음')
      await page.screenshot({ path: 'employer-seeker-e2e-app-manage.png' })
      pass('기업 공고 관리 화면(/app/biz/quan-ly-tin)에 등록한 비공개 시험 공고가 보임')
    } else {
      await page.waitForURL((url) => url.pathname.replace(/\/$/, '') === '/app', { timeout: 30000 })
      if ((await tabCount(page)) !== 5) throw Error('구직자 로그인 뒤 탭이 5개가 아님')
      await page.goto(base + '/app/biz', { waitUntil: 'networkidle', timeout: 45000 })
      await page.locator('[data-testid="app-biz-denied"]').first().waitFor({ state: 'visible', timeout: 30000 })
      pass('앱 구직자 로그인 → 홈 · 기업 화면은 접근 거절 안내')
      await page.goto(`${base}/app/viec-lam/sb-${jobId}`, { waitUntil: 'networkidle', timeout: 45000 })
      await page.waitForTimeout(1500)
      if ((await page.innerText('body')).includes(COMPANY)) throw Error('구직자 화면에 비공개 시험 공고가 보임(노출)')
      pass('구직자 앱 상세 주소로 직접 열어도 비공개 시험 공고가 보이지 않음')
      const internal = await db.query('select id from public.local_jobs where active and not admin_hidden and employer_id is not null order by id desc limit 1')
      if (internal.rows[0]) {
        await page.goto(`${base}/app/viec-lam/sb-${internal.rows[0].id}`, { waitUntil: 'networkidle', timeout: 60000 })
        await page.getByRole('button', { name: /Ứng tuyển ngay/ }).first().click()
        await page.locator('[data-testid="app-apply"]').first().waitFor({ state: 'visible', timeout: 20000 })
        pass('앱 상세 지원 버튼(구직자 로그인) → 지원 창 열림(제출은 하지 않음)')
      } else pass('내부 지원 공개 공고 0건 — 로그인 후 지원 창 시험 대상 없음(표본 없음)')
    }
    if (errors.length) throw Error(`앱 ${u.role} 화면 스크립트 오류 ${errors[0]}`)
    await ctx.close()
  }
  // ── 신규 기기 이력서 서버 동기화(#1031 07 운영 실증): 기기 A에서 앱 CV 화면으로 저장 → 서버(user_cvs)에 저장됨 → 저장소가 완전히 빈 기기 B(새 브라우저 컨텍스트)에서 로그인만 하면 같은 CV가 채워진다. ──
  {
    const CV = { name: `E2E CV ${marker}`, phone: '0912345678', city: 'Bắc Ninh', summary: `e2e cv ${marker}` }
    const cvKey = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('vgb_cv_draft')).map((k) => ({ k, v: localStorage.getItem(k) })))
    const ctxA = await browser.newContext(mobile)
    const pageA = await ctxA.newPage()
    const errA = []
    pageA.on('pageerror', (e) => errA.push(e.message))
    await appLogin(pageA, seeker)
    await pageA.goto(base + '/app/ho-so/cv', { waitUntil: 'networkidle', timeout: 60000 })
    await pageA.getByLabel(/Họ và tên/).first().fill(CV.name)
    await pageA.getByLabel(/Số điện thoại/).first().fill(CV.phone)
    await pageA.getByLabel(/Thành phố/).first().fill(CV.city)
    await pageA.getByLabel(/Giới thiệu ngắn/).first().fill(CV.summary)
    for (let i = 0; i < 8; i++) {   // 마법사: 마지막 단계의 '다음'이 저장이다
      if (await pageA.locator('[data-testid="app-cv-done"]').count()) break
      await pageA.locator('form button[type="submit"]').first().click()
      await pageA.waitForTimeout(600)
      const bad = await pageA.locator('.app-form__error').first().textContent({ timeout: 500 }).catch(() => null)
      if (bad) throw Error('앱 CV 저장 중 오류 표시: ' + bad.slice(0, 120))
    }
    await pageA.locator('[data-testid="app-cv-done"]').waitFor({ state: 'visible', timeout: 20000 })
    const server = (await db.query("select cv_data->>'fullName' as n, cv_data->>'objective' as o from public.user_cvs where user_id = $1", [seeker.id])).rows
    if (server.length !== 1 || server[0].n !== CV.name || server[0].o !== CV.summary) throw Error('기기 A 저장 뒤 서버(user_cvs)에 같은 CV가 없음 ' + JSON.stringify(server))
    pass('기기 A: 앱 CV 화면에서 작성·저장 → 서버(user_cvs)에 한 줄로 저장됨')
    if (errA.length) throw Error('기기 A 스크립트 오류 ' + errA[0])
    await ctxA.close()
    const ctxB = await browser.newContext(mobile)   // 새 기기: 쿠키·저장소가 비어 있는 새 컨텍스트
    const pageB = await ctxB.newPage()
    const errB = []
    pageB.on('pageerror', (e) => errB.push(e.message))
    await pageB.goto(base + '/app/dang-nhap', { waitUntil: 'domcontentloaded' })
    if ((await cvKey(pageB)).length) throw Error('새 기기인데 저장소에 CV 칸이 이미 있음')
    await appLogin(pageB, seeker)
    await pageB.waitForFunction((n) => Object.keys(localStorage).some((k) => k.startsWith('vgb_cv_draft') && (localStorage.getItem(k) || '').includes(n)), CV.name, { timeout: 30000 })
    pass('기기 B(저장소 빈 새 기기): 로그인만 했는데 계정 CV가 이 기기 칸에 채워짐(로그인 때 서버 → 기기 동기화)')
    await pageB.goto(base + '/app/ho-so/cv', { waitUntil: 'networkidle', timeout: 60000 })
    const shown = await pageB.getByLabel(/Họ và tên/).first().inputValue()
    if (shown !== CV.name) throw Error(`기기 B의 CV 화면에 서버 CV가 안 보임(이름 "${shown}")`)
    pass('기기 B: 앱 CV 화면에 서버에 저장된 같은 CV(이름·전화·도시)가 표시됨')
    await pageB.screenshot({ path: 'employer-seeker-e2e-cv-new-device.png' })
    const after = (await db.query("select cv_data->>'fullName' as n from public.user_cvs where user_id = $1", [seeker.id])).rows
    if (after.length !== 1 || after[0].n !== CV.name) throw Error('기기 B 로그인 뒤 서버 CV가 바뀜(빈 CV 덮어쓰기 의심) ' + JSON.stringify(after))
    pass('기기 B 로그인 뒤에도 서버 CV는 그대로(빈 CV로 덮어쓰지 않음)')
    if (errB.length) throw Error('기기 B 스크립트 오류 ' + errB[0])
    await ctxB.close()
  }

  let uiJobId = null
  // ── 기업 공고 등록 화면 → 정식 등록 입구(#1031 08 마법사 구간 운영 실증): 앱 6단계 마법사를 실제 화면으로 끝까지 채워 'Đăng tin'을 누른다.
  // 화면은 ingest_job을 active=true로 요청하고 공개 여부는 DB가 정한다 — 가짜 공고가 공개되지 않게 시험 하네스가 이 한 번의 요청 본문에 active=false를 강제한다(위 RPC 등록과 같은 비공개 표시). 요청이 실제로 가로채졌는지도 센다.
  {
    const UI_TITLE = `${COMPANY} UI Phuc vu ban`
    const ctx = await browser.newContext(mobile)
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    let intercepted = 0
    await ctx.route('**/rest/v1/rpc/ingest_job', async (route) => {
      const req = route.request()
      let body = null
      try { body = JSON.parse(req.postData() || 'null') } catch { /* 본문이 JSON이 아님 */ }
      if (body?.p) { body.p.active = false; intercepted += 1; await route.continue({ postData: JSON.stringify(body) }) } else await route.continue()
    })
    await appLogin(page, employer)
    await page.waitForURL((url) => url.pathname.replace(/\/$/, '') === '/app/biz', { timeout: 30000 })
    await page.goto(base + '/app/biz/dang-tin', { waitUntil: 'networkidle', timeout: 60000 })
    await page.locator('[data-testid="app-pj"]').waitFor({ state: 'visible', timeout: 30000 })
    const nextStep = async (n) => { await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click(); await page.locator('[data-testid="app-wz-label"]', { hasText: 'Bước ' + n }).waitFor({ state: 'visible', timeout: 10000 }) }
    await page.locator('#app-pj-title').fill(UI_TITLE)
    await page.getByLabel('Ngành nghề', { exact: true }).selectOption('am_thuc_do_uong')
    await page.getByLabel('Chi tiết ngành nghề').selectOption('phuc_vu_ban')
    await page.getByRole('button', { name: 'Chính thức', exact: true }).click()
    await page.locator('#app-pj-hires').fill('1')
    await nextStep(2)
    await page.locator('#app-pj-salary').fill('8000000')
    const pickTime = async (label, re) => { const sel = page.getByLabel(label); const v = await sel.evaluate((el, src) => { const r = new RegExp(src); const o = [...el.options].find((x) => r.test(x.value || x.text)); return o ? o.value || o.text : null }, re.source); if (!v) throw Error('시간 선택지 없음 ' + label); await sel.selectOption(v) }
    await pickTime('Giờ bắt đầu', /^08/); await pickTime('Giờ kết thúc', /^17/)
    await nextStep(3)
    await page.locator('#app-pj-company').fill(COMPANY)
    await page.getByLabel('Tỉnh / Thành phố').selectOption({ index: 1 })
    await page.getByLabel('Quận / Huyện / Thị xã').selectOption({ index: 1 })
    await page.getByLabel('Phường / Xã').selectOption({ index: 1 })
    await page.locator('#app-pj-street').fill('12 Nguyễn Văn Cừ')
    // 지도 핀 클릭(운영 빌드에는 지도 열쇠가 있어 실제 지도 캔버스가 뜬다 — 격리 스택에서는 못 하던 구간)
    const mapBox = page.locator('[data-testid="app-pj-map"]')
    const canvas = mapBox.locator('canvas').first()
    const mapUp = await canvas.waitFor({ state: 'attached', timeout: 45000 }).then(() => true, () => false)
    let pinText = ''
    if (mapUp) {
      await page.waitForTimeout(2500)
      await canvas.scrollIntoViewIfNeeded()
      const box = await canvas.boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      pinText = await mapBox.locator('.app-pj__map-hint').first().textContent({ timeout: 10000 }).catch(() => '') || ''
    }
    const pinChosen = /Đã chọn: [\d.]+, [\d.]+/.test(pinText)
    await nextStep(4)
    await page.locator('#app-pj-deadline').fill(new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10))
    await nextStep(5)
    await page.locator('#app-pj-phone').fill('0912345678')
    await nextStep(6)
    await page.locator('#app-pj-description').fill('Tin thu nghiem noi bo, khong cong khai')
    await page.getByRole('button', { name: 'Đăng tin', exact: true }).click()
    const ok = await page.locator('[data-testid="app-pj-done"]').waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false)
    if (!ok) throw Error('앱 공고 등록 마법사 제출 실패: ' + ((await page.locator('#app-pj-error').textContent({ timeout: 2000 }).catch(() => '')) || '').slice(0, 160))
    if (intercepted !== 1) throw Error(`등록 요청 가로채기 ${intercepted}번(1번이어야 함) — 비공개 강제가 적용되지 않았을 수 있음`)
    pass('앱 공고 등록 6단계 마법사를 실제 화면으로 끝까지 채워 제출 → 정식 입구(ingest_job) 호출(이 요청에만 active=false 강제, 가로채기 1회)')
    const row = (await db.query('select id, active, employer_id, company from public.local_jobs where employer_id = $1 and title = $2', [employer.id, UI_TITLE])).rows
    if (row.length !== 1 || row[0].active !== false || row[0].company !== COMPANY) throw Error('마법사 제출 공고 DB 확인 실패 ' + JSON.stringify(row))
    const uiId = row[0].id
    uiJobId = uiId
    const anonUi = (await rest('GET', `/rest/v1/local_jobs?select=id&id=eq.${uiId}`)).json?.length
    const seekerUi = (await rest('GET', `/rest/v1/local_jobs?select=id&id=eq.${uiId}`, { token: st })).json?.length
    if (anonUi !== 0 || seekerUi !== 0) throw Error(`마법사 제출 공고가 비로그인 ${anonUi}·구직자 ${seekerUi}에게 보임(노출)`)
    pass(`마법사로 등록된 공고 DB 확인: 작성 기업 소유·active=false·비로그인/구직자 조회 0건(공고 번호 ${uiId}, 시험 회사)`)
    const doneText = (await page.locator('[data-testid="app-pj-done"]').innerText()).replace(/\s+/g, ' ')
    if (/công khai ngay/.test(doneText) || !/kiểm tra/.test(doneText)) throw Error('완료 화면 안내가 비공개(검사 대기)가 아님: ' + doneText.slice(0, 160))
    pass('등록 완료 화면: 공개가 아니라 검사 대기 안내(Tin của bạn… kiểm tra)')
    const pins = (await db.query("select count(*)::int as n from public.job_work_locations where job_id = $1 and point_authority = 'poster_pin'", [uiId])).rows[0].n
    if (mapUp && pinChosen) {
      if (pins !== 1) throw Error(`지도 핀을 눌렀는데 위치 원본에 poster_pin ${pins}줄(1이어야 함)`)
      pass(`운영 지도 핀 클릭 → "${pinText.trim()}" → 제출 뒤 위치 원본(job_work_locations)에 poster_pin 1줄 저장(기존 DB 쓰기 함수 경유)`)
    } else console.log(`OBSERVE: 지도 핀 클릭 구간 미실행 — 지도 캔버스 ${mapUp ? '있음' : '없음'} / 핀 선택 표시 ${pinChosen ? '있음' : '없음'} (poster_pin ${pins}줄). 미확인으로 기록`)
    await page.goto(base + '/app/biz/quan-ly-tin', { waitUntil: 'networkidle', timeout: 45000 })
    await page.getByRole('tab', { name: /Chờ duyệt/ }).click({ timeout: 15000 }).catch(() => {})
    const listed = await page.waitForFunction((t) => document.body.innerText.includes(t), UI_TITLE, { timeout: 30000 }).then(() => true, () => false)
    if (!listed) throw Error('기업 공고 관리 화면에 마법사로 등록한 시험 공고가 보이지 않음')
    await page.screenshot({ path: 'employer-seeker-e2e-app-wizard-manage.png' })
    pass('기업 공고 관리 화면(검사 대기 탭)에 마법사로 등록한 시험 공고가 보임')
    if (errors.length) throw Error('마법사 화면 스크립트 오류 ' + errors[0])
    await ctx.close()
  }
  await assertPrivate('정리 직전')
  if (uiJobId !== null) {
    const ui = (await db.query('select active from public.local_jobs where id = $1', [uiJobId])).rows[0]
    const uiAnon = (await rest('GET', `/rest/v1/local_jobs?select=id&id=eq.${uiJobId}`)).json?.length
    if (ui?.active !== false || uiAnon !== 0) throw Error(`노출 감시 실패(정리 직전, 마법사 공고): active=${ui?.active} 비로그인 ${uiAnon}`)
  }
  pass('정리 직전 노출 감시 재확인: 시험 공고는 끝까지 비공개')
  console.log('E2E PASS: 고용주·구직자 로그인·권한 화면 확인 + 비공개 시험 공고 등록·비노출·지원 거부(공고 공개·지원 성공 없음, 앱 /app 화면 포함)')
} catch (e) {
  console.error('E2E FAIL:', e instanceof Error ? e.stack : String(e))
  process.exitCode = 1
} finally {
  await cleanup()
  await db.end().catch(() => {})
}
