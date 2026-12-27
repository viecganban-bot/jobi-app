// 공고 내용 번역 2단계(대표 2026-12-15 "베트남 사이트는 Haiku"): 1단계 고정 사전(src/lib/i18n.tsx)이 못 바꾸는 공고 글
// (제목·상세요강 줄·자유 서술 칸)을 미리 AI로 옮겨 public.job_translations에 저장하고, 화면은 저장된 번역만 보여 준다(화면에서 AI를 부르지 않음).
// 번역기(scripts/translate/job-translate.mjs)와 화면(JobDetail·JobCard)이 이 파일 한 곳의 열쇠 규칙을 같이 쓴다 — 화면에 보이는 글자 그대로를 열쇠로.
// 전화번호: 화면에 번호를 보이지 않는 규정(Lee 2026-12-08)대로 번역할 글에서 번호를 먼저 지우고, 번역 결과에 번호 모양이 있으면 버린다.
// 숫자(급여·시간·인원): 번역 결과의 숫자 묶음이 원문과 같지 않으면 버린다(원문 그대로 보임). 번역이 없는 글은 베트남어 원문 그대로.
// 요일·달 이름(Thứ 2 = 월요일 = Monday, tháng 12 = 12월 = December)은 숫자가 아니라 요일·달 표지로 바꿔 같은지 본다(2026-12-15 운영 검증: 요일·달을
// 숫자로만 비교해 맞는 번역을 버렸음 — 검사를 느슨하게 한 것이 아니라 요일·달까지 같은지 확인한다).
// 화면: 공고 글은 1단계 화면 번역기(i18n.tsx)가 사전과 같은 방식으로 이 짝을 찾아 바꾼다 — 구분자(· : , ; / —)로 이은 화면 글자도 조각마다 찾는다.
import { detailTitle } from './companyBranch'
import { cardTitle } from './cardText'
import { PHONE_RE, phonesIn, sourceLines, stripPhones } from './jobDetailSections'
import { rolePayRows } from './jobDetailDerive'
import { roleConditionSummary, roleSalaryLines, roleSalaryRows, shortRole, splitRoleLine } from './jobRolePresentation'
import { stripSourceTags } from './sourceTag'

export type TrLang = 'ko' | 'en'
export const TR_LANGS: readonly TrLang[] = ['ko', 'en']
/** 지시문·열쇠 규칙이 바뀌면 올린다 → 모든 공고를 다시 번역(원문 지문에 들어감). tr-v3(2026-12-15): 줄마다 따로 번역·이름 밖 낱말 번역·출처 표식 뺀 열쇠. */
export const TRANSLATE_VERSION = 'tr-v3'
/** 같은 판에서 검사에 떨어진 줄을 다시 묻는 최대 횟수(그 뒤에는 원문 그대로, 판이 바뀌면 다시). */
export const TRANSLATE_MAX_TRIES = 3

const VI_LETTER = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i
const LATIN_WORD = /\p{Script=Latin}{2,}/u
/** 화면이 여러 조각을 이을 때 쓰는 구분자(i18n.tsx 화면 번역기와 같은 것 한 곳). */
export const TR_SEP = /(\s+·\s+|:\s+|,\s+|;\s+|\s+\/\s+|\s+[—–-]\s+)/

/** 열쇠: 앞 글머리 기호·공백 차이를 없앤 글자. */
export function trKey(text: string): string {
  return String(text ?? '').replace(/^\s*[-•*+]\s+/, '').replace(/\s+/g, ' ').trim()
}

/** 화면과 같은 방식으로 줄의 전화번호를 모두 지운 글자(jobDetailSections.stripPhones). */
export function withoutPhones(line: string): string {
  const p = phonesIn(line)
  return p.length ? stripPhones(line, new Set(p)) : String(line ?? '')
}

export type TranslatableJob = {
  title?: string | null; company?: string | null; description?: string | null
  hours?: string | null; work_days?: string | null; job_duration?: string | null; age_requirement?: string | null
  education?: string | null; preference?: string | null; required_documents?: string | null
  language_requirement?: string | null; gender_requirement?: string | null; salary_note?: string | null; salary?: string | null
}
// shift_type은 코드(day·night·rotating)라 화면이 사전 이름표로 보여 준다 — 번역하지 않는다(2026-12-15 운영 검증: 'rotating'을 AI에 물었음).
const FREE_FIELDS = ['salary', 'hours', 'work_days', 'job_duration', 'age_requirement', 'education', 'preference', 'required_documents', 'language_requirement', 'gender_requirement', 'salary_note'] as const

