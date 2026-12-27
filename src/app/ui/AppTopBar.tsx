import { Link } from 'react-router-dom'
import { ChevronDown, MapPin, Menu, Search } from 'lucide-react'
import { useAppFilters } from '../filters/AppFilters'
import { shortProvince } from './RegionSheet'
import AppLangButton from './AppLangButton'

// 상단바(V3): 왼쪽 지역 선택, 오른쪽 언어·검색·메뉴(언어 버튼은 웹 휴대폰 머리 줄과 같은 자리 — 검색 왼쪽, 대표 2026-12-22).
export default function AppTopBar({ onRegion }: { onRegion: () => void }) {
  const { filters } = useAppFilters()
  return (
    <header className="app-topbar">
      <button type="button" className="app-topbar__region" onClick={onRegion} aria-label="Chọn khu vực">
        <MapPin size={20} aria-hidden /><span>{filters.province ? shortProvince(filters.province) : 'Toàn quốc'}</span><ChevronDown size={18} aria-hidden />
      </button>
      <AppLangButton />
      <Link to="/tim-kiem" className="app-icon-btn" aria-label="Tìm kiếm việc làm"><Search size={24} aria-hidden /></Link>
      <Link to="/menu" className="app-icon-btn" aria-label="Mở tất cả danh mục"><Menu size={24} aria-hidden /></Link>
    </header>
  )
}
