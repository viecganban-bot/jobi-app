import './PremiumJobsSection.css'
import { useState, type CSSProperties } from 'react'
import { NavLink } from 'react-router-dom'
import { CATEGORY_COLORS } from '../../data/categories'
import { useBrandsOptional } from '../../context/BrandsContext'
import { AiPhotoBadge } from '../../lib/AiPhotoBadge'
import { brandLogoFor } from '../../lib/brandLogo'
import { cardCompanyParts, cardTitle } from '../../lib/cardText'
import { brandBackdropColor, jobSubPhotoUrl } from '../../lib/companyLogo'
import { T } from '../../lib/i18n'
import { conditionBadges } from '../../lib/jobConditions'
import { cardSalary, PAY_LABELS } from '../../lib/mainJobCards'
import { shortArea } from '../../lib/shortArea'
import { useJobTitleTranslations } from '../../lib/useJobTranslation'
import type { Job } from '../../types/job'

/** PC 메인 상단 칸(대표 2026-12-22): 일반 카드보다 4분의 1 높고, 마우스를 올리면 아래 줄까지 펼쳐진다. 공고 고르기는 pickPremiumJobs. */
function Salary({ job }: { job: Job }) {
  const salary = cardSalary(job)
  if (!salary) return <T>Xem chi tiết</T>
  if (salary.lines) return <>₫ <T>Xem lương theo vị trí</T></>
  return <>{salary.kind && salary.kind !== 'other' && <b><T>{PAY_LABELS[salary.kind]}</T></b>} {salary.text}</>
}

/** 로고 그림이 없거나 깨지면 회사 이름 글자. withName = 로고 옆에 회사 이름도(대표 2026-12-26 A안) */
function Mark({ logo, name, withName }: { logo?: string; name: string; withName?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!logo || failed) return <span translate="no">{name}</span>
  return <><img src={logo} alt={withName ? '' : name} onError={() => setFailed(true)} />{withName && <span translate="no" className="pjs__logo-name">{name}</span>}</>
}

export default function PremiumJobsSection({ jobs }: { jobs: Job[] }) {
  const brands = useBrandsOptional()
  const titleTr = useJobTitleTranslations()
  if (!jobs.length) return null
  return (
    <section className="pjs">
      <h2 className="home-featured__title"><T>Việc làm nổi bật</T></h2>
      <div className="pjs__row">
        {jobs.map(job => {
          const logo = brandLogoFor(job, brands)
          const photo = jobSubPhotoUrl(job, brands, logo)
          const brandColor = brandBackdropColor(job, brands, logo)   // 전용 사진 없는 프랜차이즈: 공용 사진 대신 브랜드 색
          const shown = cardCompanyParts(job.company, shortArea(job.location))
          const title = titleTr(job.id) ?? cardTitle(job.title, job.company)
          const tags = [...new Set([job.hours, job.workDays, ...conditionBadges(job).map(b => b.label)].filter((v): v is string => !!v && v.length <= 28))].slice(0, 3)
          return (
            <NavLink key={job.id} data-job-id={job.id} to={`/viec-lam/${job.id}`} className={`pjs__card${brandColor ? ' pjs__card--brand' : ''}`} style={{ '--card-gradient': CATEGORY_COLORS[job.category], '--brand-color': brandColor } as CSSProperties}>
              <div className="pjs__base">
                <div className="pjs__logo"><Mark logo={logo} name={shown.name} withName /></div>
                <h3 translate="no" className="pjs__title">{title}</h3>
                <p className="pjs__pay"><Salary job={job} /></p>
                <div className="pjs__photo">{!brandColor && <img src={photo} alt="" loading="lazy" />}<span className="pjs__place">{shown.place}</span>{!brandColor && <AiPhotoBadge url={photo} variant="corner" />}</div>
              </div>
              <div className="pjs__open" aria-hidden="true">
                {!brandColor && <img className="pjs__bg" src={photo} alt="" loading="lazy" />}
                <div className="pjs__circle"><Mark logo={logo} name={shown.name} /></div>
                <p translate="no" className="pjs__name">{shown.name}</p>
                <p translate="no" className="pjs__open-title">{title}</p>
                <p className="pjs__open-pay"><Salary job={job} /></p>
                <p className="pjs__open-place">{shown.place}</p>
                {tags.length > 0 && <p className="pjs__tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</p>}
                {!brandColor && <AiPhotoBadge url={photo} variant="corner" />}
              </div>
            </NavLink>
          )
        })}
      </div>
    </section>
  )
}
