// 크롤링 받는 곳 실행부(작업 그룹 #1503 4단계, 대표 2026-12-11 "3분 이내 앱 공개" — 실행 위치 Vercel).
// 판정은 src/lib/intakeEngine.ts, 보관·보류·같은 공고 판정은 api/_lib/intake-store.ts가 한다. 이 파일은 그 둘에 실제 부품을 꽂기만 한다:
//  - AI 판독기 = 크롤러 입구가 노드를 따로 띄워 부르던 것과 같은 함수(scripts/ocr/read-*-ai.mjs)
//  - 위치 확인 = 크롤러 입구가 /api/location-hook으로 부르던 것과 같은 함수(precheckLocation·readLocationOnly)를 같은 실행 안에서
//  - 서버에는 따로 묶어 싣는다(dist/api-intake, vite.api.config.mjs --mode intake) — 위치 확인 서버 묶음(dist/api-lib)은 그대로 둔다
//  - DB = 같은 등록 입구(public.ingest_job)와 같은 비공개 표(research_artifacts)
// 새 판정·새 표는 없다. 원문·열쇠·주소는 로그에 쓰지 않는다.
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IMAGE_LIMIT, IntakeEngine, withOverloadRetry } from '../../src/lib/intakeEngine.ts'
import { buildPayload, coreHoldReason, holdName, knownJob, locationRecord, LookupError, receiveJob, retryHeld, segmentIdentity, SOURCE_KIND, StoreError } from './intake-store.ts'
export { usesIntake } from './intake-store.ts'  // 수집원 전환 스위치(#1503 7-1) — api/intake.js가 저장 전에 본다
import { readCompanyByAi, readWorkplaceByAi } from '../../scripts/ocr/read-company-ai.mjs'
import { readAddressesByAi } from '../../scripts/ocr/read-address-ai.mjs'
import { OCCUPATION_READ_VERSION, readOccupationByAi, readPhotoClassByAi } from '../../scripts/ocr/read-occupation-ai.mjs'
import { readPlaceByAi } from '../../scripts/ocr/read-place-ai.mjs'
import { readWorkDaysByAi } from '../../scripts/ocr/read-workdays-ai.mjs'
import { readImageAI } from '../../scripts/ocr/ai-reader.mjs'
import { apiReserve, googlePlacesRequest, goongRequest, precheckLocation, readLocationOnly, vietmapRequest } from './auto-location-runtime.mjs'
import { askJSON, READ_MAX_TOKENS } from '../../scripts/ocr/ai-ask.mjs'
import { readPayTimeByAi } from '../../scripts/ocr/read-pay-time-ai.mjs'
import { readRolePayByAi } from '../../scripts/ocr/role-pay.mjs'
import { applyDuplicateVerdict, applyLocationVerdict, runLocationJob } from './auto-location-runtime.mjs'
import { completeBranch, IMAGE_GONE, isGoneImage, publishSaved } from './intake-finish.mjs'
import { imageFetchPermanent } from '../../scripts/ocr/ocr-check-write.mjs'
import { supabaseServer } from '../../src/lib/supabaseServer.ts'  // 공개용 연결(앱·SSR과 같은 공개 열쇠, RLS로 공개 공고만 보임) — 공개 조회 확인(4-5b)에만 쓴다
import { decisionArtifactPicks, DECISION_ARTIFACT_KIND } from '../../src/lib/adminPicks.ts'   // 공고 번호 없는 관리자 결정(대표 2026-12-18)

export { StoreError as IntakeStoreError }

// ── 사진 받기(최대 5MB, jpeg·png·webp) ─────────────────────────────────────────
const IMAGE_BUCKET = 'job-images'
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** 사진 받기. 받으면 { data, type }, 못 받으면 null(일시 오류 — 다음에 다시), 영구로 없어진 사진이면 IMAGE_GONE.
 *  '영구로 없어짐' = 우리 저장소(own)가 아닌 주소의 403·404·410 — 등록 뒤 대조(scripts/ocr/ocr-check.mjs)와 같은 판정(imageFetchPermanent 한 곳). */
export async function downloadImage(url, fetchImpl = fetch, { own = '' } = {}) {
  if (typeof url === 'string' && url.startsWith('data:')) return inlineImage(url) ?? IMAGE_GONE
  if (typeof url !== 'string' || !url.startsWith('https://')) return null
  try {
    const res = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000) })
    if (!res.ok) return imageFetchPermanent(res.status, url, own) ? IMAGE_GONE : null
    const type = String(res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!(type in IMAGE_TYPES) || Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null
    const data = Buffer.from(await res.arrayBuffer())
    return data.length && data.length <= MAX_IMAGE_BYTES ? { data, type } : null
  } catch { return null }
}

/** 포스터 글자 읽기 — 등록 뒤 판독과 같은 판독기(ai-reader.mjs, 교정 시험이 묶여 있어 그대로 쓴다: 파일 경로를 받는다). 실패하면 null.
 *  영구로 없어진 사진(만료·삭제)은 IMAGE_GONE — 읽을 글자가 없는 사진으로 건너뛴다(own = 우리 저장소 주소). */
