// Google Play 출시 전 앱 점검(#1031 11, 대표 2026-12-04): 실제 브라우저(휴대폰 크기)로 앱(/app) 화면을 열어 확인한다.
//  1) 속도·화면 전환·오류·빈 화면: 주요 화면 첫 표시 시간, 탭 전환, 페이지 오류·빈 화면(앱 구조 점검 app-structure.mjs 재사용), 뒤로 가기.
//  2) 로그인 유지·로그아웃(PLAY_REVIEW_PASSWORD가 있을 때만 — 심사용 구직자 계정): 새로고침·앱 다시 열기(저장 상태 복원) 뒤에도 로그인 유지, 로그아웃 뒤 로그인 유도.
//  3) 화면 조각 불러오기 실패 → 오류 안내·다시 시도. 네트워크 끊김·재연결: 끊긴 채 안 열어 본 화면으로 이동 → 빈 화면 대신 안내(오류 경계), 끊긴 채 주소로 열기 → 오프라인 안내(HTTP 200, TWA 품질 기준), 연결되면 자동 복구.
//  4) 전화·Zalo·지도 링크 형식, 외부 링크는 새 창(앱을 떠나도 뒤로 가기 가능).
// 읽기 전용(공개 화면 + 심사용 계정 로그인 후 로그아웃). 공고·데이터를 만들지 않는다. 비밀번호는 출력하지 않는다.
// 실제 기기(전화 앱 연결·Zalo 앱·지도 앱·주소창 없는 전체화면·하드웨어 뒤로 가기)는 이 검사로 못 본다 — #1031 실기기 목록.
// 사용: BASE_URL=https://www.viecganban.vn [PLAY_REVIEW_PASSWORD=...] node scripts/ops/app-resilience-check.mjs
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { appStructureProblems, collectSnapshot } from './app-structure.mjs'

export const FIRST_PAINT_BUDGET_MS = 8000   // CI 러너 기준 느슨한 상한(실제 기기 체감 속도는 실기기에서)
export const TAB_SWITCH_BUDGET_MS = 4000

