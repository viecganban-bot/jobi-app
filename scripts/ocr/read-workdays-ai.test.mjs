// 근무일 AI 읽기 시험 — AI 호출은 가짜(ask)로 바꿔 넣는다: 원문 글자 그대로만 인정·없음·지어낸 말 차단·오류는 그대로 던짐.
import assert from 'node:assert/strict'
import { readWorkDaysByAi, WORKDAYS_PROMPT } from './read-workdays-ai.mjs'

const post = 'Jollibee tuyển nhân viên phục vụ. Ca sáng 7h-15h, làm 6 ngày/tuần, nghỉ 1 ngày luân phiên. Phỏng vấn thứ 2 hàng tuần.'
const say = (v) => async () => ({ work_days: v })

assert.deepEqual(await readWorkDaysByAi({ text: post }, say('làm 6 ngày/tuần, nghỉ 1 ngày luân phiên')), { work_days: 'làm 6 ngày/tuần, nghỉ 1 ngày luân phiên', reason: 'ok' })
assert.deepEqual(await readWorkDaysByAi({ text: post }, say('làm 6 ngày/tuần / nghỉ 1 ngày luân phiên')), { work_days: 'làm 6 ngày/tuần / nghỉ 1 ngày luân phiên', reason: 'ok' })
assert.deepEqual(await readWorkDaysByAi({ text: post }, say('làm 5 ngày/tuần')), { work_days: '', reason: 'ai_not_in_source' })        // 지어낸 말은 인정하지 않음
assert.deepEqual(await readWorkDaysByAi({ text: post }, say('làm 6 ngày/tuần / làm 7 ngày')), { work_days: '', reason: 'ai_not_in_source' }) // 한 조각이라도 원문에 없으면 인정하지 않음
assert.deepEqual(await readWorkDaysByAi({ text: post }, say('lam 6 ngay/tuan')), { work_days: '', reason: 'ai_not_in_source' })        // 성조가 다르면 원문 글자가 아님(원문 대조 한 곳 sourceVerbatim, 기준 그대로)
assert.deepEqual(await readWorkDaysByAi({ text: post }, say(null)), { work_days: '', reason: 'ai_none' })                                   // 원문에 없으면 빈칸
await assert.rejects(readWorkDaysByAi({ text: post }, say(6)), /bad_answer/)
await assert.rejects(readWorkDaysByAi({ text: post }, async () => { throw new Error('no_json') }), /no_json/)                              // 오류는 '없음'으로 세지 않음
assert.ok(WORKDAYS_PROMPT(post).includes(post) && /null/.test(WORKDAYS_PROMPT(post)))
// 무엇이 근무일이 아닌지는 지시문이 정한다(2026-12-10 운영: 요일이 붙은 일당 줄·주말 가능자 우대를 근무일로 답함) — 급여·우대 조건을 근무일에서 빼라는 말이 지시문에 있어야 함
assert.ok(/not working days/i.test(WORKDAYS_PROMPT(post)) && /pay, wages, day rates/i.test(WORKDAYS_PROMPT(post)) && /preferences or requirements about the candidate/i.test(WORKDAYS_PROMPT(post)))
// 같은 날 운영 원문 다시 읽기: 한 줄에 섞인 교대 가능 조건·연장근무 수당 배율까지 옮김 — 근무일 부분만 옮기라는 말과 연장근무가 지시문에 있어야 함
assert.ok(/Copy only the part that states the schedule/i.test(WORKDAYS_PROMPT(post)) && /overtime/i.test(WORKDAYS_PROMPT(post)) && /able to work rotating shifts or weekends/i.test(WORKDAYS_PROMPT(post)))
console.log('read-workdays-ai: 시험 통과')