export async function readPosterText(url, { download = downloadImage, read = readImageAI, own = '' } = {}) {
  const got = await download(url, fetch, { own })
  if (isGoneImage(got)) return IMAGE_GONE
  if (!got) return null
  let dir
  try {
    dir = await mkdtemp(join(tmpdir(), 'intake-poster-'))
    const file = join(dir, `poster.${IMAGE_TYPES[got.type]}`)
    await writeFile(file, got.data)
    const text = await withOverloadRetry(() => read(file))
    return String(text?.text ?? text ?? '')
  } catch { return null } finally { if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

/** 수집기가 화면에서 뜬 사진(data:image/…;base64 — Zalo 포스터는 받을 수 있는 https 주소가 없다). 모양·크기가 틀리면 null. */
function inlineImage(value) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(value)
  if (!m) return null
  const data = Buffer.from(m[2], 'base64')
  const magic = { 'image/jpeg': 'ffd8ff', 'image/png': '89504e47', 'image/webp': '52494646' }[m[1]]
  return data.length <= MAX_IMAGE_BYTES && data.toString('hex', 0, 4).startsWith(magic) ? { data, type: m[1] } : null
}

/** 수집 때 우리 저장소로 복사하는 사진 → 저장 폴더(아니면 null). 곧 만료되거나(페이스북) 밖에서 다시 받을 수 없는(Zalo) 채용 글 사진만 — 채용사이트 그림은 복사하지 않는다. */
function copyFolder(url) {
  if (typeof url !== 'string') return null
  if (url.startsWith('data:image/')) return 'zalo'
  if (!url.startsWith('https://')) return null
  try {
    const host = new URL(url).hostname.toLowerCase(), under = (d) => host === d || host.endsWith(`.${d}`)
    return under('fbcdn.net') ? 'facebook' : under('zadn.vn') ? 'zalo' : null
  } catch { return null }
}

/** 페이스북·Zalo 글 사진을 우리 저장소로 복사 — 이 한 곳(그 밖의 출처 사이트 그림은 복사하지 않음. Zalo는 대표 2026-12-23).
 *  하나라도 실패하면 원래 값 그대로 두고 등록은 계속한다. 이미 없어진 사진(403·404 — downloadImage)은 건너뛴다(남은 사진만 복사).
 *  복사한 장수를 돌려준다. job._images_from = 복사한 사진 각각의 원래 주소(같은 순서 — 판정 때 읽어 둔 글자를 다시 쓰려고). */
export async function storePostImages(db, job, { download = downloadImage, baseUrl = '', limit = IMAGE_LIMIT } = {}) {
  const images = (Array.isArray(job.images) ? job.images : []).filter((x) => typeof x === 'string')
  if (!images.length || !images.every(copyFolder)) return 0
  const stored = [], from = []
  for (const url of images.slice(0, limit)) {
    const got = await download(url, fetch, { own: baseUrl })
    if (isGoneImage(got)) continue
    if (!got) return 0
    const path = `${copyFolder(url)}/${createHash('sha256').update(got.data).digest('hex').slice(0, 32)}.${IMAGE_TYPES[got.type]}`
    try {
      // 경로가 내용 지문이라 내용이 바뀌지 않는다 — 오래 캐시
      const { error } = await db.storage.from(IMAGE_BUCKET).upload(path, got.data, { contentType: got.type, upsert: true, cacheControl: '31536000' })
      if (error) return 0
    } catch { return 0 }
    stored.push(path)
    from.push(url)
  }
  if (!stored.length) return 0
  job.images = stored
  job._images_from = from
  job.image_url = `${String(baseUrl).replace(/\/+$/, '')}/storage/v1/object/public/${IMAGE_BUCKET}/${stored[0]}`
  return stored.length
}

// ── DB 통로(api/_lib/intake-store.ts IntakeDb) ───────────────────────────────────────────────────────
// 기존 공고 조회 칸. 글 한 건마다 조회하므로 수집원 전체 목록은 같은 공고 판정 칸만 읽고(본문 제외), 찾은 한 줄만 보완 판정 칸을 읽는다 —
// 보완 비교 칸(intake-store.ts TRACKED = crawler/job_quality.UPDATE_TRACKED_FIELDS)은 모두 읽어야 한다(안 읽은 칸을 빈 칸으로 보지 않게). 원문(source_text)은 상세요강 보완 판정에.
// created_at은 보류함 복구 등록이 입구가 돌려준 번호가 새 공고인지 볼 때(intake-store.ts existingIntakeRow).
const MATCH_COLUMNS = 'id,title,company,location,source_url'
export const LOOKUP_COLUMNS = `${MATCH_COLUMNS},salary,application_deadline,description,preference,education,work_period,num_hires,hours,work_days,recruitment_regions,source_text,active,origin,admin_hidden,occupation_code,photo_class,created_at,duplicate_status,duplicate_of,source_posted_on`
const PAGE_ROWS = 1000   // 한 번에 받는 줄 수 상한(PostgREST 기본) — 이보다 많으면 나눠 읽는다
const fail = (error, what) => { if (error) throw Object.assign(new Error(`${what}: ${error.message ?? ''}`.slice(0, 500)), { code: error.code, details: error.details }) }

import { storedPhotoClass } from '../../src/lib/photoClass.mjs'
import { brandFor } from '../../src/lib/brandLogo.ts'
import { assembleBrands } from '../../src/lib/brandRows.ts'

export function intakeDb(db) {
  let brands
  async function loadBrands() {
    const [b, a] = await Promise.all([
      db.from('job_brands').select('id,name,category,industry,domain,logo_url,initial,color,featured').eq('active', true),
      db.from('job_brand_aliases').select('brand_id,alias,is_primary').eq('active', true),
    ])
    return assembleBrands(b.data ?? [], a.data ?? [])
  }
  const artifacts = () => db.from('research_artifacts')
  return {
    async artifactGet(kind, name) {
      const { data, error } = await artifacts().select('payload,meta').eq('kind', kind).eq('name', name).limit(1)
      fail(error, 'artifact_get')
      const row = Array.isArray(data) ? data[0] : null
      return row ? { payload: row.payload ?? {}, meta: row.meta ?? {} } : null
    },
    async artifactInsertIfAbsent(kind, name, payload, meta) {
      const { error } = await artifacts().upsert({ kind, name, payload, meta }, { onConflict: 'kind,name', ignoreDuplicates: true })
      fail(error, 'artifact_insert')
    },
    async artifactSetMeta(kind, name, meta, payload) {
      const { error } = await artifacts().update(payload ? { meta, payload } : { meta }).eq('kind', kind).eq('name', name)
      fail(error, 'artifact_update')
    },
    async artifactsDue(kind, statuses, before, limit, { reason, offset = 0 } = {}) {
      let q = artifacts().select('name,payload,meta').eq('kind', kind).in('meta->>status', statuses).lt('meta->>next_at', before)
      if (reason != null) q = q.eq('meta->>reason', reason)
      const { data, error } = await q.order('meta->>next_at').range(offset, offset + limit - 1)
      fail(error, 'artifacts_due')
      return (data ?? []).map((r) => ({ name: r.name, payload: r.payload ?? {}, meta: r.meta ?? {} }))
    },
    async judgedByContent(key) {
      const { data, error } = await artifacts().select('name,payload,meta').eq('kind', SOURCE_KIND).eq('meta->judged->>key', key).order('meta->judged->>at', { ascending: false }).limit(1)
      fail(error, 'judged_by_content')
      return (Array.isArray(data) ? data[0] : null)?.meta?.judged ?? null
    },
    async artifactClaim(kind, name, nextAt, meta) {
      const { data, error } = await artifacts().update({ meta }).eq('kind', kind).eq('name', name).eq('meta->>next_at', nextAt).select('name')
      fail(error, 'artifact_claim')
      return (data ?? []).length > 0
    },
    async ingest(payload) {
      if (payload.photo_class) {
        const directory = await (brands ??= loadBrands().catch(() => []))
        const brand = brandFor({ company: payload.company ?? '', title: payload.title ?? '' }, directory)
        payload = { ...payload, photo_class: storedPhotoClass(payload.photo_class, brand?.id) }
        if (!payload.photo_class) delete payload.photo_class
      }
      // 기존 공고는 조회 뒤 다른 작업자가 먼저 채울 수 있으므로 원자적인 빈칸 쓰기만 사용한다.
      const fill = payload.refresh && payload.job_id && payload.photo_class
      if (fill) {
        delete payload.photo_class
        payload.update_fields = payload.update_fields.filter(k => k !== 'photo_class')
      }
      let id = Number(payload.job_id)
      if (!fill || payload.update_fields.length) {
        const { data, error } = await db.rpc('ingest_job', { p: payload })
        fail(error, 'ingest_job')
        id = Number(data)
      }
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('ingest_job이 공고 번호를 돌려주지 않음')
      if (fill) {
        const { error } = await db.rpc('job_judgment_write', { p_job: id, p: { photo_class: fill, only_if_no_photo_class: true } })
        fail(error, 'job_judgment_write')
      }
      return id
    },
    async hide(id) {
      const { error } = await db.rpc('job_judgment_write', { p_job: id, p: { admin_hidden: true, active: false } })
      fail(error, 'job_judgment_write')
    },
    async existingRows(source, origin) {
      // 줄 번호 순서로 끝까지 나눠 읽는다 — 한 번에 받는 상한(1000줄)에서 잘리면 뒤쪽 공고를 '없음(새 공고)'으로 잘못 본다
      const all = async (column, pattern) => {
        const out = []
        for (let from = 0; ; from += PAGE_ROWS) {
          const { data, error } = await db.from('local_jobs').select(MATCH_COLUMNS).like(column, pattern).order('id').range(from, from + PAGE_ROWS - 1)
          fail(error, 'existing_rows')
          out.push(...(data ?? []))
          if ((data ?? []).length < PAGE_ROWS) return out
        }
      }
      const rows = await all('description', `%[source:${source}]%`)
      if (origin) {
        const seen = new Set(rows.map((r) => r.id))
        rows.push(...(await all('source_url', `${origin}%`)).filter((r) => !seen.has(r.id)))
      }
      return rows
    },
    async existingRow(id) {
      const { data, error } = await db.from('local_jobs').select(LOOKUP_COLUMNS).eq('id', id).limit(1)
      fail(error, 'existing_row')
      return (Array.isArray(data) ? data[0] : null) ?? null
    },
  }
}

// ── 위치 확인(실제 연결) ───────────────────────────────────────────────────────────────────────────
/** /api/location-hook의 precheck·read_address와 같은 함수·같은 한도(Google은 DB 월 한도 안에서만). Goong·Google 열쇠가 없으면 그 단계만 건너뛴다. */
export function liveLocation(db, { vietmap, goong, google, publicDb = supabaseServer, baseUrl = '' }) {
  const request = vietmapRequest(vietmap), goongCall = goong ? goongRequest(goong) : null
  const googleCall = () => (google ? googlePlacesRequest(google, apiReserve(db, 'google_text_search')) : null)
  return {
    precheck: (input) => precheckLocation(db, request, input, goongCall, googleCall(), readPlaceByAi),
    readAddress: async (input) => readLocationOnly(input),
    // 저장 뒤 위치 원본 쓰기·검사·공개(#1503 5-1)에 쓰는 부품 — 요청마다 새로 만든다(같은 요청 안에서만 AI 답을 다시 쓴다)
    finishParts: () => finishParts(db, { request, goong: goongCall, google: googleCall(), publicDb, baseUrl }),
  }
}

// ── 엔진 부품(src/lib/intakeEngine.ts IntakeDeps) ──────────────────────────────────────────────────
/** AI 읽기 한 번: 과부하(529)는 잠깐 뒤 다시(withOverloadRetry), 그 밖의 오류(열쇠 없음·한도·잘림)는 '지금 못 부름'(null) — 엔진이 보류 사유로 바꾼다. */
const unavailableAsNull = (call) => withOverloadRetry(call).catch(() => null)

// 판독기가 이미 받은 구조화 답만 기록한다. 프롬프트·사진·호출 옵션은 보관하지 않는다.
async function readWithTrace(reader, input, ask = (prompt, options) => askJSON(prompt, { maxTokens: READ_MAX_TOKENS, strict: true, ...options })) {
  const initial = []
  const result = await reader(input, async (prompt, options) => {
    const answer = await ask(prompt, options)
    initial.push(answer)
    return answer
  })
  return result && initial.length ? { ...result, initial } : result
}

/** precheck·readAddress는 위치 확인 실행부(auto-location-runtime)의 함수를 받는다 — 닿지 못하면 크롤러 입구(_post_hook)와 같은 사유로 답한다. */
/** ask = 판독기가 AI를 부르는 함수를 바꿔 넣을 때만(저장 없는 시험 실행의 모델 비교). 안 주면 판독기 기본값(운영과 같은 부르기).
 *  baseUrl = 우리 저장소 주소: 사진 값이 우리 저장소 경로면 받을 주소로 바꾸고(posterUrls), 그 주소의 403·404는 '없어짐'으로 보지 않는다.
 *  없어진 사진(IMAGE_GONE)은 엔진에 빈 글자로 준다 — 읽을 글자가 없는 사진이라 다음 사진으로 넘어간다(못 읽음 보류가 아님). */
export function intakeDeps({ precheck, readAddress, readers = {}, readPoster = readPosterText, ask, baseUrl = '' }) {
  const r = { readCompanyByAi, readWorkplaceByAi, readAddressesByAi, readOccupationByAi, readPhotoClassByAi, readWorkDaysByAi, ...readers }
  return {
    readCompany: (text) => unavailableAsNull(() => readWithTrace(r.readCompanyByAi, { text }, ask)),
    readWorkplace: (text, company) => unavailableAsNull(() => readWithTrace(r.readWorkplaceByAi, { text, company }, ask)),
    readAddresses: (text, site) => unavailableAsNull(() => readWithTrace(r.readAddressesByAi, { text, site }, ask)),
    readOccupation: (title, text) => unavailableAsNull(() => readWithTrace(r.readOccupationByAi, { title, text }, ask)),
    readPhotoClass: (title, text) => unavailableAsNull(() => readWithTrace(r.readPhotoClassByAi, { title, text }, ask)),
    readWorkDays: (text) => unavailableAsNull(() => readWithTrace(r.readWorkDaysByAi, { text }, ask)),
    readPoster: async (value) => {
      const text = await readPoster(posterUrls([value], baseUrl)[0], { own: baseUrl })
      return isGoneImage(text) ? '' : text
    },
    readAddress: async (input) => { try { return (await readAddress(input)) ?? {} } catch { return { reason: 'precheck_unavailable' } } },
    precheck: async (input) => { try { return (await precheck(input)) ?? { findable: false, reason: 'precheck_unavailable' } } catch { return { findable: false, reason: 'precheck_unavailable' } } },
    occupationVersion: OCCUPATION_READ_VERSION,
  }
}

// ── 저장 전 완성·저장 뒤 공개의 실제 부품(api/_lib/intake-finish.mjs) ─────────────────────────────────
/** 공고 사진 값(우리 저장소 경로 또는 https 주소) → 받을 주소. 등록 뒤 대조(scripts/ocr/ocr-check.mjs imageUrls)와 같은 목록 — 저장소는 공개 주소로 받는다. */
export function posterUrls(images, baseUrl = '') {
  return (Array.isArray(images) ? images : []).map((x) => (typeof x === 'string' ? x : x?.url ?? x?.path ?? null)).filter(Boolean)
    .map((u) => (/^(?:https?:\/\/|data:image\/)/.test(u) ? u : `${String(baseUrl).replace(/\/+$/, '')}/storage/v1/object/public/${IMAGE_BUCKET}/${String(u).replace(/^\/+/, '')}`))
}

// 상세요강을 다시 만들기 전 원래 글 보관 사유 — 등록 뒤 보충(scripts/ocr/detail-fill.mjs BACKUP_REASON)과 같은 글자라 같은 공고를 두 번 보관하지 않는다.
const BACKUP_REASON = 'rebuild-from-source-20261025'
const PIN_WAIT_MS = [1000, 1000, 2000, 2000, 3000, 3000, 4000, 4000]   // 위치 확인 서버가 먼저 잡았을 때 핀을 기다리는 간격(합 20초)

/** 지도 핀 종류 — 검사표 실행기(scripts/ops/job-inspect.mjs selectJobs)의 pin 식과 같다. */
export function pinKind(locations, autoKind) {
  const rows = Array.isArray(locations) ? locations : []
  if (rows.some((w) => w.point_kind === 'exact' && w.location_verified === true)) return 'exact'
  if (rows.some((w) => w.point_kind === 'gate')) return 'gate'
  if (rows.some((w) => ['exact', 'area'].includes(w.point_kind) && w.lat != null)) return 'area'
  return autoKind === 'gate' || autoKind === 'area' ? autoKind : null
}

// 빌드 때 넣는 값(vite.api.config.mjs define). 묶지 않고 소스로 돌 때(시험·격리 스택)는 없다 — 그때는 시험이 직접 넣는다.
const BUILT_JUDGE_STAMP = typeof __INTAKE_JUDGE_STAMP__ === 'undefined' ? null : __INTAKE_JUDGE_STAMP__   // 수집 규칙 판(fill-scope judgeStamp)
const BUILT_FILL_STAMPS = typeof __INTAKE_FILL_STAMPS__ === 'undefined' ? null : __INTAKE_FILL_STAMPS__

/** 요청 하나가 쓰는 부품 묶음. 같은 사진·같은 원문·같은 지시문은 한 요청 안에서 AI를 한 번만 부른다(지점 여러 개). */
export function finishParts(db, { request, goong = null, google = null, publicDb = null, readPoster = readPosterText, baseUrl = '', sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const memo = new Map()
  const once = (key, call) => { if (!memo.has(key)) memo.set(key, call()); return memo.get(key) }
  const must = (res, what) => { fail(res.error, what); return res.data }
  const locations = async (id) => must(await db.from('job_work_locations').select('raw_address,point_kind,location_verified,lat').eq('job_id', id), 'work_locations') ?? []
  return {
    readImage: (url) => once(`image\n${url}`, () => readPoster(url, { own: baseUrl })),
    // 독립 판독(R7): 값을 뽑은 판독과 다른 부르기 — 앞 판독의 글자나 값은 주지 않고 사진만 다시 읽는다. 지점이 여럿이어도 사진마다 한 번
    checkImage: (url) => once(`check\n${url}`, () => readPoster(url, { own: baseUrl })),
    readPayTime: (text, poster) => once(`pay\n${text}\n\u0000${poster}`, () => withOverloadRetry(() => readWithTrace(readPayTimeByAi, { text, poster }))),
    readRolePay: (text) => once(`role_pay\n${text}`, () => withOverloadRetry(() => readRolePayByAi(text))),
    // 칸·복리후생 판정은 등록 뒤 판정(scripts/ocr/ai-classify.mjs)과 같은 부르기(같은 기본 모델·답 길이)
    classify: (prompt) => once(`classify\n${prompt}`, () => withOverloadRetry(() => askJSON(prompt, { maxTokens: 3000 }))),
    lineKinds: () => once('line_kinds', async () => {
      const kinds = {}
      for (let from = 0; ; from += 1000) {
        const rows = must(await db.from('detail_line_kinds').select('line_key,section,decided_by').order('line_key').range(from, from + 999), 'line_kinds') ?? []
        for (const r of rows) kinds[r.line_key] = { section: r.section, by: r.decided_by }
        if (rows.length < 1000) return kinds
      }
    }),
    // 관리자가 '다음 공고에도'로 정한 결정(대표 2026-12-17 관리자 분류 재사용, src/lib/adminPicks.ts). 새 공고에는 자기 결정이 없으므로 공통 결정만 읽는다.
    adminPicks: () => once('admin_picks', async () => {
      const out = []
      for (let from = 0; ; from += 1000) {
        const rows = must(await db.from('job_ai_suggestions').select('job_id,field,evidence,value,status,created_at').eq('model', 'lee').eq('value->>scope', 'common').order('created_at').range(from, from + 999), 'admin_picks') ?? []
        out.push(...rows)
        if (rows.length < 1000) break
      }
      // 공고 번호 없는 관리자 결정(예전 관리자 칸의 수정·해제, 대표 2026-12-18) — 같은 공통 결정 모양으로
      for (let from = 0; ; from += 1000) {
        const rows = must(await db.from('research_artifacts').select('payload').eq('kind', DECISION_ARTIFACT_KIND).order('name').range(from, from + 999), 'admin_decisions') ?? []
        out.push(...decisionArtifactPicks(rows))
        if (rows.length < 1000) return out
      }
    }),
    // 이미 정해진 줄(대표·AI)은 덮어쓰지 않는다 — 새 줄만 넣는다
    saveLineKinds: async (rows) => { must(await db.from('detail_line_kinds').upsert(rows.map((r) => ({ ...r, decided_by: 'ai' })), { onConflict: 'line_key', ignoreDuplicates: true }), 'line_kinds_save') },
    // 등록 뒤 보충이 '이미 했다'고 알아보는 지문(#1503 5-4): 규칙 지문은 빌드 때 보충 스크립트와 같은 식으로 계산해 묶음에 넣는다(vite.api.config.mjs). 없으면 적지 않는다(보충이 한 번 더 함).
    fillStamps: () => BUILT_FILL_STAMPS,
    // 복리후생 제안 기록(등록 뒤 판정이 남기던 것). 이미 있는 줄(대표가 고른 줄 포함)은 건드리지 않는다.
    saveSuggestions: async (id, rows) => {
      if (rows.length) must(await db.from('job_ai_suggestions').upsert(rows.map((r) => ({ job_id: id, value: true, ...r })), { onConflict: 'job_id,field,evidence', ignoreDuplicates: true }), 'suggestions_save')
    },
    backup: async (id, description) => {
      const had = must(await db.from('local_jobs_description_backup').select('job_id').eq('job_id', id).eq('reason', BACKUP_REASON).limit(1), 'backup_read')
      if (!had?.length) must(await db.from('local_jobs_description_backup').insert({ job_id: id, description, reason: BACKUP_REASON }), 'backup_write')
    },
    /** 위치 원본 쓰기 → 위치 판정 → 중복 판정: 위치 확인 서버(/api/location-hook run)와 같은 함수·같은 순서를 이 요청 안에서(등록 때 DB가 그 서버도 부르므로, 먼저 잡은 쪽이 쓴다).
     *  그 서버가 먼저 잡았으면 핀이 생길 때까지 잠깐 기다린다. 중복 판정은 공개 요청 전에 반드시 한 번 한다. 실패는 던지지 않는다 — 핀·중복 여부는 뒤의 검사표와 DB가 다시 본다. */
    settleLocation: async (id) => {
      try {
        const summary = await runLocationJob(db, request, id, false, goong, google)
        if (!summary.processed) {
          for (const ms of PIN_WAIT_MS) { if (pinKind(await locations(id), null)) break; await sleep(ms) }
        }
        await applyLocationVerdict(db, id)
      } catch { /* 아래 중복 판정은 그대로 한다 */ }
      try { await applyDuplicateVerdict(db, id) } catch { /* 중복 보류는 DB 트리거가 공개 때 다시 막는다 */ }
    },
    // 비로그인 공개 조회에 이 공고가 나오는가(#1503 4-5b) — 공개용 연결(앱과 같은 공개 열쇠·같은 표)로만 본다. 공개용 연결이 없으면 보지 않는다.
    ...(publicDb ? { listed: async (id) => (must(await publicDb.from('local_jobs').select('id').eq('id', id).limit(1), 'public_read') ?? []).length > 0 } : {}),
    readRow: async (id) => {
      const job = must(await db.from('local_jobs').select('*').eq('id', id).maybeSingle(), 'job_read')
      if (!job) return null
      const [rows, auto, miss] = await Promise.all([
        locations(id),
        db.from('map_r1_location_jobs').select('result').eq('job_id', id).maybeSingle(),
        db.from('map_r1_unlocated').select('reason').eq('job_id', id).maybeSingle(),
      ])
      fail(auto.error, 'location_state'); fail(miss.error, 'unlocated_read')
      return { ...job, addresses: rows.map((w) => w.raw_address), pin: pinKind(rows, auto.data?.result?.kind), unlocated_reason: miss.data?.reason ?? null,
        image_count: Array.isArray(job.images) ? job.images.length : 0, ocr_status: job.ocr_check?.status ?? null }
    },
    publish: async (id, p) => must(await db.rpc('job_intake_publish', { p_job: id, p }), 'job_intake_publish'),
  }
}

/** 받은 원문 1건 처리. 요청 하나가 엔진 하나를 쓴다(같은 원문을 AI에 두 번 묻지 않음 — 지점 여러 개·다시 판독). */
export async function receiveOne(db, job, { precheck, readAddress, times = {}, newOnly = false, baseUrl = '', readers, readPoster, download, finish, rules = BUILT_JUDGE_STAMP } = {}) {
  const engine = new IntakeEngine(intakeDeps({ precheck, readAddress, readers, readPoster, baseUrl }))
  return receiveJob(intakeDb(db), engine, job, { times, rules, ...(newOnly ? { newOnly } : {}), ...saveHooks(db, { baseUrl, download, finish }) })
}

/** 다시 볼 때가 된 보류 줄 하나를 같은 처리(같은 판독·위치 확인·저장·공개 시도)로 다시 확인한다 — 받은 글 처리와 엔진을 따로 쓴다(다른 글이다). 대상이 없으면 null. */
export async function retryOne(db, { precheck, readAddress, baseUrl = '', readers, readPoster, download, finish, accepts, company, rules = BUILT_JUDGE_STAMP } = {}) {
  const engine = new IntakeEngine(intakeDeps({ precheck, readAddress, readers, readPoster, baseUrl }))
  return retryHeld(intakeDb(db), engine, { rules, ...(accepts ? { accepts } : {}), ...(company != null ? { company } : {}), ...saveHooks(db, { baseUrl, download, finish }) })
}

/** 저장 전 준비(사진 복사·칸 완성)와 저장 뒤 공개 시도 — 받은 글과 보류함 다시 확인이 같이 쓴다.
 *  요청 하나 안에서 같은 사진 목록은 한 번만 복사한다(같은 글의 지점 공고는 사진이 같다 — 지점마다 다시 받아 올리지 않음). */
function saveHooks(db, { baseUrl, download, finish }) {
  const copies = new Map()
  const copyOnce = (branch) => {
    const key = JSON.stringify(branch.images ?? null)
    if (!copies.has(key)) {
      const probe = { images: branch.images }
      copies.set(key, storePostImages(db, probe, { baseUrl, ...(download ? { download } : {}) }).then((n) => (n ? { images: probe.images, image_url: probe.image_url, from: probe._images_from } : null), () => null))
    }
    return copies.get(key)
  }
  // 사진 복사 실패는 등록·보류를 막지 않는다(크롤러 입구와 같음). 돌려줌: 지금 사진 각각의 원래 값(판정 때 읽은 글자를 찾는 열쇠, 같은 순서).
  const copyImages = async (job) => {
    const before = Array.isArray(job.images) ? [...job.images] : []
    const copied = await copyOnce(job)
    if (!copied) return before
    job.images = [...copied.images]; job.image_url = copied.image_url
    return copied.from ?? []
  }
  return {
    // 보류할 때도 페이스북 사진을 우리 저장소로 옮긴다 — 페이스북 사진 주소는 곧 만료돼, 나중에 다시 확인할 때 사진(회사 이름·포스터 대조)이 없어지지 않게
    beforeHold: async (job) => { await copyImages(job) },
    // 원본 보관 전에도 같은 복사(대표 2026-12-17 ⑤) — 제외·수집 안 함 글의 사진 근거도 남는다. 같은 요청 안에서는 한 번만 받는다(copyOnce).
    beforeArchive: async (job) => { await copyImages(job) },
    beforeSave: async (branch) => {
      // 판정 때 읽어 둔 포스터 글자는 다시 읽지 않는다(사진을 우리 저장소로 옮겨도 원래 값으로 찾는다)
      const reads = branch._poster_reads && typeof branch._poster_reads === 'object' ? branch._poster_reads : {}
      const from = await copyImages(branch)
      if (!finish) return
      const imageUrls = posterUrls(branch.images, baseUrl)
      const known = new Map(imageUrls.map((url, i) => [url, typeof from[i] === 'string' ? reads[from[i]] : undefined]).filter(([, text]) => typeof text === 'string'))
      const parts = known.size ? { ...finish, readImage: (url) => (known.has(url) ? known.get(url) : finish.readImage(url)) } : finish
      // 칸 완성 실패도 등록을 막지 않는다 — 비공개로 저장되고 등록 뒤 처리가 이어받는다
      try { await completeBranch(branch, parts, { imageUrls }) } catch { branch._finish_failed = 'complete_error' }
    },
    ...(finish ? { afterSave: (branch, id) => publishSaved(id, branch, finish) } : {}),
  }
}

/** 저장 없는 시험 실행(#1503 3-5): 같은 판정을 끝까지 하되 원본 보관·보류함·등록 입구를 부르지 않는다. 답은 판정 종류·사유·걸린 시간뿐(원문·주소·회사 이름 없음).
 *  위치 확인은 평소 확인과 같아서 지도 조회 결과 저장·월 한도 차감은 그대로 일어난다. model = 판독 모델만 바꿔 같은 원문을 비교할 때. */
export async function tryOne(job, { precheck, readAddress, readers, readPoster, model } = {}) {
  const started = Date.now()
  const done = (kind, reason = '', more = {}) => ({ status: 'dry_run', kind, reason, ...more, ms: Date.now() - started })
  const ask = model ? (p, o = {}) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true, ...o, model }) : undefined
  const engine = new IntakeEngine(intakeDeps({ precheck, readAddress, readers, readPoster, ask }))
  const src = await engine.withPosterText(job)
  if (src.stop) return done(src.stop.kind, src.stop.reason)
  const contact = contactGate(src.job)  // 마감 지남(제외)·연락처 없음(검토 보류) — 받는 곳과 같은 순서로 먼저 본다
  if (!contact.ok) return done(contact.hold, contact.reason)
  const decided = await engine.decide(src.job)
  if (decided.kind !== 'register') return done(decided.kind, decided.reason)
  return done('register', '', { branches: decided.jobs.length, unfound: decided.unfound.length, deferred: decided.deferred.length,
    occupation: decided.jobs.filter((j) => j.occupation_code).length, work_days: decided.jobs.filter((j) => j.work_days).length })
}

