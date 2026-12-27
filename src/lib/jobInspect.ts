/**
 * 공고 1개 자동 검사표 — 2026-10-25 Lee 결정("하나씩 올리면서 문제를 다 찾고, 크롤링 땐 문제가 나오면 안 된다").
 * 공고를 올리면 기계가 이 항목을 전부 보고 Lee에게 보낸다(scripts/ops/job-inspect.mjs).
 * 크롤링 시작 조건: 새 공고 연속 10개가 전부 통과.
 * 여기 항목은 "Lee가 화면에서 보고 문제라고 할 것"을 기계가 먼저 찾는 것이다. 새 문제를 찾으면 항목을 하나 더한다.
 */
// 화면이 실제로 보여 주는 것(detailSections)과 그 소제목 낱말(headingOf)만 만드는 쪽에서 읽는다 — 검사 대상 자체이기 때문. 나머지 읽기는 검사기 전용(inspectReading, R2 #753).
import { bare, detailSections, headingOf, phonesIn, salaryAmounts, stripPhones, type ShownAbove } from './jobDetailSections.ts'
import { sourceLines, covers, sameLine, timeRanges, promoLike, contactRepeat, hasPayAmount, MEAL_WORDS, cardReadableSalary, enoughContact, hasEmailContact } from './inspectReading.ts'

export interface InspectInput extends ShownAbove {
  id: number
  description?: string | null
  source_text?: string | null
  category?: string | null
  occupation_code?: string | null
  active?: boolean | null
  admin_hidden?: boolean | null
  image_count?: number
  ocr_status?: string | null
  /** 지도 핀: 'exact' | 'gate' | 'area' | null(없음) */
  pin?: string | null
  unlocated_reason?: string | null
  shuttle_bus?: boolean | null
  dormitory?: boolean | null
  meal_provided?: boolean | null
  unclassified_lines?: string[]
  /** 상세요강 보충(detail-fill) 뒤에도 원문에서 빠진 줄 — 이미 계산된 값(ocr_check.detail_fill.still_missing). */
  still_missing_lines?: string[]
  /** 회사명(원문 줄 빠짐 검사에서 회사명만 있는 줄은 위쪽에 보이므로 허용) */
  company?: string | null
  /** 담당자 이름(위쪽 연락 버튼에 보임) */
  contact_name?: string | null
  /** Explicit fields supplied by the publication worker. Missing values fail closed. */
  postingFields?: { hours?: string | null; employment_type?: string | null; application_deadline?: string | null; num_hires?: string | number | null; reviewOnly?: boolean }
  /** 대표 사진·로고 출처(Lee 2026-11-07): brand/photo/site, 공용 사진이면 로고 찾기 결과(none/excluded/no_place/quota), 아직이면 pending. */
  photo?: PhotoSource
  /**
   * 화면 대조 검사(#646, src/lib/screenAudit.ts — scripts/ops/detail-read.mjs가 관리자 비공개 상세로 기록). 같은 내용 지문의 결과만 넘긴다.
   * ok = 확정 오류 없음(unsure = 판정 불명확 건수, 공개는 막지 않음) / fail = 확정 오류 / pending = 비공개 공고인데 아직 대조 전 / none = 이미 공개 중이고 대조 기록 없음(공개 유지).
   */
  screen?: { state: 'ok' | 'fail' | 'pending' | 'none'; detail?: string; unsure?: number }
}
export type PhotoSource = 'brand' | 'brand_icon' | 'photo' | 'site' | 'none' | 'excluded' | 'no_place' | 'quota' | 'pending' | 'before_rule'
const PHOTO_LABEL: Record<PhotoSource, string> = {
  brand: '브랜드 로고', brand_icon: '브랜드 로고(사이트 아이콘 — 로고 그림 없음, brand-logo.yml로 받기)', photo: '공고 사진', site: '회사 웹사이트 로고', none: '공용 사진(회사 웹사이트 없음)',
  excluded: '공용 사진(웹사이트가 SNS·쇼핑몰·구인 사이트)', no_place: '공용 사진(Google이 회사를 모름)',
  quota: '공용 사진(이번 달 Google 한도)', pending: '로고 찾기 대기', before_rule: '공용 사진(로고 찾기 전 등록 공고)',
}
/** 검사표 항목 키 전체. 규정 표(job_posting_rules.check_ref)의 inspect:<키>는 이 안에 있어야 한다(job-inspect가 매번 확인). */
export const INSPECT_KEYS = ['pin', 'sections', 'duplicate', 'junk', 'salary', 'benefits', 'occupation', 'ocr', 'new_kind',
  'roles', 'hours_twice', 'source_lost', 'promo_in_07', 'company', 'card', 'public', 'hours_review', 'required_fields', 'photo', 'still_missing', 'screen'] as const
