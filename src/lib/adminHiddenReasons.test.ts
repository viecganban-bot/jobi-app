import { hiddenReasons, ITEM } from './adminHiddenReasons.ts'
import { blocksPublish, INSPECT_KEYS } from './jobInspect.ts'

const eq = (a: string[], b: string[], name: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`) }
const ok = { occupation_code: '81', occupation_evidence: 'công nhân', employer_phone: '0900000000', publish_gate_reason: 'ok' }
const item = (key: string, pass = false) => ({ key, label: key, ok: pass })

eq(Object.keys(ITEM).sort(), INSPECT_KEYS.filter((key) => blocksPublish({ key, label: key, ok: false })).sort(), '이름표 = 검사표가 공개를 막는 항목 전부(항목이 늘면 여기서 걸린다)')
eq(hiddenReasons({ ...ok, ocr_check: { inspect: { items: [{ ...item('required_fields'), reviewOnly: true }, item('pin')] } } }), ['Chưa xác định vị trí trên bản đồ (지도 핀 없음)'], '원문에 없는 필수 항목 경고는 막은 사유가 아니다')
eq(hiddenReasons({ ...ok }), ['Chưa có kết quả kiểm tra công khai (공개 검사 기록 없음)'], '기록이 하나도 없으면 없다고 적는다')
eq(hiddenReasons({ ...ok, ocr_check: { inspect: { items: [item('pin'), item('photo'), item('junk'), item('public'), item('salary', true)] } } }), ['Chưa xác định vị trí trên bản đồ (지도 핀 없음)'], '검사표에서 공개를 막은 항목만(사진·표시 항목·공개 상태는 막지 않음)')
eq(hiddenReasons({ ...ok }, { reason: 'inspect_failed', diag: { blocking: [{ key: 'source_lost' }, { key: 'new_code' }] } }), ['Thiếu dòng của bài gốc (원문 줄 빠짐)', 'Chưa đạt kiểm tra: new_code'], '검사 기록이 없으면 받을 때의 실패 코드')
eq(hiddenReasons({ ...ok, ocr_check: { inspect: { items: [item('salary')] } } }, { reason: 'inspect_failed', diag: { blocking: [{ key: 'pin' }] } }), ['Lương không khớp bài gốc (급여 불일치)'], '다시 검사한 기록이 받을 때 기록보다 먼저')
eq(hiddenReasons({ ...ok }, { reason: 'held_by_rule', diag: { duplicate: 'suspect' } }, 'suspect'), ['Nghi trùng tin — chờ chọn (중복 의심, 결정 대기)'], '중복 의심')
eq(hiddenReasons({ ...ok }, { reason: 'held_by_rule' }), ['Chưa đạt kiểm tra: held_by_rule'], '모르는 코드는 그대로 보인다')
eq(hiddenReasons({ ...ok, employer_phone: null, publish_gate_reason: 'no_application_path' }, { reason: 'closed' }), ['Không có số liên hệ (연락처 없음)', 'Đã hết hạn nộp hồ sơ (마감 지남)'], '연락처·마감')
eq(hiddenReasons({ ...ok, employer_phone: null }, { reason: 'no_pin' }), ['Chưa xác định vị trí trên bản đồ (지도 핀 없음)'], '게이트가 통과(Zalo·이메일)면 전화가 없어도 연락처 없음이 아니다')
eq(hiddenReasons({ employer_phone: '09', ocr_check: { status: 'mismatch', mismatches: [{ field: 'salary', value: '9tr' }] } }, { reason: 'inspect_failed', diag: { blocking: [{ key: 'occupation' }, { key: 'ocr' }] } }),
  ['Thiếu mã nghề occupation_code (직업코드 없음 → 공개 게이트가 비공개)', 'Ảnh không khớp R7 (사진 대조 불일치): salary=9tr'], '같은 사유를 두 번 적지 않는다')
console.log('adminHiddenReasons ok')