/** 보관 원문 다시 판정(저장 없음, 대표 2026-12-17 「기존 원문으로 수정 전후 비교」). 대상은 원문 보관함(crawl-source)의 원래 글 줄이다 —
 *  공고 번호가 없는(등록되지 않은) 원문도 같은 줄로 다시 판정한다. 지점 공고 줄(branch_location 있음)은 원래 글이 아니라 대상이 아니다.
 *  replaySources: 대상 줄 목록(이름·원문 지문·이 글에서 나온 공고 번호·처음 받은 시각만 — 원문 글자 없음). 수집원 이름 또는 공고 번호로 고른다. */
export const REPLAY_LIMIT = 20
const jobIdsOf = (meta) => [...new Set((Array.isArray(meta?.history) ? meta.history : []).map((e) => Number(e?.job_id)).filter((n) => Number.isSafeInteger(n) && n > 0))]
const isOriginal = (row) => !String(row?.payload?.branch_location ?? '').trim()
/** 같은 원문인지 보는 지문. 글이 없는(사진만 있는) 줄은 본문 지문이 모두 같아 서로 다른 글이 하나로 합쳐졌다 — 보관한 사진 글자로 본다(사진 글자도 없으면 줄마다 다른 글). */
function sourceDigest(row) {
  if (String(row.payload?.source_text ?? '').trim()) return row.meta?.text_sha256 ?? null
  const read = Object.values(row.meta?.poster_reads ?? {}).filter((x) => typeof x === 'string' && x.trim()).join('\n')
  return read ? createHash('sha256').update(read).digest('hex') : null
}
const sourceEntry = (row) => ({ name: row.name, text_sha256: sourceDigest(row), job_ids: jobIdsOf(row.meta), first_at: row.meta?.first_at ?? null })
/** source 'facebook:2' = 그 수집원 원래 글을 이름 순으로 REPLAY_LIMIT개씩 나눈 둘째 묶음(21~40번째). 쪽 번호 없으면 첫 묶음. */
export async function replaySources(db, { source = '', jobIds = [] } = {}) {
  const must = (res, what) => { fail(res.error, what); return res.data }
  const [srcName, pageText] = String(source).split(':')
  const page = Math.max(1, Number(pageText) || 1)
  source = srcName
  const art = () => db.from('research_artifacts').select('name,payload,meta').eq('kind', SOURCE_KIND)
  const rows = []
  if (source) rows.push(...(must(await art().eq('payload->>source', source).order('name'), 'replay_list') ?? []))
  if (jobIds.length) {
    const jobs = must(await db.from('local_jobs').select('id,source_url').in('id', jobIds), 'replay_jobs') ?? []
    for (const j of jobs) {
      const url = String(j.source_url ?? '').trim()
      if (!url) continue
      const row = (must(await art().eq('name', await holdName({ source_url: url })).limit(1), 'replay_row') ?? [])[0]
      if (row) rows.push(row)
    }
  }
  const seen = new Set()
  const start = (page - 1) * REPLAY_LIMIT
  return rows.filter(isOriginal).filter((r) => !seen.has(r.name) && seen.add(r.name)).slice(start, start + REPLAY_LIMIT).map(sourceEntry)
}

