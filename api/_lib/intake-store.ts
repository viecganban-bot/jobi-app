// 크롤링 받는 곳의 보관·보류·같은 공고 판정(작업 그룹 #1503 4단계) — 크롤러 입구(crawler/ingest_gateway.py)의 같은 부분을 그대로 옮긴 것이다.
// 새 장치가 아니다: 같은 비공개 표(research_artifacts)의 같은 줄 이름·같은 모양으로 쓴다 — 보류함(location-hold)·수집 원본(crawl-source)을
// 파이썬 입구와 이 모듈이 함께 읽고 쓸 수 있어야 수집원별 전환 동안 옛 길과 새 길이 같은 줄을 본다(같은 공고를 두 번 보류·등록하지 않게).
// 파이썬과 결과가 같은지는 api/_intake-store.test.ts의 대조값(파이썬 함수 출력)으로 확인한다. DB는 좁은 통로(IntakeDb)로만 부른다.
import criteria from '../../policy/job-criteria.json' with { type: 'json' }
import { LOCATION_UNFOUND_REASONS, REVIEW_REASONS, saveBranches, type IntakeEngine, type IntakeJob, type Verdict } from '../../src/lib/intakeEngine.ts'
import { buildDescriptionFromSources, UNSPECIFIED_DUTIES_NOTICE } from '../../src/lib/jobDescriptionBuild.ts'
import { keepSourceTag, stripSourceTags } from '../../src/lib/sourceTag.ts'
import { hasNoText } from '../../src/lib/posterSource.ts'
import { askedHash } from '../../scripts/ocr/fill-scope.mjs'

export const HOLD_KIND = 'location-hold'
export const SOURCE_KIND = 'crawl-source'
export const NO_CONTACT_REASON = 'no_contact'
export const EXISTING_REASON = 'existing_job'
const REVIEW_RECHECK_DAYS = 1
const UNFOUND_RECHECK_DAYS = 7
const SOURCE_HISTORY_LIMIT = 50
const EVENT_KEYS = ['stage', 'route', 'outcome', 'reason', 'job_id', 'hidden', 'text_sha256']

/** 원본 보관 줄(crawl-source)에 남기는 그 글의 판정 결과: 내용 지문·수집 규칙 판·결과·만든 공고 번호. */
export type Judged = { key: string; rules: string | null; at: string; status: string; reason?: string; job_ids?: number[] }
export type ArtifactRow = { payload: Record<string, unknown>; meta: Record<string, unknown> }
export type ExistingRow = Record<string, unknown> & { id: number }
/** DB 통로 — 실제 연결(api/_lib)과 시험의 가짜가 같은 모양을 구현한다. 실패는 예외로. */
export type IntakeDb = {
  artifactGet(kind: string, name: string): Promise<ArtifactRow | null>
  /** 같은 (kind, name) 줄이 있으면 아무것도 하지 않는다(덮어쓰지 않음). */
  artifactInsertIfAbsent(kind: string, name: string, payload: Record<string, unknown>, meta: Record<string, unknown>): Promise<void>
  /** meta를 바꾼다. payload를 주면 그 값으로 원문 칸도 바꾼다(부르는 쪽이 기존 칸을 지우지 않고 빈 칸만 채운 묶음을 준다). */
  artifactSetMeta(kind: string, name: string, meta: Record<string, unknown>, payload?: Record<string, unknown>): Promise<void>
  /** 다시 볼 때가 된 줄(meta.status가 statuses 중 하나, meta.next_at < before)을 오래된 것부터. reason을 주면 meta.reason도 같은 줄만, offset = 앞에서 건너뛸 줄 수. */
  artifactsDue(kind: string, statuses: string[], before: string, limit: number, opt?: { reason?: string; offset?: number }): Promise<(ArtifactRow & { name: string })[]>
  /** meta.next_at이 아직 nextAt 그대로인 줄만 meta를 바꾼다 — 바꿨으면 true(같은 줄을 두 요청이 함께 다시 확인하지 않게). */
  artifactClaim(kind: string, name: string, nextAt: string, meta: Record<string, unknown>): Promise<boolean>
  /** 글 내용(contentKey)이 같은 원본 줄의 지난 판정(meta.judged) 가운데 가장 최근 것. 없으면 null. */
  judgedByContent(key: string): Promise<Judged | null>
  /** 등록 입구 public.ingest_job — 공고 번호를 돌려준다. */
  ingest(payload: Record<string, unknown>): Promise<number>
  /** 수집원 하나의 기존 공고 줄("[source:<site>]" 표시 + 그 사이트 주소로 시작하는 줄) — 같은 공고 판정에 쓰는 칸만(id·title·company·location·source_url).
   *  글 한 건마다 부르므로 본문(description)은 싣지 않는다(크롤러 입구는 실행 한 번에 한 번만 읽었다). 한 번에 받는 줄 수 상한(1000)에 잘리지 않게 끝까지 나눠 읽는다. 실패는 예외로. */
  existingRows(source: string, origin: string | null): Promise<ExistingRow[]>
  /** 찾은 그 공고 한 줄의 보완용 칸(본문·마감·급여·공개 상태·직업코드 포함). 없으면 null. */
  existingRow(id: number): Promise<ExistingRow | null>
  /** 그 공고를 관리자 숨김·비공개로 둔다(판정 칸 쓰기 입구 job_judgment_write) — 종결 줄 복구로 등록된 공고만(대표가 지정한 한 줄, Lee 2026-11-30). */
  hide(id: number): Promise<void>
}

export class StoreError extends Error {
  readonly code: 'hold_store_failed' | 'source_store_failed'
  readonly origin: unknown
  constructor(code: 'hold_store_failed' | 'source_store_failed', origin?: unknown) { super(code); this.code = code; this.origin = origin }
}

const str = (v: unknown) => (v == null ? '' : String(v))
const message = (e: unknown) => (e instanceof Error ? e.message : str(e))
const now = () => new Date().toISOString()
const after = (days: number) => new Date(Date.now() + days * 86400000).toISOString()
/** 보류 줄(held)을 다시 보는 간격 — 글 한 건을 받을 때마다 한 줄씩 다시 확인하므로, 같은 줄을 같은 수집 실행 안에서 거듭 묻지 않게 한다(처음 보류할 때와 다시 확인한 뒤 모두). */
export const HOLD_RETRY_GAP_MINUTES = 30
const afterMinutes = (m: number) => new Date(Date.now() + m * 60000).toISOString()

// ── 기록용 경로 이름·입구에 보낼 묶음 ─────────────────────────────────────────────────────────────
const CHANNELS: [string, string][] = [['topcv', 'crawler_topcv'], ['facebook', 'crawler_facebook'], ['muaban', 'crawler_muaban'], ['chotot', 'crawler_chotot'], ['chợ tốt', 'crawler_chotot']]
export function channelFor(source: unknown): string {
  const text = str(source).toLowerCase()
  return CHANNELS.find(([key]) => text.includes(key))?.[1] ?? 'crawler_other'
}

/** 이 수집원의 새 공고를 받는 곳이 처리하는가 — 베트남 수집원은 모두 받는 곳(#1503 8단계, 전환 스위치 파일은 모두 전환해 지움, 파이썬 ingest_gateway.uses_intake와 같다).
 *  한국 일자리는 베트남 공고 흐름(local_jobs·받는 곳)에 섞지 않는다(「한국 일자리 모듈 분리 규칙」) — 이름에 facebook이 들어 있어도 받지 않는다. */
export const usesIntake = (source: unknown): boolean => !str(source).toLowerCase().startsWith('korea')

const publicFields = (job: IntakeJob, keep: (k: string) => boolean = () => false) =>
  Object.fromEntries(Object.entries(job).filter(([k]) => !k.startsWith('_') || keep(k)))

/** 입구 묶음에 실리는 밑줄 칸 — 원본 기록(job_ingest_raw.submitted) 전용이고 공고 칸이 아니다(입구는 local_jobs 칸만 받음): 확인한 좌표·AI에 물은 입력 지문. */
export const RAW_ONLY_FIELDS = ['_intake_points', '_ai_reads', '_poster_source'] as const

/** 이 공고의 근무지 확정 좌표(근무지 번호로 묶인 것)를 저장할 근무지 줄 글자에 맞춰 돌려준다. 좌표가 없거나 근무지 줄이 여럿이면 null. */
export function intakePoint(job: IntakeJob): Record<string, unknown> | null {
  const wp = job._workplace as { id?: unknown; point?: unknown } | null | undefined
  const point = wp && typeof wp.point === 'object' && wp.point ? wp.point as Record<string, unknown> : null
  if (!point) return null
  const rows = (Array.isArray(job.work_locations) ? job.work_locations : []).filter((w) => w && typeof w === 'object' && String(w.raw_address ?? '').trim())
  if (rows.length > 1) return null
  const address = rows.length ? String(rows[0]!.raw_address).trim() : String(job.location ?? '').trim()
  return address ? { ...point, address } : null
}

/** 한 글 여러 고용주(대표 2026-12-17 ③)의 업체 공고 원본 식별자: 둘째 업체부터 원문 글 주소 뒤에 업체 순번(#e2…)을 붙인다 — 같은 공단 글자의 서로 다른 업체가
 *  저장 때 같은 공고 판정(원문 글 주소 + 지점 주소, DB find_existing)에 걸려 한 업체가 빠지지 않게. 첫 업체는 원래 주소 그대로(예전에 저장된 공고와 이어짐).
 *  원문 글 주소는 DB 안에서만 쓴다(화면 노출 금지 규정 그대로). */
export function segmentIdentity(job: IntakeJob): IntakeJob {
  const n = Number(job._segment ?? 1), url = String(job.source_url ?? '').trim()
  return n > 1 && url && !url.includes('#e') ? { ...job, source_url: `${url}#e${n}` } : job
}

