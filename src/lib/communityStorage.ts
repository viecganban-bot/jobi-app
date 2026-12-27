import { REVIEW_ITEMS, liveChannel, reviewScore, type ReviewSummary } from './communityBoard'
import { supabase } from './supabase'

export type PostCategory = 'review' | 'tip' | 'question'
/** 익명 게시판 채널(communityBoard.CHANNELS). 예전 글·앱에서 쓴 글은 비어 있다. */
export type ChannelKey = 'company' | 'pay' | 'quit' | 'talk'

export const POST_CATEGORY_META: Record<
  PostCategory,
  { label: string; icon: string; colorClass: string }
> = {
  review: { label: 'Đánh giá', icon: '⭐', colorClass: 'post-cat--review' },
  tip: { label: 'Mẹo hay', icon: '💡', colorClass: 'post-cat--tip' },
  question: { label: 'Hỏi đáp', icon: '❓', colorClass: 'post-cat--question' },
}

export interface PostComment {
  id: string
  body: string
  authorName: string
  createdAt: string
  company?: string
  parentId?: string
  /** 글쓴이 본인의 댓글 — DB가 정한다 */
  isAuthor?: boolean
  likes?: number
}

export interface CommunityPost {
  id: string
  category: PostCategory
  channel?: ChannelKey
  title: string
  body: string
  authorName: string
  jobCategory?: string
  company?: string
  rating?: number
  photoUrls: string[]
  likes: number
  commentsCount: number
  views: number
  createdAt: string
}

const PHOTO_BUCKET = 'community-photos'
const PHOTO_MAX_BYTES = 8 * 1024 * 1024
const PHOTO_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

interface PostRow {
  id: string
  author_name: string
  category: PostCategory
  channel: string | null
  title: string
  body: string
  job_category: string | null
  company: string | null
  rating: number | null
  photo_paths: string[]
  likes_count: number
  comments_count: number
  views_count: number
  created_at: string
}

interface CommentRow {
  id: string
  body: string
  author_name: string
  created_at: string
  company: string | null
  parent_id: string | null
  is_author: boolean
  likes_count: number
}

// 익명 게시판(대표 2026-12-26): 계정 번호(author_id)는 DB가 아무에게도 내려보내지 않으므로 칸을 골라 읽는다('*' 금지).
const POST_COLS = 'id,author_name,category,channel,title,body,job_category,company,rating,photo_paths,likes_count,comments_count,views_count,created_at'
const COMMENT_COLS = 'id,body,author_name,created_at,company,parent_id,is_author,likes_count'
const fromComment = (c: CommentRow): PostComment => ({
  id: c.id, body: c.body, authorName: c.author_name, createdAt: c.created_at,
  company: c.company ?? undefined, parentId: c.parent_id ?? undefined, isAuthor: c.is_author, likes: c.likes_count,
})

function photoUrl(path: string): string {
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl
}

function fromRow(row: PostRow): CommunityPost {
  return {
    id: row.id,
    category: row.category,
    channel: liveChannel(row.channel),
    title: row.title,
    body: row.body,
    authorName: row.author_name,
    jobCategory: row.job_category ?? undefined,
    company: row.company ?? undefined,
    rating: row.rating ?? undefined,
    photoUrls: (row.photo_paths ?? []).map(photoUrl),
    likes: row.likes_count,
    commentsCount: row.comments_count,
    views: row.views_count,
    createdAt: row.created_at,
  }
}

export async function loadPosts(): Promise<CommunityPost[]> {
  const { data, error } = await supabase
    .from('community_posts')
    .select(POST_COLS)
    .order('created_at', { ascending: false })
    .returns<PostRow[]>()
  if (error) throw new Error(error.message)
  return (data ?? []).map(fromRow)
}

export async function getPost(id: string): Promise<CommunityPost | undefined> {
  const { data, error } = await supabase
    .from('community_posts')
    .select(POST_COLS)
    .eq('id', id)
    .maybeSingle<PostRow>()
  if (error) throw new Error(error.message)
  return data ? fromRow(data) : undefined
}

