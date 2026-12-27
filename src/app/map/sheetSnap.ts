// 지도 목록 시트(V3 "끌어올림 시트") 손가락 판정 — 순수 함수라 시험으로 확인한다(sheetSnap.test.ts).
/** 이 거리(px)보다 많이 끌면 위·아래로 펼침·접힘을 정한다. */
export const DRAG_THRESHOLD_PX = 36
/** 이 거리(px) 이하로만 움직였으면 끌기가 아니라 누르기(펼침 토글)다. */
export const TAP_SLOP_PX = 8

export type SheetDragResult = 'open' | 'close' | 'toggle' | 'none'

/** dy = 시작 y − 끝 y (위로 끌면 +). 접힌 시트를 위로 끌면 펼치고, 펼친 시트를 아래로 끌면 접는다. 거의 안 움직였으면 toggle(누르기). */
export function resolveSheetDrag(open: boolean, dy: number): SheetDragResult {
  if (Math.abs(dy) <= TAP_SLOP_PX) return 'toggle'
  if (dy >= DRAG_THRESHOLD_PX) return open ? 'none' : 'open'
  if (dy <= -DRAG_THRESHOLD_PX) return open ? 'close' : 'none'
  return 'none'
}

/** 목록 시트 머리글 — V3: "Khu vực này · N việc làm". */
export function mapSheetTitle(count: number): string {
  return `Khu vực này · ${Math.max(0, Math.floor(count))} việc làm`
}
