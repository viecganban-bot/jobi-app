// 크롤링 처리 엔진 — 판정 흐름(작업 그룹 #1503 3단계, 대표 2026-12-11 "3분 이내 앱 공개").
// 예전 크롤러 입구(파이썬, #1503 8단계에서 삭제)의 새 공고 판정(위치 확인 → 직업분류·근무 요일 AI → 지점 나누기)을 그대로 옮긴 것이다.
// 판정 규칙은 새로 만들지 않는다: 회사 이름·주소·직업분류·근무일은 기존 AI 판독기(scripts/ocr/read-*-ai.mjs), 위치는 기존 위치 확인(precheckLocation)이 정한다.
// 바뀌는 것은 연결 방식뿐이다 — 파이썬이 노드를 띄우고 다시 위치 확인 서버를 부르던 두 단계를 한 곳에서 부르고, 서로 기다릴 필요가 없는 AI 읽기는 동시에 돌린다.
// 이 파일은 DB에 쓰지 않는다(저장 없는 시험 실행·받는 곳이 같은 판정을 쓴다). 결과는 등록할 지점별 공고 또는 보류·제외 사유다.
import { coversAddress, samePlace } from './addressReader.ts'
import { plainLetters } from './sourceVerbatim.ts'
import { fromPosterText, hasNoText } from './posterSource.ts'
import { isFactoryEnv } from './photoClass.mjs'
import { findableWithoutCompany } from './locationPrecheck.ts'
/** 판정 전에 꾸밈 글자를 보통 글자로 바꾸는 칸(원문 글·제목·설명·회사·지역 칸). */
const PLAIN_FIELDS = ['source_text', 'title', 'description', 'company', 'location'] as const

export type IntakeJob = Record<string, unknown>
export type Verdict = Record<string, unknown>
export type NameRead = { name?: string; employers?: unknown; shared_from?: unknown } | null
export type AddressesRead = { addresses?: unknown[]; pins?: unknown[] } | null
export type OccupationRead = { code?: string; evidence?: string; title?: string; photo_class?: unknown; not_hiring?: boolean; roles?: unknown } | null
export type PhotoClassRead = { photo_class?: unknown } | null
export type WorkDaysRead = { work_days?: string } | null

/** 엔진이 부르는 기존 부품. null = 지금 부르지 못함(열쇠 없음·AI 오류·장애) — 보류 사유가 된다. */
export type IntakeDeps = {
  readCompany(text: string): Promise<NameRead>
  readWorkplace(text: string, company: string): Promise<NameRead>
  readAddresses(text: string, site: string[]): Promise<AddressesRead>
  readOccupation(title: string, text: string): Promise<OccupationRead>
  /** 사진 분류만(직업코드가 이미 있는 글). 못 부르면 null — 분류 칸은 비워 두고(등록·공개는 막지 않음) 다음 채우기가 이어서 한다. */
  readPhotoClass?(title: string, text: string): Promise<PhotoClassRead>
  readWorkDays(text: string): Promise<WorkDaysRead>
  readPoster(url: string): Promise<string | null>
  /** 원문 주소 읽기만(지도 조회 없음) — 다시 판독에서 포스터 글자가 새 주소를 주는지 볼 때 */
  readAddress(input: Record<string, unknown>): Promise<Verdict>
  precheck(input: Record<string, unknown>): Promise<Verdict>
  /** 직업분류 판독기의 판(read-occupation-ai OCCUPATION_READ_VERSION). 이미 코드가 붙어 들어온 공고(보류 줄 다시 확인 등)는 같은 판으로 읽은 코드만 다시 쓴다. */
  occupationVersion?: string
}

// 사유 구분 — crawler/ingest_gateway.py와 같은 글자(보류함 줄이 같은 사유로 보이게).
export const DEFERRED_REASONS = new Set(['google_quota', 'provider_quota', 'precheck_unavailable', 'precheck_not_configured', 'provider_failed', 'poster_read_failed',
  'company_ai_unavailable', 'occupation_ai_unavailable', 'address_ai_unavailable'])
export const LOCATION_UNFOUND_REASONS = new Set(['approximate_only', 'not_found', 'outside_original_province', 'no_location_text'])
/** 사람 확인 대기(판단 보류 review — 자동 재검색·재판정 없이 관리자가 정함, 대표 2026-12-21 #1681 3단계):
 *  위치를 끝까지 확정하지 못함(LOCATION_UNFOUND_REASONS — 대표 2026-12-23, 예전 '제외'를 바꿈) /
 *  location_ambiguous = 같은 이름의 장소가 여러 곳이라 위치를 자동 확정하지 못함(못 찾음 '제외'로 끝내지 않음) /
 *  occupation_inconsistent = 같은 원문의 지난 판정과 이번 판정의 직업 대분류가 다름(등록 가능으로 넘기지 않음). */
export const REVIEW_REASONS = new Set([...LOCATION_UNFOUND_REASONS, 'location_ambiguous', 'occupation_inconsistent'])
/** 지도 판정 근거 중 '같은 이름 후보가 여러 곳' — companyPlaceSearch.pickCompanyPlace의 사유 글자(제공처 이름 뒤). */
const AMBIGUOUS_PLACE = /:(?:short_name_ambiguous|multiple_typo_name|multiple_shared_name|shared_name_unclear|multiple_no_street|multiple_no_street_match|multiple_same_street)$/
const HOOK_UNAVAILABLE = new Set(['precheck_unavailable', 'precheck_not_configured'])
/** 공고 하나에서 다루는 사진 수 상한 — 수집 사진 복사(api/_lib/intake-runtime.mjs storePostImages)와 같은 값(그쪽이 이 값을 쓴다). */
export const IMAGE_LIMIT = 5

/** 판정 결과. register = 등록할 공고(지점이 여럿이면 지점마다 하나), held = 지금 확인 못 함(보류함 held), review = 사람 확인(위치를 확정 못 함·판정 불일치, 보류함 review),
 *  refused = 보관하지 않는 수집 금지(회사 이름 없음·수수료 소개소 등 — 원본 이력에만). */
/** 근무지 하나(대표 2026-12-17 판정 구조 개선 ①): 위치 확인이 확정한 좌표·근거를 근무지 번호(id)에 묶는다 — 저장 직전 묶음(intake-store buildPayload)은
 *  주소 글자를 다시 맞춰 보지 않고 이 번호로 좌표를 넘긴다. 주소 표현이 바뀌어도(근무지 줄 정리·더 자세한 주소) 같은 근무지의 확정 좌표가 따라간다. */