/** 보관 원문 등록 대상(대표 2026-12-23): 원래 글 줄의 받은 묶음과 이 글에서 나온 공고 번호. 줄이 없거나 지점 공고 줄이면 null. */
export async function archivedSource(db, name) {
  const row = await intakeDb(db).artifactGet(SOURCE_KIND, name)
  return row?.payload && Object.keys(row.payload).length && isOriginal(row) ? { job: row.payload, job_ids: jobIdsOf(row.meta) } : null
}

/** 바깥 호출 세기: 이 판정 하나가 실제로 보낸 요청을 받는 곳(주소)별로 센다 — AI(Anthropic)·지도(Google·VietMap·Goong)·그 밖(DB·사진).
 *  검색 기록 재사용으로 부르지 않은 것은 세지 않는다(실제 호출만). 다시 판정은 수집기가 한 번에 하나씩 보낸다. */
const CALL_HOSTS = [['anthropic', 'api.anthropic.com'], ['google', 'places.googleapis.com'], ['google', 'maps.googleapis.com'], ['vietmap', 'maps.vietmap.vn'], ['goong', 'rsapi.goong.io']]
export async function countingCalls(run) {
  const calls = { anthropic: 0, google: 0, vietmap: 0, goong: 0, other: 0 }
  const real = globalThis.fetch
  globalThis.fetch = (input, init) => {
    let host = ''
    try { host = new URL(typeof input === 'string' ? input : input?.url ?? String(input)).host } catch { /* 주소 아님 */ }
    const kind = CALL_HOSTS.find(([, h]) => host === h)?.[0] ?? 'other'
    calls[kind] += 1
    return real(input, init)
  }
  try { return { value: await run(), calls } } finally { globalThis.fetch = real }
}

