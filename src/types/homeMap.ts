// 지도 좌표·화면 영역 타입(순수 타입). lib(07 지도·위치)와 화면(01 웹·02 앱) 둘 다 쓰므로 화면 코드(components)가 아니라 types에 둔다 — #1171 블록화.
// src/components/home/map/HomeMapTypes.ts가 그대로 재수출하므로 기존 import 경로는 바뀌지 않는다.
export interface MapPoint {
  lat: number
  lng: number
}

export interface HomeMapViewport {
  center: MapPoint
  zoom: number
  bounds?: { west: number; east: number; south: number; north: number }
}