export type Workplace = { id: string; address: string; point: Record<string, unknown> | null }
/** 등록하지 못한 지점: 한도·장애로 지금 확인 못 함(2026-12-14, held) 또는 끝까지 위치를 확정하지 못함(대표 2026-12-23, review — 사람 확인). 보류 줄로 남길 그 지점의 공고(job)를 엔진이 그 업체·근무지 번호로 만들어 준다(대표 2026-12-17:
 *  다른 업체·다른 지점 공고를 복사해 만들지 않게). */
export type DeferredBranch = { address: string; reason: string; job: IntakeJob; verdict?: Verdict }
/** 한 원문에 고용주가 여럿일 때(②) 업체별 판정 결과 — 보고용(회사 이름·판정 종류·사유). */
export type PartResult = { company: string; kind: string; reason?: string; jobs?: number }

export type IntakeResult =
  | { kind: 'register'; jobs: IntakeJob[]; verdict: Verdict; unfound: string[]; deferred: DeferredBranch[]; parts?: PartResult[]
      /** 위치 확인이 처음 확정한 근무지(번호·좌표) 사본 — 저장 직전 묶음과 번호별로 대조하는 기준(무저장 검증) */
      workplaces?: Workplace[] }
  | { kind: 'held'; reason: string; job: IntakeJob; verdict?: Verdict }
  | { kind: 'review'; reason: string; job: IntakeJob; verdict: Verdict }
  | { kind: 'refused'; reason: string; job: IntakeJob; verdict: Verdict }

export type Unregistered = Exclude<IntakeResult, { kind: 'register' }>

class Stop extends Error {
  readonly reason: string
  readonly verdict: Verdict
  constructor(reason: string, verdict: Verdict = {}) { super(reason); this.reason = reason; this.verdict = verdict }
}

const str = (v: unknown) => (v == null ? '' : String(v))
const foldText = (v: unknown) => str(v).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
const texts = (...xs: unknown[]) => xs.map(str).filter((x) => x.trim()).join('\n')
/** AI가 답했는데 값이 없었던 읽기의 입력(job._ai_asked) — 저장 때 지문만 원본 기록에 남겨(intake-store buildPayload) 저장 뒤 보충이 같은 입력을 다시 묻지 않게 한다.
 *  오류(못 부름)는 적지 않는다 — 다음 실행에서 다시 물어야 하므로. */
const asked = (job: IntakeJob, key: 'occupation' | 'work_days', input: string) => {
  job._ai_asked = { ...((job._ai_asked as Record<string, string> | undefined) ?? {}), [key]: input }
}
const workRows = (job: IntakeJob) => (Array.isArray(job.work_locations) ? job.work_locations : [])
  .filter((w): w is Record<string, unknown> => !!w && typeof w === 'object' && str((w as Record<string, unknown>).raw_address).trim() !== '')
const workAddresses = (job: IntakeJob) => workRows(job).map((w) => str(w.raw_address).trim())
// 읽을 사진: https 주소, 또는 우리 저장소 경로(보류할 때 우리 저장소로 옮긴 페이스북 사진 — 받을 주소는 부품(intakeDeps)이 만든다). 그 밖의 주소(http 등)는 읽지 않는다.
const posters = (job: IntakeJob) => (Array.isArray(job.images) ? job.images : [])
  .filter((x): x is string => typeof x === 'string' && x.trim() !== '' && (/^(?:https:\/\/|data:image\/)/.test(x) || !/^[a-z][a-z0-9+.-]*:/i.test(x))).slice(0, IMAGE_LIMIT)

/** 회사 이름을 사이트 칸이 아니라 원문에서 읽는 공고(지금은 Facebook) — 입구 _company_read_from_text와 같다. */
const companyFromText = (job: IntakeJob) => job._company_from_text === true || str(job.description).startsWith('[source:facebook] ')

function labelMerged(job: IntakeJob, row: Record<string, unknown>): boolean {
  const regions = row.matched_recruitment_regions
  if (Array.isArray(regions) && regions.length > 1) return true
  const rows = (Array.isArray(job.work_locations) ? job.work_locations : []).filter((w) => w && typeof w === 'object')
  return rows.length === 1 && Array.isArray(job.recruitment_regions) && job.recruitment_regions.length > 1
}

/** 위치 확인에 보내는 원문 — 입구 precheck_input과 같다. */
export function precheckInput(job: IntakeJob): Record<string, unknown> {
  return {
    company: job._company_from_text ? '' : str(job.company),
    location: str(job.location),
    addresses: workAddresses(job),
    label_merged: workRows(job).map((w) => labelMerged(job, w)),
    source_text: str(job.source_text),
    poster_text: str(job._poster_text),
    workplace: str(job._workplace_name),
    ...(Array.isArray(job._ai_addresses) ? { ai_addresses: [...job._ai_addresses] } : {}),
    ...(Array.isArray(job._pins) ? { pins: job._pins } : {}),
    recheck: job._recheck === true,
    ...(job._park_pin === true ? { park_pin: true } : {}),
    ...(job._no_company === true ? { no_company: true } : {}),
    place_ai: true,   // 규칙이 모두 못 찾은 근무지의 지도 후보를 AI가 고른다 — 모든 수집원(대표 2026-12-25, 12-24 'Zalo만'을 넓힘)
    // 이미 등록된 공고의 위치 보완(locate)만 사이트 칸 여러 줄을 그대로 둔다 — 새 공고(decide)는 지점별로 나눈다(감사 F5)
    ...(job._keep_site_rows === true ? { keep_site_rows: true } : {}),
  }
}

/** 실행 하나 안에서 같은 원문을 AI에 두 번 묻지 않는다(지점 여러 개·다시 판독). */
export class IntakeEngine {
  private memo = new Map<string, Promise<unknown>>()
  private deps: IntakeDeps
  constructor(deps: IntakeDeps) { this.deps = deps }

  private once<T>(key: string, f: () => Promise<T>): Promise<T> {
    if (!this.memo.has(key)) this.memo.set(key, f())
    return this.memo.get(key) as Promise<T>
  }

  // 처음 받은 답은 보존한다. 포스터를 더 읽었을 때는 최종 가공값만 갱신한다.
  private async read<T>(job: IntakeJob, key: string, call: () => Promise<T>): Promise<T> {
    const result = await this.once(key, call)
    if (result && typeof result === 'object' && 'initial' in result) {
      const field = key.split('\n', 1)[0]
      const reads = (job._reads ??= {}) as Record<string, { initial: unknown; processed: unknown }>
      const { initial, ...processed } = result
      reads[field] = { initial: reads[field]?.initial ?? initial, processed }
    }
    return result
  }

