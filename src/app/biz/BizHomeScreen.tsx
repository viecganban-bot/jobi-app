import { Link } from 'react-router-dom'
import { ChevronRight, Menu as MenuIcon } from 'lucide-react'
import { APPLICATION_STATUS_META } from '../../lib/applicationsStorage'
import BizGate from './BizGate'
import { applicantSummary, recentApplications, STATUS_TONE } from './bizView'
import { useBizData } from './useBizData'
import '../v3b.css'

const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN') }

// 기업 홈(V3 시안 d12_1): 큰 제목 · 통계 카드 3개 · 등록 버튼 · 새 지원자. 숫자의 뜻은 예전 그대로(내 공고 수 · 검토 대기 지원 · 전체 지원 — 웹 기업 대시보드와 같은 lib).
// 예전의 「Quản lý」 두 줄(공고 관리·지원자)은 아래 탭과 「Xem tất cả」가 같은 화면으로 이어져 시안에 맞춰 뺐다.
function Home({ userId }: { userId: string }) {
  const data = useBizData(userId)
  const recent = recentApplications(data.applications, 5)
  return (
    <div className="app-page" data-testid="app-biz-home">
      <header className="app-pagebar" style={{ paddingLeft: 16 }}>
        <h1 className="app-pagebar__title" style={{ paddingLeft: 0 }}>Việc gần tôi · Doanh nghiệp</h1>
        <Link className="app-icon-btn" to="/menu" aria-label="Menu"><MenuIcon size={24} aria-hidden /></Link>
      </header>
      <div className="app-v3-h1">Bảng điều khiển nhà tuyển dụng</div>
      <section className="app-v3-dash" aria-label="Thống kê nhanh">
        <div><span>Tin đang đăng</span><b>{data.jobsLoading ? '–' : data.jobs.length}</b></div>
        <div><span>Chờ xét duyệt</span><b>{data.pending.length}</b></div>
        <div><span>Tổng ứng viên</span><b>{data.applications.length}</b></div>
      </section>
      <Link className="app-v3-cta app-v3-cta--lg" to="/biz/dang-tin">+ Đăng tin tuyển dụng</Link>
      <div className="app-v3-sec" style={{ paddingTop: 6 }}><h2>Ứng viên mới</h2><Link to="/biz/quan-ly-tin?tab=ung-vien">Xem tất cả <ChevronRight size={14} aria-hidden /></Link></div>
      {recent.length === 0 ? <p className="app-state">{data.jobs.length === 0 ? 'Đăng tin để nhận ứng viên.' : 'Chưa có ứng viên nào.'}</p> : (
        <div>{recent.map((a) => (
          <Link key={a.id ?? a.appliedAt} to="/biz/quan-ly-tin?tab=ung-vien" className="app-v3-apc">
            <span className="app-v3-av app-v3-av--sm" aria-hidden>{(a.seekerName ?? '?').trim().charAt(0).toUpperCase()}</span>
            <span className="app-v3-apc__main"><div>{a.seekerName ?? 'Ẩn danh'}</div><div>{a.jobTitle}</div><div>{applicantSummary(a.cvSnapshot) || `Nộp ngày ${fmt(a.appliedAt)}`}</div></span>
            <span className={'app-st app-st--' + STATUS_TONE[a.status]} style={{ alignSelf: 'flex-start' }}>{APPLICATION_STATUS_META[a.status]?.labelVi ?? a.status}</span>
          </Link>
        ))}</div>
      )}
    </div>
  )
}

export default function BizHomeScreen() { return <BizGate>{(userId) => <Home userId={userId} />}</BizGate> }
