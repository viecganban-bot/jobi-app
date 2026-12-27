// 회사 이름으로 지도 업체 찾기 — 추가 단계(Lee 2026-11-03 "비엣맵+궁 조합으로 안될 시 … 원인을 찾아서 업그레이드").
// 2026-11-03 비교(business-search-compare 41645439656): VietMap 0/11, Goong 3/11 — 원인
//   ① 공단 밖 공고는 회사 이름으로 아예 묻지 않음(번지 없으면 바로 대략 위치)
//   ② 이름 비교가 단어까지 똑같아야 함("JOY THÁI" ↔ "JoyThai - Thai Cuisine & Hotpot" 탈락)
//   ③ 같은 이름 지점이 여럿이면 거리로 좁히지 않고 포기
// 기존 단계(번지·회사+공단·공단 입구·동·성 대략 위치)는 그대로 두고, 공단 밖 공고에 이 단계를 더한다.
// 채택: 핵심 이름이 같은 후보 1곳(여럿이면 원문 거리 이름으로 좁혀 1곳) → 원래 성 경계 안인지는 resolver가 다시 본다.
// 결과는 '대략 위치(area)' — 화면은 chưa xác minh 그대로, 핀만 실제 업체 자리.
import { companyTokens, normalizePlaceText } from './locationCandidateMatch'
import { findIndustrialPark, foldText, parksDiffer, parkWordsOf, sameParkEntry } from './industrialPark'
import { NAME_HEAD_WORDS } from './shopKinds'
import { joinHouseNumber } from './addressParse'
import { sharedName } from './companyNameEvidence'
import { parksAt } from './goongLocate'
import { workplaceSite } from './workplaceIdentity'

/** 이름 앞뒤 수식어를 뺀 핵심 이름(띄어쓰기 없이). "JoyThai - Thai Cuisine & Hotpot" → "joythai". */
export function coreName(name: string, opts: { keepShopHead?: boolean; whole?: boolean } = {}): string {
  return coreWords(name, opts).join('')
}
/** 회사 약칭(Lee 2026-12-06 2단계 B3 (나)): 법인 형태 낱말·나라 이름을 뗀 핵심 낱말 그대로("CÔNG TY TNHH LF LOGISTICS (VIỆT NAM)" → "lf logistics").
 *  coreName과 같은 낱말(띄어 쓴 꼴) — 검색어로 쓴다. 판정은 여전히 sameCoreName 한 곳. */