  /** 포스터 글자 — 같은 사진은 실행 하나에서 한 번만 읽는다(회사 이름·주소·다시 판독, 기존 공고 보완의 사본들이 같은 사진을 다시 읽지 않게). */
  private poster(url: string): Promise<string | null> {
    return this.once(`poster\n${url}`, () => this.deps.readPoster(url))
  }

  /** 읽은 사진 글자를 사진 값별로 공고에 적어 둔다(job._poster_reads) — 저장 전 완성(포스터 대조)이 같은 사진을 다시 읽지 않게. */
  private remember(job: IntakeJob, url: string, text: string): void {
    job._poster_reads = { ...((job._poster_reads as Record<string, string> | undefined) ?? {}), [url]: text }
  }

  /** 사진 하나를 읽는다. 못 읽으면(사진 받기·판독 오류) '지금 확인 못 함' — 다음에 다시. */
  private async mustRead(job: IntakeJob, url: string): Promise<string> {
    const text = await this.poster(url)
    if (text == null) throw new Stop('poster_read_failed')
    this.remember(job, url, text)
    return text
  }

  private async company(job: IntakeJob): Promise<void> {
    if (!companyFromText(job)) return
    const ask = async (text: string) => {
      const got = await this.read(job, `company\n${text}`, () => this.deps.readCompany(text))
      if (got == null) throw new Stop('company_ai_unavailable')
      return str(got.name).trim()
    }
    const body = str(job.source_text)
    let name = body.trim() ? await ask(body) : ''
    if (!name && !job._poster_text) {
      // 글에 없으면 사진을 차례로 읽는다(최대 IMAGE_LIMIT장) — 회사 이름이 나온 사진에서 멈춘다. AI에는 원문 + 지금까지 읽은 사진 글자를 준다(답은 준 글자에 그대로 있어야 인정 — 판독기 규칙 그대로).
      const read: string[] = []
      for (const url of posters(job)) {
        read.push(await this.mustRead(job, url))
        job._poster_text = texts(...read)
        name = await ask(texts(body, job._poster_text))
        if (name) break
      }
    }
    // 이름이 없으면 여기서 버리지 않고 표시만 한다 — 공단 공장 글인지(직업분류 읽기)는 위치 확인 직전에 정한다(대표 2026-12-24, location).
    if (!name) { job.company = ''; job._no_company = true; return }
    job.company = name
    job._company_from_text = false
  }

  /** 실제 근무지 이름(소개소 글의 매장·공장) — 지도 검색어에만. 새로 읽혔으면 true. */
  private async workplace(job: IntakeJob): Promise<boolean> {
    const body = texts(job.source_text, job._poster_text)
    if (!body.trim() || job._workplace_name) return false
    const company = str(job.company)
    const got = await this.read(job, `workplace\n${company}\n${body}`, () => this.deps.readWorkplace(body, company))
    if (got == null) throw new Stop('company_ai_unavailable')
    const name = str(got.name).trim()
    if (name) job._workplace_name = name
    return !!name
  }

  /** 근무지 주소 AI 읽기. 읽은 목록이 바뀌었으면 true.
   *  지점 공고(branch_location — 보류한 지점의 다시 확인·기존 글의 새 지점)는 이미 읽어 정한 그 지점 하나만 판정한다: 원문 전체를 다시 읽어
   *  다른 지점까지 등록 후보로 만들지 않고 AI도 다시 부르지 않는다(2026-12-16 감사 F3). 원문은 판독 근거로 그대로 둔다(회사·직업분류·근무일은 원문 전체로). */
  private async addresses(job: IntakeJob): Promise<boolean> {
    const branch = str(job.branch_location).trim()
    if (branch) {
      const before = JSON.stringify(job._ai_addresses ?? null)
      job._ai_addresses = [branch]
      return before !== JSON.stringify(job._ai_addresses)
    }
    const body = texts(job.source_text, job._poster_text)
    const site = workAddresses(job)
    if (!body.trim() && !site.length) return false
    const got = await this.read(job, `addresses\n${JSON.stringify([body, site])}`, () => this.deps.readAddresses(body, site))
    if (got == null) throw new Stop('address_ai_unavailable')
    const list = (got.addresses ?? []).filter((a): a is string => typeof a === 'string' && a.trim() !== '').map((a) => a.trim())
    const before = JSON.stringify(job._ai_addresses ?? null)
    const pinsChanged = JSON.stringify(job._pins) !== JSON.stringify(got.pins)
    job._pins = got.pins
    job._ai_addresses = list
    return pinsChanged || before !== JSON.stringify(list)
  }

  private async occupation(job: IntakeJob): Promise<void> {
    const text = str(job.source_text) || str(job.description), title = str(job.title)
    const version = str(this.deps.occupationVersion)
    const prior = str(job.occupation_code).trim()
    // 이미 붙은 코드(보류 줄에 남긴 지난 판독)는 같은 판독기 판으로 읽은 것만 다시 쓴다 — 지시문이 바뀐 뒤 예전 판독의 잘못된 코드가
    //  다시 확인 때 그대로 등록되지 않게(2026-12-16 ATINO 의류 매장 계산원이 사무직 코드로 남은 사례). 판이 같으면 다시 묻지 않는다(정상 판독 재사용).
    if (str(job.occupation_code).trim() && str(job.occupation_evidence).trim() && str(job._occupation_v) === version) {
      // 코드가 이미 있어도 사진 분류가 없으면 채운다(사진 배정은 저장된 분류만 쓴다 — 대표 2026-12-14). 못 부르면 비워 두고 공개·등록은 막지 않는다.
      if (!job.photo_class && this.deps.readPhotoClass) {
        const pc = await this.read(job, `photoclass\n${text || title}`, () => this.deps.readPhotoClass!(title, text))
        if (pc?.photo_class) job.photo_class = pc.photo_class
      }
      return
    }
    const fromText = companyFromText(job)
    const got = await this.read(job, `occupation\n${title}\n${text}`, () => this.deps.readOccupation(title, text))
    if (got == null) throw new Stop('occupation_ai_unavailable')
    if ((got as { not_hiring?: unknown }).not_hiring === true) job._not_hiring = true
    const code = str(got.code).trim(), evidence = str(got.evidence).trim()
    job.occupation_code = code && evidence ? code : null
    job.occupation_evidence = code && evidence ? evidence : null
    // 모집 직무 목록(세부 코드 + 원문 글자 그대로의 직무 이름) — DB 중복 판정(dedupe_private.verdict)이 같은 지점의 최신 공고를 가를 때만 쓴다(대표 2026-12-18). 화면에 나가지 않는다.
    const roles = Array.isArray(got.roles) ? got.roles.filter((r): r is { code: string; role: string } => typeof r?.code === 'string' && typeof r?.role === 'string').map((r) => ({ code: r.code, role: r.role })) : []
    job.occupation_roles = job.occupation_code && roles.length ? roles : null
    // 같은 원문의 지난 판정(보류 줄에 남은 예전 판의 코드)과 대분류가 다르면 판정 불일치 — 어느 쪽도 맞다고 고르지 않고 사람 확인으로(대표 2026-12-21).
    if (prior && job.occupation_code && occupationGroup(prior) !== occupationGroup(job.occupation_code)) job._occupation_inconsistent = `${prior}→${str(job.occupation_code)}`
    if (version) job._occupation_v = version
    if (!job.photo_class && got.photo_class) job.photo_class = got.photo_class
    // 사이트 칸이 없는 원문 글(Facebook 등 — 회사 이름도 AI가 읽는 글)은 제목도 같은 읽기의 직무 이름(원문 글자 그대로)을 쓴다 —
    // 수집기의 첫 줄 규칙은 주소·'BẮC NINH TUYỂN DỤNG GẤP' 같은 줄을 제목으로 잡았다(2026-12-14 10건 시험). 직무 이름을 못 받으면 수집기 제목 그대로.
    // 세부 코드를 못 골라도(큰 묶음만·분류 불가) 원문이 직무를 적었으면 제목으로 쓴다 — 코드 판독 성공과 제목 추출은 따로다(2026-12-16 Trung Nguyên).
    const aiTitle = str(got.title).trim()
    if (aiTitle && fromText) { job.title = aiTitle; job._title_from_ai = true }
    // 분류 불가면 물은 입력 지문을 남긴다 — 저장된 제목으로 계산해 저장 뒤 보충(occupation-fill)이 같은 글을 다시 묻지 않게(제목만 AI 직무 이름으로 바뀐 경우 포함).
    if (!job.occupation_code) asked(job, 'occupation', `${str(job.title)}|${text}`)
  }

