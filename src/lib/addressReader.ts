// 공고 원문에서 근무지 주소 글자를 읽는 단 한 곳 — Lee 2026-11-07 "주소 읽기를 한 곳으로"(급여 salaryReader와 같은 방식).
// 수집기는 원문만 넘기고, 등록 전 위치 확인(locationPrecheck → api/location-hook)이 이 함수로 읽는다.
// 사이트에 주소 칸이 따로 있는 소스(TopCV 등)는 그 칸을 먼저 쓴다(이 함수는 주소 칸이 없을 때만).
// 빠진 주소를 발견하면: 이 함수 확인 → addressReader.test.ts에 그 공고 사례 추가 → 여기서 고침 → 예전 사례 모두 통과해야 병합.
// 읽는 순서: ① 이름표 붙은 주소 줄 ② 이름표 없는 주소 줄 ③ 동·구·도로 조각.
import { ADMINISTRATIVE_AREAS } from './administrativeArea'
import { normalizePlaceText } from './locationCandidateMatch'
import { KIND, postBody } from './companyReader'
import { companyCore, fold } from './jobIdentity'
import { workplaceSite } from './workplaceIdentity'

const WORD = '\\p{L}\\p{N}_'
// ① "Địa điểm: Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh" — 그 줄 값을 그대로(번지 포함). Lee 2026-10-30 #5157.
//    구직자에게 '여기로 오라'고 한 곳(Lee 2026-12-06 2단계): 근무지 이름표("Nơi làm việc:" 포함 — "Làm việc tại:"는 아래 이름표 없는 줄 규칙이 대시를 칸으로 읽는다)가 먼저, 없으면 면접 장소 이름표.
const LABELED = new RegExp(`^[^${WORD}\\n]*(?:địa điểm|địa chỉ|nơi làm việc)(?: làm việc)?\\s*[:：]\\s*([^\\n]{6,160})$`, 'imu')
const INTERVIEW = new RegExp(`^[^${WORD}\\n]*(?:(?:địa điểm|địa chỉ|nơi)\\s+)?phỏng vấn(?:\\s+tại)?\\s*[:：]?\\s*([^\\n]{6,160})$`, 'imu')
// 찾아갈 곳이 아닌 주소: 본사(trụ sở)·연락처 줄(전화번호가 같이 적힌 줄 — 연락처 칸 끝의 본사 주소, 2026-12-05 LF Bình Dương)
const NOT_VISIT = /trụ sở|tru so|văn phòng đại diện|\d[\d .]{7,}\d/iu
// ② 이름표 없는 주소 줄 "Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh" — 쉼표 2~6칸, 160자 이하, 끝 칸이 원래 성 이름. Lee 2026-11-07 #5599.
//    모집·급여·연락 낱말이 있는 줄은 주소가 아니다(제목·급여 줄을 주소로 잡지 않게).
const NOT_ADDRESS = /tuyển|tuyen|lương|luong|triệu|trieu|thu nhập|thu nhap|liên hệ|lien he|zalo|ứng tuyển|ung tuyen|yêu cầu|yeu cau|ca ngày|ca đêm|\d{4,}/iu
const PROVINCES = new Set(ADMINISTRATIVE_AREAS.flatMap((a) => a.aliases))
// 시·성·군·구 같은 행정구역 이름만 적힌 주소(번지·도로·동·장소 이름이 없음)는 근무지를 특정하지 못하는 '지역'이다 — 사이트 지역 칸·글 머리의 지역 줄이 이 모양이다(2026-12-09 Muaban Jollibee·Vinamilk).
// 지역만 있는 후보는 구체 후보가 하나도 없을 때만 쓴다(rankWorkplaces). 특정 행정단계·이름표·문장 형식이 아니라 '장소를 가리키는 칸이 있는가'로만 가른다.
const DISTRICT_WORD = /^(?:huyen|thi xa|thanh pho|quan|tp|tx|tinh|h|q|t)\s/
export function areaOnly(a: string): boolean {
  const parts = String(a ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  return parts.length > 0 && parts.every((p) => {
    const n = normalizePlaceText(p).replace(/\s+/g, ' ').trim()
    return PROVINCES.has(n.replace(/^(?:tinh|thanh pho|tp)\s+/, '')) || DISTRICT_WORD.test(n)
  })
}

/** 공단 낱말만 있고 어느 공단인지·번지·동이 없는 주소("KCN KCN – Bắc Ninh", "KCN, Bắc Ninh") — 근무지를 특정할 수 없어 지도 후보와 맞춰 볼 근거가 없다(대표 2026-12-23).
 *  공단 이름·번지·동처럼 장소를 가리키는 칸이 하나라도 있으면 false(지역만 적힌 주소는 areaOnly가 따로 본다). */
export function parkUnnamed(a: string): boolean {
  const parts = String(a ?? '').split(/,|\s*[–—]\s*|\s-\s/).map((x) => x.trim()).filter(Boolean)
  const rest = parts.map((p) => normalizePlaceText(p).replace(/\s+/g, ' ').trim().replace(/^(?:(?:cac )?(?:kcn|kcx|ccn|khu cong nghiep|khu che xuat|cum cong nghiep|khu cn|cum cn)(?: |$))+/, ''))
  return rest.some((r, i) => r !== normalizePlaceText(parts[i]!).replace(/\s+/g, ' ').trim()) && rest.every((r) => !r || areaOnly(r))
}

/** 회사 코드표(job_company_branches)의 지점 값(대표 2026-12-12, #7687·#7691 ANTA 두 매장이 빈 지점 하나로 묶인 사례): 회사 이름에 지점명이 있으면 그 지점명
 *  (companyCore 그대로), 없으면 그 공고의 지점 주소(번지·건물·장소가 적힌 주소)를 지점 값으로 쓴다. 지역만 적힌 주소(areaOnly)는 지점을 가리키지 않으므로 빈 값 그대로다.
 *  중복 판정(회사·직업코드·좌표)은 지점 값을 쓰지 않는다 — 같은 회사의 다른 매장 공고가 같은 지점 번호로 저장되지 않게 하는 기록용 값이다. */
export function companyBranch(company: string | null | undefined, location: string | null | undefined): string {
  const named = companyCore(company).branch
  const address = String(location ?? '').trim()
  if (named || !address || areaOnly(address)) return named
  // 지점 주소의 자리(대표 2026-12-18 「최신 공고 우선 중복 판정」 3 — 같은 지점은 좌표만이 아니라 주소의 자리로도 맞춘다):
  //  로트가 있으면 로트·구역(필지), 없으면 번지+거리 — 다른 회사의 같은 근무지 판정(workplaceIdentity.sameWorkplace)과 같은 읽기.
  //  같은 자리를 다르게 적은 주소("100 Huyền Quang, Kinh Bắc, Bắc Ninh" / "100 Huyền Quang, P.Kinh Bắc, TP. Bắc Ninh")가 같은 지점 값이 된다. 자리를 못 읽으면 예전처럼 주소 글자 그대로.
  const site = workplaceSite(address)
  if (site.lots.length && site.area) return [`lo ${site.lots.join(' ')}`, site.area, site.plots.length ? `thua ${site.plots.join(' ')}` : ''].filter(Boolean).join(' ')
  if (site.house && site.street) return `${site.house} ${site.street}`
  return fold(address).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}
// 줄 앞의 안내 동사구("Làm việc tại Ninh Xá, TP. Bắc Ninh")는 주소가 아니다 — 이름표(콜론) 앞 문구를 떼는 것과 같은 방식으로 뗀다.
const LEAD_IN = /^(?:làm việc|làm|địa điểm làm việc|địa điểm|nơi làm việc|có mặt|phỏng vấn|nộp hồ sơ|ứng tuyển)\s+(?:trực tiếp\s+)?tại\s+/iu
// 본사·대표 사무소 줄은 찾아갈 곳이 아니다(전화번호 줄 제외 규칙 NOT_VISIT 중 본사 낱말만 — 매장 줄에 적용)
const NOT_HQ = /trụ sở|tru so|văn phòng đại diện/iu
// ③ 동·구·도로 조각(한 줄 안에서만 — 줄바꿈을 넘어 다음 줄 매장 주소까지 붙이지 않게, #633 Circle K). "khu vực làm việc"(소제목)는 지역 아님(2026-10-30 #5157).
const FRAGMENT = new RegExp(
  `(?:quận|q\\.|huyện|thành phố|tp\\.)\\s*[\\d${WORD} ]{1,20}|` +
  `(?:phường|p\\.|xã|thị trấn)\\s*[${WORD} ]{1,20}|` +
  `(?:đường|ngõ|ngách|khu(?!\\s+vực)|kp)\\s+[${WORD} \\d]{2,30}|` +
  // 공단 이름 "KCN QUẾ VÕ 2"(제목 줄 "CÔNG TY JMT KCN QUẾ VÕ 2", #633) — 그 줄 안에서만, 뒤 구인 낱말은 뗀다
  `(?:kcn|ccn)\\s+[${WORD} ]{2,30}`, 'giu')
const FRAGMENT_TAIL = // 공단 조각에만(동·구 이름 "huyện Cần Giờ"는 그대로, Codex #663)
  /\s+(?:tuyển|tuyen|cần|lương|thu nhập|làm|liên hệ)(?=\s|$).*$/iu

const trimDots = (s: string) => s.replace(/^[\s.\p{Extended_Pictographic}\uFE0F\u200D]+|[\s.\p{Extended_Pictographic}\uFE0F\u200D]+$/gu, '') // 끝의 이모지(📍)도 기호라 뗀다
/** 이름표 붙은 줄의 값 목록(원문 차례, 찾아갈 곳이 아닌 줄 제외). */
function labeledValues(text: string, rx: RegExp): string[] {
  const all = new RegExp(rx.source, rx.flags.includes('g') ? rx.flags : `${rx.flags}g`)
  return [...text.matchAll(all)].filter((m) => !NOT_VISIT.test(m[0])).map((m) => trimDots(m[1].trim())).filter(Boolean)
}
/** 면접 장소 이름표 값 중 주소 모양인 것("Phỏng vấn trực tiếp tại công ty" 같은 문장은 아님). */
const interviewValues = (text: string) => labeledValues(text, INTERVIEW).filter((v) => {
  const parts = v.split(',').map((x) => x.trim()).filter(Boolean)
  return parts.length >= 2 && !NOT_ADDRESS.test(v) && (STORE_MARK.test(v) || UNIT_MARK.test(v) || /\b(?:kcn|ccn|khu công nghiệp)\b/iu.test(v) || hasProvince(v))
})
/** 같은 곳을 다르게 적은 줄 중 빠진 정보가 없는 줄(a를 같은 차례로 모두 담고 숫자 없는 낱말만 더 있는 줄). 없으면 a. */
const fullestOf = (a: string, lines: string[]) =>
  lines.find((x) => placeKey(x) !== placeKey(a) && coversPlace(placeKey(x), placeKey(a))) ?? a

function unlabeledLine(text: string, allowArea = false): string {
  for (const raw of text.split('\n')) {
    let line = trimDots(raw.replace(new RegExp(`^[^${WORD}]+`, 'u'), '').trim())
    const colon = line.split(',', 1)[0].match(/[:：]/)
    if (colon) line = trimDots(line.slice(line.indexOf(colon[0]) + 1)) // "Làm việc tại: …" 앞 이름표는 떼고 주소만
    line = line.replace(LEAD_IN, '') // 이름표 없는 "Làm việc tại Ninh Xá, TP. Bắc Ninh"의 앞 동사구도 뗀다
    // 이름표 뒤 값은 띄어 쓴 대시도 칸 구분("Làm việc tại: Nam Sơn / Quế Võ 1 - Bắc Ninh", #633 GOERTEK).
    // 이름표 없는 줄(제목 "… – BẮC NINH")에는 적용하지 않는다.
    if (colon) line = line.replace(/\s+[-–]\s+/gu, ', ')
    const parts = line.split(',').map((x) => x.trim()).filter(Boolean)
    if (parts.length < 2 || parts.length > 6 || line.length > 160 || NOT_ADDRESS.test(line)) continue
    const last = parts[parts.length - 1].replace(/^(?:tỉnh|tinh|thành phố|tp\.?)\s+/iu, '')
    // 지역만 적힌 줄(글 머리의 사이트 지역 칸 등)은 구체 주소가 없을 때의 마지막 후보다 — 본문의 더 구체적인 줄을 밀어내지 않는다
    if (PROVINCES.has(normalizePlaceText(last).replace(/\s+/g, ' ').trim()) && (allowArea || !areaOnly(line))) return line
  }
  return ''
}

/** 원문에서 근무지 주소 글자 하나(우선순위 첫 후보). 없으면 ''. 목록은 readAddresses. */
function readFirstAddress(sourceText: string): string {
  const text = postBody(String(sourceText ?? '').normalize('NFC')) // 댓글(다른 사람 글)은 읽지 않는다(#560)
  // 본사·연락처 줄(NOT_VISIT)은 찾아갈 곳이 아니다 — 그 줄을 건너뛴 첫 근무지 이름표 줄
  // 값이 같은 줄에 있는 이름표 줄이 먼저다 — 소제목만 있는 "Địa điểm:" 줄은 다음 줄을 값으로 읽는데(나열 줄 "- 4 cửa hàng tại: …", 71404352),
  // 그 아래에 "- Địa chỉ: Làng Giang, …"처럼 값이 같은 줄에 있는 이름표 줄이 따로 있으면 다음 줄("- Nhà phân phối: công ty / đơn vị phân phối")은 주소가 아니다(2026-12-10 Muaban 71431512).
  const visits = [...text.matchAll(new RegExp(LABELED.source, 'gimu'))].filter((m) => !NOT_VISIT.test(m[0]))
  const labeled = visits.find((m) => !m[0].includes('\n')) ?? visits[0] ?? null
  if (labeled) {
    // "Địa chỉ: Nhà hàng Seoseo Galbi" + 다음 줄 "213 Ngọc Hân Công Chúa, …": 값에 번지가 없고 다음 줄이 번지로 시작하면 그 줄이 주소(#560)
    const value = trimDots(labeled[1].trim())
    const next = text.slice((labeled.index ?? 0) + labeled[0].length).split('\n').map((l) => l.trim()).find(Boolean) ?? ''
    // 바꾸는 조건(Codex #616): 값이 가게 이름(가게 낱말로 시작)이고, 다음 줄이 번지로 시작하며 쉼표로 나뉜 주소 근거(동·구·거리·성 이름)가 있을 때만.
    const nextParts = next.split(',').map((x) => x.trim()).filter(Boolean)
    const nextIsAddress = /^(?:số\s*)?\d+[\p{L}]?(?:\/\d+)?\s+\p{L}/iu.test(next) && nextParts.length >= 2 && next.length <= 160 &&
      !NOT_ADDRESS.test(next.replace(/^(?:số\s*)?\d+[^\s]*/iu, '')) &&
      (/(?:phường|xã|quận|huyện|thị xã|thị trấn|tp\.?|thành phố|tỉnh|đường|phố)\s/iu.test(next) || PROVINCES.has(normalizePlaceText(nextParts[nextParts.length - 1]).replace(/^(?:tinh|thanh pho|tp) /, '')))
    if (!/\d/.test(value) && new RegExp(`^${KIND}\\s`, 'iu').test(value) && nextIsAddress) return trimDots(next)
    // 근무지 이름표 줄이 여럿이고 그중 같은 곳을 빠짐없이 적은 줄이 있으면 그 줄(본사·연락처 줄은 제외)
    return fullestOf(value, labeledValues(text, LABELED))
  }
  // 근무지 이름표가 없으면 면접 장소(가야 하는 곳)
  const interview = interviewValues(text)[0]
  if (interview) return interview
  const line = unlabeledLine(text)
  if (line) return line
  // 매장 줄이 2곳 이상이면(성 이름 없는 "CN 1: 152 …, Phường Kinh Bắc" 목록) 동 이름 조각을 이어 붙인 가짜 주소 대신 첫 매장 줄(Codex #697)
  const { stores, labelMerged } = storeLinesOf(text)
  // 모집지역 라벨만 다른 같은 주소 줄들이 한 곳으로 합쳐졌으면(stores 1곳) 그 합친 주소가 근무지 — 조각을 이어 붙인 가짜 주소로 내려가지 않는다.
  if (stores.length >= 2 || (stores.length === 1 && labelMerged)) return stores[0]
  const area = unlabeledLine(text, true) // 구체 주소가 없을 때만 지역 줄
  if (area) return area
  // ③ 조각: 동·구·도로·공단(FRAGMENT) + 가게 이름 바로 뒤 번지+거리("Cửa hàng Jollibee 393 Trần Hưng Đạo", #633 —
  //    거리 이름을 대문자로 알아봐야 해서 대소문자 무시인 FRAGMENT에는 못 넣고 같은 조각 목록에 앞에 둔다)
  const shopStreets = text.split('\n').flatMap((l) => {
    const k = l.match(new RegExp(KIND, 'iu'))
    const m = k && l.slice((k.index ?? 0) + k[0].length).match(/^[^,\n]*?\s(\d{1,4}\p{L}?(?:\/\d+)*\s+\p{Lu}\p{Ll}*(?:\s+\p{Lu}\p{Ll}*){1,3})/u)
    return m ? [m[1]] : []
  })
  const parts = [...shopStreets, ...[...text.matchAll(FRAGMENT)].map((m) => m[0].trim()).map((m) => (/^(?:kcn|ccn)\s/iu.test(m) ? m.replace(FRAGMENT_TAIL, '') : m))].filter((m) => m.length > 2)
  return [...new Set(parts.slice(0, 3))].join(', ')
}

// 매장(근무지)이 여러 곳인 글(Lee 2026-11-11 KRIK 2곳·MediaMart 4곳 — 핀이 첫 곳만 찍힘): 첫 주소(readAddress) 다음에
// 다른 줄에 적힌 매장 주소도 읽는다. 매장 주소 줄 = 번지+거리 또는 거리·국도·khu phố·thôn 낱말이 있고, 쉼표(띄어 쓴 대시)로 2칸 이상,
// 끝 칸이 원래 성 이름이거나 동·구 낱말이 있는 줄. 앞 이름표("CN Từ Sơn:")와 끝 "Việt Nam"은 뗀다. 첫 주소와 같은 곳(포함)은 뺀다.
const STORE_MARK = /(?:^|[\s,])(?:số\s*)?\d{1,4}\p{L}?(?:\/\d+)*\s+\p{L}|(?:^|[\s,])(?:đường|phố|quốc lộ|ql\.?|khu phố|kp\.?|thôn|tòa|toà)\s/iu
const UNIT_MARK = /(?:^|[\s,])(?:phường|p\.|xã|quận|q\.|huyện|thị xã|thị trấn|tp\.?|thành phố|khu phố)\s/iu
// 같은 곳 비교의 낱말(Lee 2026-12-08 주소 처리 원칙): 표기만 다른 것은 같고(성조·대소문자·기호·이모지, 행정단위 낱말과 약칭 — Huyện/H., Xã/X., Phường/P., Quận/Q., Tỉnh, Thành phố/TP, Thị xã/TX),
// 실제 차이(지역·번지·lô·공단·사업장 이름·번호)는 다르다. 행정단위 낱말은 뒤에 이름이 올 때만 빼고, 번호가 오면("Quận 1"·"Phường 5") 이름의 일부라 남긴다.
// 성조를 지운 낱말은 뜻이 갈린다(quán 가게 ≠ quận 구, phương 이름 ≠ phường 동) — 성조가 있는 글은 성조 있는 낱말만 단위로 본다(성조 없는 글은 어차피 구분이 없어 ASCII 낱말도 단위로).
// 저장하는 원문 주소(raw_address·source_text)는 바꾸지 않고, 비교에만 쓴다. DB의 같은 사업장 판정(location_private.same_site_address)도 같은 방향(단위 낱말 무시)이다.
const UNIT_TONED: Record<string, string> = { huyện: 'huyen', xã: 'xa', phường: 'phuong', quận: 'quan', tỉnh: 'tinh' }
const UNIT_ASCII: Record<string, string> = { huyen: 'huyen', xa: 'xa', phuong: 'phuong', quan: 'quan', tinh: 'tinh' }
const UNIT_ABBR: Record<string, string> = { tp: 'thanh pho', tx: 'thi xa' }
const UNIT_DOTTED: Record<string, string> = { p: 'phuong', q: 'quan', h: 'huyen', x: 'xa', t: 'tinh' } // "P. Kinh Bắc" — 점이 붙은 한 글자만(lô 글자 "Lô P"와 구분)
const NOT_ABBR_AFTER = new Set(['lo', 'so', 'block', 'nha', 'toa', 'tang', 'to'])
const UNIT_PAIRS: Record<string, string> = { 'thị xã': 'thi xa', 'thị trấn': 'thi tran', 'thành phố': 'thanh pho', 'thi xa': 'thi xa', 'thi tran': 'thi tran', 'thanh pho': 'thanh pho' }
function placeWords(s: string): string[] {
  const text = String(s ?? '').normalize('NFC').toLowerCase()
  const plain = !/[^\x00-\x7F]/.test(text) // 성조 없는 글
  const toks = [...text.matchAll(/([\p{L}\p{N}]+)(\.?)/gu)].map((m) => ({ w: m[1]!, dot: m[2] === '.', f: normalizePlaceText(m[1]!) })).filter((t) => t.f)
  const out: string[] = []
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!, nx = toks[i + 1], nn = toks[i + 2]
    const pair = nx ? UNIT_PAIRS[`${t.w} ${nx.w}`] : undefined
    if (pair && (plain || /[^\x00-\x7F]/.test(`${t.w}${nx.w}`)) && nn && !/^\d/.test(nn.f)) { i++; continue } // 이름이 뒤따르는 두 낱말 단위
    const unit = UNIT_TONED[t.w] ?? (plain ? UNIT_ASCII[t.w] : undefined) ?? UNIT_ABBR[t.w] ?? (t.dot && t.w.length === 1 && !NOT_ABBR_AFTER.has(toks[i - 1]?.f ?? '') ? UNIT_DOTTED[t.w] : undefined)
    if (unit && nx) { if (/^\d/.test(nx.f)) out.push(...unit.split(' ')); continue } // 번호가 오면 이름의 일부 — 약칭은 풀어 쓴 낱말로 남김
    out.push(t.f)
  }
  return out
}
const placeKey = (s: string) => placeWords(s).join(' ')
// 같은 매장 = 짧은 주소의 낱말이 긴 주소에 같은 차례로 모두 있다(가게·창고 이름이나 'Thành phố' 같은 단위 낱말만 더 적음). 짧은 주소에 숫자 낱말이 있으면
// 긴 주소에만 있는 낱말에 숫자가 없어야 한다(다른 번지·다른 lô는 다른 곳). 낱말 중간은 안 본다 — 12번지 ≠ 112번지(Codex #697).
// 예전에는 통째로 포함만 봤다 — 사이트 칸 "Kho Mappletree, Đường Số 6, …, Từ Sơn"과 본문 "Kho Maersk, Mappletree, Đường Số 6, …, Thành phố Từ Sơn"(2026-12-05 LF)을 다른 곳으로 봤다.
function coversPlace(long: string, short: string): boolean {
  const l = long.split(' ').filter(Boolean), s = short.split(' ').filter(Boolean)
  if (!s.length || s.length > l.length) return false
  let i = 0
  const extra: string[] = []
  for (const w of l) { if (i < s.length && w === s[i]) i++; else extra.push(w) }
  // 짧은 주소에 번지·lô 숫자가 있으면 긴 주소가 숫자 낱말을 더 가질 때 다른 곳(번지 없는 지역만 적은 줄은 번지를 더 적은 줄과 같은 곳 — 예전 통째 포함과 같음)
  return i === s.length && (!s.some((w) => /\d/.test(w)) || extra.every((w) => !/\d/.test(w)))
}
const sameStore = (a: string, b: string) => coversPlace(a, b) || coversPlace(b, a)
/** 두 주소 글자가 같은 곳(한쪽이 다른 쪽을 빠짐없이 담음)인가 — 표기 변형은 같게, 실제 차이는 다르게. 시험·크롤러 시험이 같은 사례표로 대조한다. */
export const samePlace = (a: string, b: string) => sameStore(placeKey(a), placeKey(b))
/** long이 short와 같은 곳을 빠짐없이 적었는가(한 방향) — 크롤러 입구 with_read_addresses의 _covers_place와 같은 규칙(처리 엔진 intakeEngine이 씀). */
export const coversAddress = (long: string, short: string) => coversPlace(placeKey(long), placeKey(short))
// 번지·도로 표지가 없어도 장소 종류 낱말(상가·가게·센터)로 시작하는 줄은 매장 줄이다("Trung tâm thương mại – P. Kinh Bắc", Jollibee 4번째 매장이 표지 없다는 이유로 빠졌다).
const PLACE_KIND_HEAD = new RegExp(`^${KIND}(?=\\s|$)`, 'iu')
function storeLine(raw: string): string {
  if (NOT_HQ.test(raw)) return ''
  let line = trimDots(raw.replace(new RegExp(`^[^${WORD}]+`, 'u'), '').trim())
  const colon = line.split(',', 1)[0].match(/[:：]/)
  if (colon) line = trimDots(line.slice(line.indexOf(colon[0]) + 1))
  line = line.replace(LEAD_IN, '').replace(/\s+[-–]\s+/gu, ', ').replace(/,\s*(?:việt nam|vietnam)\s*$/iu, '').trim()
  const parts = line.split(',').map((x) => x.trim()).filter(Boolean)
  if (parts.length < 2 || line.length > 160 || NOT_ADDRESS.test(line.replace(/quốc lộ\s*\d+/giu, '')) || !(STORE_MARK.test(line) || PLACE_KIND_HEAD.test(line))) return ''
  const last = normalizePlaceText(parts[parts.length - 1].replace(/^(?:tỉnh|tinh|thành phố|tp\.?)\s+/iu, '')).replace(/\s+/g, ' ').trim()
  return PROVINCES.has(last) || UNIT_MARK.test(line) ? parts.join(', ') : ''
}

