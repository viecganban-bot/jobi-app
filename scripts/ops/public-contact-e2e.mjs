// 격리 실제 스택 시험(대표 2026-12-22 연락처 노출 차단): 실제 PostgREST 권한 + 실제 SSR 처리기 + 웹·앱 화면 클릭 + 관리자·기업 화면. 운영 DB·운영 열쇠 없음(로컬 주소가 아니면 중단).
import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright'
import { browse, DENIED, leak, SUPA } from './public-contact-check.mjs'
import { openEmailLogin } from './web-login.mjs'

const API = process.env.LOCAL_API_URL, ANON = process.env.LOCAL_ANON_KEY, SERVICE = process.env.LOCAL_SERVICE_KEY, DB = process.env.LOCAL_DB_URL, BASE = process.env.BASE_URL
if (![API, DB, BASE].every((u) => u && /(127\.0\.0\.1|localhost)/.test(u)) || !ANON || !SERVICE) { console.error('로컬 격리 스택이 아니면 중단'); process.exit(2) }
const results = []
const rec = (name, pass, note = '') => { results.push(pass); console.log(`${pass === null ? 'SKIP' : pass ? 'PASS' : 'FAIL'} ${name}${note ? ' — ' + note : ''}`) }
const sql = (q) => { const r = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr.slice(0, 300)); return r.stdout.trim() }
const call = async (method, path, { token, body, headers } = {}) => { const r = await fetch(API + path, { method, headers: { apikey: ANON, authorization: `Bearer ${token ?? ANON}`, 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) }); const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* 본문 없음 */ } return { status: r.status, text, json } }
const RUN = Date.now(), PW = `Pw-${RUN}-aA1!`
const user = async (key, app_metadata = {}, role = 'seeker') => {
  const email = `contact-${key}-${RUN}@example.com`
  const c = await call('POST', '/auth/v1/admin/users', { token: SERVICE, body: { email, password: PW, email_confirm: true, user_metadata: { role }, app_metadata } })
  const l = await call('POST', '/auth/v1/token?grant_type=password', { body: { email, password: PW } })
  if (!c.json?.id || !l.json?.access_token) throw new Error(`계정 준비 실패(${key})`)
  return { email, id: c.json.id, token: l.json.access_token }
}
const seeker = await user('seeker'), owner = await user('owner', {}, 'employer'), admin = await user('admin', { role: 'admin' })

// 시험 공고: ① 수집 공고(전화+Zalo+담당자) ② Zalo만 ③ 기업 본인 공고 ④ 비공개
const PH = ['912340001', '912340002', '912340003', '912340004', '912340005'], NAME = 'Lan Phương Kiểm Thử'
const add = (title, phone, zalo, owner_id, active) => {
  const vars = { title, phone: phone && `0${phone}`, zalo: zalo && `0${zalo}`, name: NAME, owner: owner_id ?? '', active: String(active), origin: owner_id ? 'employer' : 'crawler' }
  const r = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]), '-f', 'supabase/tests/baseline/public_contact_fixture.sql'], { encoding: 'utf8' })
  const id = Number(r.stdout.split('\n').find((l) => /^\d+$/.test(l)))
  if (r.status !== 0 || !id) throw new Error(`시험 공고 준비 실패: ${r.stderr.slice(0, 300)}`)
  return id
}
const a = add('Contact E2E Phone', PH[0], PH[1], null, true), b = add('Contact E2E Zalo', '', PH[2], null, true), mine = add('Contact E2E Owner', PH[3], '', owner.id, true), hidden = add('Contact E2E Hidden', PH[4], '', null, false)
sql(`insert into public.job_translations (job_id, lang, title, pairs, card, source_hash, model) values (${a}, 'ko', '연락처 시험', '${JSON.stringify({ 'Bốc xếp hàng hóa trong kho': '창고 하역', [`Liên hệ ${NAME}`]: `${NAME} 연락` })}', '{}', '${'a'.repeat(32)}', 'x')`)
const secrets = [...PH, NAME]

