// Google Play 스토어 등록용 이미지 준비(#1031 11, 대표 2026-12-04): 실제 운영 앱 화면 캡처 + 1024×500 홍보 이미지.
//  - 스크린샷: 운영 앱(/app)의 공개 화면(로그인 불필요)을 휴대폰 크기(360×640 CSS, 3배 = 1080×1920, 9:16 JPEG)로 찍는다. Play 규격: 2~8장, 변 320~3840px, 비율 2:1 이내, JPEG 또는 24비트 PNG(알파 없음).
//    가짜 데이터·시안 화면은 쓰지 않는다 — 실제 공개 공고가 담긴 운영 화면만. 화면마다 기존 앱 구조 점검(app-structure.mjs)을 통과해야 저장한다(빈 값·깨진 그림·가로 넘침 제외).
//  - 홍보 이미지(feature graphic): 1024×500 JPEG. 로고(public/icons/icon-512.png)·앱 이름·한 줄 소개 + 방금 찍은 실제 홈 화면. 문구는 구현된 기능만(스토어 문구 초안과 같은 범위).
// 위치 권한은 주지 않는다(권한창 없음). 로그인·개인 데이터가 들어가는 화면은 찍지 않는다. 대표가 보고 고르는 후보이며 자동으로 Play에 올리지 않는다.
// 사용: BASE_URL=https://www.viecganban.vn OUT_DIR=play-store-assets node scripts/ops/play-store-assets.mjs
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { appStructureProblems, collectSnapshot } from './app-structure.mjs'

export const SHOT = { cssW: 360, cssH: 640, scale: 3 }   // 1080×1920
export const FEATURE = { w: 1024, h: 500 }
export const MIN_SHOTS = 2
export const MAX_SHOTS = 8

/** Play 스크린샷 규격: 변 320~3840px, 긴 변이 짧은 변의 2배 이내. */
export function shotSpecProblems(w, h) {
  const p = []
  if (Math.min(w, h) < 320 || Math.max(w, h) > 3840) p.push(`변 길이 ${w}×${h}가 320~3840px 밖`)
  if (Math.max(w, h) > 2 * Math.min(w, h)) p.push(`비율 ${w}×${h}가 2:1 초과`)
  return p
}