export function companyShortName(name: string): string {
  return coreWords(name).join(' ')
}
function coreWords(name: string, { keepShopHead = false, whole = false } = {}): string[] {
  const head = whole ? String(name ?? '').split(/[|(]/)[0]!.replace(/\s[-–]\s/g, ' ') : String(name ?? '').split(/\s[-–|]\s|[|(]/)[0] ?? ''
  // 업종 머리말(여러 낱말)은 이름의 핵심이 아니다: "SIÊU THỊ ĐIỆN MÁY MEDIAMART" ↔ "Mediamart Bắc Ninh", "BAR NEW PHOENIX" ↔ "New Phoenix Club"(#560).
  // 낱말 하나씩 빼면(예: 'trang') 사람 이름까지 지워지므로 낱말 묶음으로만 뺀다.
  // 'Việt Nam'(나라 이름)은 빼되, 따로 쓰인 'Việt'·'Nam'은 이름의 일부다("Đại Tân Việt" ≠ "Đại Tân", #560) — 공용 낱말 목록(companyTokens)이
  // 둘을 늘 빼므로 여기서만 지켜 둔다. 'Thanh'도 같다('một thành viên'만 회사 형태 낱말, 'Thanh Phệ'는 이름 — 2026-11-11).
  const bare = ` ${normalizePlaceText(head)} `.replace(GENERIC_HEAD, ' ').replace(/\s+/g, ' ').replace(keepShopHead ? /^$/ : SHOP_HEAD, ' ').replace(/ (?:viet nam|vietnam) /g, ' ').replace(/ (?:mot )?thanh vien(?= )/g, ' ').replace(/ (viet|nam|thanh)(?= )/g, ' $1x')
  return companyTokens(bare).map((t) => t.replace(/^(viet|nam|thanh)x$/, '$1')).filter((t) => !CORE_IGNORED.has(t))
}
// 업종 일반어·지역 이름(이름의 '핵심'이 아님). 너무 많이 빼면 다른 회사와 같아지므로 짧게 둔다.
// 'cong nghe'(기술 — 법인 이름 앞 업종어, 대표 2026-12-17 ⑤ 원문 44: "CTY BAO BÌ Yuzhan" ↔ Google "Công Ty TNHH Công Nghệ Bao Bì Yuzhan Việt Nam")
const GENERIC_HEAD = / (?:he thong|sieu thi|dien may|dien tu|khach san|thuong hieu|bar|thanh pho|cong nghe)(?= )/g
// 이름 맨 앞에 붙은 가게 종류·소개소 낱말(shopKinds 한 곳): "Siêu Thị Mẹ Bầu & Em Bé Con Cưng" ↔ "CON CƯNG"(2026-11-11). 앞머리만 뗀다(이름 중간 낱말은 이름의 일부).
const SHOP_HEAD = new RegExp(`^ (?:(?:${NAME_HEAD_WORDS.map((w) => normalizePlaceText(w)).filter(Boolean).join('|')}) )+`)
// 'thanh'·'pho'는 낱말 하나로 빼지 않는다 — 'Thanh'은 사람 이름(Nhà hàng Thanh Phệ, 2026-11-11). '시'는 'thanh pho' 묶음으로만 뺀다(GENERIC_HEAD).
const CORE_IGNORED = new Set(['dich', 'vu', 'bao', 've', 'ninh', 'bac', 'giang', 'ha', 'noi', 'tp', 'tinh', 'chi', 'nhanh', 'cn', 'co', 'so', 'nha', 'hang', 'quan', 'cua'])

/** 공고 회사 이름 ↔ 지도 업체 이름이 핵심 이름으로 같은가. 핵심 이름이 4글자보다 짧으면 판단하지 않는다(오탐 방지). */
export function sameCoreName(company: string, placeName: string): boolean {
  // 가게 종류 앞머리를 떼기 전 이름으로 먼저 본다(Codex #674: "Nệm Vạn Thành" ↔ 같은 이름이 앞머리를 떼면 3글자가 되어 탈락하던 것) — 예전 판정 그대로.
  return coreMatch(coreName(company, { keepShopHead: true }), coreName(placeName, { keepShopHead: true })) || coreMatch(coreName(company), coreName(placeName))
    // 지도 이름 뒤 줄표 부분이 지점 지역이고 공고 회사 이름이 그 지역까지 함께 적은 경우(대표 2026-12-17 ⑤ 원문 28: "SẢNH LẨU TỪ SƠN" ↔ Google "Sảnh Lẩu - Từ Sơn") —
    // 지도 이름 전체를 같은 규칙으로 한 번 더 본다(공고 이름은 그대로, 길이 조건 coreMatch 그대로)
    || coreMatch(coreName(company), coreName(placeName, { whole: true }))
}
function coreMatch(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false
  // 지도 이름이 공고 이름보다 짧으면(공고 "Đại Tân Việt" ↔ 지도 "Đại Tân") 지도 쪽 이름이 충분히 길 때만(8자) 같다고 본다 — 짧은 이름은 다른 회사일 수 있다(#560).
  return a === b || (b.startsWith(a) && a.length >= 6) || (a.startsWith(b) && b.length >= 8)
}

/** 글자 몇 개 틀림·두 글자 자리 바뀜(OSA 거리). 회사 이름 오타 허용(Lee 2026-12-06, #1428)에만 쓴다. */
function typoDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1)
  }
  return d[a.length]![b.length]!
}
/** coreMatch와 같은 길이 조건(공고 이름 6자·지도 이름 8자 이상) 아래에서, 이름이 1~2글자(8자 이상은 2글자) 틀리거나 두 글자 순서만 다른 경우. 정확히 같은 경우는 coreMatch가 이미 본다. */
function typoCoreMatch(a: string, b: string): boolean {
  const [short, long, min] = a.length <= b.length ? [a, b, 6] : [b, a, 8]
  if (short.length < min) return false
  return typoDistance(short, long.slice(0, short.length)) <= (short.length >= 8 ? 2 : 1)
}

