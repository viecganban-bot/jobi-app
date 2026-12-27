// Google Play 심사용 계정 2개(구직자·기업) 준비 + 로그인 검증 (#1031 11, 대표 2026-12-03).
// 기존 운영 E2E(scripts/ops/employer-seeker-e2e.mjs)와 같은 방식: Supabase 관리자 계정 생성 경로(auth.admin.createUser) + 실제 앱 화면 로그인 확인.
// 다른 점은 심사 기간 동안 남아 있어야 한다는 것뿐이라 이메일·표식을 일회용 시험 계정(vgb-e2e-*·e2e_marker)과 분리했다 → 그 정리 절차가 이 계정을 지우지 않는다.
// 비밀번호는 대표가 GitHub ops-keys 환경 비밀값 PLAY_REVIEW_PASSWORD로 넣는다(로그·산출물·PR에 출력하지 않음, 대표가 같은 값을 Play Console 앱 액세스에 입력).
// 공고를 만들거나 공개하지 않는다. 운영 DB 직접 SQL 없음(관리자 API + 공개 앱 화면만).
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'

export const REVIEW_ACCOUNTS = [
  { role: 'seeker', email: 'vgb-review-seeker@example.invalid', name: 'Play Review Seeker' },
  { role: 'employer', email: 'vgb-review-employer@example.invalid', name: 'Play Review Employer' },
]
export const MIN_PASSWORD_LENGTH = 12

export function passwordProblem(pw) {
  if (!pw) return 'PLAY_REVIEW_PASSWORD 비밀값 없음(ops-keys 환경에 대표가 먼저 입력)'
  if (pw.length < MIN_PASSWORD_LENGTH) return `PLAY_REVIEW_PASSWORD가 너무 짧음(${MIN_PASSWORD_LENGTH}자 이상)`
  return null
}

async function main() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PLAY_REVIEW_PASSWORD: password } = process.env
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.log('FAILED: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 비밀값 없음'); process.exit(1) }
  const pwProblem = passwordProblem(password)
  if (pwProblem) { console.log('FAILED:', pwProblem); process.exit(1) }
  const base = process.env.E2E_BASE_URL || 'https://www.viecganban.vn'
  const ANON = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8').match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]   // 사이트 번들에 이미 공개된 anon 키
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const pass = (m) => console.log('PASS:', m)

  async function findUser(email) {
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
      if (error) throw error
      const hit = data.users.find((u) => u.email === email)
      if (hit) return hit
      if (data.users.length < 200) return null
    }
    return null
  }

  const ready = []
  for (const a of REVIEW_ACCOUNTS) {
    const existing = await findUser(a.email)
    if (existing) {
      if (existing.app_metadata?.play_review !== true) throw Error(`${a.email}: 심사용 표식이 없는 기존 계정 — 건드리지 않음`)
      const { error } = await admin.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
      if (error) throw error
      ready.push({ ...a, id: existing.id, created: false })
    } else {
      const { data, error } = await admin.auth.admin.createUser({ email: a.email, password, email_confirm: true, user_metadata: { role: a.role, name: a.name }, app_metadata: { play_review: true } })
      if (error) throw error
      ready.push({ ...a, id: data.user.id, created: true })
    }
    pass(`${a.role} 심사용 계정 ${ready[ready.length - 1].created ? '생성' : '재사용(비밀번호만 입력값으로 갱신)'} — ${a.email}`)
  }

  // 가입 시 역할 메타데이터 → 기존 트리거가 account_roles를 채운다(E2E와 같은 확인)
  for (const u of ready) {
    const { data, error } = await admin.from('account_roles').select('role').eq('user_id', u.id)
    if (error) throw error
    if (data.length !== 1 || data[0].role !== u.role) throw Error(`${u.role}: DB 역할이 ${JSON.stringify(data)}`)
  }
  pass('DB 역할 확인: 기업=employer, 구직자=seeker')

  // 로그인 API
  for (const u of ready) {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password }) })
    const j = await r.json().catch(() => ({}))
    if (!j.access_token) throw Error(`${u.role}: 로그인 API 실패(HTTP ${r.status})`)
  }
  pass('로그인 API 2개 성공')

  // 실제 앱 화면(Play 앱이 여는 /app/ 와 같은 주소) 로그인
  const browser = await chromium.launch()
  try {
    const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    const tabCount = async (page) => Number(await page.locator('[data-testid="app-tabbar"]').first().getAttribute('data-tab-count', { timeout: 30000 }))
    for (const u of ready) {
      const ctx = await browser.newContext(mobile)
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(base + '/app/dang-nhap', { waitUntil: 'domcontentloaded' })
      await page.locator('input[type="email"]').fill(u.email)
      await page.locator('input[type="password"]').fill(password)
      await page.locator('button[type="submit"]').click()
      await page.waitForURL((url) => !url.pathname.startsWith('/app/dang-nhap'), { timeout: 30000 })
      if (u.role === 'employer') {
        await page.goto(base + '/app/biz', { waitUntil: 'networkidle', timeout: 60000 })
        if ((await tabCount(page)) !== 4) throw Error('기업 계정: 기업 탭이 4개가 아님')
        pass('앱 화면: 기업 심사용 계정 로그인 → /app/biz 기업 홈·탭 4개')
      } else {
        await page.goto(base + '/app/ho-so', { waitUntil: 'networkidle', timeout: 60000 })
        if ((await tabCount(page)) !== 5) throw Error('구직자 계정: 탭이 5개가 아님')
        pass('앱 화면: 구직자 심사용 계정 로그인 → /app/ho-so 프로필·탭 5개')
      }
      if (errors.length) throw Error(`${u.role}: 스크립트 오류 ${errors[0]}`)
      await ctx.close()
    }
  } finally { await browser.close() }
  console.log('REVIEW ACCOUNTS PASS: 심사용 구직자·기업 계정 준비 + 앱 화면 로그인 확인(공고 생성 없음)')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.log('FAILED:', e?.message || e); process.exit(1) })
}
