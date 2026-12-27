/**
 * 관리자 분류 결과 재사용 — 대표 2026-12-17 「JOBI 관리자 분류 결과 재사용 구조 개선 지시서」.
 *
 * 관리자가 기존 줄 고르기 화면(AdminLinePicks)에서 정한 칸(상세요강 01~07)·복리후생을 기존 기록 표 job_ai_suggestions(model 'lee')에 남기고,
 * 상세요강 만들기(새 등록 api/_lib/intake-finish.mjs · 재판정 scripts/ocr/detail-fill.mjs)와 복리후생 판정(새 등록 · scripts/ocr/ai-classify.mjs)이
 * 이 파일 한 곳의 함수로 같은 결과를 쓴다. 새 표·새 AI 호출·유사 문장 검색 없음.
 *
 *  - 적용 범위(value.scope): 'job'(기본, 이번 공고에만) / 'common'(다음 공고에도) / 'reused'(공통 선택을 다른 공고에 옮겨 단 기록 — 그 공고 몫).
 *  - 해제: status 'rejected'(기록은 남김). 수정: 같은 줄을 다시 고름(새 값·새 시각). 같은 표현은 가장 최근 관리자 결정이 이긴다.
 *  - 출처 구분: 관리자 값은 model 'lee' 줄 + 칸 표의 by 'lee', AI 값은 by 'ai'. AI 쓰기는 model <> 'lee' / decided_by <> 'lee' 조건으로 관리자 값을 못 덮는다.
 *  - 다른 공고에 옮겨 쓰는 조건(공통 선택만): 원문 줄이 글자 그대로 같을 때(대소문자·띄어쓰기·끝 문장부호만 무시 — 숫자·성조·부정어·조건 글자는 그대로 비교).
 *    같은 열쇠(lineKey, 성조 무시)의 줄이 원문에 있는데 글자가 다르면 옮기지 않는다. 복리후생은 기존 검사(guardAiResult — 원문 근거·부정문,
 *    appliedFlags — 복수직무 식사·현금 기숙사)를 다시 통과해야 하고, 직무별로 붙은 줄(「직무 — 줄」)은 공고 전체 칸에 옮기지 않는다.
 *  - 이미 공개된 공고를 한꺼번에 다시 만들지 않는다: 공통 선택은 그 공고가 다음에 판정될 때(새 등록·내용이 바뀐 재판정)만 쓰이고,
 *    다시 만드는 공고는 선택이 붙은 그 공고 하나뿐이다(fill-scope.mjs needsFillSql의 관리자 선택 조건).
 */
import { lineKey, guardAiResult, appliedFlags, BENEFIT_CODES, SECTION_KEYS, type BenefitCode, type SectionKey } from './aiClassifyGuard.ts'
import { splitRoleLine } from './jobRolePresentation.ts'

export const LINE_KIND_FIELD = 'line_kind'
export type PickScope = 'job' | 'common' | 'reused'
export interface PickRow {
  job_id: number | null
  field: string
  evidence: string
  value: unknown
  status: string
  created_at?: string | Date | null
}
export type LineKinds = Record<string, { section: SectionKey; by: 'ai' | 'lee' }>

/**
 * 공고 번호 없는 관리자 결정(대표 2026-12-18 #1633 최종 수정 「공통 분류 결정과 개별 공고 분리」): 예전 관리자 칸(detail_line_kinds 'lee')의 수정·해제는
 * 어떤 공고에도 붙이지 않고 기존 비공개 표 research_artifacts의 한 종류(이 이름, 줄 이름 = 줄 열쇠 lineKey)에 결정 하나로 남긴다 — 새 표·migration 없음.
 * payload = 지금 상태 { line, section, released, at }, meta.history = 지난 상태(지우지 않고 쌓음). 쓰기는 관리자 API(api/_lib/admin-users.js)만 한다.
 * 읽는 쪽은 아래 함수로 공통 결정과 같은 모양(job_id null)으로 바꿔 쓴다 — 어떤 공고의 자기 결정도 아니고, 이 결정 때문에 다시 만드는 공고는 없다
 * (fill-scope adminPickChangedSql은 공고에 붙은 기록만 본다). 그 뒤 판정되는 공고에만 쓰인다.
 */
