import { employerPoint } from './employerPoint.ts'

function check(ok: unknown, message: string) { if (!ok) throw Error(message) }
const region = 'Bắc Ninh'
const point = (value: string, area = region) => employerPoint(value, area, '')
// 제공된 짧은 코드와 지역 조각으로 재현. 전체 Facebook 원문이나 실제 지도 응답이 아니다.
const short = point('53GF+H3P')
const full = point('7PH853GF+H3P')
check(short && full && Math.abs(short.lat - 21.17646) < .0001 && Math.abs(short.lng - 106.07272) < .0001, 'OLC grid cell in original province')
check(short && full && Math.abs(short.lat - full.lat) < 1e-9 && Math.abs(short.lng - full.lng) < 1e-9, 'full/short plus code')
check(!point('53GF+H3P', '') && !point('53GF+H3P', 'TP Hồ Chí Minh, Hà Nội'), 'no ambiguous recovery')
check(point('21.18000,106.08000')?.lat === 21.18000, 'coordinates')
check(point('https://www.google.com/maps?q=21.18000%2C106.08000')?.lng === 106.08000, 'map query')
check(point('https://www.google.com/maps/place/X/@21.19,106.09,17z/data=!3d21.18000!4d106.08000')?.lat === 21.18000, 'destination over viewport')
check(!point('https://www.google.com/maps/@21.18000,106.08000,17z'), 'viewport is not a pin')
check(!point('https://example.org/maps?q=21.18000,106.08000') && !point('10.77777,106.77777'), 'foreign link or another province')
