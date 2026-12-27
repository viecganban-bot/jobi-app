// V3 확정 시안(docs/design/app-v3.html)과 실제 운영 앱(/app) 화면의 글자 대조(#1031 02, 대표 2026-12-04 "자동 대조 및 미확인 항목 검증").
// 하는 일: 시안 화면(d1~d13)을 브라우저로 열어 화면 틀 글자(하단 탭·머리글·구역 제목·칩·메뉴 항목·버튼·단계 이름·입력 칸 이름)를 뽑고, 같은 화면에 해당하는 운영 앱 경로를 휴대폰 폭으로 열어
//         화면에 보이는 글자(본문·placeholder·aria-label·선택지)에 그 글자가 있는지 센다. 공고·회사·급여 같은 예시 데이터는 화면 틀 선택자 밖이라 뽑지 않는다.
// 하지 않는 일: 모양(색·간격·그림)이 같은지는 판정하지 않는다 — 시각적 일치는 대표가 Preview·실기기에서 확인한다(CLAUDE.md 「앱 디자인 변경과 완료 판정」). 이 대조는 '시안에 있는 글자 틀이 운영 화면에 빠졌는가'만 잡는다.
// 로그인이 필요한 화면(마이·CV·기업·등록)은 PLAY_REVIEW_PASSWORD(심사용 계정)가 있을 때만 대조하고 없으면 '미확인'으로 센다. 읽기 전용: 값을 저장·제출하지 않는다.
// 사용: BASE_URL=https://www.viecganban.vn [PLAY_REVIEW_PASSWORD=...] node scripts/ops/app-v3-compare.mjs
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const CHROME = '.tb *, .hd2 *, .sec h3, .sec h4, .sec .t, .chip, .tabs2 *, .grp *, .opt, .mi, .mg, .quick *, .btns *, .stl, .fld label, .fld .l, .stp *, .stat *, .pill, .cta, .cat *, .prof .nm, .dash *, .menuhead *'
export const normalize = (s) => s.toLowerCase().replace(/[✓✔•·›‹▾▸▲▼→←×✕]/g, ' ').replace(/\s+/g, ' ').trim()
/** 시안 화면 틀 글자로 쓸 수 있는가: 2~40자, 글자 포함, 숫자가 글자보다 많지 않음(건수·금액·시각 같은 예시 값 제외). */
export function isLabelToken(t) {
  if (t.length < 2 || t.length > 40) return false
  if (!/[A-Za-zÀ-ỹ]/.test(t)) return false
  const digits = (t.match(/\d/g) ?? []).length
  return digits <= 1
}
/** 시안 글자 목록과 운영 화면 글자 모음 → 찾은 것·빠진 것. */
export function compareTokens(tokens, prodText) {
  const hay = normalize(prodText)
  const found = [], missing = []
  for (const t of tokens) (hay.includes(normalize(t)) ? found : missing).push(t)
  return { found, missing }
}

const SHEETS = [
  { id: 'd1', name: '메인 홈', routes: ['/app/'] },
  { id: 'd2', name: '검색', routes: ['/app/tim-kiem'] },
  { id: 'd3', name: '필터 시트', routes: ['/app/danh-sach/moi-nhat'], open: 'filter' },
  { id: 'd4', name: '공고 목록(급구)', routes: ['/app/danh-sach/tuyen-gap'] },
  { id: 'd5', name: '공고 상세', routes: ['detail'] },
  { id: 'd6', name: '지도', routes: ['/app/ban-do'] },
  { id: 'd7', name: '전체 메뉴', routes: ['/app/menu'] },
  { id: 'd8', name: '커뮤니티', routes: ['/app/cong-dong'] },
  { id: 'd9', name: '브랜드 채용관', routes: ['/app/thuong-hieu'] },
  { id: 'd10', name: '마이페이지·지원 내역', routes: ['/app/ho-so', '/app/ho-so/ung-tuyen'], login: 'seeker' },
  { id: 'd11', name: '이력서 작성', routes: ['/app/ho-so/cv'], login: 'seeker', steps: 'cv' },
  { id: 'd12', name: '기업 화면', routes: ['/app/biz', '/app/biz/quan-ly-tin', '/app/biz/doanh-nghiep'], login: 'employer' },
  { id: 'd13', name: '공고 등록 6단계', routes: ['/app/biz/dang-tin'], login: 'employer', steps: 'post' },
]

