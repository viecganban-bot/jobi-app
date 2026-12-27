import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Flame } from 'lucide-react'
import type { Job } from '../../types/job'
import { useJobAreas } from '../data/useAppData'
import { useAppFilters } from '../filters/AppFilters'
import { computeHotAreas, hasConfirmedPlace, HOT_AREA_FEW } from './hotAreas'

// 인기 지역 알바(핫플 알바, #1224) — 확정 좌표·주소가 있는 공개 공고가 많은 지역을 건수 순으로 보여 주고,
// 누르면 그 지역을 지역 필터로 걸어 지역별 공고 목록으로 간다. 지역 판정 자료는 이 섹션이 마운트된 뒤에 따로 불러온다.
export default function HotAreas({ jobs, loading }: { jobs: Job[]; loading: boolean }) {
  const { patch } = useAppFilters()
  const placed = useMemo(() => jobs.filter(hasConfirmedPlace), [jobs])
  const areas = useJobAreas(placed, placed.length > 0)
  const hot = useMemo(() => computeHotAreas(placed, areas), [placed, areas])
  const resolving = placed.length > 0 && areas.size === 0

  return (
    <section className="app-section" aria-label="Khu vực việc làm nổi bật" data-testid="app-hot-areas">
      <div className="app-section__head"><h2><Flame size={18} aria-hidden /> Khu vực nổi bật</h2><Link to="/danh-sach/khu-vuc">Xem tất cả<ChevronRight size={14} aria-hidden /></Link></div>
      {(loading || resolving) && hot.length === 0 && <p className="app-state" role="status">Đang tải khu vực…</p>}
      {!loading && !resolving && hot.length === 0 && <p className="app-state">Chưa có khu vực nào có đủ vị trí đã xác minh. Hãy chọn khu vực để xem việc làm.</p>}
      {hot.length > 0 && (
        <ol className="app-hot">
          {hot.map((a) => (
            <li key={a.key}>
              <Link to="/danh-sach/khu-vuc" onClick={() => patch({ province: a.province, wards: a.ward ? [a.ward] : [] })}>
                <span>{a.label}</span><small>{a.count} tin</small>
              </Link>
            </li>
          ))}
        </ol>
      )}
      {hot.length > 0 && hot[0].count < HOT_AREA_FEW && <p className="app-state" data-testid="app-hot-few">Hiện chưa có nhiều tin ở mỗi khu vực — danh sách sẽ cập nhật khi có thêm tin có vị trí xác minh.</p>}
    </section>
  )
}
