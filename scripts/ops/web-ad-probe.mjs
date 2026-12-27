// 앱(/app/)에서 웹 화면으로 나가는 링크가 광고 없이 열리는지, 일반 웹 방문의 광고는 그대로인지 실제 화면에서 관찰한다
// (#1031 11, 대표 2026-12-04 B안). Google Play '광고 포함: 아니요'·데이터 보안 신고의 근거다. 관찰만 하며 값을 바꾸지 않는다(열쇠·로그인 없음, 공개 화면).
// 광고 판정 = ① 광고 서버 요청(googlesyndication·doubleclick·googleads·adservice·adtrafficquality·pagead) ② AdSense 스크립트 태그 ③ 광고 칸(ins.adsbygoogle)
// ④ 광고 iframe ⑤ 직접 만든 광고 칸(.ad-slot) ⑥ 광고 쿠키(__gads·__gpi·IDE). 앱 링크로 연 화면은 ①~⑥이 모두 0이어야 하고(요청은 '보내려는 시도'까지 센다),
// 앱 링크 없이 연 일반 웹 화면은 광고 스크립트를 그대로 불러와야 한다(대조군 — 로컬 시험에서는 광고 서버 요청을 막고 시도만 센다).
// 사용: BASE_URL=https://www.viecganban.vn node scripts/ops/web-ad-probe.mjs  (BLOCK_ADS=1이면 광고 서버 연결을 끊고 시도만 센다 — 로컬·PR 용)
import { chromium } from 'playwright'
import { writeFileSync, mkdirSync } from 'node:fs'

export const AD_HOSTS = /(googlesyndication|doubleclick|googleadservices|adservice\.google|adtrafficquality|pagead2)/i
export const AD_SELECTORS = {
  scripts: 'script[src*="adsbygoogle.js"]',
  slots: 'ins.adsbygoogle',
  iframes: 'iframe[src*="googlesyndication"], iframe[src*="doubleclick"], iframe[id^="aswift"], iframe[id^="google_ads_iframe"]',
  houseSlots: '.ad-slot',
}
const AD_COOKIES = /^(__gads|__gpi|__eoi|IDE|test_cookie|DSID|ar_debug)$/

/** 한 화면의 관찰값 → 광고 흔적 수(요청·스크립트·칸·iframe·직접 광고 칸·쿠키 합). */
export const adTraces = (r) => r.requests + r.scripts + r.slots + r.iframes + r.houseSlots + r.cookies

/** 앱 링크로 연 화면(app)과 일반 방문 대조군(control) 요약. */
export function summarize(rows) {
  const app = rows.filter((r) => r.mode === 'app')
  const control = rows.filter((r) => r.mode === 'control')
  return {
    appChecked: app.length,
    appWithAds: app.filter((r) => adTraces(r) > 0).map((r) => r.path),
    controlChecked: control.length,
    controlWithoutAds: control.filter((r) => r.scripts + r.requests === 0).map((r) => r.path),   // 대조군은 광고 스크립트가 있어야 정상
  }
}

