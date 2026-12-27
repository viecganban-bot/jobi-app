/**
 * 급여 칸을 읽는 곳은 여기 하나 — 2026-11-01 Lee "읽는 규칙을 하나로".
 * 전에는 수집기(Python extract_salary)·상세 채우기(salaryFromSource)·OCR(포스터 급여)이 각자 규칙으로 급여를 읽어
 * 서로 다른 값을 썼다(#5231: 다시 수집이 맞는 급여를 빈 값으로 덮음). 이제 수집기는 급여를 읽지 않고,
 * OCR 단계(사진 있는 공고)와 상세 채우기(사진 없는 공고)가 이 함수 하나로 급여 칸을 채운다.
 * 0) 직무마다 급여가 다르면(급여 줄 2개 이상, 값이 다름) 위쪽 칸은 "Theo vị trí — xem chi tiết"(Lee 2026-10-28 복수직무 규칙, 숫자 합치기 금지).
 * 순서(앞이 이김): ① 원문 급여 이름표 줄(salaryFromSource) ② 원문 이름표 없는 금액(triệu·tr → 동 전체 금액·k + 지급 단위) ③ 포스터 사진 금액 ④ 원문 "thỏa thuận"·"cạnh tranh" 글자.
 * 모두 원문·포스터 글자 그대로이며 계산·추정·바꿔 쓰기를 하지 않는다.
 */
import { salaryFromSource, type SourceSalary } from './sourceSalary.ts'
import { cleanSourceText } from './jobDescriptionBuild.ts'
import { bare } from './jobDetailSections.ts'
import { roleAmountLine } from './jobRolePresentation.ts'

/** 포스터 사진 글자에서 급여 금액만 원문 그대로 고른다(주소·전화번호에서 추정하지 않음). */
export function posterSalaryEvidence(text: string | null | undefined): string[] {
  const ocr = String(text ?? '')
  const patterns = [
    /(?<!\d)\d{1,3}\s*(?:k|nghìn|nghin)\s*\/\s*(?:giờ|gio|h)(?![\p{L}\p{N}])/giu,
    /(?<!\d)\d{1,2}\s*[-–~]\s*\d{1,2}\s*(?:triệu|trieu|tr)(?:\s*\/\s*(?:tháng|thang))?(?![\p{L}\p{N}])/giu,
    /(?<!\d)\d{1,2}\s*(?:triệu|trieu|tr)\s*\/\s*(?:tháng|thang)(?![\p{L}\p{N}])/giu,
  ]
  const found = patterns.flatMap((pattern) => [...ocr.matchAll(pattern)].map((m) => ({ start: m.index ?? 0, value: m[0].trim() })))
  const selected: Array<{ start: number; value: string }> = []
  for (const p of found.sort((a, b) => a.start - b.start || b.value.length - a.value.length)) {
    if (!selected.some((q) => p.start < q.start + q.value.length && q.start < p.start + p.value.length)) selected.push(p)
  }
  return [...new Map(selected.map((p) => [bare(p.value), p.value])).values()]
}

