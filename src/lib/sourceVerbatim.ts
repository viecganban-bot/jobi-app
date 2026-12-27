// AI 답의 원문 대조 한 곳(작업 그룹 #1503 3-2) — "원문에 글자 그대로 있어야 인정"(지어낸 값 차단)의 비교 기준.
// 주소(locationPrecheck)·근무일(read-workdays-ai)·고치기 제안(jobRepair)이 같은 줄을 각자 적어 두던 것을 합쳤다.
// 기준은 그대로다: 대소문자·공백(줄바꿈 포함)만 무시한다. 성조·글자·낱말 순서가 다르면 다른 글자다 — 넓히려면 대표 결정이 필요하다.
// 합치지 않은 곳:
//  - 급여·근무시간(read-pay-time-ai): 기준은 같다. 그 파일은 급여·근무시간 다시 읽기 지문(scripts/ocr/fill-scope.mjs fillStamps)에 들어 있어
//    한 줄만 바꿔도 기존 공고를 AI로 다시 읽는다 — 기존 공고를 바꾸지 않으려고 그대로 둔다.
//  아래 두 곳은 기준이 달라 합치면 느슨해지거나 어긋난다:
//  - 회사 이름(companyReader.checkAiCompany): 낱말 경계까지 본다("AN" ⊂ "BAN" 불인정) — 더 엄격한 기준이라 그대로 둔다.
//  - 직업분류 근거(read-occupation-ai): DB 공개 게이트(R8)와 같은 기준(공백도 그대로)이라 그대로 둔다.
export const foldSource = (s: unknown): string => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/** answer가 source에 글자 그대로(대소문자·공백만 무시) 있는가. 빈 답은 없음. */
export const inSource = (answer: unknown, source: unknown): boolean => {
  const k = foldSource(answer)
  return !!k && foldSource(source).includes(k)
}

// 꾸밈 글자(수학 굵은 글꼴 𝐓𝐫𝐚̂̀𝐧·전각 문자)를 보통 글자로(대표 2026-12-17 ⑤, Facebook 원문 26 "𝟏𝟐𝟗 𝐓𝐫𝐚̂̀𝐧 𝐇𝐮̛𝐧𝐠 Đ𝐚̣𝐨"):
//  AI는 보통 글자로 답하는데 원문은 꾸밈 글자라 '원문에 글자 그대로' 대조에서 떨어졌다. 두 범위의 글자만 바꾸고, 바꾼 글이면 성조 부호를 붙여 쓴다(NFC).
//  그 밖의 글자·성조·낱말 순서는 건드리지 않는다(대조 기준은 그대로). 받는 곳이 판정 전에 한 번 쓴다(원문 보관은 그 전이라 원래 글자 그대로 남는다).
const STYLED = /[\u{1D400}-\u{1D7FF}\u{FF01}-\u{FF5E}]/gu
export const plainLetters = (s: string): string => {
  const out = s.replace(STYLED, (c) => c.normalize('NFKC'))
  return out === s ? s : out.normalize('NFC')
}
