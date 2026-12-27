import { useEffect, useMemo, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { ArrowDownWideNarrow, MapPin } from 'lucide-react'
import { cardCompanyParts, cardTitle } from '../../lib/cardText'
import { useJobTitleTranslations } from '../../lib/useJobTranslation'
import { formatDistance, type NearGroup, type NearSort } from '../../lib/nearSearch'
import { isGenericCompanyName } from '../../lib/jobDetailView'
import { shortArea } from '../../lib/shortArea'
import { T, useT } from '../../lib/i18n'
import JobPhoto from './JobPhoto'
import PayLine from './PayLine'

/** 목록이 처음 보여 주는 공고 수(내리면 이만큼씩 더) */
export const STEP = 10
export const SORT_LABELS: Record<NearSort, string> = { distance: 'Gần bạn nhất', salary: 'Lương cao nhất', newest: 'Mới nhất' }

export function NearSortHead({ value, onChange }: { value: NearSort; onChange: (v: NearSort) => void }) {
  const tr = useT()
  return <div className="near-side__head">
    <span><T>{SORT_LABELS[value]}</T></span>
    <label className="near-pick"><ArrowDownWideNarrow size={16} aria-hidden />
      <select aria-label="Sắp xếp" value={value} onChange={e => onChange(e.target.value as NearSort)}>
        {(Object.keys(SORT_LABELS) as NearSort[]).map(k => <option key={k} value={k}>{tr(SORT_LABELS[k])}</option>)}
      </select>
    </label>
  </div>
}

/** 지도 옆(모바일은 아래) 공고 목록. 쪽 번호 없이 목록 칸을 아래로 내리면 다음 공고가 이어서 나온다. */
export default function NearJobList({ groups, resetKey, showDistance }: { groups: NearGroup[]; resetKey: string; showDistance: boolean }) {
  const titleTr = useJobTitleTranslations()
  const total = groups.reduce((n, g) => n + g.entries.length, 0)
  const [state, setState] = useState({ key: resetKey, count: STEP })
  const count = state.key === resetKey ? state.count : STEP
  const more = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = more.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(seen => { if (seen.some(e => e.isIntersecting)) setState({ key: resetKey, count: count + STEP }) }, { root: el.closest('.near-scroll'), rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [count, resetKey, total])
  const perCompany = useMemo(() => {
    const n = new Map<string, number>()
    for (const g of groups) for (const e of g.entries) { if (isGenericCompanyName(e.job.company)) continue; const k = cardCompanyParts(e.job.company, '').name; n.set(k, (n.get(k) ?? 0) + 1) }
    return n
  }, [groups])
  let left = count
  return <div className="home-jobs-grid near-list" data-testid="map-job-list">
    {groups.map((g, i) => {
      const shown = g.entries.slice(0, Math.max(0, left))
      left -= g.entries.length
      return shown.length === 0 ? null : <div key={g.label ?? i} className="near-list__group">
        {g.label && <p className="near-list__label"><T>{g.label}</T></p>}
        {shown.map(({ job, point, distanceKm }) => <NavLink key={job.id} className="home-card-wrap near-item" to={`/viec-lam/${job.id}${job.id.startsWith('acceptance-') ? '?mapAcceptance=1' : ''}`}>
          <JobPhoto job={job} identity className="near-item__photo" />
          <span className="near-item__body">
            <strong translate="no" className="near-item__title">{titleTr(job.id) ?? cardTitle(job.title, job.company)}</strong>
            <span className="near-item__where"><MapPin size={13} aria-hidden /><span>{showDistance && point && distanceKm !== null ? formatDistance(distanceKm) : cardCompanyParts(job.company, shortArea(job.location)).place}</span></span>
            <span className="near-item__pay"><PayLine job={job} /></span>
            <span className="near-item__count"><T>{`${perCompany.get(cardCompanyParts(job.company, '').name) ?? 1} việc làm`}</T></span>
          </span>
        </NavLink>)}
      </div>
    })}
    {count < total && <div ref={more} className="near-list__more" data-testid="near-more"><T>Đang tải thêm…</T></div>}
  </div>
}
