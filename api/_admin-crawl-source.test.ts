import { createAdminCrawlSourceHandler, summarize, SOURCE_KIND } from './_lib/admin-crawl-source.js'

function assert(cond: boolean, msg: string) { if (!cond) throw new Error(`FAIL: ${msg}`) }
function makeRes() {
  const res: { code: number; body: any; headers: Record<string, string>; status: (c: number) => typeof res; json: (b: unknown) => typeof res; setHeader: (k: string, v: string) => void } = {
    code: 0, body: null, headers: {},
    status(c) { res.code = c; return res },
    json(b) { res.body = b; return res },
    setHeader(k, v) { res.headers[k] = v },
  }
  return res
}
const name = 'a'.repeat(64)
const row = { name, created_at: '2026-12-01T00:00:00Z',
  payload: { source: 'site4', source_id: 9, title: 'T', company: 'C', source_url: 'https://example.invalid/j/9', source_text: 'Tuyển công nhân' },
  meta: { first_at: '2026-12-01T00:00:00Z', last_at: '2026-12-02T00:00:00Z', history: [
    { stage: 'collected', route: 'hold_review', reason: 'no_contact' }, { stage: 'save', outcome: 'ingested', job_id: 77 }, { stage: 'save', outcome: 'skipped', reason: 'x' }] } }
let asked = ''
const deps = (role: string) => ({
  async verifyCaller() { return { app_metadata: { role } } },
  async list() { return [row] },
  async forJob() { return [row, { meta: { history: [{ job_id: 77, saved_at: '2026-12-03', publish_reason: 'inspect_failed', publish_diag: { blocking: [{ key: 'pin' }] } }, { job_id: 78, saved_at: '2026-12-09', publish_reason: 'closed' }] } }] },
  async one(n: string) { asked = n; return n === name ? row : null },
})
const req = (query: Record<string, string> = {}, auth = 'Bearer t', method = 'GET') => ({ method, headers: { authorization: auth }, query })

assert(SOURCE_KIND === 'crawl-source', 'kind matches crawler ingest_gateway.SOURCE_KIND')
const s = summarize(row)
assert(s.sourceId === '9' && s.textLength === 15 && s.lastOutcome === 'skipped' && s.jobId === 77 && s.events === 3, 'summary')

{ // 목록: 요약만 — 원문 전문·원본 주소 없음
  const res = makeRes()
  await createAdminCrawlSourceHandler(deps('admin'))(req(), res)
  assert(res.code === 200 && res.body.items.length === 1 && res.headers['Cache-Control'] === 'no-store', 'list ok')
  const text = JSON.stringify(res.body)
  assert(!text.includes('example.invalid') && !text.includes('Tuyển'), 'list has no full text or source url')
}
{ // 한 줄: 원문 전문·원본 주소·처리 이력
  const res = makeRes()
  await createAdminCrawlSourceHandler(deps('admin'))(req({ name }), res)
  assert(res.code === 200 && res.body.item.payload.source_text === 'Tuyển công nhân' && res.body.item.meta.history.length === 3 && asked === name, 'one ok')
}
for (const [r, code, label] of [
  [req({}, ''), 401, 'no token'],
  [req({ name: '../x' }), 400, 'bad name'],
  [req({ job: '1;x' }), 400, 'bad job'],
  [req({}, 'Bearer t', 'POST'), 405, 'no writes'],
  [req({ name: 'b'.repeat(64) }), 404, 'missing'],
] as const) {
  const res = makeRes()
  await createAdminCrawlSourceHandler(deps('admin'))(r, res)
  assert(res.code === code, label)
}
for (const [id, want] of [['77', '{"reason":"inspect_failed","diag":{"blocking":[{"key":"pin"}]}}'], ['79', 'null']] as const) { // 공고 하나의 공개 실패 기록: 코드만, 다른 공고 것은 섞지 않음
  const res = makeRes()
  await createAdminCrawlSourceHandler(deps('admin'))(req({ job: id }), res)
  assert(res.code === 200 && JSON.stringify(res.body.publish) === want, `publish record ${id}`)
}
{ // 관리자가 아니면 거부
  const res = makeRes()
  await createAdminCrawlSourceHandler(deps('user'))(req({ name }), res)
  assert(res.code === 403 && !JSON.stringify(res.body).includes('Tuyển'), 'non-admin rejected')
}
console.log('admin crawl-source: admin-only read, list without full text, one row with full text')
