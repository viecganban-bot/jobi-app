import type { NearbySummary } from '../../../lib/nearbyFacilities'
import type { PickedPlace } from '../../../lib/mapPlace'
// MapPoint·HomeMapViewport 정의는 src/types/homeMap.ts(lib가 화면 코드를 가져오지 않게, #1171). 여기서 재수출해 기존 import는 그대로.
import type { MapPoint, HomeMapViewport } from '../../../types/homeMap'
export type { MapPoint, HomeMapViewport }

export type HomeMapMode = 'street' | 'satellite'

/** 선택 공고 주변 생활시설 상태. 데이터는 지도 provider가 실제 로드한 POI만 쓴다. */
export type NearbyState =
  | { status: 'idle' }
  | { status: 'loading'; jobId: string }
  | { status: 'ready'; jobId: string; summary: NearbySummary; partialRadiusM: number | null }
  | { status: 'unavailable'; jobId: string | null }

export interface HomeMapMarker extends MapPoint {
  id: string
  jobId?: string
  workLocationId?: number
  precision?: string
  revision?: number
  source?: string
  checkedAt?: string
  label: string
  kind?: 'exact' | 'gate' | 'area'
}

export type HomeMapFailureReason =
  | 'loader-error'
  | 'initialization-error'
  | 'auth-failure'
  | 'timeout'
  | 'render-error'

export interface HomeMapProviderProps {
  origin: MapPoint
  originIsUser: boolean
  radiusKm: number
  radiusActive?: boolean
  pickingOrigin?: boolean
  onOriginPick?: (point: MapPoint) => void
  cameraRequest?: HomeMapViewport
  recenterRequest: number
  markers: HomeMapMarker[]
  selectedId: string | null
  initialViewport?: HomeMapViewport
  selectedPoint?: {lat: number; lng: number} | null
  onSelect: (id: string, point?: {lat: number; lng: number}) => void
  onViewportChange: (viewport: HomeMapViewport) => void
  onReady: () => void
  onFailure: (reason: HomeMapFailureReason) => void
  /** 주변 생활시설 요약을 지원하는 provider(VietMap)만 호출한다. */
  onNearbyChange?: (state: NearbyState) => void
  /** Bản đồ / Vệ tinh. 지정하지 않으면 provider 내부 상태를 쓴다. */
  mapMode?: HomeMapMode
  onMapModeChange?: (mode: HomeMapMode) => void
  /** 지도에서 클릭해 고른 건물/시설(강조 표시용). */
  pickedPlace?: PickedPlace | null
  /** 건물/시설 클릭(빈 곳 클릭 시 null). 건물 클릭을 지원하는 provider(VietMap)만 호출. */
  onPlacePick?: (place: PickedPlace | null) => void
  /** 값이 바뀌면 선택한 건물/시설로 z16 이동(사용자 요청 시에만). */
  placeZoomRequest?: number
}

export interface MapViewportSize {
  width: number
  height: number
}

export interface RadiusPolygonFeature {
  type: 'Feature'
  geometry: {
    type: 'Polygon'
    coordinates: [Array<[number, number]>]
  }
  properties: Record<string, never>
}