  /** 제목이 주소뿐인 줄이면(AI가 읽은 근무지 주소 안에 제목 전체가 들어 있음 — 수집기 첫 줄 규칙이 주소 줄을 잡은 경우) 같은 직업분류 읽기의 근거 구절(원문 글자 그대로)을 제목으로 쓴다.
   *  AI가 직무 이름을 준 공고·근거가 없는 공고는 그대로 — 원문에 없는 직무를 만들지 않는다(2026-12-16 Trung Nguyên). 새 판독·글자 규칙 없이 이미 읽은 두 결과만 맞춰 본다. */
  private titleNotAddress(job: IntakeJob, fromText: boolean): void {
    if (!fromText || job._title_from_ai === true) return
    const title = foldText(job.title), evidence = str(job.occupation_evidence).trim()
    const read = [...(Array.isArray(job._ai_addresses) ? job._ai_addresses : []), str(job.location)].map(foldText).filter(Boolean)
    if (!title || !evidence || !read.some((a) => a.includes(title))) return
    job.title = evidence
    const asks = job._ai_asked as Record<string, string> | undefined
    if (asks?.occupation) asked(job, 'occupation', `${evidence}|${str(job.source_text) || str(job.description)}`)
  }

  /** 근무일은 선택 항목 — 못 부르면 빈칸 그대로(등록을 막지 않음, 입구와 같음). */
  private async workDays(job: IntakeJob): Promise<void> {
    if (str(job.work_days).trim()) return
    const text = texts(str(job.source_text) || str(job.description), job._poster_text)
    if (!text.trim()) return
    const got = await this.read(job, `workdays\n${text}`, () => this.deps.readWorkDays(text))
    const days = got == null ? '' : str(got.work_days).trim()
    if (days) job.work_days = days
    else if (got != null) asked(job, 'work_days', text)
  }

  /** 위치를 못 찾았을 때 원문을 한 번 다시 판독 — 새 근거가 나올 때만 한 번 더 묻는다(한 번만). */
  private async reread(job: IntakeJob, verdict: Verdict): Promise<Verdict> {
    if (verdict.findable === true || !LOCATION_UNFOUND_REASONS.has(str(verdict.reason) || 'not_found') || job._location_reread) return verdict
    let fresh = false
    const [url] = posters(job)
    const text = url && !job._poster_text ? await this.poster(url) : null
    if (text) {
      this.remember(job, url!, text)
      const before = (await this.deps.readAddress(precheckInput(job))) ?? {}
      job._poster_text = text
      const after = (await this.deps.readAddress(precheckInput(job))) ?? {}
      const seen = (r: Verdict) => JSON.stringify([str(r.location), (r.addresses as unknown[] ?? []).map(str), (r.locations as unknown[] ?? []).map(str)])
      fresh = Object.keys(after).length > 0 && !HOOK_UNAVAILABLE.has(str(after.reason)) && seen(after) !== seen(before)
    }
    if (!job._no_company && await this.workplace(job)) fresh = true
    if (text && await this.addresses(job)) fresh = true
    if (!fresh) return verdict
    job._location_reread = true
    return (await this.deps.precheck(precheckInput(job))) ?? {}
  }

  /** 수집 첫 단계 = 위치 확인. 회사 이름·주소 읽기를 먼저 동시에, 근무지 이름은 회사 이름 뒤에. */
  /** beforeMap: 지도 검색 직전 확인(채용 글 아님·판정 불일치면 사유) — 지도·장소 호출을 쓰기 전에 멈춘다(비용). */
  private async location(job: IntakeJob, beforeMap?: () => Promise<string | null>): Promise<Verdict> {
    await Promise.all([this.company(job), this.addresses(job)])
    if (job._no_company) {
      // 회사 이름을 찾으며 읽은 사진 글자에 공단이 있을 수 있다
      if (job._poster_text) await this.addresses(job)
    } else await this.workplace(job)
    const out = beforeMap ? await beforeMap() : null
    if (out) throw new Stop(out)
    // 공단 위치 핀은 새 공고의 공장 글에만(대표 2026-12-24 "공단은 상관없는데 식당은 곤란해") — 이미 등록된 공고의 위치 보완(beforeMap 없음)은 그대로다.
    if (beforeMap && factoryJob(job)) job._park_pin = true
    if (job._no_company && !(job._ai_addresses as string[] | undefined)?.some((a) => findableWithoutCompany(a, job._park_pin === true))) throw new Stop('no_company_text')
    let verdict = (await this.deps.precheck(precheckInput(job))) ?? {}
    if (verdict.reason === 'no_company_text' && !job._no_company) {
      const [url] = posters(job)
      if (url) {
        job._poster_text = await this.mustRead(job, url)
        await this.addresses(job)
        verdict = (await this.deps.precheck(precheckInput(job))) ?? {}
      }
    }
    verdict = await this.reread(job, verdict)
    if (job._reads) job._location_result = {
      addresses: job._ai_addresses, company: verdict.company, location: verdict.location,
      stores: verdict.stores, reason: verdict.reason, trace: verdict.trace,
    }
    if (verdict.findable !== true) {
      const reason = str(verdict.reason) || 'not_found'
      // 같은 이름의 장소가 여러 곳이면(원래 성을 넓혀 후보가 늘어난 경우 포함) 자동 확정도 '못 찾음' 제외도 하지 않고 사람 확인으로(대표 2026-12-21).
      const codes = Array.isArray((verdict.trace as Record<string, unknown> | undefined)?.reasons) ? ((verdict.trace as Record<string, unknown>).reasons as unknown[]).map(str) : []
      throw new Stop(LOCATION_UNFOUND_REASONS.has(reason) ? unfoundReason(reason, codes) : reason, verdict)
    }
    job._workplaces = workplacesOf(verdict, job._segment)
    const checked = str(verdict.location).trim()
    applyReadAddresses(job, verdict.addresses)
    if (checked && !workAddresses(job).length) job.location = checked
    applySingleWorkplace(job, verdict, checked)
    if (str(verdict.company).trim()) job.company = str(verdict.company).trim()
    if (verdict.agency === true) {
      job.recruitment_type = 'agency'
      if (str(verdict.workplace_key).trim()) job.agency_workplace_key = str(verdict.workplace_key).trim().slice(0, 120)
    }
    return verdict
  }

