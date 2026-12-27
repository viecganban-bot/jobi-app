// 실제 api/community-review.js를 그대로 실행한다(Supabase와 AI만 가짜): 제대로 쓴 평가만 저장·열림, AI 장애면 보관 뒤 다시 확인.
import { mock } from 'node:test'
import assert from 'node:assert/strict'

interface Row { [k: string]: unknown }
let rows: Row[] = [], tries = 0, ai: string | number = '{"ok": true}', asked: string[] = []
const table = (name: string) => {
  const reviews = name === 'community_company_reviews'
  return {
    select: () => ({ eq: (_c: string, id: string) => (reviews ? Promise.resolve({ data: rows.filter((r) => r.author_id === id), error: null }) : { gte: async () => ({ count: tries, error: null }) }) }),
    insert: async (v: Row) => { if (reviews) rows.push({ id: 'r' + rows.length, company_key: String(v.company).replace(/\s+/g, ' ').toLowerCase(), ...v }); else tries++; return { error: null } },
    update: (v: Row) => ({ eq: async (_c: string, id: string) => { Object.assign(rows.find((r) => r.id === id)!, v); return { error: null } } }),
  }
}
mock.module('@supabase/supabase-js', { namedExports: { createClient: () => ({
  auth: { getUser: async (t: string) => (t.startsWith('u') ? { data: { user: { id: t } }, error: null } : { data: { user: null }, error: { message: 'bad' } }) }, from: table,
}) } })
globalThis.fetch = (async (_u: string, init: { body: string }) => {
  asked.push(JSON.parse(init.body).messages[0].content)
  return typeof ai === 'number' ? { ok: false, status: ai, text: async () => '' } : { ok: true, json: async () => ({ content: [{ type: 'text', text: ai }], stop_reason: 'end_turn' }) }
}) as unknown as typeof fetch
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake'; process.env.ANTHROPIC_API_KEY = 'fake'
console.error = () => undefined
const { default: handler } = await import('./community-review.js')

const good = { company: 'Công ty  A', headline: 'Tệ', pros: 'Lương trả đúng ngày, có xe đưa đón từ Bắc Giang.', cons: 'Sếp như điên, tăng ca cả tuần, hay quát trước mặt mọi người.', recommend: false, pay: 1, hours: 1, boss: 1, food: 2, mood: 1, stillWorking: false, leaveReason: 'Mệt' }
async function call(token: string, body: object) {
  let out: [number, Row] = [0, {}], code = 0
  const res = { status(s: number) { code = s; return this }, json(j: Row) { out = [code, j]; return this } }
  await handler({ method: 'POST', headers: { authorization: `Bearer ${token}` }, body }, res)
  return `${out[0]} ${out[1].state ?? out[1].error}`
}
assert.equal(await call('', good), '401 login')
assert.equal(await call('u1', { ...good, pay: 6 }), '400 incomplete')
assert.equal(await call('u1', { ...good, pros: 'ok' }), '400 short')
assert.equal(await call('u1', { ...good, cons: 'ha '.repeat(20) }), '400 junk')
assert.equal(asked.length, 0, '기본 규칙에서 걸리면 AI를 부르지 않는다')
assert.equal(await call('u1', { ...good, check_state: 'ok', author_id: 'x' }), '200 ok', '나쁜 평가도 회사 이야기면 통과')
assert.ok(rows[0].author_id === 'u1' && rows[0].check_state === 'ok' && rows[0].leave_reason === 'Mệt' && tries === 1)
assert.ok(!asked[0].includes('u1'), 'AI에 계정 정보를 보내지 않는다')
assert.equal(await call('u1', good), '409 duplicate')
ai = '{"ok": false}'
assert.equal(await call('u2', good), '422 not_about_work')
assert.equal(rows.length, 1, '거절된 글은 저장하지 않는다')
ai = 529
assert.equal(await call('u2', good), '200 pending', 'AI 장애면 보관')
ai = '{"ok": "yes"}'
assert.equal(await call('u2', { recheck: true }), '200 pending', '모양이 다른 답은 통과로 보지 않는다')
ai = '{"ok": true}'
assert.equal(await call('u2', { recheck: true }), '200 ok')
assert.ok(rows.length === 2 && rows[1].check_state === 'ok' && rows[1].headline === 'Tệ')
assert.equal(await call('u3', { recheck: true }), '200 none')
tries = 20
assert.equal(await call('u3', good), '429 too_many')
await call('u4', good)
assert.ok(!asked.some((q) => q.split('</danh_gia>').length !== 2))
console.log('community-review 시험 통과')