/** 원문 주소의 거리 이름(번지·"đường/phố" 없이). 없으면 ''. */
export function streetOf(address: string): string {
  // "27 kinh dương vương-p Vũ Ninh"처럼 붙어 쓴 '-p'·'-tỉnh'도 끊는다.
  // 슬래시·줄표 번지("10/2", "25-27")는 글자 그대로 먼저 뗀다 — 정규화하면 "10 2"가 되어 '2'가 거리 이름에 붙는다(Codex #674).
  const raw = (String(address ?? '').split(/,|\s[-–]\s|\s*[-–]\s*(?=(?:p\.?|phường|xã|tp\.?|tỉnh|q\.?|quận|huyện)\s)/iu)[0] ?? '').replace(/^\s*(?:số\s*)?\d+\p{L}?(?:\s*[\/-]\s*\d+\p{L}?)+\s+/iu, '')
  const first = normalizePlaceText(raw)
  const street = first.replace(/^(?:so\s+)?\d+[a-z]?(?:\/\d+)*\s+/, '').replace(/^(?:duong|pho|d)\s+/, '').trim() // "Đ. Triệu Việt Vương"의 Đ.(đường 줄임)도 뗀다
  // 행정구역 낱말로 시작하면 거리가 아니다. 성조가 적힌 글은 성조까지 본다 — 거리 "Huyền Quang"은 "Huyện"(군)과 성조만 달라
  //  성조를 지우면 같은 글자가 되어 거리 이름을 잃었다(대표 2026-12-18 JoyThai "100 Huyền Quang"). 성조 없이 쓴 글은 예전처럼 본다.
  const head = raw.trim().normalize('NFC').toLowerCase().replace(/^(?:số\s*)?\d+\p{L}?(?:\/\d+)*\s+/u, '').replace(/^(?:đường|phố|đ\.)\s*/u, '').split(/[\s.]+/)[0] ?? ''
  const toned = /[^\x00-\x7f]/.test(head) && !/^(?:khu|cụm|phường|xã|thị|quận|huyện|thành|tỉnh)$/u.test(head)
  return street.length > 2 && (toned || !/^(?:kcn|ccn|khu|cum|phuong|p|xa|thi tran|tt|quan|q|huyen|h|thi xa|tx|thanh pho|tp|tinh|t)\b/.test(first)) ? street : ''
}

export interface PlaceHit { id: string; name: string; address: string; lat?: number; lng?: number }

const NUMBERING_WORD = /^(?:\d+|i|ii|iii|iv|v|vi)$/
/** 원문 주소의 공단 이름: KCN/CCN/khu công nghiệp 뒤 2낱말(+번호, 예 "que vo 2"), 쉼표·괄호·지역 말에서 끊음. 없으면 ''. */
export function parkNameOf(address: string): string {
  const words = parkWordsOf(address)
  const name = words.slice(0, 2), num = words[name.length]
  if (name.length && num && /^(?:\d+|i|ii|iii|iv|v|vi)$/.test(num)) name.push(num)
  return name.join(' ')
}
/** 원문이 번지부터 적은 주소면 그 거리 이름(예: "213 Ngọc Hân Công Chúa" → "ngoc han cong chua"). 아니면 ''. */
function numberedStreet(address: string): string {
  const text = String(address ?? '')
  if (!/^\s*(?:số\s*)?\d/iu.test(text)) return ''
  // 번지 전체("10/2", "25-27")를 먼저 떼고 거리 이름을 읽는다(Codex #616). 번지 뒤 쉼표는 pickCompanyPlace가 joinHouseNumber로 이미 뗐다.
  const rest = text.replace(/^\s*(?:số\s*)?\d+\p{L}?(?:\s*[\/-]\s*\d+\p{L}?)*\s*/iu, '')
  const s = rest ? streetOf(rest) : ''
  return s && !/^\d/.test(s) ? s : ''
}