export interface InspectItem { key: string; label: string; ok: boolean; detail?: string; reviewOnly?: boolean }
export interface InspectResult { ok: boolean; items: InspectItem[] }

const SITE_JUNK = /^(?:hien so|thong tin co ban|ca nhan dang tuyen|nha tuyen dung)$/
// 원문에 복리후생이 있는데 위쪽 표시(아이콘)가 꺼져 있는지 찾는 용도(표시 자체는 이 단어 목록을 쓰지 않는다).
// 검사 쪽 낱말표는 일부러 만드는 쪽과 따로 둔다 — 같은 표를 쓰면 생산이 틀릴 때 검사도 같이 틀린다(#728, 결정 0004 독립).
// (만드는 쪽의 옛 낱말표 benefitWords.ts는 부르는 곳이 없어 지웠다 — 복리후생 판정은 AI, 결정 0009.)
// 대신 같은 사례(예: 5421 "Bao ăn ở")를 양쪽 시험에 둔다(jobInspect.test.ts·aiClassifyGuard.test.ts).
export const BENEFIT_HINTS: Array<{ key: 'shuttle_bus' | 'dormitory' | 'meal_provided'; label: string; re: RegExp }> = [
  { key: 'shuttle_bus', label: 'Xe đưa đón', re: /\b(?:xe dua don|xe dua ruoc|xe don|dua don)\b/ },
  { key: 'dormitory', label: 'Ký túc xá', re: /\b(?:ky tuc xa|ktx|cho o mien phi|bo tri (?:cho )?an o|bao (?:an )?o|cho o)\b/ },
  // 2026-11-02 Lee: 식비 수당(phụ cấp ăn uống 등)도 식사 혜택 — 낱말 규칙 한 곳(lib/mealBenefit.ts).
  { key: 'meal_provided', label: 'Ăn ca', re: MEAL_WORDS },
]
const NEGATED = /\b(?:khong|ko|k co|tu tuc)\b/

