import assert from 'node:assert/strict'
import { effectiveBase, evaluateFiles, parseNameStatusZ, classifyBaseRun } from './check-repository-policy.mjs'
// 저장소 보호 검사(check-repository-policy) 시험 — STATUS 위조·파괴적 migration·비밀값·원문 URL 노출·정답 시험 기대값 변경·기준 커밋 보정.
// PR 본문 형식 검사(check-pr-ready)와 같은 파일에 있던 것을 그 검사기를 지울 때 그대로 옮겼다(#1503, 대표 12-13).

assert.ok(evaluateFiles(['scripts/status/generate-status.mjs']).length > 0, 'STATUS edits denied')
// 결정 0002: 추가형 migration은 통과, 데이터 삭제·되돌리기 어려운 변경은 막음
assert.equal(evaluateFiles(['supabase/migrations/20261024.sql'], '', { 'supabase/migrations/20261024.sql': '+create table x(id int);\n' }).length, 0, 'additive DB migration allowed (decision 0002)')
assert.ok(evaluateFiles(['supabase/migrations/20261024.sql'], '', { 'supabase/migrations/20261024.sql': '+delete from public.local_jobs;\n' }).length > 0, 'destructive DB migration denied')
// 대표 2026-12-13 「형식 위주 강제 검사 제거」: 정답 파일 줄 수정에 PR 설명 문구('기대값 변경 근거:' 인용·날짜·이슈)를 요구하지 않는다 — 판정 기준 변경은 아래 변경 전 사본 실행(통제 구조 A·B)이 본다.
const ans = 'src/lib/realJobs.fixtures.ts', prodF = 'src/lib/jobQuyenLoi.ts', edit = { [ans]: '-  salary: "7 triệu",\n+  salary: "8 triệu",\n' }
assert.equal(evaluateFiles([ans, prodF], '', edit).filter((e) => e.includes(ans)).length, 0, '변경 전 시험 결과가 없는 정답 줄 수정은 PR 설명 문구 없이 통과')
assert.equal(evaluateFiles(['crawler/test_x.py', 'crawler/x.py'], '', { 'crawler/test_x.py': '-    assert f(1) == 1\n' }).length, 0, '지운 코드의 시험 삭제는 문구 없이 통과')
assert.equal(evaluateFiles(['scripts/ocr/ocr-compare.test.mjs'], '', { 'scripts/ocr/ocr-compare.test.mjs': '+assert.equal(1, 1)\n' }).length, 0, 'a test file alone is not production code')
assert.equal(evaluateFiles(['src/lib/businessType.test.ts', 'src/lib/businessType.ts'], '- 정책 확인: P-OCCUPATION — 가게 업종 판정에 사례만 추가, 분류 규칙은 그대로', { 'src/lib/businessType.test.ts': "-import { a } from './b.ts'\n+import { a, c } from './b.ts'\n+eq(1, 1, 'new case')\n" }).length, 0, 'import line edits and added cases are not expectation changes')
assert.equal(evaluateFiles(['src/lib/homeMapFilters.test.ts', 'src/lib/homeMapFilters.ts'], '', { 'src/lib/homeMapFilters.test.ts': '-x\n+y\n' }).length, 0, 'infrastructure tests stay free')
assert.ok(evaluateFiles(['supabase/migrations/20261024.sql'], '', { 'supabase/migrations/20261024.sql': '+alter table public.local_jobs drop column title;\n' }).length > 0, 'dropping a column denied')
assert.ok(evaluateFiles(['src/lib/jobDetailSections.ts']).length > 0, 'unverified detail categorization denied')
assert.deepEqual(evaluateFiles(['src/lib/jobDetailSections.ts', 'src/lib/jobDetailSections.test.ts']), [], 'covered detail classification allowed')
assert.ok(evaluateFiles(['src/pages/JobDetail.tsx']).length > 0, 'detail UI requires regression proof')
console.log('Repository policy negative tests: 5/5 passed')
// ── 2026-12-06 대표 지시 통제 구조 A·B: 정답 시험을 바꾼 PR은 변경 전 시험을 변경 후 코드로 돌린 결과로 가른다 ──
{
  const t = 'src/lib/jobDetailSections.test.ts', code = 'src/lib/jobDetailSections.ts'
  const edit = { [t]: "-  '07': ['- KCN', '- NGOC ANH DUONG: 0877 880 756'],\n+  '07': ['- KCN', '- NGOC ANH DUONG'],\n", [code]: '+x\n' }
  const reg = { policies: [{ id: 'P-DETAIL-LAYOUT', section: '공고 상세페이지 구성·공고 작성 체크리스트 최종 확정', tests: [t], guarded: [{ path: code, tests: [t] }], code: [code], decisions: [] }] }
  const prs = {
    1429: { merged: true, leeApproved: true, ruleDocs: ['CLAUDE.md'], sections: ['공고 상세페이지 구성·공고 작성 체크리스트 최종 확정'], ruleText: '+ 상세 연락처 번호 표시 규정' },
    1430: { merged: true, leeApproved: false, ruleDocs: ['CLAUDE.md'], sections: ['공고 상세페이지 구성·공고 작성 체크리스트 최종 확정'], ruleText: '' },
    1431: { merged: true, leeApproved: true, ruleDocs: [], sections: [], ruleText: '' },
    1432: { merged: true, leeApproved: true, ruleDocs: ['CLAUDE.md'], sections: ['공고 위치 확인 프로세스'], ruleText: '+ 주소 규정' },
    1433: { merged: false },
  }
  const rs = { self: 99, pr: (n) => prs[n] ?? null, issue: (n) => (n === 729 ? '#729 NGOC ANH DUONG jobDetailSections 연락처 줄 기대값 상세 정답 회귀' : null), decision: () => null }
  const run = (body, baseRun, patches = edit) => evaluateFiles([t, code], body, patches, { resolve: rs, baseRun, registry: reg })
  // 기존 기준 유지(변경 전 시험이 변경 후 코드에서 통과) → 줄을 고쳐도 자동(리팩터링·시험 정리)
  assert.equal(run('', { [t]: 'pass' }).filter((e) => e.includes(t)).length, 0, '변경 전 시험 통과면 근거 없이 자동')
  // 기준 변경(변경 전 시험 판정 실패) → 대표가 승인한 같은 정책 절의 규정 PR만 근거
  assert.ok(run('', { [t]: 'assert' }).some((e) => e.includes('판정 기준이 바뀜')), '기준 변경 + 근거 없음 차단')
  assert.ok(run('기대값 변경 근거: #729', { [t]: 'assert' }).some((e) => e.includes('판정 기준이 바뀜')), '기준 변경에 단순 오류 이슈 번호는 근거 아님')
  assert.ok(run('기대값 변경 근거: Lee 2026-12-06 원문 「- NGOC ANH DUONG」', { [t]: 'assert' }).some((e) => e.includes('판정 기준이 바뀜')), '기준 변경에 날짜·인용은 근거 아님(#1442 실제 근거 모양)')
  assert.ok(run('기대값 변경 근거: #1430', { [t]: 'assert' }).some((e) => e.includes('대표 Approve가 없는 PR')), '대표 Approve 없는 PR은 근거 아님')
  assert.ok(run('기대값 변경 근거: #1431', { [t]: 'assert' }).some((e) => e.includes('규정 문서를 바꾸지 않은 PR')), '규정 문서를 안 바꾼 PR은 근거 아님')
  assert.ok(run('기대값 변경 근거: #1432', { [t]: 'assert' }).some((e) => e.includes('이어지지 않음')), '다른 정책 절의 승인된 규정은 근거 아님(무관한 승인)')
  assert.ok(run('기대값 변경 근거: #1433', { [t]: 'assert' }).some((e) => e.includes('병합되지 않은 PR')), '병합 안 된 PR은 근거 아님')
  assert.ok(run('기대값 변경 근거: #99', { [t]: 'assert' }).some((e) => e.includes('이 PR 자신')), '자기 PR은 근거 아님')
  assert.equal(run('기대값 변경 근거: #1429', { [t]: 'assert' }).filter((e) => e.includes(t)).length, 0, '같은 정책 절의 대표 승인 규정 PR은 통과(승인된 규정 구현)')
  // 기술적 호환성(변경 전 시험을 불러오지 못함)은 기준 변경이 아니다
  assert.equal(run('', { [t]: 'compat' }).filter((e) => e.includes(t)).length, 0, '호환성 실패는 통과')
  // 시험에 건너뛰기 줄을 넣어 기준을 좁히면 줄 추가여도 기준 변경(r2Inspect #1444 실제 모양)
  const skip = { [t]: "+    if (phonesIn(f.evidence).some((p) => buttonPhones.has(p)) && !stripPhones(f.evidence, buttonPhones)) continue\n", [code]: '+x\n' }
  assert.ok(run('', { [t]: 'pass' }, skip).some((e) => e.includes('판정 기준이 바뀜')), '건너뛰기 줄 추가는 변경 전 시험이 통과해도 기준 변경')
  assert.equal(run('', { [t]: 'pass' }, { [t]: "+eq(read('새 사례'), 'x', 'new case')\n", [code]: '+x\n' }).filter((e) => e.includes(t)).length, 0, '사례 추가(강화)는 자동')
  // 변경 전 시험 실행 결과 분류
  assert.equal(classifyBaseRun(0, ''), 'pass')
  assert.equal(classifyBaseRun(1, 'Error: #4824 정답표와 다름'), 'assert')
  assert.equal(classifyBaseRun(1, "SyntaxError: The requested module './x.ts' does not provide an export named 'BENEFIT_ORDER'"), 'compat')
  // 규칙과 구현을 같은 PR로(규정 문서도 바꿈 → approval-gate가 대표 Approve 강제): 같은 정책 절이면 근거, 다른 절이면 아님
  const selfRun = (sections) => evaluateFiles([t, code, 'CLAUDE.md'], '', { ...edit, 'CLAUDE.md': '+규정\n' }, { resolve: { ...rs, selfRule: { ruleDocs: ['CLAUDE.md'], sections, ruleText: '+규정' } }, baseRun: { [t]: 'assert' }, registry: reg })
  assert.equal(selfRun(['공고 상세페이지 구성·공고 작성 체크리스트 최종 확정']).filter((e) => e.includes(t)).length, 0, '같은 PR의 같은 절 규정 변경은 근거(대표 Approve 대상)')
  assert.ok(selfRun(['공고 위치 확인 프로세스']).some((e) => e.includes('판정 기준이 바뀜')), '같은 PR이라도 다른 절 규정 변경은 근거 아님')
  console.log('통제 구조 A·B(정답 시험 기준 변경·승인 근거): 20/20 passed')
}