function atHouseNumber(address: string, street: string, onStreet: PlaceHit[]): PlaceHit[] {
  // 번지는 통째로 비교한다(Codex #674: "1/152"를 "152"로 보지 않게 — 슬래시·줄표 번지를 그대로 둔 글자로 읽는다).
  const houseText = (t: string) => ` ${String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s*([/-])\s*(?=\d)/g, '$1').replace(/[^a-z0-9/-]+/g, ' ').replace(/\s+/g, ' ').trim()} `
  const no = /^\s*(?:số\s*)?(\d+[a-z]?(?:\s*[/-]\s*\d+[a-z]?)*)\s/iu.exec(address)?.[1]?.toLowerCase().replace(/\s+/g, '')
  // 후보의 번지 = 주소 맨 앞 번지가 바로 그 거리에 붙어 있을 때만(Codex #674: "12 Ngõ 152 Trần Hưng Đạo"의 152는 골목 번호지 집 번지가 아니다).
  const houseOf = (h: PlaceHit) => new RegExp(`^ (?:so )?(\\d+[a-z]?(?:[/-]\\d+[a-z]?)*) (?:d |duong |pho )?${street} `).exec(houseText(h.address))?.[1]
  return no ? onStreet.filter((h) => houseOf(h) === no) : []
}

type NearName = 'short' | 'typo' | 'same' | 'unclear'
// 근거별 사유 글자: [후보 1곳 확정, 후보 여럿(사람 확인)]
const NEAR_REASON = { short: ['short_name_address', 'short_name_ambiguous'], typo: ['single_typo_name', 'multiple_typo_name'], shared: ['single_shared_name', 'multiple_shared_name'] } as const

/** 같은 이름이 하나도 없을 때의 한 절차(대표 2026-12-23): ① 이름 근거 ② 공단 또는 번지·로트 일치 ③ 후보 하나 — 셋이 모두 맞을 때만 확정한다.
 *  이름 근거는 약칭이 글자까지 같음(4글자 미만, Lee 2026-11-23) · 1~2글자 오타(같은 공단에서만, Lee 2026-12-06 #1428, 원문 이름은 바꾸지 않음 R5) · 공통 고유명(sharedName).
 *  약칭·공통 고유명은 신규 수집에만 쓴다(기존 공고 재시도는 종전 판정 유지). 후보가 여럿이거나 고유명이 불분명하면 사람 확인, 공단만 같으면 근거가 아니다. */
function pickNearName(names: string[], address: string, hits: PlaceHit[], at: { parkInAddress: boolean; numbered: string; samePlace: (h: PlaceHit) => boolean; intake: boolean }): { hit: PlaceHit | null; reason: string } {
  const basisOf = (n: string, h: PlaceHit): NearName | '' => {
    const key = coreName(n)
    if (at.intake && key && key.length < 4 && key === coreName(h.name)) return 'short'
    if (at.parkInAddress && [true, false].some((keepShopHead) => typoCoreMatch(coreName(n, { keepShopHead }), coreName(h.name, { keepShopHead })))) return 'typo'
    return at.intake ? sharedName(n, h.name, [address, h.address]) : ''
  }
  const order: NearName[] = ['short', 'typo', 'same', 'unclear']
  const near = hits.filter((h) => h.id).map((h) => ({ h, basis: order.find((o) => names.some((n) => basisOf(n, h) === o)) }))
  const kind = (['short', 'typo'] as const).find((k) => near.some((x) => x.basis === k)) ?? 'shared'
  const named = near.filter((x) => (kind === 'shared' ? x.basis === 'same' || x.basis === 'unclear' : x.basis === kind))
  if (!named.length) return { hit: null, reason: 'no_core_name' }
  const [single, several] = NEAR_REASON[kind]
  // 자리 근거: 공단(또는 번지가 붙은 거리)이 같음. 공단·번지가 없는 주소는 로트와 구역이 같을 때만. 번지가 적힌 주소는 번지까지 같아야 한다(오타는 종전대로 거리까지).
  const site = workplaceSite(address)
  const lots = (h: PlaceHit) => { const s = workplaceSite(h.address); return s.lots.length && site.lots.length && s.area && s.area === site.area ? site.lots.some((l) => /\d/.test(l) && s.lots.includes(l)) : null }
  const stated = at.parkInAddress || !!at.numbered
  const there = named.filter((x) => (stated ? at.samePlace(x.h) : lots(x.h) === true))
  const placed = at.numbered && kind !== 'typo' ? there.filter((x) => atHouseNumber(address, at.numbered, [x.h]).length) : there
  if (placed.length > 1) return { hit: null, reason: several }
  if (!placed.length) {
    if (kind === 'short') return { hit: null, reason: several }
    // 고유명은 분명히 같은데 원문에 공단·번지·로트가 없어 자리를 맞춰 볼 수 없으면 사람 확인
    if (!stated && !site.lots.length) return { hit: null, reason: named.some((x) => x.basis === 'same') ? 'shared_name_unclear' : 'no_core_name' }
    return { hit: null, reason: at.numbered && !there.length ? 'street_mismatch' : 'park_mismatch' }
  }
  const { h, basis } = placed[0]!
  // 같은 공단이어도 양쪽에 적힌 로트가 서로 다르면 공통 고유명만으로 확정하지 않는다
  if (kind === 'shared' && (basis !== 'same' || lots(h) === false)) return { hit: null, reason: 'shared_name_unclear' }
  return { hit: h, reason: single }
}