// ② 이름표 없는 금액(옛 수집기 규칙을 옮김). "tr" 뒤에 글자가 이어지면(예: "trên") 금액이 아니다.
const TR = '(?:triệu|trieu|tr(?![\\p{L}]))'
// 2026-11-24 R #872(#6337 원문 "7tr5~ 12tr"): 'tr' 바로 뒤 한두 자리 숫자는 같은 금액의 소수 표기(7tr5 = 7,5 triệu)다.
//  예전 규칙은 이 표기를 몰라 "5~ 12tr"처럼 금액 중간부터 읽었다. 금액은 숫자 낱말 처음부터만 읽는다(앞이 글자·숫자면 안 됨).
const NUM = '\\d+(?:[.,]\\d+)?'
const VAL = `${NUM}\\s*${TR}(?:\\d{1,2}(?![\\p{L}\\p{N}]))?`
const START = '(?<![\\p{L}\\p{N}.,])'
const UNLABELED = [
  new RegExp(`${START}(?:${VAL}|${NUM})\\s*[-–~]\\s*${VAL}(?:\\s*\\/\\s*\\p{L}+|\\s*tháng|\\s*month)?`, 'iu'),
  new RegExp(`(?:từ|from)\\s*${VAL}`, 'iu'),
  new RegExp(`${START}${VAL}(?:\\s*\\/\\s*\\p{L}+|\\s*tháng|\\s*month)?`, 'iu'),
  /\d+\s*[-–]\s*\d+\s*\$/u,
]
// ②-2 동(đ) 전체 금액·k 금액(Lee 2026-11-07 #5633 "Ca ngày: 320.000đ/12 tiếng", "310k/11h"): 지급 단위("/giờ·/h·/N tiếng·/ngày·/ca·/tháng")가
//  붙은 금액만 읽는다. 수당·상여·지원·비용·보증금 줄의 금액은 급여가 아니므로 건너뛴다.
const AMT = '(?:\\d{1,3}(?:[.,]\\d{3})+\\s*(?:đ|đồng|vnđ|vnd)?|\\d{1,4}\\s*k)'
const PER = '\\s*\\/\\s*(?:\\d+\\s*)?(?:giờ|gio|h|tiếng|tieng|ngày|ngay|ca|tháng|thang)(?![\\p{L}])'
const DONG_K = new RegExp(`(?<![\\d.,])${AMT}(?:\\s*[-–~]\\s*${AMT})?(?:\\s*(?:đ|đồng|vnđ|vnd))?${PER}`, 'iu')
// 급여 단어 줄("THU NHẬP TỪ 8.300.000 - 12.000.000 VNĐ", Con Cưng 2026-11-11)은 지급 단위가 없어도 화폐 글자(đ·VNĐ)가 붙은 동 전체 금액을 읽는다.
//  급여 단어가 없는 줄은 지금처럼 지급 단위가 있어야 한다(수당·상여·비용 금액을 급여로 잡지 않게).
const DONG_CUR = new RegExp(`(?<![\\d.,])\\d{1,3}(?:[.,]\\d{3})+(?:\\s*(?:đ|đồng|vnđ|vnd))?(?:\\s*[-–~]\\s*\\d{1,3}(?:[.,]\\d{3})+)?\\s*(?:đồng|đ|vnđ|vnd)(?![\\p{L}])`, 'iu')
const NOT_PAY_LINE = /\b(?:ho tro|phu cap|thuong|chuyen can|phi|coc|dat coc|tang ca|an trua|an ca|xang xe|nha o)\b/
// "Lương và phụ cấp …: 7.300.000đ/tháng", "LƯƠNG & PHỤ CẤP 7.300.000Đ/THÁNG – CHƯA TÍNH TĂNG CA"(#5876 ZHAN AN, Lee 2026-11-10):
//  급여 단어가 있는 줄의 'phụ cấp'(급여에 포함)·'tăng ca'(포함/불포함 안내)는 급여 줄을 막지 않는다. 연장 수당 줄("lương tăng ca", "Tăng ca: …")은 그대로 건너뛴다.
const OTHER_NOT_PAY = /\b(?:ho tro|thuong|chuyen can|phi|coc|dat coc|an trua|an ca|xang xe|nha o)\b/
// 면제는 "급여+수당 합계" 이름표(luong va/&/+ phu cap)이거나 연장 포함/불포함 안내 낱말이 있을 때만(Codex #641: "Phụ cấp ngoài lương", "Tiền lương làm thêm tăng ca"는 급여가 아님).
const COMBINED_PAY = /\b(?:luong|thu nhap)\s*(?:va|&|\+|,)\s*phu cap\b/
const OT_INCLUDE = /\b(?:chua tinh|khong tinh|da gom|chua gom|bao gom|da bao gom|chua bao gom|da tinh|da co)\s+tang ca\b/
const NOT_BASE_PAY = /\b(?:ngoai luong|ngoai|them|lam them|tang ca\s*:)/
const notPay = (b: string) =>
  NOT_PAY_LINE.test(b) &&
  !(SALARY_WORD.test(b) && !OTHER_NOT_PAY.test(b) && !NOT_BASE_PAY.test(b) && (COMBINED_PAY.test(b) || OT_INCLUDE.test(b)))
const SALARY_WORD = /\b(?:luong|thu nhap|muc luong|salary)\b/
const VAGUE = /(?:thu nhập cạnh tranh|lương cạnh tranh|thỏa thuận|thoả thuận)/iu

const periodOf = (v: string): SourceSalary['period'] => {
  const b = bare(v)
  // "/12 tiếng"·"/11h"(2시간 이상 한 교대 금액)은 일급(Lee 2026-11-07). "/1h"는 시급.
  const shift = b.match(/\/\s*(\d+)\s*(?:tieng|gio|h)\b/)
  if (shift) return Number(shift[1]) >= 2 ? 'day' : 'hour'
  return /\/\s*(?:gio|h)\b/.test(b) ? 'hour' : /\/\s*ngay\b/.test(b) ? 'day' : /(?:\/\s*thang\b|\bthang\b|\bmonth\b)/.test(b) ? 'month' : null
}

