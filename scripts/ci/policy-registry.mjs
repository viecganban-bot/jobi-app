// 정책 색인(policy/repository-policies.json) 읽기·검사·변경 파일 매핑 — 기존 check-repository-policy(필수 checks)가 부르는 한 곳.
// 정책 원본은 CLAUDE.md·AGENTS.md·docs/decisions이고, 이 색인은 정책 → 코드·시험·결정 이력·작업 큐 이슈를 잇는다(규칙 본문 복사 없음).
// 새 승인 게이트·새 필수 검사 이름·새 워크플로를 만들지 않는다.
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

export const REGISTRY_PATH = 'policy/repository-policies.json'
export const STATUSES = ['정상', '부분', '미구현', '훼손', '충돌']

export function loadRegistry(read = (p) => readFileSync(p, 'utf8')) {
  return JSON.parse(read(REGISTRY_PATH))
}

// 끝이 '/'이면 폴더, '*'가 있으면 그 자리 아무 글자(예: crawler/test_*, src/lib/korea*.test.ts), 그 밖에는 정확한 경로
const hit = (pattern, file) => {
  if (pattern.includes('*')) return new RegExp('^' + pattern.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(file)
  return pattern.endsWith('/') ? file.startsWith(pattern) : file === pattern
}
/** guarded 항목은 파일 이름 글자 또는 {path, tests}(그 파일만의 회귀 시험 목록). */
const guardedPath = (g) => (typeof g === 'string' ? g : g.path)
const guardedTests = (p, g) => (typeof g === 'string' || !g.tests ? p.tests ?? [] : g.tests)

/** 색인 자체의 무결성: 연결된 파일이 실제 있고, 정책 문서 절이 실제 있고, 정상이 아니면 작업 큐 이슈가 있다. */
export function registryProblems(reg, { exists = existsSync, headings = (doc) => readFileSync(doc, 'utf8').split('\n').filter((l) => l.startsWith('## ')),
  decisionFiles = () => { try { return readdirSync('docs/decisions/ko') } catch { return [] } } } = {}) {
  const errors = []
  const seen = new Set()
  for (const p of reg.policies ?? []) {
    const at = `정책 색인 ${p.id ?? '(id 없음)'}`
    if (!/^P-[A-Z0-9-]+$/.test(p.id ?? '')) errors.push(`${at}: id 형식 오류(P-대문자-숫자)`)
    if (seen.has(p.id)) errors.push(`${at}: id 중복`)
    seen.add(p.id)
    if (!p.title) errors.push(`${at}: title 없음`)
    if (!Array.isArray(p.decisions) || !p.decisions.length) errors.push(`${at}: 결정 이력(decisions)이 비어 있음`)
    if (!STATUSES.includes(p.status)) errors.push(`${at}: status는 ${STATUSES.join('·')} 중 하나`)
    if (p.status !== '정상') {
      if (!Number.isInteger(p.issue)) errors.push(`${at}: status가 ${p.status}이면 기존 작업 큐 이슈 번호(issue)가 필요 — 구현·검증 없이 정상으로 바꾸지 않는다`)
      if (!p.gap) errors.push(`${at}: status가 ${p.status}이면 gap(무엇이 빠졌는지)이 필요`)
    }
    let heads = []
    try { heads = headings(p.doc) } catch { errors.push(`${at}: 정책 문서 ${p.doc}를 읽지 못함`) }
    for (const sec of [p.section, ...(p.also_sections ?? [])]) if (heads.length && !heads.some((h) => h.slice(3).trim().startsWith(sec))) errors.push(`${at}: ${p.doc}에 '${sec}'로 시작하는 절이 없음(문서가 단일 원본 — 절 이름이 바뀌면 색인도 같은 PR에서 고침)`)
    for (const f of [...(p.code ?? []), ...(p.tests ?? [])]) if (!f.includes('*') && !exists(f)) errors.push(`${at}: 연결된 파일이 없음 — ${f}(옮기거나 지웠다면 색인을 같은 PR에서 고침)`)
    for (const g of p.guarded ?? []) if (!(p.code ?? []).includes(guardedPath(g))) errors.push(`${at}: guarded ${guardedPath(g)}는 code에도 있어야 함`)
    if ((p.guarded ?? []).length && !(p.tests ?? []).length) errors.push(`${at}: guarded 파일이 있으면 회귀 시험(tests)이 있어야 함`)
  }
  errors.push(...exceptionRegistryProblems(reg, { exists }))
  // 결정 문서(docs/decisions/ko/NNNN-*)는 정책의 decisions(`결정 NNNN`) 또는 unindexed_decisions(사유)에 있어야 한다 — 새 결정 문서가 색인에서 빠지지 않게
  const refs = new Set((reg.policies ?? []).flatMap((p) => (p.decisions ?? []).map((x) => (/결정\s*(\d{4})/.exec(String(x)) ?? [])[1]).filter(Boolean)))
  for (const f of decisionFiles()) {
    const n = (/^(\d{4})-/.exec(f) ?? [])[1]
    if (n && !refs.has(n) && !(reg.unindexed_decisions ?? {})[n]) errors.push(`결정 문서 ${f}: 어느 정책의 decisions(\`결정 ${n}\`)에도 unindexed_decisions(사유)에도 없음 — 새 결정은 같은 PR에서 정책 색인에 편입한다`)
  }
  return errors
}

/** 바뀐 파일이 닿는 정책(코드·시험 연결 기준). */
export function affectedPolicies(reg, files) {
  const out = []
  for (const p of reg.policies ?? []) {
    const hits = files.filter((f) => [...(p.code ?? []), ...(p.tests ?? [])].some((x) => hit(x, f)))
    if (hits.length) out.push({ policy: p, files: hits })
  }
  return out
}

/** 실제 정책 위반 차단: 판정 규칙(guarded 코드)을 고치면서 그 파일의 회귀 시험은 하나도 안 바꾼 PR. */
export function policyTestProblems(reg, files) {
  const errors = []
  for (const p of reg.policies ?? []) {
    for (const g of p.guarded ?? []) {
      const path = guardedPath(g)
      const touched = files.filter((f) => hit(path, f))
      if (!touched.length) continue
      const tests = guardedTests(p, g)
      if (files.some((f) => tests.some((x) => hit(x, f)))) continue
      errors.push(`정책 ${p.id}(${p.doc}「${p.section}」): ${touched.join(', ')} 변경은 회귀 시험(${tests.join(' · ')}) 중 하나가 같은 PR에서 바뀌어야 함 — 사례를 시험에 추가한 뒤 고친다`)
    }
  }
  return errors
}

/** 덧대기 관리(결정 0008): 예외·보정 코드의 단일 관리 영역 = 이 색인의 exceptions 등록부. 항목마다 등록번호(EX-NNN)·원인·적용 범위(경로)·삭제 조건·근거·예외 줄 표시(match) 기록이 있어야 한다.
 *  적용 범위 경로는 실제 있어야 하고(지운 코드의 등록은 같은 PR에서 지움), 근거는 #이슈·결정 NNNN·Lee 날짜 중 하나. */
export const EXCEPTION_ID = /^EX-\d{3}$/
const EXCEPTION_BASIS = /#\d+|결정\s*\d{4}|Lee\s*\d{4}-\d{2}-\d{2}/
export const EXCEPTION_MATCH_MIN = 6
const readOrNull = (f) => { try { return readFileSync(f, 'utf8') } catch { return null } }
export function exceptionRegistryProblems(reg, { exists = existsSync, read = readOrNull } = {}) {
  const errors = []
  const seen = new Set(), seenMatch = new Map()
  const list = reg.exceptions ?? []
  if (!Array.isArray(list)) return ['예외 등록부(exceptions)는 목록이어야 함']
  for (const e of list) {
    const at = `예외 등록부 ${e?.id ?? '(번호 없음)'}`
    if (!EXCEPTION_ID.test(e?.id ?? '')) errors.push(`${at}: 등록번호 형식 오류(EX-숫자 3자리)`)
    if (seen.has(e?.id)) errors.push(`${at}: 등록번호 중복`)
    seen.add(e?.id)
    for (const [k, label] of [['cause', '원인'], ['removal', '삭제 조건']]) if (String(e?.[k] ?? '').trim().length < 6) errors.push(`${at}: ${label}(${k}) 기록이 없거나 너무 짧음`)
    if (!Array.isArray(e?.scope) || !e.scope.length) errors.push(`${at}: 적용 범위(scope) 경로가 없음`)
    else for (const f of e.scope) if (!f.includes('*') && !f.endsWith('/') && !exists(f)) errors.push(`${at}: 적용 범위 파일이 없음 — ${f}(코드를 지웠으면 등록도 같은 PR에서 지움)`)
    if (!EXCEPTION_BASIS.test(String(e?.basis ?? ''))) errors.push(`${at}: 근거(basis)에 #이슈·결정 NNNN·Lee 날짜가 없음`)
    // 개별 예외 단위(Codex P1 보완, Lee 2026-12-04): 항목 하나 = 코드 예외 하나. match = 그 예외 줄에만 있는 글자(공고 번호·비교 값 포함)
    const match = typeof e?.match === 'string' ? e.match.trim() : ''
    if (match.length < EXCEPTION_MATCH_MIN) errors.push(`${at}: 예외 줄 표시(match)가 없거나 너무 짧음(${EXCEPTION_MATCH_MIN}자 이상, 그 예외 줄에만 있는 글자)`)
    else {
      const key = `${match}\u0000${(e.scope ?? []).join(',')}`
      if (seenMatch.has(key)) errors.push(`${at}: ${seenMatch.get(key)}와 같은 예외 줄을 가리킴(한 예외는 한 번만 등록)`)
      seenMatch.set(key, e?.id)
      // 등록 ↔ 코드 대조: 적용 범위 파일(와일드카드 아님) 어디에도 match가 없으면 지운 예외의 등록이 남은 것
      const files = Array.isArray(e?.scope) ? e.scope.filter((f) => !f.includes('*') && !f.endsWith('/')) : []
      const texts = files.map((f) => read(f)).filter((t) => typeof t === 'string')
      const lines = texts.flatMap((t) => t.split('\n')).filter((l) => l.includes(match)).length
      if (texts.length && !lines) errors.push(`${at}: 적용 범위 파일에 예외 줄(match)이 없음 — 예외를 지웠으면 등록도 같은 PR에서 지움`)
      // 등록 1건 = 예외 줄 1개: match가 적용 범위 안 여러 줄에 나오면 그 예외 줄에만 있는 글자가 아니다(흔한 글자로 여러 예외를 덮는 등록 차단)
      if (lines > 1) errors.push(`${at}: 예외 줄 표시(match)가 적용 범위 안 ${lines}줄에 나옴 — 그 예외 줄에만 있는 글자로 적음(등록 1건 = 예외 줄 1개)`)
    }
  }
  return errors
}
/** 예외 줄 검출(approval-gate가 씀 — 한 곳): 공고 번호·id 비교·sb-번호 상수·case 번호. 시험·자료·문서·주석은 제외.
 *  2026-12-03 보완(Lee 승인, #1380 34건 검증): 파이썬 get("id")·["id"] 비교, 번호 목록 in/includes, SQL migration의 `id = 번호`·`id in (번호…)`까지 본다. */
export const isTestOrData = (f) => /(?:^|\/)test_[^/]*\.py$|_test\.py$/.test(f) || /(?:\.test\.|\.fixtures?\.|\.fixture\.|\/tests?\/|\/fixtures?\/)/.test(f) || /\.(?:md|json|sql|ya?ml|txt|csv)$/.test(f)
const ID_KEY = String.raw`(?:\b(?:job_?id|jobId|job\.id|id)\b|\.get\(\s*['"](?:id|job_id)['"]\s*\)|\[\s*['"](?:id|job_id)['"]\s*\])`
const NUM = String.raw`['"]?(?:sb-)?\d{3,}\b`
export const JOB_EXCEPTION = [
  new RegExp(`${ID_KEY}\\s*(?:===?|!==?)\\s*${NUM}`),
  /['"]sb-\d{3,}['"]/,
  /\b(?:case)\s+['"]?(?:sb-)?\d{4,}['"]?\s*:/,
  new RegExp(`${ID_KEY}\\s+(?:not\\s+)?in\\s*[([{]\\s*${NUM}`),                       // 파이썬 id in (번호, …)
  /[[(]\s*['"]?(?:sb-)?\d{4,}['"]?\s*(?:,\s*['"]?(?:sb-)?\d{4,}['"]?\s*)*[\])]\s*\.includes\(\s*[\w.?]*\b(?:id|jobId|job_id)\b/, // [번호, 번호].includes(job.id)
]
// SQL(migration): where id = 4824 / job_id in (4824, 5063). 표 이름·열 이름이 다른 숫자 비교(limit 100 등)는 보지 않는다.
const SQL_JOB_EXCEPTION = [/\b(?:id|job_id)\s*(?:=|<>|!=)\s*'?(?:sb-)?\d{3,}\b/i, /\b(?:id|job_id)\s+(?:not\s+)?in\s*\(\s*'?(?:sb-)?\d{3,}/i]
const COMMENT_LINE = /^(?:\/\/|\*|\/\*|#|--)/
export const isSqlFile = (f) => /\.sql$/.test(String(f ?? ''))
export const isExceptionLine = (t, file = '') => !COMMENT_LINE.test(t) && (isSqlFile(file) ? SQL_JOB_EXCEPTION : JOB_EXCEPTION).some((re) => re.test(t))
/** 예외 검사 대상 파일: 코드(.js/.ts/.py, 시험·자료 제외) + DB migration(.sql) + 워크플로(.yml). 운영 지정 SQL(scripts/ops/jobs)은 정식 입구 1줄 수정 경로라 대상 아님. */
export const exceptionCodeFile = (f) => /^supabase\/migrations\/[^/]+\.sql$/.test(f) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f) || (!isTestOrData(f) && /\.(?:[mc]?[jt]sx?|py)$/.test(f))

/** 검토 필요(자동 판정 불가) — 회사·직종·지역 값을 글자 그대로 비교하는 줄. 공통 규칙인지 임의 예외인지 기계가 가르지 못하므로 빨간불로 막지 않고
 *  checks 경고 + approval-gate 대표 확인으로 넘긴다(Lee 2026-12-03 "자동 판정 불가 항목은 검토 필요로 구분"). typeof 검사·빈 값·정책 자료 파일은 제외. */
const NAME_KEY = String.raw`(?:company(?:_?name|Name)?|employer(?:_?name|Name)?|brand(?:_?name|Name)?|occupation(?:_?code|Code)?|province(?:_?name|Name)?|district|city|region|ward)`
const NAME_REF = String.raw`(?:\b${NAME_KEY}\b|\.get\(\s*['"]${NAME_KEY}['"]\s*\)|\[\s*['"]${NAME_KEY}['"]\s*\])`
const LIT = String.raw`['"\x60](?!(?:string|number|boolean|object|undefined|function|bigint|symbol)['"\x60])[^'"\x60]{1,}['"\x60]`
export const NAME_EXCEPTION = [
  new RegExp(`(?<!typeof\\s+[\\w.?]*)${NAME_REF}\\s*(?:===?|!==?)\\s*${LIT}`),
  new RegExp(`${LIT}\\s*(?:===?|!==?)\\s*[\\w.?]*${NAME_REF}`),
  new RegExp(`${NAME_REF}\\s*\\??\\.(?:includes|startsWith|endsWith|indexOf|startswith|endswith)\\(\\s*${LIT}`),
  new RegExp(`${NAME_REF}\\s+(?:not\\s+)?in\\s*[([{]\\s*${LIT}`),
  new RegExp(`${LIT}\\s+(?:not\\s+)?in\\s+[\\w.]*${NAME_REF}`),
]
// 변수 이름이 일반적이어도(name·v 등) 비교하는 글자 값이 성 이름(정책 자료 policy/province-names.json의 별칭)이거나 회사 표지(công ty·cty·tnhh·jsc…)면 같은 검토 대상
const fold = (v) => String(v).normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim()
let provinceAliases = null
const provinceSet = () => {
  if (provinceAliases) return provinceAliases
  try {
    const j = JSON.parse(readFileSync(new URL('../../policy/province-names.json', import.meta.url), 'utf8'))
    provinceAliases = new Set([...(j.provinces ?? []).flatMap((p) => p.aliases ?? []), ...(j.listing ?? []).map((p) => p.name)].map(fold).filter((a) => a.length >= 3))
  } catch { provinceAliases = new Set() }
  return provinceAliases
}
const COMPANY_MARK = /\b(?:cong ty|cty|tnhh|jsc|co\.?,? ?ltd|corporation|corp)\b/
const VALUE_CMP = new RegExp(`(?:===?|!==?)\\s*(${LIT})|(${LIT})\\s*(?:===?|!==?)|\\.(?:includes|startsWith|endsWith|startswith|endswith)\\(\\s*(${LIT})`, 'g')
const nameValue = (lit) => { const v = fold(lit.slice(1, -1)); return provinceSet().has(v) || COMPANY_MARK.test(v) }
export const isNameExceptionLine = (t) => !COMMENT_LINE.test(t) && (NAME_EXCEPTION.some((re) => re.test(t)) || [...t.matchAll(VALUE_CMP)].some((m) => nameValue(m[1] ?? m[2] ?? m[3])))
/** 덧붙인 줄(+) 중 조건에 맞는 줄. patch가 없으면 빈 목록. */
export const addedLines = (patch) => String(patch ?? '').split('\n').filter((l) => l[0] === '+' && !l.startsWith('+++')).map((l) => l.slice(1).trim())

/** 예외 줄 하나에 적용되는 등록 예외(개별 예외 단위, Codex P1 보완 Lee 2026-12-04): 본문에 적은 번호 중 적용 범위가 그 파일을 덮고
 *  표시(match)가 그 줄에 들어 있는 항목. 파일만 덮는 등록으로 같은 파일의 다른 예외 줄까지 통과시키지 않는다. */
export function exceptionsCovering(reg, ids, file, line) {
  return (reg?.exceptions ?? []).filter((e) => ids.includes(e.id) && (e.scope ?? []).some((s) => hit(s, file))
    && typeof e.match === 'string' && e.match.trim().length >= EXCEPTION_MATCH_MIN && String(line ?? '').includes(e.match.trim()))
}

// ---- 공통 엔진 우회 의심(한 곳 — approval-gate 대표 확인이 씀, Codex P1 보완 Lee 2026-12-04) ----------------------
// 판독 함수(parse·read·extract·detect·normalize·resolve·guess·infer + 급여·주소·회사·직업·전화·지역·위치)를 그 영역 판독 함수가 이미 있는 파일 밖에 새로 만들면
// 같은 판독을 따로 두는 별도 경로 의심이다. 영역의 첫 함수는 표시하지 않는다. 뜻은 기계가 가르지 못해 차단이 아니라 '검토 필요'다.
export const engineCodeFile = (f) => exceptionCodeFile(f) && /\.(?:[mc]?[jt]sx?|py)$/.test(f) && !/\.d\.[cm]?ts$/.test(f)
const ENGINE_DEF = /^(?:export\s+)?(?:async\s+)?(?:function\s+|def\s+|const\s+)_?((?:parse|read|extract|detect|normalize|resolve|guess|infer)\w*?(salary|luong|address|addr|company|employer|occupation|phone|contact|province|district|ward|location|coord)\w*)/i
const engineDomain = (d) => ({ luong: 'salary', addr: 'address', employer: 'company', contact: 'phone', district: 'province', ward: 'province', coord: 'location' }[d.toLowerCase()] ?? d.toLowerCase())
/** 한 줄이 판독 함수 정의면 {name(전체 함수 이름), d}. */
export const engineDef = (t) => { const m = ENGINE_DEF.exec(String(t).trim()); return m ? { name: m[1], d: engineDomain(m[2]) } : null }
/** 영역(d) → 그 영역 판독 함수를 가진 파일들. repo = Map(경로 → 내용). skip(f, 줄번호, 이름)이 참인 줄(이 PR이 새로 만든 정의)은 소유로 세지 않는다. */
export function engineOwners(repo, skip = () => false) {
  const owners = new Map()
  for (const [f, src] of repo) {
    if (!engineCodeFile(f)) continue
    String(src).split('\n').forEach((t, i) => { const x = engineDef(t); if (!x || skip(f, i + 1, x.name)) return; const s = owners.get(x.d) ?? new Set(); s.add(f); owners.set(x.d, s) })
  }
  return owners
}
/** 기준 사본(디스크)의 판독 함수 소유 파일 — approval-gate·approval-checks가 신뢰하는 master 사본에서 읽는다. 읽은 코드 파일이 없으면 null(소유 확인 불가). */
export function engineOwnersFromDisk(cwd = '.') {
  let files
  try { files = execFileSync('git', ['ls-files'], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(engineCodeFile) } catch { return null }
  const repo = new Map()
  for (const f of files) { const t = readOrNull(`${cwd}/${f}`); if (typeof t === 'string') repo.set(f, t) }
  return repo.size ? engineOwners(repo) : null
}
/** 같은 PR의 판독 함수 옮기기 출발지: 이름 → 출발지 수. 출발지 1곳 = 운영 코드 파일(engineCodeFile — 시험·자료 제외, 판독 함수 소유를 세는 것과 같은 기준)
 *  하나에서 그 전체 이름 정의가 실제로 사라진 것(그 파일에 같은 이름을 다시 정의하면 수정이지 옮기기가 아님). changes = [{filename, patch}](파일 경로를 함께 받는다).
 *  옮기기는 출발지 1곳 ↔ 목적지 1곳으로만 대응한다 — engineBypassHits가 목적지 정의 하나마다 출발지 하나를 쓰고, 남는 정의는 기존 엔진 우회 판정(대표 확인)으로 간다(Codex P1 #1406 세 번째, Lee 2026-12-04). */
export function movedEngineNames(changes) {
  const out = new Map()
  for (const c of changes) {
    if (!c || typeof c !== 'object' || !engineCodeFile(c.filename)) continue
    const ls = String(c.patch ?? '').split('\n')
    const names = (sign) => new Set(ls.filter((l) => l[0] === sign && !l.startsWith(sign.repeat(3))).map((l) => engineDef(l.slice(1))?.name).filter(Boolean))
    const added = names('+')
    for (const n of names('-')) if (!added.has(n)) out.set(n, (out.get(n) ?? 0) + 1)
  }
  return out
}
/** 덧붙인 줄 중 공통 엔진 우회 의심 정의. owners가 null이면(소유 확인 불가) 새 판독 함수는 모두 검토 대상(닫힌 방향).
 *  옮기기(moved — movedEngineNames의 출발지 수)는 목적지 정의 하나가 출발지 하나를 쓰고 대상에서 빠진다(#1171 블록 경계 정리 ef0b51bd 재생 오탐).
 *  moved는 한 PR의 모든 파일에 같은 것을 넘긴다(쓴 출발지는 줄어듦) — 출발지보다 많은 목적지 정의는 엔진 우회 대상. */
export function engineBypassHits(file, lines, owners, moved = new Map()) {
  if (!engineCodeFile(file)) return []
  const out = []
  for (const t of lines) {
    const x = engineDef(t); if (!x) continue
    if ((moved.get(x.name) ?? 0) > 0) { moved.set(x.name, moved.get(x.name) - 1); continue }
    if (!owners) { out.push({ ...x, owners: [] }); continue }
    const o = owners.get(x.d)
    if (o?.size && !o.has(file)) out.push({ ...x, owners: [...o] })
  }
  return out
}

/** 색인에 연결된 회귀 시험이 실제로 CI에서 도는지(정적): src·api *.test.ts는 run-tests.mjs 전체 실행, supabase/tests는 이름 규칙 실행, 그 밖(crawler·scripts)은 워크플로에 이름이 있어야 한다. */
export function testsWiredProblems(reg, { workflowText }) {
  const errors = []
  for (const p of reg.policies ?? []) for (const t of p.tests ?? []) {
    if (t.includes('*')) continue
    if (/^(?:src|api)\/.+\.test\.ts$/.test(t) || /^supabase\/tests\//.test(t)) continue
    const base = t.split('/').pop()
    if (!workflowText.includes(base)) errors.push(`정책 색인 ${p.id}: 연결된 회귀 시험 ${t}가 어떤 워크플로에서도 실행되지 않음 — 시험이 안 도는데 정책이 지켜진다고 볼 수 없다(워크플로에 연결하거나 색인에서 뺀다)`)
  }
  return errors
}

/** 색인 상태 변경 방지: 정상이 아니던 정책을 정상으로 바꾸려면 구현·검증 증거가 있어야 한다 — ① 그 정책의 회귀 시험이 같은 PR에서 추가·변경되거나
 *  ② PR 설명에 `- 정책 확인된 구현: ` 대신 `- 정책 검증: P-ID — #N` 줄이 있고 #N이 병합된 PR이며 그 PR이 이 정책의 회귀 시험 파일을 바꿨다(mergedFiles(N)).
 *  정책을 색인에서 빼려면 규정 문서도 같은 PR에서 바뀌어야 한다. */
export function registryTransitionProblems(base, head, files, { body = '', mergedFiles = () => [] } = {}) {
  const errors = []
  const headById = new Map((head.policies ?? []).map((p) => [p.id, p]))
  for (const b of base?.policies ?? []) {
    const h = headById.get(b.id)
    if (!h) {
      if (!files.some((f) => /^(?:CLAUDE\.md|AGENTS\.md|docs\/decisions\/)/.test(f))) errors.push(`정책 색인 ${b.id}: 색인에서 뺄 때는 규정 문서(CLAUDE.md·AGENTS.md·docs/decisions)의 변경이 같은 PR에 있어야 함(정책을 조용히 지우지 않는다)`)
      continue
    }
    if (b.status !== '정상' && h.status === '정상') {
      const inThisPr = files.some((f) => (h.tests ?? []).some((x) => hit(x, f)))
      const m = new RegExp(`^\\s*-\\s*정책 검증:\\s*${h.id}\\s*—\\s*#(\\d+)`, 'm').exec(body)
      const viaMerged = m ? mergedFiles(Number(m[1])).some((f) => (h.tests ?? []).some((x) => hit(x, f))) : false
      if (!inThisPr && !viaMerged) errors.push(`정책 색인 ${b.id}: ${b.status} → 정상으로 바꾸려면 그 정책의 회귀 시험(${(h.tests ?? []).join(' · ')}) 중 하나가 같은 PR에서 바뀌거나, PR 설명에 \`- 정책 검증: ${b.id} — #병합된PR번호\`(그 PR이 이 정책의 시험을 바꾼 병합 PR)가 있어야 함(구현·검증 증거 없이 정상으로 바꾸지 않는다)`)
    }
  }
  return errors
}

/** 작업 지시 글에서 정책을 찾는다: 글에 적힌 정책 ID, 없으면 정책의 keywords가 들어 있는 것. */
export function policiesForText(reg, text = '') {
  const t = String(text)
  const ids = new Set(t.match(/\bP-[A-Z0-9-]+\b/g) ?? [])
  const lower = t.toLowerCase()
  return (reg.policies ?? []).filter((p) => ids.has(p.id) || (p.keywords ?? []).some((k) => lower.includes(String(k).toLowerCase())))
}

/** 자동 제공(확인 누락 보완): 바뀐 파일과 관련된 정책·결정 이력·작업 큐를 사람이 읽는 글로. */
export function policyNotice(affected) {
  if (!affected.length) return ''
  return ['관련 확정 정책(자동 — policy/repository-policies.json):', ...affected.map(({ policy: p, files }) =>
    `- ${p.id} ${p.title} [${p.status}${p.issue ? ` #${p.issue}` : ''}] — ${p.doc}「${p.section}」 ${p.decisions.join('·')} / 시험 ${(p.tests ?? []).join(' · ') || '없음'} / 닿은 파일 ${files.join(', ')}`)].join('\n')
}
