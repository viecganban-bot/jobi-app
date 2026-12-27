// 상대 시간 공용 함수 시험(#1171) — 예전 4벌(웹 커뮤니티 목록·상세, 웹 알림, 앱 커뮤니티)의 동작을 그대로 지키는지.
import { timeAgo } from './timeAgo.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
const now = Date.parse('2026-11-10T12:00:00Z')
assert(timeAgo('2026-11-10T11:59:50Z', { now }) === 'Vừa xong', '방금')
assert(timeAgo('2026-11-10T11:30:00Z', { now }) === '30 phút trước', '분')
assert(timeAgo('2026-11-10T09:00:00Z', { now }) === '3 giờ trước', '시간')
assert(timeAgo('2026-11-08T12:00:00Z', { now }) === '2 ngày trước', '일')
const old = '2026-10-20T12:00:00Z'
const short = new Date(old).toLocaleDateString('vi-VN', { day: 'numeric', month: 'short' })
const long = new Date(old).toLocaleDateString('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' })
assert(timeAgo(old, { now }) === short, '7일 넘으면 짧은 날짜(목록·앱 기본)')
assert(timeAgo(old, { now, dateStyle: 'long' }) === long, '상세는 긴 날짜')
assert(timeAgo(old, { now, dateAfterDays: null }) === '21 ngày trước', '알림은 날짜로 바꾸지 않음')
const seven = '2026-11-03T12:00:00Z'
assert(timeAgo(seven, { now }) === new Date(seven).toLocaleDateString('vi-VN', { day: 'numeric', month: 'short' }), '정확히 7일째부터 날짜')
assert(timeAgo('2026-11-03T12:01:00Z', { now }) === '6 ngày trước', '7일 직전은 상대 시간')
console.log('timeAgo: 상대 시간·날짜 전환·형식 passed')
