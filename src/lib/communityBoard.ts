// 익명 게시판(대표 2026-12-26, 블라인드 구성) 공통 판정 — 순수 함수(시험 communityBoard.test.ts). 저장·조회는 communityStorage.ts.
import type { ChannelKey, CommunityPost, PostCategory } from './communityStorage'

export const CHANNELS: readonly { key: ChannelKey; label: string; icon: string; color: string; note: string }[] = [
  { key: 'company', label: 'Bóc phốt công ty', icon: '🔥', color: '#ffe5e2', note: 'Sếp, nhà máy, quán… chuyện thật ở chỗ làm' },
  { key: 'pay', label: 'Lương & phụ cấp', icon: '💸', color: '#dff6ea', note: 'Lương bao nhiêu, trả có đúng không' },
  { key: 'quit', label: 'Nghỉ việc, chuyển việc', icon: '🚪', color: '#ece6fb', note: 'Nghỉ hay ở lại?' },
  { key: 'talk', label: 'Tám chuyện', icon: '💬', color: '#e6ecff', note: 'Chuyện gì cũng nói được' },
]
/** 채널 8개 → 4개(대표 2026-12-27): 이미 저장된 예전 채널 값은 고치지 않고 합쳐진 채널로 보여 준다. */
const MERGED: Record<string, ChannelKey> = { boss: 'company', factory: 'company', cafe: 'company', love: 'talk' }
export const liveChannel = (v: string | null | undefined): ChannelKey | undefined => (v ? MERGED[v] ?? CHANNELS.find((c) => c.key === v)?.key : undefined)
/** 예전 분류(후기·팁·질문) 글은 '전체'에서 자기 이름으로 보인다. */
const LEGACY = { review: { label: 'Đánh giá', icon: '⭐', color: '#fff0d6' }, tip: { label: 'Mẹo hay', icon: '💡', color: '#dff6ea' }, question: { label: 'Hỏi đáp', icon: '❓', color: '#e6ecff' } } as const
export function channelOf(p: Pick<CommunityPost, 'category' | 'channel'>): { label: string; icon: string; color: string } {
  return CHANNELS.find((x) => x.key === p.channel) ?? LEGACY[p.category]
}
/** 앱은 예전 분류 3개로 거르므로 새 글에도 가까운 분류를 함께 적는다. */
export const categoryOf = (ch: ChannelKey): PostCategory => (ch === 'company' || ch === 'pay' ? 'review' : 'question')

/** DB community_has_phone과 같은 모양(20261226210000) — 화면은 미리 알려 주고, 막는 것은 DB다. */
export const hasPhone = (text: string): boolean => /(^|[^0-9])(\+?84|0)[ .-]?[2-9]([ .-]?[0-9]){8,9}($|[^0-9])/.test(text)

export const companyKey = (name: string): string => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
/** 'Công ty TNHH ABC' ↔ 'ABC'처럼 한쪽이 다른 쪽을 통째로 담으면 같은 회사로 모아 본다(짧은 이름은 똑같을 때만). */
export function sameCompany(a: string | undefined, b: string | undefined): boolean {
  const x = companyKey(a ?? ''), y = companyKey(b ?? '')
  if (!x || !y) return false
  if (x === y) return true
  const [s, l] = x.length < y.length ? [x, y] : [y, x]
  return s.length >= 4 && ` ${l} `.includes(` ${s} `)
}

const ANIMALS = ['Sóc', 'Mèo', 'Gấu', 'Thỏ', 'Cú', 'Vịt', 'Cáo', 'Nhím', 'Rùa', 'Hải ly']
const MOODS = ['đói bụng', 'buồn ngủ', 'tăng ca', 'mê trà sữa', 'hết pin', 'chờ lương', 'hay cười', 'thích nằm', 'dậy sớm', 'ham ăn']
export const randomNick = (rnd: () => number = Math.random): string => `${ANIMALS[Math.floor(rnd() * ANIMALS.length)]} ${MOODS[Math.floor(rnd() * MOODS.length)]}`

export function shortCount(n: number): string {
  if (n < 1000) return String(n)
  const k = n / 1000
  return (k < 10 ? k.toFixed(1).replace('.0', '').replace('.', ',') : String(Math.round(k))) + 'K'
}

/** 트렌딩 키워드: 실제 최근 글에 나온 말만(안 나온 말은 보이지 않음 — 지어내지 않는다). */
const KEYWORDS: readonly [string, readonly string[]][] = [
  ['Chậm lương', ['chậm lương', 'nợ lương', 'trả lương chậm']], ['Tăng ca', ['tăng ca', 'làm thêm giờ']], ['Ký túc xá', ['ký túc xá', 'ktx']],
  ['Thưởng Tết', ['thưởng tết', 'tháng 13']], ['Chuyển việc', ['chuyển việc', 'đổi việc']], ['Lương giờ', ['lương giờ', '/giờ', 'theo giờ']],
  ['Quản lý', ['quản lý', 'tổ trưởng', 'sếp']], ['Nghỉ việc', ['nghỉ việc', 'xin nghỉ', 'thôi việc']], ['Thử việc', ['thử việc']], ['Cơm ca', ['cơm ca', 'ăn ca', 'suất ăn']],
  ['Ca đêm', ['ca đêm']], ['Bảo hiểm', ['bảo hiểm', 'bhxh']], ['Phỏng vấn', ['phỏng vấn']], ['Lừa đảo', ['lừa đảo', 'đặt cọc']],
]
export function keywordWords(label: string): readonly string[] | undefined { return KEYWORDS.find(([l]) => l === label)?.[1] }
export function trendingKeywords(posts: CommunityPost[], now = Date.now(), max = 7): string[] {
  const recent = posts.filter((p) => now - new Date(p.createdAt).getTime() < 30 * 86_400_000).map((p) => `${p.title} ${p.body}`.toLowerCase())
  return KEYWORDS.map(([label, words]) => ({ label, n: recent.filter((t) => words.some((w) => t.includes(w))).length }))
    .filter((k) => k.n > 0).sort((a, b) => b.n - a.n).slice(0, max).map((k) => k.label)
}

