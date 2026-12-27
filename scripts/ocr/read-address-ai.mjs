// 근무지 주소 AI 읽기(Lee 2026-12-10 "주소·급여·근무시간도 AI로 — 진행해") — 회사 이름(read-company-ai, 결정 0010)·근무일(read-workdays-ai)과 같은 틀.
// 받는 곳(api/intake — src/lib/intakeEngine.ts)이 위치 확인보다 먼저 부른다. 어느 줄이 '구직자가 찾아갈 곳'인지는 AI가 원문 전체의 문맥으로 정한다(이름표 낱말 규칙으로 이끌지 않음).
// 막는 것은 하나뿐: 답의 주소마다 원문(사이트 근무지 칸 + 본문 + 포스터 글자)에 글자 그대로 있어야 인정(지어낸 주소 차단). 서버(locationPrecheck.precheckWorkplaces)도 같은 대조를 한 번 더 한다.
// 규칙 판독기(src/lib/addressReader.ts)는 지우지 않는다 — AI를 거치지 않는 경로(다시 수집 지점 가르기·관리자 초안 등)의 읽기로 남는다.
// 입력(stdin JSON): {"text": "<원문(+포스터 글자)>", "site": ["<사이트 근무지 칸>", ...]}. 출력(stdout JSON): {"addresses": [...], "reason"} — 빈 목록이면 원문에 찾아갈 곳 주소 없음(ai_none | ai_not_in_source).
// 오류(열쇠 없음·HTTP·잘림·JSON 깨짐)면 판정하지 않고 종료 코드 1 → 입구는 '지금 확인 못 함'으로 보류(다음 수집 때 다시). 오류를 '주소 없음'으로 세지 않는다.
// 실행: node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/read-address-ai.mjs < input.json
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { askJSON, READ_MAX_TOKENS } from './ai-ask.mjs'
import { aiAddressesInSource } from '../../src/lib/locationPrecheck.ts'

export const ADDRESS_PROMPT = (text) => `Read the Vietnamese job post below as a whole and find the address of each place the hired person is told to go to work.
Rules:
- Copy each address exactly as it is written in the text, from the place or building name (shop, store, warehouse, factory, distributor, building) through the street, ward/commune, district and province that are written with it. Do not translate, correct, reorder or complete it. Do not join words from different lines. Do not use outside knowledge.
- One entry per different physical place. If the same place is written more than once, answer the most complete writing once.
- If one line lists several different places (for example several shops or streets separated by commas, each one a separate store — not the parts of one address such as street, ward and province), answer each place as its own entry, copying each part exactly as written; do not answer the whole list as one address. When a list of a chain's shops gives only street or area names and writes the town once at the end (for example "Shop system: A, B, C (Town)"), answer A, B and C each exactly as written at its own spot — do not copy the town onto the other entries (that text is not written there) — and do not treat such a shop list as a recruiting area.
- If the post gives no workplace but tells applicants where to go for the interview or to apply in person, answer that place.
- Do not answer: the head office or registered office when the work is elsewhere; contact lines (phone, Zalo, email, fanpage — an "Địa chỉ" line giving the hiring shop's or workplace's own address is the workplace even when it is written next to the contacts, unless the post says the work is elsewhere); places the candidate should live near or travel routes; a recruiting area that is only a province or district list; the company's other branches that this post does not hire for.
- If only a province, district or ward is written for the workplace (no more detail), answer that as written.
- An industrial park named as the site of the jobs (for example "KCN <name> <number>" standing in the headline or opening line) is a workplace: answer the park name with the area written next to it.
- Answer an empty list if the post says nothing about where the work is.
- For each workplace with an explicit map link, latitude/longitude pair or Plus Code, copy that exact value into pins together with its exact address from addresses. Never use a separate interview or recruitment pin. Use an empty address for a pin-only workplace.
Answer only JSON: {"addresses": ["<exact text>", ...], "pins": [{"address": "<exact address>", "value": "<exact map reference>"}]}

Post:
"""
${text}
"""`

/** 사이트 근무지 칸 + 원문을 AI가 읽을 한 덩이로(칸 값은 이름표를 붙여 앞에 둔다 — 원문 대조도 이 덩이로 한다). */
export function addressPost(text, site = []) {
  const rows = (Array.isArray(site) ? site : []).filter((x) => typeof x === 'string' && x.trim())
  return [...rows.map((a) => `Địa chỉ làm việc: ${a.trim()}`), String(text ?? '')].filter((x) => x.trim()).join('\n').slice(0, 20000)
}

/** AI 한 번 → 원문 대조. ask는 시험에서 바꿔 넣는다. 오류는 그대로 던진다(판정하지 않음). */
export async function readAddressesByAi({ text, site = [] }, ask = (p) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true })) {
  const post = addressPost(text, site)
  const a = await ask(ADDRESS_PROMPT(post))
  const list = a?.addresses
  if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new Error('bad_answer')
  const said = list.map((x) => x.trim()).filter(Boolean)
  const kept = aiAddressesInSource(said, post)
  const pins = (Array.isArray(a.pins) ? a.pins : []).filter(p => typeof p?.value === 'string'
    && p.value.trim() && p.value.length <= 2048 && post.includes(p.value)
    && (kept.includes(p.address) || (!said.length && p.address === '')))
    .map(({ address, value }) => ({ address, value }))
  return { addresses: kept, ...(pins.length && { pins }), reason: !said.length ? 'ai_none' : !kept.length ? 'ai_not_in_source' : kept.length === said.length ? 'ok' : 'partial' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    process.stdout.write(JSON.stringify(await readAddressesByAi(input)))
  } catch (e) {
    // 원문·열쇠는 출력하지 않는다. 오류 종류만.
    console.error('address_ai_unavailable', String(e?.message ?? '').slice(0, 80))
    process.exit(1)
  }
}
