// 앱 공고 등록 3단계 지도: 작성자가 지도를 눌러 근무지 핀을 직접 고른다(웹 VietMapPinPicker와 같은 입력 — 앱 경계 때문에 웹 관리자 부품을 가져오지 않고 허용된 지도 모듈만 쓴다).
// 핀은 눌러서 고른 좌표만. 좌표를 지어내지 않고, 지도를 못 불러오면 핀 없이 등록한다.
import * as vietmapgl from '@vietmap/vietmap-gl-js/dist/vietmap-gl.js'
import type { Map as VietMap, Marker, StyleSpecification } from '@vietmap/vietmap-gl-js/dist/vietmap-gl.js'
import '@vietmap/vietmap-gl-js/dist/vietmap-gl.css'
import { useEffect, useRef, useState } from 'react'
import { applyLifeMapStyle, type StyleLike } from '../../components/home/map/lifeMapStyle'
import { loadVietMapStyle } from '../../components/home/map/vietMapStyle'

type Pt = { lat: number; lng: number }
const TILEMAP_KEY = (import.meta.env.VITE_VIETMAP_TILEMAP_KEY as string | undefined)?.trim() ?? ''

export default function PinPickerMap({ value, center, onChange, height = 260 }: { value: Pt | null; center: Pt; onChange: (p: Pt) => void; height?: number }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<VietMap | null>(null)
  const markerRef = useRef<Marker | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const box = boxRef.current
    if (!box || !TILEMAP_KEY) return
    const controller = new AbortController()
    let map: VietMap | null = null
    loadVietMapStyle<StyleSpecification>(TILEMAP_KEY, 'street', { signal: controller.signal })
      .then((official) => {
        if (controller.signal.aborted) return
        map = new vietmapgl.Map({
          container: box,
          style: applyLifeMapStyle(official as unknown as StyleLike, 'street') as unknown as StyleSpecification,
          center: [center.lng, center.lat], zoom: value ? 16 : 13, attributionControl: false,
        })
        map.addControl(new vietmapgl.NavigationControl({ showCompass: false }), 'top-left')
        map.addControl(new vietmapgl.AttributionControl({ compact: true }))
        map.touchZoomRotate.disableRotation()
        map.on('click', (e) => onChangeRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng }))
        mapRef.current = map
        setReady(true)
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort(); markerRef.current?.remove(); markerRef.current = null; map?.remove(); mapRef.current = null; setReady(false) }
    // 지도는 한 번만 만든다. 중심 이동은 아래 effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { if (!value) mapRef.current?.jumpTo({ center: [center.lng, center.lat] }) }, [center.lat, center.lng, value, ready])

  useEffect(() => {
    const map = mapRef.current
    markerRef.current?.remove(); markerRef.current = null
    if (!map || !value) return
    const el = document.createElement('div')
    el.style.cssText = 'position:relative;width:28px;height:28px'
    const pin = document.createElement('span'); pin.className = 'hme-pin is-selected'; el.appendChild(pin)
    markerRef.current = new vietmapgl.Marker({ element: el, anchor: 'bottom' }).setLngLat([value.lng, value.lat]).addTo(map)
  }, [value, ready])

  if (!TILEMAP_KEY || failed) return <p className="app-pj__map-hint" data-testid="app-pj-map-off">Không hiển thị được bản đồ. Bạn vẫn có thể đăng tin và chọn vị trí sau ở trang quản lý tin.</p>
  return <div ref={boxRef} className="app-pj__map-box" style={{ height }} data-testid="app-pj-map-canvas" />
}
