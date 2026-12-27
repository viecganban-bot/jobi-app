import { useEffect, useMemo, useState, type RefObject } from 'react'
import { MapPin } from 'lucide-react'
import { cardCompanyParts, cardTitle } from '../../lib/cardText'
import type { MapEntry } from '../../lib/mapR1'
import { formatDistance } from '../../lib/nearSearch'
import { T } from '../../lib/i18n'
import JobPhoto from './JobPhoto'
import PayLine from './PayLine'

const WIDTH = 268
const ROW = 92
const SHOWN = 2

/** 지도 핀에 마우스를 올리거나 키보드로 고르면 뜨는 작은 창: 사진·업체·거리·급여.
 *  지도 네 종류가 만드는 핀(.hme-map__job-marker, data-location-points)을 그대로 읽는다 — 핀·위치 판정·누르기 동작은 바꾸지 않는다.
 *  손으로 누르는 화면은 누르면 열리는 상세 창에 같은 내용이 나온다. */
export default function PinPopup({ boxRef, entries }: { boxRef: RefObject<HTMLDivElement | null>; entries: MapEntry[] }) {
  const [at, setAt] = useState<{ ids: string[]; left: number; top: number } | null>(null)
  const byId = useMemo(() => new Map(entries.map(e => [e.job.id, e])), [entries])
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    let pin: HTMLElement | null = null
    let title = ''
    const hide = () => { if (pin && title && !pin.title) pin.title = title; pin = null; setAt(null) }
    const show = (event: Event) => {
      if (event instanceof PointerEvent && event.pointerType === 'touch') return
      const el = (event.target as Element).closest<HTMLElement>('.hme-map__job-marker')
      if (el === pin) return
      hide()
      if (!el) return
      let ids: string[]
      try { ids = [...new Set((JSON.parse(el.dataset.locationPoints ?? '[]') as { jobId?: string }[]).flatMap(p => p.jobId ?? []))] } catch { return }
      if (!ids.length) return
      pin = el; title = el.title; el.title = ''   // 브라우저 기본 말풍선과 겹치지 않게
      const b = box.getBoundingClientRect(), r = el.getBoundingClientRect()
      const height = Math.min(ids.length, SHOWN) * ROW + (ids.length > SHOWN ? 26 : 0)
      const above = r.top - b.top - height - 18
      setAt({ ids, left: Math.max(8, Math.min(b.width - WIDTH - 8, r.left - b.left + r.width / 2 - WIDTH / 2)), top: above >= 8 ? above : r.bottom - b.top + 8 })
    }
    box.addEventListener('pointerover', show)
    box.addEventListener('focusin', show)
    for (const name of ['pointerleave', 'pointerdown', 'wheel', 'focusout']) box.addEventListener(name, hide, { passive: true })
    return () => {
      box.removeEventListener('pointerover', show)
      box.removeEventListener('focusin', show)
      for (const name of ['pointerleave', 'pointerdown', 'wheel', 'focusout']) box.removeEventListener(name, hide)
    }
  }, [boxRef])
  const found = at?.ids.flatMap(id => byId.get(id) ?? []) ?? []
  if (!at || !found.length) return null
  return <div className="near-pop" role="status" data-testid="pin-popup" style={{ left: at.left, top: at.top, width: WIDTH }}>
    {found.slice(0, SHOWN).map(({ job, distanceKm }) => <div key={job.id} className="near-pop__job">
      <JobPhoto job={job} identity className="near-pop__photo" />
      <div>
        <strong translate="no">{cardTitle(job.title, job.company)}</strong>
        <span translate="no">{cardCompanyParts(job.company, '').name}</span>
        {distanceKm !== null && <span className="near-pop__dist"><MapPin size={12} aria-hidden />{formatDistance(distanceKm)}</span>}
        <span className="near-pop__pay"><PayLine job={job} /></span>
      </div>
    </div>)}
    {found.length > SHOWN && <p><T>{`+${found.length - SHOWN} việc làm`}</T></p>}
  </div>
}
