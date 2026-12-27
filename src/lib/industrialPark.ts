// 공고 근무지 텍스트 → 공단(KCN/KCX) 중심 좌표 (src/data/industrialParks.ts의 출처 있는 좌표만).
// 표에 없는 공단·이름만 비슷한 다른 공단·같은 이름이 다른 지역에 있는 경우는 매칭하지 않는다(추정 금지).
import { INDUSTRIAL_PARKS, type IndustrialPark } from '../data/industrialParks.ts'

/** 성조 제거·소문자·기호를 공백으로 */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

// 2026-10-25: "Nhà máy Quế Võ III"처럼 공장 이름이 공단 이름인 경우(#4879 ADTEK)도 공단 표 이름과 정확히 맞으면 그 공단.
// 표에 있는 이름(aliases)과만 맞추므로 "Nhà máy Samsung" 같은 회사 이름은 공단이 되지 않는다.
// "Khu CN"·"Cụm CN" 줄임도 같은 공단 낱말(#560 Codex #616: 줄임을 못 읽어 순번 확인을 건너뛰었음)
// "Khu đô thị & Dịch vụ VSIP Bắc Ninh"(공고 사이트가 쓰는 VSIP 단지 이름, 2026-11-29 실증): '&'·'và'는 foldText에서 공백이 되므로 "khu do thi (va) dich vu"도 같은 공단 낱말.
// 그 뒤에 공단 표 이름이 정확히 와야만 맞으므로 다른 도시구역 이름은 공단이 되지 않는다.
// "KCN đô thị và dịch vụ VSIP Bắc Ninh"(Google 주소)도 같은 단지 이름이다 — 긴 낱말부터 본다.
const KCN_TOKEN = /(?:^| )(?:(?:khu(?: cong nghiep)?|kcn) do thi(?: va)? dich vu|kcn|kcx|ccn|khu cong nghiep|khu che xuat|cum cong nghiep|khu cn|cum cn|nha may)(?: cn)?(?= |$)/g
const NUMBERING = /^(?:\d+|i|ii|iii|iv|v|vi)$/

export function findIndustrialPark(...texts: (string | null | undefined)[]): IndustrialPark | undefined {
  // `requires`(같은 이름의 다른 지역 공단 구분)는 이 글자뿐 아니라 같은 공고의 다른 주소 글자(구·시)에서도 찾는다 —
  // 공단 이름과 지역이 서로 다른 칸에 적힌 공고("KCN VSIP" + "Phường Từ Sơn, Bắc Ninh")를 위해.
  const context = foldText(texts.filter(Boolean).join(' '))
  for (const raw of texts) {
    if (!raw) continue
    const folded = foldText(raw)
    let best: { park: IndustrialPark; len: number } | undefined
    for (const m of folded.matchAll(KCN_TOKEN)) {
      const after = folded.slice((m.index ?? 0) + m[0].length).trim()
      for (const park of INDUSTRIAL_PARKS) {
        if (park.requires && !park.requires.test(folded) && !park.requires.test(context)) continue
        for (const alias of park.aliases) {
          if (after !== alias && !after.startsWith(`${alias} `)) continue
          // 이름 바로 뒤에 순번이 붙으면(예: "quế võ 2") 다른 공단이다. alias 자체가 순번으로 끝나면 해당 없음.
          const next = after.slice(alias.length).trim().split(' ')[0]
          if (next && NUMBERING.test(next) && !NUMBERING.test(alias.split(' ').pop() ?? '')) continue
          if (!best || alias.length > best.len) best = { park, len: alias.length }
        }
      }
    }
    if (best) return best.park
  }
  return undefined
}

/** 글에 공단(KCN·khu công nghiệp·nhà máy 낱말 또는 공단 표의 VSIP 계열 이름)이 나오는가 — 공단 안 공고인지 '확정'하는 것이 아니라(Lee: 공단 이름만으로 공장 여부를 확정하지 않는다)
 *  가게 업종을 장소 유형·검색 결과로 확정하지 말아야 할 공장 맥락이 있는지 보는 용도(R2 #753). 같은 낱말 규칙(KCN_TOKEN)·표를 그대로 쓴다. */
const PARK_BRANDS = INDUSTRIAL_PARKS.filter((p) => p.id.startsWith('vsip')).flatMap((p) => p.aliases.filter((a) => a.split(' ').length === 1))
export function mentionsIndustrialPark(...texts: (string | null | undefined)[]): boolean {
  const folded = foldText(texts.filter(Boolean).join(' \n '))
  return folded.search(KCN_TOKEN) >= 0 || PARK_BRANDS.some((b) => new RegExp(`(?:^| )${b}(?: |$)`).test(folded))
}

/** 공단 길찾기("Đến cổng KCN") — 출처 있는 KCN 정문(gate) 좌표(`destination`)로만 만든다(2026-10-08 사용자 지시).
 *  영역 중심(lat/lng)은 절대 쓰지 않는다(빈 부지로 안내됨, 2026-10-07). 관리사무소(office)는 정문이 아니므로 쓰지 않는다.
 *  목적지가 없으면 null → 3단계(Gọi hỏi đường)로 넘어간다.
 *  링크는 반드시 좌표(destination=lat,lng)이고 이름 검색은 쓰지 않는다. */
