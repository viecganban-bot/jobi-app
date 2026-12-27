// 앱 카드 표시 정리(대표 2026-11-29 독립 검토): 원문에서 온 제목·회사·급여 글자 가운데 보기만 어지러운 것을 앱 카드에서만 다듬는다.
// 원문 값(DB·상세 화면의 원문 보존)은 바꾸지 않고, 웹 카드가 쓰는 공용 함수(lib/cardText·mainJobCards)도 건드리지 않는다 — 앱 전용 표시 단계.
/** 제목 앞의 떠돌이 기호(닫는 괄호·쉼표·대시 …)와 끝의 열린 괄호를 지운다. 지우고 나면 빈 글이면 원래 글을 그대로 쓴다. */
export function tidyTitle(title: string): string {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim()
  const cleaned = t.replace(/^[\]\)\}>,.:;|\-–—•·\s]+/, '').replace(/[\[\(\{<\-–—|\s]+$/, '').trim()
  return cleaned || t
}
/** 회사 이름이 통째로 대괄호에 싸여 있으면 대괄호만 벗긴다("[Nhà Hàng A]" → "Nhà Hàng A"). */
export function tidyCompany(name: string): string {
  const t = String(name ?? '').replace(/\s+/g, ' ').trim()
  const m = t.match(/^\[([^\[\]]+)\]$/)
  return m ? m[1].trim() : t
}
/** 급여 글자: 끝의 마침표를 지우고 'VNĐ·VND'를 앱 카드 표기('đ')로 통일한다("6.000.000 – 9.000.000 VNĐ/tháng." → "6.000.000 – 9.000.000đ/tháng"). */
export function tidySalary(text: string): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  const out = t.replace(/\s*VN[ĐD](?=[\s/.,;)]|$)/gi, 'đ').replace(/[.\s]+$/, '').trim()
  return out || t
}