// 같은 주소가 모집지역 라벨 꼬리만 달리 여러 줄 나열된 글(vieclam24h "Bắc Ninh:Số 1, … VSIP …, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)" 5줄, 2026-11-29 Foster 실증):
// 꼬리 = 마지막 칸의 "읍·면·동 (구·군, 옛 성 cũ)". 같은 앞부분을 가진 줄이 2곳 이상일 때만 꼬리를 떼어 한 곳으로 본다 — 줄 하나뿐인 주소의 실제 동 이름은 그대로 둔다
// (크롤러의 근무구역 병합 _strip_recruitment_region_suffix와 같은 기준: 병합될 때만 라벨을 뺀다).
// 수집기가 사이트 근무지 칸으로 보낸 주소도 이 한 곳(readSiteAddresses)에서 읽는다 — 크롤러에 따로 두던 같은 꼬리 규칙은 지웠다(#1389 C).
const OLD_ADMIN_TAIL = /,\s*[^,()]*\([^()]*\bcũ\)\s*$/iu
const withoutLabelTail = (a: string) => a.replace(OLD_ADMIN_TAIL, '').trim()
/** a의 라벨 꼬리를 뗀 앞부분 — 다른 줄(lines)에 같은 앞부분이 있을 때만(병합), 아니면 a 그대로. */
function labelMergedCore(a: string, lines: string[]): string {
  const core = withoutLabelTail(a)
  if (core === a) return a
  const key = placeKey(a), coreKey = placeKey(core)
  return lines.some((b) => placeKey(b) !== key && placeKey(withoutLabelTail(b)) === coreKey) ? core : a
}
const rawStoreLines = (text: string): string[] => text.split('\n').map(storeLine).filter(Boolean)