export function industrialParkDirectionsUrl(park: Pick<IndustrialPark, 'destination'>): string | null {
  const d = park.destination
  if (!d || d.kind !== 'gate' || !Number.isFinite(d.lat) || !Number.isFinite(d.lng)) return null
  return `https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lng}`
}

/** 길찾기 버튼 아래 한 줄 안내 — 목적지 종류별(공장 정문이 아님을 항상 밝힌다) */
export function industrialParkDirectionsNote(d: NonNullable<IndustrialPark['destination']>): string {
  const src = d.source.provider === 'OpenStreetMap' ? 'OpenStreetMap' : 'VietMap'
  return d.kind === 'gate'
    ? `Điểm đến là cổng khu công nghiệp theo ${src}, chưa phải cổng nhà máy bạn sẽ làm việc.`
    : `Điểm đến là văn phòng Ban quản lý khu công nghiệp theo ${src}, không phải cổng nhà máy.`
}

/** 공단 낱말(KCN 등) 없이 적힌 순번 공단 이름("CTY BAO BÌ Yuzhan - Quế võ 1", "THUẬN THÀNH 3") — 순번이 붙은 표 이름(que vo 1·thuan thanh 3)만, 뒤에 다른 순번이 붙지 않을 때.
 *  순번 없는 이름("Quế Võ")은 구·동 이름과 같아 공단으로 보지 않는다. 원래 성 고르기(administrativeArea.originalProvinceFor)에만 쓴다(대표 2026-12-17 47건 원문 44). */
export function findNumberedPark(...texts: (string | null | undefined)[]): IndustrialPark | undefined {
  const context = foldText(texts.filter(Boolean).join(' '))
  for (const raw of texts) {
    if (!raw) continue
    const words = ` ${foldText(raw)} `
    for (const park of INDUSTRIAL_PARKS) {
      if (park.requires && !park.requires.test(words) && !park.requires.test(context)) continue
      for (const alias of park.aliases) {
        if (alias.split(' ').length < 2 || !NUMBERING.test(alias.split(' ').pop() ?? '')) continue
        const i = words.indexOf(` ${alias} `)
        if (i < 0) continue
        const next = words.slice(i + alias.length + 2).split(' ')[0]
        if (next && NUMBERING.test(next)) continue
        return park
      }
    }
  }
  return undefined
}