async function main() {
  const base = (process.env.BASE_URL || 'https://www.viecganban.vn').replace(/\/$/, '')
  const block = process.env.BLOCK_ADS === '1'
  const outDir = process.env.SCREENSHOT_DIR || 'web-ad-probe'
  mkdirSync(outDir, { recursive: true })
  const browser = await chromium.launch()
  const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  const rows = []

  async function newPage() {
    const ctx = await browser.newContext(mobile)
    const page = await ctx.newPage()
    const state = { requests: 0 }
    if (block) await ctx.route(AD_HOSTS, (route) => { state.requests += 1; return route.abort() })   // 연결을 끊되 '보내려는 시도'를 센다
    else page.on('request', (req) => { if (AD_HOSTS.test(req.url())) state.requests += 1 })
    return { ctx, page, state }
  }
  async function observe(page, state, path, mode) {
    await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
    await page.waitForTimeout(7000)   // 자동 광고가 붙을 시간
    const count = (sel) => page.locator(sel).count()
    const cookies = (await page.context().cookies()).filter((c) => AD_COOKIES.test(c.name)).length
    const row = { path, mode, requests: state.requests, scripts: await count(AD_SELECTORS.scripts), slots: await count(AD_SELECTORS.slots), iframes: await count(AD_SELECTORS.iframes), houseSlots: await count(AD_SELECTORS.houseSlots), cookies }
    rows.push(row)
    console.log(`${mode === 'app' ? '앱 링크' : '대조군'} ${path} → 광고 요청 ${row.requests} · 스크립트 ${row.scripts} · 광고 칸 ${row.slots} · iframe ${row.iframes} · 자체 광고 칸 ${row.houseSlots} · 광고 쿠키 ${row.cookies}`)
    await page.screenshot({ path: `${outDir}/${mode}_${path.replace(/[^a-z0-9]+/gi, '_') || 'root'}.png` })
  }

  try {
    // ① 앱 화면에서 실제 링크를 모은다(메뉴·홈·로그인) — 앱 안에서 웹으로 나가는 <a>만(앱 경로·tel·외부 주소 제외)
    const { ctx: c0, page: p0, state: s0 } = await newPage()
    const links = new Set()
    for (const appPath of ['/app/', '/app/menu', '/app/dang-nhap', '/app/danh-sach/phu-hop']) {
      await p0.goto(base + appPath, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await p0.waitForTimeout(2500)
      for (const h of await p0.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href')))) if (!h.startsWith('/app')) links.add(h)
      await observe(p0, s0, appPath, 'app')   // 앱 입구 자체도 광고 0이어야 함
    }
    await c0.close()
    const webLinks = [...links]
    console.log(`앱에서 웹으로 나가는 링크 ${webLinks.length}개:`, webLinks.join(' '))
    if (webLinks.length < 6) { console.log('FAILED: 앱의 웹 링크를 충분히 찾지 못함(예상 6개 이상 — 한국 일자리는 새 한국 사이트 외부 링크로 이동)'); process.exitCode = 1 }
    if (webLinks.some((h) => !/[?&]src=app(&|$)/.test(h))) { console.log('FAILED: src=app이 없는 앱→웹 링크가 있음: ' + webLinks.filter((h) => !/[?&]src=app(&|$)/.test(h)).join(' ')); process.exitCode = 1 }

    // ② 앱 링크로 연 웹 화면: 각 링크를 새 방문으로 열어 광고 흔적 0 확인
    for (const h of webLinks) {
      const { ctx, page, state } = await newPage()
      await page.goto(base + h, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await observe(page, state, h.split('?')[0], 'app')
      await ctx.close()
    }
    // ③ 같은 탭에서 이어서 웹 안을 돌아다녀도(주소에 src 없음) 광고가 생기지 않는다 — 앱 웹 링크 → 웹 홈
    {
      const { ctx, page, state } = await newPage()
      await page.goto(base + (webLinks.find((h) => h.startsWith('/tinh-luong')) ?? webLinks[0]), { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.waitForTimeout(3000)
      await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
      await observe(page, state, '/ (같은 탭에서 웹 홈 이동)', 'app')
      await ctx.close()
    }
    // ④ 대조군: 앱 링크 없이 연 일반 웹 방문은 광고 스크립트를 그대로 불러온다
    for (const p of ['/dieu-khoan', '/viec-han-quoc', '/']) {
      const { ctx, page, state } = await newPage()
      await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await observe(page, state, p, 'control')
      await ctx.close()
    }
  } finally { await browser.close() }

  const sum = summarize(rows)
  writeFileSync(`${outDir}/result.json`, JSON.stringify({ base, block, checkedAt: new Date().toISOString(), rows, summary: sum }, null, 2))
  console.log(`앱 링크로 연 화면 ${sum.appChecked}곳 중 광고 흔적 있는 곳: ${sum.appWithAds.length ? sum.appWithAds.join(' ') : '없음'}`)
  console.log(`일반 웹 방문(대조군) ${sum.controlChecked}곳 중 광고 스크립트가 없는 곳: ${sum.controlWithoutAds.length ? sum.controlWithoutAds.join(' ') : '없음(정상 — 일반 웹 광고 유지)'}`)
  if (sum.appWithAds.length) { console.log('FAILED: 앱 링크로 연 화면에 광고 흔적'); process.exitCode = 1 }
  if (sum.controlWithoutAds.length) { console.log('FAILED: 일반 웹 방문에서 광고 스크립트가 사라짐(기존 웹 광고 유지 위반)'); process.exitCode = 1 }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.log('FAILED:', e?.message || e); process.exit(1) })
}
