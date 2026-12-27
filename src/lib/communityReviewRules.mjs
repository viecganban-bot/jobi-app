// 회사 평가 기본 규칙(대표 2026-12-27) — 화면(미리 알림)과 서버(api/community-review.js)가 같이 쓴다. 글자 수·반복만 본다.
// 회사 이야기인지는 AI가 보고, 나쁜 평가라는 이유로는 막지 않는다.
export const REVIEW_MIN = 30
export const REVIEW_MAX = 1000
const words = (s) => new Set(String(s ?? '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
const plain = (s) => [...words(s)].join(' ')
/** 의미 있게 쓴 모양인가: 서로 다른 낱말 5개·글자 8가지 이상('hahaha', 'asdf asdf'는 아님). */
const written = (s) => words(s).size >= 5 && new Set(plain(s).replace(/ /g, '')).size >= 8

/** 거절 이유('' = 통과). short: 짧음 · junk: 반복·의미 없는 글자 · same: 두 칸이 같은 말 */
export function reviewTextProblem({ pros, cons }) {
  for (const t of [pros, cons]) {
    const s = String(t ?? '').trim()
    if (s.length < REVIEW_MIN) return 'short'
    if (s.length > REVIEW_MAX || !written(s)) return 'junk'
  }
  return plain(pros) === plain(cons) ? 'same' : ''
}
