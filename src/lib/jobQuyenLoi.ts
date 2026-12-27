// Lee 2026-10-29 상세페이지 새 구성(CLAUDE.md "공고 상세페이지 구성 확정"):
// 받는 것 줄 판정(지급 방식·주기 / Thưởng·Phụ cấp / 연장 수당 금액 / Bảo hiểm) — 4칸 틀에서 근무조건 급여 아래·복리후생에 원문 줄을 복사할 때 쓴다(상세요강에서도 지우지 않음).
// 식사·숙소·통근버스는 상단 아이콘에 있으므로 여기서 다루지 않는다.
import { salaryAmounts, DETAIL_LABELS, type DetailSection } from './jobDetailSections'

/** 기준 공고(승인된 기존 틀 유지, Lee 2026-10-29 "기준 공고는 절대 건드리지 마"). */
export const BASELINE_FRAME_JOB_IDS: ReadonlySet<string> = new Set(['sb-4824'])

/** 틀은 2가지(Lee 2026-11-09 "적용"): 기준 공고(KDA)만 기존 틀, 나머지는 모두 알바몬 4칸 틀.
 *  알바몬 틀(Lee 2026-10-30 "알바몬처럼"): 상단 카드 + 근무조건·모집조건·근무지역·상세요강 4개. Quyền lợi 칸 없음,
 *  받는 것은 근무조건 급여 아래·복리후생에 원문 줄 그대로 복사(상세요강은 원문 전체, 지우지 않음).
 *  예전 10-29 Quyền lợi 틀(3건)은 새 틀로 합치고 그 틀 전용 코드(받는 것 칸 옮기기)는 지웠다.
 *  시범 공고 전용 목록(sb-4828)은 공고 삭제 뒤 판정에 영향이 없어 지웠다(#1380 D, #1388). */
export function usesAlbamonLayout(id: string): boolean {
  return !BASELINE_FRAME_JOB_IDS.has(id)
}

/** 원문 줄을 지우지 않고 근무조건에 보일 줄만 고른다(급여 아래: 지급 방식·보너스·수당·연장 수당 / 복리후생: 보험). 01은 제외.
 *  급여 칸 정리(Lee 2026-11-10 "Mức lương 왜케 지저분해", 글 모형 #647 — 근무조건 한 칸 최대 3줄 규칙):
 *  ① 위 금액(topSalary)과 같은 금액이 든 줄은 빼고, 그 줄의 "chưa tính / đã gồm tăng ca"만 짧은 표시(overtimeNote)로
 *  ② "…:"로 끝나는 제목 줄, 대문자 홍보 줄("THƯỞNG GẮN BÓ ĐẾN 1.000.000Đ")은 뺀다 ③ 남은 줄은 3줄까지. 뺀 줄은 상세요강에 원문 그대로 있다. */
export const SALARY_CELL_MAX = 3
/** 줄의 금액이 모두 위 금액과 같을 때만 반복으로 본다(다른 금액이 하나라도 있으면 내역이라 남긴다). */
const repeatsTop = (line: string, top: number[]) => { const a = salaryAmounts(line); return top.length > 0 && a.length > 0 && a.every((x) => top.includes(x)) }
export function albamonConditionLines(sections: DetailSection[], topSalary?: string | null): { salary: string[]; insurance: string[]; overtimeNote?: string } {
  const salary: string[] = [], insurance: string[] = []
  const top = salaryAmounts(topSalary)
  let overtimeNote: string | undefined
  for (const sec of sections) {
    if (sec.key === '01') continue
    for (const raw of sec.lines) {
      const line = raw.replace(/^\s*[-•*]\s+/, '').trim()
      const key = quyenLoiKeyOf(line)
      if (key === 'insurance') { insurance.push(line); continue }
      if (!key) continue
      const t = lower(line)
      if (repeatsTop(line, top)) {
        overtimeNote ??= /(?:chưa|không|khong|ko) (?:tính|bao gồm|gồm|bao gom|gom|tinh) (?:cả |luôn )?(?:tăng ca|tang ca)/u.test(t) ? 'chưa tính tăng ca'
          : /(?:đã (?:gồm|bao gồm|tính)|bao gồm|da gom) (?:tăng ca|tang ca)/u.test(t) ? 'đã gồm tăng ca' : undefined
        continue
      }
      const letters = line.replace(/[^\p{L}]/gu, '')
      if (/[:：]\s*$/.test(line) || (letters.length >= 4 && letters === letters.toLocaleUpperCase('vi'))) continue
      salary.push(line)
    }
  }
  return { salary: [...new Set(salary)].slice(0, SALARY_CELL_MAX), insurance: [...new Set(insurance)], ...(overtimeNote ? { overtimeNote } : {}) }
}