/** 목록 화면(카드·지도 목록·지도 핀·다른 공고)에 보이는 글자: 제목·회사 이름과 카드 급여 글자. 번역 표의 card 칸(목록이 한 번에 읽음)에 이 열쇠만 넣는다. */
export function cardTexts(job: TranslatableJob): string[] {
  // 카드 급여(mainJobCards.cardSalary)는 직무별 급여 줄 또는 급여 칸 글자(쉼표 등으로 나눈 조각)에서 나온다 — 숫자+단위뿐인 조각은 화면 사전이 바꾼다.
  const roles = roleSalaryLines(stripSourceTags(job.description))
  const salary = String(job.salary ?? '').trim()
  // 회사 이름도 넣는다: 지도 핀 글자는 '제목 · 회사 · 위치 표시'로 이어 붙어 있어, 조각마다 짝이 있어야 통째로 바뀐다(이름은 AI가 그대로 둠).
  const out = [cardTitle(job.title, job.company), job.title ?? '', job.company ?? '', salary, ...salary.split(/\s*[,;|\n]\s*/), ...roles, roles.join(' · ')]
  return [...new Set(out.map((t) => trKey(withoutPhones(t))).filter((t) => t && (VI_LETTER.test(t) || LATIN_WORD.test(t))))]
}

/** 번역할 글자 목록(중복 없음, 순서 고정). 베트남어·라틴 낱말이 없는 글(숫자뿐)은 뺀다.
 *  줄마다 구분자로 나눈 베트남어 조각도 넣는다 — 화면이 줄을 나누거나 다른 조각과 이어 보여 줄 때(직무별 조건·복리후생 이름표 등) 조각으로 찾는다. */
export function translatableTexts(job: TranslatableJob): string[] {
  // 화면은 내부 출처 표식([source:…])을 지운 설명을 보여 준다(sourceTag.stripSourceTags) — 번역 열쇠도 같은 글자로.
  const description = stripSourceTags(job.description)
  const out: string[] = []
  const seen = new Set<string>()
  const put = (k: string) => {
    if (!k || k.length > 1500 || seen.has(k) || !(VI_LETTER.test(k) || LATIN_WORD.test(k))) return
    seen.add(k); out.push(k)
  }
  // pieces: 화면 근무조건 칸(ConditionLines)이 값을 ';' 등에서 나눠 그리므로, 그 칸에 들어가는 글자는 구분자 조각도 열쇠로 넣는다.
  const add = (s: string | null | undefined, pieces = false) => {
    const k = trKey(withoutPhones(String(s ?? '')))
    put(k)
    if (!pieces) return
    const parts = k.split(TR_SEP)
    if (parts.length >= 3) parts.forEach((p, i) => { if (i % 2 === 0 && VI_LETTER.test(p)) put(trKey(p.replace(/[.;,:]+$/, ''))) })
  }
  add(cardTitle(job.title, job.company))
  add(detailTitle(job.title, job.company))
  add(job.title)
  // 여러 직무 공고는 화면이 'ROLE — 내용' 줄을 직무 제목과 내용으로 나눠 보여 준다(jobRolePresentation.splitRoleLine) — 나뉜 글자도 열쇠로.
  for (const line of sourceLines(description)) {
    add(line)
    const parts = splitRoleLine(trKey(withoutPhones(line)))
    if (parts.role) { add(parts.role); add(parts.line) }
  }
  for (const f of FREE_FIELDS) for (const line of sourceLines(job[f])) add(line, true)
  // 여러 직무 공고의 요약 칸(근무일·인원·식사)과 직무별 급여 줄은 화면이 원문에서 만들어 보여 준다 — 화면에 나오는 그 글자를 열쇠로.
  const summary = roleConditionSummary(description)
  if (summary) {
    for (const v of [summary.workDays, summary.numHires, summary.mealBenefit]) add(v, true)
    for (const line of sourceLines(description)) { const r = splitRoleLine(line).role; if (r) add(shortRole(r)) }
  }
  for (const row of [...roleSalaryRows(description), ...rolePayRows(job.salary, job.salary_note)]) { add(row.label); add(row.amount) }
  for (const line of roleSalaryLines(description)) add(line)   // 근무조건 급여 칸·카드의 '직무: 급여' 줄
  for (const t of cardTexts(job)) add(t)
  return out
}

/** 저장된 번역 짝에서 화면 글자 하나를 찾는다(없으면 null → 원문 그대로). */
export function translationLookup(pairs: Record<string, string> | null | undefined): (text: string) => string | null {
  if (!pairs) return () => null
  return (text) => {
    const k = trKey(text)
    if (!k) return null
    return pairs[k] ?? pairs[trKey(withoutPhones(k))] ?? null
  }
}

