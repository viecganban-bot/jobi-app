// 메인 지도 출발 위치(대표 2026-12-22·12-25).
// - 방문 간 기억 = 로그인 사용자가 직접 고른 지역 '이름'만, 서버 계정 설정(user_profiles.map_region)에(components/home/useAccountMapRegion.ts).
// - 현재 위치(GPS)·지도에서 찍은 점의 좌표는 서버로 보내지도, 주소에 넣지도, 창을 닫은 뒤까지 남기지도 않는다.
// - 아래 값은 그 창(탭)에서만 기억한다: 새로고침해도 고른 위치가 그대로이고(대표 2026-12-25), 창을 닫거나 로그아웃하면 사라진다.
import { REGION_MACRO_TABS } from '../data/jobRegions'
import type { MapJobPoint } from './homeMapFilters'
import type { HomeMapViewport } from '../types/homeMap'
import type { MapBounds } from './mapR1'
import { kvSession } from './kvStore'

export type MapOrigin =
  | { kind: 'user'; point: MapJobPoint; accuracyMeters: number }
  | { kind: 'region'; label: string; point: MapJobPoint }
  | { kind: 'chosen'; point: MapJobPoint }

export interface MapVisit { origin: MapOrigin | null; viewport: HomeMapViewport | null; bounds: MapBounds | null }
const KEY = 'vgb:mapVisit'
const nums = (o: unknown, keys: string[]) => !!o && typeof o === 'object' && keys.every((k) => Number.isFinite((o as Record<string, unknown>)[k]))

/** 저장된 글자에서 모양이 맞는 값만 되살린다. */
export function parseMapVisit(raw: string | null): MapVisit {
  let v: Partial<MapVisit> | null = null
  try { v = JSON.parse(raw ?? 'null') } catch { /* 깨진 값은 없는 것으로 */ }
  const o = v?.origin
  const originOk = !!o && nums(o.point, ['lat', 'lng']) && (o.kind === 'chosen' || (o.kind === 'user' && Number.isFinite(o.accuracyMeters)) || (o.kind === 'region' && typeof o.label === 'string'))
  return {
    origin: originOk ? o : null,
    viewport: v?.viewport && nums(v.viewport, ['zoom']) && nums(v.viewport.center, ['lat', 'lng']) ? v.viewport : null,
    bounds: nums(v?.bounds, ['west', 'east', 'south', 'north']) ? v!.bounds! : null,
  }
}

const read = () => { try { return kvSession.get(KEY) } catch { return null } }
// 처음 쓸 때 읽는다: 저장소를 끼우는 browserEnvInstall보다 먼저 불려도 안전하게
let loaded: MapVisit | null = null
const state = () => (loaded ??= parseMapVisit(read()))
const keep = () => { try { kvSession.set(KEY, JSON.stringify(state())) } catch { /* 저장이 막힌 브라우저는 예전처럼 새로고침 전까지만 */ } }

/** 이 창에서 고른 지도 상태 */
export const mapVisit: MapVisit = {
  get origin() { return state().origin }, set origin(v) { state().origin = v; keep() },
  get viewport() { return state().viewport }, set viewport(v) { state().viewport = v; keep() },
  get bounds() { return state().bounds }, set bounds(v) { state().bounds = v; keep() },
}

/** 로그아웃: 다음 사람이 앞 사람의 위치를 이어 쓰지 않게 지운다. */
export function clearMapVisit(): void {
  Object.assign(state(), { origin: null, viewport: null, bounds: null })
  try { kvSession.remove(KEY) } catch { /* 저장이 막힌 브라우저 */ }
}

/** 지역 선택 목록에 있는 이름만 계정에 저장하고 되살린다(좌표·임의 글자 차단). */
export function mapRegionLabel(value: unknown): string | null {
  return typeof value === 'string' && REGION_MACRO_TABS.some((tab) => tab.provinces.some((p) => p.label === value)) ? value : null
}