/** 무저장 검증용 DB(대표 2026-12-17 ⑤): 읽기는 그대로, 쓰기(insert·upsert·update·delete)는 보내지 않고 센다. RPC는 읽기 함수와
 *  지도 월 한도 예약(external_api_reserve)만 보낸다 — 실제 지도 호출이 나가므로 기존 비용·한도 보호(예약·월 한도 기록)는 운영과 똑같이 거친다(한도에 닿으면 지도를 부르지 않음).
 *  지도 검색 결과 저장(research_artifacts map-r1-query — 운영과 같은 열쇠)만은 보낸다: 막으면 같은 공단을 글마다 다시 물어
 *  Google 하루 한도를 다 쓰고 등록 때 또 묻는다(대표 2026-12-25, 재판정 62번 중 서로 다른 검색은 십여 개).
 *  그 밖의 RPC(등록·위치 쓰기 등)는 막고 센다. */
export const REPLAY_READ_RPCS = new Set(['location_memory_point', 'location_site_memory', 'external_api_reserve'])
export function readOnlyDb(db, blocked = { writes: 0, reserve: 0, rpc: [] }) {
  const done = () => { const b = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (ok) => ok({ data: null, error: null }) : () => b), apply: () => b }); return b }
  return {
    blocked,
    from: (table) => {
      const q = db.from(table)
      return new Proxy(q, { get(t, k) {
        const v = t[k]
        if (['insert', 'upsert', 'update', 'delete'].includes(k)) return (row, ...rest) => {
          if (k === 'upsert' && table === 'research_artifacts' && row?.kind === 'map-r1-query') return v.call(t, row, ...rest)
          blocked.writes++; return done()
        }
        return typeof v === 'function' ? v.bind(t) : v
      } })
    },
    rpc: (name, args) => {
      if (name === 'external_api_reserve') blocked.reserve++
      if (REPLAY_READ_RPCS.has(name)) return db.rpc(name, args)
      blocked.writes++; blocked.rpc.push(String(name).slice(0, 40))
      return Promise.resolve({ data: null, error: { message: 'blocked_in_replay' } })
    },
  }
}

