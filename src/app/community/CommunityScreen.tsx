import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Briefcase, ChevronRight, Eye, Heart, Image as ImageIcon, MessageCircle, MessageSquare, Search, Star, UserRound, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { POST_CATEGORY_META, loadPosts, type CommunityPost } from '../../lib/communityStorage'
import { filterPosts, timeAgo, type CommunityCatFilter } from './communityView'

const PostComposer = lazy(() => import('./PostComposer')) // 글쓰기 시트는 열 때 처음 불러온다

// 분류는 기존 글 분류 그대로(전체·평가·꿀팁·질문). 시안 d8의 원형 아이콘 줄 모양만 따른다.
const CATS: { value: CommunityCatFilter; label: string; icon: typeof Star }[] = [
  { value: 'all', label: 'Tất cả', icon: Star },
  { value: 'question', label: 'Hỏi đáp', icon: MessageCircle },
  { value: 'tip', label: 'Mẹo hay', icon: Briefcase },
  { value: 'review', label: 'Đánh giá', icon: UserRound },
]

// 커뮤니티 목록 — 웹 /cong-dong과 같은 자료(lib/communityStorage.loadPosts)·같은 분류·검색·정렬(communityView.filterPosts).
export default function CommunityScreen() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [posts, setPosts] = useState<CommunityPost[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [cat, setCat] = useState<CommunityCatFilter>('all')
  const [search, setSearch] = useState('')
  const [morePopular, setMorePopular] = useState(false)
  const [composing, setComposing] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const reload = useCallback(async () => {
    setLoading(true)
    try { setPosts(await loadPosts()); setLoadError('') } catch (e) { setLoadError(e instanceof Error ? e.message : 'Không thể tải bài viết.') } finally { setLoading(false) }
  }, [])
  useEffect(() => { void reload() }, [reload])

  const shown = useMemo(() => filterPosts(posts, cat, search, 'new'), [posts, cat, search])
  const popular = useMemo(() => filterPosts(posts, cat, search, 'popular').filter((p) => p.likes > 0), [posts, cat, search])
  const write = () => { if (!user) { navigate('/dang-nhap?redirect=' + encodeURIComponent('/cong-dong')); return } setComposing(true) }

  return (
    <div className="app-page" data-testid="app-community">
      <header className="app-pagebar app-com__bar">
        <button type="button" className="app-icon-btn" aria-label="Đóng" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}><X size={24} aria-hidden /></button>
        <h1 className="app-pagebar__title">Cộng đồng</h1>
        <button type="button" className="app-icon-btn" aria-label="Tìm bài viết" aria-expanded={searchOpen} onClick={() => setSearchOpen((v) => !v)}><Search size={22} aria-hidden /></button>
      </header>
      {searchOpen && (
        <div className="app-com__top">
          <label className="app-com__search"><Search size={18} aria-hidden /><input type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm bài viết..." aria-label="Tìm bài viết" /></label>
        </div>
      )}
      <div className="app-com__cats2" role="group" aria-label="Phân loại">
        {CATS.map((c) => <button key={c.value} type="button" className={cat === c.value ? 'app-on' : ''} aria-pressed={cat === c.value} onClick={() => setCat(c.value)}><b><c.icon size={22} aria-hidden /></b>{c.label}</button>)}
      </div>
      {!loading && !loadError && popular.length > 0 && (
        <section className="app-com__hot" aria-label="Bài viết nổi bật" data-testid="app-com-hot">
          <div className="app-com__hothead"><h2>Bài viết nổi bật</h2>{popular.length > 3 && !morePopular && <button type="button" className="app-link-btn" onClick={() => setMorePopular(true)}>Xem thêm<ChevronRight size={14} aria-hidden /></button>}</div>
          {popular.slice(0, morePopular ? popular.length : 3).map((p, i) => <Link key={p.id} to={`/cong-dong/${p.id}`}><b>{i + 1}</b><strong>{p.title}</strong><small>♥ {p.likes}</small></Link>)}
        </section>
      )}
      {loading ? <p className="app-state" role="status">Đang tải bài viết…</p>
        : loadError ? <p className="app-state" role="alert">{loadError}</p>
        : shown.length === 0 ? <p className="app-state">Không tìm thấy bài viết nào.</p>
        : (
          <ul className="app-com__list">
            {shown.map((p) => {
              const meta = POST_CATEGORY_META[p.category]
              return (
                <li key={p.id}><Link className="app-com__post" to={`/cong-dong/${p.id}`} data-testid="app-com-post">
                  <span className={'app-com__badge app-com__badge--' + p.category}>{meta.label}</span>
                  <strong>{p.title}</strong>
                  <span className="app-com__snippet">{p.body}</span>
                  <small className="app-com__meta"><span>{p.authorName} · {timeAgo(p.createdAt)}</span>
                    {p.rating !== undefined && <span>★{p.rating}</span>}
                    {p.photoUrls.length > 0 && <ImageIcon size={13} aria-label="Có ảnh" />}
                    <span><Eye size={13} aria-hidden /> {p.views}</span><span><Heart size={13} aria-hidden /> {p.likes}</span><span><MessageSquare size={13} aria-hidden /> {p.commentsCount}</span></small>
                </Link></li>
              )
            })}
          </ul>
        )}
      <button type="button" className="app-com__fab" onClick={write}><MessageCircle size={18} aria-hidden />Đăng bài</button>
      {composing && user && <Suspense fallback={null}><PostComposer userId={user.id} onClose={() => setComposing(false)} onCreated={() => { void reload() }} /></Suspense>}
    </div>
  )
}