/** 입구에 보낼 원문 묶음. 밑줄(_)로 시작하는 내부 칸은 보내지 않는다. jobId를 주면 '다시 수집', updateFields를 주면 그 칸만 고친다. */
export function buildPayload(job: IntakeJob, opt: { jobId?: number; updateFields?: string[] } = {}): Record<string, unknown> {
  const payload: Record<string, unknown> = publicFields(job)
  payload.channel = channelFor(payload.source)
  // DB 원본 submitted 전용. 새 공고에는 그 공고의 근무지(번호로 묶인 확정 좌표, intakeEngine workplacesOf)만 보낸다(대표 2026-12-17 ①).
  //  주소 글자를 맞춰 보지 않는다 — 좌표의 주소를 저장할 근무지 줄 글자로 맞춰 보내 저장 뒤 위치 쓰기(bindIntakePoints)가 그 줄에 그대로 잇는다.
  //  근무지 줄이 여럿인 공고(기존 다중 근무지 모양)는 한 좌표를 여러 줄에 나눠 줄 수 없어 보내지 않는다(저장 뒤 위치 쓰기가 줄마다 찾음).
  const point = intakePoint(job)
  if (opt.jobId == null && point) payload._intake_points = [point]
  // 받는 곳이 AI에 물었지만 값이 없었던 읽기의 입력 지문(엔진 job._ai_asked) — 저장 뒤 보충(occupation-fill·detail-fill)이 같은 입력이면 다시 묻지 않는다(fill-scope intakeAskedSql).
  if (opt.jobId == null && job._ai_asked && typeof job._ai_asked === 'object') {
    const reads = Object.fromEntries(Object.entries(job._ai_asked as Record<string, unknown>).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, askedHash(v as string)]))
    if (Object.keys(reads).length) payload._ai_reads = reads
  }
  // 사진 판독에서 온 값의 출처(대표 2026-12-23): text = 원문 전체가 사진 글자일 때 그 원문의 지문, fields = 사진에만 있던 칸.
  //  등록 뒤 포스터 대조(scripts/ocr/ocr-check.mjs)가 이 기록을 보고 원문을 근거로 치지 않고 새 판독과 맞춰 본다(fill-scope posterSourceSql).
  const fields = Array.isArray(job._poster_fields) ? job._poster_fields : []
  if (opt.jobId == null && (job._source_from_poster === true || fields.length)) {
    payload._poster_source = { ...(job._source_from_poster === true ? { text: askedHash(str(job.source_text)) } : {}), ...(fields.length ? { fields } : {}) }
  }
  if (opt.jobId != null) { payload.job_id = Number(opt.jobId); payload.refresh = true }
  if (opt.updateFields) payload.update_fields = [...opt.updateFields]
  return payload
}

// ── 새 공고 한 줄 저장(+ 저장 전 준비·저장 뒤 공개 시도) ─────────────────────────────────────────
export type Published = { published: boolean; reason?: string; [more: string]: unknown }
/** beforeSave = 저장 직전 준비(사진 복사·칸 완성 — 실패해도 등록을 막지 않는 일). afterSave = 저장 뒤 검사·공개 시도(#1503 5-1) — 결과는 등록 결과를 뒤집지 않는다.
 *  beforeHold = 다시 확인할 보류 줄(held·review·unfound)에 넣기 직전 준비(페이스북 사진 복사 — 만료되는 주소라 다시 확인 때 사진이 없어지지 않게). 실패해도 보류를 막지 않는다. */
export type SaveHooks = { beforeSave?: (job: IntakeJob) => Promise<void>; afterSave?: (job: IntakeJob, id: number) => Promise<Published>; beforeHold?: (job: IntakeJob) => Promise<void>
  /** 원본 보관 직전 준비(대표 2026-12-17 ⑤: 페이스북 사진을 우리 저장소로 — 판정 결과와 관계없이 원본 근거가 만료되지 않게). 실패해도 보관·판정을 막지 않는다. */
  beforeArchive?: (job: IntakeJob) => Promise<void> }

/** 등록 입구로 새 공고를 저장하고, 공개 시도 결과를 job._published에 남긴다(밑줄 칸이라 입구·보류함에 가지 않는다).
 *  공개 시도가 실패하거나 오류여도 공고는 비공개로 저장돼 있고 기존 처리(등록 뒤 검사)가 이어받는다. */
async function saveNew(db: IntakeDb, job: IntakeJob, hooks: SaveHooks): Promise<number> {
  if (hooks.beforeSave) await hooks.beforeSave(job)
  const id = await db.ingest(buildPayload(job))
  job._saved_at = now()
  if (hooks.afterSave) {
    try { job._published = await hooks.afterSave(job, id) } catch (e) { job._published = { published: false, reason: `publish_error: ${e instanceof Error ? e.name : typeof e}`.slice(0, 80) } }
    if ((job._published as Published).published) job._published_at = now()
    if ((job._published as Published).listed === true) job._listed_at = now()
  }
  return id
}

// ── 원본 식별자·줄 이름 ──────────────────────────────────────────────────────────────────────────
/** 원문 글 식별자 — 글 번호가 주소 경로(….html)에 있을 때만 검색 꼬리표(?…)를 뺀다. */
export function canonicalSourceUrl(url: unknown): string | null {
  if (!url) return (url as null) ?? null
  const m = /^([^?#]*)([?#].*)?$/s.exec(str(url))!
  return m[1]!.endsWith('.html') ? m[1]! : str(url)
}

const SITE_ORIGINS: Record<string, string> = { vieclam24h: 'https://vieclam24h.vn/', vietnamworks: 'https://www.vietnamworks.com/' }
export function sourceOrigin(source: string, url?: unknown): string | null {
  if (source in SITE_ORIGINS) return SITE_ORIGINS[source]!
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)/i.exec(str(url))
  return m ? `${m[1]!.toLowerCase()}://${m[2]}/` : null
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
/** 파이썬 json.dumps(list, ensure_ascii=False, default=str)와 같은 글자(구분은 ", ") — 주소 없는 글의 줄 이름이 옛 길과 같아야 한다. */
const pyDumps = (list: unknown[]) => '[' + list.map((v) => JSON.stringify(v === undefined ? null : typeof v === 'object' && v !== null ? str(v) : v)).join(', ') + ']'

/** 보류함·원본 보관의 줄 이름: 원문 주소(+지점). 같은 원문의 지점별 공고는 지점마다 한 줄 — 원문 주소가 없는 글(Facebook 등)도 지점을 붙인다
 *  (2026-12-16 감사 F1: 주소 없는 글은 지점이 빠져 두 지점 보류가 한 줄로 합쳐졌다). 지점이 없는 줄의 이름은 예전 그대로다. */
export function holdName(job: IntakeJob): Promise<string> {
  const branch = str(job.branch_location), tail = branch ? `|${branch}` : ''
  // 글도 주소도 없는 글(사진만)은 사진 값으로 가른다 — 아니면 서로 다른 포스터가 한 줄로 합쳐진다
  const photos = hasNoText(job) && Array.isArray(job.images) ? job.images : []
  return sha256(job.source_url ? str(job.source_url) + tail : pyDumps([job.source, job.source_id, job.title, job.company, job.source_text, ...photos]) + tail)
}
export const textHash = (job: IntakeJob) => sha256(str(job.source_text))

// ── 핵심 정보 사전 검사(마감·연락처) — policy/job-criteria.json 한 곳, crawler/job_criteria.py와 같은 식 ─────────────
const EMAIL_RE = new RegExp(criteria.contact.email_regex, 'i')
const digits = (v: unknown) => str(v).replace(/\D/g, '')
export const todayVn = (at: Date = new Date()) => new Date(at.getTime() + criteria.deadline.utc_offset_hours * 3600000).toISOString().slice(0, 10)
export function deadlinePassed(deadline: unknown, today: string = todayVn()): boolean {
  const text = str(deadline).trim().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && text < today
}
export const hasContact = (job: IntakeJob) =>
  [job.employer_phone, job.contact_zalo, job.zalo].some((v) => digits(v).length >= criteria.contact.min_digits)
  || [job.description, job.source_text].some((t) => EMAIL_RE.test(str(t)))
/** 마감이 분명히 지남 → 'deadline_expired: 날짜', 공개 기준 연락처 없음 → 'no_contact', 통과면 null. */
export function coreHoldReason(job: IntakeJob, today?: string): string | null {
  const deadline = str(job.application_deadline).slice(0, 10)
  if (deadlinePassed(deadline, today)) return `deadline_expired: ${deadline}`
  return hasContact(job) ? null : NO_CONTACT_REASON
}

// ── 보류함 ──────────────────────────────────────────────────────────────────────────────────────
// 보류 줄에 남기는 판독 표지: 회사 이름 출처·직업분류 판독기 판(다시 확인 때 같은 판으로 읽은 코드만 다시 씀)·AI 직무 이름 제목 여부.
const HOLD_MARKS = new Set(['_company_from_text', '_occupation_v', '_title_from_ai', '_source_from_poster'])
const stored = (job: IntakeJob) => publicFields(job, (k) => HOLD_MARKS.has(k))

/** 판단 보류 줄을 다시 볼 때: 사람이 정할 사유(위치·직업분류 — REVIEW_REASONS)는 자동 재검색이 없어 차례를 잡지 않는다(다시 볼 줄의 자리를 막지 않게). 연락처 미기재는 하루 뒤. */
const reviewNext = (reason: string) => (REVIEW_REASONS.has(reason) ? '2999-01-01T00:00:00.000Z' : after(REVIEW_RECHECK_DAYS))
/** 확인 못 한 새 공고를 보류함에 넣는다(비공개, 지우지 않음, 같은 공고는 한 줄 — 이미 있으면 상태·횟수를 덮어쓰지 않는다).
 *  held = HOLD_RETRY_GAP_MINUTES 뒤(같은 요청·같은 수집 실행이 방금 보류한 줄을 곧바로 다시 묻지 않는다) / review = 연락처 미기재는 하루 뒤·사람 확인은 자동으로 다시 보지 않음 / 그 밖(unfound·rejected) = 7일 뒤 값. 보관 실패는 StoreError — 글을 처리 완료로 세지 않는다. */
export async function holdJob(db: IntakeDb, job: IntakeJob, reason: string, status = 'held', record?: Record<string, unknown>): Promise<void> {
  if (job.admin_hidden === true) {
    await archiveSource(db, job, { stage: 'hold', outcome: 'not_held_hidden', status, reason })
    return
  }
  const meta: Record<string, unknown> = { status, reason, held_at: now(), attempts: 0,
    next_at: status === 'held' ? afterMinutes(HOLD_RETRY_GAP_MINUTES) : status === 'review' ? reviewNext(reason) : after(UNFOUND_RECHECK_DAYS) }
  if (record) meta.location_check = record
  try {
    await db.artifactInsertIfAbsent(HOLD_KIND, await holdName(job), stored(job), meta)
  } catch (e) {
    throw new StoreError('hold_store_failed', e)
  }
}

// ── 수집 원본 보관(처리 이력) ────────────────────────────────────────────────────────────────────
type Version = { sha256?: unknown; at?: unknown; source_text?: unknown }
function versions(meta: Record<string, unknown>): Version[] {
  if (Array.isArray(meta.versions)) return [...(meta.versions as Version[])]
  const out: Version[] = meta.text_sha256 ? [{ sha256: meta.text_sha256, at: meta.first_at }] : []
  for (const e of (Array.isArray(meta.history) ? meta.history : []) as Record<string, unknown>[]) {
    if (e.source_text && out.every((v) => v.sha256 !== e.text_sha256)) out.push({ sha256: e.text_sha256, at: e.at, source_text: e.source_text })
  }
  return out
}
function foldEvent(history: Record<string, unknown>[], entry: Record<string, unknown>): Record<string, unknown>[] {
  const list = history.map((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'source_text')))
  const last = list[list.length - 1]
  if (last && EVENT_KEYS.every((k) => (last[k] ?? null) === (entry[k] ?? null))) {
    last.count = Number(last.count || 1) + 1
    last.last_at = entry.at
    return list
  }
  list.push(entry)
  return list.length <= SOURCE_HISTORY_LIMIT ? list : [list[0]!, ...list.slice(-(SOURCE_HISTORY_LIMIT - 1))]
}

// 원본 줄이 어느 글·어느 수집원의 것인지 알아보는 칸 — 예전에 이 칸 없이 보관된 줄(Facebook 미리보기 등)은 다시 받을 때 빈 칸만 채운다(있는 값은 덮지 않음).
const IDENTITY_KEYS = ['source', 'source_id', 'source_url', 'branch_location', 'title', 'company']
const blankValue = (v: unknown) => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)