export async function loadComments(postId: string): Promise<PostComment[]> {
  const { data, error } = await supabase
    .from('community_comments')
    .select(COMMENT_COLS)
    .eq('post_id', postId)
    .order('created_at', { ascending: true })
    .returns<CommentRow[]>()
  if (error) throw new Error(error.message)
  return (data ?? []).map(fromComment)
}

async function uploadPostPhotos(mediaId: string, files: File[]): Promise<string[]> {
  const paths: string[] = []
  for (const [index, file] of files.entries()) {
    const extension = PHOTO_EXTENSIONS[file.type]
    if (!extension) throw new Error(`Định dạng ảnh không hỗ trợ: ${file.type}`)
    if (file.size > PHOTO_MAX_BYTES) throw new Error('Mỗi ảnh tối đa 8MB.')
    const path = `a/${mediaId}/${index}.${extension}` // 계정 번호를 넣지 않는다 — 사진 주소로 같은 사람의 글이 이어지지 않게
    const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, file, {
      contentType: file.type,
      cacheControl: '31536000', // 경로가 글(mediaId)마다 새로 생겨 올린 파일은 바뀌지 않음 — 오래 캐시
    })
    if (error) throw new Error(error.message)
    paths.push(path)
  }
  return paths
}

export async function addPost(
  draft: {
    category: PostCategory
    channel?: ChannelKey
    title: string
    body: string
    authorName: string
    jobCategory?: string
    company?: string
    rating?: number
  },
  authorId: string,
  photoFiles: File[],
): Promise<CommunityPost> {
  const mediaId = crypto.randomUUID()
  const photoPaths = photoFiles.length ? await uploadPostPhotos(mediaId, photoFiles) : []

  const { data, error } = await supabase
    .from('community_posts')
    .insert({
      author_id: authorId,
      author_name: draft.authorName,
      category: draft.category,
      channel: draft.channel ?? null,
      title: draft.title,
      body: draft.body,
      job_category: draft.jobCategory ?? null,
      company: draft.company ?? null,
      rating: draft.rating ?? null,
      photo_paths: photoPaths,
    })
    .select(POST_COLS)
    .single<PostRow>()

  if (error) throw new Error(error.message)
  return fromRow(data)
}

export async function addComment(
  postId: string,
  body: string,
  authorId: string,
  authorName: string,
  extra: { company?: string; parentId?: string } = {},
): Promise<PostComment> {
  const { data, error } = await supabase
    .from('community_comments')
    .insert({ post_id: postId, author_id: authorId, author_name: authorName, body, company: extra.company ?? null, parent_id: extra.parentId ?? null })
    .select(COMMENT_COLS)
    .single<CommentRow>()
  if (error) throw new Error(error.message)
  return fromComment(data)
}

export async function loadLikedPostIds(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('community_likes')
    .select('post_id')
    .eq('user_id', userId)
    .returns<{ post_id: string }[]>()
  if (error) throw new Error(error.message)
  return new Set((data ?? []).map((r) => r.post_id))
}

export async function incrementViews(postId: string): Promise<void> {
  await supabase.rpc('community_increment_views', { p_post_id: postId })
}

export async function toggleLike(postId: string, userId: string, currentlyLiked: boolean): Promise<boolean> {
  if (currentlyLiked) {
    const { error } = await supabase
      .from('community_likes')
      .delete()
      .eq('post_id', postId)
      .eq('user_id', userId)
    if (error) throw new Error(error.message)
    return false
  }
  const { error } = await supabase
    .from('community_likes')
    .insert({ post_id: postId, user_id: userId })
  if (error) throw new Error(error.message)
  return true
}

/** 켜고 끄는 한 줄(댓글 좋아요·채널 팔로우) — 본인 줄만 쓴다. 돌려주는 값 = 지금 켜져 있는지. */
async function toggleOwn(table: string, row: Record<string, string>, on: boolean): Promise<boolean> {
  const { error } = on ? await supabase.from(table).delete().match(row) : await supabase.from(table).insert(row)
  if (error) throw new Error(error.message)
  return !on
}
export const toggleCommentLike = (commentId: string, userId: string, liked: boolean) =>
  toggleOwn('community_comment_likes', { comment_id: commentId, user_id: userId }, liked)
export const toggleFollow = (channel: string, userId: string, following: boolean) =>
  toggleOwn('community_channel_follows', { channel, user_id: userId }, following)

