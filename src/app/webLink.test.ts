// 앱 → 웹 화면 링크는 광고 없이 열린다(대표 2026-12-04 B안, Google Play 「광고 포함: 아니요」 근거).
//  1) appWebHref가 src=app을 붙인다(기존 쿼리·해시 보존).
//  2) src/app 안의 내부 웹 링크(<a href="/..."> · <Row href=...>)는 모두 appWebHref를 거친다 — 새 링크가 일반 <a href>로 들어오면 실패.
//  3) 웹 입구(index.html)의 광고 로더: 정적 AdSense 스크립트 태그 없음, 앱 세션이면 광고 스크립트를 만들지 않고 일반 방문은 그대로 만든다.
//  4) 앱 입구(app.html)에는 광고 스크립트가 없다(boundary.test.ts가 이미 확인 — 여기서는 재확인하지 않는다).
// 실제 운영 화면 검증(광고 요청 0건 + 일반 방문 대조)은 scripts/ops/web-ad-probe.mjs.
import { appWebHref, APP_SESSION_PARAM, APP_SESSION_VALUE } from './webLink.ts'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }
// 앱 타입 검사에 node 형식이 없어 다른 시험(boundary.test.ts·privacyPolicy.test.ts)과 같은 방식으로 동적 가져오기
type Dirent = { name: string; isDirectory(): boolean }
type Fs = { readFileSync(u: URL, enc: 'utf8'): string; readdirSync(u: URL, o: { withFileTypes: true }): Dirent[] }
const fsModule = 'node:fs'
const fs = (await import(/* @vite-ignore */ fsModule)) as Fs
const root = new URL('../../', import.meta.url)

// 1) 링크 만들기
assert(APP_SESSION_PARAM === 'src' && APP_SESSION_VALUE === 'app', '파라미터 이름이 index.html 로더와 같아야 함')
assert(appWebHref('/dieu-khoan') === '/dieu-khoan?src=app', '기본')
assert(appWebHref('/viec-han-quoc/tim-viec?tinh=hn') === '/viec-han-quoc/tim-viec?tinh=hn&src=app', '기존 쿼리 보존')
assert(appWebHref('/ho-tro#lien-he') === '/ho-tro?src=app#lien-he', '해시 보존')
assert(appWebHref('/a?src=web') === '/a?src=app', '이미 있는 src 값 교체')

// 2) src/app의 내부 웹 링크가 모두 appWebHref를 거침
const walk = (rel: string): string[] => fs.readdirSync(new URL(rel + '/', root), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(rel + '/' + e.name) : [rel + '/' + e.name])
const tsx = walk('src/app').filter((p) => p.endsWith('.tsx'))
assert(tsx.length > 20, '앱 파일을 읽지 못함')
const bad: string[] = []
let wired = 0
for (const p of tsx) {
  const text = fs.readFileSync(new URL(p, root), 'utf8')
  // 문자열 href="/..." 또는 href={'/...'} 처럼 내부 경로를 직접 적은 앱 링크(<a>·Row href)
  for (const m of text.matchAll(/\bhref=(?:"(\/[^"]*)"|\{\s*['"`](\/[^'"`]*)['"`]\s*\})/g)) bad.push(`${p}: ${m[0]}`)
  wired += (text.match(/href=\{appWebHref\(/g) ?? []).length
}
assert(bad.length === 0, '앱의 웹 링크는 appWebHref를 거쳐야 함(광고 없는 웹 화면):\n  ' + bad.join('\n  '))
assert(wired >= 8, `appWebHref 연결 링크가 줄어듦: ${wired}`)   // 메뉴 5 + 비밀번호 찾기 1 + 포스터 만들기 1 + 목록 '조건 설정' 1 (한국 일자리 홈 배너·메뉴는 새 한국 사이트 외부 링크로 이동, 대표 2026-12-11)

// 3) index.html 광고 로더
const html = fs.readFileSync(new URL('index.html', root), 'utf8')
assert(!/<script\b[^>]*\bsrc="[^"]*adsbygoogle\.js/.test(html), 'index.html에 정적 AdSense 스크립트 태그가 있음 — 앱 세션에서도 불러와짐')
const loader = html.match(/<!-- vgb-ad-loader:[\s\S]*?-->\s*<script>([\s\S]*?)<\/script>/)?.[1]
assert(!!loader && /adsbygoogle\.js\?client=ca-pub-9374583147193376/.test(loader), '광고 로더(공개 AdSense 계정 번호 포함)를 찾지 못함')

type Created = { src?: string; async?: boolean; crossOrigin?: string }
function run(search: string, store: Record<string, string> | null): { appended: Created[]; store: Record<string, string> | null } {
  const appended: Created[] = []
  const storage = store === null ? null : {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = v },
  }
  const fakeDoc = { createElement: () => ({} as Created), head: { appendChild: (el: Created) => { appended.push(el) } } }
  const fakeLoc = { search }
  const sandboxed = new Function('location', 'sessionStorage', 'document', loader as string)
  sandboxed(fakeLoc, new Proxy({}, { get: (_t, k) => { if (storage === null) throw new Error('storage blocked'); return (storage as Record<string, unknown>)[k as string] } }), fakeDoc)
  return { appended, store }
}
// 일반 웹 방문: 예전처럼 광고 스크립트를 불러온다
const web = run('', {})
assert(web.appended.length === 1 && /pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=ca-pub-/.test(web.appended[0].src ?? ''), '일반 방문은 광고 스크립트를 불러와야 함')
assert(run('?q=1&utm=x', {}).appended.length === 1, '다른 쿼리는 광고 유지')
assert(run('?src=application', {}).appended.length === 1, 'src=application은 앱 세션이 아님')
// 앱에서 온 방문: 광고 스크립트 없음 + 같은 탭의 다음 페이지(주소에 src 없음)도 없음
const sess: Record<string, string> = {}
const fromApp = run('?src=app', sess)
assert(fromApp.appended.length === 0 && sess['vgb-app-session'] === '1', '앱 세션은 광고 스크립트를 만들지 않고 표시를 남김')
assert(run('?tinh=hn&src=app', {}).appended.length === 0, '다른 쿼리와 함께여도 앱 세션')
assert(run('', sess).appended.length === 0, '같은 탭의 이어지는 웹 화면도 광고 없음')
// 저장소를 못 쓰는 브라우저: 주소의 src=app만 본다(앱 링크는 항상 붙으므로 첫 화면은 광고 없음)
assert(run('?src=app', null).appended.length === 0, '저장소 차단 + src=app')
assert(run('', null).appended.length === 1, '저장소 차단 + 일반 방문은 광고 유지')
console.log('webLink: app→web links go through appWebHref; index.html ad loader gated for app sessions (all assertions passed)')
