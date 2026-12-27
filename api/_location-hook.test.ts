import { createLocationHookHandler } from './location-hook.js'
function assert(c: boolean, m: string) { if (!c) throw new Error(`FAIL: ${m}`) }
function makeRes() {
  const res: { code: number; body: unknown; setHeader: (k: string, v: string) => void; status: (c: number) => typeof res; json: (b: unknown) => typeof res } = {
    code: 0, body: null, setHeader() {}, status(c) { res.code = c; return res }, json(b) { res.body = b; return res } }
  return res
}
let ran: number[] = []
let forced: boolean[] = []
const deps = { async tokenOk(t: string) { return t === 'good-token-good-token-good-token-1' }, async run(id: number, force: boolean) { ran.push(id); forced.push(force); return { processed: 1 } } }
const call = async (req: Record<string, unknown>) => { const res = makeRes(); await createLocationHookHandler(deps)(req as never, res as never); return res }
assert((await call({ method: 'GET' })).code === 405, 'POST only')
assert((await call({ method: 'POST', headers: {}, body: { job_id: 1 } })).code === 400, 'token required')
assert((await call({ method: 'POST', headers: { authorization: 'Bearer x' }, body: { job_id: 'abc' } })).code === 400, 'job id must be a number')
assert((await call({ method: 'POST', headers: { authorization: 'Bearer wrong' }, body: { job_id: 4828 } })).code === 401 && ran.length === 0, 'wrong token → no lookup')
const ok = await call({ method: 'POST', headers: { authorization: 'Bearer good-token-good-token-good-token-1' }, body: '{"job_id":4828}' })
assert(ok.code === 200 && ran[0] === 4828 && forced[0] === false, 'ordinary save uses the registered decision without forcing a retry')
const f = await call({ method: 'POST', headers: { authorization: 'Bearer good-token-good-token-good-token-1' }, body: { job_id: 7, force: true } })
assert(f.code === 200 && forced[1] === true, 'retry also re-judges')
const broken = createLocationHookHandler({ async tokenOk() { throw new Error('db') }, async run() { return {} } })
const r = makeRes(); await broken({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { job_id: 1 } } as never, r as never)
assert(r.code === 503, 'storage failure → 503')
// 수집 첫 단계 위치 확인(Lee 2026-11-06): 서버 키로만, 결과(찾을 수 있음/없음)만 돌려준다
let asked: unknown = null
const pre = { ...deps, serviceKeyOk: (t: string) => t === 'service-key', async precheck(input: unknown) { asked = input; return { findable: true, kind: 'area', reason: 'google_company_place' } } }
const pcall = async (req: Record<string, unknown>) => { const res = makeRes(); await createLocationHookHandler(pre)(req as never, res as never); return res }
const body = { precheck: { company: 'NEW TEAM ROBOTICS VIETNAM', location: 'Bắc Ninh', addresses: ['NX 2-2, KCN Yên Phong (khu mở rộng), xã Yên Trung, Bắc Ninh'] } }
assert((await pcall({ method: 'POST', headers: {}, body })).code === 400 && asked === null, 'precheck needs a key')
assert((await pcall({ method: 'POST', headers: { authorization: 'Bearer wrong' }, body })).code === 401 && asked === null, 'wrong key → no lookup')
const pok = await pcall({ method: 'POST', headers: { authorization: 'Bearer service-key' }, body })
assert(pok.code === 200 && (pok.body as { findable: boolean }).findable === true && asked !== null && ran.length === 2, 'precheck answers without touching any job')
const pbroken = await (async () => { const res = makeRes(); await createLocationHookHandler({ ...pre, async precheck() { throw new Error('x') } })({ method: 'POST', headers: { authorization: 'Bearer service-key' }, body } as never, res as never); return res })()
assert(pbroken.code === 503, 'precheck failure → 503')
// 2026-11-07: 키 확인이 비동기여도(진짜 서버 키인지 Supabase에 물음) 결과를 기다려 판정한다
const preAsync = { ...pre, async serviceKeyOk(t: string) { return t === 'other-genuine-service-key' } }
const acall = async (auth: string) => { const res = makeRes(); await createLocationHookHandler(preAsync)({ method: 'POST', headers: { authorization: auth }, body } as never, res as never); return res }
assert((await acall('Bearer other-genuine-service-key')).code === 200, 'async genuine key → answered')
assert((await acall('Bearer anon-or-fake')).code === 401, 'async rejected key → 401')
// 2026-11-07 주소 읽기 한 곳: 원문 주소 읽기만 하는 요청도 서버 키로만, 지도 조회 없이
let readAsked: unknown = null
const reader = { ...pre, async readAddress(input: unknown) { readAsked = input; return { location: 'Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh' } } }
const rcall = async (auth: string) => { const res = makeRes(); await createLocationHookHandler(reader)({ method: 'POST', headers: { authorization: auth }, body: { read_address: { source_text: 'x' } } } as never, res as never); return res }
assert((await rcall('Bearer wrong')).code === 401 && readAsked === null, 'read_address needs the server key')
const rok = await rcall('Bearer service-key')
assert(rok.code === 200 && (rok.body as { location: string }).location.startsWith('Tiểu KCN') && readAsked !== null, 'read_address answers location text')
// Lee 2026-11-09: 로고 한도 초과 다시 시도도 서버 키로만
let retryAsked: unknown = null
const retrier = { ...pre, async logoRetry(input: unknown) { retryAsked = input; return { tried: 1, quota: 0, other: 1 } } }
const lcall = async (auth: string) => { const res = makeRes(); await createLocationHookHandler(retrier)({ method: 'POST', headers: { authorization: auth }, body: { logo_retry: { limit: 10 } } } as never, res as never); return res }
assert((await lcall('Bearer wrong')).code === 401 && retryAsked === null, 'logo_retry needs the server key')
const lok = await lcall('Bearer service-key')
assert(lok.code === 200 && (retryAsked as { limit: number }).limit === 10 && (lok.body as { tried: number }).tried === 1, 'logo_retry runs')
console.log('location-hook api tests: all assertions passed')
