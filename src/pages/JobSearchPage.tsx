import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { NavLink, useNavigate, useSearchParams } from 'react-router-dom'
import { X } from 'lucide-react'
import ApplyModal from '../components/ApplyModal'
import JobCard from '../components/JobCard'
import { NoPublicJobs } from '../components/NoPublicJobs'
import { useApply } from '../components/useApply'
import { useAuth } from '../context/AuthContext'
import { useJobs } from '../context/JobsContext'
import { JOB_DURATION_OPTIONS } from '../data/jobDuration'
import { ALL_CATEGORIES, CATEGORY_LABELS } from '../data/categories'
import { REGION_MACRO_TABS, type JobRegionId } from '../data/jobRegions'
import { SUBCATEGORY_LABELS } from '../data/subcategories'
import { computePreferredCategories, filterAndSortJobs, parseJobSearchParamsFromQueryString, type JobSearchParams } from '../lib/jobSearch'
import { buildRepresentativePageCopy, isRepresentativeCandidate, normalizeSearchQuery } from '../lib/representativeSearchPages'
import { loadApplications } from '../lib/applicationsStorage'
import { loadSavedJobIds, toggleSavedJobId } from '../lib/storage'
import type { Job, JobCategory } from '../types/job'
import { T, useT } from '../lib/i18n'
import { applyNear, distanceBand, formatDistance, nearConditions, parseNear, writeNear, type NearQuery } from '../lib/nearSearch'
import '../components/home/nearHome.css'
import './jobSearch.css'
import { MapPin } from 'lucide-react'
import { mapVisit, type MapVisit } from '../lib/mapOrigin'
import { useFirstPublished } from '../lib/useFirstPublished'

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const
const noPlace: MapVisit = { origin: null, viewport: null, bounds: null }
const noSubscribe = () => () => {}
const thisPlace = () => mapVisit
const serverPlace = () => noPlace
const ALL_REGIONS = REGION_MACRO_TABS.flatMap((t) => t.provinces)

/**
 * 공개 검색 전용 페이지 — 2026-09-22 사용자 지시("일반 알바 검색 노출...
 * 기존 검색 로직을 재사용하는 공개 검색 전용 경로... 홈 전체 SSR은
 * 필수 아님"). Home.tsx의 히어로/브랜드 캐러셀/광고 슬롯 등 마케팅성
 * 섹션은 그대로 두고(그 부분까지 SSR할 필요는 없다는 지시), 실제 검색
 * 결과 목록만 [src/lib/jobSearch.ts](../lib/jobSearch.ts)의 공유 함수로
 * 뽑아내 이 페이지와 entry-server.tsx 양쪽에서 그대로 재사용한다 — Home.tsx도
 * 이미 같은 공유 함수를 쓰도록 리팩터링됐으므로, 필터 로직 자체는 두
 * 화면이 완전히 같다. URL 쿼리스트링 파라미터명은 Home.tsx가 이미 쓰던
 * ?q=/?cat=/?region=/?urgent=/?sort= 관례를 그대로 따른다(헤더 메가메뉴
 * 링크 등 기존 딥링크와 어휘를 맞추기 위함).
 */
