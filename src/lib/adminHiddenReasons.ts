// 관리자 공고 내용 보기의 비공개 이유(Lee 2026-10-30, 실제 막은 사유까지 대표 2026-12-27). 이미 남아 있는 기록만 읽는다 — 새로 판정하지 않는다.
//  ① 공고 칸(admin_job_r7_read) ② 공고 검사표 기록(ocr_check.inspect) ③ 받는 곳이 원본 이력에 남긴 공개 실패 코드(publish_reason·publish_diag)

/** 받는 곳이 남긴 공개 실패 기록(코드만) — api/_lib/admin-crawl-source.js publishRecord. */
export type PublishRecord = { reason: string; diag?: { blocking?: { key: string }[]; gate?: string; duplicate?: string } }
type Check = { status?: string; mismatches?: { field?: string; value?: unknown }[]; inspect?: { items?: { key: string; ok: boolean; reviewOnly?: boolean }[] } }

/** 공개를 막는 검사 항목의 이름. 막지 않는 항목(표시·보완)은 여기 없다 — jobInspect.blocksPublish와 같은지 adminHiddenReasons.test.ts가 확인한다. */
export const ITEM: Record<string, string> = {
  required_fields: 'Thiếu mục bắt buộc (필수 항목 누락)', pin: 'Chưa xác định vị trí trên bản đồ (지도 핀 없음)', salary: 'Lương không khớp bài gốc (급여 불일치)',
  benefits: 'Phúc lợi không khớp bài gốc (복리후생 불일치)', occupation: 'Chưa phân loại ngành nghề (직업분류 안 됨)', ocr: 'Chưa đối chiếu ảnh (포스터 대조 안 됨)',
  roles: 'Thiếu vị trí tuyển trong mô tả (직무 빠짐)', source_lost: 'Thiếu dòng của bài gốc (원문 줄 빠짐)', company: 'Tên công ty không hợp lệ (회사명 이상)',
  screen: 'Chưa đối chiếu màn hình (화면 대조 안 됨)', hours_review: 'Giờ làm cần kiểm tra lại (근무시간 확인 필요)',
}
const NO_CONTACT = 'Không có số liên hệ (연락처 없음)'
const GATE: Record<string, string> = { no_address_text: 'Không có địa chỉ (주소 없음)', no_application_path: NO_CONTACT }
const DUPLICATE: Record<string, string> = { suspect: 'Nghi trùng tin — chờ chọn (중복 의심, 결정 대기)', duplicate: 'Đã xác định trùng tin (중복으로 결정됨)' }
const REASON: Record<string, string> = {
  closed: 'Đã hết hạn nộp hồ sơ (마감 지남)', no_pin: ITEM.pin!, unclassified: 'Còn dòng chưa phân mục (칸 못 정한 줄)', ocr_required: ITEM.ocr!, ocr_mismatch: 'Ảnh không khớp (사진 대조 불일치)',
  not_completed: 'Xử lý khi nhận tin chưa xong (받을 때 처리 미완료)', changed: 'Tin bị thay đổi khi đang đăng (공개 중 내용 바뀜)',
}

export function hiddenReasons(j: Record<string, unknown>, record: PublishRecord | null = null, duplicate: 'suspect' | 'duplicate' | null = null): string[] {
  const r: string[] = []
  if (j.admin_hidden) r.push('Quản trị viên đã ẩn (관리자가 숨김)')
  if (!j.occupation_code) r.push('Thiếu mã nghề occupation_code (직업코드 없음 → 공개 게이트가 비공개)')
  else if (!j.occupation_evidence) r.push('Thiếu bằng chứng nghề occupation_evidence (원문 근거 없음)')
  // 주소·연락처는 DB 공개 게이트의 판정이 기준(Zalo·이메일도 연락처) — 판정 기록이 없을 때만 전화 칸을 본다
  const gate = String(j.publish_gate_reason ?? '')
  if (GATE[gate]) r.push(GATE[gate])
  else if (!gate && !j.employer_phone) r.push(NO_CONTACT)
  const check = (j.ocr_check && typeof j.ocr_check === 'object' ? j.ocr_check : {}) as Check
  if (check.status === 'mismatch') r.push('Ảnh không khớp R7 (사진 대조 불일치): ' + (check.mismatches ?? []).map((m) => `${m.field}=${String(m.value)}`).join(', '))
  if (duplicate) r.push(DUPLICATE[duplicate]!)
  // 검사표 기록(다시 검사한 결과)이 있으면 그것이 최신이고, 없을 때만 받을 때의 실패 코드를 쓴다
  const items = check.inspect?.items
  const keys = Array.isArray(items) ? items.filter((i) => !i.ok && !i.reviewOnly && ITEM[i.key]).map((i) => i.key) : (record?.diag?.blocking ?? []).map((b) => b.key)
  for (const key of keys) {
    if ((key === 'occupation' && !j.occupation_code) || (key === 'ocr' && check.status === 'mismatch')) continue   // 위에서 이미 적음
    r.push(ITEM[key] ?? `Chưa đạt kiểm tra: ${key}`)
  }
  if (!Array.isArray(items) && record) {
    if (REASON[record.reason]) r.push(REASON[record.reason]!)
    else if (!r.length) r.push(`Chưa đạt kiểm tra: ${record.reason}`)
  }
  if (!r.length && !Array.isArray(items) && !record) r.push('Chưa có kết quả kiểm tra công khai (공개 검사 기록 없음)')
  return [...new Set(r)]
}
