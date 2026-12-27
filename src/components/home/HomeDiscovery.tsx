import { useEffect, useRef, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Briefcase, ChevronLeft, ChevronRight, LocateFixed, MapPin, MapPinned, Menu, Search, SlidersHorizontal, Timer, X } from 'lucide-react'
import { cardSalary, mainCardJobs, PAY_LABELS } from '../../lib/mainJobCards'
import { groupDiscoveryJobs } from '../../lib/homeDiscovery'
import { shortArea } from '../../lib/shortArea'
import { cardCompanyParts, cardTitle } from '../../lib/cardText'
import type { Job } from '../../types/job'
import type { HomeDiscoveryState } from './HomeMapExplorer'
import { T } from '../../lib/i18n'
import { LangSwitcher } from '../LangSwitcher'
import { useJobTitleTranslations } from '../../lib/useJobTranslation'

function JobSummary({ job }: { job: Job }) {
  const salary = cardSalary(job)
  const titleTr = useJobTitleTranslations()   // 번역 2단계(대표 2026-12-15): 저장된 카드 제목 번역, 없으면 원문
  // 2026-11-01 Lee: 원래 순서(회사 → 제목 → 위치 → 급여) 그대로, 위치는 동/성까지만, 급여 한 줄(단위 색 + 회색 금액).
  return <NavLink to={`/viec-lam/${job.id}`} className="discovery-job">
    <span className="discovery-job__company">{cardCompanyParts(job.company, shortArea(job.location)).name}</span>
    <strong translate="no" className="discovery-job__title">{titleTr(job.id) ?? cardTitle(job.title, job.company)}</strong>
    <span className="discovery-job__meta"><MapPin size={12} aria-hidden />{cardCompanyParts(job.company, shortArea(job.location)).place}</span>
    <span className="discovery-job__salary">
      {salary && !salary.lines
        ? <span className="discovery-job__pay">{(salary.kind ?? 'other') !== 'other' && <><span className={`pay-label pay-label--${salary.kind}`}><T>{PAY_LABELS[salary.kind ?? 'other']}</T></span> </>}<strong className="pay-amount">{salary.text}</strong></span>
        : <span className="pay-none">₫ {salary?.lines ? 'Xem lương theo vị trí' : 'Xem trong tin tuyển dụng'}</span>}
    </span>
  </NavLink>
}

// 대표 2026-12-15(#1601): 넘김 점은 한 줄(폰 360px)에 들어갈 때만. 쪽이 많으면 점 없이 '쪽 번호/전체 + 좌우 화살표'만 — 점 줄이 화면보다 넓어 첫 화면 전체가 넓어지던 결함.
const MAX_PAGE_DOTS = 7

function ThreeJobCarousel({ jobs }: { jobs: Job[] }) {
  const pages = groupDiscoveryJobs(mainCardJobs(jobs))
  const track = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const signature = pages.flat().map(job => job.id).join('|')
  useEffect(() => { setActive(0); track.current?.scrollTo({ left: 0, behavior: 'instant' }) }, [signature])
  const go = (index: number) => track.current?.scrollTo({ left: index * track.current.clientWidth, behavior: 'smooth' })
  if (!pages.length) return null
  return <section className="discovery-featured" aria-label="Việc làm nổi bật">
    <div className="discovery-section-head"><h2><T>Việc làm nổi bật</T></h2><span>{jobs.length} tin đang có</span></div>
    <div className="discovery-carousel" ref={track} onScroll={() => {
      const el = track.current
      if (el?.clientWidth) setActive(Math.round(el.scrollLeft / el.clientWidth))
    }}>
      {pages.map((page, index) => <div className="discovery-carousel__page" key={page[0].id} role="group" aria-label={`Nhóm ${index + 1} / ${pages.length}`}>
        {page.map(job => <JobSummary job={job} key={job.id} />)}
      </div>)}
    </div>
    {pages.length > 1 && <div className="discovery-carousel__paging">
      <button type="button" aria-label="Nhóm công việc trước" disabled={active === 0} onClick={() => go(active - 1)}><ChevronLeft size={18} /></button>
      {pages.length <= MAX_PAGE_DOTS && <div aria-label="Chọn nhóm công việc">{pages.map((page, index) => <button key={page[0].id} className={index === active ? 'is-active' : ''} aria-label={`Xem nhóm ${index + 1}`} aria-current={index === active ? 'true' : undefined} onClick={() => go(index)} />)}</div>}
      <span aria-live="polite">{Math.min(active + 1, pages.length)}/{pages.length}</span>
      <button type="button" aria-label="Nhóm công việc tiếp theo" disabled={active >= pages.length - 1} onClick={() => go(active + 1)}><ChevronRight size={18} /></button>
    </div>}
  </section>
}

const MENU_GROUPS = [
  { title: 'Tìm việc', links: [['Tất cả việc làm', '/viec-lam/tim-kiem'], ['Bản đồ', '/ban-do'], ['Theo khu vực', '/viec-lam/khu-vuc'], ['Thương hiệu', '/franchise-jobs'], ['Việc làm tại Hàn Quốc', '/viec-han-quoc']] },
  { title: 'Việc của tôi', links: [['Đã lưu', '/viec-lam/da-luu'], ['Đã xem', '/viec-lam/da-xem'], ['Hồ sơ · Tin nhắn', '/ho-so'], ['Công cụ', '/cong-cu']] },
  { title: 'Khám phá', links: [['Cộng đồng', '/cong-dong'], ['Đăng tuyển', '/dang-tin'], ['Đăng nhập', '/dang-nhap']] },
]

