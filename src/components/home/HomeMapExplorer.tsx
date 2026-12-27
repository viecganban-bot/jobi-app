import SalaryTicket from './SalaryTicket'
import { planJobDirections } from '../../lib/directionsPlan'
import { getUserLocation, markPromptAsked, onUserLocation } from '../../lib/userLocation'
import { fitWithNearest } from '../../lib/fitPins'
import { useMyLocationView } from './useMyLocationView'
// 메인 중간 영역 — "내 주변 일자리 지도 + 선택한 공고 패널" (2026-10-01).
// 왼쪽: 탐색 조건(위치·반경 / 급여 / 업종 / Thêm điều kiện) + 지도, 오른쪽: 선택 공고 1차 판단 패널.
// 지도·거리에는 확인된 근무지만 쓴다(homeMapFilters.verifiedJobPoints). 데이터 필드가 아직 없는
// 조건은 비활성으로만 보여주고 가짜 판정을 하지 않는다.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { Briefcase, ChevronDown, ChevronUp, Clock, LocateFixed, MapPin, SlidersHorizontal, X } from 'lucide-react'
import { useJobs } from '../../context/JobsContext'
import { CATEGORY_SHORT } from '../../data/categories'
import { REGION_MACRO_TABS, jobMatchesRegion } from '../../data/jobRegions'
import { findRegionCenter } from '../../lib/jobCoords'
import { conditionBadges } from '../../lib/jobConditions'
import {
  DEFAULT_FILTERS, EXTRA_CONDITION_GROUPS, RADIUS_MAX_KM, RADIUS_MIN_KM,
  isConditionAvailable, verifiedJobPoints,
  type ExtraConditionKey, type HomeMapFilterState, type MapJobPoint,
} from '../../lib/homeMapFilters'
import { formatSearchRadius, normalizeSearchRadius } from '../../lib/homeMapSearch'
import type { HomeMapMode, NearbyState } from './map/HomeMapTypes'
import NearbyLifePanel from './NearbyLifePanel'
import PlaceDetailPanel from './PlaceDetailPanel'
import { chainWheelToPage } from './pageScrollChain'
import MobileDetailSheet from './MobileDetailSheet'
import { jobsNearPlace, type PickedPlace } from '../../lib/mapPlace'
import { occupationGroupsInJobs, useOccupationNames } from '../../lib/occupations'
import { mainCardOccupationGroups } from '../../lib/mainJobCards'
import { DEFAULT_VIEWPORT, viewportFromSearch, mapSearch, selectedMapEntry, LOCATION_LABELS, validPoint, type RepresentativePoints, type MapBounds } from '../../lib/mapR1'
import type { HomeMapViewport } from './map/HomeMapTypes'
import { mapVisit, type MapOrigin } from '../../lib/mapOrigin'
import { useAccountMapRegion } from './useAccountMapRegion'
import { observeInViewOnce } from '../../lib/inViewOnce'
import type { Job } from '../../types/job'
import SalaryText from '../SalaryText'
import { T, useT } from '../../lib/i18n'
import { formatDistance, sortNear, writeNear, type NearSort } from '../../lib/nearSearch'
import { useFirstPublished } from '../../lib/useFirstPublished'
import JobPhoto from './JobPhoto'
import NearJobList, { NearSortHead } from './NearJobList'
import NearChips from './NearChips'
import { NewTodaySection } from './HomeRows'
import './nearHome.css'

const HomeMapCanvas = lazy(() => import('./HomeMapCanvas'))
/** 'Ngành nghề'에 처음부터 보이는 그룹 수(공고 많은 순). 나머지는 'Xem thêm'. */
const OCCUPATION_GROUPS_PRIMARY = 6

const DEFAULT_REGION = 'Hà Nội'
/** index.css의 .hme 모바일 레이아웃 기준과 같은 값. */
const MOBILE_LAYOUT_QUERY = '(max-width: 760px)'

type Origin = MapOrigin

function regionOrigin(label: string): Origin | null {
  const point = findRegionCenter(label)
  return point ? { kind: 'region', label, point } : null
}