export function inspectJob(j: InspectInput): InspectResult {
  const items: InspectItem[] = []
  const add = (key: string, label: string, ok: boolean, detail?: string) => items.push({ key, label, ok, detail })
  const above: ShownAbove = { title: j.title, phones: j.phones, addresses: j.addresses, salary: j.salary, values: j.values, valueGroups: j.valueGroups }
  const view = detailSections(j.description, above)
  const shown = view.sections.flatMap((s) => s.lines)
  if (j.postingFields) {
    const filled = (v: unknown) => v != null && String(v).trim() !== ''
    const p = j.postingFields
    const mandatory: Array<[string, boolean]> = [
      ['급여', filled(j.salary)], ['근무시간', filled(p.hours)], ['고용형태', filled(p.employment_type)],
      ['업직종', filled(j.occupation_code) && filled(j.category)], ['모집마감', filled(p.application_deadline)],
      ['모집인원', filled(p.num_hires)], ['주소', (j.addresses ?? []).some(filled)],
      ['업무 내용', (view.sections.find(s => s.key === '01')?.lines.length ?? 0) > 0], ['연락처', (j.phones ?? []).some(enoughContact) || hasEmailContact(j.description, j.source_text)],
    ]
    const missing = mandatory.filter(([, ok]) => !ok).map(([name]) => name)
    add('required_fields', '필수 9개 항목', missing.length === 0, missing.length ? `누락: ${missing.join(', ')} — 원문에 없으면 확인 필요(추정 입력 금지)` : undefined)
    if (p.reviewOnly) items[items.length - 1].reviewOnly = true
  }

  // 1. 지도 핀
  add('pin', '지도 핀', !!j.pin, j.pin ? ({ exact: '정확한 위치', gate: '공단 입구', area: '동·공단 대략 위치' } as Record<string, string>)[j.pin] ?? j.pin
    : j.unlocated_reason ? '위치를 못 찾음(원문엔 주소 있음)' : '근무지 정보 없음')
  // 2. 상세요강 칸 나누기 성공(원문 통째로 기타란에 떨어지지 않음)
  add('sections', '상세요강 칸 나누기', !view.usedFallback && shown.length > 0, view.usedFallback ? '칸을 못 나눠 전부 기타란' : shown.length ? undefined : '상세요강 비어 있음')
  // 3. 같은 줄 두 번
  const dups: string[] = []
  shown.forEach((a, i) => shown.forEach((b, k) => { if (k > i && sameLine(a, b)) dups.push(a) }))
  add('duplicate', '상세요강 같은 줄 반복 없음', !dups.length, dups.length ? dups.slice(0, 3).join(' / ') : undefined)
  // 4. 사이트 화면 글자·가려진 번호·값 없는 이름표
  // 값 없는 이름표 = 상세요강 글 순서에서 아래에 내용이 없는 '…:' 줄(글 끝·칸 제목 바로 위·또 다른 '…:' 이름표 바로 위).
  //  2026-11-11 Lee(MediaMart sb-5994 "Yêu cầu chung:" + 아래 "Nam/Nữ, từ 18 tuổi trở lên"): 아래 줄 모양(글머리·낱말 수·tuyển)으로
  //  예외를 4번 붙여 온 것(11-03·11-04·11-06·11-10)을 지우고, 아래에 같은 묶음 글이 있는지 하나로 본다.
  //  화면 칸(view.sections)은 줄 종류별로 다시 모아 순서가 바뀌므로 글 순서(description)로 본다.
  // 이름표는 짧은 줄(60자 이하)만 — ':'로 끝나는 긴 소개 문장은 이름표가 아니다(2026-11-03 Bảo An VCC).
  const isLabel = (l: string) => /[:：]\s*$/.test(l) && bare(l).length <= 60
  const order = String(j.description ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const shownSet = new Set(shown.map((l) => l.trim()))
  const emptyLabels = order.filter((l, i) => shownSet.has(l) && isLabel(l) &&
    (i + 1 >= order.length || isLabel(order[i + 1]) || !!headingOf(order[i + 1])))
  const junk = [...shown.filter((l) => SITE_JUNK.test(bare(l)) || /\d[\d .]{2,}\*{2,}/.test(l)), ...emptyLabels]
  add('junk', '사이트 글자·빈 이름표 없음', !junk.length, junk.length ? junk.slice(0, 3).join(' / ') : undefined)
  // 5. (폐지 2026-11-01 Lee "빠짐 0": 10-30 확정 ④ 원문 전체 — 위쪽 칸과 겹치는 줄도 보여 준다)
  // 6. 급여 칸: 원문에 급여가 있는데 위쪽 급여가 비어 있음
  const srcL = sourceLines(j.source_text)
  // 사이트 정보 칸은 이름표 줄 다음 줄이 값이다("Lương tối thiểu:" / "9 triệu") — 이름표와 다음 줄을 이어서 본다(만드는 쪽의 이름표 묶기에 기대지 않음).
  const srcSalary = srcL.some((l, i) => { const t = /[:：]\s*$/.test(l) && srcL[i + 1] ? l + ' ' + srcL[i + 1] : l; return /\b(?:luong|thu nhap|muc luong)\b/.test(bare(t)) && hasPayAmount(t) })
  // 급여 칸이 채워져 있어도 원문과 맞는지 본다(2026-12-09 #7520: 비어 있는지만 봐서 "380 nghìn - 18 triệu/tháng"의 뒤쪽만 월급으로 잘린 값이 통과했다).
  //  만드는 쪽(salaryReader)을 쓰지 않고 원문 글자에서 따로 본다(검사기 독립성): ① 원문 급여 범위의 앞 금액(단위 명시)이 급여 칸에 없고 뒤 금액만 있음 ② 원문의 교대 일급 줄(Ca ngày/Ca đêm …đ)이 있는데 그 금액이 하나도 급여 칸에 없음.
  const salaryNow = String(j.salary ?? '').trim()
  const nowAmounts = salaryAmounts(salaryNow)
  let salaryMismatch = ''
  if (salaryNow && nowAmounts.length && !/^theo vi tri|thoa thuan|canh tranh|^theo poster/.test(bare(salaryNow))) {
    const RANGE = /(\d[\d.,]*\s*(?:triệu|trieu|tr|nghìn|nghin|k|đồng|đ|vnđ|vnd))\s*[-–~]\s*(\d[\d.,]*\s*(?:triệu|trieu|tr|nghìn|nghin|k|đồng|đ|vnđ|vnd))/iu
    const payTexts = srcL.map((l, i) => (/^(?:luong|thu nhap|muc luong)\s*[:：]?$/.test(bare(l)) && srcL[i + 1] ? l + ' ' + srcL[i + 1] : l))
      .filter((t) => /\b(?:luong|thu nhap|muc luong)\b/.test(bare(t)))
    for (const t of payTexts) {
      const m = t.match(RANGE)
      const lo = m ? salaryAmounts(m[1])[0] : undefined, hi = m ? salaryAmounts(m[2])[0] : undefined
      if (m && lo && hi && lo < hi && nowAmounts.includes(hi) && !nowAmounts.includes(lo)) { salaryMismatch = `원문 급여 범위 "${m[0].trim()}"의 앞 금액이 급여 칸에 없음`; break }
    }
    const shiftAmounts = srcL.filter((l) => /^(?:[-•*\s]*)ca (?:ngay|dem|sang|chieu|toi)\b/.test(bare(l)) && hasPayAmount(l)).flatMap((l) => salaryAmounts(l))
    if (!salaryMismatch && shiftAmounts.length && !shiftAmounts.some((a) => nowAmounts.includes(a))) salaryMismatch = '원문 교대별 급여(Ca ngày/Ca đêm)가 급여 칸에 없음'
  }
  add('salary', '급여 칸', (!!salaryNow || !srcSalary) && !salaryMismatch, !salaryNow && srcSalary ? '원문엔 급여가 있는데 위쪽 급여 칸이 비어 있음' : salaryMismatch || undefined)
  // 7. 복리후생 표시: 원문에 있는데 위쪽 표시가 꺼짐
  const text = bare([j.source_text, j.description].filter(Boolean).join('\n'))
  const missed = BENEFIT_HINTS.filter((b) => {
    const m = text.match(b.re)
    if (!m || j[b.key] === true) return false
    // A benefit shown with its explicit role is not a promise to every role.
    const scopedBenefit = view.sections.find(s => s.key === '05')?.lines.some(line =>
      /(?:full|part)[ -]?time\s*—/i.test(line) && b.re.test(bare(line)))
    if (j[b.key] == null && scopedBenefit) return false
    const before = text.slice(Math.max(0, (m.index ?? 0) - 12), m.index ?? 0)
    return !NEGATED.test(before)
  })
  add('benefits', '복리후생 표시', !missed.length, missed.length ? '원문에 있는데 표시 안 됨: ' + missed.map((b) => b.label).join(', ') : undefined)
  // 8. 직업분류·업종 메뉴
  // 2026-11-30 Lee 결정(F4/#973-1): 업종이 khac여도 공식 직업 코드가 있으면(DB 공개 게이트 R8 근거) 실패가 아니라 정보 표시만 한다. 코드가 없으면 그대로 실패.
  const khac = ['khac', 'other'].includes(String(j.category))
  const classified = !!j.occupation_code && !!j.category
  add('occupation', '직업분류·업종 메뉴', classified, classified ? (khac ? '업종 기타(khac) — 직업 코드 있음, 정보 표시(공개 유지)' : undefined) : !j.occupation_code ? '직업 코드 없음' : '업종 없음')
  // 9. 포스터 글자 대조
  if ((j.image_count ?? 0) > 0) add('ocr', '포스터 글자 대조', j.ocr_status === 'ok' || j.ocr_status === 'no_text', j.ocr_status ? `결과: ${j.ocr_status}` : '아직 안 읽음')
  // 9-1. 대표 사진·로고(Lee 2026-11-07): 출처 표시만 — 공개·연속 통과에는 영향 없음(INFO_ONLY)
  if (j.photo) add('photo', '대표 사진·로고', j.photo !== 'pending', PHOTO_LABEL[j.photo])
  // 10. 칸을 못 정한 새 종류 줄
  const unc = j.unclassified_lines ?? []
  add('new_kind', '칸 못 정한 줄 없음', !unc.length, unc.length ? unc.slice(0, 3).join(' / ') : undefined)
  // 10-1. 붙인 뒤에도 빠진 줄(Lee 2026-11-09): detail-fill이 이미 계산한 값을 표시만 — 코드 수정 필요 신호, 공개·연속 통과 영향 없음(INFO_ONLY)
  const miss = j.still_missing_lines ?? []
  if (miss.length) add('still_missing', '붙인 뒤에도 빠진 줄 없음', false, `${miss.length}줄 — 코드 수정 필요: ${miss.slice(0, 3).join(' / ')}`)
  // 12~14 (2026-11-01 Lee: 규정 R10·10-30 확정 구성이 실제로 지켜졌는지 원문과 대조)
  const srcLines = sourceLines(j.source_text)
  // 12. 원문 직무 목록(Vị trí tuyển dụng 아래 줄)이 전부 업무 칸(01)에 있는가 — R10
  const roles: string[] = []
  let inRoles = false
  for (const line of srcLines) {
    const b = bare(line.replace(/^[^\p{L}\p{N}]+/u, ''))
    if (/^vi tri (?:tuyen dung|can tuyen)$/.test(b)) { inRoles = true; continue }
    if (headingOf(line) || /[:：]\s*$/.test(line)) { inRoles = false; continue }
    if (inRoles && b) roles.push(line)
  }
  // 직무는 상세요강 글(업무 칸 또는 모집조건의 'Vị trí tuyển dụng' 행) 어디에든 보이면 된다 — 칸 위치는 화면 대조·칸 배치 시험이 따로 본다.
  const descLines = String(j.description ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const lostRoles = roles.filter((r) => !descLines.some((d) => sameLine(d, r) || covers(d, r)))
  add('roles', '원문 직무 전부 업무 칸에', !lostRoles.length, lostRoles.length ? '업무 칸에 없음: ' + lostRoles.slice(0, 3).join(' / ') : undefined)
  // 13. 같은 근무시간이 두 번 이상 보이는가(원문 글·포스터에서 같은 교대를 각각 옮긴 경우)
  const seen = new Map<string, string>()
  const twice: string[] = []
  for (const line of shown) {
    const role = line.includes(' — ') ? line.slice(0, line.indexOf(' — ')) : ''
    for (const range of timeRanges(line)) {
      const key = role + '|' + range
      if (seen.has(key) && seen.get(key) !== line) twice.push(line)
      else seen.set(key, line)
    }
  }
  add('hours_twice', '같은 근무시간 반복 없음', !twice.length, twice.length ? twice.slice(0, 3).join(' / ') : undefined)
  // 14. 원문 줄이 공고에서 빠졌는가 — 2026-11-01 Lee "빠짐 0": 예외는 원문 소제목뿐(사이트 글자·가려진 번호는 inspectReading.sourceLines가 뺌)
  // 사이트 정보 칸(예: "Tên công ty:" 다음 줄 "Groupe SEB", "Học vấn tối thiểu:" 다음 줄 "Khác")의 값 줄은 위쪽 칸(회사·제목·값 칸·전화·주소)에 이미 보이는 값과 같으면 빠짐이 아니다
  // — 같은 DB 값으로 판정하고 만드는 쪽 규칙(cleanSourceText)에 기대지 않는다(R2 #753).
  const aboveTexts = [j.company, j.title, j.contact_name, j.salary, ...(j.values ?? []), ...(j.valueGroups ?? []).flat(), ...(j.phones ?? []), ...(j.addresses ?? [])]
    .map((v) => String(v ?? '').trim()).filter(Boolean)
  // 근무지 줄 "<성·시>:주소"(vieclam24h)는 수집기가 앞 이름표를 떼고 근무지 주소(raw_address)로 저장한다(crawler/job_quality.py
  // split_work_locations, 같은 이름표 규칙 _WORK_LOCATION_REGION_PREFIX_RE) — 뗀 값이 근무지 주소와 같으면 빠짐이 아니다(2026-11-26 #6455·#6510 사례).
  const addressTexts = (j.addresses ?? []).map((v) => String(v ?? '').trim()).filter(Boolean)
  const lost = srcLines.filter((line) => {
    if (aboveTexts.some((a) => sameLine(a, line))) return false
    const unlabeled = line.replace(WORK_LOCATION_LABEL, '')
    if (unlabeled !== line && addressTexts.some((a) => sameLine(a, unlabeled))) return false
    if (headingOf(line) || /[:：]\s*$/.test(line)) return false   // 소제목·값 없는 이름표(값 줄은 따로 검사)
    // 2026-12-08 대표: 상세 칸 줄의 번호는 연락 버튼에 있든 없든 모두 지운다(detailSections) — 번호를 뺀 나머지가 없거나 화면에 있으면 빠짐이 아님
    const numbers = phonesIn(line)
    if (numbers.length) {
      const rest = stripPhones(line, new Set(numbers))
      if (!rest || shown.some((d) => sameLine(d, rest) || covers(d, rest))) return false
    }
    if (promoLike(line) || contactRepeat(line, shown)) return false   // 2026-11-04 Lee: 걸러낸 홍보 문구·반복 연락처는 빠짐이 아님(뺀 줄 목록은 detail_fill.dropped)
    const b = bare(line)
    if (!b) return false
    return !shown.some((d) => sameLine(d, line) || covers(d, line))
  })
  add('source_lost', '원문 줄 빠짐 없음', !lost.length, lost.length ? lost.slice(0, 3).join(' / ') : undefined)
  // 15. R13: 권유 문구(Gia nhập đội ngũ…, Ứng tuyển sớm…)는 기타란(07)에 둔다
  const promo = view.sections.filter((sec) => sec.key !== '07').flatMap((sec) => sec.lines)
    .filter((l) => /^(?:gia nhap doi ngu|ung tuyen som)\b/.test(bare(l.includes(' — ') ? l.slice(l.indexOf(' — ') + 3) : l)))
  add('promo_in_07', '권유 문구는 기타란', !promo.length, promo.length ? promo.slice(0, 3).join(' / ') : undefined)
  // 16. 회사명이 항목 이름표("Vị trí", "Địa điểm" …)가 아닌가 — 2026-11-01 #5231 "Vị trí tuyển dụng:"의 "Vị trí"를 회사명으로 잡음
  const companyLabel = /^(?:vi tri|dia diem|muc luong|thoi gian|yeu cau|lien he|quyen loi|bang tin)$/.test(bare(String(j.company ?? '')))
  add('company', '회사명 정상', !companyLabel, companyLabel ? `회사명이 항목 이름표: ${j.company}` : undefined)
  // 2026-11-01 #5231·#5247: 공개돼도 메인 화면 카드가 급여를 못 읽으면 목록에서 빠진다 → 검사에서 잡는다(공개는 막지 않고 알림만 — REVIEW_ONLY: 지도·검색에는 보이므로).
  const card = cardReadableSalary(j.salary, j.description)
  add('card', '메인 화면 카드에 보임', card, card ? undefined : `메인 카드가 급여를 못 읽음: ${j.salary}`)
  // 11. 공개 상태
  // 화면 대조(#646, Lee 2026-11-10 sb-5876): 운영 화면에 실제로 보이는 것이 원문·DB와 맞는지. 확정 오류·대조 전이면 공개하지 않는다.
  if (j.screen) add('screen', '화면 대조', j.screen.state === 'ok' || j.screen.state === 'none',
    j.screen.state === 'fail' ? j.screen.detail : j.screen.state === 'pending' ? SCREEN_WAIT
      : j.screen.state === 'none' ? '대조 기록 없음(공개 중 — 공개 유지)' : j.screen.unsure ? `판정 불명확 ${j.screen.unsure}개(관리자 확인, 공개 영향 없음)` : undefined)
  add('public', '공개됨', !!j.active && !j.admin_hidden, j.admin_hidden ? '관리자가 숨김' : !j.active ? '비공개' : undefined)

  // Same start/end is ambiguous, not evidence of a 12-hour or overnight shift.
  const equalHours = [...String(j.source_text ?? '').matchAll(/\b(\d{1,2})\s*h\s*[-–]\s*\1\s*h\b/gi)].map(m => m[0])
  // 직무마다 근무시간이 다른데(상세요강 '직무 — 시간' 줄) 위쪽 공통 근무시간 칸에 시간이 들어 있으면 서로 다른 교대 조건이 한 칸에 섞인 것이다
  //  (CLAUDE.md 「Lee 제공 공고·지원 결정 우선」 '직무별 시간이 다르면 공통 칸 비움'). 대표 2026-12-17 ⑤ 설계 4: 오표기·섞임은 공개를 막는다(원문은 그대로, 임의 수정 없음).
  const roleRanges = new Map<string, Set<string>>()
  for (const line of shown) {
    const role = line.includes(' — ') ? line.slice(0, line.indexOf(' — ')).trim() : ''
    if (!role) continue
    for (const range of timeRanges(line)) roleRanges.set(role, (roleRanges.get(role) ?? new Set()).add(range))
  }
  const rangeSets = [...new Set([...roleRanges.values()].map((set) => [...set].sort().join(',')))]
  const mixedHours = rangeSets.length > 1 && timeRanges(String(j.postingFields?.hours ?? '')).length > 0
  if (equalHours.length || mixedHours) add('hours_review', '근무시간 오표기·직무별 시간 섞임 없음', false,
    [equalHours.length ? '원문 그대로 보존(오표기): ' + equalHours.join(' / ') : '', mixedHours ? '직무마다 다른 근무시간이 공통 근무시간 칸에 섞임' : ''].filter(Boolean).join(' · '))

  return { ok: items.every((i) => i.ok || INFO_ONLY.includes(i.key)), items }
}

/**
 * 검사 결과로 공개 여부를 정한다(2026-11-01 Lee: 규정 위반 공고가 화면에 나가지 않게).
 * - publishable: 'public'(공개 상태 자체)을 뺀 모든 항목 통과.
 * - 통과 못 하면 비공개 유지·보류. 단 이미 공개 중인 공고는 재검사 실패만으로 내리지 않는다(Lee 2026-11-27 #728 방향 4 — 오류는 검사표·알림으로만 알린다).
 *   통과하면 이미 공개 중인 공고는 유지하고, 검사 대기로 막혔던 공고(hold)만 되살린다.
 *   공고를 올리는 쓰기는 이 판정(검사표) 한 곳이다 — OCR 단계는 내리기만 한다(#728 R4).
 *   관리자가 숨긴 공고·마감 지난 공고는 되살리지 않는다. 다른 공개 규정(R4·R7·R8)은 DB 트리거가 따로 강제한다.
 */
/** 검사표엔 실패로 남기되 공개는 막지 않는 항목(R11: 10h-10h 같은 근무시간은 관리자 확인 대상, 공개 차단과 구분). */
/** 화면 대조 대기 표시 — 이 항목만 남은 공고가 대조 대상(job-inspect가 screen_wait로 기록). */
/** 근무지 줄 앞 "<성·시>:" 이름표 — crawler/job_quality.py _WORK_LOCATION_REGION_PREFIX_RE와 같은 규칙. */
const WORK_LOCATION_LABEL = /^[^\d:]{2,25}:\s*/
export const SCREEN_WAIT = '화면 대조 대기'
// 대표 2026-12-17 ⑤ 설계 4(47건 정답표 승인): 표시·배치 항목(같은 시간 반복·같은 줄 반복·칸 나누기·새 종류 줄·사이트 글자·권유 문구 위치)은 공개 뒤 보완 — 공개를 막지 않는다.
//  근무시간 오표기·직무별 시간 섞임(hours_review)은 공개를 막는다(2026-10-28 '관리자 확인만'을 바꿈). 급여 불일치·직무·원문 유실·회사·핀·직업분류·포스터·화면 대조는 그대로 막는다.
export const REVIEW_ONLY = ['card', 'hours_twice', 'duplicate', 'sections', 'new_kind', 'junk', 'promo_in_07']
/** 표시만 하는 항목: 공개도 연속 통과도 막지 않는다(사진은 등록·공개와 별개, Lee 2026-11-05·11-07). */
export const INFO_ONLY = ['photo', 'still_missing']

/** 공개를 막는 실패 항목인가 — 공개 판정(publishDecision)과 진단(blockingItems·inspectDiagnosis)이 같이 쓰는 한 곳.
 *  막지 않는 것: 공개 상태 자체(public)·공개 뒤 보완 항목(REVIEW_ONLY)·표시 항목(INFO_ONLY)·원문에 없는 필수 항목 경고(required_fields + reviewOnly). */
export function blocksPublish(i: InspectItem): boolean {
  return !i.ok && i.key !== 'public' && !REVIEW_ONLY.includes(i.key) && !INFO_ONLY.includes(i.key) && !(i.key === 'required_fields' && i.reviewOnly === true)
}
/** 공개를 막은 실패 항목 목록(없으면 공개 가능). */
export const blockingItems = (r: InspectResult): InspectItem[] => r.items.filter(blocksPublish)

// ── 진단(대표 2026-12-14: 실패 원인을 실행 기록·받는 곳 답에서 1분 안에 보게) ──
// 항목 설명(detail)에는 원문 줄·번호가 들어갈 수 있어 내보내지 않는다. 이 파일이 만든 설명 글자의 모양에서 세부 종류 코드와 개수만 읽는다.
export interface InspectDiag { key: string; sub?: string; n?: number }
const REQUIRED_FIELD_CODES: Record<string, string> = { 급여: 'salary', 근무시간: 'hours', 고용형태: 'employment_type', 업직종: 'occupation', 모집마감: 'deadline',
  모집인원: 'num_hires', 주소: 'address', '업무 내용': 'duties', 연락처: 'contact' }
const pieces = (detail: string) => detail.split(' / ').filter((p) => p.trim())
/** 실패 항목 하나 → { key, sub(세부 종류 코드), n(개수 — 설명은 최대 3줄만 담는다) }. 원문 글자는 담지 않는다. */
export function diagItem(i: InspectItem): InspectDiag {
  const d = String(i.detail ?? '')
  const one = (sub?: string, n?: number): InspectDiag => ({ key: i.key, ...(sub ? { sub } : {}), ...(n ? { n } : {}) })
  switch (i.key) {
    case 'junk': {
      // 값 없는 이름표('…:'로 끝남) / 가려진 번호(숫자 뒤 **) / 사이트 화면 글자
      const kinds = pieces(d).map((p) => (/[:：]\s*$/.test(p) ? 'empty_label' : /\d[\d .]{2,}\*{2,}/.test(p) ? 'masked_number' : 'site_text'))
      const subs = [...new Set(kinds)]
      return one(subs.join('+') || undefined, kinds.length)
    }
    case 'required_fields': {
      const names = (/누락: (.+?) —/.exec(d)?.[1] ?? '').split(', ').map((s) => REQUIRED_FIELD_CODES[s.trim()]).filter(Boolean)
      return one(names.join('+') || undefined, names.length)
    }
    case 'ocr': { const code = /^결과: ([a-z_]+)$/.exec(d)?.[1]; return one(code ?? (d === '아직 안 읽음' ? 'not_read' : undefined)) }
    case 'pin': return one(d.startsWith('위치를 못 찾음') ? 'unlocated' : d === '근무지 정보 없음' ? 'no_location' : undefined)
    case 'sections': return one(d.startsWith('칸을 못 나눠') ? 'fallback' : d === '상세요강 비어 있음' ? 'empty' : undefined)
    case 'salary': return one(d.startsWith('원문엔 급여가') ? 'empty' : d.startsWith('원문 급여 범위') ? 'range_cut' : d.startsWith('원문 교대별') ? 'shift_missing' : undefined)
    case 'benefits': return one(BENEFIT_HINTS.filter((b) => d.includes(b.label)).map((b) => b.key).join('+') || undefined)
    case 'occupation': return one(d === '직업 코드 없음' ? 'no_code' : d === '업종 없음' ? 'no_category' : undefined)
    case 'screen': return one(d === SCREEN_WAIT ? 'wait' : 'fail')
    case 'public': return one(d === '관리자가 숨김' ? 'admin_hidden' : d === '검사 실패로 비공개 보류' ? 'held_by_inspect' : d === '비공개' ? 'inactive' : undefined)
    case 'company': return one('label_as_company')
    case 'card': return one('card_salary_unread')
    case 'hours_review': return one(d.includes('섞임') && !d.includes('오표기') ? 'mixed_roles' : d.includes('섞임') ? 'equal_hours_mixed_roles' : 'equal_hours')
    case 'still_missing': return one(undefined, Number(/^(\d+)줄/.exec(d)?.[1]) || undefined)
    // 같은 줄 반복·칸 못 정한 줄·원문 줄 빠짐·직무·근무시간 반복·권유 문구: 줄 수만(설명은 원문 줄이다)
    case 'duplicate': case 'new_kind': case 'source_lost': case 'hours_twice': case 'promo_in_07': return one(undefined, pieces(d).length || undefined)
    case 'roles': return one(undefined, pieces(d.replace(/^업무 칸에 없음: /, '')).length || undefined)
    default: return one()
  }
}
/** 실패 항목을 공개를 막은 것(blocking)과 참고 항목(reference — 막지 않음)으로 나눠 코드만 돌려준다. */
export function inspectDiagnosis(r: InspectResult): { blocking: InspectDiag[]; reference: InspectDiag[] } {
  const failed = r.items.filter((i) => !i.ok)
  return { blocking: failed.filter(blocksPublish).map(diagItem), reference: failed.filter((i) => !blocksPublish(i)).map(diagItem) }
}

export function publishDecision(
  r: InspectResult,
  j: { active?: boolean | null; admin_hidden?: boolean | null; hold?: boolean | null; application_deadline?: string | Date | null },
  // 1-B(F2): 기본 '오늘'은 베트남 날짜 — UTC 날짜로 보면 베트남 새벽에 마감 당일이 하루 일찍 닫힌다.
  // 검사기 독립성(R2 #753): 만드는 쪽 모듈(jobDetailView.todayVn)을 import하지 않고 같은 기준을 여기서 직접 계산한다 — 일치는 jobCriteria.test.ts가 지킨다.
  today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()),
): { publishable: boolean; active: boolean } {
  // Lee 2026-11-06 "비워두고 공개해야지": 원문에 없는 필수 항목(reviewOnly로 표시된 누락)은 경고만 — 공개를 막지 않는다.
  const publishable = blockingItems(r).length === 0
  // 검사 통과 못 하면 비공개 공고는 계속 비공개(hold로 남아 통과하면 되살아남). 이미 공개 중인 공고는 재검사 실패만으로 내리지 않고 그대로 두며
  // 오류는 검사표 기록(publishable=false)·기존 알림으로만 알린다(Lee 2026-11-27 #728 방향 4 — 2026-11-01 '공개 중이어도 내린다'를 대체).
  // 마감·관리자 숨김·R4·R7·R8 등 필수 공개 차단은 DB 트리거와 OCR 내림이 따로 강제하므로 여기서 바꾸지 않는다.
  if (!publishable) return { publishable, active: !!j.active }
  if (j.active) return { publishable, active: true }
  const deadline = j.application_deadline instanceof Date ? j.application_deadline.toISOString() : j.application_deadline
  const open = !deadline || String(deadline).slice(0, 10) >= today
  return { publishable, active: !!j.hold && !j.admin_hidden && open }
}

/** Lee에게 보낼 쉬운 말 검사표. */
export function inspectReport(j: { id: number; title?: string | null }, r: InspectResult): string {
  const bad = r.items.filter((i) => !i.ok)
  const head = r.ok ? `✅ 공고 #${j.id} 전부 통과` : `❌ 공고 #${j.id} 문제 ${bad.length}개`
  const lines = r.items.map((i) => `${i.ok ? '✅' : '❌'} ${i.label}${i.detail ? ` — ${i.detail}` : ''}`)
  return [`${head} (${j.title ?? ''})`, ...lines].join('\n')
}
