// 회사 이름 AI 읽기(Lee 2026-12-07 "회사 이름은 AI가 읽는다") — 등록 입구(crawler/ingest_gateway.py)가 원문에서 이름을 읽어야 하는 공고(Facebook 등)에 위치 확인보다 먼저 부른다.
// 이름은 AI가 정한다(규칙 순서를 강제하지 않는다). 지어낸 이름만 막는다: 답이 원문 글자 그대로 있어야 인정(companyReader.checkAiCompany 한 곳).
// 입력(stdin JSON): {"text": "<원문(+포스터 글자)>"}. 출력(stdout JSON): {"name","reason"} — name이 ''이면 이름 없음(reason: ai_none | ai_not_in_source).
// 오류(열쇠 없음·HTTP·잘림·JSON 깨짐)면 판정하지 않고 종료 코드 1 → 입구는 '지금 확인 못 함'으로 보류(다음 수집 때 다시). 오류를 '이름 없음'으로 세지 않는다.
// 실행: node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/read-company-ai.mjs < input.json
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { askJSON, READ_MAX_TOKENS } from './ai-ask.mjs'
import { checkAiCompany } from '../../src/lib/companyReader.ts'

// #887 3차(v3) 지시문 그대로 — 예시 이름은 평가 사례에 없는 지어낸 이름(과적합 방지). 답은 이름 또는 null만.
export const PROMPT = (text) => `From the Vietnamese job post below, copy the name of the employer exactly as it is written in the text.
The employer is the company, shop, brand or recruitment agency that is hiring (if an agency posts, the agency).
Rules:
- Copy characters exactly from the text. Do not translate, correct, expand, or join words from different places. Do not use outside knowledge.
- If a business-type word is written as part of the name, keep it as written (e.g. "Nhà hàng Hoa Sen", "Công ty ABC Vina").
- Do not answer: a workplace location only (a mall, industrial park, street address) when the post does not say that place is the employer; a client or partner the employer works for; a slogan, greeting, headline or job title; salary words.
- Answer null only if no specific employer name is written anywhere in the text.
Several employers: if the post recruits for two or more different employers (different companies, shops or factories, each with its own job details), also list them in "employers", in the order they appear.
For each, "name" is its name and "start" is the first few words where its own part of the post begins, both copied exactly from the text.
"shared_from" is the first few words, copied exactly, where information shared by all of them begins after the last employer's part (for example the common contact line), or null.
Use "employers": null when the post recruits for one employer (one company with several branches or several positions is one employer).
Answer only JSON: {"company": "<exact text>" or null, "employers": [{"name": "<exact text>", "start": "<exact text>"}] or null, "shared_from": "<exact text>" or null}

Post:
"""
${text}
"""`

/** AI 한 번 → 원문 대조. ask는 시험에서 바꿔 넣는다. 오류는 그대로 던진다(판정하지 않음). */
export async function readCompanyByAi({ text }, ask = (p) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true })) {
  const src = String(text ?? '').slice(0, 20000)
  const a = await ask(PROMPT(src))
  const c = a?.company
  if (c !== null && c !== undefined && typeof c !== 'string') throw new Error('bad_answer')
  const got = checkAiCompany(c ?? null, src)
  // 고용주가 여럿인 글(대표 2026-12-17 ②): 업체마다 이름·시작 구절이 원문 글자 그대로 있어야 인정 — 하나라도 없으면 나누지 않는다(글 하나로 판정).
  const inSrc = (v) => typeof v === 'string' && v.trim().length >= 3 && src.normalize('NFC').toLowerCase().includes(v.normalize('NFC').trim().toLowerCase())
  const list = Array.isArray(a?.employers) ? a.employers : []
  const employers = list.length >= 2 && list.every((e) => inSrc(e?.name) && inSrc(e?.start))
    ? list.map((e) => ({ name: e.name.trim(), start: e.start.trim() })) : null
  return employers ? { ...got, employers, shared_from: inSrc(a?.shared_from) ? a.shared_from.trim() : null } : got
}

// 실제 근무지 이름 AI 읽기(Lee 2026-12-09 "소개소와 실제 근무지 구분"): 소개소·위탁 모집 글은 고용주(소개소)와 일하는 곳(브랜드·매장·공장)이 다르다. 고용주 이름은 위 읽기 그대로 두고
// (원문 회사 이름·소개소 표시는 바꾸지 않는다), 같은 모듈·같은 호출·같은 원문 대조(checkAiCompany)로 '일하는 곳의 이름'만 더 읽어 지도 검색어(companyPlaceSearch)에 쓴다.
// 위치를 못 찾았을 때 원문을 한 번 다시 판독하는 단계(받는 곳 intakeEngine)에서만 부른다 — 모든 공고에 AI를 더 부르지 않는다.
export const WORKPLACE_PROMPT = (text) => `From the Vietnamese job post below, copy the name of the shop, store, restaurant, brand or factory where the hired person will actually work, exactly as it is written in the text.
Answer only if that place is different from the employer that posts the ad (for example an agency recruiting staff for a store or a brand).
Rules:
- Copy characters exactly from the text. Do not translate, correct, expand, or join words from different places. Do not use outside knowledge.
- Do not answer an address, a street, a ward/district/city, an industrial park, a mall as a location only, or the employer itself.
- Answer null if the post does not name the place where the work is done.
Answer only JSON: {"workplace": "<exact text>" or null}

Post:
"""
${text}
"""`

/** AI 한 번 → 원문 대조. 지어낸 이름·고용주와 같은 이름은 '없음'. 오류는 그대로 던진다(판정하지 않음). */
export async function readWorkplaceByAi({ text, company = '' }, ask = (p) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true })) {
  const src = String(text ?? '').slice(0, 20000)
  const a = await ask(WORKPLACE_PROMPT(src))
  const w = a?.workplace
  if (w !== null && w !== undefined && typeof w !== 'string') throw new Error('bad_answer')
  const got = checkAiCompany(w ?? null, src)
  if (got.name && company && got.name.toLowerCase() === String(company).trim().toLowerCase()) return { name: '', reason: 'ai_same_as_employer' }
  return got
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    process.stdout.write(JSON.stringify(input.mode === 'workplace' ? await readWorkplaceByAi(input) : await readCompanyByAi(input)))
  } catch (e) {
    // 원문·열쇠는 출력하지 않는다. 오류 종류만.
    console.error('company_ai_unavailable', String(e?.message ?? '').slice(0, 80))
    process.exit(1)
  }
}
