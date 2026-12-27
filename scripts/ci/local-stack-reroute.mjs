// 격리 스택 화면 검증용 미리 불러오기(node --import): 이 프로세스가 띄우는 브라우저의 운영 Supabase 주소 요청을 로컬 격리 스택으로 바꿔 보낸다.
// 웹 코드는 운영 Supabase 주소가 고정돼 있어(src/lib/supabase.ts), 운영 실행기(scripts/ops/detail-read.mjs)를 한 줄도 바꾸지 않고 격리 스택의 화면을 읽게 하려는 것이다
// — 바꿔 보내는 방식은 scripts/ops/isolated-stack-e2e.mjs와 같다. 운영 주소로는 한 건도 나가지 않는다(바꿔 보내거나 막음).
// 로컬 주소(127.0.0.1·localhost)가 아니면 시작 전에 중단한다. 운영 워크플로는 이 파일을 불러오지 않는다.
// 장애 주입(검증용): REROUTE_BREAK_JOB_IDS(쉼표) = 그 공고의 상세 주소(/viec-lam/sb-<번호>)만 500으로 답한다 — '이 공고의 상세 화면만 뜨지 않음'.
//                   REROUTE_BREAK_DATA=1 = 자료 조회 전체를 500으로 답한다 — '사이트는 뜨는데 모든 상세 화면이 안 뜸'(조회 장애).
import { chromium } from 'playwright'

const API = process.env.LOCAL_API_URL, ANON = process.env.LOCAL_ANON_KEY, BASE = process.env.BASE_URL
const local = (u) => { try { return ['127.0.0.1', 'localhost'].includes(new URL(u).hostname) } catch { return false } }
if (!local(API) || !local(BASE) || !ANON) { console.error('local-stack-reroute: 로컬 격리 스택 주소·열쇠(LOCAL_API_URL·LOCAL_ANON_KEY)와 로컬 BASE_URL이 필요 — 로컬이 아니면 중단'); process.exit(2) }
const PROD_HOST = 'edhuesdnuxlbcfephutq.supabase.co'
const BREAK = String(process.env.REROUTE_BREAK_JOB_IDS || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s))
const BREAK_DATA = process.env.REROUTE_BREAK_DATA === '1'
const broken = { status: 500, contentType: 'application/json', body: '{"message":"injected failure (isolated e2e)"}' }

const launch = chromium.launch.bind(chromium)
// E2E_CHROMIUM_PATH: 설치된 Playwright 판과 다른 브라우저가 이미 깔린 환경(개발 컨테이너)에서만 그 실행 파일을 쓴다. CI는 맞는 브라우저를 설치하므로 쓰지 않는다.
const EXECUTABLE = process.env.E2E_CHROMIUM_PATH
chromium.launch = async (options = {}) => {
  const browser = await launch({ ...(EXECUTABLE ? { executablePath: EXECUTABLE, args: ['--no-sandbox'] } : {}), ...options })
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options) => {
    const context = await newContext(options)
    await context.route('**/*', async (route) => {
      try {
        const u = new URL(route.request().url())
        if (u.host === PROD_HOST) {
          if (BREAK_DATA) return await route.fulfill(broken)
          const headers = { ...route.request().headers(), apikey: ANON, authorization: `Bearer ${ANON}` }
          try { return await route.fetch({ url: API + u.pathname + u.search, headers }).then((response) => route.fulfill({ response })) } catch { return await route.abort() }
        }
        if (u.host === new URL(BASE).host && BREAK.some((id) => u.pathname === `/viec-lam/sb-${id}`)) return await route.fulfill(broken)
        if (u.host === new URL(BASE).host || local(u.href) || u.protocol === 'data:' || u.protocol === 'blob:') return await route.continue()
        return await route.abort()   // 그 밖의 바깥 주소(지도 타일·글꼴·운영 사이트)는 막는다
      } catch { /* 페이지가 닫히는 중에 이미 처리된 요청 — 무시 */ }
    })
    return context
  }
  return browser
}
