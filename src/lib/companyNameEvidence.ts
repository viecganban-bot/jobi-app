// 회사 이름이 똑같지 않을 때 두 이름이 함께 가진 고유명 찾기(대표 2026-12-23 "특정 회사 예외가 아닌 일반 절차로").
// 번역어 대응표·회사별 예외를 두지 않는다. "TRẠNG BÙNG METAL" ↔ "KIM KHÍ TRẠNG BÙNG"은 metal = kim khí를 아는 것이 아니라 함께 적힌 "TRẠNG BÙNG"을 근거로 본다.
// 여기는 이름만 본다. 공단·번지·로트 일치와 후보 하나 조건은 companyPlaceSearch.pickCompanyPlace 한 곳.
import { companyTokens, normalizePlaceText } from './locationCandidateMatch'
import OCCUPATIONS from '../../data/occupations/34-2020/descriptions.json' with { type: 'json' }

/** same = 고유명 근거가 분명함 / unclear = 겹치는 이름은 있으나 고유명인지·같은 업체인지 분명하지 않음(사람 확인) / '' = 근거 없음 */
export type SharedName = 'same' | 'unclear' | ''

// 업종·일반어 판별: 새 낱말 목록을 만들지 않고 공식 직업분류(34/2020 — 직업 이름·설명·예시)에 나란히 쓰인 두 낱말("bao bì"·"cơ khí"·"thương mại")을 일반어로 본다.
let general: Set<string> | null = null
function pairsOf(text: string): string[] {
  return text.split(/[.,;:()/\n]/).flatMap((part) => {
    const w = normalizePlaceText(part).split(' ')
    return w.slice(1).map((x, i) => `${w[i]} ${x}`)
  })
}
function isGeneral(pair: string): boolean {
  general ??= new Set((OCCUPATIONS as Record<string, unknown>[]).flatMap((o) => Object.values(o).flat()).filter((v): v is string => typeof v === 'string').flatMap(pairsOf))
  return general.has(pair)
}

interface Word { text: string; general: boolean }
/** 이름의 낱말(법인 표기·지역 이름을 뺀 것)과 일반어 여부. 두 낱말 묶음은 법인 표기를 빼기 전 글자로 본다 — "công nghiệp"의 'công'이 먼저 빠지면 일반어를 놓친다. */
function nameWords(name: string, areas: Set<string>): Word[] {
  const raw = normalizePlaceText(name).split(' ')
  const inPair = (i: number, has: (pair: string) => boolean) => (i > 0 && has(`${raw[i - 1]} ${raw[i]}`)) || (i + 1 < raw.length && has(`${raw[i]} ${raw[i + 1]}`))
  return raw.flatMap((text, i) => (companyTokens(text).length && !inPair(i, (p) => areas.has(p)) ? [{ text, general: inPair(i, isGeneral) }] : []))
}

/** 두 이름에 똑같은 차례로 이어진 가장 긴 낱말 묶음과 각 이름에서의 자리. */
function commonRun(a: Word[], b: Word[]): { size: number; i: number; j: number } {
  let best = { size: 0, i: 0, j: 0 }
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    let n = 0
    while (i + n < a.length && j + n < b.length && a[i + n]!.text === b[j + n]!.text) n++
    if (n > best.size) best = { size: n, i, j }
  }
  return best
}

/** 지도 이름이 회사 자체가 아니라 회사에 딸린 곳인가: 'Văn phòng …'(사무실, 대표 2026-12-21 AMA)·"Cổng 2 Công ty …"처럼 법인 낱말 앞에 다른 말이 붙은 이름. */
const attachedPlace = (placeName: string) => /^van phong |\S (?:cong ty|cty) /.test(`${normalizePlaceText(placeName)} `)

/**
 * 공고 회사 이름과 지도 업체 이름이 고유명을 함께 갖는가. 대소문자·성조·기호·공백·법인 표기는 비교 전에 없앤다(companyTokens).
 * - 지역·공단·거리 이름은 두 주소에 적힌 말이면 고유명으로 치지 않는다("Cơ khí Quế Võ" ↔ "Quế Võ Metal").
 * - same: 업종·일반어를 뺀 고유 낱말이 2개 이상(8글자 이상)이고, 한쪽 이름이 그 고유명뿐이거나 두 이름에서 서로 반대쪽 끝에 있다
 *   (베트남식 "업종 + 고유명" ↔ 외국식 "고유명 + 업종"). 같은 쪽 끝이면 앞뒤 업종 말이 서로 다른 것이라 다른 회사일 수 있다("Bao Bì Minh Phát" ↔ "Điện Tử Minh Phát").
 */
export function sharedName(company: string, placeName: string, addresses: string[]): SharedName {
  const areas = new Set(addresses.flatMap(pairsOf))
  const a = nameWords(company, areas), b = nameWords(placeName, areas)
  const run = commonRun(a, b)
  const own = a.slice(run.i, run.i + run.size).filter((w, k) => !w.general && !b[run.j + k]!.general).map((w) => w.text)
  if (!own.length) return ''
  const letters = own.join('').length
  const startA = run.i === 0, endA = run.i + run.size === a.length
  const startB = run.j === 0, endB = run.j + run.size === b.length
  const whole = (startA && endA && (startB || endB)) || (startB && endB && (startA || endA))
  const opposite = (startA && endB) || (endA && startB)
  // 한 낱말만 겹치면 고유명으로 확정하지 않는다. 짧은 낱말·이름 끝의 흔한 낱말("… Vina")만 같은 것은 근거가 아니다.
  if (own.length < 2) return letters >= 6 && (whole || opposite || (startA && startB)) ? 'unclear' : ''
  return letters >= 8 && (whole || opposite) && !attachedPlace(placeName) ? 'same' : 'unclear'
}
