import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { ChevronLeft, ChevronRight, MapPin } from 'lucide-react'
import { useBrandsOptional } from '../../context/BrandsContext'
import { brandLogoFor } from '../../lib/brandLogo'
import { cardCompanyParts, cardTitle } from '../../lib/cardText'
import { NEUTRAL_PHOTO } from '../../lib/cardPhoto'
import { brandBackdropColor, companySiteLogoUrl, jobSubPhotoUrl, realPhotosFirst } from '../../lib/companyLogo'
import { isNewJob, isNewToday, type FirstPublished } from '../../lib/firstPublished'
import type { MapEntry } from '../../lib/mapR1'
import { formatDistance } from '../../lib/nearSearch'
import { shortArea } from '../../lib/shortArea'
import { useJobTitleTranslations } from '../../lib/useJobTranslation'
import { T } from '../../lib/i18n'
import type { Job } from '../../types/job'
import JobCard from '../JobCard'
import JobPhoto from './JobPhoto'
import PayLine from './PayLine'

/** 메인 아래쪽 가로 줄(대표 2026-12-23 시안): 오늘 신규 · B등급 · C등급. 넘치는 카드는 가로로 넘긴다. */
function Row({ className, track: trackClass = '', head, aside, arrows, ad, children }: { className: string; track?: string; ad?: boolean; head: ReactNode; aside?: ReactNode; arrows?: boolean; children: ReactNode }) {
  const track = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState({ start: true, end: true })
  const measure = useCallback(() => {
    const el = track.current
    if (el) setEdge({ start: el.scrollLeft < 4, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 4 })
  }, [])
  useEffect(() => {
    const el = track.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure, children])
  const go = (way: 1 | -1) => track.current?.scrollBy({ left: way * track.current.clientWidth, behavior: 'smooth' })
  return <section className={`home-row ${className}`}>
    <div className="home-row__head"><div>{head}</div>
      {arrows && !(edge.start && edge.end) && <div className="home-row__arrows">
        <button type="button" aria-label="Trước" disabled={edge.start} onClick={() => go(-1)}><ChevronLeft size={18} /></button>
        <button type="button" aria-label="Tiếp theo" disabled={edge.end} onClick={() => go(1)}><ChevronRight size={18} /></button>
      </div>}
      {aside}
    </div>
    <div className={`home-row__track ${trackClass}`} ref={track} onScroll={measure}>{children}</div>
    {ad && <p className="ad-badge"><T>Quảng cáo</T></p>}
  </section>
}

const WORK_TYPE: Record<NonNullable<Job['employmentType']>, string> = { full_time: 'Toàn thời gian', part_time: 'Bán thời gian', seasonal: 'Thời vụ' }
const SHIFT = { day: 'Ca ngày', night: 'Ca đêm', rotating: 'Xoay ca' } as Record<string, string>
const workLabel = (job: Job) => (job.shiftType && SHIFT[job.shiftType]) || (job.employmentType && WORK_TYPE[job.employmentType])

/** 업무 사진이 있는 공고인가(중립 그림·브랜드 색 배경은 사진이 아님) */
const hasPhoto = (job: Job, brands: ReturnType<typeof useBrandsOptional>, logo = brandLogoFor(job, brands)) => !brandBackdropColor(job, brands, logo) && jobSubPhotoUrl(job, brands, logo) !== NEUTRAL_PHOTO

