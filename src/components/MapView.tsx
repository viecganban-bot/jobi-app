import { useState } from 'react'
import { T, useT } from '../lib/i18n'
import { addAddressSearchHistory, clearAddressSearchHistory, getAddressSearchHistory, searchAddress, type AddressSuggestion } from '../lib/geoapify'
import { mapVisit } from '../lib/mapOrigin'
import { useMobileLayout } from '../lib/useMobileLayout'
import DesktopHomeMapExplorer from './home/DesktopHomeMapExplorer'
import HomeMapExplorer from './home/HomeMapExplorer'
import './mapView.css'

// 지도 화면(/ban-do): 메인 지도와 같은 부품을 화면에 꽉 차게 쓴다(대표 2026-12-26). 이 화면에만 있는 것은 주소 검색 하나.
export default function MapView() {
  const tr = useT()
  const mobile = useMobileLayout()
  // 주소를 고르면 메인 지도와 같은 출발 위치(mapOrigin)를 바꾸고 지도를 그 자리에서 다시 연다.
  const [opened, setOpened] = useState(0)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [searching, setSearching] = useState(false)
  const [found, setFound] = useState<AddressSuggestion[] | null>(null)
  const [history, setHistory] = useState<string[]>(() => getAddressSearchHistory())

  const search = (text: string) => {
    const q = text.trim()
    if (!q || searching) return
    setQuery(q)
    setSearching(true)
    setFound(null)
    addAddressSearchHistory(q)
    setHistory(getAddressSearchHistory())
    searchAddress(q).then((list) => { setSearching(false); setFound(list) })
  }
  const choose = (s: AddressSuggestion) => {
    const point = { lat: s.lat, lng: s.lng }
    mapVisit.origin = { kind: 'chosen', point }
    mapVisit.viewport = { center: point, zoom: 13 }
    mapVisit.bounds = null
    setQuery(s.label)
    setFound(null)
    setFocused(false)
    setOpened((n) => n + 1)
  }
  const showHistory = focused && !found && !searching && history.length > 0

  return (
    <div className="mapview">
      <header className="mapview__head">
        <h1><T>Việc làm gần bạn</T></h1>
        <form className="mapview__search" role="search" onSubmit={(e) => { e.preventDefault(); search(query) }}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setFocused(false); setFound(null) } }}>
          <input type="text" value={query} placeholder={tr('Nhập địa chỉ, quận/huyện, thành phố...')} aria-label={tr('Nhập địa chỉ, quận/huyện, thành phố...')}
            onFocus={() => setFocused(true)} onChange={(e) => { setQuery(e.target.value); setFound(null) }} />
          <button type="submit"><T>{searching ? 'Đang tìm...' : 'Tìm'}</T></button>
          {(found || showHistory) && (
            <div className="mapview__drop">
              {found
                ? found.length
                  ? <ul>{found.map((s) => <li key={`${s.lat},${s.lng}`}><button type="button" onClick={() => choose(s)}>{s.label}</button></li>)}</ul>
                  : <p><T>Không tìm thấy địa chỉ phù hợp, hãy thử nhập chi tiết hơn.</T></p>
                : <>
                  <div><span><T>Lịch sử tìm kiếm</T></span><button type="button" onClick={() => { clearAddressSearchHistory(); setHistory([]) }}><T>Xóa hết</T></button></div>
                  <ul>{history.map((h) => <li key={h}><button type="button" onClick={() => search(h)}>{h}</button></li>)}</ul>
                </>}
            </div>
          )}
        </form>
      </header>
      {mobile ? <HomeMapExplorer key={opened} /> : <DesktopHomeMapExplorer key={opened} showNewToday={false} />}
    </div>
  )
}