export const MULTI_ROLE_SALARY = 'Theo vị trí — xem chi tiết'
// 직무별 급여 줄: "Lương"/"Mức lương"으로 시작하고 금액이나 thỏa thuận이 있는 줄. 같은 직무의 단계(thử việc·chính thức·cơ bản 등)는 세지 않는다.
const ROLE_PAY_LINE = /^(?:muc )?luong\b(?!\s*(?:co ban|cung|thu viec|chinh thuc|trung binh|tang ca|thang 13))/
const PAY_STAGE = /\b(?:thu viec|chinh thuc|co ban|trung binh|tang ca|toi thieu|toi da)\b/

function perRoleSalaryLines(lines: string[]): string[] {
  const pay = lines.filter((l) => {
    const b = bare(l)
    return ROLE_PAY_LINE.test(b) && !PAY_STAGE.test(b) && (/\d/.test(b) || /\bthoa thuan\b/.test(b))
  })
  return [...new Map(pay.map((l) => [bare(l.slice(l.search(/[:：]/) + 1) || l), l])).values()]
}

// 단위가 다른 금액을 하나로 잇은 줄("380 nghìn - 18 triệu/tháng")은 한 급여 범위가 아니다 — 어느 쪽도 급여로 읽지 않는다.
const MIXED_UNIT_RANGE = /\d\s*(?:nghìn|nghin|k)\s*[-–~]\s*\d[\d.,]*\s*(?:triệu|trieu|tr)(?![\p{L}])/iu

// 교대별 일급 줄("Ca ngày: 380.000đ / 11 giờ", "Ca đêm: 410.000đ / 11 giờ"): 교대마다 금액이 다르면 각각 그대로 보여 준다(합치거나 범위로 만들지 않음, Lee 2026-12-09 #7520).
const SHIFT_PAY_LINE = /^ca (?:ngay|dem|sang|chieu|toi)\b[^\d]{0,12}\d/

export function readSalary(sourceText: string | null | undefined, ocrText?: string | null): SourceSalary | null {
  const all = cleanSourceText(sourceText).text.normalize('NFC').split('\n').map((l) => l.trim()).filter(Boolean)
  const roleLines = perRoleSalaryLines(all)
  if (roleLines.length >= 2) return { salary: MULTI_ROLE_SALARY, period: null, evidence: roleLines }
  // 2026-11-24 R #872(#6337): 직무 제목 없이 "3 Nam & Nữ Phục Vụ : 7tr5~ 12tr"처럼 인원 + 직무 : 금액 줄이 서로 다른 직무로 2개 이상이어도 여러 직무(같은 판정 roleAmountLine).
  const inlineRoles = all.filter((l) => roleAmountLine(l))
  if (new Set(inlineRoles.map((l) => roleAmountLine(l)!.role)).size >= 2) return { salary: MULTI_ROLE_SALARY, period: null, evidence: inlineRoles }
  const shiftLines = all.map((l) => l.replace(/^[-•*\s]+/, '')).filter((l) => SHIFT_PAY_LINE.test(bare(l)) && periodOf(l) === 'day' && !notPay(bare(l)))
  if (new Set(shiftLines.map((l) => (l.match(/\d[\d.,]*/) ?? [''])[0])).size >= 2) return { salary: shiftLines.join(' · '), period: 'day', evidence: shiftLines }
  const labeled = salaryFromSource(sourceText)
  if (labeled && !MIXED_UNIT_RANGE.test(labeled.salary)) return labeled
  const lines = all.filter((l) => !MIXED_UNIT_RANGE.test(l))
  // 급여 단어가 있는 줄을 먼저 본다(상여·수당 줄의 금액을 급여로 잡지 않게).
  for (const pool of [lines.filter((l) => SALARY_WORD.test(bare(l))), lines]) {
    for (const re of UNLABELED) {
      for (const line of pool) {
        const m = line.match(re)
        if (m) return { salary: m[0].trim(), period: periodOf(m[0]), evidence: [line] }
      }
    }
  }
  for (const [pool, patterns] of [[lines.filter((l) => SALARY_WORD.test(bare(l))), [DONG_K, DONG_CUR]], [lines, [DONG_K]]] as const) {
    for (const line of pool) {
      if (notPay(bare(line))) continue
      for (const re of patterns) {
        const m = line.match(re)
        if (m) return { salary: m[0].trim(), period: periodOf(m[0]), evidence: [line] }
      }
    }
  }
  const wages = posterSalaryEvidence(ocrText)
  if (wages.length) return { salary: 'Theo poster: ' + wages.join(' · '), period: null, evidence: wages }
  const vague = lines.find((l) => VAGUE.test(l))
  if (vague) return { salary: (vague.match(VAGUE) as RegExpMatchArray)[0], period: null, evidence: [vague] }
  return null
}