/** 핵심 이름이 같은 후보 1곳. 여럿이면 원문 거리 이름이 주소에 있는 것만 남겨 1곳일 때만.
 *  다른 지점·다른 회사를 잘못 확정하지 않게(#560, Lee "잘못된 위치 확정은 0건"): 원문이 번지 주소인데 후보 주소에 그 거리가 없거나,
 *  원문 공단과 후보 주소의 공단이 다르면 고르지 않는다(보류). */
// names: 맞춰 볼 이름 — 회사 이름과 찾아갈 곳 핵심 이름(Lee 2026-12-06 2단계 B4: 검색어마다 판정을 따로 두지 않고 맞춰 볼 이름만 함께 넣는다).
export function pickCompanyPlace(names: string | string[], rawAddress: string, hits: PlaceHit[], { googleSingle = false, intake = false }: { googleSingle?: boolean; intake?: boolean } = {}): { hit: PlaceHit | null; reason: string } {
  const address = joinHouseNumber(rawAddress)
  const list = (Array.isArray(names) ? names : [names]).filter((n) => String(n ?? '').trim())
  const exact = hits.filter((h) => h.id && list.some((n) => sameCoreName(n, h.name)))
  const parkInAddress = !!findIndustrialPark(address) || !!parkNameOf(address)
  const numbered = numberedStreet(address)
  // Lee 2026-11-23: Google이 찾은 회사·사업장은 같은 이름이 1곳이면 번지·본사/공장 구분으로 다시 거르지 않는다(원래 성 안은 resolveMain이 본다).
  // 단 원문의 공단과 후보의 공단(주소에 적힌 이름, 없으면 찍힌 점의 공단 경계)이 서로 다르면 그 후보는 채택하지 않는다(대표 2026-12-23) — 공단을 모르면 예전처럼 채택.
  // 같은 이름이 여럿일 때만 아래 거리·번지·공단 좁히기를 쓴다('같은 이름 1곳' 조건). VietMap·Goong 등 다른 공급자는 예전 판정 그대로(#560·#616).
  if (googleSingle && exact.length === 1) return parksDiffer(address, exact[0]!.address, parksAt(exact[0]!)) ? { hit: null, reason: 'park_mismatch' } : { hit: exact[0]!, reason: 'single_core_name' }
  const has = (h: PlaceHit, words: string) => ` ${normalizePlaceText(h.address)} `.includes(` ${words} `)
  // 공단: 공단 표(industrialPark — 로마 숫자·순번 구분)에 있으면 표의 공단끼리 비교, 표에 없으면 원문 공단 이름 글자로(Codex #616).
  const tablePark = findIndustrialPark(address), park = tablePark ? '' : parkNameOf(address)
  const samePark = (h: PlaceHit) => {
    if (!tablePark) {
      if (!park) return true
      // 표에 없는 공단도 순번은 지킨다: 원문 "Quế Võ"인데 후보가 "Quế Võ 2"면 다른 공단(Codex #616)
      const w = ` ${normalizePlaceText(h.address)} `, i = w.indexOf(` ${park} `)
      if (i < 0) return false
      const next = w.slice(i + park.length + 2).split(' ')[0]
      return !(next && NUMBERING_WORD.test(next) && !NUMBERING_WORD.test(park.split(' ').pop() ?? ''))
    }
    const theirs = findIndustrialPark(h.address)
    if (theirs) return sameParkEntry(tablePark, theirs)
    // 지도 주소는 "KCN" 없이 "Quế Võ, Bắc Ninh"처럼 쓰기도 한다 → 표의 이름이 그대로 있고 뒤에 다른 순번(1·2·III…)이 붙지 않을 때만 같은 공단.
    const words = ` ${foldText(h.address).replace(/[^a-z0-9]+/g, ' ')} `
    const names = [...new Set(tablePark.aliases.flatMap((a) => [a, a.replace(/ (?:khu )?mo rong$/, '')]))] // 확장 구역은 본 공단 이름으로도
    // 공단 낱말 바로 뒤에 이름이 있을 때만 — "Phường Quế Võ"처럼 행정구역 이름만 같은 시내 주소는 공단이 아니다(Codex #616).
    return names.some((a) => {
      const m = words.match(new RegExp(` (?:kcn|kcx|ccn|khu cong nghiep|khu che xuat|cum cong nghiep|khu cn|cum cn) ${a} `))
      const i = m ? (m.index ?? 0) + m[0].length - a.length - 2 : -1
      if (i < 0) return false
      const next = words.slice(i + a.length + 2).split(' ')[0]
      return !(next && /^(?:\d+|i|ii|iii|iv|v|vi)$/.test(next) && !/(?:\d+|i|ii|iii|iv|v|vi)$/.test(a))
    })
  }
  const samePlace = (h: PlaceHit) => (!numbered || has(h, numbered)) && samePark(h)
  if (!exact.length) return pickNearName(list, address, hits, { parkInAddress, numbered, samePlace, intake })
  const same = exact.filter(samePlace)
  if (!same.length) return { hit: null, reason: numbered && !exact.some((h) => has(h, numbered)) ? 'street_mismatch' : 'park_mismatch' }
  if (same.length === 1) return { hit: same[0], reason: 'single_core_name' }
  const street = streetOf(address)
  if (!street) return { hit: null, reason: 'multiple_no_street' }
  const onStreet = same.filter((h) => ` ${normalizePlaceText(h.address)} `.includes(` ${street} `))
  if (onStreet.length === 1) return { hit: onStreet[0], reason: 'multiple_street_match' }
  // 같은 체인이 같은 거리에 여러 곳이면(2026-11-11 KRIK 152·340 Trần Hưng Đạo) 원문 번지가 그 후보 주소에 '번지 + 거리'로 있는 곳만.
  // 번지가 없거나 번지까지 같은 곳이 1곳이 아니면 지금처럼 보류(다른 지점을 고르지 않는다).
  const atNo = atHouseNumber(address, street, onStreet)
  if (atNo.length === 1) return { hit: atNo[0], reason: 'multiple_house_number_match' }
  return { hit: null, reason: onStreet.length ? 'multiple_same_street' : 'multiple_no_street_match' }
}

