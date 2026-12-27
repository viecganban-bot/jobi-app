// 커뮤니티 화면 공통: 상대 시간·목록 거르기/정렬(순수 함수, 시험 대상). 글·댓글 자료 모양은 웹과 같은 lib/communityStorage.
import type { CommunityPost, PostCategory } from '../../lib/communityStorage'
import { timeAgo as sharedTimeAgo } from '../../lib/timeAgo'

export type CommunityCatFilter = PostCategory | 'all'
export type CommunitySort = 'new' | 'popular'

// 상대 시간은 공용 src/lib/timeAgo.ts 한 곳(#1171). 앱 화면 호출 모양(timeAgo(iso, now))은 그대로.
export function timeAgo(iso: string, now = Date.now()): string {
  return sharedTimeAgo(iso, { now })
}

/** 웹 커뮤니티 목록과 같은 기준: 분류 → 제목·본문·작성자 검색 → 최신순 또는 좋아요순. */
export function filterPosts(posts: CommunityPost[], cat: CommunityCatFilter, search: string, sort: CommunitySort): CommunityPost[] {
  const q = search.trim().toLowerCase()
  return posts
    .filter((p) => cat === 'all' || p.category === cat)
    .filter((p) => !q || p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q) || p.authorName.toLowerCase().includes(q))
    .sort((a, b) => (sort === 'popular' ? b.likes - a.likes : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()))
}