// ── 1. 공개 API(실제 PostgREST) ──
for (const [who, token] of [['비로그인', undefined], ['로그인 구직자', seeker.token], ['기업', owner.token], ['관리자', admin.token]]) {
  const got = []
  for (const col of [...DENIED, 'source_text', '*']) { const r = await call('GET', `/rest/v1/local_jobs?select=${col}&id=eq.${a}`, { token }); if (r.status < 400) got.push(col) }
  const filter = await call('GET', `/rest/v1/local_jobs?select=id&employer_phone=like.*9123*`, { token }); if (filter.status < 400) got.push('번호로 고르기')
  const pairs = await call('GET', `/rest/v1/job_translations?select=pairs&job_id=eq.${a}`, { token }); if (pairs.status < 400) got.push('번역 짝')
  rec(`공개 API: ${who} — 연락처·원문 칸 직접 조회 거절`, got.length === 0, got.join(','))
  const t = await call('POST', '/rest/v1/rpc/public_job_texts', { token, body: { p_ids: [a, b, mine, hidden] } })
  rec(`공개 API: ${who} — 공개 글 3건에 번호·담당자 없음`, t.json?.length === 3 && !leak(t.text, secrets) && t.json.every((j) => j.description.includes('Bốc xếp') && j.has_contact), leak(t.text, secrets))
  const k = await call('POST', '/rest/v1/rpc/public_job_pairs', { token, body: { p_id: a, p_lang: 'ko' } })
  rec(`공개 API: ${who} — 번역에 담당자 줄 없음`, k.json?.['Bốc xếp hàng hóa trong kho'] === '창고 하역' && !leak(k.text, secrets))
}
for (const [name, path, init] of [['지도 점', '/rest/v1/rpc/map_r1_public_points', { p_ids: [a, b, mine] }], ['근무지', `/rest/v1/job_work_locations?select=*&job_id=in.(${a},${b},${mine})`]]) { const r = await call(init ? 'POST' : 'GET', path, { body: init }); rec(`공개 API: ${name} 응답에 번호 없음`, r.status < 400 && !leak(r.text, secrets), `status ${r.status}`) }
const hid = await call('POST', '/rest/v1/rpc/public_job_contact', { body: { p_id: hidden, p_kind: 'phone' } }); rec('비공개 공고 연락처는 주지 않음', hid.json === null)
const list = async (token) => (await call('POST', '/rest/v1/rpc/job_private_fields', { token, body: { p_ids: [a, b, mine, hidden] } }))
rec('본인·관리자 함수: 비로그인 거절', (await list()).status >= 400)
rec('본인·관리자 함수: 구직자 0건', (await list(seeker.token)).json?.length === 0)
const own = await list(owner.token); rec('본인·관리자 함수: 기업은 자기 공고만', own.json?.length === 1 && own.json[0].employer_phone === `0${PH[3]}`)
rec('본인·관리자 함수: 관리자는 비공개까지 4건', (await list(admin.token)).json?.length === 4)

// ── 2. 페이지 소스: 실제 SSR 처리기(api/ssr.js)를 격리 스택 자료로 ──
const realFetch = globalThis.fetch
globalThis.fetch = (input, init) => { const u = new URL(typeof input === 'string' ? input : input.url ?? String(input)); if (u.host !== SUPA) return realFetch(input, init); const h = new Headers(init?.headers); h.set('apikey', ANON); h.set('authorization', `Bearer ${ANON}`); return realFetch(API + u.pathname + u.search, { ...init, headers: h }) }
const { default: ssr } = await import('../../api/ssr.js')
for (const path of [`/viec-lam/sb-${a}`, `/viec-lam/sb-${b}`, `/viec-lam/sb-${mine}`, '/viec-lam/tim-kiem', '/viec-lam/khu-vuc']) {
  let html = ''; const res = { statusCode: 200, setHeader() {}, end(x) { html = String(x ?? '') } }
  await ssr({ url: path, headers: {} }, res)
  rec(`페이지 소스 ${path.replace(/\d+$/, 'N')}: 번호·담당자 없음`, res.statusCode === 200 && html.includes('__INITIAL_STATE__') && html.includes('Contact E2E') && !leak(html, secrets), leak(html, secrets) || `status ${res.statusCode}`)
}
globalThis.fetch = realFetch