function storeLinesOf(text: string): { stores: string[]; labelMerged: boolean } {
  const lines = rawStoreLines(text)
  const out: string[] = []
  let labelMerged = false
  for (const a of lines) {
    const core = labelMergedCore(a, lines)
    const merged = core !== a
    if (merged) labelMerged = true
    const use = merged ? core : a
    const k = placeKey(use)
    if (k && !out.some((x) => sameStore(placeKey(x), k))) out.push(use)
  }
  return { stores: out, labelMerged }
}
const storeLines = (text: string): string[] => storeLinesOf(text).stores

/** 사이트 근무지 칸으로 받은 주소(수집기 원문 줄)를 위치 확인에 쓸 주소로 읽는다 — 수집기가 "같은 주소가 모집지역 라벨 꼬리만 달리 나열된 것을 한 곳으로 합친 줄"로
 *  표시한 줄(merged[i] 참)만 라벨 꼬리를 뗀다. 표시가 없으면 그대로: 원문에 앞부분이 같은 줄이 있다는 것만으로는 떼지 않는다 — 매장마다 다른 동 라벨이 붙은 따로 된 근무지 줄
 *  (2026-12-02 수집분 "Cửa hàng xe máy … trong toàn tỉnh, Phường Yên Dũng (…)" 5줄)은 그 동 이름이 유일한 위치다. 순서·개수는 받은 그대로(수집기가 근무지 줄에 하나씩 맞춰 쓴다). */
