import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { exceptionRegistryProblems, exceptionsCovering, isExceptionLine, isNameExceptionLine, exceptionCodeFile, engineDef, movedEngineNames } from './policy-registry.mjs'
import { loadRegistry, registryProblems, affectedPolicies, policyTestProblems, policyNotice, testsWiredProblems, registryTransitionProblems, policiesForText } from './policy-registry.mjs'
import { readdirSync } from 'node:fs'

const reg = loadRegistry()
// 실제 색인은 무결하다(연결 파일·CLAUDE.md 절·작업 큐 이슈가 모두 실제)
assert.deepEqual(registryProblems(reg), [], '실제 정책 색인 무결성')
assert.ok(reg.policies.length >= 15, '정책 색인에 크롤링→게시 경로 정책이 들어 있다')
for (const p of reg.policies) if (p.status !== '정상') assert.ok(Number.isInteger(p.issue), `${p.id}: 정상이 아니면 작업 큐 이슈`)

// 무결성 실패 사례
const bad = { policies: [
  { id: 'x', title: '', decisions: [], status: '이상함', doc: 'CLAUDE.md', section: '없는 절', code: ['없는/파일.ts'], tests: [], guarded: ['다른.ts'] },
  { id: 'P-A', title: 't', decisions: ['Lee 2026-11-23'], status: '부분', doc: 'CLAUDE.md', section: '지도 위치 절대 원칙', code: ['crawler/ingest_gateway.py'], tests: ['crawler/test_ingest_gateway.py'], guarded: [] },
] }
const errs = registryProblems(bad)
for (const needle of ['id 형식', 'title 없음', '결정 이력', 'status는', "'없는 절'", '연결된 파일이 없음', 'guarded 다른.ts', '작업 큐 이슈 번호', 'gap']) assert.ok(errs.some((e) => e.includes(needle)), `무결성 실패 사례: ${needle}`)

// 변경 파일 → 정책 매핑과 자동 제공 글
const aff = affectedPolicies(reg, ['crawler/ingest_gateway.py', 'README.md'])
assert.ok(aff.some((a) => a.policy.id === 'P-LOC-FIRST') && aff.some((a) => a.policy.id === 'P-HOLD-LIFECYCLE'), '게이트웨이는 위치 첫 단계·보류 수명주기 정책에 닿는다')
assert.ok(policyNotice(aff).includes('P-HOLD-LIFECYCLE') && policyNotice([]) === '')

// 정책 위반 차단: 판정 코드만 고치면 막고, 시험을 함께 바꾸면 통과, 관계없는 PR·일반 크롤링 변경은 영향 없음
assert.ok(policyTestProblems(reg, ['crawler/ingest_gateway.py']).length >= 1, 'guarded 코드만 변경하면 차단')
assert.deepEqual(policyTestProblems(reg, ['crawler/ingest_gateway.py', 'crawler/test_ingest_gateway.py']), [], '회귀 시험을 함께 바꾸면 통과')
assert.deepEqual(policyTestProblems(reg, ['README.md', 'docs/plans/x.md', '.github/workflows/crawl.yml', 'crawler/crawl_topcv.py', 'crawler/crawl_facebook.py', 'crawler/seen_state.py', 'src/app/Home.tsx']), [], '정상 개발·일반 크롤링·정기 수집 변경은 막지 않는다')
assert.ok(policyTestProblems(reg, ['src/lib/companyPlaceSearch.ts']).some((e) => e.includes('P-LOC-PRIORITY')), '위치 판정 변경은 위치 시험 필요')
assert.deepEqual(policyTestProblems(reg, ['crawler/job_quality.py', 'crawler/test_address_pipeline_integration.py']), [], 'crawler/test_* 패턴: 크롤러 시험을 함께 바꾸면 통과')

// 색인에 연결된 시험이 실제 CI에서 도는지(실제 색인은 모두 연결됨, 안 도는 시험은 잡힘)
const wf = readdirSync('.github/workflows').map((f) => readFileSync(`.github/workflows/${f}`, 'utf8')).join('\n')
assert.deepEqual(testsWiredProblems(reg, { workflowText: wf }), [], '실제 색인의 시험은 모두 워크플로에서 실행됨')
assert.ok(testsWiredProblems({ policies: [{ id: 'P-X', tests: ['crawler/test_never_wired_123.py', 'src/lib/a.test.ts', 'crawler/test_*'] }] }, { workflowText: wf }).length === 1, '워크플로에 없는 시험만 잡고 src 시험·와일드카드는 통과')