export function featureHtml({ logoB64, shotB64 }) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:${FEATURE.w}px;height:${FEATURE.h}px;overflow:hidden;font-family:Inter,"Noto Sans","DejaVu Sans","Segoe UI",Arial,sans-serif;background:linear-gradient(135deg,#e53935 0%,#c62828 60%,#b71c1c 100%);color:#fff;position:relative}
.logo{position:absolute;left:64px;top:70px;width:92px;height:92px;border-radius:22px;background:#fff;padding:10px;box-shadow:0 6px 18px rgba(0,0,0,.25)}
.logo img{width:100%;height:100%;object-fit:contain}
h1{position:absolute;left:64px;top:186px;font-size:60px;line-height:1.05;font-weight:800;letter-spacing:-.5px}
.tag{position:absolute;left:64px;top:268px;width:520px;font-size:28px;line-height:1.3;font-weight:500;opacity:.95}
.feats{position:absolute;left:64px;top:372px;width:520px;font-size:19px;line-height:1.5;opacity:.9}
.feats span{display:inline-block;margin-right:14px}
.feats span::before{content:"•";margin-right:6px}
.phone{position:absolute;right:86px;top:34px;width:236px;height:560px;border-radius:34px;background:#111;padding:9px;box-shadow:0 14px 34px rgba(0,0,0,.4)}
.phone .scr{width:100%;height:100%;border-radius:26px;overflow:hidden;background:#fff}
.phone .scr img{width:100%;height:auto;display:block}
</style></head><body>
<div class="logo"><img src="data:image/png;base64,${logoB64}" alt=""></div>
<h1>Việc gần tôi</h1>
<div class="tag">Tìm việc làm ngay gần nơi bạn sống và làm việc</div>
<div class="feats"><span>Bản đồ việc làm</span><span>Ứng tuyển nhanh</span><span>Nhắn tin với nhà tuyển dụng</span></div>
<div class="phone"><div class="scr"><img src="data:image/jpeg;base64,${shotB64}" alt=""></div></div>
</body></html>`
}

async function main() {
  const base = (process.env.BASE_URL || 'https://www.viecganban.vn').replace(/\/$/, '')
  const out = process.env.OUT_DIR || 'play-store-assets'
  mkdirSync(`${out}/screenshots`, { recursive: true })
  const src = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8')
  const SUPABASE_URL = src.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0]
  const ANON = src.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]
  const jobRes = await fetch(`${SUPABASE_URL}/rest/v1/local_jobs?select=id,title&active=eq.true&admin_hidden=eq.false&order=id.desc&limit=1`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } })
  if (!jobRes.ok) throw new Error(`공개 공고 조회 실패 HTTP ${jobRes.status}`)
  const job = (await jobRes.json())[0]
  if (!job) throw new Error('공개 공고가 없어 상세 화면을 찍을 수 없음(가짜 화면은 쓰지 않음)')

  const screens = [
    { file: '01-home', path: '/app/', note: '홈(추천·지도·바로가기)' },
    { file: '02-map', path: '/app/ban-do', note: '지도에서 보는 일자리', wait: 'canvas' },
    { file: '03-detail', path: `/app/viec-lam/sb-${job.id}`, note: '공고 상세(급여·근무시간·연락)' },
    { file: '04-list', path: '/app/danh-sach/moi-nhat', note: '최신 공고 목록' },
    { file: '05-brands', path: '/app/thuong-hieu', note: '브랜드 채용' },
    { file: '06-community', path: '/app/cong-dong', note: '커뮤니티' },
    { file: '07-menu', path: '/app/menu', note: '전체 메뉴' },
  ]
  const browser = await chromium.launch()
  const results = []
  let homeShot = null
  try {
    const ctx = await browser.newContext({ viewport: { width: SHOT.cssW, height: SHOT.cssH }, deviceScaleFactor: SHOT.scale, isMobile: true, hasTouch: true, locale: 'vi-VN' })
    for (const s of screens) {
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e.message || e)))
      const res = await page.goto(base + s.path, { waitUntil: 'domcontentloaded', timeout: 60000 })
      const problems = []
      if (!res || res.status() >= 400) problems.push(`HTTP ${res?.status() ?? 0}`)
      await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
      if (s.wait) await page.locator(s.wait).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => problems.push(`${s.wait} 없음`))
      await page.waitForTimeout(2500)
      const snap = await page.evaluate(collectSnapshot)
      problems.push(...appStructureProblems(snap, { tabbar: !/\/(viec-lam|thuong-hieu)\//.test(s.path) }).map((m) => '구조: ' + m))
      if (errors.length) problems.push('페이지 오류: ' + errors[0].slice(0, 200))
      const file = `${out}/screenshots/${s.file}.jpg`
      const buf = await page.screenshot({ path: file, type: 'jpeg', quality: 92 })
      const w = SHOT.cssW * SHOT.scale, h = SHOT.cssH * SHOT.scale
      problems.push(...shotSpecProblems(w, h))
      results.push({ file: `${s.file}.jpg`, path: s.path, note: s.note, width: w, height: h, bytes: statSync(file).size, ok: problems.length === 0, problems })
      if (s.file === '01-home' && problems.length === 0) homeShot = buf
      console.log(`${problems.length ? 'FAIL' : 'PASS'}: ${s.file} ${s.path} ${w}×${h} ${(statSync(file).size / 1024).toFixed(0)}KB${problems.length ? ' — ' + problems.join(' / ') : ''}`)
      await page.close()
    }
    // 홍보 이미지(실제 홈 화면이 정상으로 찍힌 경우에만 만든다)
    let feature = null
    if (homeShot) {
      const page = await browser.newPage({ viewport: { width: FEATURE.w, height: FEATURE.h }, deviceScaleFactor: 1 })
      const logoB64 = readFileSync(new URL('../../public/icons/icon-512.png', import.meta.url)).toString('base64')
      await page.setContent(featureHtml({ logoB64, shotB64: homeShot.toString('base64') }), { waitUntil: 'load' })
      const file = `${out}/feature-graphic-1024x500.jpg`
      await page.screenshot({ path: file, type: 'jpeg', quality: 95, clip: { x: 0, y: 0, width: FEATURE.w, height: FEATURE.h } })
      feature = { file: 'feature-graphic-1024x500.jpg', width: FEATURE.w, height: FEATURE.h, bytes: statSync(file).size }
      console.log(`PASS: 홍보 이미지 ${FEATURE.w}×${FEATURE.h} ${(feature.bytes / 1024).toFixed(0)}KB`)
      await page.close()
    } else console.log('FAIL: 홈 화면 캡처가 정상이 아니어서 홍보 이미지를 만들지 않음')
    await ctx.close()
    const good = results.filter((r) => r.ok).length
    writeFileSync(`${out}/manifest.json`, JSON.stringify({ base, takenAt: new Date().toISOString(), job: `sb-${job.id}`, screenshots: results, featureGraphic: feature, playLimits: { min: MIN_SHOTS, max: MAX_SHOTS } }, null, 2))
    console.log(`스크린샷 ${good}/${results.length}장 통과 · 홍보 이미지 ${feature ? '있음' : '없음'} (Play 2~8장)`)
    if (good < MIN_SHOTS || good > MAX_SHOTS || !feature) process.exitCode = 1
    if (results.some((r) => !r.ok)) process.exitCode = 1
  } finally { await browser.close() }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.log('FAILED:', e?.message || e); process.exit(1) })
}