export type BoardSort = 'new' | 'hot'
const heat = (p: CommunityPost) => p.likes + p.commentsCount * 2
const newest = (a: CommunityPost, b: CommunityPost) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
export function boardPosts(posts: CommunityPost[], f: { channel?: string; company?: string; search?: string; sort: BoardSort }): CommunityPost[] {
  const q = (f.search ?? '').trim()
  const words = q ? keywordWords(q) ?? [q.toLowerCase()] : []
  return posts
    .filter((p) => !f.channel || p.channel === f.channel)
    .filter((p) => !f.company || sameCompany(p.company, f.company))
    .filter((p) => !words.length || words.some((w) => `${p.title} ${p.body} ${p.company ?? ''}`.toLowerCase().includes(w)))
    .sort((a, b) => (f.sort === 'hot' ? heat(b) - heat(a) || newest(a, b) : newest(a, b)))
}

/** 이번 주 글·댓글이 많은 채널 순(글이 없는 채널은 넣지 않는다). */
export function weeklyChannels(posts: CommunityPost[], now = Date.now()): ChannelKey[] {
  const n = new Map<string, number>()
  for (const p of posts) if (p.channel && now - new Date(p.createdAt).getTime() < 7 * 86_400_000) n.set(p.channel, (n.get(p.channel) ?? 0) + 1 + p.commentsCount)
  return CHANNELS.filter((c) => n.has(c.key)).sort((a, b) => n.get(b.key)! - n.get(a.key)!).map((c) => c.key)
}

export const REVIEW_ITEMS = [['pay', 'Lương & phụ cấp'], ['hours', 'Giờ làm, tăng ca'], ['boss', 'Sếp & quản lý'], ['food', 'Cơm ca, ký túc xá'], ['mood', 'Không khí làm việc']] as const
export type ReviewItem = typeof REVIEW_ITEMS[number][0]
export const reviewScore = (r: Record<ReviewItem, number>): number => REVIEW_ITEMS.reduce((s, [k]) => s + r[k], 0) / REVIEW_ITEMS.length
export interface ReviewSummary { company: string; count: number; score: number; recommendPct: number; items: Record<ReviewItem, number> }
/** 같은 회사로 보는 이름('Công ty TNHH ABC' ↔ 'ABC')의 요약을 개수만큼 무게를 두어 하나로. 점수는 DB 요약(잠긴 평가 포함)만 쓴다. */
export function mergeSummaries(list: ReviewSummary[]): ReviewSummary | null {
  const count = list.reduce((n, s) => n + s.count, 0)
  if (!count) return null
  const avg = (f: (s: ReviewSummary) => number) => list.reduce((n, s) => n + f(s) * s.count, 0) / count
  return {
    company: list[0].company, count, score: avg((s) => s.score), recommendPct: Math.round(avg((s) => s.recommendPct)),
    items: Object.fromEntries(REVIEW_ITEMS.map(([k]) => [k, avg((s) => s.items[k])])) as Record<ReviewItem, number>,
  }
}
export const score1 = (n: number): string => n.toFixed(1).replace('.', ',')
export const companyPath = (name: string): string => `/cong-dong/cong-ty/${encodeURIComponent(name.trim())}`

/** 회사 평가 거절 이유(api/community-review · communityReviewRules)를 사용자 말로. */
export const REVIEW_ERRORS: Record<string, string> = {
  short: 'Điểm tốt và điểm chưa tốt: mỗi ô viết ít nhất 30 ký tự nhé.',
  junk: 'Hãy viết thành câu, đừng lặp chữ nhé.',
  same: 'Điểm tốt và điểm chưa tốt đang giống nhau.',
  not_about_work: 'Hãy kể thêm một chút về công ty. Ví dụ: lương có trả đúng ngày không?',
  incomplete: 'Vui lòng chọn đủ các mục đánh giá.',
  phone: 'Không đăng số điện thoại. Hãy xoá số rồi đăng lại nhé.',
  duplicate: 'Bạn đã đánh giá công ty này rồi.',
  too_many: 'Hôm nay bạn đã gửi quá nhiều lần. Mai thử lại nhé.',
  login: 'Vui lòng đăng nhập lại.',
}
/** DB가 돌려준 거절 이유를 사용자 말로. */
export function boardError(e: unknown, fallback: string): string {
  const m = e instanceof Error ? e.message : ''
  if (m.includes('community_phone_blocked')) return PHONE_MESSAGE
  if (REVIEW_ERRORS[m]) return REVIEW_ERRORS[m]
  return m && !/[a-z]+_[a-z]+|row-level|violates/.test(m) ? m : fallback
}
export const ADMIN_NAME = 'Ban quản trị Việc gần tôi'
export const PHONE_MESSAGE = 'Không đăng số điện thoại. Hãy xoá số rồi đăng lại nhé.'
