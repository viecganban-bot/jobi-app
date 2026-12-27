// 실제 api/google-role.js를 그대로 실행한다(Supabase만 가짜). 새 Google 계정만 기업이 되는지 본다.
import { mock } from 'node:test'
import assert from 'node:assert/strict'

let user: Record<string, unknown> | null = null
let writes: unknown[] = []
mock.module('@supabase/supabase-js', { namedExports: { createClient: () => ({
  auth: {
    getUser: async (t: string) => (t === 'ok' && user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'bad' } }),
    admin: { updateUserById: async (id: string, v: unknown) => { writes.push(['meta', id, v]); return { error: null } } },
  },
  from: (t: string) => ({ update: (v: { role: string }) => ({ eq: async (c: string, id: string) => { writes.push([t, v.role, c, id]); return { error: null } } }) }),
}) } })
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake'
const { default: handler } = await import('./google-role.js')

async function call(token: string | null, u: Record<string, unknown> | null) {
  user = u; writes = []
  let status = 0
  const res = { status(s: number) { status = s; return this }, json() { return this } }
  await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} }, res)
  return status
}
const make = (provider: string, minutes: number) => ({ id: 'u1', app_metadata: { provider }, user_metadata: { name: 'A' }, created_at: new Date(Date.now() - minutes * 60000).toISOString() })

assert.equal(await call('ok', make('google', 1)), 200, '방금 만든 Google 계정')
assert.deepEqual(writes, [['account_roles', 'employer', 'user_id', 'u1'], ['meta', 'u1', { user_metadata: { name: 'A', role: 'employer' } }]])
for (const [name, token, u, want] of [
  ['전부터 있던 Google 계정', 'ok', make('google', 60), 409],
  ['Google이 아닌 계정', 'ok', make('email', 1), 409],
  ['가입 시각을 모름', 'ok', { ...make('google', 1), created_at: undefined }, 409],
  ['로그인 안 함', null, make('google', 1), 401],
  ['잘못된 로그인', 'bad', make('google', 1), 401],
] as const) {
  assert.equal(await call(token, u), want, name)
  assert.equal(writes.length, 0, `${name}: 아무것도 바꾸지 않아야 함`)
}
console.log('google-role 시험 통과')