//  sourceText(원문)가 오면: 본문 근무지 이름표 줄이 그 칸과 같은 곳을 빠짐없이 적었으면 그 줄을 쓴다(Lee 2026-12-06 — 11-07 '사이트 칸 먼저' 폐기:
//  사이트 칸 "Kho Mappletree, …"가 본문 "Kho Maersk, Mappletree, …"의 창고 이름을 빠뜨렸다, LF). 다른 곳을 적은 줄은 칸을 바꾸지 않는다.
export function readSiteAddresses(addresses: string[], merged: boolean[] = [], sourceText = ''): string[] {
  const lines = sourceText ? labeledValues(postBody(String(sourceText).normalize('NFC')), LABELED) : []
  return addresses.map((x, i) => { const a = String(x ?? '').trim(); const v = merged[i] === true ? withoutLabelTail(a) || a : a; return v ? fullestOf(v, lines) : v })
}

// 찾아갈 곳 이름(Lee 2026-12-06 2단계 B2): 주소 맨 앞 칸이 장소 종류 낱말(창고·공장·건물·가게)로 시작하면 그 낱말을 뗀 핵심 이름("Kho Maersk" → "Maersk").
// 가게 종류 낱말은 회사 이름 읽기와 같은 목록(KIND)을 쓰고 창고·공장·건물 낱말만 더한다. 뒤가 도로·번지·공단·행정구역이면 이름이 아니다.
// 유통 거점(nhà phân phối, 줄여 NPP — 영업·배송 직원이 출근하는 곳)도 찾아갈 곳 낱말이다(2026-12-15 Muaban "NPP Minh Đức - Gần cầu Ngà": 원문 이름이 검색·판정에서 빠졌다).
const PLACE_HEAD = new RegExp(`^(?:nhà kho|kho hàng|kho|nhà máy|nhà xưởng|tòa nhà|toà nhà|tòa|toà|nhà phân phối|npp|${KIND})\\s+(.{2,60})$`, 'iu')
const NOT_PLACE_NAME = /^(?:số|lô|đường|phố|ngõ|kcn|ccn|khu|phường|xã|quận|huyện|thị xã|thị trấn|tp\.?|thành phố|tỉnh|\d)/iu
export function visitPlaceName(address: string): string {
  const head = String(address ?? '').normalize('NFC').split(',')[0]?.trim() ?? ''
  // 이름 뒤에 줄표로 붙인 설명("Minh Đức - Gần cầu Ngà" — 근처 표지)은 이름이 아니다: 줄표 앞만.
  const name = head.match(PLACE_HEAD)?.[1]?.split(/\s+[-–]\s+/)[0]?.trim() ?? ''
  return name && !NOT_PLACE_NAME.test(name) ? name : ''
}

