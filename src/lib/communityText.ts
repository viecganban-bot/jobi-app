// 커뮤니티 글 번역의 열쇠 규칙(대표 2026-12-27) — 번역 실행기(scripts/translate/community-translate.mjs)와 화면(useCommunityTranslation)이 같이 쓴다.
// 줄마다 따로 번역한다. 앞 글머리(•·-)와 빈 줄은 그대로 두고, 번역이 없는 줄은 원문 그대로 보인다.
import { trKey } from './jobTranslation'

/** 번역할 줄(중복 없음). 글자가 없는 줄·지나치게 긴 줄은 뺀다. */
export const communityLines = (texts: (string | null | undefined)[]): string[] =>
  [...new Set(texts.flatMap((t) => (t ?? '').split('\n')).map(trKey))].filter((k) => k.length <= 1500 && /\p{L}{2,}/u.test(k))

/** 저장된 짝으로 글 전체를 바꾼다. */
export const translateLines = (text: string, pairs: Record<string, string> | undefined): string =>
  pairs ? text.split('\n').map((line) => { const v = pairs[trKey(line)]; return v ? (line.match(/^\s*(?:[-•*+]\s+)?/)?.[0] ?? '') + v : line }).join('\n') : text
