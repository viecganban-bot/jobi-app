import { useEffect, useRef, useState } from 'react'
import type { HomeMapMode } from './map/HomeMapTypes'
import type { HomeMapViewport } from '../../types/homeMap'
import type { MapJobPoint } from '../../lib/homeMapFilters'

const CLOSE_ZOOM = 17   // 건물·골목이 보이는 크기

/** "내 위치" 단추를 누르면 위성 사진으로 내 위치를 가까이 보여 준다(대표 2026-12-23). 일반 지도로 돌아가면 가까운 공고 핀이 다시 보이게 맞춘다(2026-10-21). */
export function useMyLocationView(setMapMode: (m: HomeMapMode) => void, moveCamera: (v: HomeMapViewport) => void, fitPins: () => void) {
  const [shown, setShown] = useState<{ point: MapJobPoint } | null>(null)
  const latest = useRef({ moveCamera, fitPins })
  latest.current = { moveCamera, fitPins }
  useEffect(() => {
    if (!shown) return
    // 지도가 새 출발 위치로 먼저 이동한 뒤에 가까이 간다
    const t = setTimeout(() => latest.current.moveCamera({ center: shown.point, zoom: CLOSE_ZOOM }), 0)
    return () => clearTimeout(t)
  }, [shown])
  return {
    showMyLocation: (point: MapJobPoint) => { setMapMode('satellite'); setShown({ point }) },
    changeMapMode: (mode: HomeMapMode) => {
      setMapMode(mode)
      if (mode === 'street' && shown) { setShown(null); latest.current.fitPins() }
    },
  }
}