function HomeMenu({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close() }, [])
  return <dialog ref={ref} className="discovery-menu" onClose={onClose} aria-label="Tất cả danh mục">
    <div className="discovery-section-head"><h2><T>Danh mục</T></h2><button type="button" aria-label="Đóng danh mục" onClick={onClose}><X /></button></div>
    {MENU_GROUPS.map(group => <section key={group.title}><h3>{group.title}</h3>{group.links.map(([label, to]) => <NavLink key={to} to={to} onClick={onClose}>{label}<ChevronRight size={16} /></NavLink>)}</section>)}
  </dialog>
}

export function HomeDiscovery({ state }: { state: HomeDiscoveryState }) {
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [notice, setNotice] = useState(false)
  useEffect(() => { try { setNotice(sessionStorage.getItem('vgb:location-choice') !== 'dismissed') } catch { setNotice(true) } }, [])
  const dismissNotice = () => { setNotice(false); try { sessionStorage.setItem('vgb:location-choice', 'dismissed') } catch { /* optional */ } }
  return <>
    <div className="home-mobile-header">
      <button type="button" className="home-mobile-header__location" onClick={state.openLocation}><MapPin size={18} /><span>{state.originLabel}</span><span aria-hidden>⌄</span></button>
      <LangSwitcher compact />
      <NavLink to="/viec-lam/tim-kiem" aria-label="Tìm kiếm việc làm"><Search size={21} /></NavLink>
      <button type="button" aria-label="Mở tất cả danh mục" onClick={() => setMenuOpen(true)}><Menu size={22} /></button>
    </div>
    {notice && <aside className="home-location-notice" aria-label="Chọn vị trí tìm việc">
      <div><strong><T>Tìm việc gần bạn hơn</T></strong><p><T>Dùng vị trí hiện tại hoặc tự chọn khu vực để bắt đầu.</T></p></div>
      <button className="home-location-notice__close" type="button" aria-label="Để sau" onClick={dismissNotice}><X size={17} /></button>
      <div className="home-location-notice__actions">
        <button type="button" onClick={() => { dismissNotice(); state.locate() }}><LocateFixed size={15} /><T>Dùng vị trí hiện tại</T></button>
        <button type="button" onClick={() => { dismissNotice(); state.openLocation() }}><T>Chọn khu vực</T></button>
      </div>
    </aside>}
    <div className="home-mobile-discovery">
      <h1 className="home-discovery-sr"><T>Việc làm gần bạn</T></h1>
      <ThreeJobCarousel jobs={state.jobs} />
      <nav className="home-shortcuts" aria-label="Khám phá việc làm">
        <button type="button" onClick={state.showMap}><MapPin /><span><T>Gần tôi</T></span></button>
        <button type="button" onClick={() => state.openFilters(2)}><Briefcase /><span><T>Ngành nghề</T></span></button>
        <NavLink to={'/?duration=' + encodeURIComponent('Một ngày') + '#home-job-filters'}><Timer /><span><T>Ngắn hạn</T></span></NavLink>
        <NavLink to="/viec-lam/khu-vuc"><MapPinned /><span><T>Khu vực</T></span></NavLink>
        <NavLink to="/viec-han-quoc"><span className="home-shortcuts__flag" aria-hidden>🇰🇷</span><span><T>Hàn Quốc</T></span></NavLink>
      </nav>
      <div className="home-filter-rail" aria-label="Bộ lọc việc làm">
        <button type="button" onClick={() => state.openFilters(0)}><SlidersHorizontal size={16} />Bộ lọc{state.filterCount > 0 && ` · ${state.filterCount}`}</button>
        <button type="button" onClick={state.openLocation}><T>Khu vực · Bán kính</T></button>
        <button type="button" onClick={() => state.openFilters(2)}><T>Ngành nghề</T></button>
        <button type="button" onClick={() => state.openFilters(1)}><T>Mức lương</T></button>
        <button type="button" onClick={() => state.openFilters(3)}><T>Ca làm · Phúc lợi</T></button>
        {state.filterCount > 0 && <button type="button" onClick={state.reset}><T>Đặt lại</T></button>}
      </div>
      {state.geoState === 'loading' && <p role="status" className="home-discovery-status"><T>Đang xác định vị trí…</T></p>}
      {(state.geoState === 'denied' || state.geoState === 'unsupported') && <p role="status" className="home-discovery-status"><T>Không lấy được vị trí. Bạn vẫn có thể</T> <button type="button" onClick={state.openLocation}><T>chọn khu vực</T></button>.</p>}
      {!state.jobs.length && !state.loading && !state.jobsError && <div className="home-discovery-empty"><strong><T>Chưa có việc phù hợp</T></strong><p><T>Thử thay đổi khu vực hoặc điều kiện tìm kiếm.</T></p><button type="button" onClick={state.reset}><T>Đặt lại điều kiện</T></button><button type="button" onClick={() => navigate('/viec-lam/tim-kiem')}><T>Tìm theo khu vực</T></button></div>}
    </div>
    {menuOpen && <HomeMenu onClose={() => setMenuOpen(false)} />}
  </>
}
