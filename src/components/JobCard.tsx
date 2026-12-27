import './JobCard.css'
import { useId, useState } from 'react'
import type { Job } from '../types/job'
import { cardThumbnailUrl, companySiteLogoUrl, jobRepresentativeImageUrl } from '../lib/companyLogo'
import { brandLogoFor } from '../lib/brandLogo'
import { jobPhotoUrl } from '../lib/cardPhoto'
import { useBrandsOptional } from '../context/BrandsContext'
import { formatDistanceLabel } from '../lib/jobCoords'
import { cardSalary, PAY_LABELS, type PayKind } from '../lib/mainJobCards'

function PayLine({ kind, text, block }: { kind: PayKind; text: string; block?: boolean }) {
  return (
    <span className="jc__pay" style={block ? { display: 'block' } : undefined}>
      {kind !== 'other' && <><span className={`jc__pay-label jc__pay-label--${kind}`}><T>{PAY_LABELS[kind]}</T></span> </>}<span className="jc__pay-amount">{text}</span>
    </span>
  )
}
import { conditionBadges } from '../lib/jobConditions'
import { AiPhotoBadge } from '../lib/AiPhotoBadge'
import { shortArea } from '../lib/shortArea'
import { cardCompanyParts, cardTitle } from '../lib/cardText'
import { useJobTitleTranslations } from '../lib/useJobTranslation'
import { T } from '../lib/i18n'

// 2026-11-02 Lee: 로고·포스터가 없거나 깨지면 로고 자리를 업종 대표 사진으로 채운다(카드 틀은 그대로, 사람인 방식).
// 업종 사진도 깨질 때만 예전처럼 회사 이름 글자.
export function CompanyLogo({ company, imageUrl, isMark, photo }: { company: string; imageUrl?: string; isMark?: boolean; photo?: string }) {
  const [failed, setFailed] = useState<string[]>([])
  const src = [cardThumbnailUrl(imageUrl), imageUrl, photo].find((u): u is string => !!u && !failed.includes(u))
  if (!src) return <span className="jc__logo-text" aria-label={company}>{company?.trim() || "Việc làm"}</span>
  return <><img src={src} alt={company} className={`jc__logo${src === photo ? ' jc__logo--photo' : isMark ? ' jc__logo--mark' : ''}`} loading="lazy" onError={() => setFailed((f) => [...f, src])} />{src === photo && <AiPhotoBadge url={src} variant="flow" />}</>
}

export function sanitizeSalary(salary: string): string {
  const m = salary.match(/(\d+[\.,]?\d*)\s*(?:triệu|tr)/i)
  if (m) {
    const val = parseFloat(m[1].replace(',', '.'))
    if (val > 200) return 'Thỏa thuận'
  }
  return salary
}

interface JobCardProps {
  job: Job
  isApplied: boolean
  onApply?: (job: Job) => void
  isSaved?: boolean
  onToggleSave?: (job: Job) => void
  rank?: number
  distanceKm?: number
  /** true = 검증된(location_verified) 정밀 거리 → "N km". false/undefined =
   *  근사 거리(2026-09-05 정책: 미검증 exact/ward 좌표도 거리검색 포함) →
   *  "~N km". */
  distancePrecise?: boolean
  /** 가까운 순 목록에서 지역 앞에 적는 짧은 거리('1,2 km') */
  distance?: string
}

export default function JobCard({
  job, isApplied, distanceKm, distancePrecise, distance,
}: JobCardProps) {
  const titleTr = useJobTitleTranslations()   // 번역 2단계(대표 2026-12-15): 저장된 카드 제목 번역, 없으면 원문
  const salary = cardSalary(job)
  const [expanded, setExpanded] = useState(false)
  const conditionsId = useId()
  const conditions = [job.hours, job.workDays, ...conditionBadges(job).map(badge => badge.label)]
    .filter((value): value is string => !!value)
  // 대표 사진이 없을 때 기존 로고·채용 사진을 사용한다.
  const brands = useBrandsOptional()
  const photo = jobPhotoUrl(job, brands)
  const imageUrl = jobRepresentativeImageUrl(job, brands, photo)
  // Lee 2026-12-06 사진 크기 통일: 포스터·사진은 칸을 꽉 채우고(위 기준 자름), 브랜드 로고·사이트 아이콘만 회색 칸 안에 전체(앱 카드와 같은 방식).
  const isMark = imageUrl === brandLogoFor(job, brands) || imageUrl === companySiteLogoUrl(job.companyDomain)

  // 2026-11-01 Lee: 로고 자리(포스터 + 회사·위치)는 원래 틀 그대로. 나머지만 깔끔하게 — 위치는 동/성까지만(잘림 방지),
  // 제목 보통 굵기 2줄, 급여 한 줄(단위 색 + 회색 금액, 직무가 여럿이면 회색 안내 한 줄). 위 유료 그라데이션 띠는 그대로.
  // Lee 2026-11-07: 상호와 지점을 한 줄에 넣지 않는다 — 상호(회사 형태 낱말 뺌, 최대 2줄) / 지점이 있으면 "지점, 성"을 지역 줄에.
  const shown = cardCompanyParts(job.company, shortArea(job.location))
  return (
    <article className={`jc jc--clean${isApplied ? ' jc--applied' : ''}${expanded ? ' jc--expanded' : ''}`} data-job-id={job.id}>
      <div className="jc__header">
        <div className="jc__logo-wrap"><CompanyLogo company={job.company} imageUrl={imageUrl} isMark={isMark} photo={photo} /></div>
        <div className="jc__identity">
          <p translate="no" className="jc__company">{shown.name}</p>
          <p className="jc__meta">
            {distance && <><span className="jc__distance">{distance}</span> · </>}{shown.place}
            {distanceKm !== undefined && ` · ${formatDistanceLabel(distanceKm, distancePrecise)}`}
          </p>
        </div>
      </div>
      <h3 translate="no" className="jc__title">{titleTr(job.id) ?? cardTitle(job.title, job.company)}</h3>
      <div className="jc__footer">
        <span className="jc__salary">
          {salary && !salary.lines ? <PayLine kind={salary.kind ?? 'other'} text={salary.text} />
            : <span className="jc__pay-amount jc__pay-amount--none">₫ {salary?.lines ? 'Xem lương theo vị trí' : 'Xem trong tin tuyển dụng'}</span>}
        </span>
      </div>
      {conditions.length > 0 && <>
        <button type="button" className="jc__conditions-toggle" aria-expanded={expanded} aria-controls={conditionsId}
          onClick={event => { event.preventDefault(); event.stopPropagation(); setExpanded(value => !value) }}>
          {expanded ? 'Thu gọn điều kiện' : 'Xem điều kiện làm việc'}
        </button>
        <ul id={conditionsId} className="jc__conditions">
          {[...new Set(conditions)].map(condition => <li key={condition}>{condition}</li>)}
        </ul>
      </>}
    </article>
  )
}
