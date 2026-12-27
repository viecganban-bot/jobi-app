// 공개 응답 연락처 노출 검사(대표 2026-12-22): 페이지 소스(SSR)·공개 API·목록·지도·검색·상세의 모든 자료 응답에 번호가 없고, 버튼을 누른 뒤에만 한 건을 받는지.
// 운영: BASE_URL=https://viecganban.vn node scripts/ops/public-contact-check.mjs — 비로그인 읽기만(쓰기 없음). 번호는 출력하지 않는다.
// 격리 스택 시험(public-contact-e2e.mjs)이 같은 함수를 쓴다.
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'

const PHONE = /(?<![0-9.,\-/_a-zA-Z=%])(?:\+?84|0)[\s.\-–]?[35789](?:[\s.\-–]?[0-9]){8}(?![0-9])/
export const SUPA = 'edhuesdnuxlbcfephutq.supabase.co'
export const DENIED = ['employer_phone', 'contact_zalo', 'contact_name', 'description', 'description_html']
/** 글에 번호·시험용 비밀 글자가 있으면 어디인지(번호는 가려서). */
export function leak(text, secrets = []) {
  text = String(text).replace(/ (?:d|points|viewBox)="[^"]*"/g, '')   // 아이콘 그림 좌표는 번호가 아니다
  const digits = String(text).replace(/[\s.\-–]/g, '')
  for (const s of secrets) if (/^\d+$/.test(s) ? digits.includes(s) : String(text).includes(s)) return `시험 값(${s.replace(/\d/g, '#')})`
  const m = PHONE.exec(String(text))
  return m ? '번호 모양: ' + String(text).slice(Math.max(0, m.index - 40), m.index).replace(/\d/g, '#') + '…' : ''
}

/** 화면을 실제로 열어 자료 응답을 모두 읽는다. opened = 화면마다의 결과, click = 누른 뒤 동작. */
export async function browse(browser, { base, jobId, secrets = [], prepare = async () => {} }) {
  const out = []
  for (const [name, path, width] of [['메인·목록·지도(PC)', '/', 1366], ['메인·목록·지도(휴대폰)', '/', 390], ['검색', '/viec-lam/tim-kiem', 1366], ['지역별', '/viec-lam/khu-vuc', 1366], ['상세(PC)', `/viec-lam/sb-${jobId}`, 1366], ['상세(휴대폰)', `/viec-lam/sb-${jobId}`, 390],
    ['앱 메인', '/app/', 390], ['앱 검색', '/app/tim-kiem', 390], ['앱 지도', '/app/ban-do', 390], ['앱 상세', `/app/viec-lam/sb-${jobId}`, 390]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390, permissions: [], serviceWorkers: 'block' })
    await prepare(context)
    const page = await context.newPage()
    const seen = [], jobs = []
    page.on('response', (r) => { const u = new URL(r.url()); if (u.host === SUPA || (u.host === new URL(base).host && (/^\/api\//.test(u.pathname) || r.request().resourceType() === 'document'))) jobs.push(r.text().then((t) => seen.push([u.pathname, t]), () => {})) })
    await page.goto(base + path, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {})
    await page.waitForTimeout(1500); await Promise.all(jobs)
    const bad = seen.map(([p, t]) => [p, leak(t, secrets)]).filter(([, l]) => l)
    const html = leak(await page.content(), secrets)
    if (html) bad.push(['화면 HTML', html])
    if (seen.some(([p]) => /public_job_contact/.test(p))) bad.push(['public_job_contact', '누르기 전에 부름'])
    out.push({ name, pass: bad.length === 0 && seen.length > 0, note: bad.map((b) => b.join(' ')).join(' / ') || `자료 응답 ${seen.length}개` })
    // 누른 뒤에만: 상세 화면의 버튼
    if (/상세/.test(name)) for (const kind of ['phone', 'zalo']) {
      const button = page.locator(`a[data-contact="${kind}"]:visible`).first()
      if (!await button.count()) { out.push({ name: `${name} ${kind} 버튼`, pass: kind === 'phone' ? null : false, note: '버튼 없음' }); continue }
      const before = await button.getAttribute('href')
      const cdp = await context.newCDPSession(page); await cdp.send('Page.enable')
      let went = ''
      cdp.on('Page.frameRequestedNavigation', (e) => { if (/^tel:/.test(e.url)) went = e.url })
      context.on('request', (r) => { if (/^https:\/\/zalo\.me\//.test(r.url())) went = r.url() })
      const [res] = await Promise.all([page.waitForResponse((r) => /rpc\/public_job_contact/.test(r.url()), { timeout: 20_000 }).catch(() => null), button.click()])
      const value = res ? String(await res.json().catch(() => '') ?? '').replace(/\D/g, '') : ''
      for (let i = 0; i < 30 && !went; i++) await page.waitForTimeout(200)
      const after = leak(await page.content(), secrets)
      out.push({ name: `${name} ${kind} 버튼`, pass: before === '#' && value.length >= 9 && went.replace(/\D/g, '').endsWith(value.slice(-9)) && !after, note: `누르기 전 링크 ${before} · 누른 뒤 한 건 받음 ${value.length >= 9 ? 'O' : 'X'} · ${went ? went.split(':')[0] : '이동 없음'}${after ? ' · 누른 뒤 화면에 번호 남음' : ''}` })
      await cdp.detach().catch(() => {})
    }
    await context.close()
  }
  return out
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.env.BASE_URL || 'https://viecganban.vn'
  const { readFileSync } = await import('node:fs')
  const key = /'(eyJ[^']+)'/.exec(readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8'))[1]   // 웹 코드에 공개된 비로그인 열쇠
  const api = (path, body) => fetch(`https://${SUPA}/rest/v1/${path}`, { method: body ? 'POST' : 'GET', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  const results = []
  const rec = (name, pass, note = '') => { results.push(pass); console.log(`${pass === null ? 'SKIP' : pass ? 'PASS' : 'FAIL'} ${name}${note ? ' — ' + note : ''}`) }
  for (const col of DENIED) { const r = await api(`local_jobs?select=${col}&limit=1`); rec(`공개 API: ${col} 직접 조회 거절`, r.status === 401 || r.status === 403, `status ${r.status}`) }
  const p = await api('job_translations?select=pairs&limit=1'); rec('공개 API: 번역 짝 직접 조회 거절', p.status === 401 || p.status === 403, `status ${p.status}`)
  const ids = (await (await api('local_jobs?select=id&active=eq.true&admin_hidden=eq.false&order=id.desc')).json()).map((j) => j.id)
  const texts = await (await api('rpc/public_job_texts', { p_ids: ids })).json()
  rec(`공개 글 ${ids.length}건에 번호 없음`, ids.length > 0 && texts.length === ids.length && !leak(JSON.stringify(texts)), leak(JSON.stringify(texts)))
  let bad = 0; for (const id of ids) { const r = await fetch(`${base}/viec-lam/sb-${id}`); if (!r.ok || leak(await r.text())) bad++ }
  rec(`상세 페이지 소스 ${ids.length}건에 번호 없음`, ids.length > 0 && bad === 0, bad ? `${bad}건` : '')
  const sample = texts.find((t) => t.has_phone)?.id
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] } : {})
  try { for (const r of await browse(browser, { base, jobId: sample, prepare: (c) => c.route(/^https:\/\/zalo\.me\//, (x) => x.abort()) })) rec(r.name, r.pass, r.note) } finally { await browser.close() }
  if (results.includes(false)) process.exitCode = 1
}