/** Goong AutoComplete 응답 → 후보 목록. */
export function goongPredictionHits(json: unknown): PlaceHit[] {
  const preds = (json as { predictions?: unknown[] } | null)?.predictions
  return (Array.isArray(preds) ? preds : []).flatMap((p) => {
    const x = p as { place_id?: string; description?: string; structured_formatting?: { main_text?: string; secondary_text?: string } }
    const name = x.structured_formatting?.main_text ?? ''
    return x.place_id && name ? [{ id: String(x.place_id), name: String(name), address: String(x.structured_formatting?.secondary_text ?? x.description ?? '') }] : []
  })
}

/** Google Places Text Search(New) 응답 → 후보 목록 + 좌표. */
/** Google 장소 종류(types·primaryType, Lee 2026-11-08 업종 판정용). 예전에 저장된 결과에는 없을 수 있다(빈 목록). */
export type GooglePlaceHit = PlaceHit & { lat: number; lng: number; types: string[]; primaryType: string | null }

export function googlePlaceHits(json: unknown): GooglePlaceHit[] {
  const places = (json as { places?: unknown[] } | null)?.places
  return (Array.isArray(places) ? places : []).flatMap((p) => {
    const x = p as { id?: string; displayName?: { text?: string }; formattedAddress?: string; location?: { latitude?: number; longitude?: number }; types?: unknown; primaryType?: unknown }
    const lat = x.location?.latitude, lng = x.location?.longitude
    const types = Array.isArray(x.types) ? x.types.filter((t): t is string => typeof t === 'string') : []
    return x.id && x.displayName?.text && typeof lat === 'number' && typeof lng === 'number'
      ? [{ id: String(x.id), name: String(x.displayName.text), address: String(x.formattedAddress ?? ''), lat, lng, types,
          primaryType: typeof x.primaryType === 'string' ? x.primaryType : null }] : []
  })
}

