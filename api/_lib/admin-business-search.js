import { createClient } from '@supabase/supabase-js'
// 관리자 전용 "업체 검색 비교" (Lee 2026-10-28). 주소가 아니라 업체명 + 원문 거리·시로 장소를 찾는다.
// - VietMap 업체 검색(search/v4 POI → place/v4)과 Goong 장소 검색(Place AutoComplete → Place Detail)을 같은 질문으로 비교.
// - 키(VIETMAP_SERVICE_KEY, GOONG_API_KEY)는 Vercel 서버 환경변수만 쓴다. 키·URL·공급자 원문 응답은 응답·로그에 내보내지 않는다.
// - DB를 쓰지 않고 핀을 만들지 않는다. 검색은 후보 이름·id 목록만, 상세는 정리된 좌표·주소만 돌려준다.
//   이름 정확 일치 판정은 호출하는 쪽(scripts/ops/business-search-compare.mjs)이 한다.
// - src/의 .ts를 import하지 않는다: Vercel에서 api/admin.js 전체가 시작부터 실패한다(api/location-hook.js 주석, 2026-10-28 재발).
// - 관리자 확인은 api/admin.js 라우터가 먼저 한다(app_metadata.role === 'admin').

const UPSTREAM_TIMEOUT_MS = 15_000
// 2026-11-03 Lee "구글키는 있어": Google Places Text Search(New)도 같은 질문으로 비교(검색만, 결과에 좌표 포함).
const PROVIDERS = ['vietmap', 'goong', 'google']

export function validate(body) {
  const provider = body?.provider
  const company = typeof body?.company === 'string' ? body.company.trim() : ''
  const area = typeof body?.area === 'string' ? body.area.trim() : ''
  const id = typeof body?.id === 'string' ? body.id.trim() : ''
  if (!PROVIDERS.includes(provider) || id.length > 2000) return null   // VietMap ref_id는 200자를 넘을 수 있다(2026-10-28 #4982 실측 400)
  // kind 'street'(Lee 2026-10-28 거리 가운데 시험): 업체(POI)로 좁히지 않고 거리 이름 그대로 찾는다. VietMap만.
  const kind = body?.kind === 'street' ? 'street' : 'business'
  if (kind === 'street' && provider !== 'vietmap') return null
  if (id && provider === 'google') return null   // Google은 검색 결과에 좌표가 있어 상세 조회가 없다
  if (id) return { provider, id }
  if (!company || company.length > 120 || area.length > 200) return null
  // Google: 상세 Google 버튼·위치 찾기와 같은 말(회사, 주소)로 묻는다(Lee 2026-11-06).
  if (provider === 'google') return { provider, kind, text: [company, area].filter(Boolean).join(', ') }
  return { provider, kind, text: `${company} ${area}`.trim() }
}

export function upstreamUrls(provider, key) {
  if (provider === 'vietmap') return {
    search: (text, kind = 'business') => `https://maps.vietmap.vn/api/search/v4?${new URLSearchParams({ text, ...(kind === 'street' ? {} : { layers: 'POI' }), display_type: '1', apikey: key })}`,
    detail: (id) => `https://maps.vietmap.vn/api/place/v4?${new URLSearchParams({ refid: id, apikey: key })}`,
  }
  return {
    search: (text) => `https://rsapi.goong.io/Place/AutoComplete?${new URLSearchParams({ input: text, limit: '10', api_key: key })}`,
    detail: (id) => `https://rsapi.goong.io/Place/Detail?${new URLSearchParams({ place_id: id, api_key: key })}`,
  }
}

/** 검색 결과를 같은 모양(이름·id)으로 정리. */
export function normalizeHits(provider, json) {
  if (provider === 'google') return (json?.places ?? []).map((p) => ({ id: p.id, name: p.displayName?.text ?? '', address: String(p.formattedAddress ?? '').slice(0, 200),
    lat: p.location?.latitude, lng: p.location?.longitude }))
  if (provider === 'vietmap') return (Array.isArray(json) ? json : []).map((h) => ({ id: h.ref_id, name: h.name ?? '', address: String(h.address || h.display || '').slice(0, 200),
    categories: (Array.isArray(h.categories) ? h.categories : []).map(String).slice(0, 5) }))
  return (json?.predictions ?? []).map((p) => ({ id: p.place_id, name: p.structured_formatting?.main_text ?? '' }))
}
export function normalizeDetail(provider, json) {
  if (provider === 'vietmap') return { lat: json?.lat, lng: json?.lng, address: json?.display || json?.address || '' }
  const r = json?.result
  return { lat: r?.geometry?.location?.lat, lng: r?.geometry?.location?.lng, address: r?.formatted_address || '' }
}

