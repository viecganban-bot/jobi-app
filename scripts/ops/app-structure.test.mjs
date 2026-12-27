// 앱 구조 점검(app-structure.mjs) 차단 시험: 정상 화면은 통과하고, 각 종류의 구조 오류는 반드시 문제로 잡혀야 한다(시각적 일치는 판정하지 않음).
import assert from 'node:assert/strict'
import { appStructureProblems } from './app-structure.mjs'

const good = { hasShell: true, hasHeader: true, hasTabbar: true, textLength: 500, overflowX: false, wideElements: 0, brokenImages: 0, badTexts: [] }
assert.deepEqual(appStructureProblems(good, { tabbar: true }), [], '정상 화면은 문제 없음')
assert.deepEqual(appStructureProblems({ ...good, hasTabbar: false }, { tabbar: false }), [], '상세처럼 하단 탭이 없는 화면은 탭을 요구하지 않음')
const cases = [
  [{ hasShell: false }, '앱 화면 틀', '앱 화면 틀이 안 열림'],
  [{ hasHeader: false }, '머리 줄', '머리 줄 없음'],
  [{ hasTabbar: false }, '하단 탭', '탭 필요 화면에 탭 없음'],
  [{ textLength: 5 }, '본문이 거의', '빈 본문'],
  [{ overflowX: true }, '가로로 넘침', '가로 넘침'],
  [{ wideElements: 2 }, '오른쪽 밖', '삐져나온 칸'],
  [{ brokenImages: 1 }, '깨진 그림', '깨진 그림'],
  [{ badTexts: ['undefined', 'NaN'] }, '안 채워진', '채워지지 않은 글자'],
]
for (const [patch, needle, label] of cases) {
  const found = appStructureProblems({ ...good, ...patch }, { tabbar: true })
  assert.ok(found.some((m) => m.includes(needle)), `${label}: 문제로 잡혀야 함 (${JSON.stringify(found)})`)
}
assert.ok(appStructureProblems(null, {}).length > 0, '점검 결과가 없으면 실패')
console.log('app-structure: 정상 통과, 구조 오류 8종 차단 시험 통과')