/** 원본 1건을 보관하고 처리 이력 한 줄(event)을 더한다. 줄 이름을 돌려준다. 처음 본 원본은 payload에 그대로(덮어쓰지 않음 — 식별 칸이 비어 있으면 그 칸만 채움),
 *  다시 받은 원문 글자가 어느 판과도 다르면 versions에 한 번만 더한다. 같은 사건 반복은 이력 한 줄로 접는다.
 *  이력 줄에는 수집원(source)을, 지점 공고의 줄에는 원래 글의 줄 이름(source_name)을 같이 적어 지점·다시 확인 결과를 원래 글과 이어 볼 수 있게 한다. */
export async function archiveSource(db: IntakeDb, job: IntakeJob, event: Record<string, unknown>): Promise<string> {
  const name = await holdName(job), digest = await textHash(job)
  const link: Record<string, unknown> = { source: str(job.source) || null, ...(str(job.branch_location) ? { source_name: await holdName({ ...job, branch_location: null }) } : {}) }
  const entry: Record<string, unknown> = { at: now(), text_sha256: digest, ...Object.fromEntries(Object.entries({ ...link, ...event }).filter(([, v]) => v != null && v !== '')) }
  try {
    const row = await db.artifactGet(SOURCE_KIND, name)
    if (row) {
      const meta = { ...(row.meta ?? {}) }
      const vs = versions(meta)
      if (vs.every((v) => v.sha256 !== digest)) vs.push({ sha256: digest, at: entry.at, source_text: job.source_text })
      meta.versions = vs
      meta.history = foldEvent(Array.isArray(meta.history) ? (meta.history as Record<string, unknown>[]) : [], entry)
      meta.last_at = entry.at
      const old = row.payload ?? {}
      const fill = Object.fromEntries(IDENTITY_KEYS.filter((k) => blankValue(old[k]) && !blankValue(job[k])).map((k) => [k, job[k]]))
      await db.artifactSetMeta(SOURCE_KIND, name, meta, ...(Object.keys(fill).length ? [{ ...old, ...fill }] : []))
    } else {
      await db.artifactInsertIfAbsent(SOURCE_KIND, name, stored(job),
        { first_at: entry.at, last_at: entry.at, text_sha256: digest, versions: [{ sha256: digest, at: entry.at }], history: [entry] })
    }
  } catch (e) {
    throw new StoreError('source_store_failed', e)
  }
  return name
}

/** 판정 때 읽은 포스터 글자를 원본 보관 줄에 남긴다(대표 2026-12-17 ⑤) — 등록되지 않은 글도 포스터 근거가 사진 주소 만료와 함께 사라지지 않게.
 *  사진 값별 글자(job._poster_reads, 엔진이 적음)만, 이미 남긴 글자는 덮지 않는다. 실패해도 판정·저장을 막지 않는다. */
export async function keepPosterReads(db: IntakeDb, job: IntakeJob, decided: { kind: string; job?: IntakeJob; jobs?: IntakeJob[] }): Promise<void> {
  const of = decided.kind === 'register' ? decided.jobs?.[0] : decided.job
  const reads = of?._poster_reads
  if (!reads || typeof reads !== 'object') return
  const texts = Object.entries(reads as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== '')
    .slice(0, 10).map(([k, v]) => [k.slice(0, 300), v.slice(0, 4000)] as const)
  if (!texts.length) return
  try {
    const name = await holdName(job)
    const row = await db.artifactGet(SOURCE_KIND, name)
    if (!row) return
    const old = (row.meta?.poster_reads && typeof row.meta.poster_reads === 'object' ? row.meta.poster_reads : {}) as Record<string, unknown>
    const add = texts.filter(([k]) => typeof old[k] !== 'string')
    if (!add.length) return
    await db.artifactSetMeta(SOURCE_KIND, name, { ...(row.meta ?? {}), poster_reads: { ...old, ...Object.fromEntries(add) } })
  } catch { /* 보관 실패가 판정을 막지 않는다 */ }
}

// ── 위치 제외 기록·지점 기록 ─────────────────────────────────────────────────────────────────────
const DETAILED = /\d|(?<![\p{L}\p{N}_])(?:đường|phố|ngõ|lô|kcn|ccn|khu công nghiệp|kho|nhà máy|nhà xưởng|tòa|toà)(?![\p{L}\p{N}_])/iu
const JUDGE_CODE = /:(?:no_core_name|multiple_|shared_name_unclear|park_mismatch|street_mismatch|no_exact_name)/

/** 위치를 못 찾아 제외한 공고의 기록: 제외 사유·실패 단계(extract·query·map·judge)·사유 코드·따르지 않은 Google 후보. 서버가 돌려준 근거(trace)만 옮긴다. */
export function locationRecord(reason: string, verdict: Verdict, job: IntakeJob): Record<string, unknown> {
  const trace = (verdict.trace && typeof verdict.trace === 'object' ? verdict.trace : {}) as Record<string, unknown>
  const strings = (v: unknown, cut: number, max: number) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, cut)).slice(0, max)
  const codes = strings(trace.reasons, 64, 8), candidates = strings(trace.google_candidates, 200, 3)
  const attempts = (trace.external_attempts && typeof trace.external_attempts === 'object' ? trace.external_attempts : {}) as Record<string, unknown>
  const asked = ['vietmap', 'goong', 'google'].reduce((n, k) => n + (Number(attempts[k]) || 0), 0)
  // 판정에 쓰는 주소 = 실제로 지도에 물은 주소: 위치 확인이 돌려준 주소 → 원문에서 AI가 읽어 넘긴 주소 → 수집기 지역 칸 순서.
  // (2026-12-11 Muaban 71437158: 원문의 마을 주소로 지도에 물었는데 수집기 지역 칸만 보고 '위치 근거 없음'으로 적혔다)
  const list = (v: unknown) => (Array.isArray(v) ? v : []).map(str).filter((x) => x.trim()).join(' ')
  const address = list(verdict.addresses) || list(job._ai_addresses) || str(verdict.location || job.location)
  const stage = reason === 'no_location_text' ? 'extract' : candidates.length || codes.some((c) => JUDGE_CODE.test(c)) ? 'judge' : asked ? 'map' : 'query'
  return { exclusion: DETAILED.test(address) && reason !== 'no_location_text' ? 'address_not_found' : 'no_location_evidence',
    stage, codes, candidates, reread: !!job._location_reread }
}

/** 지금 확인 못 해 보류한 공고의 기록: 위치 확인이 돌려준 사유 코드(어느 단계의 장애·한도였는지)만. 코드가 없으면 남기지 않는다. */
export function heldRecord(verdict: Verdict | undefined): Record<string, unknown> | undefined {
  const trace = (verdict?.trace && typeof verdict.trace === 'object' ? verdict.trace : {}) as Record<string, unknown>
  const codes = (Array.isArray(trace.reasons) ? trace.reasons : []).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 64)).slice(0, 8)
  return codes.length ? { stage: 'map', codes } : undefined
}

/** 못 찾은 지점을 원본 이력에 남긴다(조용히 사라지지 않게). 기록 실패는 등록을 막지 않는다. 매장 수 상한은 없다(2026-12-14). */
export async function recordUnfound(db: IntakeDb, job: IntakeJob, verdict: Verdict): Promise<void> {
  const missed = (Array.isArray(verdict.unfound) ? verdict.unfound : []).map(str).map((x) => x.trim()).filter(Boolean)
  try {
    if (missed.length) {
      const trace = (verdict.trace && typeof verdict.trace === 'object' ? verdict.trace : {}) as Record<string, unknown>
      const codes = (Array.isArray(trace.reasons) ? trace.reasons : []).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 64)).slice(0, 8)
      const kinds = (Array.isArray(verdict.unfound_kinds) ? verdict.unfound_kinds : []).map((x) => str(x).slice(0, 32)).slice(0, 10)
      await archiveSource(db, job, { stage: 'location', outcome: 'stores_not_found', reason: `${missed.length}곳 위치 못 찾음`, skipped: missed.slice(0, 10), kinds, codes })
    }
  } catch { /* 기록 실패는 등록을 막지 않는다(입구와 같음) */ }
}

