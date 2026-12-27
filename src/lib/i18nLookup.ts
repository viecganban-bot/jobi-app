// 웹 3개 국어 사전 찾기(i18n.tsx에서 나눔 — 화면 없이 시험할 수 있게, 2026-12-15). 화면 번역기·<T>·공고 번역 짝이 모두 이 한 곳으로 찾는다.
export type Lang = 'vi' | 'ko' | 'en'
export type Dict = { exact: Record<string, string>; patterns: { re: RegExp; to: string }[]; lang?: Exclude<Lang, 'vi'> }

/** 수치 결합 문구: 열쇠의 {0}·{1} 자리에 들어온 글자(숫자·영문 이름, 또는 그 자체가 사전에 있는 글자)를 맞춘다.
 *  자리가 붙어 있는 열쇠({0}{1})는 어디서 끊을지 알 수 없어 쓰지 않는다. */
export function compileDict(raw: Record<string, string>, lang?: Exclude<Lang, 'vi'>): Dict {
  const patterns: Dict['patterns'] = []
  for (const [k, v] of Object.entries(raw)) {
    if (!/\{\d+\}/.test(k) || /\}\{/.test(k)) continue
    const src = k.split(/(\{\d+\})/).map((p) => /^\{\d+\}$/.test(p) ? `(?<g${p.slice(1, -1)}>.*?)` : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('')
    try { patterns.push({ re: new RegExp(`^${src}$`, 'su'), to: v }) } catch { /* 같은 자리 번호가 두 번 — 그 열쇠만 쓰지 않음 */ }
  }
  // 고정 글자가 긴 열쇠부터(더 구체적인 문구가 먼저 맞도록)
  const fixedLen = (re: RegExp) => re.source.replace(/\(\?<g\d+>\.\*\?\)/g, '').length
  patterns.sort((a, b) => fixedLen(b.re) - fixedLen(a.re))
  return { exact: raw, patterns, lang }
}


export const VI_LETTER = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i
const SEP = /(\s+·\s+|:\s+|,\s+|;\s+|\s+\/\s+|\s+[—–-]\s+)/

// 공고 번역 짝(2단계, public.job_translations): 상세 화면이 연 공고의 짝을 여기 올려 두면 사전과 같은 길(글자·조각·괄호)로 찾는다.
// 화면 곳곳(급여 줄·근무조건 조각·복리후생 이름표·요약 칸)이 공고 글을 자르거나 이어 보여 줘도 한 곳에서 바뀐다(2026-12-15 운영 검증: 따로 바꾸던 곳만 번역됨).
const JOB_PAIRS: Record<Exclude<Lang, 'vi'>, Map<number, Record<string, string>>> = { ko: new Map(), en: new Map() }
let pairSeq = 0
const PAIR_LISTENERS = new Set<() => void>()
/** 짝이 새로 올라오면 부를 함수(화면 번역기가 다시 훑음). 돌려받은 함수로 뗀다. */
export function onJobPairs(f: () => void): () => void { PAIR_LISTENERS.add(f); return () => { PAIR_LISTENERS.delete(f) } }
/** 공고 번역 짝을 화면 번역기에 올린다. 돌려받은 함수로 내린다. */
export function registerJobPairs(lang: Lang, pairs: Record<string, string>): () => void {
  if (lang === 'vi') return () => {}
  const id = ++pairSeq
  JOB_PAIRS[lang].set(id, pairs)
  PAIR_LISTENERS.forEach((f) => f())
  return () => { JOB_PAIRS[lang].delete(id) }
}
function pairHit(lang: Exclude<Lang, 'vi'> | undefined, key: string): string | undefined {
  if (!lang) return undefined
  for (const m of JOB_PAIRS[lang].values()) { const v = m[key]; if (typeof v === 'string') return v }
  return undefined
}

/** 사전 그대로·괄호 안·구분자(· : , ; / —)로 이은 조각. 베트남어 글자가 한 조각이라도 남으면 null(섞인 글자를 만들지 않는다). */
function exactish(d: Dict, key: string, depth = 0): string | null {
  const hit = d.exact[key] ?? pairHit(d.lang, key)
  if (hit !== undefined) return hit
  const paren = /^\((.+)\)$/.exec(key)
  if (paren) { const inner = exactish(d, paren[1].trim(), depth); return inner === null ? null : `(${inner})` }
  if (depth > 0) return null
  const parts = key.split(SEP)
  if (parts.length < 3) return null
  let changed = false
  const out = parts.map((p, i) => {
    if (i % 2 === 1 || !VI_LETTER.test(p)) return p
    const t = piece(d, p.trim())
    if (t === null) return null
    changed = true
    return t
  })
  return changed && out.every((p) => p !== null) ? out.join('') : null
}

/** 수치 결합 문구({0} 자리). 자리 안 베트남어는 그 자체가 사전·공고 짝에 있어야 한다(공고 제목 같은 자유 글자를 반만 바꾸지 않음). */
function patternHit(d: Dict, key: string): string | null {
  for (const p of d.patterns) {
    const m = p.re.exec(key)
    if (!m) continue
    const g = m.groups ?? {}
    let ok = true
    const res = p.to.replace(/\{(\d+)\}/g, (_, n: string) => {
      const part = (g[`g${n}`] ?? '').trim()
      if (!VI_LETTER.test(part)) return part
      const t = exactish(d, part)
      if (t === null) ok = false
      return t ?? part
    })
    if (ok) return res
  }
  return null
}

/** 급여 금액 글자(숫자 + 단위 낱말뿐): 단위만 바꾼다 — 바꾼 뒤 베트남어 글자가 남으면 null(섞인 글자를 만들지 않음). */
function moneyHit(d: Dict, key: string): string | null {
  if (!d.lang || !/\d/.test(key)) return null
  const m = localizeSalaryUnits(d.lang, key)
  return m !== key && !VI_LETTER.test(m) ? m : null
}

/** 구분자로 나눈 한 조각: 사전·공고 짝 그대로 → 수치 결합 문구 → 급여 금액. */
function piece(d: Dict, key: string): string | null {
  return exactish(d, key, 1) ?? patternHit(d, key) ?? moneyHit(d, key)
}

/** 글자 한 조각(앞뒤 공백 제외)을 사전으로. 맞는 열쇠가 없으면 null.
 *  끝 문장부호(화면이 줄을 나눠 그린 조각의 ';' ',' 등)·접힌 줄 수(' +2')는 떼고 찾은 뒤 다시 붙인다. */
export function lookupIn(d: Dict | undefined, text: string): string | null {
  const key = text.replace(/\s+/g, ' ').trim()
  if (!d || !key || !VI_LETTER.test(key)) return null
  // 급여 금액은 통째로 먼저(구분자 ' / '에서 나누면 '14백만 동 / 월'처럼 띄어짐)
  const whole = (k: string) => (d.exact[k] ?? pairHit(d.lang, k)) ?? moneyHit(d, k) ?? exactish(d, k) ?? patternHit(d, k)
  const hit = whole(key)
  if (hit !== null) return hit
  const tail = /^(.*?[^\s;,.:])([;,.:]+|\s+\+\d+)$/s.exec(key)   // ' +2'(접힌 줄 수)도 떼고 다시 붙임
  if (tail) { const t = whole(tail[1]); if (t !== null) return t + tail[2] }
  return null
}

/** 급여 금액 글자의 단위 낱말만 바꾼다(숫자는 그대로). 공고 번역기(scripts/translate/job-translate.mjs) 지시문과 같은 표기. */
const MONEY_UNITS: Record<Exclude<Lang, 'vi'>, [RegExp, string][]> = {
  ko: [[/^\s*Theo poster\s*:\s*/i, '포스터 기준: '], [/^\s*Lương cứng\s*:?\s*/i, '기본급 '], [/^\s*Lương khởi điểm\s*:?\s*/i, '초봉 '], [/^\s*Lên đến\s+/i, '최대 '], [/^\s*Từ\s+(.+)$/i, '$1 이상'],
    [/(\d)\s*tr\b/gi, '$1백만'], [/(\d)\s*k\b/gi, '$1천'], [/\s*triệu/gi, '백만'], [/\s*(?:nghìn|ngàn)/gi, '천'], [/(\d|\s)(?:VNĐ|VND|đồng|đ)(?![\p{L}])/giu, '$1동'],
    [/\s*\/\s*tháng/gi, '/월'], [/\s*\/\s*ngày/gi, '/일'], [/\s*\/\s*(?:1\s*)?(?:giờ|h)(?![\p{L}])/giu, '/시간'], [/\s*\/\s*ca(?![\p{L}])/giu, '/교대'], [/\s*(?:giờ|tiếng)(?![\p{L}])/giu, '시간'], [/Thỏa thuận/gi, '협의']],
  en: [[/^\s*Theo poster\s*:\s*/i, 'Per poster: '], [/^\s*Lương cứng\s*:?\s*/i, 'Base salary '], [/^\s*Lương khởi điểm\s*:?\s*/i, 'Starting salary '], [/^\s*Lên đến\s+/i, 'Up to '], [/^\s*Từ\s+(.+)$/i, 'From $1'],
    [/(\d)\s*tr\b/gi, '$1 triệu'], [/(\d)\s*k\b/gi, '$1 nghìn'], [/triệu/gi, 'million'], [/nghìn|ngàn/gi, 'thousand'], [/(\d|\s)(?:VNĐ|VND|đồng|đ)(?![\p{L}])/giu, '$1 VND'],
    [/\s*\/\s*tháng/gi, '/month'], [/\s*\/\s*ngày/gi, '/day'], [/\s*\/\s*(?:1\s*)?(?:giờ|h)(?![\p{L}])/giu, '/hour'], [/\s*\/\s*ca(?![\p{L}])/giu, '/shift'], [/\s*(?:giờ|tiếng)(?![\p{L}])/giu, ' hours'], [/Thỏa thuận/gi, 'Negotiable']],
}
export function localizeSalaryUnits(lang: Lang, text: string): string {
  if (lang === 'vi' || !text) return text
  return MONEY_UNITS[lang].reduce((s, [re, to]) => s.replace(re, to), text).replace(/\s{2,}/g, ' ')
}

