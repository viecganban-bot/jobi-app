import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronLeft, Search } from 'lucide-react'
import { useBrands } from '../../context/BrandsContext'
import { brandImageUrl } from '../../lib/brandLogo'
import { useAppJobs } from '../data/useAppData'
import { BRAND_GRID_SORT_LABELS, brandGridModel, type BrandGridCategory, type BrandGridSort } from './brandGridModel'
import './brandGrid.css'

// 브랜드 목록(V3 브랜드 화면): 검색창 → 업종 칩 → "Đang tuyển" 정렬 → 브랜드 타일 3열 격자(공고 수 배지). 브랜드·건수·로고는 기존 데이터와 함수(brandGridModel → computeBrandCounts·brandImageUrl)를 그대로 쓰고,
// 타일을 누르면 기존 브랜드 상세(/thuong-hieu/:key)로 간다. 공고가 없는 브랜드는 나오지 않는다(홈 브랜드 줄과 같은 기준, 가짜 타일 없음).
export default function BrandGridScreen() {
  const navigate = useNavigate()
  const { brands, loading: brandsLoading } = useBrands()
  const { jobs, loading: jobsLoading, jobsError } = useAppJobs()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<BrandGridCategory>('all')
  const [sort, setSort] = useState<BrandGridSort>('count')
  const model = useMemo(() => brandGridModel(brands, jobs, { query, category, sort }), [brands, jobs, query, category, sort])
  const loading = brandsLoading || jobsLoading

  let body: React.ReactNode
  if (model.tiles.length > 0) {
    body = (
      <div className="app-bgrid" data-testid="app-brand-grid-list">
        {model.tiles.map((b) => {
          const logo = brandImageUrl(b)
          return (
            <Link key={b.id} to={`/thuong-hieu/${encodeURIComponent(b.linkTo)}`} className="app-bgrid__tile" data-brand-id={b.id} data-count={b.count}>
              <span className="app-bgrid__badge" aria-hidden>{b.count}</span>
              <span className="app-brand__logo" style={logo ? undefined : { background: b.color }}>{logo ? <img src={logo} alt="" loading="lazy" /> : b.initial}</span>
              <span className="app-brand__name">{b.name}</span>
              <small>{b.count} tin</small>
            </Link>
          )
        })}
      </div>
    )
  } else if (loading) body = <p className="app-state" role="status">Đang tải…</p>
  else if (jobsError && model.total === 0) body = <p className="app-state" role="alert">Không tải được danh sách thương hiệu. Vui lòng thử lại sau.</p>
  else if (model.total === 0) body = <p className="app-state" data-testid="app-brand-grid-empty">Hiện chưa có thương hiệu nào đang tuyển.</p>
  else body = <p className="app-state" data-testid="app-brand-grid-empty">Không tìm thấy thương hiệu phù hợp.</p>

  return (
    <div className="app-page" data-testid="app-brand-grid" data-total={model.total}>
      <header className="app-pagebar">
        <button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={() => navigate(-1)}><ChevronLeft size={24} aria-hidden /></button>
        <h1 className="app-pagebar__title">Thương hiệu tuyển dụng</h1>
        <Link to="/tim-kiem" className="app-icon-btn" aria-label="Tìm kiếm việc làm"><Search size={22} aria-hidden /></Link>
      </header>
      <label className="app-bgrid-search">
        <Search size={20} aria-hidden />
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm thương hiệu" aria-label="Tìm thương hiệu" enterKeyHint="search" autoComplete="off" />
      </label>
      {model.categories.length > 0 && (
        <div className="app-chip-row app-bgrid-chips" role="group" aria-label="Ngành nghề">
          <button type="button" className={'app-chip' + (category === 'all' ? ' app-on' : '')} aria-pressed={category === 'all'} onClick={() => setCategory('all')}>Tất cả</button>
          {model.categories.map((c) => (
            <button key={c.id} type="button" className={'app-chip' + (category === c.id ? ' app-on' : '')} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>{c.label}</button>
          ))}
        </div>
      )}
      <div className="app-section__head">
        <h2>Đang tuyển</h2>
        <label className="app-bgrid-sort">
          <select value={sort} onChange={(e) => setSort(e.target.value as BrandGridSort)} aria-label="Sắp xếp">
            {(Object.keys(BRAND_GRID_SORT_LABELS) as BrandGridSort[]).map((k) => <option key={k} value={k}>Sắp xếp: {BRAND_GRID_SORT_LABELS[k]}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden />
        </label>
      </div>
      {body}
    </div>
  )
}
