// Deterministic, evidence-backed CI subset of AGENTS.md / CLAUDE.md.
// Semantic UI review, approval intent and live DB correctness require separate gates.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { isApprovedMigration, MANIFEST_PATH } from './approved-migrations.mjs'
import { STRICT_PATHS, OWNER, skipLines } from './decision-approval-gate.mjs'
export { skipLines }
import { resolveBase as prResolveBase } from './ci/effective-base.mjs'
import { loadRegistry, registryProblems, policyTestProblems, registryTransitionProblems, testsWiredProblems, affectedPolicies, policyNotice, REGISTRY_PATH } from './ci/policy-registry.mjs'
export { effectiveBase } from './ci/effective-base.mjs'
import { mkdtempSync, writeFileSync, unlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// STATUS 보호(보고 위조 대상): STATUS.md·scripts/status/는 대표 승인이 있어도 예외 없이 막는다.
// status-*.yml 워크플로는 여기서 막지 않는다 — 대표 공식 Approve 판정은 기존 approval-gate(decision-approval-gate.mjs, .github/ = 검사·보호 장치)가 한 곳에서 한다(S1, Lee 2026-11-20).
const PROTECTED = [/^STATUS\.md$/, /^scripts\/status\//]
// 결정 0002(Lee 2026-10-18): 검사 통과한 migration은 자동 적용. 단 데이터 삭제·되돌리기 어려운 변경은 Lee 판단 →
// migration은 아래 DESTRUCTIVE_SQL이 들어 있을 때만 막는다(새 표·함수·트리거 추가는 통과).
const DESTRUCTIVE_SQL = /^\+(?!\s*--).*\b(?:drop\s+(?:table|column|schema|policy)|truncate\b|delete\s+from\b|alter\s+table\b[^;]*\bdrop\b)/im
// S1(Lee 2026-11-20 확정): STRICT 경로라는 이유만으로 이 검사를 실패시키지 않는다. STRICT 목록(STRICT_PATHS)은 decision-approval-gate.mjs 한 곳에 있고,
// approval-gate가 그 경로를 대표 공식 Approve 대상으로 판정한다(4대 보고 강제·두 번째 독립 검토 강제는 Lee 2026-11-21 폐지 — needsSecondReview 지움).
// 비밀값 파일·파괴적 DB·STATUS 보호·원문 URL 노출 검사는 그대로.
const SECRETS = [
  /(^|\/)\.env(?:\..+)?$/i, /\.(?:pem|p12|pfx|key)$/i,
  /(^|\/)(?:credentials|secrets)\.json$/i,
]
// #728 S2 정답 보호: 정답 파일(사례 원문·기대값)을 바꾼 PR은 변경 전 사본을 변경 후 코드로 돌려 판정 기준이 바뀌었는지 본다(아래 standardChangeProblems).
// 보호 대상 = 원문→값·칸·업종·위치·사진을 판정하는 '의미 정답' 시험과 사례 자료(src/lib 시험 85개 중 이름 목록, 화면·저장소·지도 조작 같은 인프라 시험은 제외).
// 새 판정 모듈의 시험을 만들면 여기 이름을 더한다(목록은 줄이지 않는다).
// 방법 변경(Lee 2026-11-12 승인 ②, GPT 재현: 새 의미 시험이 이름 목록에 없으면 보호 안 됨 — 실제로 r2Oracle·r2Industry·r2Inspect·industrialPark가 빠져 있었다):
// 이름 목록(보호할 것)을 지우고 반대로 한다 — src/lib 시험과 사례 자료는 기본이 보호 대상이고, 판정과 무관한 화면·저장소·지도 조작 시험만 아래 INFRA_TESTS에서 뺀다.
// 새 시험을 만들면 목록을 건드리지 않아도 자동으로 보호된다(빠뜨릴 수 없음).
export const INFRA_TESTS = ['accountRoles', 'applyAction', 'adminJobDraft', 'fetchJobsData', 'fitPins', 'googleQuotaCache', 'homeDiscovery', 'homeMapFilters',
  'homeMapSalary', 'homeMapSearch', 'imageResize', 'inViewOnce', 'jobAlerts', 'jobDetailView', 'jobSearchMenu', 'mapPlace', 'mapPushPin', 'mapR1', 'mapSummary',
  'nearbyFacilities', 'postJobForm', 'recommendStorage', 'vnAdminVersion', 'sourceTag', 'recruitColumns']
// 같은 종류의 정답이 있는 다른 곳도 포함: DB 규칙 시험(supabase/tests/*.test.mjs, PGlite), OCR 시험(scripts/ocr/*.test.mjs), 크롤러 시험(crawler/test_*.py).
const ANSWER_FILES = [new RegExp(`^src\\/lib\\/(?!(?:${INFRA_TESTS.join('|')})\\.test\\.ts$)[A-Za-z0-9]+\\.test\\.ts$`), /^src\/lib\/[A-Za-z0-9]+\.fixtures?\.ts$/, /^scripts\/repro\/.+\.repro\.ts$/,
  /^supabase\/tests\/[^/]+\.test\.mjs$/, /^scripts\/ocr\/[^/]+\.test\.mjs$/, /^crawler\/test_[^/]+\.py$/]
const isAnswerFile = (p) => ANSWER_FILES.some((re) => re.test(p))
const SOURCE_EXPOSURE = /\b(?:source_url|sourceUrl|originalJobUrl|externalPostingUrl)\b/
const SRC_EXPOSURE_PATH = /^src\/(?:pages|components|context|lib)\//

const STOP = new Set(['const', 'export', 'import', 'from', 'true', 'false', 'null', 'undefined', 'return', 'function', 'assert', 'string', 'number', 'expected', 'result', 'test', 'tests', 'case', 'with', 'this', 'that', 'when', 'then', 'else', 'type', 'name', 'value', 'values', 'line', 'lines', 'file', 'files'])
export const tokensOf = (text) => new Set((String(text).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((t) => !STOP.has(t)))
// 2026-12-06 대표 지시(통제 구조 A·B): 정답 시험의 변경 전(BASE) 사본이 변경 후 코드에서 판정 실패(assert)하거나 시험에 건너뛰기 줄을 넣으면 = 기존 기준 변경.
// 기준 변경은 '대표가 승인한 규정'과 이어질 때만 통과한다: ① #번호 = 병합된 PR + 저장소 주인(대표) Approve + 규정 문서(CLAUDE.md·AGENTS.md·RULES_CORE·docs/decisions)를 바꿈
// + 그 규정 변경이 이번 정답 파일의 정책(정책 색인 tests에 그 파일이 있는 정책의 문서 절)과 같은 절이다(정책에 없으면 낱말 2개 겹침을 보조로) ② 결정 NNNN = 결정 문서가 있고 낱말 겹침(보조).
// 단순 오류 이슈 번호·날짜·원문 인용·작업자 설명은 기준 변경 근거가 아니다(기술적 호환성·일반 수정에는 기존 근거 규칙 그대로).
export const RULE_DOC = (f) => /^(?:CLAUDE\.md|AGENTS\.md|\.claude\/RULES_CORE\.md|docs\/decisions\/.+)$/.test(f)
const policiesForAnswer = (registry, file) => (registry?.policies ?? []).filter((p) => (p.tests ?? []).includes(file) || (p.guarded ?? []).some((g) => typeof g === 'object' && (g.tests ?? []).includes(file)))
export function standardChangeProblems(body, files, patches, resolve = {}, registry = null) {
  const marks = body.split('\n').filter((l) => /기대값 변경 근거:/.test(l)).map((l) => l.slice(l.indexOf('기대값 변경 근거:') + '기대값 변경 근거:'.length)).join('\n')
  const where = files.join(', ')
  const changed = files.map((p) => (patches[p] ?? '').split('\n').filter((l) => /^[+-]/.test(l) && !/^(?:\+\+\+|---)/.test(l)).join('\n')).join('\n')
  const mine = tokensOf(changed + ' ' + files.join(' '))
  const overlap = (record) => { const t = tokensOf(record); return [...mine].filter((x) => t.has(x)).length }
  const sections = [...new Set(files.flatMap((f) => policiesForAnswer(registry, f).flatMap((p) => [p.section, ...(p.also_sections ?? [])])))].filter(Boolean)
  const ok = [], bad = []
  // 이 PR이 같은 정책 절의 규정 문서를 함께 바꾸면(규칙과 구현을 같은 PR로 — CLAUDE.md 「승인 대상 판정」) 그 규정 변경이 근거다: 규정 문서는 approval-gate가 대표 Approve 없이는 병합하지 않는다.
  const self = resolve.selfRule
  if (self?.ruleDocs?.length && (sections.length ? sections.some((sec) => (self.sections ?? []).includes(sec)) : overlap(self.ruleText ?? '') >= 2)) return []
  for (const m of marks.matchAll(/#(\d+)/g)) {
    const n = Number(m[1])
    if (resolve.self && n === resolve.self) { bad.push(`#${n}은 이 PR 자신`); continue }
    const pr = resolve.pr?.(n)
    if (!pr) { bad.push(`#${n}: 병합된 PR이 아니거나 조회 실패`); continue }
    if (!pr.merged) { bad.push(`#${n}: 병합되지 않은 PR`); continue }
    if (!pr.leeApproved) { bad.push(`#${n}: 대표 Approve가 없는 PR`); continue }
    if (!pr.ruleDocs?.length) { bad.push(`#${n}: 규정 문서를 바꾸지 않은 PR(규정 승인 근거가 아님)`); continue }
    const linked = sections.length ? sections.some((sec) => (pr.sections ?? []).includes(sec)) : overlap(pr.ruleText ?? '') >= 2
    ;(linked ? ok : bad).push(linked ? `#${n}` : `#${n}: 승인된 규정 변경이 이번 정답의 정책 절(${sections.join('·') || '정책 색인 없음 — 낱말 겹침 2개 미만'})과 이어지지 않음`)
  }
  for (const m of marks.matchAll(/결정\s*(\d{4})/g)) {
    const rec = resolve.decision?.(m[1])
    if (!rec) bad.push(`결정 ${m[1]} 문서를 못 찾음`)
    else if (overlap(rec) < 2) bad.push(`결정 ${m[1]} 문서가 바뀐 줄·파일과 이어지지 않음(겹치는 낱말 2개 미만)`)
    else ok.push(`결정 ${m[1]}`)
  }
  if (ok.length) return []
  return [`${where}: 기존 정답 시험의 판정 기준이 바뀜(변경 전 시험이 변경 후 코드에서 실패 또는 시험에 건너뛰기 추가) — '기대값 변경 근거:'에 대표가 승인한 규정 PR(#번호, 병합·대표 Approve·같은 정책 절의 규정 문서 변경) 또는 결정 번호가 있어야 함. 단순 오류 이슈·날짜·인용·작업자 설명은 인정하지 않음${bad.length ? ' — ' + bad.join(' / ') : ''}`]
}
// 변경 전 시험 실행 결과 분류: 통과 = pass / 불러오기·문법·없는 내보내기 같은 기술적 호환성 실패 = compat / 그 밖(판정 assert 실패) = assert.
export const COMPAT_FAILURE = /ERR_MODULE_NOT_FOUND|Cannot find module|does not provide an export named|SyntaxError|ERR_UNSUPPORTED|is not a function|is not defined|is not a constructor/
export function classifyBaseRun(status, output) { return status === 0 ? 'pass' : COMPAT_FAILURE.test(String(output)) ? 'compat' : 'assert' }
function runBaseCopy(file) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs', file], { encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 })
  return classifyBaseRun(r.status, `${r.stdout}\n${r.stderr}`)
}

export function evaluateFiles(paths, body = '', patches = {}, options = {}) {
  const errors = []
  const changed = new Set(paths)
  const hasTest = (re) => paths.some(p => re.test(p))
  for (const path of paths) {
    if (PROTECTED.some(re => re.test(path)))
      errors.push(path + ': STATUS 보호 규정 위반 — STATUS.md·scripts/status/ 직접 수정은 대표 승인이 있어도 금지')
    if (/^supabase\/migrations\//.test(path) && DESTRUCTIVE_SQL.test(patches[path] ?? '') && !options.approvedMigrations?.has(path))
      errors.push(path + ': 데이터 삭제·되돌리기 어려운 DB 변경은 Lee 판단 필요(결정 0002 예외)')
    if (SECRETS.some(re => re.test(path)))
      errors.push(path + ': 로컬 환경파일·비밀키 저장 금지')
  }
  // 경로 → 회귀 시험 규칙(상세 분류·길찾기·좌표·상세·카드·지도·한국 화면)은 정책 색인(policy/repository-policies.json)의 guarded 항목으로 옮겼다(같은 규칙을 두 곳에 두지 않음).
  // 11-07 Lee "읽기는 한 곳에서, 틀린 공고는 사례를 시험에 추가 → 함수 수정"(회사·주소·급여): 함수를 고치면 그 시험 파일에
  // 새 사례(eq 줄)가 더해져야 한다. 사례 없이 규칙만 덧대는 수정을 막는다(#666, #661 사례). 결정 자체의 변경 여부는 기계가 판단 못 함.
  for (const name of ['companyReader', 'addressReader', 'salaryReader']) {
    const src = `src/lib/${name}.ts`
    // 주석 줄(// … eq(…))은 사례로 치지 않는다: 추가된 줄 중 주석이 아닌 줄에 eq(가 있어야 함
    const addedTest = (patches[`src/lib/${name}.test.ts`] ?? '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++') && !/^\+\s*(?:\/\/|\*|\/\*)/.test(l))
    if (changed.has(src) && !addedTest.some((l) => /\beq\(/.test(l)))
      errors.push(`${src}: 11-07 결정 — 고칠 때는 그 공고 사례를 ${name}.test.ts에 eq(…)로 추가해야 함`)
  }
  // 2026-12-06 대표 지시(통제 구조 B): 정답 시험을 바꾼 PR은 그 시험의 변경 전(BASE) 사본을 변경 후 코드로 돌린 결과(options.baseRun: pass·assert·compat)로 가른다.
  //  pass = 기존 기준 유지 → 자동(리팩터링·시험 추가·강화) / assert 또는 건너뛰기 줄 추가 = 기준 변경 → 승인된 규정 근거만 / compat(불러오기 실패 등 기술적 호환성)·못 돌린 파일 = 기존 근거 규칙.
  const baseRun = options.baseRun ?? {}
  const standard = paths.filter((p) => isAnswerFile(p) && (baseRun[p] === 'assert' || skipLines(patches[p]).length))
  if (standard.length) errors.push(...standardChangeProblems(body, standard, patches, options.resolve ?? {}, options.registry ?? null))
  // 변경 전 시험이 통과·호환성 실패·못 돌린 정답 파일의 줄 수정은 PR 설명 문구를 요구하지 않는다(대표 2026-12-13 「형식 위주 강제 검사 제거」 — 예전 '기대값 변경 근거' 인용·날짜·이슈 낱말 겹침 규칙 삭제).
  for (const [path, patch] of Object.entries(patches)) {
    if (!SRC_EXPOSURE_PATH.test(path)) continue
    const added = patch.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).join('\n')
    // Only block newly added executable uses, not existing code or plain comments.
    const executable = added.split('\n').filter(line => !/^\+\s*(?:\/\/|\*|\/\*)/.test(line)).join('\n')
    if (SOURCE_EXPOSURE.test(executable) && /\b(?:href|window\.open|location\.assign|source_url|sourceUrl)\b/.test(executable))
      errors.push(path + ': 경쟁 채용사이트 원문 URL을 브라우저로 노출할 위험 — 별도 보안 점검 필요')
  }
  // 정책 색인(policy/repository-policies.json): 정책 → 코드·시험·결정 이력·작업 큐를 잇는다. 색인이 깨지면(연결 파일 삭제·문서 절 이름 변경·정상 아닌데 이슈 없음)
  // 그리고 판정 규칙(guarded 코드)을 회귀 시험 없이 고치면 막는다. 관련 정책 안내는 CLI가 자동으로 낸다(확인 누락 보완).
  let registry = options.registry
  if (registry === undefined) { try { registry = loadRegistry() } catch { registry = null } }
  if (registry) {
    errors.push(...registryProblems(registry, options.registryDeps))
    errors.push(...policyTestProblems(registry, paths))
    if (options.baseRegistry) errors.push(...registryTransitionProblems(options.baseRegistry, registry, paths, { body, mergedFiles: options.mergedFiles }))
    if (options.workflowText !== undefined) errors.push(...testsWiredProblems(registry, { workflowText: options.workflowText }))
  }
  return errors
}

// 바뀐 파일 목록은 diff 글에서 읽지 않고 git의 정확한 목록(--name-status -z, NUL 구분)에서 받는다(S4-4 독립 검토 2회 —
// 머리줄 글 읽기는 따옴표·' b/'가 든 경로를 잘못 읽어 보호를 피할 수 있었음 → 방법 변경). 이름 바꾸기·복사는 예전·새 이름 모두.
export function nameStatusEntries(raw) {
  const parts = String(raw).split('\0').filter((x, i, a) => !(x === '' && i === a.length - 1))
  const entries = []
  for (let i = 0; i < parts.length;) {
    const st = parts[i++]
    if (!/^[ACDMRTUXB]\d*$/.test(st)) throw new Error(`바뀐 파일 목록을 읽지 못함: ${JSON.stringify(st).slice(0, 80)}`)
    const n = /^[RC]/.test(st) ? 2 : 1
    const paths = []
    for (let k = 0; k < n; k++) { const f = parts[i++]; if (f === undefined || f === '') throw new Error('바뀐 파일 목록이 중간에 끊김'); paths.push(f) }
    entries.push({ status: st, paths })
  }
  return entries
}
export const parseNameStatusZ = (raw) => [...new Set(nameStatusEntries(raw).flatMap((e) => e.paths))]


if (process.argv[1]?.endsWith('/check-repository-policy.mjs')) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const eventBase = event.pull_request?.base?.sha
  if (!eventBase) process.exit(0)
  // 기준 커밋: 이벤트 뒤 기준 브랜치가 앞으로 가도 남이 한 변경이 섞이지 않게 한 곳(scripts/ci/effective-base.mjs)에서 보정
  // 기준 계산기는 PR 사본이 아니라 이벤트 기준 커밋의 사본으로 실행한다 — PR이 계산기를 고쳐 바뀐 파일을 숨기지 못하게(기준에 아직 없으면 PR 사본, 그 변경 자체는 승인 판정기가 별도로 대표 Approve를 요구).
  let resolveBase = prResolveBase
  try {
    const src = execFileSync('git', ['show', `${eventBase}:scripts/ci/effective-base.mjs`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const tmp = join(mkdtempSync(join(tmpdir(), 'effbase-')), 'effective-base.mjs')
    writeFileSync(tmp, src)
    resolveBase = (await import(pathToFileURL(tmp).href)).resolveBase
  } catch { /* 기준에 없거나 못 읽으면 PR 사본 */ }
  const base = resolveBase(eventBase, event.pull_request.base.ref ?? 'master', event.pull_request.head?.sha)
  if (base !== eventBase) console.log(`기준 커밋: 이벤트 ${eventBase.slice(0, 7)} → 병합본 첫째 부모 ${base.slice(0, 7)} (그 사이 기준 브랜치가 앞으로 감)`)
  const entries = nameStatusEntries(execFileSync('git', ['diff', '--no-ext-diff', '--name-status', '-z', '--find-renames', base, 'HEAD', '--'], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }))
  const files = [...new Set(entries.flatMap((e) => e.paths))]
  // 파일 내용(바뀐 줄)도 diff 글의 머리줄로 나누지 않고 파일마다 정확한 경로(:(literal))로 따로 받는다 — 경로를 잘못 읽어 내용을 못 찾으면
  // 빈 내용으로 통과하던 문제(삭제 SQL·원문 URL 검사, S4-4 최종 검토). 이름 바꾸기는 두 이름을 함께 넘겨 실제 바뀐 줄만.
  const patches = {}
  for (const e of entries) {
    const patch = execFileSync('git', ['diff', '--no-ext-diff', '--no-color', '--find-renames', base, 'HEAD', '--', ...e.paths.map((p) => `:(literal)${p}`)], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    for (const p of e.paths) patches[p] = (patches[p] ?? '') + patch
  }
  // Approvals must already exist on the PR base: a candidate cannot approve itself.
  let manifest = { approvals: [] }
  try { manifest = JSON.parse(execFileSync('git', ['show', `${base}:${MANIFEST_PATH}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) } catch { /* missing approval fails closed */ }
  const approvedMigrations = new Set()
  for (const path of files) {
    if (!manifest.approvals?.some(item => item.path === path)) continue
    // Only newly added migrations may use this narrowly scoped approval.
    try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { stdio: 'ignore' }); continue } catch { /* absent on base */ }
    try {
      const source = execFileSync('git', ['show', `HEAD:${path}`], { maxBuffer: 10 * 1024 * 1024 })
      if (isApprovedMigration(path, source, manifest)) approvedMigrations.add(path)
    } catch { /* deleted or unreadable source fails closed */ }
  }
  const repo = process.env.GITHUB_REPOSITORY
  const gh = (path, all = false) => { try { return JSON.parse(execFileSync('gh', ['api', ...(all ? ['--paginate', '--slurp'] : []), `repos/${repo}/${path}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) } catch { return null } }
  // 통제 구조 A: 근거 #번호가 '대표가 승인한 규정 PR'인지 — 병합 여부·저장소 주인 Approve·바꾼 규정 문서와 그 절(병합 커밋의 문서에서 바뀐 줄이 속한 ## 절).
  const ruleSectionsOf = (mergeSha, file, patch) => {
    let doc = ''
    try { doc = execFileSync('git', ['show', `${mergeSha}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 }) } catch { return [] }
    const lines = doc.split('\n'), out = new Set()
    let at = 0
    for (const l of String(patch ?? '').split('\n')) {
      const h = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/); if (h) { at = Number(h[1]); continue }
      if (l.startsWith('-')) continue
      if (l.startsWith('+')) { for (let i = at - 1; i >= 0; i--) if (/^## /.test(lines[i] ?? '')) { out.add(lines[i].slice(3).replace(/\s+—.*$/, '').trim()); break } }
      at++
    }
    return [...out]
  }
  const prRecord = (n) => {
    const pr = gh(`pulls/${n}`); if (!pr || !pr.merged_at) return pr ? { merged: false } : null
    const reviews = (gh(`pulls/${n}/reviews?per_page=100`, true) ?? []).flat()
    const leeApproved = reviews.some((r) => r.user?.login === OWNER && r.state === 'APPROVED')
    const files = (gh(`pulls/${n}/files?per_page=100`, true) ?? []).flat().filter((f) => RULE_DOC(f.filename))
    const sections = files.filter((f) => /\.md$/.test(f.filename)).flatMap((f) => ruleSectionsOf(pr.merge_commit_sha, f.filename, f.patch))
    return { merged: true, leeApproved, ruleDocs: files.map((f) => f.filename), sections, ruleText: files.map((f) => f.patch ?? '').join('\n') }
  }
  const selfDocs = files.filter((f) => RULE_DOC(f))
  const resolve = {
    self: event.pull_request?.number,
    selfRule: { ruleDocs: selfDocs, sections: selfDocs.filter((f) => /\.md$/.test(f)).flatMap((f) => ruleSectionsOf('HEAD', f, patches[f])), ruleText: selfDocs.map((f) => patches[f] ?? '').join('\n') },
    pr: prRecord,
    decision: (nnnn) => { try { const f = readdirSync('docs/decisions/ko').find((x) => x.startsWith(nnnn + '-')); return f ? readFileSync(`docs/decisions/ko/${f}`, 'utf8') : null } catch { return null } },
  }
  let registry = null
  try { registry = loadRegistry() } catch (e) {
    // 색인이 아직 없는 저장소(예: 이 검사를 흉내 내는 시험용 저장소)는 건너뛰되, 기준에 있던 색인을 지우거나 못 읽게 만든 PR은 막는다.
    let onBase = false
    try { execFileSync('git', ['cat-file', '-e', `${base}:${REGISTRY_PATH}`], { stdio: 'ignore' }); onBase = true } catch { /* 기준에도 없음 */ }
    if (onBase || e.code !== 'ENOENT') { console.error('::error::정책 색인(' + REGISTRY_PATH + ')을 읽지 못함: ' + e.message); process.exit(1) }
  }
  let baseRegistry = null
  try { baseRegistry = JSON.parse(execFileSync('git', ['show', `${base}:${REGISTRY_PATH}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) } catch { /* 기준에 색인이 아직 없음 */ }
  let workflowText = ''
  try { workflowText = readdirSync('.github/workflows').map((f) => readFileSync(`.github/workflows/${f}`, 'utf8')).join('\n') } catch { /* 워크플로 없는 저장소(시험용) */ }
  // 병합된 PR이 바꾼 파일: 제목 끝 (#번호)로 기준 이전 병합 커밋을 찾는다(squash 병합 기준, 기록이 없으면 빈 목록 = 증거 없음)
  const mergedFiles = (n) => { try { return execFileSync('git', ['log', base, '--fixed-strings', `--grep=(#${n})`, '--format=', '--name-only'], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }).split('\n').filter(Boolean) } catch { return [] } }
  // 통제 구조 B: 바뀐 정답 시험(JS·TS)의 변경 전 사본을 변경 후 코드 옆에 두고 한 번 돌린다(같은 폴더 → 상대 경로 import가 변경 후 코드를 가리킴). 결과만 쓰고 파일은 지운다.
  const baseRun = {}
  for (const e of entries) {
    const p = e.paths.at(-1)
    if (e.status !== 'M' || !isAnswerFile(p) || !/\.test\.(?:ts|mjs)$/.test(p)) continue
    let src
    try { src = execFileSync('git', ['show', `${base}:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 }) } catch { continue }
    const tmp = p.replace(/([^/]+)$/, '__base_run__.$1')
    writeFileSync(tmp, src)
    baseRun[p] = runBaseCopy(tmp)
    try { unlinkSync(tmp) } catch { /* 이미 없음 */ }
    console.log(`변경 전 시험 ${p} → 변경 후 코드: ${baseRun[p]}`)
  }
  const errors = evaluateFiles(files, event.pull_request?.body || '', patches, { approvedMigrations, resolve, registry, baseRegistry, mergedFiles, baseRun, workflowText: registry && workflowText ? workflowText : undefined })
  const notice = registry ? policyNotice(affectedPolicies(registry, files)) : ''
  if (notice) {
    console.log(notice)
    if (process.env.GITHUB_STEP_SUMMARY) { try { writeFileSync(process.env.GITHUB_STEP_SUMMARY, notice + '\n', { flag: 'a' }) } catch { /* 요약 실패는 검사 결과가 아니다 */ } }
  }
  errors.forEach(error => console.error('::error::' + error))
  if (errors.length) process.exit(1)
  console.log('Repository policy gate: ' + files.length + ' modified files checked')
}