/** 고른 위치·반경·조건에 맞고 최근 7일(베트남 날짜) 안에 처음 공개된 공고만, 최신순. 모바일은 오른쪽으로 넘겨 본다. 0건이면 모바일은 숨기고 PC는 안내 — 다른 지역 공고로 채우지 않는다. */
export function NewTodaySection({ entries, published, href, allHref = href, plain = false, shownIds = [] }: { entries: MapEntry[]; published: FirstPublished; href: string; allHref?: string; plain?: boolean; shownIds?: readonly string[] }) {
  const titleTr = useJobTitleTranslations()
  const brands = useBrandsOptional()
  const latest = [...entries].sort((a, b) => (published.get(b.job.id) ?? '').localeCompare(published.get(a.job.id) ?? ''))
  const all = latest.filter(e => isNewJob(e.job.id, published))
  // 바로 위 「주요 일자리」에 이미 나온 공고는 다시 보이지 않는다(대표 2026-12-24). 겹치지 않는 공고가 하나도 없을 때만 그대로 둔다.
  // PC는 공고 3칸 + 전체 보기 1칸으로 고정. 새 공고가 3건보다 적으면 같은 지역의 그다음 최근 공고로 채운다("오늘 신규" 표시 없음).
  // 사진 있는 공고부터 놓는다(대표 2026-12-24 "세 번째 사진도 없잖아, 사진 넣고") — 사진이 없는 새 공고는 전체 보기에 있다.
  const others = latest.filter(e => !shownIds.includes(e.job.id)), fresh = plain ? [...(others.length ? others : latest)].sort((a, b) => Number(hasPhoto(b.job, brands)) - Number(hasPhoto(a.job, brands))).slice(0, 3) : all
  if (!all.length && !(plain && published.size)) return null   // PC는 0건이어도 구역을 남기고 안내한다
  if (!all.length) return <Row className="new-today new-today--plain" head={<h2><T>Việc làm mới quanh nhà</T></h2>}>
    <NavLink className="new-plain new-plain--empty" to={href}><span><T>Khu vực này chưa có việc làm mới trong 7 ngày</T></span><b><T>Xem tất cả</T><ChevronRight size={20} /></b></NavLink>
  </Row>
  return <Row className={`new-today${plain ? ' new-today--plain' : ''}`} arrows={!plain} head={<><h2><T>Việc làm mới quanh nhà</T></h2><p><T>{`${all.length} việc làm mới gần bạn trong 7 ngày`}</T></p></>} aside={<NavLink className="near-link" to={href}><T>Xem tất cả</T></NavLink>}>
    {fresh.map(({ job, distanceKm }) => {
      const work = workLabel(job)
      if (plain) return <PlainNewCard key={job.id} job={job} title={titleTr(job.id) ?? cardTitle(job.title, job.company)} distanceKm={distanceKm} work={work} today={isNewToday(job.id, published)} />
      return <NavLink key={job.id} className="new-card" to={`/viec-lam/${job.id}`}>
        <span className="new-card__pic"><JobPhoto job={job} />{isNewToday(job.id, published) && <b><T>Mới hôm nay</T></b>}</span>
        <strong translate="no">{titleTr(job.id) ?? cardTitle(job.title, job.company)}</strong>
        <span className="new-card__meta">{distanceKm !== null ? formatDistance(distanceKm) : cardCompanyParts(job.company, shortArea(job.location)).place}{work && <> · <T>{work}</T></>}</span>
        <span className="new-card__pay"><PayLine job={job} /></span>
      </NavLink>
    })}
    {plain && <NavLink className="new-plain new-plain--all" to={allHref}><img src="/images/mascot.webp" alt="" loading="lazy" /><span><b><T>{`Xem tất cả ${entries.length} việc làm →`}</T></b><small><T>Khám phá việc làm quanh bạn</T></small></span></NavLink>}
  </Row>
}

/** PC 새 일자리 카드: 위아래 큰 사진 줄 사이에서 눈을 쉬게 흰 바탕 + 오른쪽 작은 사진. 로고는 있을 때만 업체 이름 앞에 작게(대표 2026-12-24: 이름 첫 글자 칸은 의미 없어 뺌). */
function PlainNewCard({ job, title, distanceKm, work, today }: { job: Job; title: string; distanceKm: number | null; work?: string; today: boolean }) {
  const brands = useBrandsOptional(), brandLogo = brandLogoFor(job, brands), logo = brandLogo ?? companySiteLogoUrl(job.companyDomain)
  const pic = !!brandBackdropColor(job, brands, brandLogo) || jobSubPhotoUrl(job, brands, brandLogo) !== NEUTRAL_PHOTO   // 맞는 사진이 없으면 빈 회색 칸 대신 글자만
  const [failed, setFailed] = useState(false)
  const { name, place } = cardCompanyParts(job.company, shortArea(job.location))
  return <NavLink className={`new-plain${pic ? ' new-plain--pic' : ''}`} to={`/viec-lam/${job.id}`}>
    {pic && <span className="new-plain__pic"><JobPhoto job={job} showLogo={false} /></span>}
    {today && <em><T>Mới hôm nay</T></em>}
    <span className="new-plain__name" translate="no">{logo && !failed && <img src={logo} alt="" onError={() => setFailed(true)} />}<i>{name}</i></span>
    <strong translate="no">{title}</strong>
    <span className="new-plain__pay"><PayLine job={job} /></span>
    <span className="new-plain__meta"><MapPin size={14} /><i>{distanceKm !== null ? formatDistance(distanceKm) : place}{work && <> · <T>{work}</T></>}</i></span>
  </NavLink>
}

