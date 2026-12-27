import { phonesIn, stripPhones } from './jobDetailSections.ts'

/** 대표 2026-12-08 전화번호 비노출: 화면 밖 공개 글(SSR 검색 요약·JSON-LD 설명)도 상세 화면과 같은 판정(jobDetailSections)으로 번호만 지운다. 번호뿐인 줄은 통째로 뺀다. */
export function withoutPhonesText(text: string): string {
  return String(text).split('\n').flatMap((line) => {
    const found = phonesIn(line)
    if (!found.length) return [line]
    const rest = stripPhones(line, new Set(found))
    return rest ? [rest] : []
  }).join('\n')
}