// 한 줄에 매장을 나열한 문장("4 cửa hàng tại: Trần Hưng Đạo, trung tâm thương mại (Bắc Ninh), Nguyễn Trãi và Ngô Gia Tự")은 한 주소가 아니라 따로 판정할 근무지들이다 —
// 서로 다른 근무지를 한 글자로 합치지 않는다. 나열의 표지 = 마지막 항목 앞의 "và"/"&" + 항목 3개 이상, 항목에 번지(숫자)·행정단위 낱말이 없음(그러면 한 주소의 칸들).
const ENUM_ADMIN = /^(?:phường|xã|quận|huyện|thị xã|thị trấn|tp\.?|thành phố|tỉnh|p\.|q\.|h\.|x\.)\s/iu
function splitEnumeration(a: string): string[] {
  const colon = a.search(/[:：]/)
  const body = colon >= 0 && colon < 40 ? a.slice(colon + 1) : a
  if (!/\s(?:và|&)\s/iu.test(body)) return [a]
  const items = body.split(/\s*[,;]\s*|\s+và\s+|\s+&\s+/iu).map((x) => trimDots(x.trim())).filter(Boolean)
  return items.length >= 3 && items.length <= 8 && items.every((x) => x.length <= 45 && !/\d/.test(x) && !ENUM_ADMIN.test(x)) ? items : [a]
}