// ── 같은 공고 판정(원본 글 + 지점) — 수집기의 기존 공고 대조(ingest_gateway.match_existing_row)와 같다 ──────────────────────────
const noMarks = (s: string) => s.normalize('NFD').replace(/\p{Mn}/gu, '')
const asciiKey = (v: unknown) => noMarks(str(v).replace(/\s+/g, ' ').trim().toLowerCase().replace(/đ/g, 'd')).replace(/[^\p{L}\p{N}_\s]/gu, ' ').replace(/\s+/g, ' ').trim()
/** DB의 admin_location_key와 같은 방식(성조·đ 제거, 기호·공백을 한 칸으로, 소문자). 비어 있으면 위치를 모르는 것. */
export const locationIdentity = (location: unknown) => noMarks(str(location).replace(/đ/g, 'd').replace(/Đ/g, 'D')).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** 두 위치가 같은 지점일 수 있는가: 한쪽이 비었거나 같거나 한쪽이 다른 쪽을 낱말 단위로 통째로 포함. */
export function sameLocation(a: unknown, b: unknown): boolean {
  const x = locationIdentity(a), y = locationIdentity(b)
  return !x || !y || x === y || ` ${y} `.includes(` ${x} `) || ` ${x} `.includes(` ${y} `)
}
const jobKey = (row: Record<string, unknown>) => [asciiKey(row.title).slice(0, 80), asciiKey(row.company).slice(0, 60)] as const
const branchKey = (row: Record<string, unknown>) => JSON.stringify([...jobKey(row), locationIdentity(row.location)])

export type ExistingMaps = { byUrl: Map<string, ExistingRow>; byKey: Map<string, ExistingRow> }
export function existingMaps(rows: ExistingRow[]): ExistingMaps {
  const byUrl = new Map<string, ExistingRow>(), byKey = new Map<string, ExistingRow>()
  for (const r of rows) {
    if (r.source_url) byUrl.set(canonicalSourceUrl(r.source_url)!, r)
    byKey.set(branchKey(r), r)
  }
  return { byUrl, byKey }
}

function matchExisting(job: IntakeJob, { byUrl, byKey }: ExistingMaps): ExistingRow | null {
  const src = canonicalSourceUrl(job.source_url)
  // 양쪽 모두 원문 글 주소가 있고 서로 다르면 다른 글이다 — 제목·회사·위치가 같아도 같은 공고로 보지 않는다(2026-12-16 감사 F6).
  //  실제 같은 모집의 중복 공개는 DB 중복 판정(회사·직업코드·좌표)이 그대로 막는다. 원문 주소가 없는 쪽(예전 줄·주소 없는 글)만 제목·회사·위치로 대조한다.
  const otherPost = (row: ExistingRow) => !!src && !!row.source_url && canonicalSourceUrl(row.source_url) !== src
  const exact = byKey.get(branchKey(job))
  if (src) {
    if (exact && canonicalSourceUrl(exact.source_url) === src) return exact
    if (byUrl.has(src)) return byUrl.get(src)!
  }
  if (exact && !otherPost(exact)) return exact
  const [title, company] = jobKey(job)
  for (const [key, row] of byKey) {
    const k = JSON.parse(key) as string[]
    if (k[0] === title && k[1] === company && !otherPost(row) && sameLocation(job.location, row.location)) return row
  }
  return null
}

/** 기존 공고 조회 실패 — '없음(새 공고)'으로 보지 않는다. 받는 곳은 '지금 확인 못 함'으로 보류하고(EXISTING_LOOKUP_FAILED) 다시 확인한다. */
export const EXISTING_LOOKUP_FAILED = 'existing_lookup_failed'
export class LookupError extends Error {
  readonly origin: unknown
  constructor(origin?: unknown) { super(EXISTING_LOOKUP_FAILED); this.origin = origin }
}

/** 새로 들어온 job이 이미 DB에 있는 같은 공고(같은 원본 글 + 같은 지점)인가. 같은 글이라도 지점이 다르면 다른 공고(null).
 *  조회 실패는 LookupError — 실패를 '없음'으로 삼켜 같은 공고를 새로 등록하지 않는다. */
export async function knownJob(db: IntakeDb, job: IntakeJob): Promise<ExistingRow | null> {
  return (await findKnown(db, job))?.row ?? null
}

/** 같은 공고 줄 + 같은 원본 글에서 나온 줄 전부(새 지점 점검이 기존 지점과 대조한다). 조회 실패는 LookupError. */
async function findKnown(db: IntakeDb, job: IntakeJob): Promise<{ row: ExistingRow; siblings: ExistingRow[] } | null> {
  const source = str(job.source)
  if (!source) return null
  let rows: ExistingRow[]
  try {
    rows = await db.existingRows(source, sourceOrigin(source, job.source_url))
  } catch (e) {
    throw new LookupError(e)
  }
  const row = matchExisting(job, existingMaps(rows))
  if (!row) return null
  const src = canonicalSourceUrl(job.source_url)
  if (src && canonicalSourceUrl(row.source_url) === src && !sameLocation(job.location, row.location)) return null
  const siblings = [...existingMaps(rows).byKey.values()].filter((r) => src && canonicalSourceUrl(r.source_url) === src)
  // 보완 판정(더 긴 본문·연장된 마감 등)에는 그 줄의 나머지 칸이 필요하다 — 찾은 한 줄만 다시 읽는다. 못 읽으면 조회 실패와 같다.
  let full: ExistingRow | null
  try { full = await db.existingRow(row.id) } catch (e) { throw new LookupError(e) }
  if (!full) throw new LookupError(new Error('existing_row_missing'))  // 방금 목록에 있던 줄이 안 읽힘 — 새 공고로 보지 않는다
  return { row: full, siblings: siblings.length ? siblings : [row] }
}

// ── 기존 공고 보완(Lee 2026-12-09)  ───────────────────
// 비교하는 칸 — crawler/job_quality.UPDATE_TRACKED_FIELDS와 같다. 기존 줄 조회 칸(api/_lib/intake-runtime.mjs LOOKUP_COLUMNS)에 모두 있어야 한다.
export const TRACKED = ['salary', 'application_deadline', 'description', 'location', 'source_url', 'preference', 'education', 'work_period', 'num_hires', 'hours', 'work_days', 'recruitment_regions']
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** 같은 원문에서 받는 곳이 저장 전에 만드는 것과 같은 상세요강(jobDescriptionBuild, intake-finish completeBranch의 입력에서 AI 줄 번호표만 뺀 것).
 *  수집기의 description은 원문 그대로라(예: "[source:facebook] …") 저장된 정리본과 길이를 비교할 수 없다 — 같은 틀로 다시 만든 글끼리 비교한다. */
function curatedDescription(row: Record<string, unknown>, job: IntakeJob): string {
  const text = stripSourceTags(str(job.source_text) || str(job.description))
  if (!text.trim()) return ''
  const current = str(row.description)
  const built = buildDescriptionFromSources([{ name: 'source_text', text }], {
    title: str(job.title || row.title), company: str(job.company || row.company), contactName: job.contact_name as string | undefined, salary: str(row.salary || job.salary) || null,
    dutiesUnspecified: current.split(/\r?\n/).some((line) => line.trim() === UNSPECIFIED_DUTIES_NOTICE),
    phones: [job.employer_phone, job.contact_zalo].map(str).filter(Boolean), addresses: [str(row.location), str(job.location)].filter(Boolean) }).description
  return built.trim() ? keepSourceTag(current || str(job.description), built) : ''
}

/** 같은 공고의 새 원문에서 기존 줄에 보완할 칸만(Lee 2026-12-09 — crawler/job_quality.compute_job_updates와 같은 규칙):
 *  ① 빈 칸 채우기(급여 등 값이 다르다는 것만으로 바꾸지 않는다) ② 마감은 날짜 모양이고 기존 마감보다 늦을 때(연장)만 ③ 상세요강은 비었거나,
 *  원문 글자가 저장된 원문과 달라졌고 같은 틀로 다시 만든 글이 더 충분할 때만. 빈 값으로 지우지 않는다. 조회하지 않은 칸(row에 없는 칸)은 모르는 값이라 건드리지 않는다.
 *  위치 글자(위치 확인을 거쳐서만)와 원본 주소는 여기서 빼둔다. */
export function supplementUpdates(row: Record<string, unknown>, job: IntakeJob): Record<string, unknown> {
  const updates: Record<string, unknown> = {}
  for (const field of TRACKED) {
    if (field === 'location' || field === 'source_url' || !(field in row)) continue
    if (field === 'description') {
      // 저장된 원문을 모르면(조회하지 않음) 비교하지 않는다. 같은 원문이면 더할 정보가 없다.
      if (!blankValue(row.description) && (!('source_text' in row) || str(row.source_text).trim() === str(job.source_text).trim())) continue
      const next = curatedDescription(row, job)
      if (next && (blankValue(row.description) || stripSourceTags(next).length > stripSourceTags(str(row.description)).length)) {
        updates.description = next
        // 원문도 같이 — 등록 뒤 보충(detail-fill)이 저장된 원문으로 상세요강을 다시 만들 때 새 글이 예전 원문으로 되돌아가지 않게
        if (str(job.source_text).trim()) updates.source_text = str(job.source_text)
      }
      continue
    }
    const next = job[field]
    if (blankValue(next)) continue
    if (field === 'application_deadline') {
      const day = str(next).slice(0, 10), old = str(row.application_deadline).slice(0, 10)
      if (ISO_DAY.test(day) && (!ISO_DAY.test(old) || day > old)) updates[field] = next
      continue
    }
    if (blankValue(row[field])) updates[field] = next
  }
  return updates
}

/** 기존 공고(row)를 새 원문으로 보완하고, 같은 글에 새로 생긴 지점도 점검한다(보완이 있어도 지점 점검은 그대로 — 원문 글자가 지난 점검과 같으면 하지 않음).
 *  updated = 고친 공고 번호, added = 새 지점으로 등록한 첫 공고 번호(각각 없으면 null).
 *  마감으로 닫힌 줄은 마감이 연장될 때만 다시 시도하고(공개 여부는 DB 게이트가 다시 판정), 관리자 숨김·다른 출처 줄은 건드리지 않는다. */
