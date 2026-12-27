// 근무일 AI 읽기(Lee 2026-12-10 "근무일은 표현 규칙이 아니라 등록 전 AI가 원문 전체의 문맥을 이해해 뽑는다") — 회사 이름(read-company-ai)·직업분류(read-occupation-ai)와 같은 틀.
// 받는 곳(api/intake — src/lib/intakeEngine.ts)과 저장 뒤 보완(detail-fill)이 이 함수 한 곳을 쓴다. 표현 정규식은 쓰지 않는다.
// 지어낸 말만 막는다: 답이 원문 글자 그대로 있어야 인정(회사 이름 읽기와 같은 원문 대조). 원문에 근무일이 없으면 null → 빈칸(채우지 않음).
// 무엇이 근무일인지는 지시문 한 곳이 정한다(2026-12-10 운영 첫 실행: 요일이 붙은 일당 줄·주말 가능자 우대 문장을 근무일로 답한 3건 — 급여·우대 조건은 근무일이 아님).
// 같은 날 운영 원문 다시 읽기(company-reread workdays): 근무일과 다른 내용이 한 줄에 섞이면 줄 전체를 옮김(교대 가능 조건·연장근무 수당 배율) → 근무일 부분만 옮기게 함.
// 입력(stdin JSON): {"text": "<원문(+포스터 글자)>"}. 출력(stdout JSON): {"work_days","reason"} — work_days가 ''이면 없음(reason: ai_none | ai_not_in_source).
// 오류(열쇠 없음·HTTP·잘림·JSON 깨짐)면 판정하지 않고 종료 코드 1 → 입구는 '지금 못 읽음'으로 두고 빈칸을 유지한다(없음으로 세지 않음).
// 실행: node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/read-workdays-ai.mjs < input.json
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { askJSON, READ_MAX_TOKENS } from './ai-ask.mjs'
import { inSource } from '../../src/lib/sourceVerbatim.ts'

export const WORKDAYS_PROMPT = (text) => `Read the Vietnamese job post below as a whole and find which days the hired person works (days per week, weekdays, days off, weekend work).
Answer with the shortest phrase from the post that states this, copied exactly as written. If the post states it in more than one place, join the exact phrases with " / ".
Rules:
- Copy characters exactly from the text. Do not translate, correct, summarize, or compute anything. Do not use outside knowledge.
- Answer only a statement of the hired person's own work schedule in days: how many days a week, which weekdays, which days off, weekend or rotating days off.
- A line or sentence often mixes the schedule with other things (pay, overtime, requirements). Copy only the part that states the schedule and leave the rest out.
- These are not working days, even when they name a day or a shift: pay, wages, day rates or allowances (e.g. a Sunday shift paid a certain amount);
  preferences or requirements about the candidate (e.g. priority for people who can work weekends or holidays, or a person who is able to work rotating shifts or weekends);
  overtime (extra overtime hours or overtime days and their pay rates or percentages); benefits; interview days; pay days;
  application deadlines; working hours; the company's opening hours.
- Answer null if the post does not say which days the person works.
Answer only JSON: {"work_days": "<exact text>" or null}

Post:
"""
${text}
"""`

/** AI 한 번 → 원문 대조. ask는 시험에서 바꿔 넣는다. 오류는 그대로 던진다(판정하지 않음). */
export async function readWorkDaysByAi({ text }, ask = (p) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true })) {
  const src = String(text ?? '').slice(0, 20000)
  const a = await ask(WORKDAYS_PROMPT(src))
  const w = a?.work_days
  if (w === null || w === undefined) return { work_days: '', reason: 'ai_none' }
  if (typeof w !== 'string') throw new Error('bad_answer')
  const parts = w.split(' / ').map((x) => x.trim()).filter(Boolean)
  if (!parts.length || !parts.every((x) => inSource(x, src))) return { work_days: '', reason: 'ai_not_in_source' }  // 지어낸 말 차단: 모든 조각이 원문에 있어야 함
  return { work_days: parts.join(' / ').slice(0, 300), reason: 'ok' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    process.stdout.write(JSON.stringify(await readWorkDaysByAi(input)))
  } catch (e) {
    // 원문·열쇠는 출력하지 않는다. 오류 종류만.
    console.error('work_days_ai_unavailable', String(e?.message ?? '').slice(0, 80))
    process.exit(1)
  }
}