/** 근무지 후보 목록 정리: ① 지역만 적힌 후보는 구체 후보가 없을 때만 남긴다(근무지가 아님) ② 같은 곳을 다르게 적은 후보는 한 곳으로(preferFuller면 빠진 정보가 없는 쪽) ③ 다른 곳은 합치지 않고 따로 둔다.
 *  '같은 곳' 판정은 기존 samePlace 기준(sameStore) 그대로 — 어제(#1464) 주소 비교 원칙을 바꾸지 않는다. */
function rankWorkplaces(list: string[], preferFuller = false): string[] {
  const concrete = list.filter((a) => !areaOnly(a))
  const pool = concrete.length ? concrete : list.slice(0, 1)
  const out: string[] = []
  for (const a of pool) {
    const k = placeKey(a)
    if (!k) continue
    const i = out.findIndex((x) => sameStore(placeKey(x), k))
    if (i < 0) out.push(a)
    else if (preferFuller && coversPlace(k, placeKey(out[i]!))) out[i] = a
  }
  return out
}

/** 원문의 근무지 주소 전체(상한 없음) — 첫 후보 + 다른 줄의 매장 주소, 지역만인 후보는 구체 후보가 있으면 뺀다. 주소가 없으면 []. */
function allAddresses(sourceText: string): string[] {
  const first = readFirstAddress(sourceText)
  if (!first) return []
  return rankWorkplaces([first, ...storeLines(postBody(String(sourceText ?? '').normalize('NFC')))].flatMap(splitEnumeration))
}