  /** 위치 확인만(이미 등록된 공고의 상세 주소 보완) — 사본을 고쳐 돌려준다. deferred = 지금 확인 못 함. 기존 다중 근무지 줄은 나누지 않는다(keep_site_rows).
   *  새 지점은 여기가 아니라 새 공고 판정(decide)으로 간다(감사 F2). */
  async locate(original: IntakeJob): Promise<{ found: true; job: IntakeJob; verdict: Verdict } | { found: false; reason: string; deferred: boolean; verdict: Verdict }> {
    const job: IntakeJob = { ...structuredClone(original), _keep_site_rows: true }
    try {
      return { found: true, job, verdict: await this.location(job) }
    } catch (e) {
      if (!(e instanceof Stop)) throw e
      return { found: false, reason: e.reason, deferred: DEFERRED_REASONS.has(e.reason), verdict: e.verdict }
    }
  }

  /** 직업분류만(코드가 없는 기존 공고 보완) — 사본에 채워 돌려준다. null = 지금 AI를 못 부름. */
  async classify(original: IntakeJob): Promise<IntakeJob | null> {
    const job: IntakeJob = structuredClone(original)
    try {
      await this.occupation(job)
      return job
    } catch (e) {
      if (!(e instanceof Stop)) throw e
      return null
    }
  }

  /** 사진 분류만(직업코드는 이미 있는 기존 공고 보완). null = 지금 AI를 못 부름 → 분류 칸은 비워 두고 다음에. */
  async classifyPhoto(job: IntakeJob): Promise<unknown | null> {
    if (job.photo_class) return job.photo_class
    if (!this.deps.readPhotoClass) return null
    const text = str(job.source_text) || str(job.description), title = str(job.title)
    const pc = await this.read(job, `photoclass\n${text || title}`, () => this.deps.readPhotoClass!(title, text))
    return pc?.photo_class ?? null
  }

  /** 원문 주소 읽기만(지도 조회 없음). */
  readAddressOnly(job: IntakeJob): Promise<Verdict> {
    return this.deps.readAddress(precheckInput(job)).then((r) => r ?? {})
  }

  /** 사진만 있는 글(대표 2026-12-23 "사진만 있는 공고도 받아야지" — Zalo 채용 방 글 대부분이 포스터뿐): 사진 글자를 차례로 읽어(최대 IMAGE_LIMIT장) 원문으로 쓴다.
   *  그 뒤는 글 있는 공고와 같은 판정이다. 못 읽으면 보류, 글자가 없으면 수집 안 함. 글이 있거나 사진이 없는 글은 그대로 돌려준다.
   *  받는 곳은 연락처·마감 사전 검사보다 먼저 부른다(연락처가 포스터에만 있다). 같은 사진은 한 번만 읽는다. */
  async withPosterText(original: IntakeJob): Promise<{ job: IntakeJob; stop?: Unregistered }> {
    if (!hasNoText(original) || !posters(original).length) return { job: original }
    const job = structuredClone(original)
    try {
      const read: string[] = []
      for (const url of posters(job)) read.push(await this.mustRead(job, url))
      const text = texts(...read)
      if (!text.trim()) return { job, stop: { kind: 'refused', reason: 'poster_no_text', job, verdict: {} } }
      return { job: fromPosterText(job, text) }
    } catch (e) {
      return { job, stop: stopped(e, job) }
    }
  }

  /** 새 공고 하나를 판정한다. 원본(job)은 바꾸지 않는다. 직업분류·근무일은 위치와 상관없어 위치 확인과 동시에 읽는다.
   *  한 원문에 서로 다른 고용주가 여럿이면(②, 대표 2026-12-17) 업체마다 그 업체의 글 부분 + 공통 부분으로 따로 판정한다 —
   *  회사 이름·근무지·직무·급여·연락처가 섞이지 않게. 업체 구분은 회사 이름 읽기와 같은 AI 호출이 답한다(추가 호출 없음, scripts/ocr/read-company-ai.mjs). */
  async decide(input: IntakeJob): Promise<IntakeResult> {
    // 꾸밈 글자(수학 굵은 글꼴·전각)는 판정 전에 보통 글자로 — AI 답의 원문 대조가 떨어지지 않게(대표 2026-12-17 ⑤). 원문 보관은 이 전에 끝나 원래 글자로 남고,
    //  받은 글(input)은 바꾸지 않는다(바꿀 글자가 있을 때만 사본).
    const plain = Object.fromEntries(PLAIN_FIELDS.flatMap((k) => (typeof input[k] === 'string' && plainLetters(input[k] as string) !== input[k] ? [[k, plainLetters(input[k] as string)]] : [])))
    let original = Object.keys(plain).length ? { ...input, ...plain } : input
    const read = await this.withPosterText(original)
    if (read.stop) return read.stop
    original = read.job
    const parts = original._segment == null ? await this.employerParts(original) : []
    if (parts.length > 1) return this.decideParts(original, parts)
    return this.decideOne(original)
  }

