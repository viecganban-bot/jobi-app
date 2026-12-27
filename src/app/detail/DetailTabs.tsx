import { useEffect, useRef, useState } from 'react'
import { JOB_SECTION_ORDER } from '../../lib/jobDetailView'
import type { JobSection } from '../../data/jobSchema'
import { activeDetailTab, appDetailTabs, appSectionId } from './detailTabs'
import './detailTabs.css'

/** V3 시안 '탭 · 기존(Điều kiện / Mô tả)' — 상단 카드 바로 아래, 위쪽 바 밑에 고정. 누르면 그 구역으로 스크롤, 스크롤 위치에 따라 활성 탭이 바뀐다(웹 jd2-tabs와 같은 동작). */
export default function DetailTabs({ present }: { present: readonly JobSection[] }) {
  const tabs = appDetailTabs(present)
  const navRef = useRef<HTMLElement>(null)
  const [active, setActive] = useState<string | undefined>(tabs[0]?.key)
  const presentKey = present.join(',')

  useEffect(() => {
    const update = () => {
      const nav = navRef.current
      if (!nav) return
      // 고정된 위쪽 바(top) + 탭 줄 높이 + 여유 바로 아래에 닿은 마지막 구역이 현재 구역
      const line = (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight + 24
      const tops: Partial<Record<JobSection, number>> = {}
      for (const s of JOB_SECTION_ORDER) { const el = document.getElementById(appSectionId(s)); if (el) tops[s] = el.getBoundingClientRect().top }
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      const key = activeDetailTab(tops, line, atBottom)
      if (key) setActive(key)
    }
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update) }
  }, [presentKey])

  if (tabs.length === 0) return null
  const go = (key: string, sectionId: string) => {
    setActive(key)
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(sectionId)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }
  return (
    <nav ref={navRef} className="app-dtabs" aria-label="Các phần của tin tuyển dụng" data-testid="app-detail-tabs">
      {tabs.map((t) => (
        <button key={t.key} type="button" data-tab={t.key} aria-current={active === t.key ? 'true' : undefined} className={active === t.key ? 'app-on' : undefined} onClick={() => go(t.key, t.sectionId)}>{t.label}</button>
      ))}
    </nav>
  )
}
