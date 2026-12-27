import type { Job, JobCategory } from '../../types/job'
import { planJobDirections } from '../../lib/directionsPlan'
import { getUserLocation, markPromptAsked, onUserLocation } from '../../lib/userLocation'
import { fitWithNearest } from '../../lib/fitPins'
import { useMyLocationView } from './useMyLocationView'
// 메인 중간 영역 — "내 주변 일자리 지도 + 선택한 공고 패널" (2026-10-01).
// 왼쪽: 탐색 조건(위치·반경 / 급여 / 업종 / Thêm điều kiện) + 지도, 오른쪽: 선택 공고 1차 판단 패널.
// 지도·거리에는 확인된 근무지만 쓴다(homeMapFilters.verifiedJobPoints). 데이터 필드가 아직 없는
// 조건은 비활성으로만 보여주고 가짜 판정을 하지 않는다.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { Briefcase, Clock, LocateFixed, MapPin, X } from 'lucide-react'
import { useJobs } from '../../context/JobsContext'
import { CATEGORY_SHORT } from '../../data/categories'
import { REGION_MACRO_TABS } from '../../data/jobRegions'
import { findRegionCenter } from '../../lib/jobCoords'
import { conditionBadges } from '../../lib/jobConditions'
import {
  DEFAULT_FILTERS, RADIUS_MAX_KM, RADIUS_MIN_KM,
  formatSalaryOption, verifiedJobPoints,
  type ExtraConditionKey, type HomeMapFilterState, type MapJobPoint,
} from '../../lib/homeMapFilters'
import { formatSearchRadius, normalizeSearchRadius } from '../../lib/homeMapSearch'
import type { HomeMapMode, NearbyState } from './map/HomeMapTypes'
import NearbyLifePanel from './NearbyLifePanel'
import PlaceDetailPanel from './PlaceDetailPanel'
import { chainWheelToPage } from './pageScrollChain'
import { jobsNearPlace, type PickedPlace } from '../../lib/mapPlace'
import { DEFAULT_VIEWPORT, viewportFromSearch, mapSearch, selectedMapEntry, LOCATION_LABELS, validPoint, type RepresentativePoints, type MapBounds } from '../../lib/mapR1'
import type { HomeMapViewport } from './map/HomeMapTypes'
import { mapVisit, type MapOrigin } from '../../lib/mapOrigin'
import { useAccountMapRegion } from './useAccountMapRegion'
import { observeInViewOnce } from '../../lib/inViewOnce'
import SalaryText from '../SalaryText'
import { T, useLang, useT } from '../../lib/i18n'
import { sortNear, writeNear, type NearSort } from '../../lib/nearSearch'
import { useFirstPublished } from '../../lib/useFirstPublished'
import NearJobList, { NearSortHead, STEP } from './NearJobList'
import NearChips from './NearChips'
import PinPopup from './PinPopup'
import { NewTodaySection } from './HomeRows'
import './nearHome.css'

const HomeMapCanvas = lazy(() => import('./DesktopHomeMapCanvas'))

const DEFAULT_REGION = 'Hà Nội'

type Origin = MapOrigin

function regionOrigin(label: string): Origin | null {
  const point = findRegionCenter(label)
  return point ? { kind: 'region', label, point } : null
}

export interface MapSummaryResult {
  jobs: Job[]
  categories: JobCategory[]
  selectionVersion: number
}