assert.ok(evaluateFiles(['.env.production']).length > 0, 'environment secrets blocked')
assert.ok(evaluateFiles(['src/lib/directionsPlan.ts']).length > 0, 'directions changes require regression')
assert.ok(evaluateFiles(['src/lib/jobCoords.ts']).length > 0, 'coordinates changes require regression')
assert.ok(evaluateFiles(['src/components/JobVietMap.tsx']).length > 0, 'map rendering requires regression')
assert.ok(evaluateFiles(['src/components/JobCard.tsx']).length > 0, 'job card changes require layout test')
assert.ok(evaluateFiles(['src/pages/KoreaJobDetail.tsx']).length > 0, 'Korea module needs scoped test')
assert.ok(evaluateFiles(['src/pages/JobDetail.tsx', 'scripts/test-job-location-detail.mjs']).length === 0, 'tested detail updates pass')
assert.ok(evaluateFiles(['src/lib/jobCoords.ts', 'src/lib/jobCoords.test.ts']).length === 0, 'tested coordinate changes pass')
// 바뀐 파일 목록은 git의 정확한 목록(--name-status -z)에서, 바뀐 줄은 파일마다 따로 받은 diff로(S4-4 — 예전 diff 글 읽기 함수는 지움)
const samplePatch = 'diff --git a/src/pages/JobDetail.tsx b/src/pages/JobDetail.tsx\n@@ -1,0 +1 @@\n+window.open(job.source_url)\n'
const parsedFiles = parseNameStatusZ('M\0src/pages/JobDetail.tsx\0')
assert.deepEqual(parsedFiles, ['src/pages/JobDetail.tsx'])
assert.ok(evaluateFiles(parsedFiles, '', { 'src/pages/JobDetail.tsx': samplePatch }).some(x => x.includes('원문 URL')), 'source URL leak blocked')
assert.ok(evaluateFiles(['src/pages/JobDetail.tsx', 'scripts/test-job-location-detail.mjs'], '', {'src/pages/JobDetail.tsx': '+// source_url is forbidden\n'}).length === 0, 'comment is not exposure')
console.log('Expanded policy negative/positive cases: 10/10 passed')