/** "Độ tuổi: 18 - 50 tuổi" 같은 원문 줄에서 나이 값(모집조건 칸이 비어 있을 때만 씀). */
export function sourceAgeValue(sections: DetailSection[]): string | undefined {
  for (const sec of sections) for (const raw of sec.lines) {
    const m = raw.replace(/^\s*[-•*]\s+/, '').trim().match(/^(?:độ tuổi|tuổi)\s*[:：]\s*(.+)$/iu)
    if (m) return m[1].trim()
  }
  return undefined
}

export type QuyenLoiKey = 'pay' | 'bonus' | 'overtime' | 'insurance'

// 성조를 지우면 "thưởng"(보너스)과 "thường"(보통) 이 같아지므로 성조 있는 글자 그대로 비교한다(성조 없이 쓴 원문용 변형만 따로).
const lower = (s: string) => s.normalize('NFC').toLowerCase()
const PAY = /(trả lương|nhận lương|lĩnh lương|thanh toán lương|tra luong|nhan luong)/u
const INSURANCE = /(bhxh|bhyt|bảo hiểm|bao hiem)/u
const OVERTIME = /(tăng ca|tang ca)/u
const MONEY = /\d[\d.,]*\s*(k|đ|đồng|vnđ|vnd|%|lần|triệu|tr)(?![\p{L}])|x\s*\d/u
const BONUS = /(thưởng|phụ cấp|khích lệ|chuyên cần|trợ cấp|hỗ trợ (xăng|nhà|đi lại|tiền)|phu cap|khich le|chuyen can|tro cap)/u

/** 원문 한 줄이 어느 칸인지. 해당 없음 = null (상세요강에 그대로). */
// 원문 소제목 줄("Thu nhập và phụ cấp", "Quyền lợi:" 등)은 내용이 아니므로 옮기지 않는다.
const HEADING = /^(?:thu nhập(?: và phụ cấp)?|phúc lợi(?: và môi trường làm việc)?|quyền lợi|chế độ(?: đãi ngộ)?|lương thưởng|đãi ngộ)\s*[:：]?$/u
export function quyenLoiKeyOf(line: string): QuyenLoiKey | null {
  const t = lower(line).replace(/^\s*[-•*]\s+/, '').trim()
  if (HEADING.test(t)) return null
  if (INSURANCE.test(t)) return 'insurance'
  if (OVERTIME.test(t) && MONEY.test(t)) return 'overtime'
  if (BONUS.test(t)) return 'bonus'
  if (PAY.test(t)) return 'pay'
  return null
}

/** 2026-11-04: 근무조건 복리후생 칸용 보험 짧은 표시. 원문 줄에 적힌 보험만(BHXH·BHYT·BHTN), 없으면 'Bảo hiểm'. 지어내지 않음. */
export function insuranceTags(lines: string[]): string[] {
  const out: string[] = []
  for (const line of lines) {
    const t = line.normalize('NFC').toLowerCase()
    const found = [
      [/bhxh|bảo hiểm xã hội/u, 'BHXH'], [/bhyt|bảo hiểm y tế/u, 'BHYT'], [/bhtn|bảo hiểm thất nghiệp/u, 'BHTN'],
    ].filter(([re]) => (re as RegExp).test(t)).map(([, tag]) => tag as string)
    for (const tag of found.length ? found : (/bảo hiểm|bh\b/u.test(t) ? ['Bảo hiểm'] : [])) if (!out.includes(tag)) out.push(tag)
  }
  return out
}

/**
 * 최신 4칸 틀 상세 구성(CLAUDE.md 「공고 상세페이지 구성 … 최종 확정」 2026-10-30, Lee 2026-11-10 "세부구성은 왜 안바꿔?").
 * 원문 줄(detailSections 결과)을 지우지 않고 확정 자리로 나눈다. 글자는 그대로.
 * - ② 모집조건: 자격 줄(02) → 'Kinh nghiệm'(경험 낱말 줄 1개, DB 값이 없을 때) + 'Yêu cầu khác'(나머지)
 * - ① 근무조건 Phụ cấp·Thưởng: 상여·수당 줄(albamonConditionLines, 최대 3줄) / 보험은 ① Phúc lợi 짧은 표시
 * - ④ 상세요강(Lee 2026-11-22 "상단내용 포함"): 원문 줄 전부 — Nội dung công việc(01 + 07 설명 줄 + 근무시간·형태 줄) · Yêu cầu ứng viên(02)
 *   · Tăng ca(연장 줄) · Thu nhập và phụ cấp(04) · Môi trường làm việc(05) · Quy trình tuyển dụng(06 연락처 외) · Liên hệ(전화·Zalo·이메일 줄)
 * - 위쪽(①②·제목·주소·급여)에 이미 나온 줄도 ④에서 빼지 않는다(①②는 같은 줄을 따로 보여 줄 뿐).
 * - 근무시간·형태 줄(03 연장·연차 외)은 ① 근무시간이 비어 있으면 그 칸에도(최대 3줄) 보인다.
 */
