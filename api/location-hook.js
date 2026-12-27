import { createClient } from '@supabase/supabase-js'
import { bearerToken, sameSecret } from './_lib/keyring.js'
// 서버에서는 빌드 때 묶은 파일(dist/api-lib, vite.api.config.mjs)을 쓴다. src/의 .ts를 직접 import하면 Vercel에서 시작부터 실패한다(2026-10-20 실측).
const loadRuntime = () => import('../dist/api-lib/auto-location-runtime.js')

// 공고 저장 즉시 위치 찾기(2026-10-18 Lee 지시). DB(pg_net)가 공고 저장 직후 부른다.
// - VietMap 키는 Vercel 환경변수에만 있다. 요청이 DB에서 온 것인지 출입증(DB Vault 보관)을 DB에 물어 확인한다(Vercel에 따로 둘 비밀 없음).
// - 하루 250번·공고당 2번·같은 주소 재호출 없음은 DB 함수가 지킨다. 키·주소·응답 본문은 로그에 쓰지 않는다.
// - 결정 0006(Lee 10-20): 처리 후 위치 판정 — 찾으면 공개, 원문에 위치 정보 없음은 삭제, 주소는 있는데 못 찾음은 비공개+저녁 목록.
export const config = { maxDuration: 60 }
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edhuesdnuxlbcfephutq.supabase.co'

function runtime() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY, vietmap = process.env.VIETMAP_SERVICE_KEY
  if (!key || !vietmap) throw new Error('not_configured')
  const db = createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return {
    async tokenOk(token) { const { data, error } = await db.rpc('map_r1_hook_token_ok', { p_token: token }); if (error) throw new Error('unavailable'); return data === true },
    run: async (jobId, force) => {
      const { applyLocationVerdict, applyDuplicateVerdict, applyLogoLookup, apiReserve, runLocationJob, vietmapRequest, goongRequest, googlePlacesRequest } = await loadRuntime()
      const goongKey = process.env.GOONG_API_KEY
      // Lee 2026-11-03 "구글키는 있어": 전용 키가 없으면 기존 Google 지도 키(VITE_GOOGLE_MAPS_API_KEY)를 쓴다. 둘 다 없으면 Google 단계만 건너뜀.
      const googleKey = process.env.GOOGLE_PLACES_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY
      // Lee 2026-11-07: Google은 DB 월 한도 안에서만 부른다(google_text_search 4,500).
      const summary = await runLocationJob(db, vietmapRequest(vietmap), jobId, force, goongKey ? goongRequest(goongKey) : null, googleKey ? googlePlacesRequest(googleKey, apiReserve(db, 'google_text_search')) : null)
      // 결정 0006: 결과에 따라 비공개·다시 공개(성 중심뿐이면 비공개)
      const verdict = await applyLocationVerdict(db, jobId)
      // 중복 판정(Lee 2026-11-07): 위치가 정해진 뒤 같은 회사·같은 일·같은 위치 확인. 실패해도 위치 결과는 그대로 돌려준다(기록만).
      let duplicate
      try { duplicate = await applyDuplicateVerdict(db, jobId) }
      catch (e) { console.error('api/location-hook: duplicate check failed', e?.message); duplicate = 'error' }
      // 로고 찾기(Lee 2026-11-07): 사진·브랜드 로고 없는 공고만, 위치 확인이 저장한 Google 결과로 회사 웹사이트 로고. 실패해도 위치 결과는 그대로.
      let logo
      try { logo = await applyLogoLookup(db, jobId, googleKey) }
      catch (e) { console.error('api/location-hook: logo lookup failed', e?.message); logo = 'error' }
      return { ...summary, verdict, duplicate, logo }
    },
    // 수집 첫 단계 위치 확인(Lee 2026-11-06): 크롤러가 등록 전에 부른다. 크롤러가 이미 가진 서버 키로만 연다(새 비밀 없음).
    // 2026-11-07: 크롤러(GitHub Secrets)와 Vercel의 서버 키 글자가 달라 모든 위치 확인이 401(unauthorized)로 실패했다.
    // 글자가 같으면 바로 통과, 다르면 그 키로 Supabase 관리자 조회가 되는지(=이 프로젝트의 진짜 서버 키인지) 확인한다.
    // 공개 키(anon)·가짜 키는 관리자 조회가 거부돼 통과하지 못한다.
    async serviceKeyOk(token) {
      if (sameSecret(String(token ?? ''), key)) return true
      if (!token || String(token).length < 20) return false
      try {
        const other = createClient(SUPABASE_URL, String(token), { auth: { persistSession: false, autoRefreshToken: false } })
        const { error } = await other.auth.admin.listUsers({ page: 1, perPage: 1 })
        return !error
      } catch { return false }
    },
    precheck: async (input) => {
      const { precheckLocation, apiReserve, vietmapRequest, goongRequest, googlePlacesRequest } = await loadRuntime()
      const goongKey = process.env.GOONG_API_KEY
      const googleKey = process.env.GOOGLE_PLACES_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY
      return precheckLocation(db, vietmapRequest(vietmap), input, goongKey ? goongRequest(goongKey) : null, googleKey ? googlePlacesRequest(googleKey, apiReserve(db, 'google_text_search')) : null)
    },
    // 원문 주소 읽기만(Lee 2026-11-07 주소 읽기 한 곳): 지도·Google 조회 없음. 이미 올라간 공고 다시 수집이 쓴다.
    readAddress: async (input) => (await loadRuntime()).readLocationOnly(input),
    // 로고 찾기 한도 초과 공고 다시 시도(Lee 2026-11-09). 정기 검사(job-ocr-check)가 30분마다 부른다.
    logoRetry: async (input) => {
      const { retryQuotaLogos } = await loadRuntime()
      return retryQuotaLogos(db, process.env.GOOGLE_PLACES_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY, Number(input?.limit) || 10)
    },
  }
}

export function createLocationHookHandler(injected) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' })
    const token = bearerToken(req)
    let body = req.body
    if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = null } }
    let deps
    const mode = body && typeof body.precheck === 'object' && body.precheck ? 'precheck'
      : body && typeof body.read_address === 'object' && body.read_address ? 'readAddress'
      : body && typeof body.logo_retry === 'object' && body.logo_retry ? 'logoRetry' : null
    if (mode) {
      if (!token) return res.status(400).json({ error: 'invalid_request' })
      try { deps = injected || runtime() } catch { return res.status(503).json({ error: 'not_configured' }) }
      if (!(await deps.serviceKeyOk?.(token))) return res.status(401).json({ error: 'unauthorized' })
      try { return res.status(200).json(await deps[mode]({ precheck: body.precheck, readAddress: body.read_address, logoRetry: body.logo_retry }[mode])) }
      catch { console.error(`api/location-hook: ${mode} failed`); return res.status(503).json({ error: 'location_service_unavailable' }) }
    }
    const jobId = Number(body?.job_id)
    if (!token || !Number.isSafeInteger(jobId) || jobId <= 0) return res.status(400).json({ error: 'invalid_request' })
    try { deps = deps || injected || runtime() } catch { return res.status(503).json({ error: 'not_configured' }) }
    try {
      if (!(await deps.tokenOk(token))) return res.status(401).json({ error: 'unauthorized' })
      // 저장 훅은 신규 판정을 이어받고, 명시적인 복구 요청만 재판정한다.
      return res.status(200).json(await deps.run(jobId, body.force === true))
    } catch {
      console.error('api/location-hook: failed')
      return res.status(503).json({ error: 'location_service_unavailable' })
    }
  }
}
export default createLocationHookHandler()
