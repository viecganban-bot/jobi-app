// 브랜드 공식 사이트 확인(Lee 2026-12-04, 설계 docs/design/brand-hall-expansion.md §4) — 기존 `brand-logo.yml`의 discover와 같은 방식(공식 사이트를 직접 받아 봄)을 후보 목록 전체에 적용한다.
// 하는 일: data/brand-candidates.json의 후보(status=candidate) 중 업종·slug로 고른 것마다 공식 도메인 후보를 받아 ① 응답·최종 주소 ② 페이지 제목에 브랜드 이름이 있는지 ③ 매장·지점 목록 링크 ④ 그 목록 안의 주소 개수(대략)를 기록한다.
// 한 사이트가 안 열려도(접속 실패·차단·시간 초과) 그 줄만 '미확인'으로 적고 다음으로 넘어간다 — 전체를 멈추지 않는다. DB·운영 접속 없음, 데이터 파일은 바꾸지 않는다(결과는 로그·요약으로만, 등록 판단은 작업자가 증거를 보고 함).
// --render: HTML에 주소가 없는(JS로 그리는) 매장 목록은 브라우저(playwright, 없으면 건너뜀)로 열어 화면 글자에서 다시 센다.
// 사용: node scripts/ops/brand-verify.mjs [--industry cafe|all] [--slugs a,b] [--render] [--out 파일.json]
import { readFileSync, writeFileSync } from 'node:fs'
import { normalizeViText } from '../../src/lib/jobCoords.ts'

const UA = 'Mozilla/5.0 (compatible; JobiBrandCheck/1.0)'
const TIMEOUT_MS = 20000
const LOCATOR_RE = /(cua-hang|cửa hàng|he-thong|hệ thống|store|stores|chi-nhanh|chi nhánh|branch|location|diem-ban|điểm bán|showroom|nha-thuoc|nhà thuốc)/i
// 베트남 주소 낱말(구·군·동·시) — 목록 페이지 안 주소가 몇 줄인지 대략 센다. HTML만 보므로 JS로 그리는 목록은 0으로 나올 수 있다(그 경우 '목록 미확인').
const ADDR_RE = /(Quận|Huyện|Phường|Thị xã|Thành phố|TP\.|Q\.\s?\d|P\.\s?\d)[^<]{0,80}/g

async function get(url) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA, 'accept-language': 'vi,en;q=0.8' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  const text = await res.text()
  return { status: res.status, url: res.url, text }
}

