import { Link, useNavigate } from 'react-router-dom'
import { Bell, Briefcase, CalendarDays, ChevronLeft, ChevronRight, FileText, Menu as MenuIcon, MessageSquare, SlidersHorizontal, Star, User, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useNotifications } from '../../context/NotificationContext'
import { loadViewHistory } from '../../lib/viewHistoryStorage'
import { useAppliedJobIds, useCvSaved, useSavedJobIds } from '../data/useAppData'
import '../v3b.css'

function Row({ to, href, icon, children }: { to?: string; href?: string; icon: ReactNode; children: ReactNode }) {
  const inner = <><span className="app-menu__icon">{icon}</span><span>{children}</span><ChevronRight size={18} aria-hidden /></>
  return to ? <Link className="app-menu__row" to={to}>{inner}</Link> : <a className="app-menu__row" href={href}>{inner}</a>
}

// 마이 탭(구직자, V3 시안 d10): 로그인 전에는 로그인 유도, 후에는 프로필 행·4칸 현황·CV 안내·그룹별 메뉴(활동·프로필·계정). CV 화면은 /ho-so/cv.
// 항목은 모두 기존 화면으로 이어진다 — 시안에만 있고 화면이 없는 항목(결제·인재 검색 등)은 만들지 않았다.
export default function MeScreen() {
  const { user, loading, logout } = useAuth()
  const { unreadCount } = useNotifications()
  const navigate = useNavigate()
  const applied = useAppliedJobIds()
  const saved = useSavedJobIds()
  const viewed = loadViewHistory().length
  const cvSaved = useCvSaved(user?.id)
  const onLogout = async () => { await logout(); navigate('/', { replace: true }) }
  const initial = (user?.name || user?.email || '?').trim().charAt(0).toUpperCase()
  return (
    <div className="app-page" data-testid="app-me">
      <header className="app-pagebar">
        <button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button>
        <h1 className="app-pagebar__title">Của tôi</h1>
        <Link className="app-icon-btn" to="/menu" aria-label="Menu"><MenuIcon size={24} aria-hidden /></Link>
      </header>
      {loading ? <p className="app-state" role="status">Đang tải…</p> : !user ? (
        <div className="app-menu__login"><p>Đăng nhập để ứng tuyển nhanh bằng CV đã lưu</p><div><Link className="app-btn app-btn--primary" to="/dang-nhap?redirect=%2Fho-so">Đăng nhập</Link><Link className="app-btn" to="/dang-ky">Đăng ký</Link></div></div>
      ) : (
        <div className="app-v3-prof" data-testid="app-me-card">
          <span className="app-v3-av" aria-hidden>{initial}</span>
          <div className="app-v3-prof__who"><div className="app-v3-prof__name">{user.name || 'Người dùng'}</div><div className="app-v3-prof__sub">{user.email}</div></div>
          <Link className="app-v3-pill" to="/ho-so/cv">Chỉnh sửa</Link>
        </div>
      )}
      <div className="app-v3-stat" data-testid="app-me-stats">
        <Link to="/ho-so/cv"><b>{cvSaved ? 1 : 0}</b><span>CV</span></Link>
        <Link to="/ho-so/ung-tuyen"><b>{applied.size}</b><span>Đã ứng tuyển</span></Link>
        <Link to="/danh-sach/da-luu"><b>{saved.set.size}</b><span>Đã lưu</span></Link>
        <Link to="/danh-sach/da-xem"><b>{viewed}</b><span>Đã xem</span></Link>
      </div>
      {!cvSaved && (
        <div className="app-v3-prog" data-testid="app-me-cvnotice">
          <strong>Bạn có CV chưa hoàn tất</strong>
          <p>Hoàn thiện CV để ứng tuyển nhanh hơn</p>
          <Link className="app-v3-cta" to="/ho-so/cv">Tiếp tục viết CV</Link>
        </div>
      )}
      <h2 className="app-menu__group app-v3-group--first">Hoạt động</h2>
      <Row to="/ho-so/tin-nhan" icon={<MessageSquare size={20} aria-hidden />}>Tin nhắn</Row>
      <Row to="/ho-so/thong-bao" icon={<Bell size={20} aria-hidden />}>Thông báo{unreadCount > 0 ? ` (${unreadCount} mới)` : ''}</Row>
      <Row to="/ho-so/phong-van" icon={<CalendarDays size={20} aria-hidden />}>Phỏng vấn sắp tới</Row>
      <Row to="/danh-sach/phu-hop" icon={<Star size={20} aria-hidden />}>Việc phù hợp với bạn</Row>
      <h2 className="app-menu__group">Hồ sơ</h2>
      <Row to="/ho-so/cv" icon={<User size={20} aria-hidden />}>Thông tin cá nhân</Row>
      <Row to="/ho-so/dieu-kien" icon={<SlidersHorizontal size={20} aria-hidden />}>Điều kiện tìm việc & thông báo</Row>
      <h2 className="app-menu__group">Tài khoản</h2>
      {user?.role === 'employer' && <Row to="/biz" icon={<Briefcase size={20} aria-hidden />}>Tài khoản nhà tuyển dụng</Row>}
      <Row to="/menu" icon={<FileText size={20} aria-hidden />}>Tất cả tiện ích</Row>
      {user && <button type="button" className="app-menu__row app-v3-row-btn" onClick={onLogout}><span className="app-menu__icon"><X size={20} aria-hidden /></span><span>Đăng xuất</span><ChevronRight size={18} aria-hidden /></button>}
    </div>
  )
}