export interface Compose1030 {
  experience?: string
  otherRequirements: string[]
  allowance: string[]
  overtimeNote?: string
  hours: string[]
  detail: DetailSection[]
}
const CONTACT_LINE = /(?:điện thoại|đt|sđt|hotline|zalo|email|e-mail|liên hệ)\s*[:：]|(?:\+?84|0)[\d .-]{8,}\d|@[\w-]+\.[a-z]{2,}/iu
const OT_LINE = /tăng ca|tang ca|làm thêm giờ|ngoài giờ/iu
// 연차 줄("14–16 ngày phép năm")은 근무시간이 아니라 복리후생이다(대표 2026-12-23, #8235 — 줄 칸 AI가 03으로 답함). 근무 시각·요일이 같이 적힌 줄은 근무시간 줄로 둔다.
const isLeaveLine = (l: string) => /ngày\s+phép|phép\s*\/?\s*năm|nghỉ\s+phép/iu.test(l) && !/\d\s*(?:h|:|giờ|tiếng)|(?<!\p{L})(?:ca|chủ nhật|cn|thứ|t[2-7]|ngày làm|giờ làm)(?!\p{L})/iu.test(l)
export function albamonCompose(sections: DetailSection[], ctx: { title?: string | null; company?: string | null; addresses?: (string | null | undefined)[]; salary?: string | null; hasHours?: boolean; preference?: string | null }): Compose1030 {
  const at = (k: string) => sections.find((s) => s.key === k)?.lines.map((l) => l.trim()) ?? []
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const cond = albamonConditionLines(sections, ctx.salary)
  // 02 → ②
  const req = at('02')
  // ② Kinh nghiệm 칸에 DB 값이 이미 보이면 같은 줄은 다시 넣지 않는다
  const pref = fold(String(ctx.preference ?? ''))
  const expIdx = pref ? -1 : req.findIndex((l) => /kinh nghiệm|kinh nghiem/iu.test(l))
  const experience = expIdx >= 0 ? req[expIdx] : undefined
  const otherRequirements = req.filter((l, i) => i !== expIdx && !(pref && fold(l) === pref))
  // 03·04 → 연장 줄은 ④ Tăng ca, 연차 줄은 ④ 05, 나머지 03은 ① 근무시간(비었을 때)
  const ot: string[] = [], timeLines: string[] = [], leave: string[] = []
  for (const l of at('03')) (OT_LINE.test(l) ? ot : isLeaveLine(l) ? leave : timeLines).push(l)
  const top = salaryAmounts(ctx.salary)
  const pay: string[] = []
  for (const l of at('04')) (OT_LINE.test(l) && !repeatsTop(l, top) ? ot : pay).push(l)
  const hours = !ctx.hasHours ? timeLines.slice(0, SALARY_CELL_MAX) : []
  const env = [...at('05'), ...leave] // 보험 문장(시용 조건 등)은 모바일에서 ① 복리후생이 숨겨지므로 원문 그대로 남긴다
  const contact: string[] = [], process: string[] = []
  for (const l of at('06')) (CONTACT_LINE.test(l) ? contact : process).push(l)
  const extra: string[] = []
  for (const l of at('07')) (CONTACT_LINE.test(l) ? contact : extra).push(l)
  // Lee 2026-11-22 "원래 상세내용은 상단내용 포함해서 넣는거야"(10-30 확정 ④ 원문 전체·11-01 "위쪽 칸과 겹쳐도 지우지 않음"으로 되돌림):
  // 위쪽(①②·제목·주소·급여)에 나온 줄도 ④에 원문 그대로 모두 넣는다. ①②의 값은 위 그대로 따로 만든다(옮기는 게 아니라 같이 보여 줌).
  const detail: DetailSection[] = [
    // 회사 소개·모집 안내 줄("… cần tuyển …")은 업무 앞, 그 밖의 설명 줄은 업무 뒤, 근무시간·형태 줄은 끝
    { key: '01' as const, label: DETAIL_LABELS['01'], lines: [...extra.filter((l) => /tuyển|tuyen/iu.test(l)), ...at('01'), ...extra.filter((l) => !/tuyển|tuyen/iu.test(l)), ...timeLines] },
    { key: '02' as const, label: DETAIL_LABELS['02'], lines: req },
    { key: '03' as const, label: 'Tăng ca', lines: ot },
    { key: '04' as const, label: DETAIL_LABELS['04'], lines: pay },
    { key: '05' as const, label: 'Môi trường làm việc', lines: env },
    { key: '06' as const, label: 'Quy trình tuyển dụng', lines: process },
    { key: '07' as const, label: 'Liên hệ', lines: contact },
  ].filter((s) => s.lines.length) as DetailSection[]
  return { experience, otherRequirements, allowance: cond.salary, ...(cond.overtimeNote ? { overtimeNote: cond.overtimeNote } : {}), hours, detail }
}
