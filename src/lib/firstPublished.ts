/** 공고 번호(sb-…) → 처음 공개된 시각(DB job_first_published). 다시 공개해도 처음 시각 그대로다. */
export type FirstPublished = ReadonlyMap<string, string>

/** 베트남 현지 날짜(UTC+7, 서머타임 없음) */
export const vietnamDay = (at: Date | string) => new Date(new Date(at).getTime() + 7 * 3_600_000).toISOString().slice(0, 10)

/** 새 일자리: 오늘을 포함해 최근 7일(베트남 날짜) 안에 처음 공개된 공고(대표 2026-12-24 — 오늘만으로는 거의 매일 비었음). 기록이 없으면 신규로 보지 않는다. */
export const NEW_DAYS = 7
export function isNewJob(id: string, published: FirstPublished, now: Date = new Date()): boolean {
  const at = published.get(id)
  if (!at) return false
  const days = (Date.parse(vietnamDay(now)) - Date.parse(vietnamDay(at))) / 86_400_000
  return days >= 0 && days < NEW_DAYS
}

/** 오늘(베트남 날짜) 처음 공개된 공고인가. 기록이 없으면 신규로 보지 않는다. */
export function isNewToday(id: string, published: FirstPublished, now: Date = new Date()): boolean {
  const at = published.get(id)
  return !!at && vietnamDay(at) === vietnamDay(now)
}
