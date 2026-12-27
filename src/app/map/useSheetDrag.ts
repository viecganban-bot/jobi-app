import { useRef, type PointerEvent } from 'react'
import { resolveSheetDrag, TAP_SLOP_PX } from './sheetSnap'

/** 목록 시트 머리(손잡이)를 끌거나 누르는 동작. 위로 끌면 펼치고 아래로 끌면 접는다(판정은 sheetSnap.resolveSheetDrag).
 *  키보드·스크린리더는 click(Enter·Space)으로 토글한다 — 끌기 뒤에 따라오는 click은 한 번 무시해 두 번 토글되지 않게 한다. */
export function useSheetDrag(open: boolean, setOpen: (open: boolean) => void) {
  const startY = useRef<number | null>(null)
  const skipClick = useRef(false)
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => { startY.current = e.clientY; skipClick.current = false; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* 포인터 캡처 미지원 */ } },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (startY.current === null) return
      const dy = startY.current - e.clientY
      startY.current = null
      const r = resolveSheetDrag(open, dy)
      if (Math.abs(dy) > TAP_SLOP_PX) skipClick.current = true // 끌기였으면 뒤따르는 click은 토글하지 않는다
      if (r === 'open') setOpen(true)
      else if (r === 'close') setOpen(false)
    },
    onPointerCancel: () => { startY.current = null },
    onClick: () => { if (skipClick.current) { skipClick.current = false; return } setOpen(!open) },
  }
}