export async function refreshKnown(db: IntakeDb, engine: IntakeEngine, job: IntakeJob, row: ExistingRow, siblings: ExistingRow[] = [row],
  opt: ReceiveOpt = {}): Promise<{ updated: number | null; added: number | null }> {
  const newDl = str(job.application_deadline).slice(0, 10)
  if (ISO_DAY.test(newDl) && deadlinePassed(newDl)) return { updated: null, added: null }  // 새 원문 마감이 이미 지남 → 갱신 안 함
  const updates = supplementUpdates(row, job)
  const oldDl = str(row.application_deadline).slice(0, 10)
  const extended = 'application_deadline' in updates
  if (row.active === false && row.admin_hidden !== true && row.origin === 'crawler' && (extended || !deadlinePassed(oldDl))) updates.active = true
  if (!str(row.occupation_code).trim()) {
    const filled = await engine.classify(job)  // 못 부르면 다른 보완은 계속, 코드는 다음에
    if (filled?.occupation_code && filled.occupation_evidence) {
      Object.assign(updates, { occupation_code: filled.occupation_code, occupation_evidence: filled.occupation_evidence, source_text: str(job.source_text || job.description) })
      if (row.photo_class == null && row.origin === 'crawler' && !row.admin_hidden && filled.photo_class) updates.photo_class = filled.photo_class
    }
  }
  // 사진 분류가 비어 있으면 같이 채운다(코드는 있는 기존 공고 — 사진 배정은 저장된 분류만 쓴다, 대표 2026-12-14). 못 부르면 다음에.
  if (row.photo_class == null && row.origin === 'crawler' && !row.admin_hidden && str(row.occupation_code).trim()) {
    const pc = await engine.classifyPhoto(job)
    if (pc) updates.photo_class = pc
  }
  // 큰 지역 → 상세 주소: 새 글이 같은 곳을 더 자세히 적었을 때만, 위치 확인을 거쳐 찾은 주소로(못 찾으면 위치만 건너뜀 — 대략 위치로 덮지 않음).
  let place: { raw_address: string }[] | undefined
  const newLoc = str(job.location).trim(), oldLoc = str(row.location).trim()
  if (newLoc && newLoc.length > oldLoc.length && newLoc !== oldLoc && sameLocation(newLoc, oldLoc)) {
    const got = await engine.locate(job)
    const checked = got.found ? str(got.verdict.location).trim() : ''
    if (checked && checked.length > oldLoc.length && sameLocation(checked, oldLoc)) { updates.location = checked; place = [{ raw_address: checked }] }
  }
  let first: number | null = null
  if (Object.keys(updates).length) {
    const payload = { ...updates, source: job.source, source_url: job.source_url, source_text: job.source_text || job.description || '', ...(place ? { work_locations: place } : {}) }
    try {
      first = await db.ingest(buildPayload(payload, { jobId: row.id, updateFields: Object.keys(updates).sort() }))
    } catch (e) {
      await archiveSource(db, job, { stage: 'ingest', outcome: 'refresh_failed', reason: message(e).slice(0, 300) })
      throw e
    }
  }
  return { updated: first, added: await discoverNewBranches(db, engine, job, siblings, opt) }
}

/** 이미 등록된 다지점 글에 새 지점이 생긴 경우: 기존 지점 줄은 그대로 두고, 원문이 적은 지점 가운데 기존 줄과 다른 곳만 새 공고와 같은 판정(registerNew —
 *  마감·연락처 사전 검사·직업분류·수집 대상 직무·위치 확인·지점별 보류·저장 뒤 공개)으로 지점별 독립 공고로 등록한다(2026-12-16 감사 F2 — 예전에는 위치 확인·직업분류만 따로 불러
 *  수집 제외 직무·연락처 없는 지점도 저장됐다). 지점마다 자기 보류 줄을 갖고(감사 F4 — 한도·장애로 지금 확인 못 한 지점이 조용히 빠지지 않게), 이미 보류함에 있는 지점은 그 줄의 다시 확인이 맡는다.
 *  원문 글자가 지난 점검과 같으면 하지 않는다(branches_scanned 기록 — 지금 확인 못 한 지점·오류가 남으면 기록하지 않아 다음에 다시). 첫 새 공고 번호(없으면 null). */
async function discoverNewBranches(db: IntakeDb, engine: IntakeEngine, job: IntakeJob, known: ExistingRow[], opt: ReceiveOpt = {}): Promise<number | null> {
  const digest = await textHash(job)
  const seen = await db.artifactGet(SOURCE_KIND, await holdName(job))
  const history = (Array.isArray(seen?.meta?.history) ? seen!.meta.history : []) as Record<string, unknown>[]
  if (history.some((e) => e.outcome === 'branches_scanned' && e.text_sha256 === digest)) return null
  const read = await engine.readAddressOnly(job)
  if (read.reason === 'precheck_unavailable' || read.reason === 'precheck_not_configured') return null
  const locs = (Array.isArray(read.locations) ? read.locations : []).map(str).map((x) => x.trim()).filter(Boolean)
  const fresh = locs.length > 1 ? locs.filter((l) => !known.some((r) => sameLocation(l, r.location))) : []
  // 새 지점의 보류는 그 지점 자기 줄이다 — 다시 확인 중(opt.keep)이어도 다시 확인하는 원래 줄에 섞지 않는다
  const ctx = receiveContext(db, { ...opt, keep: undefined })
  let first: number | null = null, pending = false, unfound = 0
  for (const address of fresh) {
    const branch: IntakeJob = { ...job, location: address, work_locations: [{ raw_address: address }], branch_location: address }
    if (await db.artifactGet(HOLD_KIND, await holdName(branch))) continue
    const got = await registerNew(db, engine, branch, opt, ctx)
    if (got.status === 'registered') first ??= got.job_ids[0] ?? null
    else if (got.status === 'held' || got.status === 'error') pending = true
    else if (got.status === 'review' && (got.reason === 'location_ambiguous' || LOCATION_UNFOUND_REASONS.has(got.reason))) unfound++
  }
  if (!pending) {
    await archiveSource(db, job, { stage: 'branches', outcome: 'branches_scanned',
      reason: `원문 지점 ${locs.length}곳 · 새 지점 ${fresh.length}곳${unfound ? ` · 새 지점 위치 못 찾음 ${unfound}곳` : ''}` })
  }
  return first
}

// ── 받은 공고 1건 처리 — 입구 ingest_job(새 공고)과 같은 순서 ─────────────────────────────────────────
// ① 이미 있는 같은 공고(원본 글 + 지점) → 새로 등록·보류하지 않고 새 정보만 보완 ② 마감 지남 → 제외 줄, 연락처 없음 → 판단 보류 줄(위치 확인·AI를 쓰기 전에)
// ③ 판정(intakeEngine) ④ 지점마다 따로 저장(실패한 지점만 보류) ⑤ 보류·제외·수집 금지는 같은 보류함·원본 이력에 같은 사유 글자로.
/** 공고별 결과(공개 시도를 했을 때만): 도달 단계·저장·공개 시각, 공개 못 한 사유와 검사표 진단(코드만 — 원문·번호 없음). */
export type JobOutcome = { job_id: number; stage: 'published' | 'saved'; saved_at: string; published_at?: string; reason?: string } & PublishDiag
export type Received =
  | { status: 'registered'; job_ids: number[]; held_branches: number; published?: number[]; unpublished?: { job_id: number; reason: string }[]; existing?: number[]; jobs?: JobOutcome[] }
  | { status: 'existing' | 'refreshed'; job_id: number; new_job_id?: number }
  | { status: 'held' | 'review' | 'unfound' | 'rejected' | 'refused' | 'error'; reason: string }

const DB_RULE = /job_rule_R\d+|job_posting_policy_excluded/

// 공개 못 한 사유의 진단 칸(intake-finish.publishSaved·DB 함수 job_intake_publish 답에서 이미 계산된 것)을 그대로 넘긴다 — 코드 모양만 남긴다(원문·번호·주소가 섞이지 않게).
type DiagItem = { key: string; sub?: string; n?: number }
export type PublishDiag = { blocking?: DiagItem[]; reference?: DiagItem[]; gate?: string; duplicate?: string }
const CODE = /^[A-Za-z0-9_:.+-]{1,80}$/
const code = (v: unknown): string | undefined => (typeof v === 'string' && CODE.test(v) ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined)
const diagList = (v: unknown): DiagItem[] | undefined => Array.isArray(v)
  ? v.flatMap((d) => { const r = (d ?? {}) as Record<string, unknown>; const key = code(r.key); if (!key) return []
    const sub = code(r.sub), n = Number.isInteger(r.n) && (r.n as number) > 0 ? (r.n as number) : undefined
    return [{ key, ...(sub ? { sub } : {}), ...(n ? { n } : {}) }] }).slice(0, 30)
  : undefined
export function publishDiag(pub: Published | undefined): PublishDiag {
  if (!pub) return {}
  const blocking = diagList(pub.blocking), reference = diagList(pub.reference), gate = code(pub.gate), duplicate = code(pub.duplicate)
  return { ...(blocking ? { blocking } : {}), ...(reference ? { reference } : {}), ...(gate ? { gate } : {}), ...(duplicate ? { duplicate } : {}) }
}

/** 받는 곳 한 건 처리의 선택 값 — 기존 공고 보완·새 지점 등록도 같은 값을 이어 받는다. */
export type ReceiveOpt = { times?: Record<string, string>; route?: string; keep?: typeof holdJob; link?: Record<string, string>; newOnly?: boolean; rules?: string | null } & SaveHooks
type ReceiveContext = {
  note: (of: IntakeJob, event: Record<string, unknown>) => Promise<void>
  hold: (of: IntakeJob, reason: string, status: 'held' | 'review' | 'unfound' | 'rejected', record?: Record<string, unknown>) => Promise<Received>
}