  /** 원문을 고용주별 글 부분으로 나눈다. 고용주가 하나이거나 나눌 근거(원문 글자 그대로의 시작 구절)가 없으면 빈 목록. AI를 못 부르면 빈 목록(뒤 회사 이름 읽기가 같은 호출로 보류를 정한다). */
  private async employerParts(job: IntakeJob): Promise<string[]> {
    const body = str(job.source_text)
    if (!companyFromText(job) || !body.trim()) return []
    const got = await this.read(job, `company\n${body}`, () => this.deps.readCompany(body))
    return got ? employerSegments(body, (got as { employers?: unknown }).employers, (got as { shared_from?: unknown }).shared_from) : []
  }

  private async decideParts(original: IntakeJob, parts: string[]): Promise<IntakeResult> {
    const results: IntakeResult[] = []
    for (const [i, text] of parts.entries()) {
      results.push(await this.decideOne({ ...structuredClone(original), source_text: text, description: `[source:facebook] ${text}`, _segment: i + 1 }))
    }
    const report: PartResult[] = results.map((r) => ({ company: str(r.kind === 'register' ? r.jobs[0]?.company : r.job.company), kind: r.kind,
      ...(r.kind === 'register' ? { jobs: r.jobs.length } : { reason: r.reason }) }))
    // 한 업체라도 '지금 확인 못 함'이면 글 전체를 보류한다 — 다음에 같은 글을 다시 판정해 업체별로 나눈다(일부만 등록하고 나머지를 잃지 않게).
    // 보류·제외는 원래 글 전체로 남긴다 — 다시 확인 때 글 전체를 다시 판정해 업체별로 나눈다(업체 부분만 남겨 다른 업체를 잃지 않게)
    const whole = (r: Exclude<IntakeResult, { kind: 'register' }>) => ({ ...r, job: structuredClone(original) })
    const held = results.find((r) => r.kind === 'held')
    if (held) return whole(held as Exclude<IntakeResult, { kind: 'register' }>)
    const regs = results.filter((r): r is Extract<IntakeResult, { kind: 'register' }> => r.kind === 'register')
    const reviews = results.filter((r): r is Extract<IntakeResult, { kind: 'review' }> => r.kind === 'review')
    if (!regs.length) return whole(reviews[0] ?? (results[0] as Exclude<IntakeResult, { kind: 'register' }>))
    // 일부 업체만 등록되면 사람 확인이 필요한 업체는 그 업체의 글 부분으로 자기 보류 줄을 갖는다(대표 2026-12-23 — 등록된 업체에 가려 사라지지 않게)
    const open: DeferredBranch[] = reviews.map((r) => { const address = str(r.job.location).trim() || `e${str(r.job._segment)}`
      return { address, reason: r.reason, verdict: r.verdict, job: { ...r.job, branch_location: address } } })
    // 업체 공고는 지점 공고처럼 자기 지점 글자(branch_location)를 갖는다 — 원본 보관함의 원래 글 줄과 섞이지 않게. 업체 순번(_segment)은 저장 때 원본 식별자에 쓴다(intake-store segmentIdentity).
    const jobs = regs.flatMap((r) => r.jobs.map((j) => ({ ...j, branch_location: str(j.branch_location).trim() || str(j.location).trim() })))
    return { kind: 'register', jobs, verdict: regs[0]!.verdict, unfound: regs.flatMap((r) => r.unfound),
      deferred: [...regs.flatMap((r) => r.deferred), ...open], parts: report, workplaces: regs.flatMap((r) => r.workplaces ?? []) }
  }

  private async decideOne(original: IntakeJob): Promise<IntakeResult> {
    const job: IntakeJob = structuredClone(original)
    const fromText = companyFromText(job)  // 회사 이름 읽기가 끝나면 표지가 바뀌므로 먼저 본다
    const occRead = Promise.allSettled([this.occupation(job)]).then(([r]) => r)
    const sideReads = Promise.all([occRead, Promise.allSettled([this.workDays(job)]).then(([r]) => r)])
    // 직업분류는 회사·주소 판독과 동시에 읽고, 지도 검색 전에 채용 글 아님·판정 불일치면 멈춘다 — 수집하지 않을 공고에 지도 호출을 쓰지 않는다.
    // 분류를 못 읽었으면(장애) 여기서 막지 않고 기존 흐름(위치 확인 뒤 보류)으로 간다.
    const beforeMap = async () => { const r = await occRead
      if (r.status === 'rejected' && job._no_company) throw r.reason   // 공장 글인지 모르면 이름 없는 글을 버리지 않고 보류
      return r.status === 'fulfilled' ? outOfScope(job) : null }
    let verdict: Verdict
    try {
      verdict = await this.location(job, beforeMap)
    } catch (e) {
      const [occ] = await sideReads
      // 채용 글 아님·판정 불일치는 위치 결과와 상관없이 그 사유로 끝낸다 — 다시 확인할 일이 아니다.
      const out = occ.status === 'fulfilled' ? outOfScope(job) : null
      return out ? scoped(out, job, e instanceof Stop ? e.verdict : {}) : stopped(e, job)
    }
    const [occ] = await sideReads
    if (occ.status === 'rejected') return stopped(occ.reason, job)
    const out = outOfScope(job)
    if (out) return scoped(out, job, verdict)
    this.titleNotAddress(job, fromText)
    const unfound = (Array.isArray(verdict.unfound) ? verdict.unfound : []).map(str).map((x) => x.trim()).filter(Boolean)
    // 한도·장애로 지금 확인 못 한 지점(2026-12-14): 찾은 지점은 등록하고 이 지점만 받는 곳이 지점별로 보류한다.
    // 보류 지점의 공고는 이 판정(이 업체의 글 부분)의 공고에서 만든다 — 업체·근무지 번호가 그 지점 자기 것(위치 확인이 붙인 번호, 업체 순번 포함)
    const prefix = job._segment != null && str(job._segment) ? `e${str(job._segment)}-` : ''
    const deferred: DeferredBranch[] = (Array.isArray(verdict.deferred_stores) ? verdict.deferred_stores : [])
      .map((d) => ({ address: str((d as Record<string, unknown>)?.address).trim(), reason: str((d as Record<string, unknown>)?.reason).trim(),
        id: str((d as Record<string, unknown>)?.workplaceId).trim(), verdict: undefined as Verdict | undefined }))
      .filter((d) => d.address && DEFERRED_REASONS.has(d.reason))
      .concat(unfoundBranches(verdict))
      .map((d) => { const { _workplaces: _w, ...own } = structuredClone(job)
        return { address: d.address, reason: d.reason, ...(d.verdict ? { verdict: d.verdict } : {}), job: { ...own, location: d.address, work_locations: [{ raw_address: d.address }],
          branch_location: d.address, _workplace: { id: d.id ? prefix + d.id : null, point: null } } } })
    // 근무지(①): 위치 확인 한 번의 결과로 근무지마다 번호를 붙여 좌표를 묶었다(location → workplacesOf). 공고마다 자기 근무지 하나를 들고 간다.
    const workplaces = (Array.isArray(job._workplaces) ? job._workplaces : []) as Workplace[]
    const initial = structuredClone(workplaces)
    delete job._workplaces
    // 새 공고는 사이트 칸이 여러 줄이어도 찾은 지점마다 독립 공고(감사 F5 — 예전에는 칸 줄 수로 묶었다. 기존 다중 근무지 공고 보호는 위치 확인의 keep_site_rows가 맡는다)
    const jobs = workplaces.length > 1
      ? workplaces.map((w) => ({ ...job, location: w.address, work_locations: [{ raw_address: w.address }], branch_location: w.address, _workplace: { id: w.id, point: w.point } }))
      : [{ ...job, _workplace: workplaces[0] ? { id: workplaces[0].id, point: workplaces[0].point } : null }]
    return { kind: 'register', jobs, verdict, unfound, deferred, workplaces: initial }
  }
}