export default function HomeMapExplorer({ onResultsChange, onListTopChange, clearCategoryRequest = 0, showNewToday = true, shownIds, afterMap }: {
  onResultsChange?: (result: MapSummaryResult) => void
  /** 옆 목록이 처음 보여 주는 공고 번호(쉼표로 이음) — 아래 칸이 같은 공고를 되풀이하지 않게 */
  onListTopChange?: (ids: string) => void
  clearCategoryRequest?: number
  showNewToday?: boolean
  /** 새 일자리 줄에서 뺄, 위쪽 「주요 일자리」에 나온 공고 */
  shownIds?: readonly string[]
  /** 지도와 오늘 신규 사이에 두는 칸(주요 일자리) */
  afterMap?: ReactNode
} = {}) {
  const { jobs, mapAcceptanceJobs, loading, jobsError } = useJobs()
  const tr = useT()
  const { lang } = useLang()
  const mapJobs = useMemo(() => [...jobs, ...mapAcceptanceJobs], [jobs, mapAcceptanceJobs])
  // 출발 위치: 이번 방문에서 정한 위치(메모리) → 없으면 기본 Hà Nội(Hoàn Kiếm). 로그인 사용자가 고른 지역은 계정에서 되살린다(대표 2026-12-22, lib/mapOrigin.ts).
  const [origin, setOriginState] = useState<Origin>(() => mapVisit.origin ?? regionOrigin(DEFAULT_REGION) ?? { kind: 'region', label: 'Hà Nội', point: { lat: 21.0285, lng: 105.8542 } })
  const setOrigin = (next: Origin) => { mapVisit.origin = next; setOriginState(next) }
  const [initialViewport, setInitialViewport] = useState<HomeMapViewport>(DEFAULT_VIEWPORT)
  const [viewportReady, setViewportReady] = useState(false)
  const [bounds, setBounds] = useState<MapBounds | null>(null)
  const [cameraRequest, setCameraRequest] = useState<HomeMapViewport | undefined>()
  const [radiusActive, setRadiusActive] = useState(() => mapVisit.origin?.kind === 'user' || mapVisit.origin?.kind === 'chosen')
  const [pickingOrigin, setPickingOrigin] = useState(false)
  const representatives = useMemo<RepresentativePoints>(() => ({}), [])
  useEffect(() => {
    setInitialViewport(viewportFromSearch(window.location.search) ?? mapVisit.viewport ?? DEFAULT_VIEWPORT)
    setViewportReady(true)
  }, [])
  // Public job coordinates only. Never send camera/GPS/selected origin to our server.
  const onViewportChange = (v: HomeMapViewport) => {
    setBounds(v.bounds ?? null)
    mapVisit.bounds = v.bounds ?? null
    if (validPoint(v.center)) mapVisit.viewport = { center: v.center, zoom: v.zoom }
  }
  const [filters, setFilters] = useState<HomeMapFilterState>(DEFAULT_FILTERS)
  const [selectionVersion] = useState(0)
  useEffect(() => {
    if (clearCategoryRequest > 0) setFilters(f => ({ ...f, categories: [] }))
  }, [clearCategoryRequest])
  const [selectedPoint, setSelectedPoint] = useState<MapJobPoint | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [geoState, setGeoState] = useState<'idle' | 'loading' | 'denied' | 'unsupported'>('idle')
  const [recenterRequest, setRecenterRequest] = useState(0)
  const [nearbyState, setNearbyState] = useState<NearbyState>({ status: 'idle' })
  const [pickedPlace, setPickedPlace] = useState<PickedPlace | null>(null)
  const [placeZoomRequest, setPlaceZoomRequest] = useState(0)
  const [mapMode, setMapMode] = useState<HomeMapMode>('street')
  const [sortBy, setSortBy] = useState<NearSort>('distance')
  const published = useFirstPublished()
  const locationRequest = useRef(0)
  // 지도는 화면 근처에 처음 보일 때만 불러온다(그 전엔 타일 요청 0). 한 번 불러오면 유지.
  const mapBoxRef = useRef<HTMLDivElement>(null)
  const [mapInView, setMapInView] = useState(false)
  useEffect(() => {
    const el = mapBoxRef.current
    if (!el || mapInView) return
    return observeInViewOnce(el, () => setMapInView(true))
  }, [mapInView])
  useEffect(() => () => { locationRequest.current += 1 }, [])
  const panelRef = useRef<HTMLElement>(null)
  // 필터·패널 스크롤이 끝에 닿으면 같은 휠 동작을 페이지 스크롤로 잇는다(pageScrollChain.ts).
  useEffect(() => {
    const cleanups = [panelRef.current].filter((el): el is HTMLElement => !!el).map(chainWheelToPage)
    return () => cleanups.forEach((cleanup) => cleanup())
  }, [])

  const searchOrigin = radiusActive ? origin.point : null
  const result = useMemo(() => mapSearch(mapJobs, filters, searchOrigin, radiusActive ? filters.radiusKm : null, bounds, representatives), [mapJobs, filters, origin, radiusActive, bounds, representatives])
  const nearby = result.entries
  const selected = selectedMapEntry(nearby.find(n => n.job.id === selectedId) ?? null, selectedPoint, searchOrigin)
  // 반경을 고르면 반경 안 공고 전체, 아니면 지도 화면 안 공고. 지도가 뜨기 전에는 위치가 있는 공고를 먼저 보여 준다.
  const listEntries = useMemo(() => radiusActive ? result.radiusJobs : bounds ? result.visibleEntries : result.entries.filter(e => e.point), [result, radiusActive, bounds])
  useEffect(() => {
    onResultsChange?.({ jobs: result.visibleEntries.map(e => e.job), categories: filters.categories, selectionVersion })
  }, [result.visibleEntries, filters.categories, selectionVersion, onResultsChange])
  const directions = selected ? planJobDirections(selected.job) : null
  // Google 길찾기 주소 하나만(확인 좌표 → 공단 입구 → 주소·회사+지역 글자 순, planJobDirections가 정함). 위치 정보가 전혀 없으면 버튼 없음.
  const directionsHref = !directions ? null
    : directions.tier === 'approved' || directions.tier === 'address' ? directions.links[0]?.href ?? null
      : directions.tier === 'gate' ? directions.link.href : null

  // 필터·위치 변경으로 선택 공고가 결과에서 빠지면 선택을 해제한다.
  useEffect(() => {
    if (selectedId && !nearby.some((n) => n.job.id === selectedId)) setSelectedId(null)
  }, [nearby, selectedId])

  // 클릭한 건물/시설 주변 공고: 필터와 무관하게 확인된 근무지 좌표가 있는 모든 공고 기준.
  const verifiedJobs = useMemo(() => mapJobs.map((job) => ({ job, points: verifiedJobPoints(job) })).filter((j) => j.points.length > 0), [mapJobs])
  const placeJobs = useMemo(() => (pickedPlace ? jobsNearPlace(pickedPlace, verifiedJobs) : []), [pickedPlace, verifiedJobs])
  const selectableIds = useMemo(() => new Set(nearby.map((n) => n.job.id)), [nearby])
  const selectJob = (id: string, point?: MapJobPoint) => { setPickedPlace(null); setSelectedId(id); setSelectedPoint(point ?? null) }

  const markers = result.markers
  // 내 위치를 켜면 내 위치와 가까운 공고 핀이 함께 보이게 지도를 맞춘다(2026-10-21 Lee "메인 화면에 핀이 없어").
  const markersRef = useRef(markers)
  markersRef.current = markers
  const userPointKey = origin.kind === 'user' ? `${origin.point.lat},${origin.point.lng}` : null
  // 핀이 위치보다 늦게 도착할 수 있다(이미 허용한 기기는 접속하자마자 위치를 받음, 2026-10-21 Lee "핀이 아예 없어").
  // 그래서 위치가 바뀔 때와, 그 위치에서 핀이 처음 생길 때 한 번 더 맞춘다(같은 위치에서 핀까지 맞춘 뒤에는 다시 움직이지 않음).
  const fittedWithPins = useRef<string | null>(null)
  const hasPins = markers.length > 0
  useEffect(() => {
    if (!userPointKey || origin.kind !== 'user') return
    if (fittedWithPins.current === userPointKey) return
    // 지도가 위치로 먼저 이동한 뒤에 맞추도록 다음 틱에 요청한다
    const t = setTimeout(() => {
      setCameraRequest(fitWithNearest(origin.point, markersRef.current))
      if (hasPins) fittedWithPins.current = userPointKey
    }, 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userPointKey, hasPins])

  // 첫 방문 위치 허용(LocationPrompt)으로 받은 위치를 바로 지도 출발점으로 쓴다(2026-10-20 Lee).
  useEffect(() => {
    const apply = (p: { lat: number; lng: number; accuracy: number }) => {
      if (!validPoint({ lat: p.lat, lng: p.lng })) return
      setRadiusActive(true)
      setOrigin({ kind: 'user', point: { lat: p.lat, lng: p.lng }, accuracyMeters: p.accuracy })
      // 지도 이동은 아래 '내 위치 + 가까운 핀' 맞춤이 한다(2026-10-21)
    }
    const now = getUserLocation()
    if (now) apply(now)
    return onUserLocation(apply)
  }, [])

  const { showMyLocation, changeMapMode } = useMyLocationView(setMapMode, setCameraRequest, () => setCameraRequest(fitWithNearest(origin.point, markersRef.current)))
  const useCurrentLocation = () => {
    setPickingOrigin(false)
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setGeoState('unsupported'); return }
    setGeoState('loading')
    const request = ++locationRequest.current
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (request !== locationRequest.current) return
        if (!validPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude })) { setGeoState('denied'); return }
        setRadiusActive(true)
        setOrigin({ kind: 'user', point: { lat: pos.coords.latitude, lng: pos.coords.longitude }, accuracyMeters: pos.coords.accuracy })
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude }
        fittedWithPins.current = `${point.lat},${point.lng}`   // 단추로 부른 위치는 핀 맞춤 대신 위성으로 가까이
        showMyLocation(point)
        markPromptAsked('allow')   // 다음에 열 때도 내 위치에서 시작
        setGeoState('idle')
      },
      () => { if (request === locationRequest.current) { setGeoState('denied') } },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    )
  }

  // 계정에 저장된 지역 되살리기 — 직접 고른 것과 달리 다시 저장하지 않고, 진행 중인 '내 위치' 요청도 끊지 않는다.
  const saveRegion = useAccountMapRegion((label) => {
    const next = regionOrigin(label)
    if (next) { setOrigin(next); if (!viewportFromSearch(window.location.search)) setCameraRequest({ center: next.point, zoom: 10 }) }
  })
  const chooseRegion = (label: string) => {
    const next = regionOrigin(label)
    if (next) { saveRegion(label); locationRequest.current += 1; setRadiusActive(false); setPickingOrigin(false); setOrigin(next); setCameraRequest({center: next.point, zoom: 10}); setGeoState('idle') }
  }

  const update = (patch: Partial<HomeMapFilterState>) => setFilters((f) => ({ ...f, ...patch }))
  // 반경을 고르면 거리 검색을 켠다(기준: 고른 지역 중심, Gần tôi를 눌렀으면 내 위치).
  const setRadius = (radiusKm: number) => { update({ radiusKm }); setRadiusActive(true) }

  const originLabel = origin.kind === 'user' ? 'Vị trí hiện tại của bạn' : origin.kind === 'chosen' ? 'Điểm đã chọn' : origin.label
  const clearRadius = () => { locationRequest.current += 1; setRadiusActive(false); setPickingOrigin(false); setGeoState('idle') }
  const pickOrigin = (point: MapJobPoint) => {
    if (!pickingOrigin || !validPoint(point)) return
    locationRequest.current += 1
    setOrigin({kind:'chosen', point}); setRadiusActive(true); setPickingOrigin(false); setPickedPlace(null); setRecenterRequest(v => v + 1)
  }

  // 선택 상세(장소·건물 또는 공고). 데스크톱은 오른쪽 패널, 모바일(≤760px)은 하단 sheet(MobileDetailSheet).
  const detail = pickedPlace ? (
    <PlaceDetailPanel
      place={pickedPlace}
      origin={radiusActive ? { label: originLabel, point: origin.point } : null}
      selectedJob={selected?.point?.kind === 'exact' ? { title: selected.job.title, point: selected.point } : null}
      jobs={placeJobs}
      selectableIds={selectableIds}
      mapMode={mapMode}
      onMapModeChange={setMapMode}
      onSelectJob={selectJob}
      onRequestZoom={() => setPlaceZoomRequest((v) => v + 1)}
      onClose={() => setPickedPlace(null)}
    />
  ) : selected ? (
    <div className="hme-job">
      <button type="button" className="hme-job__close" aria-label="Bỏ chọn tin" onClick={() => setSelectedId(null)}><X size={18} /></button>
      <div className="hme-job__company">{selected.job.company}</div>
      <h3 className="hme-job__title">{selected.job.title}</h3>
      <div className="hme-job__chips">
        <span className="hme-tag">{selected.point ? LOCATION_LABELS[selected.point.kind] : 'Đang xác minh vị trí'}</span>
        {selected.job.salary && <span className="hme-tag hme-tag--salary"><SalaryText job={selected.job} /></span>}
        {selected.job.urgent && <span className="hme-tag hme-tag--urgent"><T>Tuyển gấp</T></span>}
        <span className="hme-tag"><T>{CATEGORY_SHORT[selected.job.category]}</T></span>
        {conditionBadges(selected.job).map((b) => (
          <span key={b.key} className={`hme-tag hme-tag--${b.tone}`}>{b.label}</span>
        ))}
      </div>
      <dl className="hme-job__rows">
        <div><dt><MapPin size={14} aria-hidden /> <T>Khu vực</T></dt><dd>{selected.job.location || 'Chưa cập nhật'}</dd></div>
        <div><dt><Clock size={14} aria-hidden /> <T>Giờ làm</T></dt><dd>{selected.job.hours || 'Chưa cập nhật'}</dd></div>
        {selected.job.workPeriod && <div><dt><Briefcase size={14} aria-hidden /> <T>Hình thức</T></dt><dd>{selected.job.workPeriod}</dd></div>}
      </dl>
      {/* 2026-10-21 Lee B안: 버튼 2개(상세 보기 / Google 길찾기). 파란 버튼 3개·긴 안내 문장은 뺐다(전화는 상세 화면에 있음). */}
      <div className="hme-job__actions">
        <NavLink to={`/viec-lam/${selected.job.id}${selected.job.id.startsWith('acceptance-') ? '?mapAcceptance=1' : ''}`} className="hme-job__detail"><T>Xem chi tiết</T></NavLink>
        {directionsHref && <a className="hme-job__dir" href={directionsHref} target="_blank" rel="noopener noreferrer"><T>Chỉ đường</T></a>}
      </div>
      {selected.point?.kind === 'exact' && <NearbyLifePanel state={nearbyState} jobId={selected.job.id} />}
    </div>
  ) : null

  // 대표 2026-12-23 시안(PC): 제목·위치 바꾸기 → 반경·조건 칩 한 줄 → 왼쪽 지도 60% · 오른쪽 공고 목록 40%(목록만 스크롤) → 전체 보기 → 오늘 신규.
  // 예전 급여·근무 형태·반경 막대는 칩 줄 오른쪽에 그대로 둔다. 모바일 배치는 HomeMapExplorer.
  const regionValue = origin.kind === 'region' ? origin.label : origin.kind === 'user' ? '__user' : '__chosen'
  const onLocationSelect = (v: string) => { if (v === '__user') useCurrentLocation(); else if (v !== '__chosen') chooseRegion(v) }
  const groups = useMemo(() => sortNear(listEntries, sortBy, origin.point, published), [listEntries, sortBy, origin, published])
  const listTop = groups.flatMap(g => g.entries).slice(0, STEP).map(e => e.job.id).join(',')
  useEffect(() => { onListTopChange?.(listTop) }, [listTop, onListTopChange])
  const salaryOptions = [5, 6, 7, 8, 9, 10, 12, 15, 20].map(m => m * 1_000_000)
  const toggleExtra = (key: ExtraConditionKey) => update({ extras: filters.extras.includes(key) ? filters.extras.filter(k => k !== key) : [...filters.extras, key] })
  /** 전체 일자리 목록으로 — 위치·반경·조건·정렬을 그대로 넘긴다(좌표는 주소에 넣지 않음, lib/nearSearch) */
  const allHref = (newOnly = false) => {
    const p = new URLSearchParams()
    writeNear(p, { scope: radiusActive ? 'radius' : bounds ? 'map' : 'all', region: origin.kind === 'region' ? origin.label : null, filters, newOnly, byDistance: radiusActive && sortBy === 'distance' })
    if (sortBy === 'salary') p.set('sort', 'salary')
    return `/viec-lam/tim-kiem?${p}`
  }
  const total = listEntries.length
  const allTo = allHref()

  return (
    <>
    <section className="hme hme--pc hmx" aria-label="Tìm việc quanh bạn trên bản đồ">
      <div className="near-head">
        <h2><T>Khám phá việc làm quanh bạn</T></h2>
        <span className="near-head__origin"><span>{tr(originLabel)}</span>{radiusActive && <span> · {formatSearchRadius(filters.radiusKm)}</span>}</span>
        <label className="near-pick near-link"><T>{geoState === 'loading' ? 'Đang xác định vị trí…' : 'Đổi vị trí'}</T>
          <select aria-label="Vị trí" value={regionValue} onChange={(e) => onLocationSelect(e.target.value)} disabled={geoState === 'loading'}>
            <option value="__user">{tr(geoState === 'loading' ? 'Đang xác định vị trí…' : 'Vị trí hiện tại')}</option>
            {origin.kind === 'chosen' && <option value="__chosen">{tr('Điểm đã chọn')}</option>}
            {REGION_MACRO_TABS.map((t) => (
              <optgroup key={t.id} label={t.label}>
                {t.provinces.map((p) => <option key={p.id} value={p.label}>{p.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      <div className="hmx-bar">
        <NearChips radiusKm={radiusActive ? filters.radiusKm : null} extras={filters.extras} onRadius={setRadius} onExtra={toggleExtra} />
        {/* 대표 2026-12-21: 반경은 마우스로 끄는 막대. 끌면 그 반경으로 거리 검색을 켠다. 대표 2026-12-25: 통근 버스 단추 바로 옆. */}
        <span className="near-range">
          <input type="range" min={RADIUS_MIN_KM} max={RADIUS_MAX_KM} step={0.1} value={filters.radiusKm} style={{ '--fill': (filters.radiusKm - RADIUS_MIN_KM) / (RADIUS_MAX_KM - RADIUS_MIN_KM) } as CSSProperties}
            aria-label="Bán kính tìm kiếm (km)" aria-valuetext={formatSearchRadius(filters.radiusKm)} onChange={(e) => setRadius(normalizeSearchRadius(Number(e.target.value)))} />
          <span>{radiusActive ? formatSearchRadius(filters.radiusKm) : tr('Không giới hạn')}</span>
          {radiusActive && <button type="button" aria-label="Bỏ giới hạn bán kính" onClick={clearRadius}><X size={13} aria-hidden /></button>}
        </span>
        <div className="near-more">
          <select aria-label="Lương tối thiểu" value={filters.minSalary ?? ''} onChange={(e) => update({ minSalary: e.target.value ? Number(e.target.value) : null, salaryMode: undefined })}>
            <option value="">{tr('Mức lương')}</option>
            {salaryOptions.map((v) => <option key={v} value={v}>{formatSalaryOption(v, lang)}</option>)}
          </select>
          <select aria-label="Hình thức làm việc" value={filters.workType ?? ''} onChange={(e) => update({ workType: (e.target.value || null) as HomeMapFilterState['workType'] })}>
            <option value="">{tr('Hình thức làm việc')}</option>
            <option value="full_time">{tr('Toàn thời gian')}</option>
            <option value="part_time">{tr('Bán thời gian')}</option>
            <option value="seasonal">{tr('Thời vụ')}</option>
          </select>
        </div>
      </div>
      {geoState === 'denied' && <p className="hme-loc__hint hmx-hint"><T>Không lấy được vị trí. Bạn có thể chọn khu vực ở mục Đổi vị trí.</T></p>}

      <div className="hmx-mapcard">
        <div className="hme__map" ref={mapBoxRef}>
          {!mapInView || !viewportReady ? <div className="hme-map hme-map--loading"><T>Đang tải bản đồ…</T></div> : (
          <Suspense fallback={<div className="hme-map hme-map--loading"><T>Đang tải bản đồ…</T></div>}>
            <HomeMapCanvas initialViewport={initialViewport} cameraRequest={cameraRequest} onViewportChange={onViewportChange} radiusActive={radiusActive} pickingOrigin={pickingOrigin} onOriginPick={pickOrigin} origin={origin.point} originIsUser={origin.kind === 'user'} radiusKm={filters.radiusKm} recenterRequest={recenterRequest}
              markers={markers} selectedId={selectedId} selectedPoint={selected?.point} onSelect={selectJob} onNearbyChange={setNearbyState}
              mapMode={mapMode} onMapModeChange={changeMapMode} pickedPlace={pickedPlace} onPlacePick={setPickedPlace} placeZoomRequest={placeZoomRequest} />
          </Suspense>
          )}
          <p className="near-total"><strong data-testid="map-summary-total">{loading ? '…' : total}</strong> <T>việc làm gần bạn</T></p>
          <button type="button" className="near-locate" onClick={useCurrentLocation} disabled={geoState === 'loading'}><LocateFixed size={18} aria-hidden /> <T>{geoState === 'loading' ? 'Đang xác định vị trí…' : 'Vị trí của tôi'}</T></button>
          <PinPopup boxRef={mapBoxRef} entries={nearby} />
        </div>
      </div>

      <div className="near-side">
        {!detail && <NearSortHead value={sortBy} onChange={setSortBy} />}
        <aside className="hme__panel near-scroll" aria-live="polite" ref={panelRef}>
          {detail ?? (jobsError || total === 0
            ? <p className="hmx-empty" role="status"><T>{jobsError ? 'Chưa tải được đầy đủ việc làm. Vui lòng thử lại sau.' : loading ? 'Đang tải việc làm…' : 'Chưa có việc làm phù hợp với điều kiện đã chọn.'}</T></p>
            : <NearJobList groups={groups} resetKey={`${sortBy}|${radiusActive}|${JSON.stringify(filters)}`} showDistance={radiusActive} />)}
        </aside>
      </div>
      {total > 0 && <NavLink className="near-link near-all" to={allTo}><T>{`Xem tất cả ${total} việc làm →`}</T></NavLink>}
      <span hidden data-testid="home-map-job-counts" data-loaded={new Set(mapJobs.map(j => j.id)).size}
        data-in-radius={result.radiusJobs.length} data-matched={result.visibleCount} data-unverified={result.unresolvedCount} data-radius-active={radiusActive} />
    </section>
    {afterMap}
    {showNewToday && <NewTodaySection entries={listEntries} published={published} href={allHref(true)} allHref={allHref()} plain shownIds={shownIds} />}
    </>
  )
}
