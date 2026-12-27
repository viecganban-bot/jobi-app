import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkDetailRegenerated, workflowState } from '../scripts/ops/admin-line-pick-detail.mjs'

const line = 'E2E kiem tra muc tuyen dung abc', good = 'Mô tả\n…\nYêu cầu\n' + line, sleep = async () => {}
const run = async (state: string, answers: (string | null)[]) => {
  let reads = 0
  const result = await checkDetailRegenerated({ state, line, sleep, tries: 3, readDescription: async () => answers[Math.min(reads++, answers.length - 1)] }).catch(e => e)
  return { result, reads }
}
// 꺼짐: 상세를 읽지 않고 건너뜀
for (const s of ['disabled_manually', 'disabled_inactivity']) assert.deepEqual(await run(s, ['']), { result: 'skipped', reads: 0 })
// 켜짐: 반영될 때까지 읽고, 안 되면 실패(예전 그대로)
assert.deepEqual(await run('active', ['', null, good]), { result: 'pass', reads: 3 })
for (const bad of ['', line, line + '\nYêu cầu']) { const r = await run('active', [bad]); assert.match(String(r.result), /미반영/); assert.equal(r.reads, 3) }
// 상태를 모르면 건너뛰지 않음
assert.match(String((await run('unknown', [''])).result), /미반영/)

const reply = (ok: boolean, body: unknown) => async () => ({ ok, json: async () => body })
assert.equal(await workflowState('x.yml', { sleep, get: reply(true, { state: 'disabled_manually' }) }), 'disabled_manually')
assert.equal(await workflowState('x.yml', { sleep, get: reply(true, { state: 'active' }) }), 'active')
assert.equal(await workflowState('x.yml', { sleep, get: reply(false, { state: 'disabled_manually' }) }), 'unknown')
assert.equal(await workflowState('x.yml', { sleep, get: async () => { throw Error('net') } }), 'unknown')

// E2E 순서: 관리자 선택 저장 검사가 상세 반영 단계보다 먼저이고, 상태와 무관하게 돈다
const e2e = readFileSync(new URL('../scripts/ops/admin-line-pick-e2e.mjs', import.meta.url), 'utf8')
assert.ok(e2e.indexOf('DB 관리자 결정(section=02') > 0 && e2e.indexOf('DB 관리자 결정(section=02') < e2e.indexOf("workflowState('job-ocr-check.yml')"))
console.log('admin-line-pick-detail: ok')
