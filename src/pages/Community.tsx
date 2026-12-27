// 커뮤니티 = 익명 직장 게시판(대표 2026-12-26 승인 시안, 블라인드 구성): 왼쪽 채널 · 가운데 글 · 오른쪽 키워드·핫한 채널·회사 리뷰.
// 휴대폰은 한 줄로, 채널 목록은 '채널' 단추(?xem=kenh)로 연다. 보이는 글·수·키워드는 모두 실제 저장된 것뿐이다(예시 글 없음).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Avatar, CompanyInput, HotChannels, PostItem, ReviewModal, WriteModal, useFollows, useLoginGate, useMask } from '../components/community/boardParts'
import { CHANNELS, boardPosts, companyPath, liveChannel, score1, trendingKeywords, weeklyChannels, type BoardSort, type ReviewSummary } from '../lib/communityBoard'
import { loadPosts, loadReviewSummaries, type CommunityPost } from '../lib/communityStorage'
import { useCommunityTranslation } from '../lib/useCommunityTranslation'

export function Community() {
  const [params, setParams] = useSearchParams()
  const channel = liveChannel(params.get('kenh')) ?? '', search = params.get('q') ?? '', view = params.get('xem') ?? ''
  const { need } = useLoginGate()
  const mask = useMask()
  const follows = useFollows()
  const [posts, setPosts] = useState<CommunityPost[]>([])
  const [companies, setCompanies] = useState<ReviewSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [sort, setSort] = useState<BoardSort>('hot')
  const [open, setOpen] = useState<'write' | 'review' | null>(null)
  const [myCompany, setMyCompany] = useState('')

  const reload = useCallback(async () => {
    try { setPosts(await loadPosts()); setLoadError('') } catch { setLoadError('Không thể tải bài viết.') } finally { setLoading(false) }
    loadReviewSummaries().then((s) => setCompanies(s.slice(0, 5))).catch(() => undefined)
  }, [])
  useEffect(() => { reload() }, [reload])

  const go = (next: Record<string, string>) => setParams(next)
  const mine = view === 'cong-ty', channels = view === 'kenh'
  const shown = useMemo(() => boardPosts(posts, { channel: mine ? '' : channel, search: mine ? '' : search, company: mine ? mask.company : '', sort }), [posts, channel, search, mine, mask.company, sort])
  const tr = useCommunityTranslation('post', useMemo(() => shown.map((p) => p.id), [shown]))
  const words = useMemo(() => trendingKeywords(posts), [posts])
  const weekly = useMemo(() => weeklyChannels(posts), [posts])
  const current = CHANNELS.find((c) => c.key === channel)
  const start = (what: 'write' | 'review') => { if (!need()) setOpen(what) }

  const trend = words.length > 0 && (
    <section className="cb-card cb-side cb-trend"><h2>📈 <span>Từ khoá nổi bật</span></h2>
      <div className="cb-words">{words.map((w) => <button key={w} type="button" className={search === w ? 'is-on' : ''} onClick={() => go(search === w ? {} : { q: w })}>{w}</button>)}</div>
    </section>
  )
  const reviewCard = (
    <section className="cb-card cb-side"><h2>Đánh giá công ty</h2>
      {companies.length === 0 && <p className="cb-hint">Chưa có đánh giá nào. Công ty bạn thì sao?</p>}
      {companies.map((c) => <Link key={c.company} className="cb-score" to={companyPath(c.company)}><b translate="no">{c.company}</b><span><i>★</i> {score1(c.score)} <small>({c.count})</small></span></Link>)}
      <button type="button" className="cb-line" onClick={() => start('review')}>Viết đánh giá</button>
    </section>
  )

  return (
    <div className="cb">
      <div className="cb-grid">
        <aside className="cb-left">
          <button type="button" className="cb-write" onClick={() => start('write')}>Viết bài</button>
          <nav className="cb-card cb-nav" aria-label="Kênh">
            <Link className={!channel && !view ? 'is-on' : ''} to="/cong-dong">🏠 <span>Tất cả bài viết</span></Link>
            <Link className={mine ? 'is-on' : ''} to="/cong-dong?xem=cong-ty">🏢 <span>Công ty tôi</span></Link>
            <h2>Kênh</h2>
            {CHANNELS.map((c) => <Link key={c.key} className={!view && channel === c.key ? 'is-on' : ''} to={`/cong-dong?kenh=${c.key}`}><Avatar {...c} /><span>{c.label}</span></Link>)}
          </nav>
        </aside>

        <main className="cb-main">
          <header className="cb-head"><h1>Cộng đồng ẩn danh</h1><button type="button" className="cb-write" onClick={() => start('write')}>Viết bài</button></header>
          {/* community-table = 운영 화면 검사(app-smoke)가 이 화면이 열렸는지 보는 이름 */}
          <div className="cb-card community-table">
            <div className="cb-chips">
              <button type="button" className={!channels && !mine && sort === 'hot' ? 'is-on' : ''} onClick={() => { setSort('hot'); if (view) go({}) }}>🔥 <span>Phổ biến</span></button>
              <button type="button" className={!channels && !mine && sort === 'new' ? 'is-on' : ''} onClick={() => { setSort('new'); if (view) go({}) }}>🕒 <span>Mới nhất</span></button>
              <button type="button" className={mine ? 'is-on' : ''} onClick={() => go({ xem: 'cong-ty' })}>🏢 <span>Công ty tôi</span></button>
              <button type="button" className={'cb-only-phone' + (channels ? ' is-on' : '')} onClick={() => go({ xem: 'kenh' })}>📚 <span>Kênh</span></button>
            </div>

            {channels ? (
              <div className="cb-channels">
                <h2>Kênh đang hot</h2><HotChannels follows={follows} max={CHANNELS.length} />
                {weekly.length > 0 && <><h2>Top tuần này</h2>{weekly.map((k, i) => { const c = CHANNELS.find((x) => x.key === k)!; return <div key={k} className="cb-row"><strong>{i + 1}</strong><Avatar {...c} /><Link to={`/cong-dong?kenh=${k}`}><b>{c.label}</b><small>{c.note}</small></Link></div> })}</>}
              </div>
            ) : <>
              {(current || (search && !mine)) && !mine && (
                <div className="cb-now">{current ? <><Avatar {...current} /><b>{current.label}</b></> : <><span>Kết quả cho</span> <b>{search}</b></>}<button type="button" onClick={() => go({})} aria-label="Bỏ lọc">×</button></div>
              )}
              {mine && (
                <form className="cb-now" onSubmit={(e) => { e.preventDefault(); mask.save(mask.nick, myCompany) }}>
                  {mask.company ? <><b translate="no">{mask.company}</b><Link className="cb-line" to={companyPath(mask.company)}>Xem đánh giá</Link><button type="button" onClick={() => { setMyCompany(''); mask.save(mask.nick, '') }} aria-label="Đổi công ty">×</button></>
                    : <><CompanyInput value={myCompany} onChange={setMyCompany} required placeholder="Bạn làm ở công ty nào?" /><button type="submit" className="cb-write">Xem</button></>}
                </form>
              )}
              {!mine && !channel && <div className="cb-only-phone">{trend}</div>}
              {loading ? <p className="cb-empty" role="status">Đang tải bài viết…</p>
                : loadError ? <p className="cb-empty" role="alert">{loadError}</p>
                : mine && !mask.company ? <p className="cb-empty">Chọn công ty để xem chuyện của đồng nghiệp. Tên công ty chỉ lưu trên máy này.</p>
                : shown.length === 0 ? <div className="cb-empty"><p>Chưa có bài nào ở đây.</p><button type="button" className="cb-write" onClick={() => start('write')}>Viết bài đầu tiên</button></div>
                : shown.map((p) => <PostItem key={p.id} post={p} tr={tr} />)}
            </>}
          </div>
          <div className="cb-only-phone">{reviewCard}</div>
        </main>

        <aside className="cb-right">
          {trend}
          <section className="cb-card cb-side"><h2>Kênh đang hot</h2><HotChannels follows={follows} /></section>
          {reviewCard}
        </aside>
      </div>
      {open === 'write' && <WriteModal channel={channel} onClose={() => setOpen(null)} onDone={reload} />}
      {open === 'review' && <ReviewModal onClose={() => setOpen(null)} onDone={reload} />}
    </div>
  )
}