async function main() {
  const base = (process.env.BASE_URL || 'https://www.viecganban.vn').replace(/\/$/, '')
  const password = process.env.PLAY_REVIEW_PASSWORD || ''
  const outDir = process.env.OUT_DIR || 'app-v3-compare'
  mkdirSync(outDir, { recursive: true })
  const src = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8')
  const SUPABASE_URL = src.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0]
  const ANON = src.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]
  const job = SUPABASE_URL ? (await (await fetch(`${SUPABASE_URL}/rest/v1/local_jobs?select=id&active=eq.true&admin_hidden=eq.false&order=id.desc&limit=1`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } })).json())[0] : null
  const browser = await chromium.launch()
  const rows = []
  try {
    // 시안 글자 뽑기
    const v3 = await browser.newPage({ viewport: { width: 1400, height: 900 } })
    await v3.goto(new URL('../../docs/design/app-v3.html', import.meta.url).href)
    await v3.waitForTimeout(1500)
    const tokensOf = (id) => v3.evaluate(([sid, sel]) => {
      const out = new Set()
      for (const ph of document.querySelectorAll(`#${sid} .ph`)) {
        const cap = ph.closest('.col')?.querySelector('.cap')?.textContent || ''
        if (/^\s*(V2|참고)/.test(cap)) continue   // 시안 안의 V2(옛 원본)·알바몬 참고 화면은 확정 V3가 아니다
        for (const el of ph.querySelectorAll(sel)) if (el.children.length === 0) { const t = (el.textContent || '').replace(/\s+/g, ' ').trim(); if (t) out.add(t) }
      }
      return [...out]
    }, [id, CHROME])
    const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'vi-VN' }
    const pageText = (page) => page.evaluate(() => {
      const parts = [document.body.innerText]
      for (const el of document.querySelectorAll('[placeholder],[aria-label],[title]')) parts.push(el.getAttribute('placeholder') || '', el.getAttribute('aria-label') || '', el.getAttribute('title') || '')
      for (const o of document.querySelectorAll('option')) parts.push(o.textContent || '')
      return parts.join('\n')
    })
    const login = async (page, role) => {
      const email = role === 'employer' ? 'vgb-review-employer@example.invalid' : 'vgb-review-seeker@example.invalid'
      await page.goto(base + '/app/dang-nhap', { waitUntil: 'domcontentloaded' })
      await page.locator('input[type="email"]').fill(email)
      await page.locator('input[type="password"]').fill(password)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL((u) => !u.pathname.startsWith('/app/dang-nhap'), { timeout: 30000 })
    }
    for (const sh of SHEETS) {
      const tokens = (await tokensOf(sh.id)).filter(isLabelToken)
      if (sh.login && !password) { rows.push({ ...sh, status: '미확인', note: '로그인 화면 — PLAY_REVIEW_PASSWORD 없음', tokens: tokens.length, found: [], missing: [] }); console.log(`SKIP ${sh.id} ${sh.name}: 로그인 필요(미확인)`); continue }
      const ctx = await browser.newContext(mobile)
      const page = await ctx.newPage()
      let text = ''
      try {
        if (sh.login) await login(page, sh.login)
        for (const r of sh.routes) {
          const path = r === 'detail' ? (job ? `/app/viec-lam/sb-${job.id}` : null) : r
          if (!path) continue
          await page.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 60000 })
          await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
          await page.waitForTimeout(2000)
          text += '\n' + await pageText(page)
          if (sh.open === 'filter') {   // 필터 시트: 목록 위 칩 줄의 첫 칩(Khu vực · Bán kính)을 눌러 시트를 연 뒤 글자를 모은다(지역 시트 열기 단추 포함)
            await page.getByRole('button', { name: /Khu vực · Bán kính/ }).first().click().catch(() => {}); await page.waitForTimeout(1200); text += '\n' + await pageText(page)
            await page.getByRole('button', { name: /Thêm khu vực|Chọn khu vực/ }).first().click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(800); text += '\n' + await pageText(page)
          }
          if (sh.id === 'd2') {   // 검색: 결과 상태(칩 줄)까지 본다
            await page.locator('input[type="search"], input[type="text"], input:not([type])').first().fill('phục vụ').catch(() => {}); await page.keyboard.press('Enter'); await page.waitForTimeout(1500); text += '\n' + await pageText(page)
          }
          if (sh.id === 'd6') {   // 지도: 목록 시트를 끌어올린 상태(필터 칩은 시트 안)
            await page.getByRole('button', { name: /Xem danh sách/ }).first().click().catch(() => {}); await page.waitForTimeout(1200); text += '\n' + await pageText(page)
          }
          if (sh.id === 'd5') {   // 상세 탭(Điều kiện · Mô tả 등)을 모두 눌러 글자 수집
            for (const tab of await page.getByRole('tab').all()) { await tab.click().catch(() => {}); await page.waitForTimeout(400); text += '\n' + await pageText(page) }
          }
          if (sh.steps === 'cv') {   // CV 작성 마법사: 필수 칸을 채우고(저장하지 않음) 마지막 직전 단계까지 이동하며 글자 수집
            await page.getByLabel(/Họ và tên/).first().fill('V3 compare'); await page.getByLabel(/Số điện thoại/).first().fill('0912345678'); await page.getByLabel(/Thành phố/).first().fill('Bắc Ninh')
            for (let i = 0; i < 3; i++) { const ok = await page.locator('form button[type="submit"]').first().click({ timeout: 8000 }).then(() => true, () => false); if (!ok) { text += '\n' + await pageText(page); console.log(`NOTE d11 단계 ${i + 1}: 다음 버튼 없음 — 현재 화면 글자만 대조`); break } await page.waitForTimeout(500); text += '\n' + await pageText(page) }
          }
          if (sh.steps === 'post') {   // 등록 마법사: 단계별로 필수 칸을 채우며 6단계 글자 수집(제출하지 않음)
            const next = async (n) => { await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click(); await page.locator('[data-testid="app-wz-label"]', { hasText: 'Bước ' + n }).waitFor({ state: 'visible', timeout: 10000 }); text += '\n' + await pageText(page) }
            await page.locator('#app-pj-title').fill('V3 compare'); await page.getByLabel('Ngành nghề', { exact: true }).selectOption('am_thuc_do_uong'); await page.getByLabel('Chi tiết ngành nghề').selectOption('phuc_vu_ban'); await page.getByRole('button', { name: 'Chính thức', exact: true }).click(); await page.locator('#app-pj-hires').fill('1')
            await next(2); await page.locator('#app-pj-salary').fill('8000000')
            for (const [label, re] of [['Giờ bắt đầu', '^08'], ['Giờ kết thúc', '^17']]) { const sel = page.getByLabel(label); const v = await sel.evaluate((el, s) => { const r = new RegExp(s); const o = [...el.options].find((x) => r.test(x.value || x.text)); return o ? o.value || o.text : null }, re); if (v) await sel.selectOption(v) }
            await next(3); await page.locator('#app-pj-company').fill('V3 compare'); await page.getByLabel('Tỉnh / Thành phố').selectOption({ index: 1 }); await page.getByLabel('Phường / Xã').selectOption({ index: 1 }); await page.locator('#app-pj-street').fill('12 Nguyễn Văn Cừ')
            await next(4); await page.locator('#app-pj-deadline').fill(new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10))
            await next(5); await page.locator('#app-pj-phone').fill('0912345678')
            await next(6)
          }
        }
        const { found, missing } = compareTokens(tokens, text)
        rows.push({ ...sh, status: missing.length ? '빠진 글자 있음' : '일치', tokens: tokens.length, found, missing })
        console.log(`${missing.length ? 'DIFF' : 'PASS'} ${sh.id} ${sh.name}: 시안 틀 글자 ${tokens.length}개 중 운영에 ${found.length}개${missing.length ? ' · 빠진 것: ' + missing.join(' / ') : ''}`)
        await page.screenshot({ path: `${outDir}/${sh.id}.png` })
      } catch (e) {
        rows.push({ ...sh, status: '실행 오류', note: String(e.message || e).slice(0, 200), tokens: tokens.length, found: [], missing: [] })
        console.log(`ERROR ${sh.id} ${sh.name}: ${String(e.message || e).slice(0, 160)}`)
      } finally { await ctx.close() }
    }
  } finally { await browser.close() }
  writeFileSync(`${outDir}/result.json`, JSON.stringify({ base, checkedAt: new Date().toISOString(), rows }, null, 2))
  const total = rows.reduce((a, r) => a + r.tokens, 0), found = rows.reduce((a, r) => a + r.found.length, 0)
  console.log(`V3 글자 대조: 화면 ${rows.length}개 · 시안 틀 글자 ${total}개 중 운영 화면에 ${found}개 · 일치 ${rows.filter((r) => r.status === '일치').length} / 빠진 글자 있음 ${rows.filter((r) => r.status === '빠진 글자 있음').length} / 미확인 ${rows.filter((r) => r.status === '미확인').length} / 오류 ${rows.filter((r) => r.status === '실행 오류').length}`)
  // 빠진 글자가 있어도 실패 처리하지 않는다 — 시안에만 있는 예시 문구·미구현 항목을 사람이 가린다(보고용). 실행 오류만 실패.
  if (rows.some((r) => r.status === '실행 오류')) process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.log('FAILED:', e?.message || e); process.exit(1) })
}