/** 처리 결과 이력·보류를 쓰는 두 함수(받은 글과 새 지점이 같이 쓴다). */
function receiveContext(db: IntakeDb, opt: ReceiveOpt): ReceiveContext {
  const route = opt.route ?? 'intake', keep = opt.keep ?? holdJob
  // link = 다시 확인한 보류 줄의 이름(hold_name) 등 — 원본 이력의 받은 줄·결과 줄에 같이 적어 어느 보류 줄의 다시 확인인지 이어 본다.
  const tags = { ...(opt.times ?? {}), ...(opt.link ?? {}) }
  // 처리 결과 이력(수집 저장 payload_save와 같은 낱말: ingested·existing·held …). 이력 실패가 이미 끝난 등록·보류 결과를 뒤집지 않는다.
  // 결과 줄에도 읽은·받은 시각을 같이 적는다(지점 공고는 원문 줄과 다른 줄이라, 결과 줄 하나로 읽음→공개 시간을 셀 수 있게 — 4-5b 집계). 다시 확인에는 받은 시각이 없다.
  const note = (of: IntakeJob, event: Record<string, unknown>) => archiveSource(db, of, {
    stage: 'save', route, ...tags, ...event,
    ...(of._reads ? { readings: of._reads, location_result: of._location_result, branch: of.branch_location } : {}),
  }).then(() => undefined, () => undefined)
  const hold = async (of: IntakeJob, reason: string, status: 'held' | 'review' | 'unfound' | 'rejected', record?: Record<string, unknown>): Promise<Received> => {
    // 다시 확인하는 줄만 사진을 옮긴다(제외 줄은 다시 확인하지 않는다). 옮기기 실패는 보류를 막지 않는다.
    if (status !== 'rejected' && opt.beforeHold) await opt.beforeHold(of).catch(() => undefined)
    await keep(db, of, reason, status, record)
    await note(of, { outcome: status, reason: reason.slice(0, 300) })
    return { status, reason }
  }
  return { note, hold }
}

/** times = 수집기가 읽은 시각(read_at)·받은 시각(received_at) — 원본 이력의 받은 줄과 저장 줄(saved_at)로 '읽음 → 저장'까지 걸린 시간을 센다(새 표 없음).
 *  beforeSave·afterSave = 저장 전 준비·저장 뒤 공개 시도(SaveHooks). 공개 시도를 했으면 답과 원본 이력에 공개된 공고·못 한 사유·공개 시각(published_at)을 남긴다.
 *  보관 실패(StoreError)는 그대로 던진다 — 수집기가 다시 보낸다. */
export async function receiveJob(db: IntakeDb, engine: IntakeEngine, job: IntakeJob, opt: ReceiveOpt = {}): Promise<Received> {
  const route = opt.route ?? 'intake'
  const tags = { ...(opt.times ?? {}), ...(opt.link ?? {}) }
  // 원본 보존(Lee 2026-12-05): 받은 원문은 등록·보류·저장 안 함과 관계없이 먼저 보관한다. 보관 실패는 그대로 던진다 — 수집기가 처리 완료로 세지 않고 다시 보낸다.
  // 보류함 다시 확인(opt.keep)은 새로 수집한 것이 아니다 — 받은 시각을 다시 적지 않고 '다시 확인'으로 남긴다.
  if (opt.beforeArchive) await opt.beforeArchive(job).catch(() => undefined)
  // 화면에서 뜬 사진(data:)이 저장소에 못 올라갔으면 받지 않은 것으로 답한다 — 다시 받을 주소가 없어 이대로 두면 사진을 잃는다. 수집기가 같은 글을 다시 보낸다.
  if (Array.isArray(job.images) && job.images.some((x) => str(x).startsWith('data:'))) throw new StoreError('source_store_failed')
  await archiveSource(db, job, { stage: opt.keep ? 'rechecked' : 'collected', route, ...tags })
  const ctx = receiveContext(db, opt)
  const { note, hold } = ctx
  let known: Awaited<ReturnType<typeof findKnown>>
  try {
    known = await findKnown(db, job)
  } catch (e) {
    if (!(e instanceof LookupError)) throw e
    // 기존 공고를 지금 확인 못 함 — 새 공고로 보고 등록하지 않는다(같은 공고 중복 등록 방지). 보류(held)했다가 다시 확인한다.
    return hold(job, EXISTING_LOOKUP_FAILED, 'held')
  }
  if (known && opt.newOnly) {
    // 새 공고만(수동 1건 저장): 기존 공고를 보완하거나 새 지점을 찾지 않고 그대로 끝낸다 — 기존 데이터 변경 없음.
    await note(job, { outcome: 'existing', reason: EXISTING_REASON, job_id: known.row.id })
    return { status: 'existing', job_id: known.row.id }
  }
  // 사진만 있는 글이 이미 등록돼 있으면 더할 글자가 없다 — 빈 원문으로 기존 공고를 고치지 않고 사진도 다시 읽지 않는다.
  if (known && hasNoText(job)) {
    await note(job, { outcome: 'existing', reason: EXISTING_REASON, job_id: known.row.id })
    return { status: 'existing', job_id: known.row.id }
  }
  if (known) {
    // 같은 공고(같은 원본 글·같은 지점)가 이미 있다 — 새로 등록·보류하지 않는다. 새 원문이 더 주는 정보만 기존 공고에 보완하고, 같은 글의 새 지점도 점검한다(Lee 2026-12-09).
    const { updated, added } = await refreshKnown(db, engine, job, known.row, known.siblings, opt)
    const id = updated ?? added
    const extra = updated != null && added != null ? { new_job_id: added } : {}
    await note(job, id != null ? { outcome: 'refreshed', job_id: id, ...extra } : { outcome: 'existing', reason: EXISTING_REASON, job_id: known.row.id })
    return id != null ? { status: 'refreshed', job_id: id, ...extra } : { status: 'existing', job_id: known.row.id }
  }
  // 글과 사진이 모두 똑같은 글은 AI·지도를 부르기 전에 지난 판정으로 끝낸다(대표 2026-12-26). 보류함 다시 확인은 그 줄을 다시 판정하는 일이라 거치지 않는다.
  const key = await contentKey(job)
  if (!opt.keep) {
    const again = await repeatedPost(db, job, key, opt, note).catch(() => null)  // 조회 실패는 '처음 보는 글' — 평소대로 판정한다
    if (again) return again
  }
  const got = await registerNew(db, engine, job, opt, ctx)
  await rememberJudged(db, job, key, opt.rules ?? null, got)
  return got
}

// ── 똑같은 글(대표 2026-12-26: 최근 14일 Zalo 글의 71%가 글·사진이 똑같은 재게시) ─────────────────────────────────
/** 판정에 들어가는 받은 값 전부의 지문 — 원문·사진(우리 저장소의 내용 지문 경로)·연락처·제목·회사·지역·마감. 하나라도 다르면 다른 글이다(사진만 같고 글이 다르면 막지 않음).
 *  글 번호·글 주소·게시일은 넣지 않는다(다시 올린 글마다 다르다). */
const CONTENT_FIELDS = ['source_text', 'images', 'employer_phone', 'contact_zalo', 'title', 'company', 'location', 'work_locations', 'application_deadline']
export const contentKey = (job: IntakeJob) => sha256(JSON.stringify(CONTENT_FIELDS.map((k) => (blankValue(job[k]) ? null : job[k]))))

/** 이 결과를 다음 똑같은 글에 쓸 수 있는가: 끝난 판정만 — 보류(지금 확인 못 함)·오류·DB 규칙 거부·일부 지점 보류는 다시 판정해야 한다. */
async function rememberJudged(db: IntakeDb, job: IntakeJob, key: string, rules: string | null, got: Received): Promise<void> {
  let result: Pick<Judged, 'status' | 'reason' | 'job_ids'> | null = null
  if (got.status === 'registered') { if (!got.held_branches) result = { status: 'registered', job_ids: [...got.job_ids, ...(got.existing ?? [])] } }
  else if (got.status === 'existing') result = { status: 'registered', job_ids: [got.job_id] }
  else if ((got.status === 'refused' || got.status === 'rejected' || got.status === 'review') && !DB_RULE.test(got.reason)) result = { status: got.status, reason: got.reason }
  if (!result) return
  try {
    const name = await holdName(job), row = await db.artifactGet(SOURCE_KIND, name)
    if (row) await db.artifactSetMeta(SOURCE_KIND, name, { ...row.meta, judged: { key, rules, at: now(), ...result } satisfies Judged })
  } catch { /* 기록 실패는 판정 결과를 뒤집지 않는다 — 다음 똑같은 글을 한 번 더 판정할 뿐이다 */ }
}

/** 이미 만든 공고가 끝나 다시 올린 글을 재모집으로 봐야 하는가: 마감이 지났거나, 중복으로 내렸는데 대신한 공고도 끝났을 때. 관리자가 숨긴 공고는 다시 살리지 않는다. */
async function jobEnded(db: IntakeDb, row: ExistingRow): Promise<boolean> {
  if (row.admin_hidden === true) return false
  if (deadlinePassed(row.application_deadline)) return true
  if (row.active !== false || row.duplicate_status !== 'duplicate') return false
  const kept = row.duplicate_of == null ? null : await db.existingRow(Number(row.duplicate_of))
  return !kept || (kept.admin_hidden !== true && (kept.active === false || deadlinePassed(kept.application_deadline)))
}

/** 똑같은 글의 지난 판정으로 답한다. 새로 판정해야 하면 null.
 *  등록된 글: 공고가 끝났으면 재모집으로 다시 판정하고, 아니면 새로 등록하지 않고 공개 중인 공고의 게시일만 더 늦은 날로 고친다.
 *  거절된 글(사람 확인 대기 포함): 같은 수집 규칙 판(rules)으로 판정한 것만 같은 사유로 끝낸다 — 규칙이 바뀌었거나 판을 모르면 다시 판정한다. */
async function repeatedPost(db: IntakeDb, job: IntakeJob, key: string, opt: ReceiveOpt, note: ReceiveContext['note']): Promise<Received | null> {
  const past = await db.judgedByContent(key)
  if (!past) return null
  if (past.status !== 'registered') {
    if (!opt.rules || past.rules !== opt.rules) return null
    const status = past.status as 'refused' | 'rejected' | 'review', reason = str(past.reason)
    await note(job, { outcome: status === 'refused' ? 'ingest_rejected' : status, reason, repeat: true })
    return { status, reason }
  }
  const rows: ExistingRow[] = []
  for (const id of past.job_ids ?? []) {
    const row = await db.existingRow(id)
    if (!row || await jobEnded(db, row)) return null
    rows.push(row)
  }
  if (!rows.length) return null
  const posted = str(job.source_posted_on).slice(0, 10)
  for (const row of rows) {
    if (opt.newOnly || row.active !== true || !ISO_DAY.test(posted) || posted <= str(row.source_posted_on).slice(0, 10)) continue
    const payload = { source_posted_on: posted, source: job.source, source_url: job.source_url, source_text: str(row.source_text) || str(job.source_text) }
    // 게시일을 못 고쳐도 같은 글을 새로 등록하지 않는다
    await db.ingest(buildPayload(payload, { jobId: row.id, updateFields: ['source_posted_on'] })).catch(() => undefined)
  }
  await note(job, { outcome: 'existing', reason: EXISTING_REASON, job_id: rows[0]!.id, repeat: true })
  return { status: 'existing', job_id: rows[0]!.id }
}

