// 지도 후보 대조 AI 읽기(대표 2026-12-24 "Zalo에 적용") — 회사 이름·주소·직업분류 읽기와 같은 틀(ai-ask).
// 글자 규칙이 못 찾은 근무지의 Google 후보 가운데 글이 말하는 바로 그 곳이 있는지 AI가 고른다(autoLocationResolver resolveByAi, 모든 수집원).
// 막는 것: 답은 실제 지도 후보의 번호만(좌표·이름을 지어낼 수 없음), 까닭은 정해진 말만(원문 글자가 답에 실리지 않음).
import { askJSON, READ_MAX_TOKENS } from './ai-ask.mjs'

export const PLACE_WHY = ['same_place', 'other_place', 'several', 'not_enough']

export const PLACE_PROMPT = ({ company, workplace, address, candidates, text }) => `A Vietnamese job post names a workplace. A map search returned the numbered places below. Decide which one, if any, is the exact physical place this post tells the hired person to go to.
Rules:
- Read the post as a whole. Judge by meaning, not spelling: missing words such as Phường, Xã, Đường or KCN, missing commas, missing accents, abbreviations, and the ward/district/province names used before and after the 2025 mergers can all describe the same place.
- Choose a place only if it is the hiring company (or the named workplace) at the location written in the post, or if it is exactly the building or street address (same number and same street, same area) written in the post.
- Do not choose: a different company that only shares common words or the same industrial park; another branch, factory, lot or street number than the one in the post; a place that is only the area, ward, street or industrial park itself; a head office when the post says the work is elsewhere.
- Sister companies are different companies: if the names share a group name but differ in another meaningful word or number (for example "ABC CBS" and "ABC High Speed", or "ABC" and "ABC 3"), do not choose unless the post itself uses that other name or the exact lot or street number matches.
- If two or more places fit equally, answer "several". If the post does not say enough to be sure, answer "not_enough". When in doubt, do not choose.
Answer only JSON: {"pick": <number of the place, or 0 for none>, "why": "same_place" | "other_place" | "several" | "not_enough"}

Company read from the post: ${company || '-'}
Workplace name read from the post: ${workplace || '-'}
Address read from the post: ${address || '-'}

Map places:
${candidates.map((c, i) => `${i + 1}. ${c}`).join('\n')}

Post:
"""
${String(text ?? '').slice(0, 20000)}
"""`

/** 후보 글자 목록에서 고른 번호(0 = 없음)와 까닭. 후보가 없으면 부르지 않는다(null). 답 모양이 틀리면 오류 — '없음'으로 세지 않는다. */
export async function readPlaceByAi(input, ask = (p) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true })) {
  if (!input.candidates?.length) return null
  const a = await ask(PLACE_PROMPT(input))
  if (!Number.isInteger(a?.pick) || a.pick < 0 || a.pick > input.candidates.length || !PLACE_WHY.includes(a.why)) throw new Error('bad_answer')
  // 고른 번호와 까닭이 어긋나면(골라 놓고 '모르겠다') 고르지 않은 것으로 본다
  return { pick: a.why === 'same_place' ? a.pick : 0, why: a.why }
}
