// AI 칸·복리후생 판정 안전장치 시험 — AI가 무엇을 답해도 목록·원문 밖은 버린다.
import { guardAiResult, lineKey, buildPrompt, jobFlagCodes, appliedFlags } from './aiClassifyGuard.ts'
import { buildDescriptionFromSources } from './jobDescriptionBuild.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }

const source = 'NAM , NỮ (14-50t)\nLàm ngồi linh kiện tai nghe\nCó xe đưa đón\nKhông có ký túc xá\nHỗ trợ tiền xăng xe máy 300k/tháng'
const lines = ['NAM , NỮ (14-50t)', 'Làm ngồi linh kiện tai nghe']
const g = guardAiResult({
  kinds: [
    { line: 'NAM , NỮ (14-50t)', section: '02' },
    { line: 'Làm ngồi linh kiện tai nghe', section: '01' },
    { line: 'Dòng AI tự bịa', section: '01' },          // 준 적 없는 줄 → 버림
    { line: 'NAM , NỮ (14-50t)', section: '99' },        // 목록 밖 칸 → 버림
  ],
  benefits: [
    { code: 'shuttle_bus', evidence: 'Có xe đưa đón' },
    { code: 'fuel', evidence: 'Hỗ trợ tiền xăng xe máy 300k/tháng' }, // 단어 목록에 없던 표현도 뜻으로 잡힘
    { code: 'dormitory', evidence: 'ký túc xá' },        // 앞에 "Không có" → 부정이라 버림
    { code: 'meal_provided', evidence: 'Có bữa ăn miễn phí' }, // 원문에 없음 → 버림
    { code: 'free_money', evidence: 'Có xe đưa đón' },   // 목록 밖 → 버림
  ],
}, { lines, source })
assert(JSON.stringify(g.kinds) === JSON.stringify([{ line: 'NAM , NỮ (14-50t)', section: '02' }, { line: 'Làm ngồi linh kiện tai nghe', section: '01' }]), 'kinds: ' + JSON.stringify(g.kinds))
assert(JSON.stringify(g.benefits.map((b) => b.code)) === JSON.stringify(['shuttle_bus', 'fuel']), 'benefits: ' + JSON.stringify(g.benefits))
assert(g.rejected.length === 5, 'rejected 5: ' + JSON.stringify(g.rejected))
assert(guardAiResult('not json', { lines, source }).kinds.length === 0, '엉뚱한 답은 아무것도 안 씀')
assert(buildPrompt(lines, source).includes('"NAM , NỮ (14-50t)"'), 'prompt lists lines as JSON')
// AI가 "- "를 붙여 돌려줘도 같은 줄(#4824 실측)
assert(guardAiResult({ kinds: [{ line: '- NAM , NỮ (14-50t)', section: '02' }] }, { lines, source }).kinds.length === 1, 'dash prefix tolerated')

// 저장된 번호표는 단어 규칙이 못 정한 줄에 쓰이고, Lee가 정한 것은 항상 이긴다
const kinds = { [lineKey('NAM , NỮ (14-50t)')]: { section: '02' as const, by: 'ai' as const }, [lineKey('Có xe đưa đón')]: { section: '07' as const, by: 'lee' as const } }
const b = buildDescriptionFromSources([{ name: 'source_text', text: 'NAM , NỮ (14-50t)\nCó xe đưa đón' }], { lineKinds: kinds })
const at = (line: string) => b.lines.find((l) => l.line === line)?.key
assert(at('NAM , NỮ (14-50t)') === '02', 'AI 번호표 → 02')
assert(at('Có xe đưa đón') === '07', 'Lee 번호표가 단어 규칙(05)을 이김')
assert(b.unclassified.length === 0, '번호표가 있으면 칸 못 정한 줄 없음')
console.log('aiClassifyGuard.test.ts: 목록·원문 밖 답 버림, 부정 문장, 저장된 번호표·Lee 우선 검사 통과')

const housingSource = 'Có KTX và hỗ trợ tìm trọ'
const housingResult = guardAiResult({ benefits: [
  { code: 'dormitory', evidence: 'Có KTX' },
  { code: 'housing_search', evidence: 'hỗ trợ tìm trọ' },
] }, { lines: [], source: housingSource })
assert(housingResult.benefits.map(b => b.code).join(',') === 'dormitory,housing_search', 'room search is distinct from cash rent support')

