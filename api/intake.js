import { createClient } from '@supabase/supabase-js'
import { bearerToken, namedKey } from './_lib/keyring.js'
// 서버에서는 빌드 때 묶은 파일(dist/api-intake, vite.api.config.mjs --mode intake)을 쓴다(api/location-hook.js와 같은 이유).
const loadRuntime = () => import('../dist/api-intake/intake-runtime.js')

// 크롤링 받는 곳(작업 그룹 #1503 4단계, 대표 2026-12-11 "3분 이내 앱 공개"): 수집기가 글 하나를 읽자마자 여기로 보낸다.
// 이 요청 안에서 AI 판독·위치 확인·등록(public.ingest_job)까지 끝낸다 — 수집 실행이 끝나기를 기다리지 않는다.
// 등록 직후 같은 요청 안에서 공개까지 요청한다(5-1단계): 급여·근무시간·상세요강·복리후생·포스터 대조를 저장 전에 끝내고,
//   저장 뒤 위치 쓰기·중복 판정 → 검사표(화면 대조 제외) → public.job_intake_publish(검사 기록 + 공개 요청, 기존 공개 트리거 그대로).
//   끝내지 못한 공고(AI 장애·포스터 판독 실패·검사 실패)는 비공개로 남고 기존 등록 뒤 보충(job-ocr-check)이 이어서 한다.
// - 받기 전용 열쇠(INTAKE_RECEIVE_KEYS)로만 연다. 이 열쇠로는 '원문 1건 보내기'만 된다: DB 관리자 열쇠가 아니고, 기존 공고 지정 수정(job_id·update_fields)도 받지 않는다.
// - 원문·열쇠·주소·전화번호는 로그에 쓰지 않는다. 응답은 처리 결과(등록 번호·보류 사유 종류·공개 못 한 검사 항목 코드)와 시각뿐이다.
// - 보관(원본·보류함) 실패는 503 — 수집기는 그 글을 처리 완료로 세지 않고 다시 보낸다(공고를 잃지 않게).
export const config = { maxDuration: 300 }
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edhuesdnuxlbcfephutq.supabase.co'
const MIN_KEY_LENGTH = 32

/** 받기 전용 열쇠 확인. 설정 모양: "이름:열쇠,이름2:열쇠2"(수집기마다 따로 주고 따로 뺄 수 있게). 맞으면 그 이름, 아니면 null.
 *  DB 관리자 열쇠로는 열리지 않는다(다른 열쇠로 대신 통과하는 길을 두지 않음). 모든 항목을 끝까지 비교한다(먼저 맞았다고 일찍 끝내지 않음). */
export function receiveKeyName(token, raw = process.env.INTAKE_RECEIVE_KEYS) {
  return namedKey(token, raw, MIN_KEY_LENGTH)
}

// 수집기가 보낼 수 없는 칸: 기존 공고 지정 수정(job_id·refresh·update_fields)·경로 이름(channel)은 받는 곳이 정한다.
// 밑줄 칸은 처리 안쪽 표시라 받지 않는다 — 회사 이름을 원문에서 읽으라는 표시(_company_from_text)만 수집기가 정한다.
// 모집 직무 목록(occupation_roles)은 받는 곳의 직업분류 읽기만 정한다(중복 판정 근거 — 수집기가 써 넣지 못하게, 대표 2026-12-18).
const CONTROL_KEYS = new Set(['job_id', 'refresh', 'update_fields', 'channel', 'photo_class', 'occupation_roles'])
// 원문 게시일(source_posted_on): 원문에서 날짜로 확인한 것만 'YYYY-MM-DD'로 받는다(상대시간 계산 없음 — 2026-10-28 결정). 모양이 다르거나
// 2020년 전·내일 이후면 칸을 버린다(공고는 그대로 받음 — 날짜가 없으면 중복 판정이 들어온 차례로 최신을 정한다).
export function postedOn(v, now = new Date()) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || v < '2020-01-01') return null
  const today = new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10)   // 베트남 날짜(DB 검사와 같은 기준)
  return v <= today ? v : null
}
// jpeg·png·webp의 base64 첫 글자(파일 머리)까지 본다 — 크기·내용은 저장할 때 다시 본다(intake-runtime inlineImage)
const INLINE_IMAGE = /^data:image\/(?:jpeg;base64,\/9j\/|png;base64,iVBORw0KGgo|webp;base64,UklGR)[A-Za-z0-9+/]+=*$/
export function cleanJob(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) return null
  const out = Object.fromEntries(Object.entries(job).filter(([k]) => !CONTROL_KEYS.has(k) && (!k.startsWith('_') || k === '_company_from_text')))
  if ('source_posted_on' in out) { const d = postedOn(out.source_posted_on); if (d) out.source_posted_on = d; else delete out.source_posted_on }
  const text = (v) => typeof v === 'string' && v.trim() !== ''
  // 글이 없어도 사진이 있으면 받는다(사진만 있는 글 — 엔진이 사진 글자를 원문으로 읽음, 대표 2026-12-23)
  // 화면에서 뜬 사진(data:)은 사진 모양만 받는다. 대표 이미지 칸에는 두지 않는다(받는 곳이 저장소에 올린 주소로 채운다)
  if (Array.isArray(out.images)) out.images = out.images.filter((x) => typeof x !== 'string' || !/^data:/i.test(x) || INLINE_IMAGE.test(x))
  if (typeof out.image_url === 'string' && /^data:/i.test(out.image_url)) delete out.image_url
  const photos = Array.isArray(out.images) && out.images.some(text)
  if (!text(out.source) || !(text(out.source_text) || text(String(out.description ?? '').replace(/\[\s*source\s*:[^\]]*\]/gi, '')) || photos)) return null
  return out
}

