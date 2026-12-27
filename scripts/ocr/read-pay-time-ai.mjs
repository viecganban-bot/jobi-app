// 급여·근무시간 AI 읽기(Lee 2026-12-10 "급여·근무시간도 AI로 — 진행해") — 회사 이름(read-company-ai, 결정 0010)·근무일(read-workdays-ai)과 같은 틀.
// 저장 뒤 보완(scripts/ocr/salary-fill.mjs·detail-fill.mjs)이 부른다. 무엇이 급여·근무시간인지는 AI가 원문 전체의 문맥으로 정한다(금액·시각 낱말 규칙으로 이끌지 않음).
// 막는 것은 하나뿐: 답의 급여·근무시간 글자마다 원문(본문 + 포스터 글자)에 글자 그대로 있어야 인정(지어낸 값 차단). 계산·합치기·범위 만들기 없음.
// 같은 원문은 한 실행 안에서 한 번만 부른다(급여 칸과 근무시간 칸이 같은 답을 나눠 씀).
// 규칙 판독기(src/lib/salaryReader.ts·jobDescriptionExtract.readWorkTime)는 지우지 않는다 — AI를 거치지 않는 경로(관리자 초안·운영 비교 스크립트·검사표)에 남는다.
// 오류(열쇠 없음·HTTP·잘림·JSON 깨짐)는 그대로 던진다 → 부르는 쪽이 '지금 못 읽음'으로 두고 칸을 바꾸지 않는다(없음으로 세지 않음).
import { createHash } from 'node:crypto'
import { askJSON, READ_MAX_TOKENS } from './ai-ask.mjs'
import { MULTI_ROLE_SALARY } from '../../src/lib/salaryReader.ts'

export const PAY_TIME_PROMPT = (post, poster) => `Read the Vietnamese job post below as a whole and find (1) the pay the hired person gets and (2) the working hours.
Use the post text first. Use the poster text only for an item the post text does not state.
Rules:
- Copy every value exactly as it is written in the text. Do not translate, correct, compute, convert, add up, round, or make a range from separate numbers. Do not use outside knowledge.
- pay: the wage or income statement for the job (e.g. a monthly salary range, a daily or hourly rate, "thỏa thuận"). Copy the shortest phrase that states the amount with its unit and pay period as written.
  If different jobs in the post have different pay, give one phrase per job and set "pay_by_role": true.
  If different shifts of the same job have different pay (e.g. day shift and night shift), give one phrase per shift and set "pay_by_role": false.
  Not pay: allowances, bonuses, overtime rates, meal or travel support, deposits, fees, salary increase promises.
- period: the pay period of the pay you copied: "hour", "day" (per day or per shift), "month", or null if the text does not say.
- hours: the clock times or the length of the working day or shift, as written (e.g. "8h - 17h", "Ca ngày 7h30-19h30", "11 tiếng"). One entry per different shift or time range.
  If different jobs or different weekdays have different hours, set "hours_by_role": true.
  Not working hours: interview times, break times, application deadlines, the company's opening hours when the post does not say they are the worker's hours.
- shift: "day", "night", "rotating" (the worker changes between shifts or works both day and night shifts) or null if the text does not say. shifts: the number of rotating shifts (2 or 3) if written, otherwise null.
- Use an empty list or null for anything the text does not state.
Answer only JSON: {"pay": ["<exact text>", ...], "pay_by_role": true|false, "period": "hour"|"day"|"month"|null, "hours": ["<exact text>", ...], "hours_by_role": true|false, "shift": "day"|"night"|"rotating"|null, "shifts": 2|3|null}

Post text:
"""
${post}
"""

Poster text:
"""
${poster}
"""`

const fold = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
const PERIODS = new Set(['hour', 'day', 'month'])
const SHIFTS = new Set(['day', 'night', 'rotating'])
const strings = (v) => {
  if (v === null || v === undefined) return []
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new Error('bad_answer')
  return [...new Map(v.map((x) => x.trim()).filter(Boolean).map((x) => [fold(x), x])).values()]
}

/** AI 한 번 → 원문 대조. ask는 시험에서 바꿔 넣는다. 오류는 그대로 던진다(판정하지 않음).
 *  돌려줌: { salary: {salary, period, evidence} | null, work: {hours?, shiftType?, rotatingShifts?}, reason } — readSalary·readWorkTime과 같은 모양. */
export async function readPayTimeByAi({ text, poster = '' }, ask = (p) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true })) {
  const post = String(text ?? '').slice(0, 20000), pic = String(poster ?? '').slice(0, 20000)
  const a = await ask(PAY_TIME_PROMPT(post, pic))
  if (!a || typeof a !== 'object') throw new Error('bad_answer')
  const inPost = (x) => fold(post).includes(fold(x)), inPoster = (x) => fold(pic).includes(fold(x))
  const pay = strings(a.pay), hours = strings(a.hours)
  const reasons = []
  // 급여: 한 조각이라도 원문에 없으면 전부 불인정(지어낸 값이 섞인 답은 믿지 않음 — 근무일 읽기와 같은 기준)
  let salary = null
  if (pay.length && !pay.every((x) => inPost(x) || inPoster(x))) reasons.push('pay_not_in_source')
  else if (pay.length) {
    const period = PERIODS.has(a.period) ? a.period : null
    const fromPoster = !pay.some(inPost)
    salary = a.pay_by_role === true && pay.length >= 2
      ? { salary: MULTI_ROLE_SALARY, period: null, evidence: pay }   // 직무마다 다름: 숫자를 합치지 않는다(Lee 2026-10-28)
      : { salary: (fromPoster ? 'Theo poster: ' : '') + pay.join(' · '), period, evidence: pay }   // 교대별 금액은 각각 그대로(Lee 2026-12-09 #7520)
  }
  // 근무시간: 같은 기준. 직무·요일마다 다르면 공통 칸은 비운다(어느 직무 시간인지 잃지 않게, readWorkTime과 같은 처리).
  const work = {}
  if (hours.length && !hours.every((x) => inPost(x) || inPoster(x))) reasons.push('hours_not_in_source')
  else if (hours.length && a.hours_by_role !== true) work.hours = hours.join(', ').slice(0, 300)
  if (SHIFTS.has(a.shift)) {
    work.shiftType = a.shift
    if (a.shift === 'rotating' && (a.shifts === 2 || a.shifts === 3)) work.rotatingShifts = a.shifts
  }
  return { salary, work, reason: reasons.length ? reasons.join(',') : 'ok' }
}

// 같은 원문은 한 실행 안에서 한 번만(급여 단계·근무시간 단계·지점 형제 공고가 나눠 씀). 실패도 기억해 같은 실행에서 다시 부르지 않는다.
const READ = new Map()
export async function readPayTimeOnce(job, ask) {
  const text = String(job?.source_text ?? ''), poster = String(job?.ocr_text ?? '')
  const key = createHash('sha256').update(`${text}\n\u0000${poster}`).digest('hex')
  if (!READ.has(key)) READ.set(key, readPayTimeByAi({ text, poster }, ask))
  return READ.get(key)
}
export const clearPayTimeRead = () => READ.clear()

/** 급여 저장 한 곳(salary-fill)에 넘기는 읽기 — 원문·포스터 글자를 받아 AI 급여({salary, period, evidence} 또는 null). */
export const aiSalaryReader = (ask) => async (sourceText, posterText) => (await readPayTimeOnce({ source_text: sourceText, ocr_text: posterText }, ask)).salary