// 11-07 결정(#666 3단계): 회사·주소·급여 읽기 함수를 고치면 그 시험에 eq 사례가 더해져야 함
{
  const src = { 'src/lib/companyReader.ts': '+  const x = 1\n' }
  assert.match(evaluateFiles(['src/lib/companyReader.ts'], '', src).join(), /companyReader\.test\.ts에 eq/)
  assert.match(evaluateFiles(['src/lib/companyReader.ts', 'src/lib/companyReader.test.ts'], '', { ...src, 'src/lib/companyReader.test.ts': '-eq(n("a"), "", "x")\n' }).join(), /eq/)
  assert.deepEqual(evaluateFiles(['src/lib/companyReader.ts', 'src/lib/companyReader.test.ts'], '- 정책 확인: P-COMPANY — 사례만 추가, 읽는 순서 규정은 그대로', { ...src, 'src/lib/companyReader.test.ts': '+eq(n("Quán X"), "", "새 사례")\n' }).filter((e) => /Reader/.test(e)), [])
  assert.match(evaluateFiles(['src/lib/companyReader.ts', 'src/lib/companyReader.test.ts'], '', { ...src, 'src/lib/companyReader.test.ts': '+// eq(n("a"), "", "다음에 추가")\n' }).join(), /eq/)
  assert.deepEqual(evaluateFiles(['src/lib/salaryReader.test.ts'], '', { 'src/lib/salaryReader.test.ts': '+eq(1, 1, "y")\n' }).filter((e) => /Reader/.test(e)), [])
}

