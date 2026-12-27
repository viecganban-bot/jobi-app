// 출시 전 점검(대표 2026-12-04): 화면 불러오기 실패·네트워크 끊김 때 빈 화면 없이 안내가 나오는지 구조를 고정한다.
//  1) isChunkLoadError가 화면 코드 조각 실패 메시지를 가린다. 2) 서비스 워커: 주소 이동이 오프라인이면 저장된 안내 화면(200)을, 그 밖 요청은 네트워크 그대로.
//  3) offline.html·app.html(서비스 워커 등록)·AppRoot(오류 경계 감싸기). 실제 끊김·재연결 화면 확인은 scripts/ops/app-resilience-check.mjs.
import { isChunkLoadError } from './chunkError.ts'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }
type Fs = { readFileSync(u: URL, enc: 'utf8'): string }
const fsModule = 'node:fs'
const fs = (await import(/* @vite-ignore */ fsModule)) as Fs
const root = new URL('../../', import.meta.url)
const read = (p: string) => fs.readFileSync(new URL(p, root), 'utf8')

// 1) 조각 실패 판정
for (const m of ['Failed to fetch dynamically imported module: https://x/assets/Map-1.js', 'Loading chunk 12 failed.', 'error loading dynamically imported module', 'Importing a module script failed.', "Unexpected token '<'"]) assert(isChunkLoadError(new Error(m)), '조각 실패로 판정: ' + m)
for (const m of ['Cannot read properties of undefined', 'Network request failed']) assert(!isChunkLoadError(new Error(m)), '일반 오류는 조각 실패 아님: ' + m)
assert(!isChunkLoadError(null) && !isChunkLoadError(undefined), 'null 안전')

// 2) 서비스 워커 동작(가짜 self로 실행)
type Handler = (e: { request: { method: string; url: string; mode: string }; respondWith(p: unknown): void; waitUntil(p: unknown): void }) => void
const handlers: Record<string, Handler> = {}
const store = new Map<string, string>()
const sw = read('public/sw.js')
const fakeSelf = { addEventListener: (t: string, h: Handler) => { handlers[t] = h }, skipWaiting() {}, clients: { claim() {} } }
const fakeCaches = {
  open: async () => ({ add: async (r: { url: string }) => { store.set(new URL(r.url, 'https://x.test').pathname, 'OFFLINE_PAGE') } }),
  keys: async () => ['old', 'viecganban-v4'], delete: async (k: string) => { store.set('deleted:' + k, '1'); return true },
  match: async (u: string) => store.get(u) ? { status: 200, body: store.get(u) } : undefined,
}
let fetchFails = true
const fakeFetch = async () => { if (fetchFails) throw new TypeError('Failed to fetch'); return { status: 200, body: 'NETWORK' } }
class FakeRequest { url: string; constructor(u: string) { this.url = u } }
new Function('self', 'caches', 'fetch', 'Request', 'Response', sw)(fakeSelf, fakeCaches, fakeFetch, FakeRequest, { error: () => ({ status: 0, body: 'ERROR' }) })
const run = async (url: string, mode: string, method = 'GET') => {
  let out: unknown = 'not-handled'
  handlers.fetch({ request: { method, url, mode }, respondWith: (p) => { out = p }, waitUntil() {} })
  return out === 'not-handled' ? out : await (out as Promise<unknown>)
}
let waited: Promise<unknown> | null = null
handlers.install({ request: { method: 'GET', url: '', mode: '' }, respondWith() {}, waitUntil: (p) => { waited = p as Promise<unknown> } })
await waited
assert(store.get('/offline.html') === 'OFFLINE_PAGE', '설치 때 오프라인 화면 저장')
handlers.activate({ request: { method: 'GET', url: '', mode: '' }, respondWith() {}, waitUntil: (p) => { waited = p as Promise<unknown> } })
await waited
assert(store.get('deleted:old') === '1' && !store.has('deleted:viecganban-v4'), '예전 캐시만 지움')
const nav = (await run('https://x.test/app/ban-do', 'navigate')) as { status: number; body: string }
assert(nav.status === 200 && nav.body === 'OFFLINE_PAGE', '오프라인 주소 이동 → 안내 화면 HTTP 200')
const asset = (await run('https://x.test/assets/a.js', 'no-cors').catch((e) => ({ failed: String(e) }))) as { failed?: string }
assert(asset.failed !== undefined, '오프라인 정적 파일은 가짜 응답 없이 실패(앱이 오류 경계로 처리)')
assert((await run('https://x.test/rest/v1/x?supabase', 'cors')) === 'not-handled', 'supabase 요청은 서비스 워커가 건드리지 않음')
assert((await run('https://x.test/a', 'navigate', 'POST')) === 'not-handled', 'GET이 아니면 건드리지 않음')
fetchFails = false
const online = (await run('https://x.test/app/', 'navigate')) as { body: string }
assert(online.body === 'NETWORK', '온라인이면 항상 네트워크 최신본(캐시 안 씀)')

// 3) 오프라인 화면·앱 입구·오류 경계 연결
const off = read('public/offline.html')
assert(/Không có kết nối mạng/.test(off) && /addEventListener\('online'/.test(off) && /setInterval/.test(off), '오프라인 화면: 안내문 + 연결되면 자동 새로고침(online 신호 + 주기 확인)')
assert(!/src=["']https?:/.test(off) && !/href=["']https?:/.test(off), '오프라인 화면은 외부 자원 없이 자체 완결')
assert(/serviceWorker\.register\('\/sw\.js'\)/.test(read('app.html')), '앱 입구(app.html)가 서비스 워커를 등록')
const rootTsx = read('src/app/AppRoot.tsx')
assert(/<AppErrorBoundary>[\s\S]*<Suspense[\s\S]*<\/Suspense>[\s\S]*<\/AppErrorBoundary>/.test(rootTsx), 'AppRoot가 화면 영역을 오류 경계로 감쌈')
console.log('app resilience tests passed')