/** 근무지 번호별 대조(⑤): 위치 확인이 처음 확정한 좌표(decide 결과 workplaces — 번호·좌표 사본)와 저장 직전 묶음(운영과 같은 buildPayload)이 보낼 좌표.
 *  번호마다: 그 번호를 가진 공고가 같은 좌표 하나를 근무지 줄 글자로 보내면 match, 좌표가 다르면 other_branch(다른 지점 좌표),
 *  확정했는데 어느 공고도 안 보내면 lost. 확정 좌표가 없는 근무지는 none. 공고가 확정에 없는 좌표를 보내면 unexpected. */
export function workplaceAudit(decided) {
  const initial = Array.isArray(decided?.workplaces) ? decided.workplaces : []
  const jobs = Array.isArray(decided?.jobs) ? decided.jobs : []
  const same = (a, b) => Number(a?.lat) === Number(b?.lat) && Number(a?.lng) === Number(b?.lng)
  const sentOf = (j) => buildPayload(j)._intake_points ?? []
  const targetOf = (j) => { const rows = (Array.isArray(j.work_locations) ? j.work_locations : []).map((w) => String(w?.raw_address ?? '').trim()).filter(Boolean); return rows.length ? rows[0] : String(j.location ?? '').trim() }
  const rows = initial.map((w) => {
    const holders = jobs.filter((j) => j._workplace?.id === w.id)
    const sent = holders.flatMap((j) => sentOf(j).map((p) => ({ p, target: targetOf(j) })))
    const status = !w.point ? (sent.length ? 'unexpected' : 'none')
      : sent.length !== 1 ? 'lost'
      : !same(sent[0].p, w.point) ? 'other_branch'
      : sent[0].p.address !== sent[0].target ? 'address_mismatch' : 'match'
    return { id: w.id, status, kind: w.point?.kind ?? null, source: w.point ? String(w.point.source ?? '').slice(0, 40) : null }
  })
  // 처음 확정 목록에 없는 번호로 좌표를 보내는 공고(있으면 안 됨)
  const known = new Set(initial.map((w) => w.id))
  for (const j of jobs) if (!known.has(j._workplace?.id) && sentOf(j).length) rows.push({ id: j._workplace?.id ?? null, status: 'unexpected', kind: null, source: null })
  return rows
}