// 기준 커밋 보정(2026-11-26): 이벤트 이후 기준 브랜치가 앞으로 간 병합본에서 남의 변경이 PR 변경으로 섞이지 않는다.
{
  const chain = ['B0', 'B1', 'B2'] // 기준 브랜치 역사(오래된 → 최신), 현재 끝 = B2
  const anc = (a, b) => chain.includes(a) && chain.includes(b) && chain.indexOf(a) <= chain.indexOf(b)
  const eb = (eventBase, parents, { baseTip = 'B2', headSha = 'P' } = {}) => effectiveBase({ eventBase, headSha, parents, baseTip, isAncestor: anc })
  assert.equal(eb('B0', ['B1', 'P']), 'B1', '병합본 첫째 부모가 앞으로 간 기준이면 그것을 씀')
  assert.equal(eb('B1', ['B1', 'P']), 'B1', '같으면 그대로')
  assert.equal(eb('B1', ['X', 'P']), 'B1', '첫째 부모가 기준 브랜치 역사 밖(후보가 고른 커밋)이면 이벤트 값')
  assert.equal(eb('B2', ['B1', 'P']), 'B2', '첫째 부모가 이벤트 기준보다 옛것이면(뒤로 가기) 이벤트 값')
  assert.equal(eb('B0', ['B2', 'P'], { baseTip: 'B1' }), 'B0', '첫째 부모가 기준 브랜치 현재 끝보다 앞서면(역사 밖) 이벤트 값')
  assert.equal(eb('B0', ['B1', 'OTHER']), 'B0', '둘째 부모가 이벤트의 PR head와 다르면(이 PR로 만든 병합본이 아님) 이벤트 값')
  assert.equal(eb('B0', ['B1', 'P'], { headSha: null }), 'B0', 'PR head를 모르면 보정하지 않음')
  assert.equal(eb('B0', ['P']), 'B0', '병합본이 아니면(부모 1개) 이벤트 값')
  assert.equal(eb('B0', ['B1', 'P', 'Q']), 'B0', '부모 셋 이상이면 이벤트 값')
  assert.equal(eb(undefined, ['B1', 'P']), undefined, '기준 값이 없으면 그대로')
}
console.log('check-repository-policy: passed')
