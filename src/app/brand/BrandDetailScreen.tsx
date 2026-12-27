import { useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { useBrands } from '../../context/BrandsContext'
import { brandImageUrl } from '../../lib/brandLogo'
import { useAppJobs, useSavedJobIds } from '../data/useAppData'
import AppJobCard from '../ui/AppJobCard'
import { brandDetailModel } from './brandDetailModel'

// 브랜드 상세(V3 브랜드 화면 흐름): 로고·이름·업종 + 그 브랜드의 공개 공고와 건수. 공고 카드는 기존 앱 카드(회사·지점·지역 표시)이며 누르면 기존 앱 상세로 간다.
export default function BrandDetailScreen() {
  const { key } = useParams()
  const navigate = useNavigate()
  const { brands, loading: brandsLoading } = useBrands()
  const { jobs, loading: jobsLoading, jobsError } = useAppJobs()
  const saved = useSavedJobIds()
  const model = useMemo(() => brandDetailModel(brands, key, jobs), [brands, key, jobs])
  const logo = model ? brandImageUrl(model.brand) : undefined
  let list: React.ReactNode = null
  if (model) {
    if (jobsError && model.count === 0) list = <p className="app-state" role="alert">Không tải được danh sách việc làm. Vui lòng thử lại sau.</p>
    else if (jobsLoading && model.count === 0) list = <p className="app-state" role="status">Đang tải việc làm…</p>
    else if (model.count === 0) list = <p className="app-state" data-testid="app-brand-empty">Thương hiệu này hiện chưa có tin tuyển dụng.</p>
    else list = model.jobs.map((j) => <AppJobCard key={j.id} job={j} saved={saved.set.has(j.id)} onToggleSave={saved.toggle} />)
  }
  return (
    <div className="app-page" data-testid="app-brand" data-brand-id={model?.brand.id} data-count={model?.count}>
      <header className="app-pagebar">
        <button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button>
        <h1 className="app-pagebar__title">{model?.brand.name ?? 'Thương hiệu'}</h1>
      </header>
      {!model && (brandsLoading
        ? <p className="app-state" role="status">Đang tải…</p>
        : <div className="app-state"><p>Không tìm thấy thương hiệu này.</p><Link className="app-btn app-btn--primary" to="/thuong-hieu">Xem thương hiệu khác</Link></div>)}
      {model && (
        <>
          <section className="app-brandhead" aria-label="Thông tin thương hiệu">
            <span className="app-brand__logo app-brandhead__logo" style={logo ? undefined : { background: model.brand.color }}>{logo ? <img src={logo} alt="" /> : model.brand.initial}</span>
            <div><p className="app-brandhead__name">{model.brand.name}</p>{model.categoryLabel && <p className="app-brandhead__cat">{model.categoryLabel}</p>}</div>
          </section>
          <section aria-label="Việc làm của thương hiệu">
            <div className="app-listbar"><span><b>{model.count}</b> việc làm</span></div>
            {list}
          </section>
        </>
      )}
    </div>
  )
}
