// 보안 열쇠 확인 한 곳(api/_lib/keyring.js) — 받기 열쇠(api/intake)·위치 확인 열쇠(api/location-hook)·관리자 출입증(api/admin)이 같이 쓴다.
// 열쇠 값은 시험용 가짜 글자다.
import assert from 'node:assert/strict'
import { bearerToken, sameSecret, namedKey, tokenUser, isAdmin } from './_lib/keyring.js'

const K = 'k'.repeat(32), K2 = 'z'.repeat(40)

// 1. Bearer 머리글: 두 표기 모두, 앞뒤 공백 제거, 다른 모양·빈 값은 ''
assert.equal(bearerToken({ headers: { authorization: `Bearer ${K} ` } }), K)
assert.equal(bearerToken({ headers: { Authorization: `Bearer ${K}` } }), K)
assert.equal(bearerToken({ headers: { authorization: K } }), '', 'Bearer 없이 맨 열쇠는 받지 않는다')
assert.equal(bearerToken({ headers: { authorization: 'Basic abc' } }), '')
assert.equal(bearerToken({ headers: { authorization: ['Bearer x'] } }), '')
assert.equal(bearerToken({}), '')

// 2. 비밀 비교: 기대값이 비면 언제나 거짓(설정 안 된 열쇠로 열리지 않음)
assert.equal(sameSecret(K, K), true)
assert.equal(sameSecret(K, K + 'x'), false)
assert.equal(sameSecret('', ''), false)
assert.equal(sameSecret(K, undefined as unknown as string), false)
assert.equal(sameSecret(undefined as unknown as string, K), false)

// 3. 이름 붙은 열쇠: 맞는 이름, 짧은 열쇠·이상한 이름은 무시
assert.equal(namedKey(K2, `vps:${K},facebook:${K2}`), 'facebook')
assert.equal(namedKey(K, `vps:${K}`), 'vps')
assert.equal(namedKey('short', 'vps:short'), null, '32자 미만 열쇠는 쓰지 않는다')
assert.equal(namedKey(K, `VPS!:${K}`), null, '이름 모양이 다르면 쓰지 않는다')
assert.equal(namedKey('', `vps:${K}`), null)
assert.equal(namedKey(K, undefined), null)

// 4. 로그인 출입증 → 계정, 관리자 판정(app_metadata만 — user_metadata는 사용자가 고칠 수 있어 보지 않음)
const db = (user: unknown, error: unknown = null) => ({ auth: { getUser: async () => ({ data: { user }, error }) } })
assert.deepEqual(await tokenUser(db({ id: 'u1' }), 't'), { id: 'u1' })
await assert.rejects(tokenUser(db(null), 't'), /Invalid access token/)
await assert.rejects(tokenUser(db({ id: 'u1' }, new Error('x')), 't'), /Invalid access token/)
assert.equal(isAdmin({ app_metadata: { role: 'admin' } }), true)
assert.equal(isAdmin({ user_metadata: { role: 'admin' } }), false)
assert.equal(isAdmin(null), false)

console.log('keyring: bearer header / constant-time compare / named keys / token user / admin role passed')