/** 원문 보관 줄 하나를 지금 판정 코드(decide)로 다시 판정하고, 그 글에서 나온 저장된 공고(수정 전·실제 공개 여부)와 나란히 돌려준다.
 *  원본 보관·보류함·등록·공고 고치기를 하지 않는다(위치 확인의 검색 기록 재사용·월 한도 기록은 저장 없는 시험 실행 tryOne과 같다).
 *  답에는 원문 글자가 없다 — 제목·회사·근무지·직업코드·핀 여부·실제 호출 수만. 'register'는 등록 가능 판정일 뿐 공개가 아니다(공개는 저장 뒤 검사표·DB 공개 규정). */
/** 다시 판정의 판정 근거(대표 2026-12-17 ⑤ 원인 확인): 보류함 제외 기록과 같은 값(단계·사유 코드·따르지 않은 지도 후보) + AI가 읽은 회사·주소·근무지 이름.
 *  원문 글자·연락처는 싣지 않는다(읽은 이름·주소만). */
export function replayCheck(decided) {
  const job = decided.job ?? {}
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.slice(0, 160)).slice(0, 8)
  // 원인 확인용(대표 2026-12-21 #1681 3단계): 따르지 않은 Google 장소(이름·주소·좌표)와 AI 직업분류 답(코드·근거 구절·직무). 원문 글자·전화번호는 넣지 않는다 —
  // 근거·직무는 원문에서 그대로 옮긴 짧은 구절이라 6자리 이상 숫자는 가린다. 보류함·원본 이력 기록(locationRecord)은 바꾸지 않는다(다시 판정 답에만).
  const trace = decided.verdict?.trace && typeof decided.verdict.trace === 'object' ? decided.verdict.trace : {}
  const place = trace.google_place && typeof trace.google_place === 'object' ? trace.google_place : null
  const masked = (v, cut) => String(v ?? '').replace(/\d[\d .\-]{4,}\d/g, '(숫자 가림)').slice(0, cut)
  const roles = (Array.isArray(job.occupation_roles) ? job.occupation_roles : []).filter((r) => r && typeof r === 'object').slice(0, 8)
    .map((r) => ({ code: String(r.code ?? '').slice(0, 8), role: masked(r.role, 80) }))
  // AI가 처음 준 답 그대로(묶음·코드·직무만, 부른 순서) — 코드가 비었을 때 AI의 '없음'인지 코드가 버린 것인지 가른다(2026-12-24 #8278)
  const answers = (Array.isArray(job._reads?.occupation?.initial) ? job._reads.occupation.initial : []).slice(0, 6)
    .map((a) => masked(JSON.stringify({ group: a?.group, other_group: a?.other_group, code: a?.code, roles: (Array.isArray(a?.roles) ? a.roles : []).map((r) => [r?.group ?? r?.code ?? null, r?.role]) }), 1200))
  const occupation = job.occupation_code || job.occupation_evidence || roles.length
    ? { occupation: { code: String(job.occupation_code ?? '').slice(0, 8), evidence: masked(job.occupation_evidence, 120), roles, ...(answers.length ? { answers } : {}) } } : {}
  return { ...locationRecord(String(decided.reason ?? ''), decided.verdict ?? {}, job), company: String(job.company ?? '').slice(0, 120),
    addresses: list(job._ai_addresses), workplace: String(job._workplace_name ?? '').slice(0, 120),
    ...(place ? { google_place: { name: masked(place.name, 120), address: masked(place.address, 160),
      ...(Number.isFinite(place.lat) && Number.isFinite(place.lng) ? { lat: place.lat, lng: place.lng } : {}) } } : {}), ...occupation }
}

/** 다시 판정의 단계별 결과(대표 2026-12-22 #1681 2단계 「연락처·중복·공개 가능 단계 무저장 검증」) — 받는 곳(receiveJob·registerNew)과 같은 함수·같은 차례:
 *  ① 기존 공고(findKnown과 같은 knownJob — 같은 원본 글 + 같은 지점이면 새 등록이 아니라 기존 공고 보완 refreshKnown) ② 연락처 사전 검사(coreHoldReason)
 *  ③ 판정 뒤 지점 공고마다 기존 공고 대조(입구 ingest_job의 같은 공고 판정 전에 받는 곳이 보는 것) ④ 공개 판정(DB 중복 판정·공개 규정·job_intake_publish)은
 *  저장된 줄에서 도는 쓰기 경로라 운영에서 부르지 않는다 — 합성 공고로 격리 DB에서만 검증한다(supabase/tests/intake_dryrun_gates.pglite.test.mjs).
 *  db는 읽기 전용(readOnlyDb)이어야 한다: 기존 공고 조회는 select만. 답은 사유 코드·공고 번호뿐(원문·전화번호·담당자 없음). */