/** 원문의 근무지 주소 목록(상한 없음, 2026-12-14). 첫 번째가 대표 주소다. 주소가 없으면 []. */
export function readAddresses(sourceText: string): string[] { return allAddresses(sourceText) }
/** 원문에서 근무지 주소 글자 하나(readAddresses의 첫 번째). 없으면 ''. */
export function readAddress(sourceText: string): string { return readAddresses(sourceText)[0] ?? '' }

/** 위치 확인 대상 근무지 목록 — 사이트 주소 칸·글 머리·본문의 주소를 모두 읽어 한 번에 정리한다(2026-12-09 #1421 후속, 지점별 독립 공고 규정).
 *  순서: ① 실제 근무지 판별(지역만 적힌 후보·본사 줄은 근무지가 아님) ② 같은 곳이면 빠진 정보가 없는 주소 ③ 다른 곳은 합치지 않고 따로(각각 위치 판정 → 지점별 공고).
 *  사이트 칸이 있다는 것, 칸이 구체적이라는 것이 본문의 다른 실제 근무지를 가리지 않는다. 근무지 수 상한은 없다(2026-12-14 수집 3단계 — 예전 5곳 상한은 정상 공고의 지점을 빠뜨렸다; 호출 수는 월 한도가 막고, 한도에 걸린 지점만 보류).
 *  수집기가 사이트 칸을 이미 여러 줄로 정한 기존 다중 근무지 공고(TopCV 등)는 그대로 둔다(한 공고에 지점 행을 새로 묶거나 늘리지 않음, 전환은 별도 작업). */