/** Google이 거절할 때 같이 보내는 이유(상태·이유 코드·한도 이름·문구)만 남긴다(2026-12-15 429 원인 확인). 실행 기록은 공개 저장소라
 *  열쇠 모양 글자·메일 주소는 가리고, 6자리 이상 숫자(프로젝트 번호 등)는 끝 4자리만 남긴다(어느 프로젝트가 막혔는지 콘솔과 대조). 이유가 없으면 null. */
export function googleErrorReason(body) {
  const e = body?.error
  if (!e || typeof e !== 'object') return null
  const info = (Array.isArray(e.details) ? e.details : []).find((d) => d && typeof d.reason === 'string') || {}
  const meta = info.metadata && typeof info.metadata === 'object' ? info.metadata : {}
  const clean = (v) => String(v ?? '').replace(/AIza[\w-]+/g, '(열쇠)').replace(/[\w.+-]+@[\w.-]+/g, '(메일)').replace(/\d{6,}/g, (n) => `(…${n.slice(-4)})`).slice(0, 240)
  const out = { status: clean(e.status), reason: clean(info.reason), quota_metric: clean(meta.quota_metric), quota_limit: clean(meta.quota_limit), quota_limit_value: clean(meta.quota_limit_value), message: clean(e.message) }
  for (const k of Object.keys(out)) if (!out[k]) delete out[k]
  return Object.keys(out).length ? out : null
}

function runtimeDependencies() {
  return {
    key: (provider) => (provider === 'vietmap' ? process.env.VIETMAP_SERVICE_KEY : provider === 'google' ? (process.env.GOOGLE_PLACES_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY) : process.env.GOONG_API_KEY) || '',
    async fetchGoogle(text, key) {
      const res = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, Referer: 'https://viecganban.vn/', 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType' },
        body: JSON.stringify({ textQuery: text, languageCode: 'vi', regionCode: 'VN', pageSize: 10 }) })
      if (!res.ok) { const reason = googleErrorReason(await res.json().catch(() => null)); return { ok: false, status: res.status, reason: reason && { ...reason, key_env: process.env.GOOGLE_PLACES_API_KEY ? 'GOOGLE_PLACES_API_KEY' : 'VITE_GOOGLE_MAPS_API_KEY' } } }
      return { ok: true, json: await res.json() }
    },
    // Lee 2026-11-07: Google은 DB 월 한도(google_text_search) 안에서만. DB를 못 물으면 부르지 않는다.
    async reserveGoogle() {
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY
      if (!key) return false
      const db = createClient(process.env.SUPABASE_URL || 'https://edhuesdnuxlbcfephutq.supabase.co', key, { auth: { persistSession: false, autoRefreshToken: false } })
      const { data, error } = await db.rpc('external_api_reserve', { p_api: 'google_text_search' })
      return !error && data === true
    },
    async fetchJson(url) {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS)
      try {
        const res = await fetch(url, { signal: ctrl.signal })
        if (!res.ok) return { ok: false, status: res.status }
        return { ok: true, json: await res.json() }
      } finally { clearTimeout(timer) }
    },
  }
}

export function createAdminBusinessSearchHandler(injected) {
  return async function adminBusinessSearchHandler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const request = validate(req.body)
    if (!request) return res.status(400).json({ error: 'Invalid request' })
    try {
      const deps = injected || runtimeDependencies()
      const key = deps.key(request.provider)
      if (!key) return res.status(503).json({ error: 'not_configured', provider: request.provider })
      if (request.provider === 'google' && deps.reserveGoogle && !(await deps.reserveGoogle())) return res.status(429).json({ error: 'quota_exhausted', provider: 'google' })
      const up = request.provider === 'google' ? await deps.fetchGoogle(request.text, key)
        : await deps.fetchJson(request.id ? upstreamUrls(request.provider, key).detail(request.id) : upstreamUrls(request.provider, key).search(request.text, request.kind))
      if (!up.ok) return res.status(502).json({ error: 'upstream_error', provider: request.provider, upstreamStatus: up.status, ...(up.reason ? { upstreamReason: up.reason } : {}) })
      if (!request.id) return res.status(200).json({ ok: true, provider: request.provider, hits: normalizeHits(request.provider, up.json).filter((h) => h.id).slice(0, 10) })
      const place = normalizeDetail(request.provider, up.json)
      const found = Number.isFinite(place.lat) && Number.isFinite(place.lng)
      return res.status(200).json({ ok: true, provider: request.provider, found, ...(found ? place : {}) })
    } catch (error) {
      console.error('api/admin business-search: failed', error instanceof Error ? error.name : 'error')
      return res.status(500).json({ error: 'Operation failed' })
    }
  }
}
