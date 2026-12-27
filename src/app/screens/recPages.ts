// 추천 섹션 페이지 나누기(대표 2026-11-29 "2열 × 3행, 오른쪽으로 넘김"): 한 페이지 6장, 최대 3페이지. 같은 공고는 한 번만, 빈 칸을 채우는 가짜 카드는 만들지 않는다.
export const REC_PAGE_SIZE = 6
export const REC_MAX_PAGES = 3

export function recPages<T extends { id: string }>(jobs: readonly T[]): T[][] {
  const unique = [...new Map(jobs.map((j) => [j.id, j])).values()].slice(0, REC_PAGE_SIZE * REC_MAX_PAGES)
  const pages: T[][] = []
  for (let i = 0; i < unique.length; i += REC_PAGE_SIZE) pages.push(unique.slice(i, i + REC_PAGE_SIZE))
  return pages
}
