import { areaContains, originalProvincesFor } from './administrativeArea.ts'
import { validPoint } from './mapR1.ts'

type Point = { lat: number; lng: number }
const alphabet = '23456789CFGHJMPQRVWX'

// Open Location Code: 앞 10자리는 위도·경도 쌍, 그 뒤는 한 글자당 5행 4열.
// 짧은 코드에서 빠진 머리는 베트남 범위의 가능한 칸을 모두 비교한다. 행정구역 중심점으로 추측하지 않는다.
function cells(code: string): Point[] {
  const [head, tail] = code.toUpperCase().split('+')
  if (!head || !tail || ![4, 6, 8].includes(head.length) || tail.length < 2 || tail.length > 7) return []
  const digits = [...head + tail].map(c => alphabet.indexOf(c))
  if (digits.some(n => n < 0)) return []
  const missing = 8 - head.length
  const span = 400 / 20 ** (missing / 2)
  let lat = -90, lng = -180, height = span, width = span
  for (let i = 0; i < digits.length; i++) {
    const n = digits[i]
    if (i + missing >= 10) {
      height /= 5
      width /= 4
      lat += Math.floor(n / 4) * height
      lng += (n % 4) * width
    } else if (i % 2 === 0) {
      height /= 20
      lat += n * height
    } else {
      width /= 20
      lng += n * width
    }
  }
  const points: Point[] = []
  for (let y = lat + height / 2; y <= 24; y += span) {
    if (y < 8) continue
    for (let x = lng + width / 2; x <= 110; x += span) {
      if (x >= 102) points.push({ lat: y, lng: x })
    }
  }
  return points
}

// 지도 중심(@)은 목적지가 아니다. 장소 핀 또는 명시적인 검색·길찾기 목적지만 읽는다.
function mapValue(link: string): string {
  try {
    const url = new URL(link)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return ''
    if (!/^(?:maps\.)?google\.(?:com|com\.vn)$/.test(url.hostname.replace(/^www\./, ''))) return ''
    if (!url.hostname.startsWith('maps.') && !/^\/maps(?:\/|$)/.test(url.pathname)) return ''
    const path = decodeURIComponent(url.pathname)
    const pin = path.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/g)
    if (pin?.length === 1) return pin[0].slice(3).replace('!4d', ',')
    return url.searchParams.get('destination') || url.searchParams.get('query') || url.searchParams.get('q')
      || path.match(/^\/maps\/(?:place|search)\/([^/]+)/)?.[1] || ''
  } catch { return '' }
}

export function employerPoint(value: string, address: string, context: string): Point | null {
  const raw = value.trim()
  const text = /^https?:/i.test(raw) ? mapValue(raw) : raw
  const pair = /^(\d{1,2}\.\d{4,})\s*[,;]\s*(\d{3}\.\d{4,})$/.exec(text)
  const code = /^([A-Z\d]{4,8}\+[A-Z\d]{2,7})(?:[ ,]|$)/i.exec(text)
  const candidates = pair ? [{ lat: Number(pair[1]), lng: Number(pair[2]) }] : code ? cells(code[1]) : []
  const provinces = originalProvincesFor(address, context)
  if (code && code[1].indexOf('+') < 8 && provinces.length !== 1) return null
  const hits = candidates.filter(p => validPoint(p) && (!provinces.length || provinces.some(a => areaContains(a, p))))
  return hits.length === 1 ? hits[0] : null
}