// 상태 변경 방지: 정상 아닌 정책을 정상으로 바꾸려면 회귀 시험 변경, 색인에서 빼려면 규정 문서 변경
const baseReg = { policies: [{ id: 'P-A', status: '부분', tests: ['crawler/test_x.py'] }, { id: 'P-B', status: '정상', tests: [] }] }
const up = { policies: [{ id: 'P-A', status: '정상', tests: ['crawler/test_x.py'] }, { id: 'P-B', status: '정상', tests: [] }] }
assert.ok(registryTransitionProblems(baseReg, up, ['policy/repository-policies.json']).length === 1, '시험 변경 없이 정상으로 바꾸면 차단')
assert.deepEqual(registryTransitionProblems(baseReg, up, ['policy/repository-policies.json', 'crawler/test_x.py']), [], '회귀 시험을 함께 바꾸면 통과')
const dropB = { policies: [baseReg.policies[0]] }
assert.ok(registryTransitionProblems(baseReg, dropB, ['policy/repository-policies.json']).length === 1, '정책을 조용히 지우면 차단')
assert.deepEqual(registryTransitionProblems(baseReg, dropB, ['policy/repository-policies.json', 'CLAUDE.md']), [], '규정 문서 변경과 함께면 통과')
assert.deepEqual(registryTransitionProblems(null, up, []), [], '기준에 색인이 없으면 비교 대상 없음')
// 병합된 PR이 그 정책의 시험을 바꿨다는 증거(정책 검증 줄)로도 정상으로 바꿀 수 있다
const merged = (n) => (n === 77 ? ['crawler/test_x.py', 'crawler/x.py'] : n === 78 ? ['README.md'] : [])
assert.deepEqual(registryTransitionProblems(baseReg, up, ['policy/repository-policies.json'], { body: '- 정책 검증: P-A — #77 병합된 구현·시험', mergedFiles: merged }), [], '병합 PR이 시험을 바꿨다는 증거면 통과')
assert.ok(registryTransitionProblems(baseReg, up, ['policy/repository-policies.json'], { body: '- 정책 검증: P-A — #78 문서만', mergedFiles: merged }).length === 1, '시험을 안 바꾼 병합 PR은 증거가 아님')
assert.ok(registryTransitionProblems(baseReg, up, ['policy/repository-policies.json'], { body: '- 정책 검증: P-A — #999', mergedFiles: merged }).length === 1, '없는 PR 번호는 증거가 아님')

// 작업 지시 글에서 정책 찾기(착수 경로 자동 제공)
assert.deepEqual(policiesForText(reg, '이슈 [정책] P-BRANCH 크롤러').map((p) => p.id), ['P-BRANCH'])
assert.ok(policiesForText(reg, 'company_unconfirmed 줄이 종결됨').some((p) => p.id === 'P-COMPANY'), '키워드로도 찾음')
assert.deepEqual(policiesForText(reg, '버튼 색 바꾸기'), [], '관계없는 글은 정책 없음')

// 파일별 회귀 시험(옮긴 하드코딩 규칙): 좌표·카드·한국 화면은 각자 시험이 필요하다
assert.ok(policyTestProblems(reg, ['src/lib/jobCoords.ts']).length === 1 && policyTestProblems(reg, ['src/lib/jobCoords.ts', 'src/lib/jobCoords.test.ts']).length === 0, '좌표 변경은 좌표 시험')
assert.ok(policyTestProblems(reg, ['src/components/JobCard.tsx']).length === 1 && policyTestProblems(reg, ['src/components/JobCard.tsx', 'scripts/test-job-card-layout.mjs']).length === 0, '카드 변경은 레이아웃 시험')
assert.ok(policyTestProblems(reg, ['src/pages/KoreaJobDetail.tsx']).length === 1 && policyTestProblems(reg, ['src/pages/KoreaJobDetail.tsx', 'src/lib/koreaJobFormat.test.ts']).length === 0, '한국 화면 변경은 한국 시험')