export const PUBLISH_NOT_RUN = 'write_path_isolated_only'
async function existingOf(db, job) {
  try {
    const row = await knownJob(intakeDb(db), job)
    return row ? { status: 'existing', job_id: row.id } : { status: 'new' }
  } catch (e) {
    if (e instanceof LookupError) return { status: 'lookup_failed', reason: 'existing_lookup_failed' }
    throw e
  }
}
export function contactGate(job) {
  const core = coreHoldReason(job)
  return core ? { ok: false, reason: core.split(':')[0], hold: core.startsWith('deadline_expired') ? 'rejected' : 'review' } : { ok: true, reason: 'ok' }
}
async function branchGates(db, decided) {
  if (decided.kind !== 'register') return []
  const out = []
  for (const j of decided.jobs.map(segmentIdentity)) out.push({ workplace: j._workplace?.id ?? null, existing: await existingOf(db, j) })
  return out
}

/** 등록 판정의 지점별 위치 결과 — 공고 줄(핀·근무지 번호), 번호별 좌표 대조, 못 찾은 지점, 보류한 지점(사유 · 주소). */
function placesOf(decided) {
  const audit = workplaceAudit(decided)
  const after = decided.jobs.map((j) => {
    const w = audit.find((a) => a.id === j._workplace?.id) ?? { id: j._workplace?.id ?? null, status: 'none', kind: null, source: null }
    return { title: j.title, company: j.company, location: j.location, occupation_code: j.occupation_code ?? null, pin: w.status === 'match', workplace: w }
  })
  // 처음 확정 좌표 수·저장 전달 좌표 수(번호별 대조)를 답에 그대로 — 공고 줄에 안 잡힌 번호(유실)도 여기 들어 있다
  const workplaces = { confirmed: audit.filter((a) => a.kind).length, delivered: audit.filter((a) => a.status === 'match' || a.status === 'address_mismatch' || a.status === 'other_branch').length,
    statuses: audit.reduce((m, a) => ({ ...m, [a.status]: (m[a.status] ?? 0) + 1 }), {}) }
  return { after, workplaces, unfound: decided.unfound, deferred: decided.deferred.map((d) => `${d.reason} · ${d.address.slice(0, 160)}`) }
}

export async function replayOne(db, name, { precheck, readAddress, readers, readPoster } = {}) {
  const must = (res, what) => { fail(res.error, what); return res.data }
  const started = Date.now()
  const done = (kind, more = {}) => ({ status: 'dry_run', kind, name, ...more, ms: Date.now() - started })
  const row = await intakeDb(db).artifactGet(SOURCE_KIND, name)
  if (!row?.payload || !Object.keys(row.payload).length) return done('no_source', { reason: 'no_archived_source' })
  if (!isOriginal(row)) return done('no_source', { reason: 'branch_row' })
  const url = String(row.payload.source_url ?? '').trim(), ids = jobIdsOf(row.meta)
  const cols = 'id,title,company,location,occupation_code,active,admin_hidden,job_work_locations(raw_address,point_kind,location_verified,lat)'
  const saved = new Map()
  for (const j of [...(url ? must(await db.from('local_jobs').select(cols).eq('source_url', url), 'replay_saved') ?? [] : []),
    ...(ids.length ? must(await db.from('local_jobs').select(cols).in('id', ids), 'replay_saved_ids') ?? [] : [])]) saved.set(j.id, j)
  const before = [...saved.values()].sort((a, b) => a.id - b.id).map((j) => ({ id: j.id, title: j.title, company: j.company, location: j.location,
    occupation_code: j.occupation_code ?? null, public: j.active === true && j.admin_hidden !== true, pin: pinKind(j.job_work_locations) }))
  // 단계 ①②(받는 곳과 같은 차례). 연락처 사전 검사에서 막히면 받는 곳처럼 AI·지도를 부르지 않는다(판정 종류는 보류함 상태 이름 그대로).
  // 사진 주소는 만료된다 — 판정 때 읽어 보관한 포스터 글자(keepPosterReads)가 있으면 그 글자로 다시 판정한다(같은 원문, 사진을 다시 읽지 않음).
  const kept = row.meta?.poster_reads && typeof row.meta.poster_reads === 'object' ? row.meta.poster_reads : {}
  const deps = intakeDeps({ precheck, readAddress, readers, readPoster })
  const engine = new IntakeEngine({ ...deps, readPoster: async (url) => (typeof kept[String(url).slice(0, 300)] === 'string' ? kept[String(url).slice(0, 300)] : deps.readPoster(url)) })
  const gates = { existing: await existingOf(db, row.payload), contact: null, publish: { status: 'not_run', reason: PUBLISH_NOT_RUN } }
  const src = await engine.withPosterText(row.payload)   // 사진만 있는 글은 받는 곳처럼 사진 글자를 먼저 읽는다
  if (src.stop) return done(src.stop.kind, { reason: src.stop.reason, before, gates })
  gates.contact = contactGate(src.job)
  if (!gates.contact.ok) return done(gates.contact.hold, { reason: gates.contact.reason, before, gates })
  const { value: decided, calls } = await countingCalls(() => engine.decide(src.job))
  gates.branches = await branchGates(db, decided)
  // 판정 불일치(대표 2026-12-21): 같은 원문으로 저장된 공고의 직업 대분류와 이번 판정의 대분류가 다르면 등록 가능으로 세지 않고 불일치로 적는다
  //  (받는 곳의 보류 줄 다시 확인과 같은 기준 — intakeEngine occupation). 저장된 공고가 없거나 어느 쪽이든 코드가 없으면 비교하지 않는다.
  const group = (c) => (/^\d/.test(String(c ?? '').trim()) ? String(c).trim().charAt(0) : '')
  const savedCodes = before.map((b) => b.occupation_code).filter((c) => group(c))
  const newCodes = (decided.kind === 'register' ? decided.jobs.map((j) => j.occupation_code) : [decided.job?.occupation_code]).filter((c) => group(c))
  // 지점별 위치 결과(핀·못 찾은 지점·보류한 지점)는 등록 판정이면 직업분류 불일치로 멈춰도 같이 답한다 — 위치 확인 결과가 가려지지 않게(대표 2026-12-23 ADTEK 재검증)
  const places = decided.kind === 'register' ? placesOf(decided) : {}
  if (savedCodes.length && newCodes.length && newCodes.some((c) => !savedCodes.some((b) => group(b) === group(c)))) {
    const job = decided.kind === 'register' ? decided.jobs[0] : decided.job
    return done('review', { reason: 'occupation_inconsistent', occupation_mismatch: { before: [...new Set(savedCodes)], after: [...new Set(newCodes)] }, before, ...places, calls, gates,
      check: replayCheck({ verdict: decided.verdict, job, reason: decided.reason }) })
  }
  if (decided.kind !== 'register') return done(decided.kind, { reason: decided.reason, before, calls, gates, check: replayCheck(decided) })
  // 등록 판정도 읽은 회사·주소를 같이 보인다(대표 2026-12-17 ⑤ — 원문 주소가 있는데 지역만 위치가 된 글·지점이 빠진 글의 원인 확인)
  return done('register', { before, ...places, gates, calls, check: replayCheck({ verdict: decided.verdict, job: decided.jobs[0] }), ...(decided.parts ? { parts: decided.parts } : {}) })
}
