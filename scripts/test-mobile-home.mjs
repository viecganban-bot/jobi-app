// Read-only public screenshots + browser-only fixtures. Never writes to a service.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

const base = (process.env.BASE_URL || 'http://127.0.0.1:4173').replace(/\/$/, '')
const out = process.env.SCREENSHOT_DIR || '/tmp/jobi-mobile-home'
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
const results = []
async function ready(page) {
  await page.locator('[data-testid="home-map-job-counts"]').waitFor({ state: 'attached', timeout: 45000 })
  if (page.viewportSize().width > 760) {
    await page.getByText('Đang tải việc làm…', { exact: true }).waitFor({ state: 'hidden', timeout: 45000 })
  } else {
    await page.locator('[data-testid="home-map-job-counts"][data-loading="false"]').waitFor({ state: 'attached', timeout: 45000 })
  }
}
async function noOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 0, `horizontal overflow: ${overflow}px`)
  // 폰에서는 내용이 화면보다 넓으면 브라우저가 화면 자체(innerWidth)를 넓혀 축소해 보인다 — 위 비교로는 안 잡힘(#1601: 넘김 점 17개 = 437px)
  const layout = await page.evaluate(() => innerWidth)
  assert.equal(layout, page.viewportSize().width, `layout widened to ${layout}px on a ${page.viewportSize().width}px screen`)
}
const fixtures = Array.from({ length: 7 }, (_, i) => ({
  id: 900000 + i, title: `TEST ONLY — Công việc kiểm tra ${i + 1}`, company: 'TEST ONLY',
  category: 'san_xuat_xay_dung', occupation_code: '8211', salary: i % 2 ? '11 triệu/tháng' : '15 triệu/tháng', salary_period: 'month', salary_basis: 'base',
  location: i < 2 ? 'Bắc Ninh' : 'Hà Nội', active: true, admin_hidden: false,
  source: 'manual', description: 'TEST ONLY', employer_phone: '', posted_at: '2026-10-16',
  shift_type: i < 3 ? 'day' : null, urgent: i === 0, recruitment_type: 'direct',
}))
try {
  for (const width of [360, 390, 412, 1366]) {
    const context = await browser.newContext({ viewport: { width, height: width === 1366 ? 900 : 844 }, isMobile: width < 760, hasTouch: width < 760, serviceWorkers: 'block' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(base, { waitUntil: 'domcontentloaded' })
    await ready(page)
    assert.equal(await page.locator('.home-jobs-error').count(), 0, 'public jobs must load, not fail silently')
    await noOverflow(page)
    await page.screenshot({ path: `${out}/live-home-${width}.jpg` })
    if (width < 760) {
      assert.equal(await page.locator('.mobile-bottom-nav a:visible').count(), 4)
      assert.equal(await page.locator('.home-brand-hero').isVisible(), true, 'original Korea hero restored')
      assert.match(await page.locator('.home-brand-hero').evaluate(el => getComputedStyle(el).backgroundImage), /korea-hero-mobile.webp/)
      assert.equal(await page.locator('.home-korea-slot').count(), 0, 'compact replacement removed')
      await page.getByRole('button', { name: 'Mở tất cả danh mục', exact: true }).click()
      await page.getByRole('dialog', { name: 'Tất cả danh mục' }).waitFor()
      await page.screenshot({ path: `${out}/live-menu-${width}.jpg` })
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Mức lương', exact: true }).click()
      await page.getByRole('dialog', { name: 'Bộ lọc việc làm' }).waitFor()
      await noOverflow(page)
      await page.screenshot({ path: `${out}/live-filters-${width}.jpg` })
      await page.keyboard.press('Escape')
      assert.equal(await page.evaluate(() => document.body.style.overflow), '')
      await page.getByRole('button', { name: 'Danh sách', exact: true }).click()
      assert.equal(await page.locator('.hme__map').isVisible(), false)
      await page.screenshot({ path: `${out}/live-list-${width}.jpg` })
      await page.getByRole('button', { name: 'Bản đồ', exact: true }).click()
      assert.equal(await page.locator('.hme__map').isVisible(), true)
    } else {
      assert.equal(await page.locator('.layout__header').isVisible(), true)
      assert.equal(await page.locator('.home-brand-hero').isVisible(), true)
      // 대표 2026-12-23 PC 시안: 위쪽 조건 한 줄 + 왼쪽 지도 60% + 오른쪽 공고 목록 40%(목록만 스크롤).
      assert.equal(await page.locator('.hmx-bar').isVisible(), true)
      assert.equal(await page.locator('.home-location-notice').isVisible(), false, 'desktop added notice removed')
      assert.equal((await page.locator('.home-brand-hero__lead').innerText()).trim(), 'Hàng nghìn cơ hội việc làm tốt đang chờ bạn')
      assert.equal((await page.locator('.near-head h2').innerText()).trim(), 'Khám phá việc làm quanh bạn')
      const [list, map] = await Promise.all(['.hmx .near-side', '.hmx-mapcard'].map(q => page.locator(q).boundingBox()))
      assert.ok(map.x + map.width <= list.x + 1 && Math.abs(map.width / (list.width + map.width) - 0.6) < 0.02, `PC 지도 60% · 목록 40%: ${list.width} / ${map.width}`)
      assert.equal(await page.getByRole('combobox', { name: 'Vị trí', exact: true }).inputValue(), 'Hà Nội')
    }
    assert.deepEqual(errors, [], 'no uncaught page errors')
    results.push({ kind: 'public-live', width, ok: true })
    await context.close()
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  let rows = fixtures
  let queryFailed = false
  await context.route('**/rest/v1/**', route => {
    const table = new URL(route.request().url()).pathname.split('/').pop()
    const payload = table === 'local_jobs' ? rows : []
    return route.fulfill({ status: table === 'local_jobs' && queryFailed ? 503 : 200, contentType: 'application/json', body: JSON.stringify(payload) })
  })
  await context.route('**/api/map-locations?**', route => route.fulfill({ json: { points: {} } }))
  await context.addInitScript(() => {
    window.__geoCalls = 0
    navigator.geolocation.getCurrentPosition = (success, error) => {
      window.__geoCalls += 1
      if (window.__allowGeo) success({ coords: { latitude: 21.0285, longitude: 105.8542, accuracy: 10 } })
      else error({ code: 1, message: 'test permission denied' })
    }
  })
  const page = await context.newPage()
  await page.goto(base)
  await ready(page)
  assert.equal(await page.evaluate(() => window.__geoCalls), 0, 'no unsolicited GPS permission request')
  assert.equal(await page.locator('.discovery-carousel__page').count(), 3)
  await page.getByRole('button', { name: 'Nhóm công việc tiếp theo', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.discovery-carousel__paging > span')?.textContent === '2/3')
  await page.getByRole('button', { name: 'Mức lương', exact: true }).click()
  await page.getByRole('button', { name: '12M+', exact: true }).click()
  await page.getByRole('dialog', { name: 'Bộ lọc việc làm' }).getByRole('button', { name: /Xem 4 việc làm/ }).click()
  assert.equal(await page.locator('.near-list .near-item').count(), 4, 'salary filters feed carousel and list')
  await page.getByRole('button', { name: 'Đặt lại', exact: true }).click()
  assert.equal(await page.locator('.near-list .near-item').count(), 7)
  await page.locator('.home-mobile-header__location').click()
  assert.equal(await page.locator('#hme-region').inputValue(), '')
  await page.locator('#hme-region').selectOption({ label: 'Hà Nội' })
  await page.getByRole('dialog', { name: 'Bộ lọc việc làm' }).getByRole('button', { name: /Xem 5 việc làm/ }).waitFor()
  await page.locator('.hme-loc__current').click()
  await page.locator('#hme-region').selectOption({ label: 'Bắc Ninh' })
  await page.getByRole('dialog', { name: 'Bộ lọc việc làm' }).getByRole('button', { name: /Xem 2 việc làm/ }).click()
  assert.equal(await page.locator('.near-list .near-item').count(), 2)
  assert.match(await page.locator('.home-mobile-header__location').innerText(), /Bắc Ninh/)
  await page.getByRole('button', { name: 'Đặt lại', exact: true }).click()
  await page.getByRole('button', { name: 'Dùng vị trí hiện tại', exact: true }).click()
  await page.locator('.home-discovery-status').filter({ hasText: 'Không lấy được vị trí' }).waitFor()
  assert.equal(await page.evaluate(() => window.__geoCalls), 1)
  await page.evaluate(() => { window.__allowGeo = true })
  await page.locator('.home-mobile-header__location').click()
  await page.locator('.hme-loc__menu').getByRole('button', { name: 'Gần tôi', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid="home-map-job-counts"]')?.getAttribute('data-radius-active') === 'true')
  await page.getByRole('button', { name: 'Đóng bộ lọc', exact: true }).click()
  assert.match(await page.locator('.home-mobile-header__location').innerText(), /Vị trí hiện tại/)
  results.push({ kind: 'browser-only-fixture', case: 'carousel/filter/reset/manual-region/GPS-allow-deny', ok: true })

  // 대표 2026-12-25: 새로고침해도 고른 위치는 그대로(그 창에만 — localStorage에는 좌표가 없다). 창 기억이 없어지면 처음 상태로.
  await page.reload()
  await ready(page)
  assert.match(await page.locator('.home-mobile-header__location').innerText(), /Vị trí hiện tại/, 'GPS survives a reload')
  assert.equal(await page.evaluate(() => Object.values(localStorage).some(v => /"lat"/.test(v))), false, 'no coordinates in localStorage')
  // 앱이 떠 있는 채로 지우면 지도가 멈추며 다시 적을 수 있다 — 창을 닫은 것처럼 앱이 없는 쪽에서 지운다.
  await page.goto(new URL('/robots.txt', page.url()).href)
  await page.evaluate(() => sessionStorage.clear())
  await page.goBack()
  await page.reload()
  await ready(page)
  assert.doesNotMatch(await page.locator('.home-mobile-header__location').innerText(), /Vị trí hiện tại/, 'GPS is forgotten with the window')

  for (const count of [0, 1, 2, 3, 4]) {
    rows = fixtures.slice(0, count)
    await page.reload()
    await ready(page)
    assert.equal(await page.locator('.discovery-carousel__page').count(), Math.ceil(count / 3))
    assert.equal(await page.locator('.discovery-carousel .discovery-job').count(), count)
    assert.equal(await page.locator('.home-discovery-empty').isVisible(), count === 0)
    await noOverflow(page)
    results.push({ kind: 'browser-only-fixture', case: `record-count-${count}`, ok: true })
  }
  rows = [{ ...fixtures[0], salary: 'Thỏa thuận' }]
  await page.reload()
  await ready(page)
  await page.locator('.hme__panel').scrollIntoViewIfNeeded()
  assert.match(await page.locator('.hme__panel').innerText(), /Công việc kiểm tra 1/i, 'negotiable jobs remain in map results')
  results.push({ kind: 'browser-only-fixture', case: 'negotiable-salary-preserved', ok: true })
  queryFailed = true
  await page.reload()
  await ready(page)
  assert.equal(await page.locator('.home-jobs-error').isVisible(), true)
  assert.equal(await page.locator('.home-discovery-empty').isVisible(), false, 'query error is not an empty result')
  results.push({ kind: 'browser-only-fixture', case: 'API-error-distinct-from-empty', ok: true })
  await context.close()
  // 대표 2026-12-22: 위치는 브라우저 저장소에 두지 않고, 로그인 사용자가 직접 고른 지역 '이름'만 계정(user_profiles.map_region)에 저장해 다음 방문 때 되살린다.
  // 현재 위치(GPS) 좌표는 저장하지도 보내지도 않는다(지도 그림 회사의 타일 요청은 우리 서버가 아니라 제외). 비로그인은 계정에 아무것도 보내지 않는다. 서버 응답은 가짜다(운영 쓰기 없음).
  for (const mobile of [true, false]) for (const signedIn of [true, false]) {
    const label = `${mobile ? 'mobile' : 'desktop'}-${signedIn ? 'signed-in' : 'guest'}`
    const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', geolocation: { latitude: 21.123457, longitude: 105.987653 }, permissions: ['geolocation'] })
    const uid = '00000000-0000-4000-8000-0000000000a1'
    let account = null  // 계정 줄(없음에서 시작 — 프로필을 아직 안 쓴 계정)
    const writes = []
    const sent = []
    ctx.on('request', r => { if (/supabase\.co|\/api\//.test(r.url())) sent.push(decodeURIComponent(r.url()) + ' ' + (r.postData() ?? '')) })
    if (signedIn) await ctx.addInitScript(id => {
      const b64 = v => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
      const exp = Math.floor(Date.now() / 1000) + 3600
      const user = { id, aud: 'authenticated', role: 'authenticated', email: 'test-only@example.com', app_metadata: {}, user_metadata: { name: 'TEST ONLY', role: 'seeker' }, created_at: '2026-12-22T00:00:00Z' }
      localStorage.setItem('sb-edhuesdnuxlbcfephutq-auth-token', JSON.stringify({ access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', exp })}.dGVzdA`, refresh_token: 'test-only', token_type: 'bearer', expires_in: 3600, expires_at: exp, user }))
    }, uid)
    await ctx.addInitScript(() => {
      window.__stored = []
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) { window.__stored.push(`${this === window.sessionStorage ? "session:" : ""}${k}=${v}`); return set.call(this, k, v) }
    })
    await ctx.route('**/auth/v1/**', route => route.fulfill({ json: {} }))
    await ctx.route('**/rest/v1/**', route => {
      const req = route.request(), table = new URL(req.url()).pathname.split('/').pop(), single = /pgrst\.object/.test(req.headers().accept ?? '')
      if (table !== 'user_profiles') return route.fulfill({ json: table === 'local_jobs' ? fixtures : single ? null : [] })
      if (req.method() === 'GET') return single && !account ? route.fulfill({ status: 200, json: [] }) : route.fulfill({ json: single ? account : account ? [account] : [] })
      const body = JSON.parse(req.postData()); writes.push(body)
      if (req.method() === 'PATCH' && !account) return route.fulfill({ json: [] })
      account = { ...account, ...body }
      return route.fulfill({ status: req.method() === 'POST' ? 201 : 200, json: [{ user_id: uid }] })
    })
    await ctx.route('**/api/map-locations?**', route => route.fulfill({ json: { points: {} } }))
    const p = await ctx.newPage()
    const where = () => mobile ? p.locator('.home-mobile-header__location').innerText() : p.getByRole('combobox', { name: 'Vị trí', exact: true }).evaluate(el => el.selectedOptions[0].textContent)
    const showing = async re => { for (let i = 0; i < 50 && !re.test(await where()); i++) await p.waitForTimeout(200); assert.match(await where(), re, label) }
    await p.goto(base); await ready(p)
    // ① 현재 위치를 써도 저장·전송 없음
    if (mobile) { await p.locator('.home-mobile-header__location').click(); await p.locator('.hme-loc__menu').getByRole('button', { name: 'Gần tôi', exact: true }).click(); await p.getByRole('button', { name: 'Đóng bộ lọc', exact: true }).click() }
    else await p.getByRole('combobox', { name: 'Vị trí', exact: true }).selectOption('__user')
    await showing(/Vị trí hiện tại/)
    await p.waitForTimeout(1500)
    assert.deepEqual(writes, [], `${label}: GPS writes nothing to the account`)
    // ② 지역을 직접 고르면 로그인일 때만 이름이 계정에
    if (mobile) { await p.locator('.home-mobile-header__location').click(); await p.locator('#hme-region').selectOption({ label: 'Bắc Ninh' }); await p.getByRole('dialog', { name: 'Bộ lọc việc làm' }).getByRole('button', { name: /Xem 2 việc làm/ }).click() }
    else await p.getByRole('combobox', { name: 'Vị trí', exact: true }).selectOption({ label: 'Bắc Ninh' })
    await showing(/Bắc Ninh/)
    for (let i = 0; i < 25 && signedIn && !account; i++) await p.waitForTimeout(200)
    await p.waitForTimeout(500)
    assert.ok(writes.every(w => JSON.stringify(Object.keys(w).filter(k => k !== 'user_id')) === '["map_region"]' && w.map_region === 'Bắc Ninh'), `${label}: only the region name is sent ${JSON.stringify(writes)}`)
    assert.equal(account?.map_region ?? null, signedIn ? 'Bắc Ninh' : null, `${label}: account region`)
    // ③ 다음 방문: 로그인은 계정에서 복원(다시 저장하지 않음), 비로그인은 처음 상태
    const before = writes.length
    const stored = await p.evaluate(() => window.__stored)
    // 새로고침(같은 창)은 그대로, 창 기억이 없는 다음 방문은 아래 기준
    await p.reload(); await ready(p); await showing(/Bắc Ninh/)
    stored.push(...await p.evaluate(() => window.__stored))
    await p.evaluate(() => sessionStorage.clear())
    await p.reload(); await ready(p)
    if (signedIn) await showing(/Bắc Ninh/)
    else { await p.waitForTimeout(1500); assert.match(await where(), mobile ? /Chọn khu vực/ : /Hà Nội/, `${label}: not remembered`) }
    assert.equal(writes.length, before, `${label}: restoring does not write`)
    // ④ 그 창의 sessionStorage 한 칸(vgb:mapVisit) 말고는 브라우저 저장소·우리 서버 요청에 위치가 없음
    stored.push(...await p.evaluate(() => [...window.__stored, ...[localStorage, sessionStorage].flatMap(s => Object.entries(s).map(e => (s === sessionStorage ? 'session:' : '') + e.join('=')))]))
    assert.deepEqual(stored.filter(v => !v.startsWith('session:vgb:mapVisit=') && /Bắc Ninh|viewport|mapOrigin|21\.12\d|105\.98\d/.test(v)), [], `${label}: no location in browser storage`)
    assert.deepEqual(sent.filter(v => /21\.12\d|105\.98\d/.test(v)), [], `${label}: GPS never sent to our servers`)
    results.push({ kind: 'browser-only-fixture', case: `map-region-account-${label}`, ok: true })
    await ctx.close()
  }
  // 대표 2026-12-23 메인 개편: 순서(A등급 → 지도·목록 → 오늘 신규 → B → C), 목록만 스크롤·이어 불러오기, 핀 작은 창, 전체 보기 조건 유지, 신규 없으면 그 칸만 숨기고 B·C 칸은 유료 지정이 없어도 일반 공고로 채워 남김(대표 2026-12-24).
  // WebGL이 없는 대체 지도로 돌린다 — 바탕 그림을 못 받아도 핀이 그려진다.
  for (const mobile of [false, true]) for (const paid of [true, false]) {
    const label = `${mobile ? 'mobile' : 'desktop'}-${paid ? 'ads' : 'no-ads'}`
    const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 21.0285, longitude: 105.8542 } })
    await ctx.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...args) { return kind.startsWith('webgl') ? null : get.call(this, kind, ...args) } })
    const near = Array.from({ length: 24 }, (_, i) => ({ ...fixtures[0], id: 910000 + i, title: `TEST ONLY — Gần ${i}`, company: `TEST ONLY ${i}`, location: 'Hà Nội', shift_type: null, salary: i % 2 ? '30.000đ/giờ' : '9 triệu/tháng', salary_period: i % 2 ? 'hour' : 'month' }))
    const away = { ...near[0], id: 910099, title: 'TEST ONLY — Xa', company: 'TEST ONLY xa' }
    const far = Array.from({ length: 12 }, (_, i) => ({ ...near[0], id: 910100 + i, title: `TEST ONLY — Xa ${i}`, company: `TEST ONLY xa ${i}` }))   // 반경 밖: PC 두 칸이 세 줄씩(24건) 쓰고도 아래 칸이 남게
    const now = new Date().toISOString(), old = '2026-01-01T00:00:00Z'
    const tables = {
      local_jobs: [...near, away, ...far],
      job_work_locations: [...near, away, ...far].map((j, i) => ({ id: j.id, job_id: j.id, raw_address: 'TEST ONLY', lat: j.id >= away.id ? 21.6 : 21.0285 + i * 0.0006, lng: 105.8542, sort_order: 0, location_verified: true, point_kind: 'exact', point_precision: 'exact', point_revision: 1 })),
      job_premium: paid ? [{ job_id: 910001, tier: 'A' }, ...Array.from({ length: 6 }, (_, i) => ({ job_id: 910002 + i, tier: 'B' })), ...Array.from({ length: 5 }, (_, i) => ({ job_id: 910010 + i, tier: 'C' }))] : [],
      job_first_published: [...near, away, ...far].map((j, i) => ({ job_id: j.id, published_at: paid && (i < 5 || j === away) ? now : old })),
    }
    await ctx.route('**/rest/v1/**', route => {
      const url = new URL(route.request().url()), rowsOf = tables[url.pathname.split('/').pop()] ?? []
      const from = Number(route.request().headers().range?.split('-')[0] ?? url.searchParams.get('offset') ?? 0)
      return route.fulfill({ json: from > 0 ? [] : rowsOf })
    })
    await ctx.route('**/api/map-locations?**', route => route.fulfill({ json: { points: Object.fromEntries(tables.job_work_locations.map(l => [`sb-${l.job_id}`, { kind: 'exact', lat: l.lat, lng: l.lng, points: [{ id: `loc-${l.id}`, kind: 'exact', lat: l.lat, lng: l.lng }] }])) } }))
    const p = await ctx.newPage()
    await p.goto(base); await ready(p)
    if (mobile) { await p.getByRole('button', { name: 'Đổi vị trí', exact: true }).click(); await p.locator('.hme-loc__menu').getByRole('button', { name: 'Gần tôi', exact: true }).click(); await p.getByRole('button', { name: 'Đóng bộ lọc', exact: true }).click() }
    else await p.getByRole('combobox', { name: 'Vị trí', exact: true }).selectOption('__user')
    await p.locator('.near-chips').getByRole('button', { name: '5 km', exact: true }).click()
    await p.waitForFunction(() => document.querySelector('[data-testid="map-summary-total"]')?.textContent === '24')
    // 목록 칸만 내려가고 다음 공고가 이어서 나온다(쪽 번호 없음)
    const items = p.locator('.near-list .near-item')
    assert.ok(await items.count() < 24, `${label}: 처음에는 일부만`)
    await p.locator('.near-scroll').scrollIntoViewIfNeeded()
    const pageY = await p.evaluate(() => scrollY)
    for (let i = 0; i < 10 && await items.count() < 24; i++) { await p.locator('.near-scroll').evaluate(el => { el.scrollTop = el.scrollHeight }); await p.waitForTimeout(150) }
    assert.equal(await items.count(), 24, `${label}: 끝까지 이어서 나옴`)
    assert.equal(await p.evaluate(() => scrollY), pageY, `${label}: 페이지는 움직이지 않음`)
    assert.ok(await p.locator('.near-scroll').evaluate(el => el.scrollHeight > el.clientHeight + 50), `${label}: 목록 칸 안에서 스크롤`)
    // 급여순은 시급·월급을 나눠 보여 준다
    await p.getByRole('combobox', { name: 'Sắp xếp', exact: true }).selectOption('salary')
    await p.waitForFunction(() => document.querySelector('.near-list__label'))
    await p.getByRole('combobox', { name: 'Sắp xếp', exact: true }).selectOption('distance')
    // 구역 순서, 신규가 없으면 그 칸만 숨김(B·C 칸은 남음), 메인에 긴 전체 목록 없음
    const order = ['.hme__map', ...(mobile ? [] : ['.pjs']), '.new-today', '.ad-image', '.ad-basic']   // PC 주요 일자리는 지도와 오늘 신규 사이(대표 2026-12-23)
    const tops = await p.evaluate(list => list.map(q => { const el = document.querySelector(q); return el ? el.getBoundingClientRect().top + scrollY : null }), order)
    if (paid) assert.ok(tops.every((y, i) => y !== null && (i === 0 || y > tops[i - 1])), `${label}: 순서 ${tops}`)
    else {
      assert.deepEqual(order.filter((_, i) => tops[i] === null), mobile ? ['.new-today'] : [], `${label}: 신규만 숨고 B·C 칸은 남음(PC는 신규 0건도 안내로 남김, 대표 2026-12-24)`)
      if (!mobile) assert.equal(await p.locator('.new-today .new-plain--empty').count(), 1, `${label}: 신규 0건 안내`)
      // 주목할 기업: 모바일은 8건, PC는 4칸씩 꽉 찬 줄로 최대 3줄(대표 2026-12-25)
      const images = await p.locator('.ad-image .home-row__track > *').count()
      assert.ok(mobile ? images === 8 : images >= 4 && images <= 12 && images % 4 === 0, `${label}: .ad-image 일반 공고로 채움 ${images}`)
      // 꼭 봐야 할 공고: 모바일은 8건, PC는 4칸씩 꽉 찬 줄로 최대 10줄(대표 2026-12-24)
      const basics = await p.locator('.ad-basic .home-row__track > *').count()
      if (mobile) assert.equal(basics, 8, `${label}: .ad-basic 일반 공고로 채움`)
      else assert.ok(basics >= 4 && basics <= 40 && basics % 4 === 0, `${label}: .ad-basic 꽉 찬 줄 ${basics}`)
      // 나머지 공고는 PC 흰둥이 띠에서 전체 공고 화면으로(대표 2026-12-24) — 지도 범위가 아니라 사이트 전체 공고 수와 전체 목록(대표 2026-12-26 "전체 공고 수로 바꿔")
      assert.equal(await p.locator('.all-jobs[href="/viec-lam/tim-kiem"]').count(), mobile ? 0 : 1, `${label}: 전체 공고 보기 띠는 PC만`)
      if (!mobile) assert.match(await p.locator('.all-jobs').innerText(), new RegExp(`\\b${tables.local_jobs.length}\\b`), `${label}: 전체 보기 수 = 사이트 전체 공고 수(지도 목록 24건이 아님)`)
    }
    assert.equal(await p.locator('.ad-badge').count(), paid ? 2 : 0, `${label}: 광고 표시는 유료 공고가 있을 때만`)
    assert.equal(await p.getByText('Tất cả kết quả', { exact: true }).locator('visible=true').count(), 0, `${label}: 긴 목록 없음`)
    if (paid) {
      if (mobile) assert.equal(await p.locator('.new-card').count(), 5, `${label}: 반경 밖 신규(Xa)는 넣지 않음`)
      else {
        // PC: 공고 3칸 + 전체 보기 1칸. 주요 일자리에 나온 공고는 빼고 신규부터 채운다(대표 2026-12-24)
        const idsOf = q => p.locator(q).evaluateAll(els => els.map(el => el.getAttribute('href').match(/\d+/)[0]))
        const shown = await idsOf('.pjs__card'), fresh = await idsOf('.new-today .new-plain[href^="/viec-lam/sb-"]')
        const isNew = near.slice(0, 5).map(j => String(j.id)).filter(id => !shown.includes(id))
        assert.equal(fresh.length, 3, `${label}: 공고 3칸`)
        assert.ok(fresh.every(id => !shown.includes(id) && id !== String(away.id)), `${label}: 주요 일자리·반경 밖 공고 없음`)
        assert.equal(fresh.filter(id => isNew.includes(id)).length, Math.min(3, isNew.length), `${label}: 신규 먼저`)
        assert.match(await p.locator('.new-today .new-plain--all').innerText(), /24/, `${label}: 전체 보기 칸`)
      }
      if (mobile) for (const row of ['.new-today', '.ad-basic', '.ad-image']) assert.ok(await p.locator(`${row} .home-row__track`).evaluate(el => { el.scrollLeft = el.clientWidth; return el.scrollLeft > 0 }), `${label}: ${row} 가로 스크롤`)
      else for (const row of ['.ad-basic', '.ad-image']) assert.equal(await p.locator(`${row} .home-row__track > *`).evaluateAll(els => els.filter(el => el.getBoundingClientRect().top === els[0].getBoundingClientRect().top).length), 4, `${label}: ${row} 한 줄 4칸`)
      if (!mobile) assert.equal(await p.locator('.pjs__card').evaluateAll(els => new Set(els.map(el => Math.round(el.getBoundingClientRect().top))).size), 3, `${label}: 주요 일자리 세 줄`)
      const width = await p.locator('.new-today .home-row__track').evaluate(el => el.clientWidth / el.firstElementChild.clientWidth)
      assert.ok(mobile ? width > 2 && width < 2.6 : width > 4 && width < 4.3, `${label}: 한 줄 카드 수 ${width}`)
      if (mobile) assert.equal(await p.locator('.ad-image__card').evaluateAll(els => new Set(els.map(el => Math.round(el.getBoundingClientRect().top))).size), 2, 'B등급 모바일 두 줄')
    }
    // 핀: PC는 올리면 작은 창, 모바일은 누르면 사진·거리·급여가 있는 상세 창
    await p.locator('.hme__map').scrollIntoViewIfNeeded()
    const pin = p.locator('.hme-map__job-marker').first()
    await pin.waitFor({ timeout: 20000 })
    if (!mobile) {
      await pin.dispatchEvent('pointerover', { pointerType: 'mouse', bubbles: true })
      const pop = p.getByTestId('pin-popup')
      await pop.waitFor()
      assert.ok(await pop.locator('.job-photo').count() > 0); assert.match(await pop.innerText(), /\d (m|km)[\s\S]*(triệu|đ\/giờ)/)
      await p.locator('.hmx-mapcard').screenshot({ path: `${out}/pin-popup-${label}.jpg` })
    }
    await noOverflow(p)
    await p.screenshot({ path: `${out}/home-${label}.jpg`, fullPage: true })
    // 전체 보기: 같은 건수, 좌표는 주소에 없음
    await p.locator('.near-all').click()
    await p.waitForURL(/\/viec-lam\/tim-kiem\?/)
    await p.getByText(/Tổng 24 việc làm/).waitFor()
    assert.doesNotMatch(p.url(), /21\.\d|105\.\d/, `${label}: 좌표 비노출`)
    assert.match(p.url(), /near=radius/); assert.match(p.url(), /gan=1/)
    if (paid) { await p.goBack(); await ready(p); await p.locator('.new-today').getByRole('link', { name: 'Xem tất cả', exact: true }).click(); await p.getByText(/Tổng 5 việc làm/).waitFor() }
    results.push({ kind: 'browser-only-fixture', case: `home-ads-${label}`, ok: true })
    await ctx.close()
  }
  const desktopContext = await browser.newContext({ viewport: { width: 1366, height: 900 } })
  await desktopContext.route('**/rest/v1/**', route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/local_jobs') ? fixtures : [] }))
  await desktopContext.route('**/api/map-locations?**', route => route.fulfill({ json: { points: {} } }))
  const desktopPage = await desktopContext.newPage()
  await desktopPage.goto(`${base}/?q=NO_MATCH_DESKTOP_TEST`)
  await ready(desktopPage)
  assert.equal(await desktopPage.locator('[data-testid="home-map-job-counts"]').getAttribute('data-loaded'), '7', 'desktop map retains previous independent job source')
  await desktopPage.getByRole('combobox', { name: 'Vị trí', exact: true }).selectOption({ label: 'Bắc Ninh' })
  assert.equal(await desktopPage.locator('[data-testid="home-map-job-counts"]').getAttribute('data-loaded'), '7', 'desktop region restores previous camera-only behavior')
  results.push({ kind: 'browser-only-fixture', case: 'desktop-previous-copy-notice-region-search-scope', ok: true })
  await desktopContext.close()
  const noGpuContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await noGpuContext.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...args)
    }
  })
  const noGpuPage = await noGpuContext.newPage()
  await noGpuPage.goto(base)
  await ready(noGpuPage)
  await noGpuPage.locator('.hme__map').scrollIntoViewIfNeeded()
  // 2026-11-05 이후 WebGL이 없으면 안내 대신 WebGL 없는 대체 지도(raster)를 그린다(GeoapifyMapCanvas → RasterMapCanvas).
  // 안내(.hme-map__notice)는 바탕 그림(타일)을 못 받을 때만 나오므로 네트워크에 따라 달라진다 → 대체 지도가 보이는지로 검사(#559).
  await noGpuPage.locator('.hme-map[data-map-provider="raster"]').waitFor({ state: 'visible', timeout: 45000 })
  assert.equal(await noGpuPage.locator('.home-mobile-header').isVisible(), true, 'map GPU failure must not remove the home page')
  await noGpuPage.screenshot({ path: `${out}/no-webgl-home.jpg` })
  results.push({ kind: 'browser-only-fixture', case: 'WebGL-unavailable-raster-map-preserves-home', ok: true })
  await noGpuContext.close()
} finally {
  await browser.close()
  await writeFile(`${out}/results.json`, JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
}
