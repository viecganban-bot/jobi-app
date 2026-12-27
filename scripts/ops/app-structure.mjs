// 앱 화면 구조·정보 표시·레이아웃 오류 검사(대표 2026-11-29: 기존 app-screen을 최소 보완). 새 검사 체계가 아니라 app-smoke.mjs가 앱 화면마다 부르는 공통 점검이다.
// 하는 일: 화면이 열렸는데 ① 머리 줄(상단바·제목)이 없거나 ② 하단 탭이 필요한 화면에 없거나 ③ 본문이 비었거나 ④ 값이 안 채워진 글자(undefined·NaN·[object Object])가 보이거나
//         ⑤ 같은 사이트 그림이 깨졌거나 ⑥ 가로 스크롤 영역 밖에서 화면 오른쪽 밖으로 삐져나온 칸이 있는 경우를 잡는다.
// 하지 않는 일: 확정 시안(V3)과 모양이 같은지는 판정하지 않는다 — 이 검사 통과는 시각적 일치의 증거가 아니다. 시안 일치는 대표가 Preview에서 직접 보고 Approve한다(CLAUDE.md 「앱 디자인 변경과 완료 판정」).

/** 브라우저 안에서 실행하는 화면 점검(page.evaluate에 그대로 넘긴다). 눈에 보이는 것만 센다. */
export function collectSnapshot() {
  const vw = document.documentElement.clientWidth
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }
  const inHScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true } return false }
  const text = (document.body.innerText || '').trim()
  let wide = 0
  for (const el of document.querySelectorAll('.app-shell *')) {
    if (!visible(el)) continue
    const r = el.getBoundingClientRect()
    if (r.right > vw + 2 && !inHScroller(el)) wide++
  }
  let broken = 0
  for (const img of document.querySelectorAll('.app-shell img')) {
    if (!visible(img)) continue
    const src = img.currentSrc || img.src || ''
    const sameOrigin = src.startsWith('data:') || src.startsWith(location.origin) || src.startsWith('/')
    if (sameOrigin && img.complete && img.naturalWidth === 0) broken++
  }
  return {
    hasShell: !!document.querySelector('.app-shell'),
    hasHeader: !!document.querySelector('.app-topbar, .app-pagebar, .app-page h1, .app-screen h1, .app-mapscreen__top'),
    hasTabbar: !!document.querySelector('[data-testid="app-tabbar"]') && visible(document.querySelector('[data-testid="app-tabbar"]')),
    textLength: text.length,
    overflowX: document.documentElement.scrollWidth > vw + 1,
    wideElements: wide,
    brokenImages: broken,
    badTexts: [...new Set((text.match(/\bundefined\b|\bNaN\b|\[object Object\]/g) ?? []))],
  }
}

/** 점검 결과(snapshot)에서 문제 목록을 만든다. expect = { tabbar: 화면에 하단 탭이 있어야 하는가, minText: 본문 글자 수 하한 }. */
export function appStructureProblems(snap, expect = {}) {
  const out = []
  if (!snap?.hasShell) return ['앱 화면 틀(.app-shell)이 열리지 않음']
  if (!snap.hasHeader) out.push('머리 줄(상단바·제목)이 없음')
  if (expect.tabbar && !snap.hasTabbar) out.push('하단 탭이 보이지 않음')
  if (snap.textLength < (expect.minText ?? 40)) out.push(`본문이 거의 비어 있음(글자 ${snap.textLength}개)`)
  if (snap.overflowX) out.push('화면이 가로로 넘침')
  if (snap.wideElements > 0) out.push(`가로 스크롤 영역 밖에서 화면 오른쪽 밖으로 나간 칸 ${snap.wideElements}개`)
  if (snap.brokenImages > 0) out.push(`깨진 그림 ${snap.brokenImages}개(같은 사이트 그림)`)
  if (snap.badTexts?.length) out.push(`값이 안 채워진 글자가 보임: ${snap.badTexts.join(', ')}`)
  return out
}