/** 연락 링크 형식: tel은 숫자(+ 허용)만, Zalo는 zalo.me, 지도는 Google 지도 — 외부 링크는 새 창 + noopener. */
export function contactLinkProblems(links) {
  const p = []
  for (const l of links) {
    if (l.kind === 'tel' && !/^tel:\+?\d{8,15}$/.test(l.href)) p.push(`전화 링크 형식 이상: ${l.href}`)
    if (l.kind === 'zalo' && !/^https:\/\/zalo\.me\/\+?\d{8,15}$/.test(l.href)) p.push(`Zalo 링크 형식 이상: ${l.href}`)
    if (l.kind === 'map' && !/^https:\/\/(www\.)?google\.com\/maps\//.test(l.href)) p.push(`지도 링크 형식 이상: ${l.href}`)
    if ((l.kind === 'zalo' || l.kind === 'map') && !(l.target === '_blank' && /noopener/.test(l.rel || ''))) p.push(`${l.kind} 링크가 새 창(noopener)이 아님`)
  }
  return p
}

async function main() {
  const base = (process.env.BASE_URL || 'https://www.viecganban.vn').replace(/\/$/, '')
  const password = process.env.PLAY_REVIEW_PASSWORD || ''
  const outDir = process.env.OUT_DIR || 'app-resilience'
  mkdirSync(outDir, { recursive: true })
  const src = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8')
  const SUPABASE_URL = src.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0]
  const ANON = src.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]
  const results = []
  const rec = (area, name, ok, detail = '') => { results.push({ area, name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}: [${area}] ${name}${detail ? ' — ' + detail : ''}`) }
  const mobile = { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'vi-VN' }
  const tabbar = (page) => page.locator('[data-testid="app-tabbar"]').first()
  const browser = await chromium.launch()
  try {
    // ── 1) 속도·화면·오류·빈 화면 ──
    {
      const ctx = await browser.newContext(mobile)
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e.message || e)))
      const screens = [['/app/', '홈'], ['/app/ban-do', '지도'], ['/app/danh-sach/moi-nhat', '목록'], ['/app/thuong-hieu', '브랜드'], ['/app/cong-dong', '커뮤니티'], ['/app/menu', '메뉴'], ['/app/tim-kiem', '검색']]
      for (const [path, label] of screens) {
        const t0 = Date.now()
        const res = await page.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 60000 })
        const shown = await tabbar(page).waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false)
        const ms = Date.now() - t0
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
        await page.waitForTimeout(1200)
        const probs = appStructureProblems(await page.evaluate(collectSnapshot), {})
        const ok = !!res && res.status() < 400 && shown && ms <= FIRST_PAINT_BUDGET_MS && probs.length === 0
        rec('속도·빈 화면', `${label} ${path}`, ok, `첫 표시 ${ms}ms${probs.length ? ' · ' + probs.join(' / ') : ''}${!shown ? ' · 탭바 안 뜸' : ''}`)
      }
      // 탭 전환(앱 안 이동 = 새로 열지 않음) + 뒤로 가기
      await page.goto(base + '/app/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
      for (const label of ['Bản đồ', 'Cộng đồng', 'Cá nhân', 'Trang chủ']) {
        const t0 = Date.now()
        await page.locator('.app-tabbar a', { hasText: label }).first().click()
        const active = await page.locator('.app-tab--active', { hasText: label }).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false)
        await page.waitForTimeout(400)
        const probs = appStructureProblems(await page.evaluate(collectSnapshot), {})
        const ms = Date.now() - t0
        rec('화면 전환', `탭 ${label}`, active && ms <= TAB_SWITCH_BUDGET_MS + 3000 && probs.length === 0, `${ms}ms${probs.length ? ' · ' + probs.join(' / ') : ''}`)
      }
      await page.goBack(); await page.waitForTimeout(500)
      rec('뒤로 가기', '탭 이동 뒤 뒤로 가기 → 앞 화면(앱 유지, 빈 화면 아님)', /\/app\//.test(page.url()) && await tabbar(page).isVisible(), page.url().replace(base, ''))
      rec('오류', '페이지 스크립트 오류 없음', errors.length === 0, errors[0]?.slice(0, 160) ?? '')
      await ctx.close()
    }

    // ── 4) 전화·Zalo·지도 링크 + 상세 뒤로 가기 ──
    if (SUPABASE_URL && ANON) {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/local_jobs?select=id&active=eq.true&admin_hidden=eq.false&order=id.desc&limit=12`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } })
      const ids = r.ok ? (await r.json()).map((j) => j.id) : []
      const ctx = await browser.newContext(mobile)
      const page = await ctx.newPage()
      const seen = { tel: false, zalo: false, map: false }
      let backChecked = false
      for (const id of ids) {
        if (seen.tel && seen.zalo && seen.map && backChecked) break
        await page.goto(base + '/app/', { waitUntil: 'domcontentloaded', timeout: 60000 })
        await tabbar(page).waitFor({ state: 'visible', timeout: 30000 }).catch(() => {})
        await page.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate')) }, `/app/viec-lam/sb-${id}`)
        await page.locator('.app-actionbar, [data-testid="app-detail"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {})
        await page.waitForTimeout(1500)
        const links = await page.$$eval('a[href^="tel:"], a[href*="zalo.me"], a[href*="google.com/maps"]', (as) => as.map((a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') })))
        const typed = links.map((l) => ({ ...l, kind: l.href.startsWith('tel:') ? 'tel' : /zalo\.me/.test(l.href) ? 'zalo' : 'map' }))
        for (const l of typed) seen[l.kind] = true
        // 연락 버튼은 번호 없이 그려지고 누를 때만 받는다(대표 2026-12-22, 누른 뒤 동작은 public-contact-e2e) — 종류만 센다
        for (const k of await page.$$eval('a[data-contact]', (as) => as.map((a) => a.getAttribute('data-contact')))) seen[k === 'phone' ? 'tel' : 'zalo'] = true
        const probs = contactLinkProblems(typed)
        if (typed.length) rec('전화·Zalo·지도', `sb-${id} 링크 ${typed.map((l) => l.kind).join('/')}`, probs.length === 0, probs.join(' / '))
        if (!backChecked) {
          await page.goBack(); await page.waitForTimeout(600)
          backChecked = true
          rec('뒤로 가기', '공고 상세 → 뒤로 가기 → 앱 화면 유지', /\/app\/?$/.test(new URL(page.url()).pathname) && await tabbar(page).isVisible(), page.url().replace(base, ''))
        }
      }
      rec('전화·Zalo·지도', `공개 공고 ${ids.length}건 중 링크 종류 확인: 전화 ${seen.tel ? 'O' : 'X'} · Zalo ${seen.zalo ? 'O' : 'X'} · 지도 ${seen.map ? 'O' : 'X'}`, seen.tel && seen.map, seen.zalo ? '' : 'Zalo 링크가 있는 공고가 표본에 없음(형식 시험은 단위 시험)')
      await ctx.close()
    } else rec('전화·Zalo·지도', '공개 공고 조회', false, 'Supabase 주소·키를 읽지 못함')

    // ── 3-0) 화면 조각 불러오기 실패(예: 새 배포 직후·불안정한 망) → 빈 화면 대신 안내 + 다시 시도 ──
    {
      const ctx = await browser.newContext({ ...mobile, serviceWorkers: 'block' })
      const page = await ctx.newPage()
      await page.goto(base + '/app/', { waitUntil: 'networkidle', timeout: 60000 })
      await tabbar(page).waitFor({ state: 'visible', timeout: 30000 })
      await page.evaluate(() => sessionStorage.setItem('vgb:stale-build-reload', String(Date.now())))   // 첫 실패의 자동 새로고침(기존 복구)은 이미 쓴 상태 = 두 번째 실패
      let block = true
      await ctx.route(/\/assets\/.*\.js/, (r) => (block ? r.abort() : r.continue()))
      await page.locator('.app-tabbar a', { hasText: 'Cộng đồng' }).first().click()
      const shown = await page.locator('[data-testid="app-error"]').waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false)
      rec('오류 경계', '화면 코드 조각을 못 받음 → 빈 화면 대신 안내 + 다시 시도 버튼', shown)
      block = false
      if (shown) await page.getByRole('button', { name: 'Thử lại' }).click()
      const back = await tabbar(page).waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false)
      rec('오류 경계', '다시 시도 → 정상 화면 복구', shown && back)
      await ctx.close()
    }

    // ── 3) 네트워크 끊김·재연결 ──
    {
      const ctx = await browser.newContext({ ...mobile, serviceWorkers: 'allow' })
      const page = await ctx.newPage()
      await page.goto(base + '/app/', { waitUntil: 'networkidle', timeout: 60000 })
      await tabbar(page).waitFor({ state: 'visible', timeout: 30000 })
      const swReady = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => !!r.active)).catch(() => false)
      rec('오프라인', '서비스 워커 준비(앱 입구에서 등록)', swReady)
      await page.reload({ waitUntil: 'networkidle' })   // 이제 서비스 워커가 이 화면을 관리
      await ctx.setOffline(true)
      // (a) 끊긴 채 안 열어 본 화면으로 앱 안 이동 → 빈 화면이 아니라 안내
      await page.locator('.app-tabbar a', { hasText: 'Cộng đồng' }).first().click()
      const guarded = await page.locator('[data-testid="app-error"]').waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false)
      const offlineText = /Không có kết nối mạng/.test(await page.locator('body').innerText().catch(() => ''))   // 오류 경계 안내 또는 오프라인 안내 화면(새로 열림)
      rec('오프라인', '끊긴 채 안 열어 본 화면으로 이동 → 안내 표시(빈 화면 아님)', guarded || offlineText, guarded ? '앱 오류 안내(다시 시도 버튼)' : offlineText ? '오프라인 안내 화면' : '안내 없음')
      await page.screenshot({ path: `${outDir}/offline-in-app.png` })
      // (b) 끊긴 채 주소로 열기 → 오프라인 안내 화면(HTTP 200)
      const res = await page.goto(base + '/app/ban-do', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => ({ error: String(e.message || e) }))
      const status = res && 'status' in res ? res.status() : 0
      const text = await page.locator('body').innerText().catch(() => '')
      rec('오프라인', '끊긴 채 주소로 열기 → 오프라인 안내 화면 HTTP 200(TWA 품질 기준)', status === 200 && /Không có kết nối mạng/.test(text), `HTTP ${status}${res?.error ? ' ' + res.error.slice(0, 80) : ''}`)
      await page.screenshot({ path: `${outDir}/offline-page.png` })
      // (c) 연결 복구 → 자동으로 정상 화면
      await ctx.setOffline(false)
      const recovered = await tabbar(page).waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false)
      const probs = recovered ? appStructureProblems(await page.evaluate(collectSnapshot), {}) : ['탭바 없음']
      const where = recovered ? '' : ` · 주소 ${page.url().replace(base, '')} · 화면 글자 "${(await page.locator('body').innerText().catch(() => '')).slice(0, 60).replace(/\n/g, ' ')}"`
      rec('오프라인', '연결 복구 → 자동으로 정상 화면(수동 조작 없음)', recovered && probs.length === 0, probs.join(' / ') + where)
      if (!recovered) await page.screenshot({ path: `${outDir}/offline-recover-fail.png` })
      await ctx.close()
    }

    // ── 2) 로그인 유지·로그아웃(심사용 구직자 계정) ──
    if (password) {
      const email = 'vgb-review-seeker@example.invalid'
      const ctx = await browser.newContext(mobile)
      const page = await ctx.newPage()
      const loggedIn = (p) => p.locator('[data-testid="app-me-card"]').first().waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false)
      await page.goto(base + '/app/dang-nhap', { waitUntil: 'domcontentloaded' })
      await page.locator('input[type="email"]').fill(email)
      await page.locator('input[type="password"]').fill(password)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL((u) => !u.pathname.startsWith('/app/dang-nhap'), { timeout: 30000 })
      await page.goto(base + '/app/ho-so', { waitUntil: 'networkidle' })
      rec('로그인', '로그인 → 내 정보 화면', await loggedIn(page))
      await page.reload({ waitUntil: 'networkidle' })
      rec('로그인', '새로고침 뒤에도 로그인 유지', await loggedIn(page))
      const state = await ctx.storageState()
      const ctx2 = await browser.newContext({ ...mobile, storageState: state })   // 앱을 완전히 끄고 다시 연 것과 같은 저장 상태
      const page2 = await ctx2.newPage()
      await page2.goto(base + '/app/ho-so', { waitUntil: 'networkidle' })
      rec('로그인', '앱 다시 열기(저장 상태 복원) 뒤에도 자동 로그인', await loggedIn(page2))
      await page2.getByRole('button', { name: 'Đăng xuất' }).click()
      await page2.waitForURL((u) => u.pathname === '/app/' || u.pathname === '/app', { timeout: 15000 }).catch(() => {})
      await page2.goto(base + '/app/ho-so', { waitUntil: 'networkidle' })
      const guest = await page2.locator('.app-menu__login').first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false)
      rec('로그인', '로그아웃 → 로그인 유도 화면(내 정보 숨김)', guest && !(await page2.locator('[data-testid="app-me-card"]').count()))
      await page2.reload({ waitUntil: 'networkidle' })
      rec('로그인', '로그아웃 뒤 새로고침해도 로그아웃 유지', await page2.locator('.app-menu__login').first().isVisible())
      await ctx2.close(); await ctx.close()
    } else rec('로그인', '로그인 유지·로그아웃', true, 'PLAY_REVIEW_PASSWORD 없음 — 이 실행에서는 건너뜀(운영 점검 실행 때 수행)')
  } finally { await browser.close() }

  const failed = results.filter((r) => !r.ok)
  writeFileSync(`${outDir}/result.json`, JSON.stringify({ base, checkedAt: new Date().toISOString(), results }, null, 2))
  console.log(`앱 출시 전 점검: ${results.length - failed.length}/${results.length} 통과${failed.length ? ' — 실패: ' + failed.map((f) => f.name).join(' · ') : ''}`)
  if (failed.length) process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.log('FAILED:', e?.message || e); process.exit(1) })
}
