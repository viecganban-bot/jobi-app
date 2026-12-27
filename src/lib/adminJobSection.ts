// 관리자 공고 목록의 구역 판정(대표 2026-12-19). 결정이 끝난 중복은 더 처리할 것이 없어 종료·숨김이다(대표 2026-12-26) — 아직 고르지 않은 중복 의심은 처리 필요에 남는다.
// 등록 뒤 14일이 지난 비공개 공고도 종료·숨김이다(대표 2026-12-27) — 화면 분류만이고 DB는 바꾸지 않는다.
export type AdminJobState = { id: number; active: boolean; admin_hidden: boolean; application_deadline: string | null; created_at: string }
export const NO_DUPLICATES: ReadonlySet<number> = new Set()
export const STALE_DAYS = 14

/** 등록일에서 day(YYYY-MM-DD)까지 14일이 지났는가. 날짜를 못 읽으면 아니다. */
const isStale = (createdAt: string, day: string) => Date.parse(day) - Date.parse(createdAt.slice(0, 10)) > STALE_DAYS * 86_400_000

/** 비공개 공고가 종료·숨김인 이유(없으면 처리 필요).
 *  decidedDuplicates = 중복으로 결정된 번호, suspects = 아직 고르지 않은 중복 의심 번호(관리자 서버가 준 목록 — 브라우저는 중복 칸을 직접 읽지 못한다).
 *  suspects가 null = 아직 못 읽음 → 의심 공고를 감추지 않게 14일 분류를 하지 않는다. */
export function closedReason(job: AdminJobState, day: string, decidedDuplicates: ReadonlySet<number> = NO_DUPLICATES, suspects: ReadonlySet<number> | null = null): 'hidden' | 'duplicate' | 'expired' | 'stale' | null {
  if (job.admin_hidden) return 'hidden'
  if (job.active) return null
  if (decidedDuplicates.has(job.id)) return 'duplicate'
  if (job.application_deadline && job.application_deadline.slice(0, 10) < day) return 'expired'
  return suspects && !suspects.has(job.id) && isStale(job.created_at, day) ? 'stale' : null
}

export function jobSection(job: AdminJobState, day: string, decidedDuplicates: ReadonlySet<number> = NO_DUPLICATES, suspects: ReadonlySet<number> | null = null): 'todo' | 'live' | 'closed' {
  return closedReason(job, day, decidedDuplicates, suspects) ? 'closed' : job.active ? 'live' : 'todo'
}