/** 오른쪽 위 흰 상자: 로고, 없으면 업체명 */
function Logo({ job }: { job: Job }) {
  const logo = brandLogoFor(job, useBrandsOptional())
  const [failed, setFailed] = useState(false)
  return <span translate="no" className="ad-image__logo">{logo && !failed ? <img src={logo} alt="" onError={() => setFailed(true)} /> : <b>{cardCompanyParts(job.company, '').name}</b>}</span>
}

/** B등급(이미지형, 대표가 고른 사람인 방식): 어두운 업체 사진 + 오른쪽 위 로고 상자 + 아래 글 상자(제목·업체명·급여). 공고 고르기는 pickAdRows, 광고 표시는 유료 공고가 있을 때만. */
export function AdImageSection({ jobs, paidIds }: { jobs: Job[]; paidIds: readonly string[] }) {
  const titleTr = useJobTitleTranslations(), photos = realPhotosFirst(jobs, useBrandsOptional())
  if (!jobs.length) return null
  return <Row className="ad-image" ad={jobs.some(job => paidIds.includes(job.id))} arrows head={<h2><T>Nhà tuyển dụng nổi bật</T></h2>}>
    {jobs.map((job, i) => <NavLink key={job.id} className="ad-image__card" to={`/viec-lam/${job.id}`}>
      <JobPhoto job={job} showLogo={false} src={photos[i]} />
      <Logo job={job} />
      <span className="ad-image__text"><strong translate="no">{titleTr(job.id) ?? cardTitle(job.title, job.company)}</strong>
        <span><span translate="no">{cardCompanyParts(job.company, '').name}</span><b><PayLine job={job} /></b></span></span>
    </NavLink>)}
  </Row>
}

/** C등급(기본형): 기존 공고 카드(JobCard) 그대로(대표 2026-12-23 "우리 기존에 했던 그거랑 동일한 거"). 모바일은 가로로 넘기고, PC(grid)는 4칸씩 아래로 10줄 + 나머지는 흰둥이 띠를 눌러 전체 공고 화면에서(대표 2026-12-24, 띠의 수도 사이트 전체 공고 수 12-26). 공고 고르기·광고 표시는 B등급과 같다. */
export function AdBasicSection({ jobs, paidIds, grid = false, total = 0 }: { jobs: Job[]; paidIds: readonly string[]; grid?: boolean; total?: number }) {
  if (!jobs.length) return null
  return <><Row className={`ad-basic${grid ? ' ad-basic--grid' : ''}`} track="home-jobs-grid" ad={jobs.some(job => paidIds.includes(job.id))} arrows={!grid} head={<h2><T>Việc làm bạn nên xem</T></h2>}>
    {jobs.map(job => <NavLink key={job.id} className="home-card-wrap" to={`/viec-lam/${job.id}`}><JobCard job={job} isApplied={false} /></NavLink>)}
  </Row>
    {total > 0 && <NavLink className="all-jobs" to="/viec-lam/tim-kiem">
      <img src="/images/mascot.webp" alt="" loading="lazy" />
      <span><b><T>{`Xem tất cả ${total} việc làm →`}</T></b><small><T>Mọi việc làm trên Việc gần tôi</T></small></span>
    </NavLink>}
  </>
}
