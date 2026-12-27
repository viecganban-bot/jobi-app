// 지도 위치 저장 규칙(대표 2026-12-22·12-25): 고른 위치는 그 창(탭)에서만 기억해 새로고침해도 남고, 창을 닫은 뒤까지 남는 저장소에는 두지 않는다. 계정에는 지역 목록에 있는 이름만 저장한다.
// 앱 타입 검사에 node 형식이 없어 다른 시험(privacyPolicy.test.ts)과 같은 방식으로 동적 가져오기
import { clearMapVisit, mapRegionLabel, mapVisit, parseMapVisit } from './mapOrigin.ts'
import { kvSession } from './kvStore.ts'
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${String(a)} !== ${String(b)}`) }
eq(mapVisit.origin, null, '새 방문은 정한 위치 없음 → 기본 Hà Nội')
eq(mapRegionLabel('Bắc Ninh'), 'Bắc Ninh', '목록의 지역')
eq(mapRegionLabel('TP. Hồ Chí Minh'), 'TP. Hồ Chí Minh', '목록의 지역')
for (const bad of ['21.0285,105.8542', 'Vị trí hiện tại', 'bắc ninh', '', null, undefined, { lat: 21, lng: 105 }]) eq(mapRegionLabel(bad), null, '목록에 없는 값은 저장·복원하지 않음')

// 새로고침: 창에 적어 둔 값으로 그대로 되살아난다. 깨졌거나 모양이 다른 값은 버린다.
const chosen = { kind: 'chosen' as const, point: { lat: 21.18, lng: 106.07 } }
mapVisit.origin = chosen
mapVisit.bounds = { west: 1, east: 2, south: 3, north: 4 }
const again = parseMapVisit(kvSession.get('vgb:mapVisit'))
eq(JSON.stringify(again), JSON.stringify({ origin: chosen, viewport: null, bounds: { west: 1, east: 2, south: 3, north: 4 } }), '새로고침해도 고른 위치 그대로')
for (const bad of [null, '', '{', '[]', '{"origin":{"kind":"chosen","point":{"lat":"x","lng":1}}}', '{"origin":{"kind":"zzz","point":{"lat":1,"lng":1}}}']) eq(parseMapVisit(bad).origin, null, '깨진 값은 버림')
clearMapVisit()
eq(mapVisit.origin, null, '로그아웃하면 지움')
eq(kvSession.get('vgb:mapVisit'), null, '로그아웃하면 창 기억도 지움')

const fsModule = 'node:fs'
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync(u: URL, enc: 'utf8'): string }
for (const file of ['./mapOrigin.ts', '../components/home/useAccountMapRegion.ts', './mapR1.ts', './accountProfileStorage.ts', '../components/home/DesktopHomeMapExplorer.tsx', '../components/home/HomeMapExplorer.tsx']) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  if (/localStorage|sessionStorage|kvLocal|indexedDB|document\.cookie/.test(source)) throw new Error(`${file}: 창을 닫은 뒤까지 남는 저장소에 위치를 두지 않는다`)
  if (file !== './mapOrigin.ts' && /kvSession/.test(source)) throw new Error(`${file}: 창 기억은 mapOrigin.ts 한 곳에서만`)
}
console.log('mapOrigin.test.ts: all assertions passed')