/** 새 공고 판정·저장 — 받은 새 글과 기존 글의 새 지점(discoverNewBranches)이 같은 길을 쓴다(감사 F2).
 *  ① 마감 지남 → 제외 줄, 연락처 없음 → 판단 보류 줄(위치 확인·AI를 쓰기 전에) ② 판정(intakeEngine — 수집 대상 직무·위치 확인)
 *  ③ 지점마다 따로 저장(실패한 지점·지금 확인 못 한 지점만 지점별 보류) ④ 보류·제외·수집 금지는 같은 보류함·원본 이력에 같은 사유 글자로. */
async function registerNew(db: IntakeDb, engine: IntakeEngine, job: IntakeJob, opt: ReceiveOpt, { note, hold }: ReceiveContext): Promise<Received> {
  // 사진만 있는 글은 연락처·마감이 포스터에 있다 — 사진 글자를 원문으로 읽은 뒤에 사전 검사를 한다(대표 2026-12-23).
  const src = await engine.withPosterText(job)
  if (src.stop) {
    if (src.stop.kind === 'held') return hold(src.job, src.stop.reason, 'held')
    await note(src.job, { outcome: 'ingest_rejected', reason: src.stop.reason })
    return { status: 'refused', reason: src.stop.reason }
  }
  if (src.job !== job) await keepPosterReads(db, job, { kind: 'poster', job: src.job })
  job = src.job
  const core = coreHoldReason(job)
  if (core?.startsWith('deadline_expired')) return hold(job, core, 'rejected')
  if (core === NO_CONTACT_REASON) {
    const { admin_hidden: _hidden, ...open } = job  // 숨김 표시는 빼고 보관한다(검증 저장도 같은 보류함, 입구와 같음)
    return hold(open, NO_CONTACT_REASON, 'review')
  }
  const decided = await engine.decide(job)
  await keepPosterReads(db, job, decided)
  if (decided.kind === 'held') return hold(decided.job, decided.reason, 'held', heldRecord(decided.verdict))
  // 사람 확인 대기(위치를 끝까지 확정 못 함 — 대표 2026-12-23, 같은 이름 장소 여러 곳·직업분류 판정 불일치, 대표 2026-12-21): 판단 보류 줄 — 다시 확인(retryHeld)이 자동으로 다시 묻지 않는다(연락처 미기재 줄만 다시 봄).
  if (decided.kind === 'review') return hold(decided.job, decided.reason, 'review', locationRecord(decided.reason, decided.verdict, decided.job))
  if (decided.kind === 'refused') {
    if (decided.reason === 'company_unconfirmed') return hold(decided.job, decided.reason, 'unfound')
    await note(decided.job, { outcome: 'ingest_rejected', reason: decided.reason.slice(0, 300) })  // 회사 이름 없음 등 보관하지 않는 수집 금지 — 원본 이력에만
    return { status: 'refused', reason: decided.reason }
  }
  decided.jobs = decided.jobs.map(segmentIdentity)
  await recordUnfound(db, decided.jobs[0]!, decided.verdict)
  // 한도·장애로 지금 확인 못 한 지점(2026-12-14): 지점마다 자기 보류 줄 — 다시 확인(retryHeld)이 그 지점 하나만 다시 판정한다. 찾은 지점 등록은 막지 않는다.
  // 보류 지점 공고는 엔진이 그 지점의 업체·근무지 번호로 만든 것 그대로(대표 2026-12-17 — 첫 공고를 복사하면 다른 업체 정보가 섞인다). 업체 공고 원본 식별자도 같은 규칙.
  for (const d of decided.deferred) {
    const branch = segmentIdentity(d.job)
    // 위치를 끝까지 확정하지 못한 지점은 사람 확인(review — 자동 재검색 없음, 대표 2026-12-23)
    const status = REVIEW_REASONS.has(d.reason) ? 'review' : 'held'
    await holdJob(db, branch, d.reason, status, d.verdict ? locationRecord(d.reason, d.verdict, { ...branch, _ai_addresses: [d.address] }) : undefined)
    await note(branch, { outcome: status, reason: d.reason })
  }
  try {
    const done: IntakeJob[] = []
    const saved = await saveBranches(decided.jobs, async (branch) => {
      const id = await saveNew(db, branch, opt)
      done.push(branch)
      return id
    })
    for (const f of saved.failed) {
      await holdJob(db, f.job, f.reason, 'held')  // 못 넣은 지점은 지점마다 자기 보류 줄(다시 확인 중에도 같다)
      await note(f.job, { outcome: 'held', reason: f.reason })
    }
    const published: number[] = [], unpublished: { job_id: number; reason: string }[] = [], existing: number[] = [], jobs: JobOutcome[] = []
    for (const [i, id] of saved.saved.entries()) {
      const pub = done[i]!._published as Published | undefined
      if (pub?.reason === 'not_new_intake') {
        // 입구(ingest_job)가 새 공고가 아니라 이미 있던 공고 번호를 돌려줬다(DB 입구의 같은 공고 판정) — 새 저장으로 세지 않고 기존 공고로 남긴다.
        existing.push(id)
        await note(done[i]!, { outcome: 'existing', reason: EXISTING_REASON, job_id: id })
        continue
      }
      const savedAt = str(done[i]!._saved_at) || now(), diag = publishDiag(pub)
      if (pub?.published) published.push(id)
      else if (pub) unpublished.push({ job_id: id, reason: str(pub.reason).slice(0, 80) || 'unknown' })
      // 공고별 결과(공개 시도를 했을 때만): 어디까지 갔는지·시각·공개 못 한 사유와 검사표 진단 — 수집 실행 기록이 SQL 없이 원인을 보이게(대표 2026-12-14)
      if (pub) jobs.push(pub.published ? { job_id: id, stage: 'published', saved_at: savedAt, published_at: str(done[i]!._published_at) }
        : { job_id: id, stage: 'saved', saved_at: savedAt, reason: str(pub.reason).slice(0, 80) || 'unknown', ...diag })
      // saved_at = 등록 입구가 돌아온 때, published_at = 공개 함수가 공개를 확인한 때, listed_at = 비로그인 공개 조회에 처음 나온 것을 확인한 때(앱이 다음 다시 받기에서 받는다 — 4-5b).
      // 공개됐는데 공개 조회에 안 나오면 listed: false로 남긴다(집계가 '3분 이내 공개'로 세지 않게).
      await note(done[i]!, { outcome: 'ingested', job_id: id, saved_at: savedAt,
        ...(pub?.published ? { published_at: str(done[i]!._published_at), ...(done[i]!._listed_at ? { listed_at: str(done[i]!._listed_at) } : pub.listed === false ? { listed: false } : {}) }
          : pub ? { publish_reason: str(pub.reason).slice(0, 80), ...(Object.keys(diag).length ? { publish_diag: diag } : {}) } : {}) })
    }
    const fresh = saved.saved.filter((id) => !existing.includes(id))
    if (!fresh.length && !saved.failed.length) return { status: 'existing', job_id: existing[0]! }
    return { status: 'registered', job_ids: fresh, held_branches: saved.failed.length + decided.deferred.length, ...(opt.afterSave ? { published, unpublished, jobs } : {}), ...(existing.length ? { existing } : {}) }
  } catch (e) {
    if (e instanceof StoreError) throw e
    const text = message(e), code = DB_RULE.exec(text)?.[0]
    if (code) {
      // 입구 규칙 거부: 원문과 사유를 제외 줄로 남긴다(지우지 않음).
      const detail = text.split(code).slice(1).join(code).replace(/^[ :]+|[ :]+$/g, '').slice(0, 150)
      await hold(decided.jobs[0]!, (code + (detail ? `: ${detail}` : '')).slice(0, 200), 'rejected')
      return { status: 'rejected', reason: code }
    }
    // 그 밖의 오류(DB·네트워크): DB가 원문 기록까지 되돌린다 — 이력만 남기고 오류로 답한다(수집기가 처리 완료로 세지 않고 다시 보낸다).
    await note(decided.jobs[0]!, { outcome: 'ingest_rejected', reason: text.slice(0, 300) })
    return { status: 'error', reason: text.slice(0, 200) }
  }
}

// ── 보류함 다시 확인 — 크롤러 입구 retry_held와 같은 상태 흐름(줄은 지우지 않고 상태만 바꾼다) ──────────────────────
// 받는 곳으로 전환한 수집원의 보류 줄만 본다(전환하지 않은 수집원의 줄은 옛 입구가 다시 확인한다 — 한쪽만).
// 상한 값은 입구와 같다: 한도 초과·판단 보류 14일, 회사 이름 미확정 30일, 그 밖의 위치 확인 장애 3번, 등록 오류 3번 — 넘으면 종결(줄은 남김).
const HOLD_MAX_DAYS = 14, UNFOUND_MAX_DAYS = 30, TECH_FAILURE_LIMIT = 3, RETRY_ERROR_LIMIT = 3, HOLD_HISTORY_LIMIT = 10
const TECH_FAILURE_REASONS = new Set(['provider_failed', 'precheck_unavailable', 'precheck_not_configured', 'existing_lookup_failed'])
// 다시 확인할 수 있는 줄: 보류(held)·못 찾음(unfound) 전부, 판단 보류(review)는 연락처 미기재 줄만 — 그 밖의 판단 보류는 수집기의 판정 코드로 다시 판정해야 해서
// 받는 곳이 정하지 않는다. 조회에서 미리 거른다(처리 못 할 판단 보류 줄이 맨 앞을 차지해 뒤의 보류 줄이 차례를 못 받는 일이 없게).
const RETRY_OPEN_STATUSES = ['held', 'unfound']
const DUE_PAGE = 20, DUE_PAGES = 5
// 방금 등록한 새 공고로 보는 시간 — 공개 함수(job_intake_publish)의 '방금 등록한 수집 공고' 판정과 같은 10분
const NEW_INTAKE_MS = 10 * 60000