export async function loadLikedCommentIds(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from('community_comment_likes').select('comment_id').eq('user_id', userId).returns<{ comment_id: string }[]>()
  if (error) throw new Error(error.message)
  return new Set((data ?? []).map((r) => r.comment_id))
}

export async function loadFollowerCounts(): Promise<Record<string, number>> {
  const { data, error } = await supabase.from('community_channels').select('channel,followers_count').returns<{ channel: string; followers_count: number }[]>()
  if (error) throw new Error(error.message)
  return Object.fromEntries((data ?? []).map((r) => [r.channel, r.followers_count]))
}

export async function loadFollowed(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from('community_channel_follows').select('channel').eq('user_id', userId).returns<{ channel: string }[]>()
  if (error) throw new Error(error.message)
  return new Set((data ?? []).map((r) => r.channel))
}

export interface CompanyReview {
  id: string
  company: string
  recommend: boolean
  pay: number
  hours: number
  boss: number
  food: number
  mood: number
  headline: string
  /** 예전 평가에는 없다 */
  pros?: string
  cons?: string
  leaveReason?: string
  jobRole?: string
  stillWorking: boolean
  createdAt: string
}

type ReviewRow = Omit<CompanyReview, 'pros' | 'cons' | 'leaveReason' | 'jobRole' | 'stillWorking' | 'createdAt'>
  & { pros: string | null; cons: string | null; leave_reason: string | null; job_role: string | null; still_working: boolean; created_at: string }
/** 볼 수 있는 평가만 온다: 자기 회사 평가를 안 쓴 사람에게는 DB가 회사마다 맨 위 하나만 내려보낸다(20261227090000). */
export async function loadCompanyReviews(): Promise<CompanyReview[]> {
  const { data, error } = await supabase.from('community_company_reviews')
    .select('id,company,recommend,pay,hours,boss,food,mood,headline,pros,cons,leave_reason,job_role,still_working,created_at')
    .order('created_at', { ascending: false })
    .returns<ReviewRow[]>()
  if (error) throw new Error(error.message)
  return (data ?? []).map(({ pros, cons, leave_reason, job_role, still_working, created_at, ...r }) => ({
    ...r, pros: pros ?? undefined, cons: cons ?? undefined, leaveReason: leave_reason ?? undefined, jobRole: job_role ?? undefined, stillWorking: still_working, createdAt: created_at,
  }))
}

/** 회사별 점수·개수(잠긴 평가까지 센 값, 글은 없음) — 평가 많은 순 */
export async function loadReviewSummaries(): Promise<ReviewSummary[]> {
  const { data, error } = await supabase.rpc('community_review_summary')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Record<string, string | number>[]).map((r) => {
    const items = Object.fromEntries(REVIEW_ITEMS.map(([k]) => [k, Number(r[k])])) as ReviewSummary['items']
    return { company: String(r.company), count: Number(r.review_count), recommendPct: Math.round(Number(r.recommend_pct)), items, score: reviewScore(items) }
  }).sort((a, b) => b.count - a.count)
}

/** ok = 모두 열림 · pending = 쓴 평가를 확인하는 중 · none = 아직 안 씀 */
export type ReviewState = 'ok' | 'pending' | 'none'
export async function loadReviewState(): Promise<ReviewState> {
  const { data, error } = await supabase.rpc('community_review_state')
  if (error) throw new Error(error.message)
  return data === 'ok' || data === 'pending' ? data : 'none'
}

/** 평가는 서버(api/community-review)가 확인한 뒤 저장한다. 거절이면 이유 이름(REVIEW_ERRORS)을 던진다. */
async function reviewApi(body: object): Promise<ReviewState> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/community-review', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` }, body: JSON.stringify(body),
  })
  const out = (await res.json().catch(() => ({}))) as { state?: string; error?: string }
  if (!res.ok) throw new Error(out.error ?? 'server')
  return out.state === 'ok' || out.state === 'pending' ? out.state : 'none'
}
export const sendCompanyReview = (draft: Omit<CompanyReview, 'id' | 'createdAt'>) => reviewApi(draft)
export const recheckCompanyReview = () => reviewApi({ recheck: true })
