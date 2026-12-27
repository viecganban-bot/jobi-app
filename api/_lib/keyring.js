import { timingSafeEqual } from 'node:crypto'

// 보안 열쇠 확인 한 곳(작업 그룹 #1503 4단계, 대표 2026-12-14 A안 — 서버 열쇠·출입증 확인을 공통 모듈로).
// 누가 무엇을 열 수 있는지(권한 구분)는 바꾸지 않는다: 수집기 = 받기 전용 열쇠(api/intake), 위치 확인 = 서버 열쇠·DB 출입증(api/location-hook),
// 관리자 = 로그인한 관리자 계정(api/admin), 문서 판독 = 전용 출입증(api/parse/cty-kda). 이 모듈은 그 확인을 하는 같은 함수들만 모은다.
// 열쇠 값은 돌려주지도 기록하지도 않는다. 비교는 길이가 다르면 바로 거짓, 같으면 시간 일정 비교.

/** 요청의 "Authorization: Bearer <값>"에서 값. 없거나 모양이 다르면 ''. */
export function bearerToken(req) {
  const value = req?.headers?.authorization ?? req?.headers?.Authorization ?? ''
  return typeof value === 'string' && value.startsWith('Bearer ') ? value.slice(7).trim() : ''
}

/** 두 비밀 글자가 같은가(시간 일정 비교). 기대값이 비어 있으면 언제나 거짓(설정 안 된 열쇠로 열리지 않게). */
export function sameSecret(given, want) {
  if (typeof want !== 'string' || !want || typeof given !== 'string' || !given) return false
  const a = Buffer.from(given), b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 이름 붙은 열쇠 목록 "이름:열쇠,이름2:열쇠2"에서 맞는 이름(없으면 null). 수집기마다 따로 주고 따로 뺄 수 있게.
 *  이름 모양이 다르거나 열쇠가 짧은 항목은 쓰지 않는다. 모든 항목을 끝까지 비교한다(먼저 맞았다고 일찍 끝내지 않음). */
export function namedKey(token, raw, minLength = 32) {
  const given = String(token ?? '')
  let found = null
  for (const entry of String(raw ?? '').split(',')) {
    const at = entry.indexOf(':')
    const name = at > 0 ? entry.slice(0, at).trim() : '', key = at > 0 ? entry.slice(at + 1).trim() : ''
    if (!/^[a-z0-9_-]{1,40}$/.test(name) || key.length < minLength) continue
    if (sameSecret(given, key) && found === null) found = name
  }
  return found
}

/** 로그인 출입증(사용자 토큰)의 계정 — 서버 열쇠로 연 DB 손님(db.auth.getUser). 확인 실패는 오류로 던진다. */
export async function tokenUser(db, token) {
  const { data, error } = await db.auth.getUser(token)
  if (error || !data?.user) throw new Error('Invalid access token')
  return data.user
}

/** 관리자 계정인가(app_metadata.role === 'admin' — 사용자가 고칠 수 없는 칸). */
export const isAdmin = (user) => user?.app_metadata?.role === 'admin'
