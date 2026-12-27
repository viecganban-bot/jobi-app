import { useState } from 'react'
import { useBrandsOptional } from '../../context/BrandsContext'
import { AiPhotoBadge } from '../../lib/AiPhotoBadge'
import { brandLogoFor } from '../../lib/brandLogo'
import { brandBackdropColor, cardThumbnailUrl, companySiteLogoUrl, jobRepresentativeImageUrl, jobSubPhotoUrl } from '../../lib/companyLogo'
import { NEUTRAL_PHOTO } from '../../lib/cardPhoto'
import { cardCompanyParts } from '../../lib/cardText'
import { isGenericCompanyName } from '../../lib/jobDetailView'
import type { Job } from '../../types/job'

/** 메인 카드의 업무·매장 사진 한 곳(지도 목록·핀 말풍선·오늘 신규·B등급). 고르는 규칙은 상세와 같다(companyLogo):
 *  사업장·브랜드 전용 사진 → 같은 직무 공용 사진('Minh họa' 표시), 전용 사진 없는 프랜차이즈는 브랜드 색 배경 + 로고.
 *  identity = 회사를 알아보는 칸(지도 목록·핀 말풍선, 대표 2026-12-26): 회사 로고 → 공고 사진 → 회사 웹사이트 아이콘이 먼저고, 없을 때만 위 사진, 그것도 없으면 회사 이름. */
export default function JobPhoto({ job, className = '', showLogo = true, src, identity = false }: { job: Job; className?: string; showLogo?: boolean; src?: string; identity?: boolean }) {
  const brands = useBrandsOptional()
  const [failed, setFailed] = useState(false)
  const logo = brandLogoFor(job, brands)
  const sub = src ?? jobSubPhotoUrl(job, brands, logo)   // src = 칸이 미리 고른 사진(주목할 기업)
  const main = identity && !failed ? jobRepresentativeImageUrl(job, brands, sub) : sub
  if (main !== sub) {
    const mark = main === logo || main === companySiteLogoUrl(job.companyDomain)
    return <span className={`job-photo ${mark ? 'job-photo--mark ' : ''}${className}`}><img src={cardThumbnailUrl(main) ?? main} alt="" loading="lazy" onError={() => setFailed(true)} /></span>
  }
  const color = brandBackdropColor(job, brands, logo)
  if (color) return <span className={`job-photo job-photo--brand ${className}`} style={{ backgroundColor: color }}>{showLogo && logo && !failed && <img src={logo} alt="" loading="lazy" onError={() => setFailed(true)} />}</span>
  // 로고도 맞는 사진도 없으면 빈 그림 대신 회사 이름(주요 일자리 칸과 같게). 이름을 모르는 공고는 그대로.
  if (identity && sub === NEUTRAL_PHOTO && !isGenericCompanyName(job.company)) return <span className={`job-photo job-photo--name ${className}`}><b translate="no">{cardCompanyParts(job.company, '').name}</b></span>
  return <span className={`job-photo ${className}`}><img src={sub} alt="" loading="lazy" /><AiPhotoBadge url={sub} variant="corner" /></span>
}