export interface HomeDiscoveryState {
  jobs: Job[]
  originLabel: string
  geoState: 'idle' | 'loading' | 'denied' | 'unsupported'
  loading: boolean
  jobsError: boolean
  filterCount: number
  locate: () => void
  openLocation: () => void
  openFilters: (section: number) => void
  showMap: () => void
  reset: () => void
}

interface HomeMapExplorerProps {
  jobsOverride?: Job[]
  renderBeforeMap?: (state: HomeDiscoveryState) => ReactNode
  renderAfterMap?: (state: HomeDiscoveryState) => ReactNode
}

export default function HomeMapExplorer({ jobsOverride, renderBeforeMap, renderAfterMap }: HomeMapExplorerProps = {}) {
  const tr = useT()
  const { jobs, mapAcceptanceJobs, loading, jobsError } = useJobs()
  const [isMobileLayout, setIsMobileLayout] = useState(false)
  const [chosenRegion, setChosenRegion] = useState<string | null>(() => (mapVisit.origin?.kind === 'region' ? mapVisit.origin.label : null))
  const mapJobs = useMemo(() => {
    if (!isMobileLayout) return [...jobs, ...mapAcceptanceJobs]
    const source = [...(jobsOverride ?? jobs), ...mapAcceptanceJobs]
    const region = REGION_MACRO_TABS.flatMap(tab => tab.provinces).find(item => item.label === chosenRegion)
    return region ? source.filter(job => jobMatchesRegion(job.location, region.id, job.workLocations)) : source
  }, [jobsOverride, jobs, mapAcceptanceJobs, chosenRegion, isMobileLayout])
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
    if (validPoint(v.center)) mapVisit.viewport = { center: v.center, zoom: v.zoom }
  }
  const [filters, setFilters] = useState<HomeMapFilterState>(DEFAULT_FILTERS)
  const [selectedPoint, setSelectedPoint] = useState<MapJobPoint | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [locMenuOpen, setLocMenuOpen] = useState(false)
  const [geoState, setGeoState] = useState<'idle' | 'loading' | 'denied' | 'unsupported'>('idle')
  const [showAllCategories, setShowAllCategories] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [sortBy, setSortBy] = useState<NearSort>('distance')
  const published = useFirstPublished()
  const [mobileView, setMobileView] = useState<'map' | 'list'>('map')
  const filterFocus = useRef<HTMLElement | null>(null)
  const explorerRef = useRef<HTMLElement>(null)
  const [recenterRequest, setRecenterRequest] = useState(0)
  const [nearbyState, setNearbyState] = useState<NearbyState>({ status: 'idle' })
  const [pickedPlace, setPickedPlace] = useState<PickedPlace | null>(null)
  const [placeZoomRequest, setPlaceZoomRequest] = useState(0)
  const [mapMode, setMapMode] = useState<HomeMapMode>('street')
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
  // 모바일 레이아웃(index.css의 .hme 760px 기준)에서만 상세를 하단 sheet로 띄운다. SSR·데스크톱은 false.
  useEffect(() => {
    const query = window.matchMedia(MOBILE_LAYOUT_QUERY)
    const update = () => setIsMobileLayout(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const controlsRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!mobileFiltersOpen || !isMobileLayout) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileFiltersOpen(false)
      if (event.key !== 'Tab') return
      const elements = [...(controlsRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select, input, a[href]') ?? [])].filter(el => el.getClientRects().length)
      const first = elements[0], last = elements[elements.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    controlsRef.current?.querySelector<HTMLElement>('button')?.focus()
    document.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', onKey); filterFocus.current?.focus() }
  }, [mobileFiltersOpen, isMobileLayout])
  // 필터·패널 스크롤이 끝에 닿으면 같은 휠 동작을 페이지 스크롤로 잇는다(pageScrollChain.ts).
  useEffect(() => {
    const cleanups = [controlsRef.current, panelRef.current].filter((el): el is HTMLElement => !!el).map(chainWheelToPage)
    return () => cleanups.forEach((cleanup) => cleanup())
  }, [])

  const searchOrigin = radiusActive ? origin.point : null
  const result = useMemo(() => mapSearch(mapJobs, filters, searchOrigin, radiusActive ? filters.radiusKm : null, bounds, representatives), [mapJobs, filters, origin, radiusActive, bounds, representatives])
  const nearby = result.entries
  const occupationGroups = useMemo(() => {
    const r = mapSearch(mapJobs, { ...filters, occupationGroups: [] }, searchOrigin, radiusActive ? filters.radiusKm : null, bounds, representatives)
    // Mobile discovery includes text locations; desktop keeps its previous viewport-only occupation scope.
    const available = radiusActive ? r.radiusJobs : isMobileLayout ? r.entries : r.entries.filter(e => r.visibleIds.has(e.job.id))
    // 모바일 목록은 메인 카드(급여를 읽은 공고)만 보여 주므로 칩 숫자도 같은 집합으로 센다. 데스크톱은 기존 지도 구역 기준 그대로.
    const groups = isMobileLayout ? mainCardOccupationGroups(available.map(e => e.job)) : occupationGroupsInJobs(available.map(e => e.job))
    const missing = (filters.occupationGroups ?? []).filter(c => !groups.some(g => g.code === c)).map(code => ({ code, count: 0 }))
    return [...groups, ...missing]
  }, [mapJobs, filters, origin, radiusActive, bounds, representatives, isMobileLayout])
  const occupationNames = useOccupationNames(occupationGroups.map(g => g.code))
  const selected = selectedMapEntry(nearby.find(n => n.job.id === selectedId) ?? null, selectedPoint, searchOrigin)
  const listEntries = isMobileLayout ? (radiusActive ? result.radiusJobs : result.entries) : result.visibleEntries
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
  // 휴대폰 첫 화면: 지도가 하노이 중심이라 박닌 핀이 지도 끝에 붙어 안 보였다(2026-10-21 Lee "메인에 지도 핀이 없는데").
  // 공고 핀이 처음 들어오면 한 번, 핀 전체가 보이게 지도 가운데·확대를 맞춘다. 내 위치를 쓰는 중이면 건드리지 않는다.
  const fittedOnce = useRef(false)
  useEffect(() => {
    if (fittedOnce.current || origin.kind === 'user' || markers.length === 0) return
    fittedOnce.current = true
    const lats = markers.map((m) => m.lat), lngs = markers.map((m) => m.lng)
    const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs), 0.01)
    const zoom = Math.max(7, Math.min(13, Math.floor(Math.log2(360 / span)) - 2))
    setCameraRequest({ center: { lat: (Math.max(...lats) + Math.min(...lats)) / 2, lng: (Math.max(...lngs) + Math.min(...lngs)) / 2 }, zoom })
  }, [markers, origin.kind])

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
    setChosenRegion(null)
    setLocMenuOpen(false)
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
      () => { if (request === locationRequest.current) { setGeoState('denied'); setLocMenuOpen(true) } },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    )
  }

  // 계정에 저장된 지역 되살리기 — 직접 고른 것과 달리 다시 저장하지 않고, 진행 중인 '내 위치' 요청도 끊지 않는다.
  const saveRegion = useAccountMapRegion((label) => {
    const next = regionOrigin(label)
    if (next) { setChosenRegion(label); setOrigin(next); if (!viewportFromSearch(window.location.search)) setCameraRequest({ center: next.point, zoom: 10 }) }
  })
  const chooseRegion = (label: string) => {
    const next = regionOrigin(label)
    if (next) { saveRegion(label); locationRequest.current += 1; setChosenRegion(label); setRadiusActive(false); setPickingOrigin(false); setOrigin(next); setCameraRequest({center: next.point, zoom: 10}); setGeoState('idle'); setLocMenuOpen(false) }
  }

  const update = (patch: Partial<HomeMapFilterState>) => setFilters((f) => ({ ...f, ...patch }))
  // 2026-10-15 사용자 결정: 'Ngành nghề'는 공식 직업분류 2단계 그룹 — 실제 공고가 있는 그룹만 보여준다.
  const selectedGroups = filters.occupationGroups ?? []
  const toggleOccupationGroup = (code: string) =>
    update({ occupationGroups: selectedGroups.includes(code) ? selectedGroups.filter((x) => x !== code) : [...selectedGroups, code] })
  const toggleExtra = (k: ExtraConditionKey) =>
    update({ extras: filters.extras.includes(k) ? filters.extras.filter((x) => x !== k) : [...filters.extras, k] })

  const originLabel = origin.kind === 'user' ? 'Vị trí hiện tại của bạn' : origin.kind === 'chosen' ? 'Điểm đã chọn' : origin.label
  const visibleGroups = showAllCategories ? occupationGroups : occupationGroups.slice(0, OCCUPATION_GROUPS_PRIMARY)
  const activeExtraCount = filters.extras.length
  const emptyReason = loading ? 'Đang tải việc làm…' : jobsError ? 'Chưa tải được đầy đủ việc làm. Vui lòng thử lại sau.' : 'Chưa có việc làm phù hợp với điều kiện đã chọn.'
  const clearRadius = () => { locationRequest.current += 1; setRadiusActive(false); setPickingOrigin(false); setGeoState('idle') }
  const pickOrigin = (point: MapJobPoint) => {
    if (!pickingOrigin || !validPoint(point)) return
    locationRequest.current += 1
    setChosenRegion(null)
    setOrigin({kind:'chosen', point}); setRadiusActive(true); setPickingOrigin(false); setPickedPlace(null); setRecenterRequest(v => v + 1)
  }

  const openFilters = (section: number) => {
    filterFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (section === 3) setMoreOpen(true)
    setMobileFiltersOpen(true)
    // Wait for the sheet render before bringing the requested existing section into view.
    requestAnimationFrame(() => controlsRef.current?.querySelectorAll<HTMLElement>('.hme-block')[section]?.scrollIntoView({ block: 'start' }))
  }
  const discoveryState: HomeDiscoveryState = {
    jobs: listEntries.map(entry => entry.job).filter(job => !job.id.startsWith('acceptance-')),
    originLabel: radiusActive ? originLabel : chosenRegion ?? 'Chọn khu vực', geoState, loading, jobsError,
    filterCount: selectedGroups.length + filters.extras.length + (filters.minSalary !== null || filters.salaryMode ? 1 : 0) + (radiusActive || chosenRegion ? 1 : 0),
    locate: useCurrentLocation,
    openLocation: () => { setLocMenuOpen(true); openFilters(0) },
    openFilters,
    showMap: () => { setMobileView('map'); explorerRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) },
    reset: () => { setFilters(DEFAULT_FILTERS); setChosenRegion(null); clearRadius(); setPickedPlace(null); setSelectedId(null) },
  }

  const total = listEntries.length
  const groups = useMemo(() => sortNear(listEntries, sortBy, origin.point, published), [listEntries, sortBy, origin, published])
  /** 전체 일자리 목록으로 — 위치·반경·조건·정렬을 그대로 넘긴다(좌표는 주소에 넣지 않음, lib/nearSearch) */
  const allHref = (newOnly = false) => {
    const p = new URLSearchParams()
    const region = radiusActive ? null : REGION_MACRO_TABS.flatMap(tab => tab.provinces).find(item => item.label === chosenRegion)?.id
    if (region) p.set('region', region)
    writeNear(p, { scope: radiusActive ? 'radius' : 'all', region: origin.kind === 'region' ? origin.label : null, filters, newOnly, byDistance: radiusActive && sortBy === 'distance' })
    if (sortBy === 'salary') p.set('sort', 'salary')
    return `/viec-lam/tim-kiem?${p}`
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
      <JobPhoto job={selected.job} identity className="hme-job__photo" />
      <div className="hme-job__company">{selected.job.company}</div>
      <h3 className="hme-job__title">{selected.job.title}</h3>
      <div className="hme-job__chips">
        <span className="hme-tag">{selected.point ? LOCATION_LABELS[selected.point.kind] : 'Đang xác minh vị trí'}</span>
        {selected.distanceKm !== null && <span className="hme-tag hme-tag--near"><MapPin size={12} aria-hidden /> {formatDistance(selected.distanceKm)}</span>}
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

  return (
    <>
    {renderBeforeMap?.(discoveryState)}
    <section ref={explorerRef} className={`hme${mobileFiltersOpen ? ' hme--filters-open' : ''} hme--view-${mobileView}`} aria-label="Tìm việc quanh bạn trên bản đồ">
      <div className="hme-mobile-toolbar">
        <h2><T>Khám phá việc làm quanh bạn</T></h2>
        <button type="button" className="near-link" onClick={discoveryState.openLocation}><T>Đổi vị trí</T></button>
        <div><button type="button" aria-pressed={mobileView === 'map'} onClick={() => setMobileView('map')}><T>Bản đồ</T></button><button type="button" aria-pressed={mobileView === 'list'} onClick={() => setMobileView('list')}><T>Danh sách</T></button><button type="button" aria-label="Mở bộ lọc bản đồ" onClick={() => openFilters(0)}><SlidersHorizontal size={17} /></button></div>
        <NearChips radiusKm={radiusActive ? filters.radiusKm : null} extras={filters.extras} onRadius={(radiusKm) => { update({ radiusKm }); setRadiusActive(true) }} onExtra={toggleExtra} />
      </div>
      <div className="hme__controls" ref={controlsRef} role={isMobileLayout && mobileFiltersOpen ? 'dialog' : undefined} aria-modal={isMobileLayout && mobileFiltersOpen ? true : undefined} aria-label="Bộ lọc việc làm">
        <div className="hme-mobile-filter-head"><h2><T>Bộ lọc việc làm</T></h2><button type="button" aria-label="Đóng bộ lọc" onClick={() => setMobileFiltersOpen(false)}><X /></button></div>
        {/* 위치 + 검색 반경 — 하나의 기능 */}
        <div className="hme-block">
          <div className="hme-block__head"><MapPin size={16} aria-hidden /> <span><T>Vị trí</T></span></div>
          <div className="hme-loc">
            <button type="button" className="hme-loc__current" onClick={() => setLocMenuOpen((v) => !v)} aria-expanded={locMenuOpen}>
              <span className="hme-loc__label">{originLabel}</span>
              <ChevronDown size={16} aria-hidden />
            </button>
            {locMenuOpen && (
              <div className="hme-loc__menu">
                <button type="button" className="hme-loc__use" onClick={useCurrentLocation} disabled={geoState === 'loading'}>
                  <LocateFixed size={15} aria-hidden /> {geoState === 'loading' ? 'Đang xác định vị trí…' : 'Gần tôi'}
                </button>
                {geoState === 'denied' && <p className="hme-loc__hint"><T>Không lấy được vị trí. Hãy chọn khu vực bên dưới.</T></p>}
                {geoState === 'unsupported' && <p className="hme-loc__hint"><T>Trình duyệt không hỗ trợ định vị. Hãy chọn khu vực.</T></p>}
                <label className="hme-loc__select-label" htmlFor="hme-region"><T>Chọn khu vực</T></label>
                <select id="hme-region" className="hme-loc__select" value={isMobileLayout ? chosenRegion ?? '' : origin.kind === 'region' ? origin.label : ''}
                  onChange={(e) => chooseRegion(e.target.value)}>
                  {isMobileLayout ? <option value="" disabled>{tr('Chọn khu vực')}</option> : origin.kind !== 'region' && <option value="">{tr('Vị trí hiện tại')}</option>}
                  {REGION_MACRO_TABS.map((t) => (
                    <optgroup key={t.id} label={t.label}>
                      {t.provinces.map((p) => <option key={p.id} value={p.label}>{p.label}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
            )}
          </div>
          <button type="button" className="hme-loc__use" onClick={useCurrentLocation} disabled={geoState === 'loading'}><T>Gần tôi</T></button>
          {!radiusActive && <p className="hme-loc__hint"><T>Không giới hạn khoảng cách. Chọn Gần tôi để tìm theo bán kính.</T></p>}
          {radiusActive && <>
          <button type="button" className="hme-more-link" onClick={clearRadius}><T>Bỏ giới hạn bán kính</T></button>
          <div className="hme-radius">
            <div className="hme-radius__row">
              <span><T>Bán kính tìm kiếm</T></span>
              <strong>{formatSearchRadius(filters.radiusKm)}</strong>
            </div>
            <input type="range" min={RADIUS_MIN_KM} max={RADIUS_MAX_KM} step={0.1} value={filters.radiusKm}
              aria-label="Bán kính tìm kiếm (km)" aria-valuetext={formatSearchRadius(filters.radiusKm)} onChange={(e) => update({ radiusKm: normalizeSearchRadius(Number(e.target.value)) })} />
            <div className="hme-radius__scale"><span>{formatSearchRadius(RADIUS_MIN_KM)}</span><span>{formatSearchRadius(RADIUS_MAX_KM)}</span></div>
            <div className="hme-radius__quick" aria-label="Chọn nhanh bán kính">
              {[0.1, 0.3, 0.5, 1, 3, 5, 10, 20].map((km) => (
                <button key={km} type="button" aria-pressed={filters.radiusKm === km} className={filters.radiusKm === km ? 'is-active' : ''} onClick={() => update({ radiusKm: km })}>{formatSearchRadius(km)}</button>
              ))}
            </div>
          </div>
          </>}
        </div>

        <SalaryTicket filters={filters} onChange={update} />

        {/* 업종 */}
        <div className="hme-block">
          <div className="hme-block__head"><Briefcase size={16} aria-hidden /> <span><T>Ngành nghề</T></span></div>
          {occupationGroups.length === 0 ? (
            <p className="hme-empty-note">{loading ? 'Đang tải…' : 'Chưa có việc làm phân loại theo nghề trong khu vực này.'}</p>
          ) : (
            <>
              <div className="hme-chips hme-chips--list">
                {visibleGroups.map((g) => {
                  const name = occupationNames.get(g.code) ?? `Nhóm nghề ${g.code}`
                  const active = selectedGroups.includes(g.code)
                  return (
                    <button key={g.code} type="button" title={name} className={`hme-chip${active ? ' is-active' : ''}`}
                      aria-pressed={active} onClick={() => toggleOccupationGroup(g.code)}>
                      {name} <span className="hme-chip__count">{g.count}</span>
                    </button>
                  )
                })}
              </div>
              {occupationGroups.length > OCCUPATION_GROUPS_PRIMARY && (
                <button type="button" className="hme-more-link" onClick={() => setShowAllCategories((v) => !v)}>
                  {showAllCategories ? 'Thu gọn' : 'Xem thêm'} {showAllCategories ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                </button>
              )}
            </>
          )}
        </div>

        {/* 조건 더보기 */}
        <div className="hme-block">
          <button type="button" className="hme-block__toggle" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen}>
            <SlidersHorizontal size={16} aria-hidden /> <span>Thêm điều kiện{activeExtraCount > 0 ? ` (${activeExtraCount})` : ''}</span>
            {moreOpen ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          </button>
          {moreOpen && (
            <div className="hme-extra">
              {EXTRA_CONDITION_GROUPS.map((g) => (
                <div key={g.title} className="hme-extra__group">
                  <div className="hme-extra__title">{g.title}</div>
                  <div className="hme-chips">
                    {g.items.map((c) => {
                      const available = isConditionAvailable(c.key)
                      const on = filters.extras.includes(c.key)
                      return (
                        <button key={c.key} type="button" className={`hme-chip hme-chip--sm${on ? ' is-active' : ''}`}
                          disabled={!available} aria-pressed={on} title={available ? undefined : 'Đang cập nhật dữ liệu'}
                          onClick={() => toggleExtra(c.key)}>
                          {c.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
              <p className="hme-extra__note"><T>Chỉ hiện tin đã ghi rõ điều kiện này. Tin chưa cập nhật thông tin sẽ không được tính.</T></p>
              {activeExtraCount > 0 && (
                <button type="button" className="hme-more-link" onClick={() => update({ extras: [] })}><T>Bỏ chọn điều kiện</T></button>
              )}
            </div>
          )}
        </div>
        <div className="hme-mobile-filter-actions"><button type="button" onClick={discoveryState.reset}><T>Đặt lại</T></button><button type="button" onClick={() => setMobileFiltersOpen(false)}>Xem {listEntries.length} việc làm</button></div>
      </div>

      <div className="hme__map" ref={mapBoxRef}>
        {!mapInView || !viewportReady ? <div className="hme-map hme-map--loading"><T>Đang tải bản đồ…</T></div> : (
        <Suspense fallback={<div className="hme-map hme-map--loading"><T>Đang tải bản đồ…</T></div>}>
          <HomeMapCanvas initialViewport={initialViewport} cameraRequest={cameraRequest} onViewportChange={onViewportChange} radiusActive={radiusActive} pickingOrigin={pickingOrigin} onOriginPick={pickOrigin} origin={origin.point} originIsUser={origin.kind === 'user'} radiusKm={filters.radiusKm} recenterRequest={recenterRequest}
            markers={markers} selectedId={selectedId} selectedPoint={selected?.point} onSelect={selectJob} onNearbyChange={setNearbyState}
            mapMode={mapMode} onMapModeChange={changeMapMode} pickedPlace={pickedPlace} onPlacePick={setPickedPlace} placeZoomRequest={placeZoomRequest} />
        </Suspense>
        )}
        <button type="button" className="near-locate" onClick={useCurrentLocation} disabled={geoState === 'loading'}><LocateFixed size={18} aria-hidden /> <T>{geoState === 'loading' ? 'Đang xác định vị trí…' : 'Vị trí của tôi'}</T></button>
      </div>

      {/* 지도 아래 공고 목록(대표 2026-12-23): 목록 칸 안에서 내리면 이어서 나오고, 전체 보기는 같은 조건의 전체 목록으로 */}
      <div className="near-side">
        <NearSortHead value={sortBy} onChange={setSortBy} />
        <p className="near-side__scope"><strong data-testid="map-summary-total">{loading ? '…' : total}</strong> <T>việc làm gần bạn</T> · {radiusActive ? `${tr(originLabel)} · ${formatSearchRadius(filters.radiusKm)}` : tr(chosenRegion ?? 'Tất cả khu vực')}</p>
        <aside className="hme__panel near-scroll" aria-live="polite" ref={panelRef}>
          {total > 0
            ? <NearJobList groups={groups} resetKey={`${sortBy}|${radiusActive}|${chosenRegion}|${JSON.stringify(filters)}`} showDistance={radiusActive} />
            : <p className="hmx-empty" role="status"><T>{emptyReason}</T></p>}
        </aside>
        {total > 0 && <NavLink className="near-link near-all" to={allHref()}><T>{`Xem tất cả ${total} việc làm →`}</T></NavLink>}
      </div>
      {isMobileLayout && detail && (
        <MobileDetailSheet selectionKey={pickedPlace?.key ?? selectedId ?? ''} label={pickedPlace ? 'Thông tin địa điểm' : 'Thông tin tin tuyển dụng'}
          onClose={() => { setPickedPlace(null); setSelectedId(null) }}>
          {detail}
        </MobileDetailSheet>
      )}
      <span hidden data-testid="home-map-job-counts" data-loading={loading} data-loaded={new Set(mapJobs.map(j => j.id)).size}
        data-in-radius={result.radiusJobs.length} data-matched={result.visibleCount} data-unverified={result.unresolvedCount} data-radius-active={radiusActive} />
    </section>
    {renderAfterMap?.(discoveryState)}
    <NewTodaySection entries={listEntries} published={published} href={allHref(true)} />
    </>
  )
}