export function JobSearchPage() {
  const tr = useT()
  const { jobs } = useJobs()
  const { user } = useAuth()
  const navigate = useNavigate()
  const { status, job: applyJob, profile, openApply, confirm, close, retry } = useApply()
  const [searchParams, setSearchParams] = useSearchParams()

  const queryString = searchParams.toString()
  const lastWrittenQuery = useRef(queryString)
  const skipUrlWrite = useRef(false)
  const [jobDurations, setJobDurations] = useState<string[]>(() => parseJobSearchParamsFromQueryString(queryString).jobDurations ?? [])
  const [pledgeOnly, setPledgeOnly] = useState(() => searchParams.get('pledge') === '1')

  const [search, setSearch] = useState(() => searchParams.get('q') ?? '')
  const [category, setCategory] = useState<JobCategory | 'all'>(
    () => (searchParams.get('cat') as JobCategory | null) ?? 'all',
  )
  const [subcategory, setSubcategory] = useState(() => searchParams.get('sub') ?? '')
  const [selectedCity, setSelectedCity] = useState<JobRegionId | null>(
    () => (searchParams.get('region') as JobRegionId | null) ?? null,
  )
  const [brandFilter, setBrandFilter] = useState<string | null>(() => searchParams.get('brand') ?? null)
  const [urgentOnly, setUrgentOnly] = useState(() => searchParams.get('urgent') === '1')
  const [todayOnly, setTodayOnly] = useState(() => searchParams.get('today') === '1')
  const [sortMode, setSortMode] = useState<'none' | 'salary' | 'recommended'>(() => {
    const s = searchParams.get('sort')
    return s === 'salary' || s === 'recommended' ? s : 'none'
  })
  const [pageSize, setPageSize] = useState<number>(() => {
    const n = Number(searchParams.get('pageSize'))
    return PAGE_SIZE_OPTIONS.includes(n as (typeof PAGE_SIZE_OPTIONS)[number]) ? n : 20
  })
  const [page, setPage] = useState<number>(() => {
    const n = Number(searchParams.get('page'))
    return Number.isInteger(n) && n > 0 ? n : 1
  })

  // 메인 '내 주변 일자리'의 전체 보기에서 넘어온 위치·반경·조건(대표 2026-12-23). 메인과 같은 함수로 거른다.
  const [near, setNear] = useState<NearQuery | null>(() => parseNear(queryString))
  const published = useFirstPublished()

  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(loadSavedJobIds(user?.id)))
  const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!user?.id) { setAppliedIds(new Set()); return }
    let cancelled = false
    loadApplications().then((apps) => {
      if (cancelled) return
      setAppliedIds(new Set(apps.filter((a) => a.seekerId === user.id).map((a) => a.jobId)))
    })
    return () => { cancelled = true }
  }, [user?.id])

  // 필터가 바뀌면 페이지 번호를 1로 되돌린다(다른 조건으로 바뀐 목록에서
  // 이전 페이지 번호가 그대로 유지되면 빈 페이지를 보게 될 수 있음).
  const updateFilter = useCallback(<T,>(setter: (v: T) => void) => (v: T) => { setter(v); setPage(1) }, [])

  // URL 동기화(useEffect)와 대표 페이지 H1 판정(아래) 둘 다 "지금 필터
  // 상태를 쿼리스트링으로" 필요해서 하나로 합쳤다 — api/ssr.js의
  // normalizeSearchQuery()가 sort/page/pageSize를 무시하고 cat=/region=
  // 단일 조건만 보는 것과 동일한 입력을 만들어야 서버(대표 페이지 title/
  // meta)와 클라이언트(H1)가 같은 케이스를 같은 것으로 판정한다.
  const currentSearchString = useMemo(() => {
    const params = new URLSearchParams()
    if (search) params.set('q', search)
    if (category !== 'all') params.set('cat', category)
    if (subcategory) params.set('sub', subcategory)
    if (selectedCity) params.set('region', selectedCity)
    if (brandFilter) params.set('brand', brandFilter)
    if (urgentOnly) params.set('urgent', '1')
    if (todayOnly) params.set('today', '1')
    if (jobDurations.length) params.set('duration', jobDurations.join(','))
    if (pledgeOnly) params.set('pledge', '1')
    if (sortMode !== 'none') params.set('sort', sortMode)
    if (pageSize !== 20) params.set('pageSize', String(pageSize))
    if (page !== 1) params.set('page', String(page))
    if (near) writeNear(params, near)
    return params.toString()
  }, [search, category, subcategory, selectedCity, brandFilter, urgentOnly, todayOnly, jobDurations, pledgeOnly, sortMode, pageSize, page, near])

  // Header navigation/back may change the query while this page stays mounted.
  // Apply external URLs first; never overwrite them with the previous filter state.
  useEffect(() => {
    if (queryString === lastWrittenQuery.current) return
    lastWrittenQuery.current = queryString
    skipUrlWrite.current = true
    const next = parseJobSearchParamsFromQueryString(queryString)
    setSearch(next.search); setCategory(next.category); setSubcategory(next.subcategory)
    setSelectedCity(next.selectedCity); setBrandFilter(next.brandFilter)
    setUrgentOnly(next.urgentOnly); setTodayOnly(next.todayOnly); setSortMode(next.sortMode)
    setNear(parseNear(queryString))
    setJobDurations(next.jobDurations ?? []); setPledgeOnly(next.pledgeOnly ?? false)
    const n = Number(searchParams.get('pageSize'))
    setPageSize(PAGE_SIZE_OPTIONS.includes(n as 20 | 50 | 100) ? n : 20)
    const p = Number(searchParams.get('page'))
    setPage(Number.isInteger(p) && p > 0 ? p : 1)
  }, [queryString, searchParams])
  useEffect(() => {
    if (skipUrlWrite.current) { skipUrlWrite.current = false; return }
    if (currentSearchString === queryString) return
    lastWrittenQuery.current = currentSearchString
    setSearchParams(new URLSearchParams(currentSearchString), { replace: true })
  }, [currentSearchString, queryString, setSearchParams])

  const handleToggleSave = useCallback((job: Job) => {
    toggleSavedJobId(job.id, user?.id)
    setSavedIds(new Set(loadSavedJobIds(user?.id)))
  }, [user?.id])
  const handleApply = useCallback((job: Job) => {
    if (!user) { navigate('/dang-nhap'); return }
    openApply(job)
  }, [user, navigate, openApply])
  const isApplied = useCallback((id: string) => appliedIds.has(id), [appliedIds])

  const preferredCategories = useMemo(() => computePreferredCategories(jobs, savedIds, appliedIds), [jobs, savedIds, appliedIds])

  const searchParamsObj: JobSearchParams = { search, category, subcategory, urgentOnly, todayOnly, selectedCity, brandFilter, sortMode, jobDurations, pledgeOnly }
  // 서버는 고른 위치를 모른다: 서버가 그린 화면을 이어받는 첫 순간만 빈 값, 바로 이 창에 기억한 위치로 다시 그린다.
  const place = useSyncExternalStore(noSubscribe, thisPlace, serverPlace)
  const nearResult = useMemo(() => near ? applyNear(jobs, near, place, published) : null, [jobs, near, place, published])
  const filtered = useMemo(
    () => {
      const list = filterAndSortJobs(nearResult ? nearResult.entries.map((e) => e.job) : jobs, searchParamsObj, preferredCategories)
      if (!nearResult || !near?.byDistance || sortMode !== 'none') return list
      const km = new Map(nearResult.entries.map((e) => [e.job.id, e.distanceKm ?? Number.POSITIVE_INFINITY]))
      return [...list].sort((a, b) => km.get(a.id)! - km.get(b.id)!)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [jobs, nearResult, near, search, category, subcategory, urgentOnly, todayOnly, selectedCity, brandFilter, sortMode, jobDurations, pledgeOnly, preferredCategories],
  )

  // 메인에서 위치(반경·지도 화면)를 정하고 온 목록에는 지역 칸이 필요 없다. 위치 조건을 지우면 다시 나온다
  const placeChosen = !!near && near.scope !== 'all' && !nearResult?.lost && !selectedCity
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const clampedPage = Math.min(page, totalPages)
  const visible = useMemo(
    () => filtered.slice((clampedPage - 1) * pageSize, clampedPage * pageSize),
    [filtered, clampedPage, pageSize],
  )

  // 가까운 순(대표 2026-12-25): 공고마다 거리를 적고, 1km 안 · 1~2km … 구간으로 나눈다. 기준 위치가 있을 때만
  const kmOf = useMemo(() => new Map((nearResult?.origin ? nearResult.entries : []).flatMap((e) => e.distanceKm === null ? [] : [[e.job.id, e.distanceKm] as const])), [nearResult])
  const byDistance = !!near?.byDistance && sortMode === 'none' && kmOf.size > 0
  const bandOf = (id: string) => {
    const km = kmOf.get(id)
    if (!byDistance || km === undefined) return ''
    const { from, to } = distanceBand(km, near?.filters.radiusKm ?? null)
    return from === 0 ? tr('Trong # km').replace('#', String(to)) : to === null ? tr('Trên # km').replace('#', String(from)) : `${from} – ${to} km`
  }

  const clearFilters = () => {
    setNear(null)
    setSearch(''); setCategory('all'); setSubcategory(''); setSelectedCity(null)
    setJobDurations([]); setPledgeOnly(false); setBrandFilter(null); setUrgentOnly(false); setTodayOnly(false); setSortMode('none'); setPage(1)
  }
  const activeFilterCount = (near ? 1 : 0) + (search ? 1 : 0) + (category !== 'all' ? 1 : 0) + (subcategory ? 1 : 0)
    + (selectedCity ? 1 : 0) + (brandFilter ? 1 : 0) + (urgentOnly ? 1 : 0) + (todayOnly ? 1 : 0) + (sortMode !== 'none' ? 1 : 0) + (jobDurations.length ? 1 : 0) + (pledgeOnly ? 1 : 0)

  // 2026-09-22 지시 — 대표 업직종/지역 페이지는 H1을 실제 필터명+실제
  // 결과 수로 개별화한다. api/ssr.js가 <title>/<meta description>에
  // 쓰는 것과 완전히 같은 buildRepresentativePageCopy()라 SSR과 hydration
  // 후 값이 어긋나지 않는다(둘 다 "지금 이 URL의 대표 조건 + filtered.length"
  // 라는 같은 입력으로 계산). 대표 후보가 아니면(기본 페이지, 비대표
  // 조합) null이라 기존 공통 문구 그대로 쓴다.
  const normalizedQuery = normalizeSearchQuery(currentSearchString)
  const representativeCopy = isRepresentativeCandidate(normalizedQuery)
    ? buildRepresentativePageCopy(normalizedQuery, filtered.length)
    : null

  return (
    <div className="page jobs-menu-page job-search-page">
      <header className="page-header">
        <h1 className="page-header__title">{representativeCopy?.h1 ?? 'Tìm việc làm'}</h1>
        <p className="page-header__lead">
          Tìm kiếm và lọc toàn bộ tin tuyển dụng đang hoạt động trên Việc gần tôi.
        </p>
      </header>

      <div className="jm-filter-row" style={{ marginBottom: 16 }}>
        <input
          type="text"
          className="jm-filter-dropdown__search"
          placeholder="Tìm theo tên công việc, công ty, khu vực..."
          value={search}
          onChange={(e) => updateFilter(setSearch)(e.target.value)}
          style={{ maxWidth: 420 }}
        />
      </div>

      <div className="jm-urgent-filters">
        <select
          className="home-category-panel__select"
          value={category}
          onChange={(e) => { updateFilter(setCategory)(e.target.value as JobCategory | 'all'); setSubcategory('') }}
          aria-label="Ngành nghề"
        >
          <option value="all">Tất cả ngành nghề</option>
          {ALL_CATEGORIES.map((c) => <option key={c} value={c}>{tr(CATEGORY_LABELS[c])}</option>)}
        </select>
        {category !== 'all' && SUBCATEGORY_LABELS[category] && (
          <select
            className="home-category-panel__select"
            value={subcategory}
            onChange={(e) => updateFilter(setSubcategory)(e.target.value)}
            aria-label="Phân loại chi tiết"
          >
            <option value="">Tất cả phân loại chi tiết</option>
            {Object.entries(SUBCATEGORY_LABELS[category]!).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        )}
        {!placeChosen && <select
          className="home-category-panel__select"
          value={selectedCity ?? ''}
          onChange={(e) => updateFilter(setSelectedCity)((e.target.value || null) as JobRegionId | null)}
          aria-label="Khu vực"
        >
          <option value="">Tất cả khu vực</option>
          {ALL_REGIONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>}
        <select
          className="home-category-panel__select"
          value={sortMode === 'none' && near?.byDistance ? 'distance' : sortMode}
          onChange={(e) => {
            const v = e.target.value as 'none' | 'salary' | 'recommended' | 'distance'
            if (near) setNear({ ...near, byDistance: v === 'distance' })
            updateFilter(setSortMode)(v === 'distance' ? 'none' : v)
          }}
          aria-label="Sắp xếp"
        >
          {near?.scope === 'radius' && <option value="distance">Gần bạn nhất</option>}
          <option value="none">Mới nhất</option>
          <option value="salary">Lương cao</option>
          <option value="recommended">Gợi ý cho bạn</option>
        </select>
        <select className="home-category-panel__select" aria-label="Thời gian làm việc"
          value={jobDurations[0] ?? ''} onChange={e => updateFilter(setJobDurations)(e.target.value ? [e.target.value] : [])}>
          <option value="">Tất cả thời gian làm việc</option>
          {JOB_DURATION_OPTIONS.map(duration => <option key={duration} value={duration}>{duration}</option>)}
        </select>
        <label className="jm-workhour-exclude">
          <input type="checkbox" checked={pledgeOnly} onChange={e => updateFilter(setPledgeOnly)(e.target.checked)} />
          Có cam kết hợp đồng / BHXH
        </label>
        <label className="jm-workhour-exclude">
          <input type="checkbox" checked={urgentOnly} onChange={(e) => updateFilter(setUrgentOnly)(e.target.checked)} />
          Chỉ tuyển gấp
        </label>
        <label className="jm-workhour-exclude">
          <input type="checkbox" checked={todayOnly} onChange={(e) => updateFilter(setTodayOnly)(e.target.checked)} />
          Làm hôm nay
        </label>
      </div>

      {near && (
        <div className="near-conditions" aria-label="Điều kiện từ bản đồ">
          {nearConditions(near).map((c) => (
            <button key={c.key} type="button" onClick={() => { setNear(c.without); setPage(1) }}><T>{c.label}</T><X size={13} aria-label="Bỏ điều kiện" /></button>
          ))}
          {nearResult?.lost && place === mapVisit && <p role="status"><T>Vị trí đã chọn không còn được lưu sau khi tải lại trang — đang hiển thị mọi khu vực.</T> <NavLink to="/" className="near-link"><T>Chọn lại vị trí</T></NavLink></p>}
        </div>
      )}

      <div className="jm-urgent-toolbar">
        <p className="jm-result-count">
          Tổng {filtered.length} việc làm
          {activeFilterCount > 0 && (
            <button type="button" className="jm-clear-filters" onClick={clearFilters}>Xóa hết bộ lọc</button>
          )}
        </p>
        <div className="jm-urgent-toolbar__controls">
          <select
            className="jm-urgent-toolbar__select"
            value={pageSize}
            onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
            aria-label="Số lượng hiển thị"
          >
            {PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}{tr(' tin/trang')}</option>)}
          </select>
        </div>
      </div>

      {jobs.length === 0 ? (
        <NoPublicJobs />
      ) : visible.length === 0 ? (
        <div className="city-result__empty">
          <span>🔍</span>
          <p>Không tìm thấy việc làm phù hợp với bộ lọc hiện tại.</p>
          <NavLink to="/viec-lam/tim-kiem">← Xem tất cả việc làm</NavLink>
        </div>
      ) : (
        <>
          <div className="home-jobs-grid">
            {visible.map((job, i) => (
              <Fragment key={job.id}>
              {bandOf(job.id) && (i === 0 || bandOf(visible[i - 1].id) !== bandOf(job.id)) && (
                <h2 className="job-search-band"><MapPin size={18} aria-hidden />{bandOf(job.id)} <span>{filtered.filter((j) => bandOf(j.id) === bandOf(job.id)).length}{tr(' việc')}</span></h2>
              )}
              <NavLink className="home-card-wrap" to={`/viec-lam/${job.id}`}>
                <JobCard job={job} distance={kmOf.has(job.id) ? formatDistance(kmOf.get(job.id)!) : undefined} isApplied={isApplied(job.id)} onApply={handleApply} isSaved={savedIds.has(job.id)} onToggleSave={handleToggleSave} />
              </NavLink>
              </Fragment>
            ))}
          </div>
          {totalPages > 1 && (
            <nav className="jm-urgent-toolbar job-search-pages" aria-label="Phân trang" style={{ justifyContent: 'center', gap: 8 }}>
              <button type="button" className="btn btn--sm btn--ghost" disabled={clampedPage <= 1} onClick={() => setPage(clampedPage - 1)}>← Trước</button>
              <span>{tr('Trang')} {clampedPage} / {totalPages}</span>
              <button type="button" className="btn btn--sm btn--ghost" disabled={clampedPage >= totalPages} onClick={() => setPage(clampedPage + 1)}>{tr('Sau →')}</button>
            </nav>
          )}
        </>
      )}

      <ApplyModal status={status} job={applyJob} profile={profile} onConfirm={confirm} onClose={close} onRetry={retry} />
    </div>
  )
}

export default JobSearchPage
