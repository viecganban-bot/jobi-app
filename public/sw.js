// 서비스 워커: 항상 네트워크에서 최신 버전을 받는다(캐시 없음). 단 하나 예외 — 열린 화면(주소 이동)이 네트워크 없이 실패하면
// 미리 저장해 둔 오프라인 안내 화면(/offline.html, HTTP 200)을 보여 준다. Android TWA(Google Play 앱)는 오프라인에서 200을 못 돌려주면
// Chrome이 앱 충돌(Android vitals)로 집계하므로 이 응답이 필요하다(Chrome 86+ 품질 기준). 앱(/app)·웹 모두 같은 파일을 쓴다.
const CACHE_NAME = 'viecganban-v4'
const OFFLINE_URL = '/offline.html'

self.addEventListener('install', e => {
  self.skipWaiting()
  e.waitUntil(caches.open(CACHE_NAME).then(cache => cache.add(new Request(OFFLINE_URL, { cache: 'reload' }))))
})

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return
  if (e.request.url.includes('supabase')) return
  if (e.request.mode === 'navigate') {
    // 주소 이동: 네트워크 우선, 실패(오프라인)하면 오프라인 안내 화면
    e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE_URL).then(r => r || Response.error())))
    return
  }
  // 그 밖(스크립트·그림 등): 항상 네트워크에서 최신 버전 로드
  e.respondWith(fetch(e.request))
})