// 결정 문서 색인: 모든 결정 문서는 정책의 `결정 NNNN` 또는 unindexed_decisions에 있고, 새 결정 문서는 색인 없이는 막힌다
assert.deepEqual(registryProblems(reg).filter((e) => e.includes('결정 문서')), [], '실제 결정 문서는 모두 색인됨')
assert.ok(registryProblems(reg, { decisionFiles: () => ['0001-기본틀.md', '0099-새결정.md'] }).some((e) => e.includes('0099-새결정.md')), '새 결정 문서는 색인 없이 막힘')
assert.deepEqual(registryProblems({ ...reg, policies: [...reg.policies, { ...reg.policies[0], id: 'P-NEWDEC', decisions: ['결정 0099'] }] }, { decisionFiles: () => ['0099-새결정.md'] }).filter((e) => e.includes('결정 문서')), [], '정책에 결정 번호를 적으면 통과')
assert.ok(reg.policies.length >= 30 && ['P-POLICY-INDEX', 'P-QUEUE', 'P-AI-TEAM', 'P-OWNERSHIP', 'P-APP-DESIGN', 'P-DB-DIRECT', 'P-KOREA-SPLIT'].every((id) => reg.policies.some((p) => p.id === id)), '웹·앱·관리자·데이터·자동화 정책도 색인에 있음')
// 덧대기 관리(결정 0008): 단일 관리 영역 = 색인의 exceptions 등록부. 등록번호·원인·적용 범위·삭제 조건·근거가 모두 있어야 함
{ const ok = { id: 'EX-001', cause: '운영 공고 하나의 위치 오류를 임시로 막음', scope: ['src/lib/x.ts'], removal: '공통 판정 수정 병합 뒤 지움', basis: 'Lee 2026-12-03', match: 'job.id === 5438' }
  const yes = () => true
  assert.deepEqual(exceptionRegistryProblems({ exceptions: [ok] }, { exists: yes }), [], '완전한 등록은 통과')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, id: 'X-1' }] }, { exists: yes }).length, '번호 형식')
  assert.ok(exceptionRegistryProblems({ exceptions: [ok, ok] }, { exists: yes }).some((e) => e.includes('중복')), '번호 중복')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, cause: '' }] }, { exists: yes }).some((e) => e.includes('원인')), '원인 없음')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, removal: '' }] }, { exists: yes }).some((e) => e.includes('삭제 조건')), '삭제 조건 없음')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, scope: [] }] }, { exists: yes }).some((e) => e.includes('적용 범위')), '적용 범위 없음')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, basis: '그냥' }] }, { exists: yes }).some((e) => e.includes('근거')), '근거 없음')
  assert.ok(exceptionRegistryProblems({ exceptions: [ok] }, { exists: () => false }).some((e) => e.includes('적용 범위 파일이 없음')), '지운 코드의 등록은 남기지 않음')
  const line = 'if (job.id === 5438) return 1'
  assert.equal(exceptionsCovering({ exceptions: [ok] }, ['EX-001'], 'src/lib/x.ts', line).length, 1, '적용 범위 안·그 예외 줄')
  assert.equal(exceptionsCovering({ exceptions: [ok] }, ['EX-001'], 'src/lib/y.ts', line).length, 0, '적용 범위 밖')
  // 개별 예외 단위(Codex P1 보완, Lee 2026-12-04): 파일만 덮는 등록으로 같은 파일의 다른 예외 줄을 통과시키지 않는다
  assert.equal(exceptionsCovering({ exceptions: [ok] }, ['EX-001'], 'src/lib/x.ts', 'if (job.id === 5063) return 2').length, 0, '같은 파일의 다른 예외 줄은 덮지 않음')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, match: undefined }] }, { exists: yes }).some((e) => e.includes('match')), '예외 줄 표시 없음')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, match: '5438' }] }, { exists: yes }).some((e) => e.includes('match')), '예외 줄 표시가 너무 짧음')
  assert.ok(exceptionRegistryProblems({ exceptions: [ok, { ...ok, id: 'EX-002' }] }, { exists: yes }).some((e) => e.includes('같은 예외 줄')), '한 예외를 두 번 등록')
  assert.ok(exceptionRegistryProblems({ exceptions: [ok] }, { exists: yes, read: () => 'const a = 1' }).some((e) => e.includes('match')), '코드에서 지운 예외의 등록은 남기지 않음')
  assert.deepEqual(exceptionRegistryProblems({ exceptions: [ok] }, { exists: yes, read: () => line }), [], '등록과 코드 줄이 맞으면 통과')
  assert.ok(exceptionRegistryProblems({ exceptions: [{ ...ok, match: 'job.id' }] }, { exists: yes, read: () => line + '\nif (job.id === 5063) return 2' }).some((e) => e.includes('2줄')), '흔한 글자 match로 예외 줄 여러 개를 덮는 등록 차단(독립 검토 지적)')
  assert.deepEqual(exceptionRegistryProblems(reg), [], '실제 등록부 통과') }
