// 관리자 분류 결과 재사용(대표 2026-12-17 지시서 7번 격리 검증 — 순수 함수 부분). 실행: npm test
// src 시험은 node 형식 정의 없이 돈다(tsconfig) — 같은 뜻의 작은 확인 함수
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const assert = {
  equal(a: unknown, b: unknown, m = '') { if (a !== b) throw new Error(`${m}: ${String(a)} ≠ ${String(b)}`) },
  deepEqual(a: unknown, b: unknown, m = '') { if (!same(a, b)) throw new Error(`${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`) },
  ok(v: unknown, m = '') { if (!v) throw new Error(m) },
}
import { adminLineKinds, adminBenefitReuse, adminDecidedKeys, decisionArtifactPicks, strictLine, pickScope, reuseRows, type PickRow } from './adminPicks.ts'
import { buildDescriptionFromSources } from './jobDescriptionBuild.ts'
import { lineKey } from './aiClassifyGuard.ts'

const LINE = 'Được đi du lịch hằng năm cùng công ty'
const KEY = lineKey(LINE)
const pick = (o: Partial<PickRow>): PickRow => ({ job_id: 1, field: 'line_kind', evidence: LINE, value: { section: '05', scope: 'job' }, status: 'applied_by_lee', created_at: '2026-12-17T01:00:00Z', ...o })
const SRC = `Tuyển công nhân\n${LINE}\nLH 0912345678`
const build = (kinds: ReturnType<typeof adminLineKinds>, source = SRC) => buildDescriptionFromSources([{ name: 'source_text', text: source }], { lineKinds: kinds })
const sectionOf = (kinds: ReturnType<typeof adminLineKinds>, source = SRC, line = LINE) => build(kinds, source).lines.find((l) => l.line === line)?.key

// 시험 줄은 규칙이 칸을 못 정하는 줄이어야 한다(관리자가 고르는 줄)
assert.ok(build({}).unclassified.some((u) => u.line === LINE), '시험 줄은 규칙이 못 정한 줄')

