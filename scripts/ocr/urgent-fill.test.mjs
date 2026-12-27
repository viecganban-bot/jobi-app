// 급구 보완: 원문에 "tuyển gấp"이 있는데 urgent=false인 수집 공고만 true로(2026-12-09 #7520).
import assert from 'node:assert/strict'
import { planUrgentFill, fillUrgent } from './urgent-fill.mjs'

const base = { id: 7520, origin: 'crawler', urgent: false, title: 'Việc làm thời vụ đi làm ngay', source_text: 'Yêu cầu: Ưu tiên ứng viên đi ca đêm. Chúng tôi cần tuyển gấp lao động thời vụ.' }
assert.equal(planUrgentFill(base), true)
assert.equal(planUrgentFill({ ...base, urgent: true }), false, 'already true')
assert.equal(planUrgentFill({ ...base, origin: 'admin' }), false, 'human-written jobs untouched')
assert.equal(planUrgentFill({ ...base, source_text: 'Cần nhiều người, gấp lên nhé' }), false, '"gấp" alone is not the explicit phrase')
assert.equal(planUrgentFill({ ...base, source_text: '' }), false, 'no source text')

const calls = []
const client = { query: async (sql, args) => { calls.push(JSON.parse(args[0])); return { rows: [{ job_id: 7520 }] } } }
assert.equal(await fillUrgent(client, base), true)
assert.deepEqual(calls[0].update_fields, ['urgent'])
assert.equal(calls[0].urgent, true)
assert.equal(await fillUrgent(client, { ...base, urgent: true }), false)
assert.equal(calls.length, 1)
console.log('urgent-fill: passed')
