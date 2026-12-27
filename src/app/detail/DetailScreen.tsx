import { Fragment, useEffect, useMemo, lazy, Suspense } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Bookmark, BookmarkCheck, ChevronLeft, MapPin, MessageCircle, Mail, Phone, Share2, Bus, BedDouble, Utensils, CalendarCheck, House, Fuel, ChartNoAxesColumnIncreasing } from 'lucide-react'
import { useBrandsOptional } from '../../context/BrandsContext'
import { useJobs } from '../../context/JobsContext'
import { AiPhotoBadge } from '../../lib/AiPhotoBadge'
import { jobImagePublicUrl, jobRepresentativeImageUrl } from '../../lib/companyLogo'
import { planJobDirections } from '../../lib/directionsPlan'
import { JOB_SECTION_LABELS, contactKindsOf } from '../../lib/jobDetailView'
import { LOCATION_LABELS, mapPointAccuracyNote } from '../../lib/mapR1'
import { resolveMapLocations } from '../../lib/jobCoords'
import { recordJobView } from '../../lib/viewHistoryStorage'
import JobContactLink from '../../lib/JobContactLink'
import { emailApplyUrl, recruitingEmailOf } from '../../lib/emailApply'
import { useAppliedJobIds, useSavedJobIds } from '../data/useAppData'
import { appApplyButton } from '../data/applyAction'
import { useAppApply } from '../account/useAppApply'
import { buildDetailModel, DETAIL_LABELS, type DetailRow } from './detailModel'
import DetailRich from './DetailRich'
import DetailTabs from './DetailTabs'
import type { JobSection } from '../../data/jobSchema'

// 지도 부품은 웹 것을 그대로 쓴다(허용 목록). 지도 라이브러리가 커서 상세 지도 구역이 보일 때 처음 불러온다.
const JobVietMap = lazy(() => import('../../components/JobVietMap'))
const BENEFIT_ICONS = { bus: Bus, dorm: BedDouble, meal: Utensils, attendance: CalendarCheck, housing: House, fuel: Fuel, performance: ChartNoAxesColumnIncreasing } as const

// 시안 d5: 길찾기 줄은 'Chỉ đường · Google Maps' (기존 길찾기 링크·주소 단계는 그대로, 표시 글자만 맞춘다)
const dirLabel = (label: string) => (label.trim() === 'Chỉ đường' ? 'Chỉ đường · Google Maps' : label)

function Row({ row }: { row: DetailRow }) {
  return (
    <div className="app-info__row"><dt>{row.label}</dt>
      <dd className={row.tone === 'soon' ? 'app-info__soon' : undefined}>
        {row.salary ? (
          <>
            {row.salary.period && <span className="app-pay-tag">{row.salary.period}</span>}
            {row.salary.rows?.length ? <span className="app-info__rows">{row.salary.rows.map((r, i) => <span key={i} className="app-info__rolerow"><span>{r.label}</span><b>{r.amount}</b></span>)}</span>
              : row.salary.parts?.length ? <span className="app-info__lines">{row.salary.parts.map((p, i) => <b key={i} className="app-pay-amount">{p}{i === 0 && row.salary?.overtimeNote ? <span className="app-info__sub"> · {row.salary.overtimeNote}</span> : null}</b>)}</span> : null}
            {row.salary.basis && <span> · {row.salary.basis}</span>}
            {row.salary.sub?.map((l, i) => <span key={i} className="app-info__sub">{l}</span>)}
            {row.salary.note && <span>{row.salary.amount ? ' · ' : ''}{row.salary.note}</span>}
          </>
        ) : row.lines ? <span className="app-info__lines">{row.lines.map((l, i) => <span key={i}>{l}</span>)}</span> : row.text}
      </dd>
    </div>
  )
}