/** Google 검색어 — 상세 화면 Google 버튼과 같은 말(회사 이름, 원문 주소 전체)로 묻는다(Lee 2026-11-06 "구글을 따라").
 * 버튼과 다른 말(주소 뒤쪽만)로 물으면 같은 Google이라도 다른 장소가 나와 핀과 Google 목적지가 어긋난다(#5438). */
export function includesPlace(text: string, part: string): boolean {
  const name = normalizePlaceText(part)
  return !!name && (' ' + normalizePlaceText(text) + ' ').includes(' ' + name + ' ')
}

export function googleSearchText(company: string, address: string, intake = false): string {
  const c = String(company ?? '').trim(), a = String(address ?? '').trim()
  if (intake && includesPlace(a, c)) return a
  return c && a ? `${c}, ${a}` : c || a
}

/** 지도 검색에 맞춰 볼 이름(Lee 2026-12-09): 회사 이름 + 실제 근무지 이름(소개소·위탁 모집 글의 일하는 곳 브랜드·매장) + 주소 맨 앞 찾아갈 곳 이름. 판정 규칙은 pickCompanyPlace 하나. */
export function companySearchNames(job: { company: string; workplace?: string }, visitPlace = ''): string[] {
  return [job.company, job.workplace, visitPlace].map((x) => String(x ?? '').trim()).filter(Boolean)
}
/** 검색어 차례(매장당 최대 3번 — Lee 2026-12-06): 회사 이름(상세 Google 버튼과 같은 첫 검색어, 저장 결과 재사용) → 실제 근무지 이름 → 찾아갈 곳 이름 → 회사 약칭. 앞에서 찾으면 멈춘다. */
export function companySearchQueries(job: { company: string; workplace?: string }, visitPlace = ''): string[] {
  const seen = new Set<string>()
  return [job.company, job.workplace ?? '', visitPlace, companyShortName(job.company)].filter((q) => {
    const k = String(q ?? '').trim().toLowerCase()
    if (!k || seen.has(k)) return false
    seen.add(k); return true
  }).slice(0, 3)
}

/** 검색어: 회사 이름 + 원문 주소 뒤쪽(동·구·성). */
export function companySearchText(company: string, address: string, intake = false): string {
  const area = String(address ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(-2).join(', ')
  return intake && includesPlace(area, company) ? area : `${company} ${area}`.trim()
}

/** Google 결과 저장 열쇠 — 위치 확인·로고·업종이 같은 함수(한 곳). 검색 글자(회사 이름 + 원문 주소)가 완전히 같을 때만 다시 쓴다
 *  (Lee 2026-11-10 "나": 비슷한 사업장 자동 병합은 빼고 기존 완전 일치 방식). 배열인 것은 읽는 쪽이 차례로 찾는 모양을 그대로 쓰기 위함. */
export function googleCacheKeys(company: string, address: string, intake = false): string[] {
  return [JSON.stringify(['company-v2', 'google', googleSearchText(company, address, intake)])]
}