export function pageTitle(html) { return (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim() }
export function locatorLinks(html, base) {
  const out = []
  for (const m of html.matchAll(/<a[^>]+href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, ' ')
    if (!LOCATOR_RE.test(m[1]) && !LOCATOR_RE.test(label)) continue
    try { const u = new URL(m[1], base); if (u.protocol === 'https:' && !out.includes(u.href)) out.push(u.href) } catch { /* 잘못된 링크는 건너뜀 */ }
    if (out.length >= 3) break
  }
  return out
}
/** 홈 화면에서 로고 후보 주소(우선순위: 로고 이름이 든 img → apple-touch-icon → og:image). brand-logo.yml discover와 같은 방식. */
export function logoCandidates(html, base) {
  const seen = []
  const add = (u) => { try { const x = new URL(u.trim().replace(/&amp;/g, '&'), base); if (x.protocol === 'https:' && !seen.includes(x.href)) seen.push(x.href) } catch { /* 잘못된 주소는 건너뜀 */ } }
  for (const m of html.matchAll(/<img[^>]+>/gi)) {
    if (!/logo/i.test(m[0])) continue
    const src = m[0].match(/(?:data-src|src)\s*=\s*["']([^"']+)/i)
    if (src && !/^data:/.test(src[1])) add(src[1])
  }
  for (const m of html.matchAll(/<link[^>]+rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*>/gi)) { const h = m[0].match(/href\s*=\s*["']([^"']+)/i); if (h) add(h[1]) }
  for (const m of html.matchAll(/<meta[^>]+property=["']og:image["'][^>]*>/gi)) { const c = m[0].match(/content\s*=\s*["']([^"']+)/i); if (c) add(c[1]) }
  return seen.slice(0, 8)
}
/** 매장 목록 페이지에서 주소처럼 보이는 줄 표본(증거 기록용, 태그 제거). */
export function addressSamples(html, n = 3) {
  const out = []
  for (const m of html.matchAll(ADDR_RE)) {
    const t = m[0].replace(/\s+/g, ' ').trim()
    if (t.length > 12 && !out.includes(t)) out.push(t)
    if (out.length >= n) break
  }
  return out
}
export function addressCount(html) {
  const set = new Set()
  for (const m of html.matchAll(ADDR_RE)) set.add(normalizeViText(m[0]).slice(0, 60))
  return set.size
}

const LOCATOR_PATHS = ['/cua-hang', '/he-thong-cua-hang', '/stores', '/store-locator', '/he-thong', '/he-thong-cua-hang-va-nha-thuoc', '/he-thong-nha-hang', '/he-thong-sieu-thi', '/he-thong-nha-thuoc', '/pages/he-thong-cua-hang', '/pages/cua-hang', '/pages/store-locator', '/showroom', '/chi-nhanh', '/dia-chi-cua-hang', '/location', '/locations', '/store', '/rap-phim']
let browserPromise = null
async function renderBrowser() {
  browserPromise ??= (async () => {
    try { const { chromium } = await import('playwright'); return await chromium.launch() } catch (e) { console.log(`렌더링 불가(건너뜀): ${e?.message?.split('\n')[0] ?? e}`); return null }
  })()
  return browserPromise
}
/** 브라우저로 목록 페이지를 열어 화면에 보이는 글자에서 주소 줄을 센다. 실패하면 null. */
async function renderCount(url) {
  const browser = await renderBrowser()
  if (!browser) return null
  const page = await browser.newPage({ userAgent: UA })
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
    await page.evaluate(async () => { for (let i = 0; i < 6; i++) { window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 400)) } })
    const text = await page.evaluate(() => document.body?.innerText ?? '')
    return { n: addressCount(text), samples: addressSamples(text) }
  } catch { return null } finally { await page.close().catch(() => {}) }
}

async function checkBrand(b, render = false) {
  const row = { slug: b.slug, name: b.name, industry: b.industry, tried: [], domain: null, title: null, nameMatch: false, locator: null, addresses: 0, samples: [], logos: [], result: '미확인', note: '' }
  const names = [b.name, ...(b.aliases ?? [])].map((x) => normalizeViText(x)).filter(Boolean)
  for (const d of b.domainCandidates ?? []) {
    const start = /^https?:\/\//.test(d) ? d : `https://${d}/`
    try {
      const home = await get(start)
      row.tried.push(`${d}: ${home.status}`)
      if (home.status >= 400 || !home.text) continue
      const hay = normalizeViText(pageTitle(home.text) + ' ' + home.text.slice(0, 20000))
      row.domain = new URL(home.url).host
      row.title = pageTitle(home.text).slice(0, 100)
      row.nameMatch = names.some((n) => hay.includes(n))
      // 후보 항목의 logoUrls(작업자가 공식 사이트 화면에서 고른 로고 그림 주소)를 맨 앞에 둔다 — 첫 번째로 쓸 만한 그림이 뽑히므로 엉뚱한 그림(결제·배너)을 피한다.
      row.logos = [...new Set([...(b.logoUrls ?? []), ...logoCandidates(home.text, home.url)])]
      let best = 0
      for (const link of locatorLinks(home.text, home.url)) {
        try {
          const page = await get(link)
          const n = page.status < 400 ? addressCount(page.text) : 0
          if (n > best || !row.locator) { row.locator = link; best = Math.max(best, n); row.samples = addressSamples(page.text) }
        } catch { /* 목록 페이지가 안 열려도 다음 링크 */ }
      }
      if (render && best < 3 && row.nameMatch) {
        const tries = [...new Set([...(b.locatorUrls ?? []), ...locatorLinks(home.text, home.url), ...LOCATOR_PATHS.map((p) => new URL(p, home.url).href)])].slice(0, 22)
        const deadline = Date.now() + 150000 // 브랜드 하나가 전체 시간을 쓰지 않게 상한
        for (const link of tries) {
          if (Date.now() > deadline) break
          const r = await renderCount(link)
          if (r && r.n > best) { best = r.n; row.locator = link; row.samples = r.samples; row.rendered = true }
          if (best >= 3) break
        }
      }
      row.addresses = best
      row.result = row.nameMatch ? (best >= 3 ? '공식 확인·지점 3곳 이상(자동 집계)' : '공식 확인·지점 목록 미확인') : '열림·이름 불일치'
      break
    } catch (e) {
      row.tried.push(`${d}: ${e?.cause?.code ?? e?.name ?? 'error'}`)
    }
  }
  if (!row.domain) row.note = (b.domainCandidates?.length ? '모든 도메인 후보 접속 실패' : '도메인 후보 없음')
  return row
}

async function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
  const data = JSON.parse(readFileSync('data/brand-candidates.json', 'utf8'))
  const industry = arg('--industry') ?? 'all'
  const slugs = (arg('--slugs') ?? '').split(',').filter(Boolean)
  const picks = data.brands.filter((b) => b.status === 'candidate' && (industry === 'all' || b.industry === industry) && (!slugs.length || slugs.includes(b.slug)))
  console.log(`확인 대상 ${picks.length}건(업종 ${industry})`)
  const rows = []
  const queue = [...picks]
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) {
      let r
      try { r = await checkBrand(b, argv.includes('--render')) } catch (e) { r = { slug: b.slug, name: b.name, industry: b.industry, result: '미확인', note: String(e?.message ?? e).slice(0, 120) } }
      rows.push(r)
      console.log(`- ${r.industry}/${r.slug}: ${r.result}${r.domain ? ` — ${r.domain} 주소 ${r.addresses}개` : ` — ${r.note}`}${r.locator ? ` 목록 ${r.locator}` : ''}${r.title ? ` | ${r.title}` : ''}`)
    }
  }))
  rows.sort((a, b) => (a.industry + a.slug).localeCompare(b.industry + b.slug))
  const out = arg('--out')
  if (out) writeFileSync(out, JSON.stringify(rows, null, 1) + '\n')
  if (browserPromise) await (await browserPromise)?.close().catch(() => {})
  const okCount = rows.filter((r) => r.nameMatch).length
  console.log(`\n요약: 공식 사이트 확인 ${okCount} / 미확인·불일치 ${rows.length - okCount} (미확인은 다음 업종 진행을 막지 않음)`)
}

if (process.argv[1]?.endsWith('brand-verify.mjs')) await main(process.argv.slice(2))
