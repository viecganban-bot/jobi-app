// 익명 게시판 글 보기(대표 2026-12-26 승인 시안): 회사 · 별명만 표시, 답글 한 단계, 글쓴이 댓글에는 '작성자' 표시(DB가 정함).
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Heart, MessageCircle } from 'lucide-react'
import { TranslateNotice } from '../components/TranslateNotice'
import { Avatar, CompanyInput, Nick, useLoginGate, useMask } from '../components/community/boardParts'
import { ReportButton } from '../components/ReportButton'
import { PHONE_MESSAGE, boardError, channelOf, companyPath, hasPhone, shortCount } from '../lib/communityBoard'
import {
  addComment, getPost, incrementViews, loadComments, loadLikedCommentIds, loadLikedPostIds, toggleCommentLike, toggleLike, type CommunityPost, type PostComment,
} from '../lib/communityStorage'
import { useT } from '../lib/i18n'
import { timeAgo as sharedTimeAgo } from '../lib/timeAgo'
import { useCommunityTranslation } from '../lib/useCommunityTranslation'
const timeAgo = (iso: string) => sharedTimeAgo(iso, { dateStyle: 'long' })

const Who = ({ company, name, isAuthor }: { company?: string; name: string; isAuthor?: boolean }) => (
  <span className="cb-who"><span>{company && <span translate="no">{company} · </span>}<b><Nick name={name} /></b></span>{isAuthor && <em>Tác giả</em>}</span>
)