export default function DetailScreen() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { jobs, loading } = useJobs()
  const brands = useBrandsOptional()
  const saved = useSavedJobIds()
  const applied = useAppliedJobIds()
  const apply = useAppApply()
  const job = jobs.find((j) => j.id === id)
  const model = useMemo(() => (job ? buildDetailModel(job) : null), [job])
  useEffect(() => { if (job) recordJobView(job.id) }, [job])
  useEffect(() => { window.scrollTo(0, 0) }, [id])

  if (!job || !model) {
    return (
      <div className="app-page" data-testid="app-detail">
        <header className="app-pagebar"><button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button><h1 className="app-pagebar__title">Chi tiết việc làm</h1></header>
        <p className="app-state" role={loading ? 'status' : undefined}>{loading ? 'Đang tải…' : 'Tin tuyển dụng này không còn hoặc không tồn tại.'}</p>
        {!loading && <Link to="/" className="app-more">Xem việc làm khác</Link>}
      </div>
    )
  }

  const logo = jobRepresentativeImageUrl(job, brands)
  const contact = contactKindsOf(job)
  const applyEmail = recruitingEmailOf(job.description)
  const action = appApplyButton(job)
  const isSaved = saved.set.has(job.id)
  const mapLocations = resolveMapLocations(job)
  const displayPoints = mapLocations.source === 'default' ? [] : mapLocations.points
  const hasMapPoints = displayPoints.length > 0
  const plan = planJobDirections(job)
  const mapDirections = plan.tier === 'approved' ? plan.links : []
  const addresses = job.workLocations?.length ? job.workLocations.map((l) => l.rawAddress).filter(Boolean) : (job.recruitmentRegions?.length ? job.recruitmentRegions : job.rawLocation?.trim() ? [job.rawLocation.trim()] : [])
  const extraImages = (job.images ?? []).map(jobImagePublicUrl).filter((u): u is string => !!u)
  const hasConditions = model.conditionColumns.flat().length > 0 // PC 전용 행을 뺀 휴대폰 행 기준(웹도 휴대폰에서 그 행만으로 판단)
  const showDescription = model.sections.length > 0 || extraImages.length > 0
  const presentSections: JobSection[] = [...(hasConditions ? ['conditions' as const] : []), ...(model.recruitRows.length > 0 ? ['recruit' as const] : []), 'location', ...(showDescription ? ['description' as const] : [])]
  // 시안 d5: 위쪽 공유 아이콘 — 기기 공유창(Web Share)이 있으면 그것을, 없으면 주소 복사
  const share = () => { const url = window.location.href; if (navigator.share) { void navigator.share({ title: job.title, url }).catch(() => {}) } else { void navigator.clipboard?.writeText(url) } }

  return (
    <div className="app-page app-detail" data-testid="app-detail" data-job-id={job.id}>
      <header className="app-pagebar">
        <button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button>
        <h1 className="app-pagebar__title">Chi tiết việc làm</h1>
        <button type="button" className="app-icon-btn" aria-label="Chia sẻ tin" onClick={share}><Share2 size={20} aria-hidden /></button>
        <button type="button" className="app-icon-btn" aria-label={isSaved ? 'Bỏ lưu tin' : 'Lưu tin'} aria-pressed={isSaved} onClick={() => saved.toggle(job.id)}>{isSaved ? <BookmarkCheck size={22} aria-hidden /> : <Bookmark size={22} aria-hidden />}</button>
      </header>

      <section className="app-dcard" aria-label="Thông tin chính">
        <div className="app-dcard__top">
          {logo && <img className="app-dcard__logo" src={logo} alt="" />}
          {logo && <AiPhotoBadge url={logo} variant="dcard" />}
          <div className="app-dcard__chips">
            {model.categoryChip && <span className="app-pill">{model.categoryChip}</span>}
            {model.chips.map((c) => <span key={c.text} className={'app-pill' + (c.tone === 'urgent' ? ' app-pill--urgent' : c.tone === 'soon' ? ' app-pill--soon' : '')}>{c.text}</span>)}
          </div>
        </div>
        <h2 className="app-dcard__title">{model.title}</h2>
        {model.company && <p className="app-dcard__company">{model.company}</p>}
        {model.salaryHead && (
          <p className="app-dcard__salary">
            {model.salaryHead.period && <span className="app-pay-tag">{model.salaryHead.period}</span>}
            <span className="app-dcard__amount">{model.salaryHead.amount}</span>
            {model.salaryHead.basis && <small>{model.salaryHead.basis}</small>}
            {model.salaryHead.note && <small>{model.salaryHead.note}</small>}
          </p>
        )}
        <div className="app-benefits" aria-label="Phúc lợi: màu thể hiện quyền lợi được xác nhận; màu xám là chưa có thông tin">
          {model.benefits.map((b) => { const Icon = BENEFIT_ICONS[b.key as keyof typeof BENEFIT_ICONS]; return <span key={b.key} data-key={b.key} className={'app-benefit' + (b.active ? ' app-benefit--on' : '')}><span className="app-benefit__icon"><Icon size={19} strokeWidth={1.9} aria-hidden /></span><span>{b.label}</span></span> })}
        </div>
        {model.tags.length > 0 && <p className="app-card__tags">{model.tags.map((t) => <span key={t} className="app-tag">{t}</span>)}</p>}
        <p className="app-dcard__meta">{model.address && <span><MapPin size={13} aria-hidden />{model.address}</span>}<span>Ngày đăng: {model.posted} · Hạn nộp: {model.deadline}</span></p>
      </section>

      <DetailTabs present={presentSections} />

      {hasConditions && (
        <section id="app-sec-conditions" className="app-dsec"><h2>{JOB_SECTION_LABELS.conditions}</h2>
          <dl className="app-box app-info">{model.conditionColumns.flat().map((r) => <Row key={r.key} row={r} />)}</dl>
        </section>
      )}
      {model.recruitRows.length > 0 && (
        <section id="app-sec-recruit" className="app-dsec"><h2>Thông tin tuyển dụng</h2>
          <dl className="app-box app-info">{model.recruitRows.map((r) => <Row key={r.key} row={r} />)}</dl>
        </section>
      )}

      <section id="app-sec-location" className="app-dsec"><h2>{JOB_SECTION_LABELS.location}</h2>
        <div className="app-box app-map-box">
          {addresses.map((addr, i) => (
            <div className="app-addr" key={i}><MapPin size={15} aria-hidden /><span>{addr}</span><button type="button" onClick={() => { void navigator.clipboard?.writeText(addr) }}>Sao chép</button></div>
          ))}
          {mapLocations.source === 'pending' && !hasMapPoints
            ? <p className="app-map-note" role="status">Đang xác minh khu vực theo địa chỉ trong tin gốc.</p>
            : hasMapPoints && (
              <>
                <p className={'app-map-note' + (displayPoints.some((p) => p.kind === 'exact' && p.precise) ? ' app-map-note--ok' : '')}>{mapPointAccuracyNote(displayPoints)}</p>
                <Suspense fallback={<p className="app-map-note" role="status">Đang tải bản đồ…</p>}>
                  <JobVietMap lat={displayPoints[0].lat} lng={displayPoints[0].lng} title={job.title} zoom={mapLocations.zoom} height={240}
                    markers={displayPoints.map((p) => ({ ...p, jobId: job.id, label: `${p.label || job.title} · ${LOCATION_LABELS[p.kind === 'exact' && !p.precise ? 'area' : p.kind ?? 'area']}` }))}
                    directions={mapDirections} />
                </Suspense>
              </>
            )}
          {plan.tier === 'approved' && <div className="app-map-links">{plan.links.map((l) => <a key={l.href} className="app-map-dir" href={l.href} target="_blank" rel="noopener noreferrer"><span><MapPin size={15} aria-hidden />{dirLabel(l.label)}</span><span className="app-map-dir__go" aria-hidden>↗</span></a>)}</div>}
          {plan.tier === 'gate' && <div className="app-map-links"><a className="app-map-dir" href={plan.link.href} target="_blank" rel="noopener noreferrer"><span><MapPin size={15} aria-hidden />{dirLabel(plan.link.label)}</span><span className="app-map-dir__go" aria-hidden>↗</span></a>{plan.note && <p className="app-map-note">{plan.note}</p>}</div>}
          {plan.tier === 'address' && (
            <div className="app-map-links">
              {plan.links.map((l) => <a key={l.href} className="app-map-dir" href={l.href} target="_blank" rel="noopener noreferrer"><span><MapPin size={15} aria-hidden />{dirLabel(l.label)}</span><span className="app-map-dir__go" aria-hidden>↗</span></a>)}
              <p className="app-map-note">{plan.note}</p>
            </div>
          )}
          {plan.tier === 'call' && <div className="app-map-links"><JobContactLink job={job} kind="phone" className="app-map-dir">{plan.label}</JobContactLink><p className="app-map-note">Chưa có tọa độ đã xác minh — hãy gọi nhà tuyển dụng để hỏi đường.</p></div>}
          {!hasMapPoints && mapLocations.source !== 'pending' && <p className="app-map-note">Vị trí nơi làm việc chưa được xác minh.</p>}
        </div>
      </section>

      {showDescription && (
        <section id="app-sec-description" className="app-dsec"><h2>{JOB_SECTION_LABELS.description}</h2>
          {model.sections.length > 0 && (
            <div className="app-box app-desc">
              {model.rich
                ? <DetailRich {...model.rich} sections={model.sections} benefits={model.benefits} />
                : model.sections.map((section) => (
                  <section key={section.key} className="app-desc__sec"><h3>{section.label}</h3>
                    {(model.roleSections.find((s) => s.key === section.key)?.groups ?? []).map((group, gi) => (
                      <Fragment key={group.role ?? gi}>
                        {group.role && <p className="app-desc__line"><strong>{group.role}</strong></p>}
                        {group.lines.map((line, i) => <p key={i} className="app-desc__line">{line.replace(/^\s*[-•*]\s+/, '')}</p>)}
                      </Fragment>
                    ))}
                  </section>
                ))}
            </div>
          )}
          {extraImages.length > 0 && (
            <div className="app-box app-desc"><h3 className="app-desc__plain">{DETAIL_LABELS['08']}</h3>
              {extraImages.map((u, i) => <img key={u} className="app-desc__img" src={u} alt={`${job.title} — ${i + 1}`} loading="lazy" />)}
            </div>
          )}
        </section>
      )}
      <p className="app-warn">⚠️ Việc gần tôi không thu phí. Cẩn thận nếu bị yêu cầu đặt cọc, mã OTP hoặc chuyển tiền.</p>
      {action.kind === 'none' && <p className="app-state" role="status">Tin này chưa có số điện thoại hay Zalo của nhà tuyển dụng. Nếu phần mô tả công việc có ghi cách liên hệ, vui lòng dùng thông tin đó.</p>}

      <div className="app-actionbar" data-testid="app-actionbar" data-action={action.kind}>
        <button type="button" className={'app-actionbar__save' + (isSaved ? ' app-on' : '')} aria-label={isSaved ? 'Bỏ lưu tin' : 'Lưu tin'} aria-pressed={isSaved} onClick={() => saved.toggle(job.id)}>{isSaved ? <BookmarkCheck size={22} aria-hidden /> : <Bookmark size={22} aria-hidden />}</button>
        {contact.phone && <JobContactLink job={job} kind="phone" className="app-actionbar__btn" label="Gọi nhà tuyển dụng"><Phone size={17} aria-hidden />Gọi</JobContactLink>}
        {contact.zalo && <JobContactLink job={job} kind="zalo" className="app-actionbar__btn" label="Liên hệ qua Zalo"><MessageCircle size={17} aria-hidden />Zalo</JobContactLink>}
        {applyEmail && <a className="app-actionbar__btn" href={emailApplyUrl(applyEmail, job.title, job.company)} aria-label={`Gửi email tới ${applyEmail}`}><Mail size={17} aria-hidden />Gửi email</a>}
        {action.kind === 'internal' && (
          applied.has(job.id)
            ? <span className="app-actionbar__main app-actionbar__main--off">Đã ứng tuyển</span>
            : <button type="button" className="app-actionbar__main" onClick={() => apply.start(job)}>Ứng tuyển ngay</button>
        )}
        {action.kind === 'none' && !contact.phone && !contact.zalo && <span className="app-actionbar__main app-actionbar__main--off">Chưa có thông tin liên hệ</span>}
      </div>
      {apply.sheet}
    </div>
  )
}
