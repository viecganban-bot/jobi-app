// 급여·근무시간 AI 읽기 시험 — AI 호출은 가짜(ask)로 바꿔 넣는다: 원문 글자 그대로만 인정·직무별/교대별·포스터·없음·지어낸 값 차단·오류는 그대로 던짐.
import assert from 'node:assert/strict'
import { readPayTimeByAi, readPayTimeOnce, clearPayTimeRead, aiSalaryReader, PAY_TIME_PROMPT } from './read-pay-time-ai.mjs'
import { fillSalary } from './salary-fill.mjs'

// 실제 #7520 Yuzhan 모양(교대별 일급, 번호는 가짜)
const yz = 'CÔNG TY YUZHAN tuyển công nhân\nCa ngày: 380.000đ / 11 giờ\nCa đêm: 410.000đ / 11 giờ\nLương trả theo tuần\nLàm xoay ca\nLiên hệ 0900000000'
const say = (a) => async () => a

{
  const r = await readPayTimeByAi({ text: yz }, say({ pay: ['Ca ngày: 380.000đ / 11 giờ', 'Ca đêm: 410.000đ / 11 giờ'], pay_by_role: false, period: 'day', hours: ['11 giờ'], hours_by_role: false, shift: 'rotating', shifts: 2 }))
  assert.deepEqual(r.salary, { salary: 'Ca ngày: 380.000đ / 11 giờ · Ca đêm: 410.000đ / 11 giờ', period: 'day', evidence: ['Ca ngày: 380.000đ / 11 giờ', 'Ca đêm: 410.000đ / 11 giờ'] }, '교대별 금액은 각각 그대로(합치거나 범위로 만들지 않음)')
  assert.deepEqual(r.work, { hours: '11 giờ', shiftType: 'rotating', rotatingShifts: 2 })
  assert.equal(r.reason, 'ok')
}
// 직무마다 급여가 다르면 숫자를 합치지 않고 'Theo vị trí'
{
  const post = 'Phục vụ: 6 triệu/tháng\nPha chế: 7 triệu/tháng\nPhục vụ: 8h-16h\nPha chế: 14h-22h'
  const r = await readPayTimeByAi({ text: post }, say({ pay: ['6 triệu/tháng', '7 triệu/tháng'], pay_by_role: true, period: 'month', hours: ['8h-16h', '14h-22h'], hours_by_role: true, shift: null, shifts: null }))
  assert.equal(r.salary.salary, 'Theo vị trí — xem chi tiết'); assert.equal(r.salary.period, null)
  assert.deepEqual(r.work, {}, '직무마다 시간이 다르면 공통 칸은 비움')
}
// 지어낸 금액·시간은 인정하지 않음(한 조각이라도 원문에 없으면 그 칸 전부)
{
  const r = await readPayTimeByAi({ text: yz }, say({ pay: ['Ca ngày: 380.000đ / 11 giờ', '12 triệu/tháng'], period: 'day', hours: ['8h-17h'], shift: null }))
  assert.equal(r.salary, null); assert.equal(r.work.hours, undefined); assert.equal(r.reason, 'pay_not_in_source,hours_not_in_source')
}
// 포스터에만 있는 급여는 'Theo poster:'
{
  const r = await readPayTimeByAi({ text: 'Tuyển công nhân', poster: 'LƯƠNG 8-10 triệu/tháng' }, say({ pay: ['8-10 triệu/tháng'], period: 'month', hours: [], shift: null }))
  assert.equal(r.salary.salary, 'Theo poster: 8-10 triệu/tháng')
}
// 없음 / 이상한 값
{
  const r = await readPayTimeByAi({ text: 'Tuyển công nhân' }, say({ pay: [], period: null, hours: [], shift: 'evening', shifts: 5 }))
  assert.equal(r.salary, null); assert.deepEqual(r.work, {}, '알 수 없는 교대 값은 버림')
}
await assert.rejects(readPayTimeByAi({ text: yz }, say({ pay: '380.000đ' })), /bad_answer/)
await assert.rejects(readPayTimeByAi({ text: yz }, async () => { throw new Error('no_json') }), /no_json/)   // 오류는 '없음'으로 세지 않음
// 같은 원문은 한 번만 부른다(급여·근무시간 단계가 나눠 씀)
{
  clearPayTimeRead()
  let n = 0
  const ask = async () => { n++; return { pay: ['Ca ngày: 380.000đ / 11 giờ'], period: 'day', hours: [], shift: null } }
  await readPayTimeOnce({ source_text: yz }, ask); await readPayTimeOnce({ source_text: yz }, ask)
  assert.equal(n, 1)
  clearPayTimeRead()
}
// 급여 저장 한 곳(salary-fill)에 AI 읽기를 넘기면 그 값이 ingest_job 한 입구로 간다. AI 오류는 칸을 쓰지 않고 그대로 던진다(그 공고만 실패 → 다음 실행에 다시).
{
  clearPayTimeRead()
  const q = []; const client = { query: async (sql, params) => { q.push(params); return { rows: [{ job_id: 9 }] } } }
  const job = { id: 9, origin: 'crawler', salary: '', source_text: yz, images: [] }
  const got = await fillSalary(client, job, null, 'refresh', aiSalaryReader(say({ pay: ['Ca ngày: 380.000đ / 11 giờ', 'Ca đêm: 410.000đ / 11 giờ'], period: 'day', hours: [], shift: null })))
  assert.ok(got && got.salary.includes('410.000đ')); assert.equal(JSON.parse(q[0][0]).salary_period, 'day')
  clearPayTimeRead()
  const none = []; const c2 = { query: async (...a) => { none.push(a); return { rows: [{ job_id: 9 }] } } }
  await assert.rejects(fillSalary(c2, job, null, 'refresh', aiSalaryReader(async () => { throw new Error('AI HTTP 529') })), /529/)
  assert.equal(none.length, 0, 'AI 오류면 DB를 부르지 않음')
  // 사람이 쓴 관리자 값은 AI를 부르지도 않음(정책을 먼저 봄)
  let asked = 0
  await fillSalary(c2, { ...job, origin: 'admin', salary: '5 triệu' }, null, 'refresh', aiSalaryReader(async () => { asked++; return {} }))
  assert.equal(asked, 0)
  clearPayTimeRead()
}
const p = PAY_TIME_PROMPT('POST', 'PIC')
assert.ok(p.includes('POST') && p.includes('PIC') && /Not pay: allowances/i.test(p) && /interview times/i.test(p) && /make a range/i.test(p))
console.log('read-pay-time-ai: 시험 통과')

