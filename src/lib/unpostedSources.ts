// 못 올린 글 고르기(대표 2026-12-25 "못 살린 거 관리자 페이지에 넣어"): 원문 보관함 요약 줄에서 공고로 저장되지 않은 글만 남긴다.
/** 관리자 원문 보관함 요약 한 줄(api/_lib/admin-crawl-source.js summarize). */
export type SourceRow = { name: string; source: string; title: string; firstAt: string | null; lastOutcome: string | null; lastReason: string | null; jobId: number | null }

const NOT_SAVED = new Set(['held', 'review', 'unfound', 'rejected', 'ingest_rejected'])
/** 못 올린 공고로 세지 않는 글: 어느 공단인지 모름(대표 2026-12-25)·채용 글 아님·마감 지남·수수료 소개소. */
const NOT_COUNTED = /^(?:park_unnamed|not_job_posting|deadline_expired|agency_fee)/

export const isUnposted = (r: SourceRow) => r.jobId == null && NOT_SAVED.has(r.lastOutcome ?? '') && !NOT_COUNTED.test(r.lastReason ?? '')

const REASONS: [RegExp, string][] = [
  [/^(?:no_company|company_unconfirmed)/, 'Thiếu tên công ty'],
  [/^no_location_text/, 'Thiếu địa chỉ'],
  [/^location_ambiguous/, 'Có nhiều vị trí, chưa chọn được'],
  [/^not_found/, 'Không tìm thấy trên bản đồ'],
  [/^no_contact/, 'Thiếu liên hệ'],
  [/^occupation_(?!ai_unavailable)/, 'Chưa rõ ngành nghề'],
  [/unavailable|failed|quota|limit|error/, 'Đang chờ kiểm tra lại'],
]
export const unpostedReason = (reason: string | null) => REASONS.find(([re]) => re.test(reason ?? ''))?.[1] ?? 'Lý do khác'