/** 주소에 공단 낱말(KCN/CCN/khu công nghiệp…)과 함께 적힌 공단 이름 전체의 낱말 — 쉼표·괄호·지역 말에서 끊는다. 없으면 []. */
export function parkWordsOf(address: string): string[] {
  for (const part of String(address ?? '').split(/[,(;]|\s[-–]\s/)) {
    const m = ` ${foldText(part)} `.match(/ (?:kcn|ccn|khu cong nghiep|cum cong nghiep|khu cn|cum cn) (.+)$/)
    if (!m) continue
    const words = m[1]!.trim().replace(/^(?:(?:kcn|ccn|khu cong nghiep|cum cong nghiep|khu cn|cum cn)(?: |$))+/, '').split(' ').filter(Boolean) // "KCN KCN"처럼 공단 낱말만 겹쳐 적은 것은 이름이 아니다
    const stop = words.findIndex((w, i) => /^(?:tinh|tp|phuong|xa|huyen|quan|khu|mo|lo|so)$/.test(w) ||
      /^(?:thanh pho|thi xa|thi tran|bac ninh|bac giang|ha noi|hai duong|hung yen)$/.test(`${w} ${words[i + 1] ?? ''}`))
    const name = stop >= 0 ? words.slice(0, stop) : words
    if (name.length) return name
  }
  return []
}

const PART_CUT = /[,(;]|\s[-–]\s/
/** 주소에 적힌 공단 이름을 원문 글자로("Lô C2, KCN Quang Châu, Bắc Giang" → "KCN Quang Châu"). 어느 공단인지 안 적혔으면 ''. 이름의 범위는 parkWordsOf 한 곳. */
export function parkLabel(address: string | null | undefined): string {
  for (const part of String(address ?? '').split(/[,(;]|\s[-–]\s/)) {
    const name = parkWordsOf(part)
    if (!name.length) continue
    const words = part.trim().split(/\s+/), folded = words.map(foldText)
    for (let i = 0; i < words.length; i++) {
      let n = 0
      while (i + n < words.length && foldText(words.slice(i, i + n).join(' ')).split(' ').filter(Boolean).length < name.length) n++
      if (folded.slice(i, i + n).join(' ').split(' ').filter(Boolean).join(' ') !== name.join(' ')) continue
      const cluster = /(?:^| )(?:ccn|cum cong nghiep|cum cn)(?: |$)/.test(folded.slice(0, i).join(' '))
      return `${cluster ? 'CCN' : 'KCN'} ${words.slice(i, i + n).join(' ').replace(/[.:!]+$/, '')}`
    }
  }
  // 공단 낱말 없이 공단 표의 상표 이름만 적은 주소("VSIP – Bắc Ninh")
  const brand = String(address ?? '').split(PART_CUT).map((x) => x.trim()).find((x) => PARK_BRANDS.includes(foldText(x).split(' ')[0] ?? ''))
  return brand ? parkLabel(`KCN ${brand}`) : ''
}

const PARK_START = /^(?:kcn|ccn|khu cong nghiep|cum cong nghiep|khu cn|cum cn) /
/** 지도 장소 이름이 바로 그 공단 자체인가 — 공단 낱말로 시작하고 이름·순번이 같다. 공단 안 회사("Công ty … KCN Quang Châu")·이름만 비슷한 다른 공단(Quế Võ ↔ Quế Võ 2)은 아니다. */
export function isParkPlace(label: string, placeName: string): boolean {
  const want = digits(parkWordsOf(label)), got = digits(parkWordsOf(placeName))
  return want.length > 0 && PARK_START.test(foldText(placeName)) && want.join(' ') === got.join(' ')
}

/** 원문에 회사 이름이 없는 공고의 회사 자리에 보이는 말(대표 2026-12-26) — '회사명을 제공하지 않음'. */
export const NO_COMPANY = 'Chưa cung cấp tên công ty'
/** 회사 이름이 원문에 없는 공고를 화면에 부르는 말: 공단이 적힌 공고는 그 공단(대표 2026-12-24), 그 밖은 NO_COMPANY. 회사 칸(DB)은 비워 둔다 — 서로 다른 곳이 한 회사로 묶이지 않게. */
export function shownCompany(company: string | null | undefined, ...addresses: (string | null | undefined)[]): string {
  const name = String(company ?? '').trim()
  if (name) return name
  const park = addresses.map(parkLabel).find(Boolean)
  return park ? `Nhà máy tại ${park}` : NO_COMPANY
}

// "a|b": b가 a에 "mở rộng"만 붙은 이름인가
const EXTENSION = /^([a-z0-9 ]+)\|\1 (?:khu )?mo rong$/
/** 공단 표의 두 줄이 같은 공단인가 — 같은 줄이거나 "mở rộng"(확장 구역)만 다름(KCN Yên Phong ↔ KCN Yên Phong mở rộng, #5438). 순번(1·2·III)이 다르면 다른 공단. */
export function sameParkEntry(a: IndustrialPark, b: IndustrialPark): boolean {
  return a.id === b.id || a.aliases.some((x) => b.aliases.some((y) => EXTENSION.test(`${x}|${y}`) || EXTENSION.test(`${y}|${x}`)))
}

const ROMAN: Record<string, string> = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6' }
const digits = (words: string[]) => words.map((w) => ROMAN[w] ?? w)
/** 원문의 공단과 지도 장소의 공단이 서로 다른가(대표 2026-12-23) — 지도 장소의 공단 = 그 주소에 적힌 공단, 없으면 찍힌 점을 경계 안에 둔 공단(at, goongLocate.parksAt).
 *  Google은 공단 안 공장도 "552H+69P, Unnamed Road, Quế Võ"처럼 공단 이름 없이 답하는 일이 많다(실제 ADTEK). 어느 쪽이든 공단을 모르면 false(모름은 다름이 아니다).
 *  지도 후보를 채택하기 전(Google 같은 이름 1곳 포함)과 사업장 위치 기억을 다시 쓰기 전에 같이 본다. */
export function parksDiffer(source: string, place: string, at: readonly IndustrialPark[] = []): boolean {
  const parkOf = (t: string) => findIndustrialPark(t) ?? findNumberedPark(t)
  const a = parkOf(source), written = parkOf(place)
  const theirs = written ? [written] : parkWordsOf(place).length ? [] : at
  if (a && theirs.some((b) => sameParkEntry(a, b))) return false
  // 이름 글자로도 본다: 한쪽 이름이 다른 쪽 이름 안에 그대로 이어져 있으면 같은 공단(앞뒤에 지역·종류 말이 붙은 것). 순번은 양쪽에 다 적혀 다를 때만 다른 공단 —
  //  원문이 순번 없이 "KCN Quế Võ"라고만 적은 것은 Quế Võ 2·3과 다르다는 근거가 아니다.
  const label = (t: string, parks: readonly IndustrialPark[]) => {
    const own = digits(parkWordsOf(t)), names = parks.flatMap((p) => p.aliases.map((x) => digits(x.split(' '))))
    return own.length ? [own, ...names.filter((n) => !own.some((w) => NUMBERING.test(w)) || n.some((w) => NUMBERING.test(w)))] : names
  }
  const left = label(source, a ? [a] : []), right = label(place, theirs)
  if (!left.length || !right.length) return false
  return !left.some((x) => right.some((y) => {
    const [short, long] = x.length <= y.length ? [x, y] : [y, x]
    return long.some((_, i) => short.every((w, k) => w === long[i + k]))
  }))
}
