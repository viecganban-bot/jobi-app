// 앱(/app)에서 웹 화면(예: 이용약관·계산기·한국 일자리)으로 나가는 링크 한 곳(대표 2026-12-04 B안).
// 주소에 src=app을 붙이면 웹 입구(index.html)가 같은 탭 동안 광고 스크립트를 불러오지 않는다(광고 없음·광고 데이터 전송 없음).
// 앱 안의 웹 링크는 모두 이 함수를 거친다 — 일반 <a href="/...">를 새로 쓰면 webLink.test.ts가 막는다.
// 한국 일자리 연결 대상: 새 한국 사이트(Global Hub, korea-site). 앱 홈 카드·메뉴가 이 주소로 간다(대표 2026-12-11).
// 웹 쪽 주소는 src/lib/koreaSite.ts — 블록 경계(앱 → 한국 일자리 금지) 때문에 두 곳에 두며 값은 같아야 한다.
export const KOREA_SITE_URL = 'https://korea-site-psi.vercel.app'
export const APP_SESSION_PARAM = 'src'
export const APP_SESSION_VALUE = 'app'

export function appWebHref(path: string): string {
  const hash = path.indexOf('#')
  const base = hash >= 0 ? path.slice(0, hash) : path
  const frag = hash >= 0 ? path.slice(hash) : ''
  const q = base.indexOf('?')
  const pathname = q >= 0 ? base.slice(0, q) : base
  const params = new URLSearchParams(q >= 0 ? base.slice(q + 1) : '')
  params.set(APP_SESSION_PARAM, APP_SESSION_VALUE)
  return `${pathname}?${params.toString()}${frag}`
}
