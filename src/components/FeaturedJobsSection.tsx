import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { NavLink } from 'react-router-dom'
import JobCard from './JobCard'
import { CATEGORY_COLORS } from '../data/categories'
import { isPaidFeatured } from '../lib/featuredPlacement'
import type { Job } from '../types/job'

/** 2026-09-20 사용자 지시 — 사람인 "꼭 봐야 할 공고(플래티넘)" 캐러셀 참고,
 *  2026-12-28 Lee: 이 자리만 유료 — 입금 확인된 공고가 앞, 남는 자리는 아래 자동 선택. JobCard.tsx
 *  자체는 안 건드리고 기존 틀 그대로 재사용, 상단(+양쪽 위 모서리 곡선)에만
 *  얇은 색선을 표시한다. 절대위치 막대(고정 높이) 방식은 카드 모서리 곡선
 *  (16px)만큼 굵어야만 곡선을 덮을 수 있어 "직선 막대가 곡선까지 침범한다"
 *  는 문제가 있었다 — 최종적으로 카드 테두리 전체를 얇게 감싸는 그라데이션
 *  링을 CSS mask로 만들고(`.featured-job-wrap::before`, index.css),
 *  clip-path로 상단(+모서리 곡선 끝나는 지점까지)만 노출하는 방식으로
 *  교체 — 곡선이 끝나는 정확한 지점에서 색선도 끝나고, 양옆 직선 구간·
 *  하단에는 색이 전혀 안 보인다. 색은 업직종(CATEGORY_COLORS, 다른
 *  색상까지 뚜렷하게 변하는 3단 그라데이션). Home 전용. */
const FEATURED_COUNT = 8

/** 2026-09-20 사용자 지적("왜 다 빨간색이야?") — 그냥 최신순 8개를 뽑으면
 *  실제 DB에 압도적으로 많은 'khac'(기타) 카테고리 공고가 대부분을 차지해
 *  카드 색이 죄다 같아 보였다(실측: 최신 10건 중 8건이 khac). 업직종당
 *  최신 1건씩 먼저 채워서 색이 실제로 다양하게 보이도록 한다. */
export function selectFeaturedJobs(jobs: Job[]): Job[] {
  const paid = jobs.filter((j) => isPaidFeatured(j)).slice(0, FEATURED_COUNT)
  const freeSlots = FEATURED_COUNT - paid.length
  const sorted = jobs.filter((j) => !paid.includes(j)).sort((a, b) => b.postedAt.localeCompare(a.postedAt))
  const byCategory = new Map<string, Job[]>()
  for (const j of sorted) {
    const list = byCategory.get(j.category) ?? []
    list.push(j)
    byCategory.set(j.category, list)
  }
  const picked: Job[] = []
  const usedIds = new Set<string>()
  // 1라운드: 업직종마다 최신 1건씩(최신순 카테고리 우선)
  for (const j of sorted) {
    if (picked.length >= freeSlots) break
    if (usedIds.has(j.category)) continue
    picked.push(j)
    usedIds.add(j.category)
  }
  // 남는 자리는(업직종 수 < FEATURED_COUNT) 최신순으로 채움
  if (picked.length < freeSlots) {
    const pickedJobIds = new Set(picked.map((j) => j.id))
    for (const j of sorted) {
      if (picked.length >= freeSlots) break
      if (pickedJobIds.has(j.id)) continue
      picked.push(j)
      pickedJobIds.add(j.id)
    }
  }
  return [...paid, ...picked.sort((a, b) => b.postedAt.localeCompare(a.postedAt))]
}

export default function FeaturedJobsSection({
  jobs, isApplied, onApply, isSaved, onToggleSave,
}: {
  jobs: Job[]
  isApplied: (id: string) => boolean
  onApply: (job: Job) => void
  isSaved: (id: string) => boolean
  onToggleSave: (job: Job) => void
}) {
  const featured = selectFeaturedJobs(jobs)
  // 2026-09-29 사용자 지시(B안): 카드 폭을 하단 목록 칸과 같게 맞추고(한 화면에 딱 떨어지게,
  // 잘린 카드 없음) 좌우 화살표로 한 화면씩 넘긴다. 화살표는 넘길 곳이 있을 때만 보인다.
  const rowRef = useRef<HTMLDivElement>(null)
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(false)
  const updateArrows = useCallback(() => {
    const el = rowRef.current
    if (!el) return
    setCanPrev(el.scrollLeft > 4)
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }, [])
  useEffect(() => {
    updateArrows()
    window.addEventListener('resize', updateArrows)
    return () => window.removeEventListener('resize', updateArrows)
  }, [updateArrows, featured.length])
  const scrollByPage = (dir: 1 | -1) => {
    const el = rowRef.current
    if (el) el.scrollBy({ left: dir * el.clientWidth, behavior: 'smooth' })
  }

  if (featured.length === 0) return null

  return (
    <section className="home-featured">
      <h2 className="home-featured__title">Việc làm nổi bật</h2>
      <div className="home-featured__viewport">
      {canPrev && (
        <button type="button" className="home-featured__arrow home-featured__arrow--prev"
          aria-label="Xem việc làm trước" onClick={() => scrollByPage(-1)}>‹</button>
      )}
      {canNext && (
        <button type="button" className="home-featured__arrow home-featured__arrow--next"
          aria-label="Xem thêm việc làm" onClick={() => scrollByPage(1)}>›</button>
      )}
      <div className="home-featured__row" ref={rowRef} onScroll={updateArrows}>
        {featured.map((job) => (
          <div
            key={job.id}
            className="featured-job-wrap"
            style={{ '--card-gradient': CATEGORY_COLORS[job.category] } as CSSProperties}
          >
            <NavLink className="home-card-wrap" to={`/viec-lam/${job.id}`}>
              <JobCard
                job={job}
                isApplied={isApplied(job.id)}
                onApply={onApply}
                isSaved={isSaved(job.id)}
                onToggleSave={onToggleSave}
              />
            </NavLink>
          </div>
        ))}
      </div>
      </div>
    </section>
  )
}
