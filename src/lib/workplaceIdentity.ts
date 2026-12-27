// 다른 회사의 같은 근무지 좌표 재사용(대표 2026-12-17 「정답표 설계안 승인」 설계 3, 47건 원문 16·1):
// 같은 사업장인지는 주소 글자 하나가 아니라 근거를 모아 본다 — 필지·로트(또는 번지+거리)·그 필지가 속한 구역 이름·근무지 이름.
//  · 같은 건물·공단·주소 글자만으로는 같은 곳으로 보지 않는다 — 양쪽 근무지 이름이 있고 서로 맞아야 한다(한쪽이 가게 종류만 적었으면 그 종류가 다른 쪽 이름에 있어야).
//  · 필지·로트·번지·구역 중 하나라도 다르거나 없으면 다른 곳이다. 행정구역 이름은 2025 통합 전후 표기가 달라 여기서 보지 않고, 좌표 300m 일치(agreedSiteMemory)와 원래 성 검사(resolver)가 본다.
//  · 회사(채용사·소개소)는 보지 않는다 — 실제 근무지 이름과 자리로만 판정한다. 회사·업체별 예외 없음.
import { coreName, sameCoreName, streetOf } from './companyPlaceSearch'
import { normalizePlaceText } from './locationCandidateMatch'

export interface WorkplaceSite {
  /** 근무지 이름(주소 맨 앞 줄표 앞, 번지·로트로 시작하지 않을 때). 없으면 '' */
  name: string
  /** 로트 번호(Lô A1·A2 → a1,a2) */
  lots: string[]
  /** 필지 번호(Thửa đất 50·51 → 50,51) */
  plots: string[]
  /** 로트·필지가 속한 구역(khu dân cư·khu đô thị·KCN·CCN) 이름 */
  area: string
  /** 원문 표기 그대로의 구역 이름 — 위치 원본에서 후보 줄을 좁히는 글자(정규화 전) */
  areaText: string
  /** 번지(로트가 없을 때) */
  house: string
  street: string
  /** 원문 표기 그대로의 거리 이름(번지 뒤 첫 조각) — 후보 줄을 좁히는 글자 */
  streetText: string
}

// 로트·필지 번호 낱말: 숫자가 든 낱말(a1·cn5·50), 글자 하나(Lô A), 로마 숫자(Lô VI) — 'khu'·'kcn' 같은 낱말에서 끊는다
const ID = /^(?:[a-z]{0,3}\d[a-z0-9]*|[a-z]|i{1,3}|iv|vi{0,3}|ix|x)$/
const AREA = /\b(?:khu dan cu|khu do thi|kdc|kdt|kcn|ccn|khu cong nghiep|cum cong nghiep)(?: (?:dich vu|moi))?\s+(.+)$/
const AREA_STOP = /^(?:p|phuong|xa|tx|thi|tp|thanh|tinh|t|huyen|h|quan|q|so|lo|thua|duong|d)$/

function idsAfter(words: string[], at: number): string[] {
  const out: string[] = []
  for (let i = at; i < words.length; i++) {
    const w = words[i]!
    if (w === 'va' || w === 'so') continue
    if (!ID.test(w) || w === 'p' || w === 'tx' || w === 'tp') break
    out.push(w)
  }
  return out
}