export const DECISION_ARTIFACT_KIND = 'admin-line-pick'
export function decisionArtifactPicks(rows: Array<{ payload: unknown }> | null | undefined): PickRow[] {
  const out: PickRow[] = []
  for (const r of rows ?? []) {
    const p = (r?.payload && typeof r.payload === 'object' ? r.payload : {}) as { line?: unknown; section?: unknown; released?: unknown; at?: unknown }
    if (typeof p.line !== 'string' || !p.line.trim() || !SECTION_KEYS.includes(p.section as SectionKey)) continue
    out.push({ job_id: null, field: LINE_KIND_FIELD, evidence: p.line, value: { section: p.section, scope: 'common', legacy: true },
      status: p.released === true ? 'rejected' : 'applied_by_lee', created_at: typeof p.at === 'string' ? p.at : null })
  }
  return out
}

/** 표현 비교 열쇠: 대소문자·띄어쓰기·앞의 목록 표시·끝의 마침표류만 무시한다. 숫자·성조·부정어·조건 글자는 그대로 비교한다. */
export const strictLine = (s: unknown) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  .replace(/^[-–—•*+·]+\s*/, '').replace(/[\s.:;,]+$/, '')

export function pickScope(value: unknown): PickScope {
  const scope = value && typeof value === 'object' ? (value as { scope?: unknown }).scope : undefined
  return scope === 'common' || scope === 'reused' ? scope : 'job'
}
const sectionOf = (value: unknown) => {
  const s = value && typeof value === 'object' ? (value as { section?: unknown }).section : undefined
  return SECTION_KEYS.includes(s as SectionKey) ? (s as SectionKey) : null
}
const active = (r: PickRow) => r.status !== 'rejected'
const at = (r: PickRow) => (r.created_at ? Date.parse(String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at)) : 0) || 0
const latest = (rows: PickRow[]) => rows.reduce<PickRow | null>((best, r) => (!best || at(r) >= at(best) ? r : best), null)
const rawLines = (source: string) => String(source ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

/** 이 공고 원문에 공통 선택의 표현이 글자 그대로 있는가 — 같은 열쇠의 줄이 하나라도 다르게 적혀 있으면(성조·숫자 등) 옮기지 않는다. */
function sameExpressionIn(source: string, evidence: string) {
  const key = lineKey(evidence)
  const hits = rawLines(source).filter((l) => lineKey(l) === key)
  return hits.length > 0 && hits.every((l) => strictLine(l) === strictLine(evidence))
}

/**
 * 상세요강 만들기에 넘길 줄 칸 표. base = 기존 칸 표(detail_line_kinds: AI 'ai' + 예전 관리자 'lee'), picks = 관리자 기록(job_ai_suggestions model 'lee').
 * 순서: 이 공고에서 정한 관리자 결정(범위 무관, 해제면 관리자 값 없음) > 공통 관리자 결정(가장 최근, 해제면 없음 — 예전 'lee' 칸도 함께 해제) > 기존 칸 표.
 * jobId = null이면 새 공고(자기 결정 없음). source = 이 공고 원문(+포스터 글자) — 공통 결정은 표현이 글자 그대로 같을 때만.
 */
export function adminLineKinds(base: LineKinds, picks: PickRow[], jobId: number | null, source: string): LineKinds {
  const out: LineKinds = { ...base }
  const byKey = new Map<string, PickRow[]>()
  for (const p of picks) {
    if (p.field !== LINE_KIND_FIELD || !sectionOf(p.value) || !String(p.evidence ?? '').trim()) continue
    const k = lineKey(p.evidence)
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k)!.push(p)
  }
  for (const [k, rows] of byKey) {
    const own = latest(rows.filter((r) => jobId != null && r.job_id === jobId))
    const common = latest(rows.filter((r) => pickScope(r.value) === 'common'))
    const decided = own ?? common
    if (!decided) continue
    if (!active(decided)) { if (out[k]?.by === 'lee') delete out[k]; continue }
    if (!own && !sameExpressionIn(source, decided.evidence)) continue
    out[k] = { section: sectionOf(decided.value)!, by: 'lee' }
  }
  return out
}

