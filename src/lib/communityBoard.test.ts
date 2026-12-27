// 익명 게시판 판정 시험(대표 2026-12-26). 실행: npm test
import { boardError, boardPosts, categoryOf, channelOf, companyPath, CHANNELS, REVIEW_ERRORS, hasPhone, liveChannel, mergeSummaries, randomNick, sameCompany, shortCount, trendingKeywords, weeklyChannels, PHONE_MESSAGE } from './communityBoard.ts'
import type { CommunityPost } from './communityStorage.ts'
import { communityLines, translateLines } from './communityText.ts'
import { reviewTextProblem } from './communityReviewRules.mjs'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
const NOW = Date.parse('2026-12-26T12:00:00Z')
const post = (id: string, x: Partial<CommunityPost> = {}): CommunityPost => ({ id, category: 'question', channel: 'talk', title: 't', body: 'b', authorName: 'Sóc', photoUrls: [], likes: 0, commentsCount: 0, views: 0, createdAt: '2026-12-26T00:00:00Z', ...x })

// 전화번호: DB 규칙과 같은 사례(급여·시간·날짜는 막지 않음)
for (const t of ['gọi 0912 345 678', '0912.345.678', '+84 912 345 678', '02438251234', 'sđt:0912345678.']) assert(hasPhone(t), '번호 ' + t)
for (const t of ['Lương 8.000.000 - 10.000.000đ', 'ca 08:00 - 20:00', '26/12/2026', '30 phút, 2000 người', '1091234567890123']) assert(!hasPhone(t), '번호 아님 ' + t)

assert(sameCompany('Công ty TNHH Canon', 'canon') && sameCompany(' ABC  Vina ', 'abc vina'), '같은 회사')
assert(!sameCompany('Canon', 'Canonical') && !sameCompany('AB', 'Công ty AB') && !sameCompany('', 'A') && !sameCompany(undefined, undefined), '다른 회사')

const posts = [post('a', { likes: 5, channel: 'pay', company: 'Canon', body: 'Tăng ca nhiều', createdAt: '2026-12-20T00:00:00Z' }), post('b', { commentsCount: 9, title: 'Chậm lương' }), post('c', { category: 'tip', channel: undefined, body: 'tăng ca', createdAt: '2026-09-01T00:00:00Z' })]
assert(boardPosts(posts, { sort: 'hot' }).map((p) => p.id).join('') === 'bac' && boardPosts(posts, { sort: 'new' })[0].id === 'b', '정렬')
assert(boardPosts(posts, { sort: 'new', channel: 'pay' }).length === 1 && boardPosts(posts, { sort: 'new', company: 'Công ty Canon' }).length === 1, '채널·회사')
assert(boardPosts(posts, { sort: 'new', search: 'Tăng ca' }).map((p) => p.id).join('') === 'ac', '키워드 검색')
assert(trendingKeywords(posts, NOW).sort().join('|') === 'Chậm lương|Tăng ca' && trendingKeywords([], NOW).length === 0, '실제 글에 나온 말만')
assert(weeklyChannels(posts, NOW).join() === 'talk,pay' && weeklyChannels([], NOW).length === 0, '주간 채널(예전 분류 제외)')
assert(channelOf({ category: 'tip' }).label === 'Mẹo hay' && channelOf({ category: 'review', channel: 'company' }).icon === '🔥' && categoryOf('pay') === 'review' && categoryOf('talk') === 'question', '예전 분류 이름 유지')
assert(CHANNELS.length === 4 && ['boss', 'factory', 'cafe', 'company'].every((c) => liveChannel(c) === 'company') && liveChannel('love') === 'talk' && liveChannel('pay') === 'pay' && !liveChannel(null) && !liveChannel('x'), '채널 4개(예전 채널은 합쳐 보임)')

const sm = (company: string, count: number, n: number, recommendPct: number) => ({ company, count, score: n, recommendPct, items: { pay: n, hours: n, boss: n, food: n, mood: n } })
const top = mergeSummaries([sm('Canon', 3, 5, 100), sm('Công ty Canon', 1, 1, 0)])
assert(top?.count === 4 && top.score === 4 && top.recommendPct === 75 && top.items.pay === 4 && mergeSummaries([]) === null, '회사 점수(개수만큼 무게)')

const good = { pros: 'Lương trả đúng ngày, có xe đưa đón từ Bắc Giang.', cons: 'Tháng cao điểm tăng ca cả tuần, quản lý hay quát.' }
assert(reviewTextProblem(good) === '' && reviewTextProblem({ pros: '월급이 제날짜에 나오고 점심도 회사에서 줘요. 기숙사도 가까워요.', cons: '바쁜 달은 야근이 매일이고 쉬는 날에도 단톡방이 계속 울려요.' }) === '', '제대로 쓴 평가')
for (const [cons, why] of [['ok', 'short'], [undefined, 'short'], ['a'.repeat(40), 'junk'], ['haha '.repeat(12), 'junk'], ['asdf qwer zxcv asdf qwer zxcv asdf qwer', 'junk'], ['.'.repeat(50), 'junk'], [good.pros.toUpperCase() + '!!', 'same']] as const) {
  assert(reviewTextProblem({ ...good, cons }) === why, '의미 없는 평가 ' + cons)
  assert(boardError(new Error(why), 'x') === REVIEW_ERRORS[why], '안내 ' + why)
}
assert(shortCount(820) === '820' && shortCount(8400) === '8,4K' && shortCount(18000) === '18K' && shortCount(1000) === '1K', '숫자 줄임')
assert(randomNick(() => 0) === 'Sóc đói bụng' && companyPath('A/B') === '/cong-dong/cong-ty/A%2FB', '별명·주소')
assert(boardError(new Error('community_phone_blocked'), 'x') === PHONE_MESSAGE && boardError(new Error('new row violates row-level security'), 'x') === 'x', '거절 안내')
assert(communityLines(['A', 'Ngày lễ: 300%\n\n• Ngày lễ: 300%\n123', null]).join('|') === 'Ngày lễ: 300%', '번역할 줄')
assert(translateLines('Chào\n\n• Ngày lễ: 300%', { 'Ngày lễ: 300%': '공휴일: 300%' }) === 'Chào\n\n• 공휴일: 300%' && translateLines('Chào', undefined) === 'Chào', '번역 없는 줄은 원문')
console.log('communityBoard.test.ts: ok')