// 저장 없는 시험 실행에서만 고를 수 있는 판독 모델(같은 원문으로 정확도·시간 비교, #1503 3-5). 목록 밖 값은 받지 않는다 — 평소 처리의 모델은 요청으로 못 바꾼다.
export const DRY_RUN_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']

const isoTime = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null)

function runtime() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY, vietmap = process.env.VIETMAP_SERVICE_KEY
  if (!key || !vietmap || !process.env.ANTHROPIC_API_KEY || !process.env.INTAKE_RECEIVE_KEYS) throw new Error('not_configured')
  const db = createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } })
  // 위치 확인 열쇠는 /api/location-hook과 같은 환경 값(전용 Google 열쇠가 없으면 기존 지도 열쇠)
  // baseUrl = 우리 저장소 주소(저장 전 포스터 대조가 우리 저장소 사진의 403·404를 '없어짐'으로 보지 않게)
  const locate = (lib) => lib.liveLocation(db, { vietmap, goong: process.env.GOONG_API_KEY, google: process.env.GOOGLE_PLACES_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY, baseUrl: SUPABASE_URL })
  return {
    keyName: (token) => receiveKeyName(token),
    // 한국 일자리 수집원은 받지 않는다(한국 모듈 분리) — 베트남 수집원은 모두 받는 곳(#1503 8단계).
    accepts: async (source) => (await loadRuntime()).usesIntake(source),
    // 저장 뒤 같은 요청 안에서 검사표·공개 요청까지 한다(#1503 5-1). 공개 못 한 공고는 비공개로 남아 등록 뒤 처리가 이어받는다.
    receive: async (job, times, newOnly = false) => {
      const lib = await loadRuntime(), { finishParts, ...location } = locate(lib)
      return lib.receiveOne(db, job, { ...location, times, newOnly, baseUrl: SUPABASE_URL, finish: finishParts() })
    },
    // 보류함 다시 확인(#1503 7-3): 글을 받을 때마다 다시 볼 때가 된 보류 줄 하나를 같은 처리로 다시 확인한다 — 예전에 수집 실행마다 옛 입구가 하던 일
    // company = 회사 이름을 지정한 다시 확인(수집기 HOLD_ONLY) — 보류 줄의 회사 칸이 같은 줄만
    retry: async (company) => {
      const lib = await loadRuntime(), { finishParts, ...location } = locate(lib)
      return lib.retryOne(db, { ...location, baseUrl: SUPABASE_URL, finish: finishParts(), ...(company != null ? { company } : {}) })
    },
    // 저장 없는 시험 실행: 원본 보관·보류함·등록을 하지 않고 판정 종류와 걸린 시간만 답한다
    dryRun: async (job, model) => { const lib = await loadRuntime(), { precheck, readAddress } = locate(lib); return lib.tryOne(job, { precheck, readAddress, model }) },
    // 보관 원문 등록: 원래 글 줄의 받은 묶음과 이 글에서 나온 공고 번호만 읽는다(등록은 receive 그대로)
    archived: async (name) => (await loadRuntime()).archivedSource(db, name),
    // 보관 원문 다시 판정(저장 없음): 원문 보관함의 원래 글 줄을 지금 코드로 다시 판정하고 저장된 공고와 나란히 답한다. 목록은 이름·지문·공고 번호만
    replayList: async (pick) => (await loadRuntime()).replaySources(db, pick),
    // 무저장(대표 2026-12-17 ⑤): 위치 확인이 쓰는 DB를 읽기 전용으로 — 검색 기록 저장·월 한도 기록 같은 부수 쓰기도 막고 막은 수를 답에 적는다
    replay: async (name) => {
      const lib = await loadRuntime(), ro = lib.readOnlyDb(db)
      const { precheck, readAddress } = lib.liveLocation(ro, { vietmap, goong: process.env.GOONG_API_KEY, google: process.env.GOOGLE_PLACES_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY, baseUrl: SUPABASE_URL })
      const got = await lib.replayOne(ro, name, { precheck, readAddress })
      return { ...got, blocked: { writes: ro.blocked.writes, reserve: ro.blocked.reserve, rpc: [...new Set(ro.blocked.rpc)] } }
    },
  }
}

