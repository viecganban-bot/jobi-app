import { DRAG_THRESHOLD_PX, mapSheetTitle, resolveSheetDrag, TAP_SLOP_PX } from './sheetSnap.ts'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }

// 누르기(거의 안 움직임)는 접힘·펼침 모두 토글
assert(resolveSheetDrag(false, 0) === 'toggle' && resolveSheetDrag(true, TAP_SLOP_PX) === 'toggle' && resolveSheetDrag(false, -TAP_SLOP_PX) === 'toggle', '누르기는 토글')
// 접힌 시트: 위로 충분히 끌면 펼침, 아래로 끌면 변화 없음
assert(resolveSheetDrag(false, DRAG_THRESHOLD_PX) === 'open' && resolveSheetDrag(false, 200) === 'open', '위로 끌면 펼침')
assert(resolveSheetDrag(false, -DRAG_THRESHOLD_PX) === 'none', '접힌 시트를 아래로 끌어도 그대로')
// 펼친 시트: 아래로 충분히 끌면 접힘, 위로 끌면 그대로
assert(resolveSheetDrag(true, -DRAG_THRESHOLD_PX) === 'close' && resolveSheetDrag(true, -300) === 'close', '아래로 끌면 접힘')
assert(resolveSheetDrag(true, DRAG_THRESHOLD_PX) === 'none', '펼친 시트를 위로 끌어도 그대로')
// 애매한 짧은 끌기는 아무 일도 하지 않는다
assert(resolveSheetDrag(false, TAP_SLOP_PX + 1) === 'none' && resolveSheetDrag(true, -(DRAG_THRESHOLD_PX - 1)) === 'none', '짧은 끌기는 무시')
// 머리글
assert(mapSheetTitle(25) === 'Khu vực này · 25 việc làm' && mapSheetTitle(0) === 'Khu vực này · 0 việc làm' && mapSheetTitle(-3) === 'Khu vực này · 0 việc làm', '시트 머리글')
console.log('sheetSnap: 끌어올림 시트 판정·머리글 통과')
