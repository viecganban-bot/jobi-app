// 지도 화면 내 위치 화살표의 방향(휴대폰 방향 센서, 대표 승인 2026-11-29). 센서 값 계산은 순수 함수로 두고 시험한다.
// 안드로이드(크롬)는 `deviceorientationabsolute`의 alpha(반시계, 북쪽 기준), 아이폰(Safari)은 `webkitCompassHeading`(시계, 북쪽 기준)을 쓴다.
// 센서가 없거나 값이 없으면 null — 화살표는 위쪽 고정 모양 그대로 둔다(방향이 있는 척하지 않는다).
export interface OrientationLike { alpha?: number | null; absolute?: boolean; webkitCompassHeading?: number | null }

const norm = (deg: number): number => ((deg % 360) + 360) % 360

/** 북쪽 기준 시계 방향 각도(0~360). 절대 방향을 알 수 없으면 null. screenAngle은 화면 회전 각도. */
export function compassHeading(e: OrientationLike, screenAngle = 0): number | null {
  let h: number | null = null
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) h = e.webkitCompassHeading
  else if (e.absolute === true && typeof e.alpha === 'number' && Number.isFinite(e.alpha)) h = 360 - e.alpha
  if (h === null) return null
  return norm(h + (Number.isFinite(screenAngle) ? screenAngle : 0))
}

/** 이전 표시 각도(prev, 누적 가능)에서 다음 각도(next, 0~360)로 가장 짧은 쪽으로 부드럽게 이동한 값. 0↔360 경계에서 한 바퀴 돌지 않는다. */
export function smoothAngle(prev: number | null, next: number, k = 0.35): number {
  if (prev === null) return next
  let diff = norm(next - prev)
  if (diff > 180) diff -= 360
  return prev + diff * k
}

/** 아이폰은 사용자가 버튼을 누른 그 순간(클릭 처리 안)에 불러야 허용 창이 뜬다. 다른 기기는 바로 true. */
export async function requestHeadingPermission(): Promise<boolean> {
  const DOE = (typeof window !== 'undefined' ? (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent : undefined)
  if (!DOE) return false
  if (typeof DOE.requestPermission !== 'function') return true
  try { return (await DOE.requestPermission()) === 'granted' } catch { return false }
}

/** 센서 값을 듣고 각도(도)를 콜백으로 준다. 돌려받는 함수로 해제. */
export function startHeading(onHeading: (deg: number) => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  let shown: number | null = null
  const handle = (ev: Event) => {
    const angle = typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : 0
    const h = compassHeading(ev as unknown as OrientationLike, angle)
    if (h === null) return
    shown = smoothAngle(shown, h)
    onHeading(shown)
  }
  window.addEventListener('deviceorientationabsolute', handle)
  window.addEventListener('deviceorientation', handle)
  return () => { window.removeEventListener('deviceorientationabsolute', handle); window.removeEventListener('deviceorientation', handle) }
}