// 직무별 급여 짝(대표 2026-12-26, role-pay.mjs) — 직무·급여·둘을 잇는 구절이 원문 글자 그대로일 때만 인정
{
  const { checkRolePay, rolePayNote, fillRolePay, readRolePayByAi } = await import('./role-pay.mjs')
  // 운영 #8602 원문(번호 제외): 직무 이름표 줄 아래에 급여·시간
  const post = 'NHÀ HÀNG HÀN QUỐC TUYỂN DỤNG NHÂN VIÊN\n • Vị trí tuyển: Phục Vụ ( Nữ ) partime\n Lương: 35k/h\n Thời gian: 16h-23h\n• Vị trí tuyển: Phụ Bếp (Nam)\n Lương: 8.000.000- 10.000.000\n Thời gian: 15:30-23:30'
  const waiter = { role: 'Phục Vụ ( Nữ ) partime', pay: '35k/h', quote: 'Phục Vụ ( Nữ ) partime\n Lương: 35k/h' }
  const cook = { role: 'Phụ Bếp (Nam)', pay: '8.000.000- 10.000.000', quote: 'Phụ Bếp (Nam)\n Lương: 8.000.000- 10.000.000' }
  const ok = checkRolePay({ items: [waiter, cook] }, post)
  assert.equal(ok.reason, 'ok')
  assert.equal(rolePayNote(ok.items), 'Phục Vụ ( Nữ ) partime: 35k/h\nPhụ Bếp (Nam): 8.000.000- 10.000.000', '원문 글자 그대로 — 단위를 지어내지 않음')
  const why = (items) => { const r = checkRolePay({ items }, post); assert.deepEqual(r.items, []); return r.reason }
  assert.equal(why([{ ...waiter, pay: '40k/h' }, cook]), 'not_in_source', '지어낸 금액')
  assert.equal(why([{ ...waiter, quote: 'Phục Vụ ( Nữ ) partime Lương: 8.000.000- 10.000.000', pay: cook.pay }, { ...cook, pay: '35k/h', quote: 'x' }]), 'pair_not_in_source', '원문에 없는 연결')
  assert.equal(why([{ role: waiter.role, pay: cook.pay, quote: post.slice(post.indexOf('Phục Vụ'), post.indexOf('\n Thời gian: 15')) }, { role: cook.role, pay: '35k/h', quote: post.slice(post.indexOf('Phục Vụ'), post.indexOf('\n Thời gian: 15')) }]), 'pair_crosses_role', '서로 바뀐 짝')
  assert.equal(why([waiter]), 'not_by_role', '직무 하나뿐')
  assert.equal(why([waiter, waiter]), 'same_role_twice')
  // 여러 직무가 같은 급여를 나눠 쓰는 줄은 통과
  const shared = 'Phục vụ, Pha chế: 25k/h\nBếp: 9 triệu'
  assert.equal(checkRolePay({ items: [{ role: 'Phục vụ, Pha chế', pay: '25k/h', quote: 'Phục vụ, Pha chế: 25k/h' }, { role: 'Bếp', pay: '9 triệu', quote: 'Bếp: 9 triệu' }] }, shared).reason, 'ok')
  await assert.rejects(readRolePayByAi(post, async () => ({})), /bad_answer/)
  // 저장 없는 시험은 DB에 아무것도 쓰지 않고, 저장은 급여 메모 칸만 보낸다
  const run = async (write, asked) => { const q = []; const client = { query: async (sql, v) => { q.push([sql, v]); return { rows: /from public\.local_jobs/.test(sql) ? [{ id: 8602, origin: 'crawler', active: true, source_text: post, images: null, asked }] : [{ job_id: 8602 }] } } }
    const r = await fillRolePay(client, { write, read: (t) => readRolePayByAi(t, async () => ({ items: [waiter, cook] })), log: () => {} }); return { q, r } }
  const dry = await run(false); assert.equal(dry.q.length, 1); assert.equal(dry.r.ok, 1)
  const wet = await run(true); const sent = JSON.parse(wet.q[1][1][0])
  assert.deepEqual(sent.update_fields, ['salary_note'], '급여 칸·상세요강은 건드리지 않음'); assert.ok(!('salary' in sent) && !('description' in sent))
  const stored = JSON.parse(wet.q[2][1][1]).merge.role_pay
  assert.equal((await run(true, stored.hash)).q.length, 1, '같은 원문은 다시 묻지 않음')
  console.log('role-pay: 직무·급여 짝 원문 대조·저장 없는 시험 통과')
}