/** 입구(ingest_job)가 돌려준 번호의 줄이 방금 새로 등록한 공고가 아니라 이미 있던 공고인가 — 공개 함수(job_intake_publish)가 not_new_intake로 답하는 조건 중
 *  조회 칸으로 볼 수 있는 것(수집 공고가 아님·관리자 숨김·공개 중·10분보다 오래됨). 줄을 못 읽었거나 모르면 false(이미 있던 공고로 단정하지 않음). */
export function existingIntakeRow(row: Record<string, unknown> | null): boolean {
  if (!row) return false
  const created = Date.parse(str(row.created_at))
  return row.origin !== 'crawler' || row.admin_hidden === true || row.active === true || (Number.isFinite(created) && Date.now() - created > NEW_INTAKE_MS)
}
/** 보류 줄의 수집원 이름: 받는 곳이 보관한 줄은 source 칸, 옛 입구가 보관한 줄은 본문 머리표("[source:이름] "). */
export const heldSource = (payload: Record<string, unknown>) => str(payload.source).trim() || (/^\[source:([^\]\s]+)\]/.exec(str(payload.description))?.[1] ?? '')

export type Retried = { name: string; status: string; reason: string }

/** 다시 볼 때가 된 보류 줄 하나를 같은 받기 경로(receiveJob)로 다시 확인하고 그 줄의 상태를 고친다. 대상이 없으면 null.
 *  새 보류 줄을 만들지 않는다 — 판정이 다시 보류·제외면 같은 줄에 사유·횟수·이력을 잇는다. 등록되면 registered(공개는 기존 공개 판정대로).
 *  company = 회사 이름을 지정한 다시 확인(수집기 HOLD_ONLY): 보류 줄의 회사 칸(앞뒤 공백 제외)이 글자 그대로 같은 줄만 본다. 없으면 모든 줄. */
export async function retryHeld(db: IntakeDb, engine: IntakeEngine,
  opt: { accepts?: (source: string) => boolean; company?: string; rules?: string | null } & SaveHooks = {}): Promise<Retried | null> {
  const accepts = opt.accepts ?? ((source: string) => usesIntake(source))
  const company = opt.company == null ? null : str(opt.company).trim()
  const at = now()
  const usable = (r: ArtifactRow) => {
    const source = heldSource(r.payload)
    return !!source && accepts(source) && (r.meta.status !== 'review' || r.meta.reason === NO_CONTACT_REASON)
      && (company == null || str(r.payload.company).trim() === company)
  }
  // 받지 않는 수집원 줄이 앞을 차지해도 뒤의 줄이 차례를 받게 몇 쪽까지 넘겨 본다(상한 DUE_PAGES쪽 — 요청 하나가 끝없이 읽지 않게)
  let row: (ArtifactRow & { name: string }) | undefined
  for (let page = 0; page < DUE_PAGES && !row; page++) {
    const offset = page * DUE_PAGE
    const [open, mute] = await Promise.all([db.artifactsDue(HOLD_KIND, RETRY_OPEN_STATUSES, at, DUE_PAGE, { offset }),
      db.artifactsDue(HOLD_KIND, ['review'], at, DUE_PAGE, { reason: NO_CONTACT_REASON, offset })])
    row = [...open, ...mute].sort((a, b) => str(a.meta.next_at).localeCompare(str(b.meta.next_at))).find(usable)
    if (open.length < DUE_PAGE && mute.length < DUE_PAGE) break
  }
  if (!row) return null
  const meta: Record<string, unknown> = { ...row.meta }
  const before = { status: str(meta.status), reason: str(meta.reason) }
  const was = str(row.meta.next_at)
  meta.attempts = (Number(meta.attempts) || 0) + 1
  meta.retried_at = now()
  meta.next_at = afterMinutes(HOLD_RETRY_GAP_MINUTES)
  if (!(await db.artifactClaim(HOLD_KIND, row.name, was, meta))) return null  // 다른 요청이 먼저 집었다
  const heldAt = Date.parse(str(meta.held_at))
  const old = Number.isFinite(heldAt) && Date.now() - heldAt >= (before.status === 'unfound' ? UNFOUND_MAX_DAYS : HOLD_MAX_DAYS) * 86400000
  const job = { ...row.payload, source: heldSource(row.payload) } as IntakeJob
  let newPayload: Record<string, unknown> | null = null
  if (old) meta.status = 'expired'
  else {
    // '못 찾음'을 다시 확인할 때는 지도에 새로 묻는다. 도중에 한도에 막혀 held가 돼도 새로 물어야 함은 남긴다.
    const refresh = before.status === 'unfound' || meta.refresh === true
    delete meta.refresh
    let kept: { reason: string; status: string; record?: Record<string, unknown>; job: IntakeJob } | null = null
    const keep: typeof holdJob = async (_db, of, reason, status = 'held', record) => { kept = { reason, status, record, job: of } }
    // 종결 줄 복구(대표가 회사 이름으로 지정한 한 줄 — 수집기 retry_held only가 recovering을 표시한다): 재평가하되 등록돼도 자동 공개하지 않는다.
    // 비활성으로 등록하고 공개 시도를 하지 않으며, 등록 뒤 관리자 숨김으로 둔다. 숨김이 실패하면 등록된 번호를 줄에 남겨 다음 확인 때 숨김만 다시 한다.
    const recovering = meta.recovering === true
    const pending = (Array.isArray(meta.hide_pending) ? meta.hide_pending : []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
    // 복구 등록은 공개 시도 대신 입구가 돌려준 번호가 새 공고인지만 본다 — 이미 있던 공고 번호면(입구의 같은 공고 판정) 받은 글 처리(not_new_intake)와 같이
    // 기존 공고로 남기고 숨기지 않는다(이미 있던 공고를 숨기지 않게). 줄을 못 읽으면 예전대로 새 공고로 보고 숨긴다.
    const recoverCheck = async (_job: IntakeJob, id: number): Promise<Published> =>
      ({ published: false, reason: existingIntakeRow(await db.existingRow(id)) ? 'not_new_intake' : 'recovering' })
    let got: Received
    try {
      got = pending.length ? { status: 'registered', job_ids: pending, held_branches: 0 }
        : await receiveJob(db, engine, { ...job, ...(refresh ? { _recheck: true } : {}), ...(recovering ? { active: false } : {}) },
          { ...opt, ...(recovering ? { afterSave: recoverCheck } : {}), route: 'intake-retry', keep, link: { hold_name: row.name },
            ...(str(meta.read_at) ? { times: { read_at: str(meta.read_at) } } : {}) })  // 수집기가 받는 곳에 닿지 못해 보관한 글: 원문을 읽은 시각 그대로
      if (recovering && got.status === 'registered') {
        meta.hide_pending = got.job_ids
        for (const id of got.job_ids) await db.hide(id)
        delete meta.hide_pending
        delete meta.recovering
        meta.hidden_registered = true
      }
    } catch (e) {
      got = { status: 'error', reason: message(e).slice(0, 200) }
    }
    const held = kept as { reason: string; status: string; record?: Record<string, unknown>; job: IntakeJob } | null
    // 다시 보류하면서 페이스북 사진을 우리 저장소로 옮겼으면(beforeHold) 보류 줄 원문의 사진 칸도 바꾼다 — 다음 다시 확인이 만료된 주소로 돌지 않게(다른 칸은 그대로)
    if (held && JSON.stringify(held.job.images ?? null) !== JSON.stringify(row.payload.images ?? null)) {
      newPayload = { ...row.payload, images: held.job.images, ...(held.job.image_url ? { image_url: held.job.image_url } : {}) }
    }
    if (got.status === 'registered' || got.status === 'existing' || got.status === 'refreshed') {
      Object.assign(meta, { status: 'registered', job_id: got.status === 'registered' ? got.job_ids[0] : got.job_id })
    } else if (got.status === 'held') {
      Object.assign(meta, { status: 'held', reason: got.reason.slice(0, 80) })
      if (held?.record) meta.location_check = held.record
      if (refresh) meta.refresh = true
      if (TECH_FAILURE_REASONS.has(got.reason)) {
        meta.tech_failures = (Number(meta.tech_failures) || 0) + 1
        if (Number(meta.tech_failures) >= TECH_FAILURE_LIMIT) Object.assign(meta, { status: 'rejected', reason: 'technical_failure' })
      }
    } else if (got.status === 'review') {
      Object.assign(meta, { status: 'review', reason: got.reason.slice(0, 80), next_at: reviewNext(got.reason) })
      if (held?.record) meta.location_check = held.record
    } else if (got.status === 'unfound') {
      // 회사 이름 미확정(예전에 쌓인 줄): 같은 글을 다시 읽어도 증거가 같아 종결하지 않고 7일마다 기간까지 둔다(입구와 같음)
      Object.assign(meta, { status: 'unfound', reason: got.reason.slice(0, 80), next_at: after(UNFOUND_RECHECK_DAYS) })
    } else if (got.status === 'error') {
      // 규칙 거부가 아닌 오류(DB·네트워크): 하루 뒤로 미루고, 같은 줄이 상한만큼 오류면 종결한다
      meta.errors = (Number(meta.errors) || 0) + 1
      if (Number(meta.errors) >= RETRY_ERROR_LIMIT) Object.assign(meta, { status: 'rejected', reason: 'retry_error_limit' })
      else Object.assign(meta, { reason: 'retry_error', next_at: after(1) })
    } else {
      // 수집 금지 사유·입구 규칙 거부·마감 지남: 다시 보류하지 않고 제외(원문·사유·실패 단계는 같은 줄에 남는다)
      Object.assign(meta, { status: 'rejected', reason: (held?.reason ?? got.reason).slice(0, 200) })
      if (held?.record) meta.location_check = held.record
    }
  }
  if (meta.status !== before.status || meta.reason !== before.reason) {
    const history = Array.isArray(meta.history) ? [...(meta.history as unknown[])] : []
    history.push({ at: meta.retried_at, status: before.status, reason: before.reason })
    meta.history = history.slice(-HOLD_HISTORY_LIMIT)
  }
  await db.artifactSetMeta(HOLD_KIND, row.name, meta, ...(newPayload ? [newPayload] : []))
  return { name: row.name, status: str(meta.status), reason: str(meta.reason) }
}

export { LOCATION_UNFOUND_REASONS }