export function CommunityPostDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user, need } = useLoginGate()
  const mask = useMask()
  const t = useT()
  const [post, setPost] = useState<CommunityPost>()
  const [comments, setComments] = useState<PostComment[]>([])
  const [liked, setLiked] = useState(false)
  const [likedComments, setLikedComments] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [replyTo, setReplyTo] = useState<PostComment>()
  const [menu, setMenu] = useState('')
  const [body, setBody] = useState('')
  const [nick, setNick] = useState<string>()
  const [company, setCompany] = useState<string>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const userId = user?.id
  const [original, setOriginal] = useState(false)
  const trPost = useCommunityTranslation('post', useMemo(() => (id ? [id] : []), [id]))
  const trComment = useCommunityTranslation('comment', useMemo(() => comments.map((c) => c.id), [comments]))

  const reload = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const [p, c] = await Promise.all([getPost(id), loadComments(id)])
      setPost(p); setComments(c); setLoadError('')
    } catch { setLoadError('Không thể tải bài viết.') } finally { setLoading(false) }
  }, [id])
  useEffect(() => { reload() }, [reload])
  useEffect(() => { if (id) incrementViews(id) }, [id])
  useEffect(() => {
    if (!id || !userId) return
    loadLikedPostIds(userId).then((s) => setLiked(s.has(id))).catch(() => undefined)
    loadLikedCommentIds(userId).then(setLikedComments).catch(() => undefined)
  }, [id, userId])

  const like = async () => {
    if (!post || need() || !userId || busy) return
    setBusy(true)
    try {
      const now = await toggleLike(post.id, userId, liked)
      setLiked(now)
      setPost((p) => p && { ...p, likes: Math.max(0, p.likes + (now ? 1 : -1)) })
    } catch { /* 다음에 열 때 다시 맞춰진다 */ } finally { setBusy(false) }
  }
  const likeComment = async (c: PostComment) => {
    if (need() || !userId || busy) return
    setBusy(true)
    try {
      const now = await toggleCommentLike(c.id, userId, likedComments.has(c.id))
      setLikedComments((s) => { const n = new Set(s); if (now) n.add(c.id); else n.delete(c.id); return n })
      setComments((cs) => cs.map((x) => (x.id === c.id ? { ...x, likes: Math.max(0, (x.likes ?? 0) + (now ? 1 : -1)) } : x)))
    } catch { /* 위와 같음 */ } finally { setBusy(false) }
  }
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!post || need() || !userId || saving) return
    const n = (nick ?? mask.nick).trim(), co = (company ?? mask.company).trim()
    if (!body.trim()) { setError('Vui lòng nhập nội dung bình luận.'); return }
    if (!n) { setError('Vui lòng nhập biệt danh.'); return }
    if ([body, n, co].some(hasPhone)) { setError(PHONE_MESSAGE); return }
    setSaving(true)
    try {
      const c = await addComment(post.id, body.trim(), userId, n, { company: co || undefined, parentId: replyTo?.id })
      setComments((cs) => [...cs, c])
      setPost((p) => p && { ...p, commentsCount: p.commentsCount + 1 })
      mask.save(n, co); setBody(''); setReplyTo(undefined); setError('')
    } catch (err) { setError(boardError(err, 'Không thể đăng bình luận.')) } finally { setSaving(false) }
  }

  if (loading) return <div className="cb"><p className="cb-card cb-empty" role="status">Đang tải…</p></div>
  if (loadError || !post) return (
    <div className="cb"><div className="cb-card cb-empty"><h1>Không tìm thấy bài viết</h1><p>{loadError || 'Bài viết này đã bị xoá hoặc không tồn tại.'}</p><Link to="/cong-dong" className="cb-line">Quay lại cộng đồng</Link></div></div>
  )
  const ch = channelOf(post)
  const comment = (c: PostComment, reply = false) => (
    <div key={c.id} className={reply ? 'cb-reply' : 'cb-comment'}>
      <div className="cb-comment__top"><Who company={c.company} name={c.authorName} isAuthor={c.isAuthor} /><small>{timeAgo(c.createdAt)}</small></div>
      <p translate="no">{original ? c.body : trComment(c.id, c.body)}</p>
      <div className="cb-nums">
        <button type="button" className={likedComments.has(c.id) ? 'is-on' : ''} aria-pressed={likedComments.has(c.id)} aria-label="Thích" onClick={() => likeComment(c)}><Heart size={16} aria-hidden />{c.likes ?? 0}</button>
        <button type="button" onClick={() => { if (!need()) setReplyTo(c) }}>Trả lời</button>
        {menu === c.id ? <ReportButton targetType="community_post" targetId={`comment:${c.id}`} snapshot={{ title: c.body.slice(0, 120), author: c.authorName, url: `/cong-dong/${post.id}` }} />
          : <button type="button" className="cb-more" aria-label="Thêm" onClick={() => setMenu(c.id)}>⋯</button>}
      </div>
    </div>
  )
  const roots = comments.filter((c) => !c.parentId || !comments.some((x) => x.id === c.parentId))

  return (
    <div className="cb cb--read">
      <div className="cb-bar"><button type="button" aria-label="Quay lại cộng đồng" onClick={() => navigate('/cong-dong')}>‹</button><Link to={post.channel ? `/cong-dong?kenh=${post.channel}` : '/cong-dong'}>{ch.label}</Link></div>
      <article className="cb-card cb-read">
        <header className="cb-post__head"><Avatar {...ch} /><div><Who company={post.company} name={post.authorName} /><small><span>{timeAgo(post.createdAt)}</span> · <span>{`${shortCount(post.views)} lượt xem`}</span></small></div></header>
        <TranslateNotice original={original} onToggle={() => setOriginal((v) => !v)} />
        <h1 translate="no">{original ? post.title : trPost(post.id, post.title)}</h1>
        <div className="cb-read__body" translate="no">{original ? post.body : trPost(post.id, post.body)}</div>
        {post.photoUrls.length > 0 && <div className="cb-read__photos">{post.photoUrls.map((u) => <img key={u} src={u} alt="" loading="lazy" />)}</div>}
        {post.company && <Link className="cb-tocompany" to={companyPath(post.company)}><b translate="no">{post.company}</b><span>Đánh giá và việc đang tuyển ›</span></Link>}
        <div className="cb-nums">
          <button type="button" className={liked ? 'is-on' : ''} aria-pressed={liked} aria-label="Thích" onClick={like}><Heart size={20} aria-hidden />{shortCount(post.likes)}</button>
          <span aria-label="Bình luận"><MessageCircle size={20} aria-hidden />{shortCount(post.commentsCount)}</span>
          <span className="cb-nums__end"><ReportButton targetType="community_post" targetId={post.id} snapshot={{ title: post.title, author: post.authorName, url: `/cong-dong/${post.id}` }} /></span>
        </div>
      </article>
      <section className="cb-card cb-comments">
        <h2><span>Bình luận</span> {comments.length}</h2>
        {roots.length === 0 && <p className="cb-empty">Chưa có bình luận. Hãy là người đầu tiên!</p>}
        {roots.map((c) => <div key={c.id}>{comment(c)}{comments.filter((r) => r.parentId === c.id).map((r) => comment(r, true))}</div>)}
        {user ? (
          <form className="cb-form cb-say" onSubmit={send}>
            {replyTo && <div className="cb-replyto"><span>Trả lời</span> <b translate="no">{replyTo.authorName}</b><button type="button" aria-label="Bỏ trả lời" onClick={() => setReplyTo(undefined)}>×</button></div>}
            <textarea className="cb-input" rows={2} value={body} placeholder={t('Viết bình luận ẩn danh')} aria-label={t('Viết bình luận ẩn danh')} onChange={(e) => setBody(e.target.value)} />
            <div className="cb-two">
              <label><span>Biệt danh</span><input className="cb-input" value={nick ?? mask.nick} maxLength={40} onChange={(e) => setNick(e.target.value)} /></label>
              <label><span>Công ty (không bắt buộc)</span><CompanyInput value={company ?? mask.company} onChange={setCompany} /></label>
            </div>
            {error && <p className="cb-error" role="alert">{error}</p>}
            <button type="submit" className="cb-write" disabled={saving}>{saving ? 'Đang đăng…' : 'Đăng bình luận'}</button>
          </form>
        ) : <button type="button" className="cb-asklogin" onClick={() => need()}>Đăng nhập để bình luận ẩn danh</button>}
      </section>
    </div>
  )
}