// 덧대기 검출기 한 곳(2026-12-03 보완, Lee 승인 · #1380 34건): 파일 종류별 공고 번호 예외와 회사·직종·지역 값 비교(검토 필요)
{
  for (const [t, f] of [['if rec.get("id") == 4824:', 'crawler/a.py'], ['if row["job_id"] != 5063:', 'crawler/a.py'], ['if ([4824, 5063].includes(job.id)) return', 'src/lib/a.ts'], ['update public.local_jobs set admin_hidden = true where id = 4824;', 'supabase/migrations/1_a.sql'], ["if: ${{ inputs.job_id != '4824' }}", '.github/workflows/a.yml']]) assert.ok(isExceptionLine(t, f), `공고 번호 예외: ${f} ${t}`)
  for (const [t, f] of [['select * from public.local_jobs limit 100;', 'supabase/migrations/1_a.sql'], ['-- where id = 4824 (예전 예외라 지움)', 'supabase/migrations/1_a.sql'], ['if ([200, 404].includes(res.status)) return', 'src/lib/a.ts'], ['const year = 2026', 'src/lib/a.ts']]) assert.ok(!isExceptionLine(t, f), `일반 코드: ${f} ${t}`)
  assert.ok(exceptionCodeFile('supabase/migrations/1_a.sql') && exceptionCodeFile('.github/workflows/a.yml') && !exceptionCodeFile('scripts/ops/jobs/fix.sql') && !exceptionCodeFile('supabase/tests/a.sql') && !exceptionCodeFile('policy/x.json'), '검사 대상 파일 종류')
  for (const t of ["if (company === 'CÔNG TY TNHH KDA') return 1", 'if rec.get("province") == "Bắc Ninh":', "if (occupationCode === '5') return", "(name === 'Bắc Ninh' ? 'Hà Nội' : name)", "if (company.includes('KDA')) return"]) assert.ok(isNameExceptionLine(t), '검토 필요: ' + t)
  for (const t of ["typeof body?.company === 'string'", "if (job.company !== '') return", "if (unit === 'month' || lang === 'vi') return", "area.key !== 'province:ha noi'", "// company === 'KDA' 예전 예외"]) assert.ok(!isNameExceptionLine(t), '대상 아님: ' + t)
}
console.log('policy-registry: 색인 무결성·매핑·차단·비차단 시험 통과')
// 공통 엔진 우회 옮기기 판정(Codex P1 #1406): 전체 함수 이름, 같은 파일에서 지우고 다시 쓴 정의는 옮기기 아님
{
  assert.equal(engineDef('export function parseSalaryRange(s) {').name, 'parseSalaryRange', '전체 함수 이름')
  assert.equal(engineDef('def extract_phones(text):').name, 'extract_phones', '파이썬 전체 이름')
  const P = (filename, patch) => ({ filename, patch })
  assert.deepEqual([...movedEngineNames([P('src/lib/a.ts', '@@\n-export function parseSalaryRange(s) {\n+export function parseSalaryRange(s, u) {')])], [], '정의 줄 수정은 옮기기 아님')
  assert.deepEqual([...movedEngineNames([P('src/lib/a.ts', '@@\n-export function parseSalaryRange(s) {'), P('src/lib/b.ts', '@@\n+export function parseSalaryRange(s) {')])], [['parseSalaryRange', 1]], '다른 파일로 옮기면 출발지 1곳')
  assert.deepEqual([...movedEngineNames([P('src/lib/a.ts', '@@\n-export function parseSalaryRange(s) {'), P('src/lib/c.ts', '@@\n-export function parseSalaryRange(s) {')])], [['parseSalaryRange', 2]], '두 파일에서 지우면 출발지 2곳(목적지 2곳까지 대응)')
  assert.deepEqual([...movedEngineNames([P('src/lib/a.test.ts', '@@\n-function parseSalaryAmount(s) {'), P('crawler/test_q.py', '@@\n-def extract_phone(t):')])], [], '시험 파일 도우미 삭제는 옮기기 아님(Codex P1 #1406 두 번째)')
  assert.deepEqual([...movedEngineNames(['@@\n-export function parseSalaryRange(s) {'])], [], '파일 경로 없는 patch는 옮기기로 인정하지 않음(닫힌 방향)')
  console.log('policy-registry: 엔진 우회 옮기기 판정 시험 통과')
}