// 받은 글을 끝낸 뒤 남은 시간이 넉넉할 때만 보류 줄 하나를 다시 확인한다(함수 상한 300초 — 받은 글이 오래 걸렸으면 건너뛴다).
// 다시 확인이 실패해도 받은 글의 답은 그대로다. 답에는 다시 확인한 줄의 상태만 싣는다(원문·이름 없음).
export const RETRY_ROOM_MS = 120_000
// 보류함 다시 확인에 지정하는 회사 이름의 글자 수 상한(보류 줄 회사 칸과 글자 그대로 비교만 한다)
export const RETRY_COMPANY_MAX = 200
async function retryAfter(deps, received_at) {
  if (!deps.retry || Date.now() - Date.parse(received_at) > RETRY_ROOM_MS) return null
  try { return (await deps.retry())?.status ?? null } catch (e) {
    console.error('api/intake: hold retry failed', String(e?.code ?? e?.name ?? 'error').slice(0, 40))
    return null
  }
}

export function createIntakeHandler(injected) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' })
    const received_at = new Date().toISOString()
    const token = bearerToken(req)
    if (!token) return res.status(401).json({ error: 'unauthorized' })
    let deps
    try { deps = injected || runtime() } catch { return res.status(503).json({ error: 'not_configured' }) }
    const collector = deps.keyName(token)
    if (!collector) return res.status(401).json({ error: 'unauthorized' })
    let body = req.body
    if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = null } }
    // 보류함 다시 확인만(글 없이): 수집기가 수집 실행 끝에 불러, 새 글이 없을 때도 보류 줄이 차례를 받게 한다. 같은 열쇠·같은 처리(retry) 한 번, 답에는 상태만.
    // company(선택) = 회사 이름을 지정한 다시 확인(수집기 HOLD_ONLY): 보류 줄의 회사 칸이 같은 줄만. 글자가 아니거나 비었거나 너무 길면 400.
    if (body?.retry_held === true && body.job == null) {
      const company = body.company ?? null
      if (company !== null && (typeof company !== 'string' || !company.trim() || company.length > RETRY_COMPANY_MAX)) return res.status(400).json({ error: 'invalid_request' })
      try {
        const retried = deps.retry ? (await (company === null ? deps.retry() : deps.retry(company)))?.status ?? null : null
        return res.status(200).json({ retried, received_at, done_at: new Date().toISOString() })
      } catch (e) {
        console.error('api/intake: hold retry failed', String(e?.code ?? e?.name ?? 'error').slice(0, 40))
        return res.status(503).json({ error: 'intake_unavailable', received_at })
      }
    }
    // 보관 원문 다시 판정(저장 없음, 대표 2026-12-17): 글 대신 ① 대상 목록(replay_list: 수집원 이름 또는 공고 번호) ② 원문 보관 줄 하나(replay_name)를 지금 판정 코드로.
    // 등록·보류·보관·공고 고치기 없음, 답에 원문 글자 없음. 공고 번호가 없는(등록 안 된) 원문도 보관 줄 이름으로 다시 판정한다.
    if (body?.dry_run === true && body.job == null && (body.replay_list != null || body.replay_name != null)) {
      const list = body.replay_list, name = body.replay_name
      const ids = Array.isArray(list?.job_ids) ? list.job_ids : []
      const okList = list == null || (typeof list === 'object' && (typeof list.source === 'string' ? /^[a-z0-9_]{1,40}(:[1-9])?$/.test(list.source) : list.source == null)
        && ids.length <= 20 && ids.every((n) => Number.isSafeInteger(n) && n > 0) && (list.source || ids.length))
      const okName = name == null || (typeof name === 'string' && /^[0-9a-f]{64}$/.test(name))
      if (!okList || !okName || (list != null && name != null) || !deps.replay || !deps.replayList) return res.status(400).json({ error: 'invalid_request' })
      try {
        const got = list != null ? { status: 'dry_run', sources: await deps.replayList({ source: list.source ?? '', jobIds: ids }) } : await deps.replay(name)
        return res.status(200).json({ ...got, received_at, done_at: new Date().toISOString() })
      } catch (e) {
        console.error('api/intake: replay failed', String(e?.code ?? e?.name ?? 'error').slice(0, 40))
        return res.status(503).json({ error: 'intake_unavailable', received_at })
      }
    }
    // 보관 원문 등록(대표 2026-12-23): 원문 보관함의 원래 글 하나(이름)를 새 글과 같은 처리로 등록한다 — 사진만 있는 글은 사람이 옮겨 보낼 글·사진 주소가 없다.
    // 새 공고만(new_only와 같음): 이미 이 원문에서 나온 공고가 있으면 그 번호만 답한다. 판정·보류·공개 규정은 받은 글과 같다. 답에 원문 글자 없음.
    let sent = body?.job
    const archived = body?.register_name != null
    if (archived) {
      const name = body.register_name
      if (body.job != null || body.dry_run === true || typeof name !== 'string' || !/^[0-9a-f]{64}$/.test(name) || !deps.archived) return res.status(400).json({ error: 'invalid_request' })
      try {
        const found = await deps.archived(name)
        if (!found) return res.status(400).json({ error: 'no_archived_source', received_at })
        if (found.job_ids.length) return res.status(200).json({ status: 'existing', job_id: found.job_ids.at(-1), received_at, done_at: new Date().toISOString() })
        sent = found.job
      } catch (e) {
        console.error('api/intake: archived source failed', String(e?.code ?? e?.name ?? 'error').slice(0, 40))
        return res.status(503).json({ error: 'intake_unavailable', received_at })
      }
    }
    const job = cleanJob(sent)
    if (!job) return res.status(400).json({ error: 'invalid_request' })
    const read_at = isoTime(body?.read_at)
    try {
      if (body?.dry_run === true) {
        const model = body.model == null ? undefined : DRY_RUN_MODELS.includes(body.model) ? body.model : null
        if (model === null) return res.status(400).json({ error: 'invalid_request' })
        return res.status(200).json({ ...(await deps.dryRun(job, model)), received_at, done_at: new Date().toISOString() })
      }
      // 받는 곳이 받지 않는 수집원(한국 일자리 — 한국 모듈 분리)의 글은 저장하지 않는다. 베트남 수집원은 모두 받는 곳이 처리한다(#1503 8단계). 저장 없는 시험 실행은 위에서 끝났다.
      if (!(await deps.accepts?.(job.source))) return res.status(409).json({ error: 'source_not_switched', received_at })
      // new_only(수동 1건 저장, 대표 2026-12-14): 그 글만 새 공고로 처리한다 — 같은 공고가 이미 있으면 기존 공고를 바꾸지 않고 끝내고, 보류함 다시 확인을 하지 않는다.
      // 정기 수집은 이 표시를 보내지 않는다(보류함 다시 확인·기존 공고 보완 그대로).
      const newOnly = archived || body?.new_only === true
      const times = { ...(read_at ? { read_at } : {}), received_at, collector }
      const result = await (newOnly ? deps.receive(job, times, true) : deps.receive(job, times))
      const done_at = new Date().toISOString()  // 받은 글의 처리 끝 — 아래 보류함 다시 확인은 이 글의 시간에 들지 않는다
      const retried = newOnly ? null : await retryAfter(deps, received_at)
      // read_at(수집기가 읽은 시각)도 돌려준다 — 수집 실행 기록이 '읽음 → 받음 → 저장 → 공개' 걸린 시간을 이 답 하나로 보게(공고별 저장·공개 시각은 result.jobs)
      return res.status(200).json({ ...result, ...(retried ? { retried } : {}), ...(read_at ? { read_at } : {}), received_at, done_at })
    } catch (e) {
      // 보관 실패·예상 못 한 오류: 처리 완료가 아니다 — 수집기가 다시 보낸다. 오류 종류만 남긴다(원문·열쇠 없음).
      console.error('api/intake: failed', String(e?.code ?? e?.name ?? 'error').slice(0, 40))
      return res.status(503).json({ error: e?.code === 'hold_store_failed' || e?.code === 'source_store_failed' ? e.code : 'intake_unavailable', received_at })
    }
  }
}
export default createIntakeHandler()