/** 찾은 지점과 함께 나왔지만 끝까지 위치를 확정하지 못한 지점(대표 2026-12-23) — 다른 지점 공고에 합치거나 버리지 않고 지점마다 사람 확인 보류로 남긴다. */
function unfoundBranches(verdict: Verdict): { address: string; reason: string; id: string; verdict: Verdict | undefined }[] {
  return (Array.isArray(verdict.unfound_stores) ? verdict.unfound_stores : []).map((u) => {
    const s = (u ?? {}) as Record<string, unknown>
    const reasons = (Array.isArray(s.reasons) ? s.reasons : []).map(str)
    return { address: str(s.address).trim(), reason: unfoundReason('not_found', reasons), id: str(s.workplaceId).trim(),
      verdict: { findable: false, addresses: [str(s.address).trim()], trace: { reasons, google_candidates: s.google_candidates } } as Verdict | undefined }
  }).filter((d) => d.address && d.reason !== PARK_UNNAMED)
}
/** 같은 이름의 장소가 여러 곳이거나 어느 공단인지 안 적힌 주소면 location_ambiguous, 아니면 원래 사유. */
// 근무지가 '공단 + 지역 이름'뿐이라 어느 공단인지 모르는 글("KCN Thái Nguyên")은 보류하지 않고 수집하지 않는다(대표 2026-12-25 "아예 그냥 수집 자체를 하지 마").
const PARK_UNNAMED = 'park_unnamed'
const unfoundReason = (reason: string, codes: string[]) => (codes.includes(`address:${PARK_UNNAMED}`) ? PARK_UNNAMED : codes.some((c) => AMBIGUOUS_PLACE.test(c)) ? 'location_ambiguous' : reason)

/** 위치 확인 결과의 근무지(대표 2026-12-17 ①): 위치 확인 단계가 대상마다 붙인 번호와, 그 번호로 묶어 돌려준 확정 좌표(verdict.workplaces)를 그대로 쓴다 —
 *  주소 글자로 좌표를 맞춰 보지 않는다. 한 글을 업체별로 나눴으면(②) 번호 앞에 업체 순번을 붙여 업체끼리 번호가 겹치지 않게 한다. */
export function workplacesOf(verdict: Verdict, segment?: unknown): Workplace[] {
  const prefix = segment != null && str(segment) ? `e${str(segment)}-` : ''
  return (Array.isArray(verdict.workplaces) ? verdict.workplaces : [])
    .filter((w): w is Record<string, unknown> => !!w && typeof w === 'object' && str((w as Record<string, unknown>).id).trim() !== '')
    .map((w) => ({ id: prefix + str(w.id), address: str(w.address).trim(),
      point: w.point && typeof w.point === 'object' ? w.point as Record<string, unknown> : null }))
}

/** 고용주별 글 부분(②): AI가 답한 업체마다의 시작 구절(원문 글자 그대로)로 원문을 자른다. 첫 업체 앞의 글(머리)과 공통 뒷부분(shared_from부터 — 연락처 등 모든 업체에 해당)은
 *  모든 부분에 붙인다. 시작 구절이 원문에 없거나 순서가 어긋나거나 업체가 하나뿐이면 나누지 않는다(빈 목록 — 글 하나로 판정). */
export function employerSegments(body: string, employers: unknown, sharedFrom: unknown): string[] {
  const list = Array.isArray(employers) ? employers : []
  if (list.length < 2) return []
  const text = body.normalize('NFC'), fold = text.toLowerCase()
  const at = (phrase: unknown) => { const p = str(phrase).normalize('NFC').trim(); return p.length >= 3 ? fold.indexOf(p.toLowerCase()) : -1 }
  const starts = list.map((e) => at((e as Record<string, unknown>)?.start))
  if (starts.some((x) => x < 0) || starts.some((x, i) => i > 0 && x <= starts[i - 1]!)) return []
  const shared = at(sharedFrom)
  const tailAt = shared > starts[starts.length - 1]! ? shared : text.length
  const head = text.slice(0, starts[0]).trim(), tail = text.slice(tailAt).trim()
  const names = new Set(list.map((e) => str((e as Record<string, unknown>)?.name).trim().toLowerCase()))
  if (names.size < 2) return []
  return starts.map((s, i) => [head, text.slice(s, i + 1 < starts.length ? starts[i + 1] : tailAt).trim(), tail].filter(Boolean).join('\n'))
}

/** 수집 대상 직무(대표 2026-12-22 — 12-14 A안 폐기): 직업분류 대분류로 수집 대상을 가르지 않는다(전문가·기술자·사무·관리자 모두 수집).
 *  대분류는 같은 원문의 지난 판정과의 일관성 검사(occupation_inconsistent)에만 쓴다. */
export function occupationGroup(code: unknown): string {
  const head = str(code).trim().charAt(0)
  return /\d/.test(head) ? head : ''
}
/** 공단 위치를 쓸 공장·창고 글인가 — 같은 AI 읽기가 답한 근무환경(photo_class.env)으로 정한다. 근무환경을 모르면(AI가 읽을 때마다 답이 갈린다) 서비스·판매직(5)만 아니면 된다 —
 *  공단 위치는 근무지에 공단 이름이 적힌 글에만 쓰이므로, 공단에서 엔지니어·관리자·사무직을 뽑는 글도 공장 글이다(대표 2026-12-25). 업무를 모르면 쓰지 않는다. */