export function readWorkplaces(sourceText: string, siteAddresses: string[] = [], merged: boolean[] = []): { addresses: string[] } {
  const site = readSiteAddresses(siteAddresses, merged, sourceText).filter(Boolean)
  if (site.length >= 2) return { addresses: site }
  return { addresses: rankWorkplaces([...site, ...allAddresses(sourceText)], true) }
}

// 매장 주소에 이미 성 이름이 있으면(다른 성 지점 포함) 수집 그룹 지역을 붙이지 않는다 — 다른 성 매장이 그룹 성으로 찍히지 않게(Codex #697).
export const hasProvince = (a: string) => {
  const last = a.split(',').map((x) => x.trim()).filter(Boolean).pop() ?? ''
  return PROVINCES.has(normalizePlaceText(last.replace(/^(?:tỉnh|tinh|thành phố|tp\.?)\s+/iu, '')).replace(/\s+/g, ' ').trim())
}

/** 위치 확인에 쓸 위치 글자 목록: 매장마다 원문 주소 + 수집 그룹 지역. 첫 번째는 readLocationText와 같다. */
export function readLocationTexts(sourceText: string, region = ''): string[] {
  const r = String(region ?? '').trim()
  // 첫 매장은 지금까지와 같은 위치 글자(readLocationText), 다른 매장은 성 이름이 없을 때만 지역을 붙인다.
  const list = readAddresses(sourceText).map((a, i) => (i === 0 ? readLocationText(sourceText, region) : hasProvince(a) ? a : [a, r].filter(Boolean).join(', ')))
  return list.length ? list : [readLocationText(sourceText, region)].filter(Boolean)
}

/** 위치 확인에 쓸 위치 글자: 원문 주소 + (원문에 이름이 있는) 수집 그룹 지역. */
export function readLocationText(sourceText: string, region = ''): string {
  return [readAddress(sourceText), String(region ?? '').trim()].filter(Boolean).join(', ')
}
