// 인기 검색어 집계용 정규화(이슈 #1225). DB 함수 search_term_normalize / search_term_is_excluded 와 같은 규칙의 1차 걸러내기.
export const SEARCH_TERM_MIN = 2
export const SEARCH_TERM_MAX = 40

/** 소문자·공백 정리·성조 유지(NFC), 길이 제한. 집계하지 않을 모양이면 null. */
export function normalizeSearchTerm(raw: string): string | null {
  const t = raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  if (t.length < SEARCH_TERM_MIN || t.length > SEARCH_TERM_MAX) return null
  if (/[\u0000-\u001f\u007f<>@#$%^*=|\\{}[\]()"`~;:/?!,]/.test(t)) return null // 제어문자·기호·이메일 '@'
  if (t.replace(/\D/g, '').length >= 7) return null // 전화번호 형태
  if (/[a-z0-9]\.[a-z]{2,}/.test(t) || /(^| )(https?|www)/.test(t)) return null // 주소·링크 형태
  return t
}