function factoryJob(job: IntakeJob): boolean {
  const env = str((job.photo_class as { env?: unknown } | null | undefined)?.env)
  return env ? isFactoryEnv(env) : /^[1-4678]|^93/.test(str(job.occupation_code))
}

function outOfScope(job: IntakeJob): string | null {
  // 채용 글이 아님(③, 대표 2026-12-17 — 학원·상품·서비스 광고 등): 직업분류와 같은 AI 읽기가 답한다(추가 호출 없음). 수집 대상 밖과 같은 길로 지도 호출 전에 멈춘다.
  if (job._not_hiring === true) return 'not_job_posting'
  if (job._occupation_inconsistent) return 'occupation_inconsistent'
  return null
}

/** 수집 대상 판정의 결과 — 판정 불일치는 사람 확인(review), 채용 글 아님은 수집 안 함. */
function scoped(reason: string, job: IntakeJob, verdict: Verdict): IntakeResult {
  return REVIEW_REASONS.has(reason) ? { kind: 'review', reason, job, verdict } : { kind: 'refused', reason, job, verdict }
}

function stopped(e: unknown, job: IntakeJob): Unregistered {
  if (!(e instanceof Stop)) throw e
  if (REVIEW_REASONS.has(e.reason)) return { kind: 'review', reason: e.reason, job, verdict: e.verdict }
  if (DEFERRED_REASONS.has(e.reason)) return { kind: 'held', reason: e.reason, job, verdict: e.verdict }
  return { kind: 'refused', reason: e.reason, job, verdict: e.verdict }
}

/** 위치 확인 서버가 읽은 근무지 칸 주소로 줄을 맞춘다 — 입구 with_read_addresses. */
function applyReadAddresses(job: IntakeJob, read: unknown): void {
  if (!Array.isArray(job.work_locations) || !Array.isArray(read)) return
  let i = 0
  job.work_locations = job.work_locations.map((w) => {
    const row = w && typeof w === 'object' ? (w as Record<string, unknown>) : null
    const raw = row ? str(row.raw_address).trim() : ''
    if (!row || !raw) return w
    const got = str(read[i++]).trim()
    if (got && got !== raw && ((raw.startsWith(got) && raw.slice(got.length).trimStart().startsWith(',')) || coversAddress(got, raw))) {
      return { ...row, raw_address: got, ...(row.normalized_address ? { normalized_address: got.toLowerCase() } : {}) }
    }
    return w
  })
}

/** 사이트 칸 한 줄 + 본문의 다른 근무지 가운데 한 곳만 찾았고 그곳이 칸과 다른 곳이면 그곳을 근무지로 — 입구 apply_single_workplace.
 *  위치 확인이 좌표를 확정한 근무지가 한 곳이고 그 주소가 사이트 칸 글자와 다르면(AI가 원문에서 읽은 더 자세한 주소 — 예: 칸 'KCN Quế Võ', 원문 'Lô C2, KCN Quế Võ')
 *  같은 곳이어도 확정한 주소를 근무지 줄로 쓴다: 확정 좌표는 그 주소 글자로 저장 뒤 위치 쓰기에 이어지므로(buildPayload·bindIntakePoints),
 *  칸 글자를 남기면 확보한 좌표가 버려지고 저장 뒤 칸 글자로 다시 검색했다(2026-12-16 LG·JMT 사례). 다른 지점 좌표는 쓰지 않는다(한 곳일 때만). */
function applySingleWorkplace(job: IntakeJob, verdict: Verdict, checked: string): void {
  const stores = (Array.isArray(verdict.stores) ? verdict.stores : []).map(str).map((x) => x.trim()).filter(Boolean)
  const rows = workRows(job)
  if (rows.length !== 1) return
  const raw = str(rows[0]!.raw_address).trim()
  const pinned = [...new Set((Array.isArray(verdict.points) ? verdict.points : [])
    .map((p) => str((p as Record<string, unknown>)?.address).trim()).filter(Boolean))]
  const place = (stores.length === 1 && stores[0] === checked && !samePlace(raw, checked) ? checked : '')
    || (stores.length <= 1 && pinned.length === 1 && pinned[0] !== raw ? pinned[0]! : '')
  if (!place || place === raw) return
  job.work_locations = [{ ...rows[0], raw_address: place, ...(rows[0]!.normalized_address ? { normalized_address: place.toLowerCase() } : {}) }]
  job.location = place
}

// ── 저장 단위 = (글 × 지점) — 일부 실패 원칙(#1503 3-3, 입구 ingest_branches와 같다) ─────────────────────
export type BranchSave = { firstId: number; saved: number[]; failed: { job: IntakeJob; reason: string }[] }

/** 지점마다 따로 저장한다: 한 지점 실패가 나머지 지점 등록을 막지 않는다. 실패한 지점만 보류 사유(branch_register_failed)와 함께 돌려준다 —
 *  받는 쪽이 지점별 보류 줄로 남겨 그 지점만 다시 등록한다(성공한 지점을 다시 쓰지 않음). 전부 실패하면 첫 오류를 그대로 던진다(글을 처리 완료로 세지 않음). */
export async function saveBranches(jobs: IntakeJob[], save: (job: IntakeJob) => Promise<number>): Promise<BranchSave> {
  const saved: number[] = []
  const failures: { job: IntakeJob; error: unknown }[] = []
  for (const job of jobs) {
    try {
      saved.push(await save(job))
    } catch (error) {
      failures.push({ job, error })
    }
  }
  if (!saved.length) throw failures[0]?.error ?? new Error('no_branch_to_save')
  const kind = (e: unknown) => (e instanceof Error ? e.name : typeof e)
  return { firstId: saved[0]!, saved, failed: failures.map((f) => ({ job: f.job, reason: `branch_register_failed: ${kind(f.error)}`.slice(0, 80) })) }
}

// ── AI 과부하(529) 재시도(#1503 3-4) ──────────────────────────────────────────────────────────────
// 실측(2026-12-11 실행 48723807379): 분당 한도 초과(429) 0건, 과부하(529) 4건 — 과부하만 잠깐 기다려 다시 부른다.
// 한도 초과(429)·그 밖의 오류는 다시 부르지 않는다(보류로 넘겨 다음에 — 시간 초과를 보류로 바꿔 3분 기록을 맞추지 않는다).
export const OVERLOAD_WAITS_MS = [2000, 5000, 10000]
const overloaded = (e: unknown) => /\bAI HTTP 529\b/.test(e instanceof Error ? e.message : String(e))

export async function withOverloadRetry<T>(call: () => Promise<T>, waits: number[] = OVERLOAD_WAITS_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await call()
    } catch (e) {
      if (!overloaded(e) || i >= waits.length) throw e
      await sleep(waits[i]!)
    }
  }
}