// ① 이번 공고에만(기본): 그 공고에는 적용, 다른 공고·새 공고에는 퍼지지 않는다
{
  const picks = [pick({})]
  assert.equal(adminLineKinds({}, picks, 1, SRC)[KEY]?.section, '05', '이번 공고에 적용')
  assert.equal(sectionOf(adminLineKinds({}, picks, 1, SRC)), '05')
  assert.equal(adminLineKinds({}, picks, 2, SRC)[KEY], undefined, '다른 공고에 퍼지지 않음')
  assert.equal(adminLineKinds({}, picks, null, SRC)[KEY], undefined, '새 공고에 퍼지지 않음')
  assert.equal(pickScope(true), 'job', '예전 복리후생 선택(value true)은 이번 공고만')
}
// ② 다음 공고에도: 같은 표현이 있는 새 공고·재판정 공고에 관리자 값으로 쓰인다(새 등록 jobId null = 재판정 다른 공고 — 같은 결과)
{
  const picks = [pick({ value: { section: '05', scope: 'common' } })]
  const fresh = adminLineKinds({}, picks, null, SRC), rejudge = adminLineKinds({}, picks, 7, SRC)
  assert.deepEqual(fresh[KEY], { section: '05', by: 'lee' }, '새 공고에 관리자 값(출처 lee)')
  assert.deepEqual(rejudge, fresh, '새 등록과 재판정이 같은 칸 표')
  assert.equal(build(fresh).description, build(rejudge).description, '새 등록과 재판정이 같은 상세요강')
  assert.equal(sectionOf(fresh), '05')
  // AI 값보다 관리자 값이 먼저
  assert.deepEqual(adminLineKinds({ [KEY]: { section: '07', by: 'ai' } }, picks, null, SRC)[KEY], { section: '05', by: 'lee' }, 'AI 칸보다 관리자 공통 값')
  // 표현이 다르면(성조·숫자) 옮기지 않는다 — 같은 열쇠(성조 무시)라도 글자가 다르면 쓰지 않음
  const noTone = SRC.replace(LINE, 'Duoc di du lich hang nam cung cong ty')
  assert.equal(adminLineKinds({}, picks, null, noTone)[KEY], undefined, '성조가 다른 표현은 같은 표현이 아님')
  assert.equal(adminLineKinds({}, picks, null, 'Tuyển công nhân')[KEY], undefined, '원문에 없는 표현은 만들지 않음')
  assert.equal(adminLineKinds({}, picks, null, SRC.replace(LINE, '- ' + LINE + '.'))[KEY]?.section, '05', '목록 표시·끝 마침표만 다른 것은 같은 표현')
  // 추가 AI 호출 없음: 관리자가 정한 줄은 AI에 물을 줄에서 빠진다
  assert.ok(adminDecidedKeys(picks, null, SRC).has(KEY))
  assert.ok(!build(fresh).unclassified.some((u) => u.line === LINE), '못 정한 줄(=AI에 물을 줄)에서 빠짐')
}
// ③ 수정: 가장 최근 관리자 결정이 다음 판정에 쓰인다 / 해제: 이후 쓰이지 않는다(기록은 남김)
{
  const first = pick({ value: { section: '05', scope: 'common' }, created_at: '2026-12-17T01:00:00Z' })
  const changed = { ...first, value: { section: '07', scope: 'common' }, created_at: '2026-12-17T02:00:00Z' }
  assert.equal(adminLineKinds({}, [first, { ...changed, job_id: 3 }], null, SRC)[KEY]?.section, '07', '수정한 값(최근)이 다음 판정에')
  assert.equal(adminLineKinds({}, [changed], 1, SRC)[KEY]?.section, '07', '이번 공고도 수정한 값')
  const released = { ...changed, status: 'rejected', created_at: '2026-12-17T03:00:00Z' }
  assert.equal(adminLineKinds({}, [released], null, SRC)[KEY], undefined, '해제 → 새 공고에 쓰지 않음')
  assert.equal(adminLineKinds({}, [released], 1, SRC)[KEY], undefined, '해제 → 그 공고도 관리자 값 없음')
  assert.deepEqual(adminLineKinds({ [KEY]: { section: '07', by: 'ai' } }, [released], null, SRC)[KEY], { section: '07', by: 'ai' }, '해제 뒤 AI 값은 그대로')
  // 예전 관리자 칸(detail_line_kinds 'lee')은 지우지 않고 그대로 쓰이며, 해제 기록이 있으면 쓰이지 않는다
  const legacy = { [KEY]: { section: '05' as const, by: 'lee' as const } }
  assert.deepEqual(adminLineKinds(legacy, [], 9, SRC), legacy, '예전 관리자 칸 그대로')
  assert.equal(adminLineKinds(legacy, [{ ...released, value: { section: '05', scope: 'common', legacy: true } }], 9, SRC)[KEY], undefined, '예전 관리자 칸 해제')
  // 이 공고만 해제하면 다른 공고의 공통 결정과 관계없이 이 공고에는 관리자 값 없음
  assert.equal(adminLineKinds({}, [{ ...first, job_id: 3 }, { ...first, job_id: 1, value: { section: '05', scope: 'job' }, status: 'rejected', created_at: '2026-12-17T05:00:00Z' }], 1, SRC)[KEY], undefined)
}
// ④ 복리후생: 다음 공고에도 → 같은 표현만, 부정·지급 조건·직무별 조건은 옮기지 않음
{
  const meal = (o: Partial<PickRow> = {}): PickRow => ({ job_id: 1, field: 'meal_provided', evidence: 'Bao ăn trưa tại công ty', value: { scope: 'common' }, status: 'applied_by_lee', created_at: '2026-12-17T01:00:00Z', ...o })
  const src = 'Tuyển công nhân\nBao ăn trưa tại công ty\nLH 0912345678'
  assert.deepEqual(adminBenefitReuse([meal()], null, src, src), [{ field: 'meal_provided', evidence: 'Bao ăn trưa tại công ty', from: 1 }], '공통 → 새 공고에 옮김')
  assert.deepEqual(adminBenefitReuse([meal()], 5, src, src), adminBenefitReuse([meal()], null, src, src), '새 등록과 재판정 같음')
  assert.deepEqual(reuseRows(adminBenefitReuse([meal()], null, src, src))[0], { field: 'meal_provided', evidence: 'Bao ăn trưa tại công ty', value: { scope: 'reused', from: 1 }, role: null, model: 'lee', status: 'suggested' }, '출처 = 관리자 공통 선택(어느 공고에서)')
  assert.deepEqual(adminBenefitReuse([meal({ value: { scope: 'job' } })], null, src, src), [], '이번 공고만 → 옮기지 않음')
  assert.deepEqual(adminBenefitReuse([meal(), meal({ job_id: 2, status: 'rejected', created_at: '2026-12-17T02:00:00Z' })], null, src, src), [], '최근 결정이 해제 → 옮기지 않음')
  // 부정문
  assert.deepEqual(adminBenefitReuse([meal()], null, 'Tuyển công nhân\nKhông bao ăn trưa tại công ty', ''), [], '부정 표현(다른 글자)은 같은 표현 아님')
  assert.deepEqual(adminBenefitReuse([meal()], null, 'Tuyển công nhân, không\nBao ăn trưa tại công ty', ''), [], '앞에 붙은 부정어(원문 문맥) → 기존 부정문 검사로 거름')
  // 금액·숫자
  const fuel = { ...meal(), field: 'fuel', evidence: 'Hỗ trợ xăng xe 500k/tháng' }
  assert.deepEqual(adminBenefitReuse([fuel], null, 'Hỗ trợ xăng xe 300k/tháng', ''), [], '금액이 다르면 같은 표현 아님')
  assert.equal(adminBenefitReuse([fuel], null, 'Hỗ trợ xăng xe 500k/tháng', '').length, 1, '금액까지 같으면 옮김')
  // 지급 조건: 현금 주거 지원을 기숙사 제공으로 옮기지 않음(기존 appliedFlags 기준)
  const dorm = { ...meal(), field: 'dormitory', evidence: 'Hỗ trợ ở 500.000đ/tháng' }
  assert.deepEqual(adminBenefitReuse([dorm], null, 'Hỗ trợ ở 500.000đ/tháng', ''), [], '현금 지급 조건은 기숙사 칸으로 옮기지 않음')
  // 직무별 조건: 직무 줄에 붙은 표현, 복수직무 식사는 공고 전체로 옮기지 않음
  assert.deepEqual(adminBenefitReuse([meal()], null, src, 'Nhân viên part-time — Bao ăn trưa tại công ty'), [], '직무별 줄')
  assert.deepEqual(adminBenefitReuse([meal()], null, src, 'Thợ hàn full-time — Lương 10tr\nPhụ bếp part-time — Lương 25k/h'), [], '복수직무 식사')
  // 이 공고에서 관리자가 이미 정하거나 해제한 줄은 다시 옮기지 않음
  assert.deepEqual(adminBenefitReuse([meal(), meal({ job_id: 5, value: { scope: 'job' }, status: 'rejected' })], 5, src, src), [], '이 공고 해제 우선')
  assert.equal(strictLine('  - Bao ăn TRƯA.  '), 'bao ăn trưa')
}
// 공고 번호 없는 관리자 결정(대표 2026-12-18 #1633 최종 수정): research_artifacts admin-line-pick 줄 → 공통 결정 모양(job_id null)
{
  const line = 'Được nghỉ chủ nhật'
  const k = lineKey(line)
  const base = { [k]: { section: '05' as const, by: 'lee' as const } }
  const art = (payload: Record<string, unknown>) => ({ payload: { line, section: '03', released: false, at: '2026-12-18T01:00:00Z', ...payload } })
  assert.deepEqual(decisionArtifactPicks([art({})]), [{ job_id: null, field: 'line_kind', evidence: line, value: { section: '03', scope: 'common', legacy: true }, status: 'applied_by_lee', created_at: '2026-12-18T01:00:00Z' }])
  assert.deepEqual(decisionArtifactPicks([art({ section: '99' }), art({ line: '' }), { payload: null }]), [], '칸 번호·줄 글자가 없으면 쓰지 않음')
  const mine = adminLineKinds(base, decisionArtifactPicks([art({})]), null, `x\n${line}`)
  assert.deepEqual(mine[k], { section: '03', by: 'lee' }, '공고 번호 없는 수정이 예전 칸을 덮음')
  assert.equal(adminLineKinds(base, decisionArtifactPicks([art({ released: true })]), null, line)[k], undefined, '해제하면 예전 칸도 새 공고에 쓰지 않음')
  assert.deepEqual(adminLineKinds(base, decisionArtifactPicks([art({})]), null, 'Được nghỉ chủ nhật 2 ngày')[k], { section: '05', by: 'lee' }, '표현이 다르면(숫자 등) 공통 결정을 옮기지 않음 — 예전 칸 그대로')
  // 더 최근 결정이 이긴다: 공고에 붙은 공통 결정 ↔ 공고 번호 없는 결정
  const jobCommon: PickRow = { job_id: 7, field: 'line_kind', evidence: line, value: { section: '06', scope: 'common' }, status: 'applied_by_lee', created_at: '2026-12-18T02:00:00Z' }
  assert.deepEqual(adminLineKinds(base, [jobCommon, ...decisionArtifactPicks([art({ released: true })])], null, line)[k], { section: '06', by: 'lee' }, '더 최근 공고 결정')
  assert.equal(adminLineKinds(base, [jobCommon, ...decisionArtifactPicks([art({ released: true, at: '2026-12-18T03:00:00Z' })])], null, line)[k], undefined, '더 최근 해제')
  // 어떤 공고의 자기 결정도 아니다: 공고 7의 이번 공고만 결정이 그대로 이김
  const own: PickRow = { ...jobCommon, value: { section: '02', scope: 'job' }, created_at: '2026-12-01T00:00:00Z' }
  assert.deepEqual(adminLineKinds(base, [own, ...decisionArtifactPicks([art({ released: true, at: '2026-12-18T03:00:00Z' })])], 7, line)[k], { section: '02', by: 'lee' })
  assert.ok(adminDecidedKeys(decisionArtifactPicks([art({})]), null, line).has(k), '정한 줄은 AI에 다시 묻지 않음')
}
console.log('adminPicks: all assertions passed')