const NOT_LETTER_BEFORE = '(?<![\\p{L}\\d])'
const NOT_LETTER_AFTER = '(?![\\p{L}\\d])'
type Mark = [RegExp, (m: RegExpMatchArray) => string]
// 원문(베트남어)과 번역(한국어·영어)은 각자 자기 말의 표기만 읽는다(2026-12-15: 한 표를 양쪽에 쓰다 원문 'Thu nhập'을 영어 Thu(목요일)로,
// 'CN Bắc Ninh'(지점)을 일요일로, 'tháng thứ 3'(3개월째)을 화요일로 읽어 맞는 번역 60줄을 버림).
// 요일은 일반 숫자와 다른 표지(D2=월 … D7=토, D8=일)로 센다 — 일요일이 빠지거나 생기는 것, 요일이 숫자로 바뀌는 것('Thứ 2' → '2')도 거부.
// 원문 'thứ N'이 서수 낱말 뒤(tháng·lần·ca …)면 요일이 아니라 숫자다. 원문 'CN' 뒤에 대문자 이름이 오면 지점(chi nhánh)이다.
// 달은 표지(M)로 따로 센다: 원문 'tháng 12' ↔ 번역 '12월'·December. 기간('2 tháng' = 2개월)은 달이 아니다.
const ORDINAL_BEFORE = '(?<!(?:tháng|lần|năm|ngày|tuần|người|bậc|ca|kỳ|đợt|lớp|tầng|hạng|vị trí|giai đoạn)\\s+)'
const VI_MARKS: Mark[] = [
  [new RegExp(NOT_LETTER_BEFORE + ORDINAL_BEFORE + 'thứ\\s*([2-7])(?!\\d)', 'giu'), (m) => 'D' + m[1]],
  ...(['hai', 'ba', 'tư', 'năm', 'sáu', 'bảy'] as const).map((d, i): Mark => [new RegExp(NOT_LETTER_BEFORE + ORDINAL_BEFORE + 'thứ\\s+' + d + NOT_LETTER_AFTER, 'giu'), () => 'D' + (i + 2)]),
  [new RegExp(NOT_LETTER_BEFORE + 'T([2-7])' + NOT_LETTER_AFTER, 'gu'), (m) => 'D' + m[1]],
  [new RegExp(NOT_LETTER_BEFORE + 'chủ\\s*nhật' + NOT_LETTER_AFTER, 'giu'), () => 'D8'],
  [new RegExp(NOT_LETTER_BEFORE + 'CN(?![\\p{L}\\d])(?!\\s+\\p{Lu})', 'gu'), () => 'D8'],
  [new RegExp(NOT_LETTER_BEFORE + 'tháng\\s+(1[0-2]|[1-9])(?!\\d)', 'giu'), (m) => 'M' + Number(m[1])],
]
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const OUT_MARKS: Mark[] = [
  // 한국어 한 글자 요일(월·금)은 달(월)과 헷갈려 받지 않는다. 영어 이름 앞뒤는 글자 경계로 본다(\b는 베트남어 글자를 몰라 'Thuận'을 Thu로 읽음).
  ...(['월', '화', '수', '목', '금', '토', '일'] as const).map((d, i): Mark => [new RegExp(d + '요일', 'gu'), () => 'D' + (i + 2)]),
  ...(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const).map((d, i): Mark => [new RegExp(`(?<![\\p{L}\\d])${d}(?:day|sday|nesday|rsday|urday)?(?![\\p{L}\\d])\\.?`, 'gu'), () => 'D' + (i + 2)]),
  [/(?<!\d)(1[0-2]|[1-9])\s*월(?!급)/gu, (m) => 'M' + Number(m[1])],
  ...MONTHS_EN.map((d, i): Mark => [new RegExp(`(?<![\\p{L}\\d])${d}(?:uary|ruary|ch|il|e|y|ust|tember|ober|ember)?(?![\\p{L}\\d])\\.?`, 'gu'), () => 'M' + (i + 1)]),
]

/** 비교할 값 묶음: 요일(D)·달(M) 표지 + 숫자 묶음(앞의 0 무시). side='vi'는 원문(베트남어 표기만), 'out'은 번역(한국어·영어 표기만).
 *  쪽을 주지 않으면 두 표기를 모두 읽는다(같은 말끼리 비교할 때). */
export function numberTokens(text: string, side?: 'vi' | 'out'): string[] {
  let s = String(text ?? '')
  const tokens: string[] = []
  for (const [re, v] of side === 'vi' ? VI_MARKS : side === 'out' ? OUT_MARKS : [...VI_MARKS, ...OUT_MARKS]) {
    s = s.replace(re, (...a) => { tokens.push(v(a.slice(0, -2) as unknown as RegExpMatchArray)); return ' ' })
  }
  for (const d of s.match(/\d+/g) ?? []) tokens.push(d.replace(/^0+(?=\d)/, ''))
  return tokens.sort()
}

/** 번역을 버린 사유(없으면 null): empty · long · phone · numbers. */
export function rejectReason(src: string, out: unknown): 'empty' | 'long' | 'phone' | 'numbers' | null {
  if (typeof out !== 'string' || !out.trim()) return 'empty'
  const t = out.trim()
  if (t.length > src.length * 4 + 80) return 'long'
  if (new RegExp(PHONE_RE.source).test(t)) return 'phone'
  return JSON.stringify(numberTokens(src, 'vi')) === JSON.stringify(numberTokens(t, 'out')) ? null : 'numbers'
}

/** 번역 한 줄을 받아도 되는가: 비어 있지 않음 · 전화번호 모양 없음 · 숫자·요일·달이 원문과 같음 · 지나치게 길지 않음. */
export function acceptTranslation(src: string, out: unknown): out is string {
  return rejectReason(src, out) === null
}