/** 주소 한 줄에서 근무지 이름·로트·필지·구역·번지를 읽는다(지도 조회 없음). */
export function workplaceSite(address: string): WorkplaceSite {
  const text = String(address ?? '')
  const [headRaw, ...restParts] = text.split(/\s[-–—]\s/)
  const head = normalizePlaceText(headRaw ?? '').trim()
  const startsWithPlace = !!restParts.length && !/^(?:so |lo |thua |\d)/.test(head)
  const name = startsWithPlace ? (headRaw ?? '').trim() : ''
  const body = startsWithPlace ? restParts.join(' - ') : text
  const lots: string[] = [], plots: string[] = []
  for (const part of body.split(/[,;]/)) {
    const words = normalizePlaceText(part).split(' ').filter(Boolean)
    words.forEach((w, i) => {
      if (w === 'lo') lots.push(...idsAfter(words, i + 1))
      if (w === 'thua') plots.push(...idsAfter(words, words[i + 1] === 'dat' ? i + 2 : i + 1).filter((x) => /^\d/.test(x)))
    })
  }
  let area = '', areaText = ''
  for (const part of body.split(',')) {
    const m = AREA.exec(normalizePlaceText(part))
    if (!m) continue
    const kept = m[1]!.split(' ').filter(Boolean)
    const stop = kept.findIndex((w) => AREA_STOP.test(w))
    area = (stop >= 0 ? kept.slice(0, stop) : kept).slice(0, 3).join(' ')
    // 원문 표기: 그 조각의 마지막 낱말 묶음(구역 이름 낱말 수만큼)
    const rawWords = part.trim().split(/\s+/)
    areaText = area ? rawWords.slice(-area.split(' ').length).join(' ') : ''
    if (area) break
  }
  const houseMatch = lots.length || plots.length ? null : /^\s*(?:số\s*)?(\d+[a-z]?(?:\s*[/-]\s*\d+[a-z]?)*)\s+/iu.exec(body)
  const house = houseMatch ? houseMatch[1]!.toLowerCase().replace(/\s+/g, '') : ''
  const afterHouse = house ? body.slice(houseMatch![0].length) : ''
  const street = house ? streetOf(afterHouse) : ''
  const streetText = street ? (afterHouse.split(/,|\s[-–]\s/)[0] ?? '').trim().replace(/^(?:đường|đ\.|phố)\s*/iu, '') : ''
  return { name, lots: [...new Set(lots)].sort(), plots: [...new Set(plots)].sort(), area, areaText, house, street, streetText }
}
/** 위치 원본에서 같은 사업장 후보 줄을 좁힐 원문 글자: 로트가 있으면 구역 이름, 없으면 거리 이름. 근무지 이름이나 자리 근거가 없으면 '' — 묻지 않는다. */
export function workplaceAnchor(address: string): string {
  const s = workplaceSite(address)
  if (!s.name.trim()) return ''
  return s.lots.length ? s.areaText : s.house ? s.streetText : ''
}

// 가게를 가리키는 그릇 낱말(종류가 아니다): "Cửa hàng điện máy"의 'cửa hàng'
const CONTAINER = new Set(['cua', 'hang', 'tiem', 'shop', 'store', 'chi', 'nhanh', 'cn'])
/** 고유 이름 없이 가게 종류만 적은 이름("Cửa hàng điện máy")이면 그 종류 낱말("dien may"), 고유 이름이 있으면 ''. */
function kindOnly(name: string): string {
  if (coreName(name)) return ''
  return normalizePlaceText(name).split(' ').filter((w) => w && !CONTAINER.has(w)).join(' ')
}
/** 두 근무지 이름이 같은 곳을 가리키는가: 고유 이름끼리는 핵심 이름이 같아야, 한쪽이 종류만 적었으면 그 종류 낱말이 다른 쪽 이름에 있어야. 둘 다 종류뿐이거나 이름이 없으면 확인 못 함. */
function namesAgree(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) return false
  const ka = kindOnly(a), kb = kindOnly(b)
  if (!ka && !kb) return sameCoreName(a, b)
  if (ka && kb) return false
  const [kind, other] = ka ? [ka, b] : [kb, a]
  return ` ${normalizePlaceText(other)} `.includes(` ${kind} `)
}

const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i])
/** 두 주소가 같은 사업장인가(설계 3). 로트가 있으면 로트 전부·구역이 같고 필지가 양쪽에 있으면 필지도 같아야, 로트가 없으면 번지+거리가 같아야. 근무지 이름은 늘 맞아야 한다. */
export function sameWorkplace(a: string, b: string): boolean {
  const x = workplaceSite(a), y = workplaceSite(b)
  if (!namesAgree(x.name, y.name)) return false
  if (x.lots.length || y.lots.length) {
    if (!x.area || x.area !== y.area || !sameSet(x.lots, y.lots)) return false
    return !(x.plots.length && y.plots.length) || sameSet(x.plots, y.plots)
  }
  return !!x.house && !!x.street && x.house === y.house && x.street === y.street
}