// 결정 0006: 여러 직무 공고는 AI가 식사를 찾아도 공고 전체 식사 칸을 켜지 않는다(다른 칸은 그대로).
const found = [{ code: 'meal_provided' as const, evidence: 'Bao ăn 2 bữa' }, { code: 'shuttle_bus' as const, evidence: 'Có xe đưa đón' }]
const multiRole = 'Quyền lợi\nCÔ RỬA BÁT FULL TIME — Bao ăn 2 bữa\nNHÂN VIÊN NAM/NỮ CHẠY BÀN PART TIME — Mức lương: 30k-35k/ 1h'
assert(jobFlagCodes(found, multiRole).join(',') === 'shuttle_bus', 'multi-role job: no global meal flag')
assert(jobFlagCodes(found, 'Quyền lợi\nBao ăn 2 bữa').join(',') === 'shuttle_bus,meal_provided', 'single-role job keeps meal flag')
assert(jobFlagCodes(found, 'CÔ RỬA BÁT FULL TIME — Bao ăn 2 bữa\nCÔ RỬA BÁT FULL TIME — Tháng nghỉ 4 ngày').join(',') === 'shuttle_bus,meal_provided', 'one role repeated is not multi-role')

// Lee 2026-12-07 방법 변경: 낱말표에 없다는 이유만으로 AI 판정을 거부하지 않는다(검사를 통과한 판정은 공고 칸을 켠다).
// 예전(2026-10-28 ②)에는 낱말표가 거부권을 가져 AI-only 셔틀 표현이 제안으로만 남았다 — 같은 실패가 5421·7485로 두 번 나와 방법을 바꿨다.
const aiOnly = [{ code: 'shuttle_bus' as const, evidence: 'Công ty lo phương tiện đi lại hằng ngày' }, { code: 'meal_provided' as const, evidence: 'Bao ăn 2 bữa' }]
assert(appliedFlags(aiOnly, 'Quyền lợi\nBao ăn 2 bữa').join(',') === 'shuttle_bus,meal_provided', 'AI wording outside the word list is applied when the AI guards pass')
assert(appliedFlags(aiOnly, multiRole).join(',') === 'shuttle_bus', 'multi-role meal never becomes a global flag (shuttle still applies)')

// 7485(2026-12-07): "Bao chỗ ăn, ở nếu muốn ở tại quán" — AI는 식사·숙소 제공으로 맞게 읽었는데 낱말표에 없어 칸이 꺼져 있던 사례. 조건부(희망자) 숙소도 숙소 제공이다.
{
  const t = 'Bao chỗ ăn, ở nếu muốn ở tại quán'
  const r = guardAiResult({ benefits: [{ code: 'meal_provided', evidence: 'Bao chỗ ăn' }, { code: 'dormitory', evidence: t }] }, { lines: [], source: `Nhà hàng Bún Chả cần tuyển 2 nhân viên nướng chả\n${t}\nLiên hệ: 0912345678` })
  assert(r.benefits.length === 2, '7485 AI evidence is in the source and not negated')
  assert(appliedFlags(r.benefits, `Nhà hàng Bún Chả cần tuyển 2 nhân viên nướng chả\n${t}`).join(',') === 'dormitory,meal_provided', '7485 "Bao chỗ ăn, ở nếu muốn ở tại quán" turns dormitory and meal on')
  console.log('aiClassifyGuard.test.ts: 7485 식사·숙소 제공 통과')
}

// #728 S7(5421): "Bao ăn ở"(숙식 제공)는 기숙사 — AI가 맞게 읽었는데 낱말표에 없어 버려지던 사례. 부정문은 여전히 버린다.
{
  const dorm = [{ code: 'dormitory' as const, evidence: 'Bao ăn ở' }, { code: 'meal_provided' as const, evidence: 'Bao ăn ở' }]
  assert(appliedFlags(dorm, 'Tuyển phụ bếp\nBao ăn ở\nLương thoả thuận').includes('dormitory'), '5421 "Bao ăn ở" turns the dormitory flag on')
  assert(!appliedFlags([{ code: 'dormitory' as const, evidence: 'Hỗ trợ ăn ở' }], 'Hỗ trợ ăn ở').includes('dormitory'), '"Hỗ trợ ăn ở"(지원)는 모호해 확정하지 않음 — AI 제안으로만 남음')
  assert(!appliedFlags([{ code: 'dormitory' as const, evidence: 'Hỗ trợ ăn ở: 1.000.000đ/tháng (trả tiền mặt)' }], 'Hỗ trợ ăn ở: 1.000.000đ/tháng (trả tiền mặt)').includes('dormitory'), 'cash "Hỗ trợ ăn ở: 1.000.000đ" is an allowance, not dormitory')
  for (const t of ['Bao ăn ở, 2 bữa/ngày', 'Bao ăn ở (phòng 2 người)']) {
    assert(appliedFlags([{ code: 'dormitory' as const, evidence: t }], t).includes('dormitory'), `"${t}" is dormitory (number is not an amount)`)
  }
  const neg = guardAiResult({ benefits: [{ code: 'dormitory', evidence: 'bao ăn ở' }] }, { lines: [], source: 'Không bao ăn ở' })
  assert(neg.benefits.length === 0, 'negated "Không bao ăn ở" is still rejected')
  console.log('aiClassifyGuard.test.ts: 5421 숙식 제공 통과')
}