/** 이 공고에서 관리자 칸 결정이 붙은 줄(AI에 다시 묻지 않음 — 추가 AI 호출 없음). */
export function adminDecidedKeys(picks: PickRow[], jobId: number | null, source: string): Set<string> {
  const merged = adminLineKinds({}, picks, jobId, source)
  return new Set(Object.keys(merged))
}

/**
 * 공통으로 정한 복리후생을 이 공고에 옮겨 달 기록. 돌려준 줄은 job_ai_suggestions(model 'lee', status 'suggested', value {scope:'reused', from})로 저장하고,
 * 반영은 기존 관리자 복리후생 반영(scripts/ocr/lee-benefit-picks.mjs)이 한다 — 새 등록·재판정이 같은 길.
 * description = 이 공고의 상세요강 글(직무별 줄 판단·복수직무 식사 판단).
 */
export function adminBenefitReuse(picks: PickRow[], jobId: number | null, source: string, description: string | null | undefined) {
  const roleLines = new Set(String(description ?? '').split(/\r?\n/).map((l) => splitRoleLine(l)).filter((r) => r.role).map((r) => strictLine(r.line)))
  const groups = new Map<string, PickRow[]>()
  for (const p of picks) {
    if (!(p.field in BENEFIT_CODES) || pickScope(p.value) !== 'common' || !String(p.evidence ?? '').trim()) continue
    const g = `${p.field}|${strictLine(p.evidence)}`
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(p)
  }
  const out: Array<{ field: BenefitCode; evidence: string; from: number }> = []
  for (const rows of groups.values()) {
    const pick = latest(rows)!
    if (!active(pick)) continue
    const code = pick.field as BenefitCode
    const line = rawLines(source).find((l) => strictLine(l) === strictLine(pick.evidence))
    if (!line) continue
    const hit = line.replace(/^[-–—•*+·]+\s*/, '')   // 근거는 원문 글자 그대로(앞 목록 표시만 뗌 — AI 제안·관리자 선택 근거와 같은 모양)
    if (jobId != null && picks.some((p) => p.job_id === jobId && p.field === code && strictLine(p.evidence) === strictLine(hit))) continue   // 이 공고에서 이미 정함(해제 포함)
    if (roleLines.has(strictLine(hit))) continue   // 직무별 조건은 공고 전체 칸에 옮기지 않는다
    const g = guardAiResult({ benefits: [{ code, evidence: hit }] }, { lines: [], source })
    if (!g.benefits.length) continue   // 원문 근거·부정문 검사
    if (code in { shuttle_bus: 1, dormitory: 1, meal_provided: 1 } && !appliedFlags(g.benefits, description).includes(code as 'shuttle_bus')) continue   // 복수직무 식사·현금 기숙사
    if (pick.job_id != null && !out.some((x) => x.field === code && x.evidence === hit)) out.push({ field: code, evidence: hit, from: pick.job_id })
  }
  return out
}

/** 옮겨 단 복리후생 기록 줄(job_ai_suggestions 모양). */
export const reuseRows = (reuse: ReturnType<typeof adminBenefitReuse>) =>
  reuse.map((r) => ({ field: r.field, evidence: r.evidence, value: { scope: 'reused', from: r.from }, role: null, model: 'lee', status: 'suggested' }))