// ── 3. 화면: 목록·지도·검색·상세(웹·앱)와 버튼, 관리자 화면 ──
const prepare = (context) => context.route('**/*', async (route) => {
  try {
    const u = new URL(route.request().url())
    if (u.host === SUPA) {
      const headers = { ...route.request().headers() }, bearer = (headers.authorization ?? '').replace(/^Bearer /, '')
      let ref = ''; try { ref = JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString()).ref ?? '' } catch { /* 토큰 아님 */ }
      headers.apikey = ANON; if (!bearer || ref) headers.authorization = `Bearer ${ANON}`
      return await route.fulfill({ response: await route.fetch({ url: API + u.pathname + u.search, headers }) })
    }
    if (['127.0.0.1', 'localhost'].includes(u.hostname) || ['data:', 'blob:'].includes(u.protocol)) return await route.continue()
    return await route.abort()
  } catch { /* 닫히는 중 */ }
})
const browser = await chromium.launch()
try {
  for (const [id, label] of [[a, '전화+Zalo 공고'], [b, 'Zalo만 있는 공고']]) for (const r of await browse(browser, { base: BASE, jobId: id, secrets, prepare })) rec(`${label} · ${r.name}`, r.pass, r.note)
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } }); await prepare(context)
  const page = await context.newPage()
  await page.goto(`${BASE}/dang-nhap?redirect=/admin`, { waitUntil: 'domcontentloaded' })
  await openEmailLogin(page)
  await page.locator('input[type="email"]').fill(admin.email); await page.locator('input[type="password"]').fill(PW); await page.locator('button[type="submit"]').click()
  await page.waitForURL(/\/admin(?:[?#]|$)/, { timeout: 30_000 })
  await page.getByRole('button', { name: /Jobs/ }).click()
  const row = page.locator('tr').filter({ hasText: 'Contact E2E Hidden' }).first()
  await row.waitFor({ state: 'visible', timeout: 30_000 })
  rec('관리자 목록에 연락처 표시 유지', (await row.innerText()).includes(`0${PH[4]}`))
  await row.getByRole('button', { name: /Xem nội dung/ }).click()
  rec('관리자 내용 보기에 원문·연락처 유지', await page.getByText(`Liên hệ ${NAME}: 0${PH[4]}`).first().waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false))
  await page.goto(`${BASE}/viec-lam/sb-${hidden}`, { waitUntil: 'domcontentloaded' })
  rec('관리자 비공개 공고 미리보기 유지', await page.locator('a[data-contact="phone"]:visible').first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false))
  await context.close()
  // 고치면 공개 판정이 다시 돌아 비공개가 될 수 있어 화면 확인 뒤에 한다
  const up = await call('PATCH', `/rest/v1/local_jobs?id=eq.${mine}`, { token: owner.token, body: { title: 'Contact E2E Owner 2' } }); rec('기업 본인 공고 고치기 유지', up.status === 204 && sql(`select title from public.local_jobs where id=${mine}`) === 'Contact E2E Owner 2', `status ${up.status}`)
} finally { await browser.close(); sql(`delete from public.job_translations where job_id=${a}; delete from public.local_jobs where id in (${a},${b},${mine},${hidden})`) }
console.log(`합계 ${results.filter((x) => x).length} 통과 / ${results.filter((x) => x === false).length} 실패`)
if (results.includes(false)) process.exitCode = 1
