// 회사 화면(대표 2026-12-26 승인 시안): 추천 비율 · 별점 · 항목별 점수 · 평가 · 그 회사 이야기 · 지금 뽑는 공고.
// 평가 글은 맨 위 하나만 보이고, 자기 회사 평가를 쓰면 모든 회사 평가가 열린다(대표 2026-12-27). 잠긴 글은 DB가 아예 보내지 않는다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Avatar, PostItem, ReviewModal, Stars, useLoginGate } from '../components/community/boardParts'
import { ReportButton } from '../components/ReportButton'
import { useJobs } from '../context/JobsContext'
import { REVIEW_ITEMS, boardPosts, companyPath, mergeSummaries, reviewScore, sameCompany, score1, type ReviewSummary } from '../lib/communityBoard'
import { loadCompanyReviews, loadPosts, loadReviewState, loadReviewSummaries, recheckCompanyReview, type CommunityPost, type CompanyReview, type ReviewState } from '../lib/communityStorage'
import { useCommunityTranslation } from '../lib/useCommunityTranslation'

export function CommunityCompany() {
  const { name = '' } = useParams<{ name: string }>()
  const navigate = useNavigate()
  const { user, need } = useLoginGate()
  const { jobs } = useJobs()
  const [all, setAll] = useState<CompanyReview[]>([])
  const [sums, setSums] = useState<ReviewSummary[]>([])
  const [mine, setMine] = useState<ReviewState>('none')
  const [posts, setPosts] = useState<CommunityPost[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<'this' | 'mine' | null>(null)
  const [menu, setMenu] = useState('')
  const reload = useCallback(async () => {
    try { const [r, s, p, m] = await Promise.all([loadCompanyReviews(), loadReviewSummaries(), loadPosts(), loadReviewState()]); setAll(r); setSums(s); setPosts(p); setMine(m); setFailed(false) } catch { setFailed(true) } finally { setLoading(false) }
  }, [])
  useEffect(() => { reload() }, [reload, user])
  // 확인이 밀린 평가(AI가 잠깐 안 됐을 때)는 이 화면을 다시 열 때 한 번 더 확인한다
  const asked = useRef(false)
  useEffect(() => { if (mine === 'pending' && !asked.current) { asked.current = true; recheckCompanyReview().then((s) => { if (s === 'ok') reload() }).catch(() => undefined) } }, [mine, reload])
  const sum = useMemo(() => mergeSummaries(sums.filter((s) => sameCompany(s.company, name))), [sums, name])
  const unlocked = mine === 'ok'
  const reviews = useMemo(() => all.filter((r) => sameCompany(r.company, name)).slice(0, unlocked ? undefined : 1), [all, name, unlocked])
  const hiddenCount = unlocked || !sum ? 0 : sum.count - reviews.length
  const talk = useMemo(() => boardPosts(posts, { company: name, sort: 'new' }).slice(0, 5), [posts, name])
  const trPost = useCommunityTranslation('post', useMemo(() => talk.map((p) => p.id), [talk]))
  const tr = useCommunityTranslation('review', useMemo(() => reviews.map((r) => r.id), [reviews]))
  const hiring = useMemo(() => jobs.filter((j) => sameCompany(j.company, name)), [jobs, name])
  const write = (what: 'this' | 'mine') => { if (!need()) setOpen(what) }

  return (
    <div className="cb cb--read">
      <div className="cb-bar"><button type="button" aria-label="Quay lại cộng đồng" onClick={() => navigate('/cong-dong')}>‹</button><span>Đánh giá công ty</span></div>
      <section className="cb-card cb-company">
        <div className="cb-row"><Avatar icon="🏢" color="#e4eef6" /><div><h1 translate="no">{name}</h1><small>{sum ? <><i>★</i> {score1(sum.score)} · <span>{`${sum.count} đánh giá`}</span></> : loading ? 'Đang tải…' : 'Chưa có đánh giá'}</small></div><button type="button" className="cb-follow" onClick={() => write('this')}>Viết đánh giá</button></div>
        {failed && <p className="cb-error" role="alert">Không thể tải đánh giá.</p>}
        {sum && <>
          <div className="cb-ask">Bạn có giới thiệu công ty này cho bạn bè không?</div>
          <div className="cb-votes"><span className="is-yes is-on">👍 {sum.recommendPct}%</span><span className="is-no is-on">👎 {100 - sum.recommendPct}%</span></div>
          <div className="cb-total"><b>{score1(sum.score)}</b> <Stars n={sum.score} /></div>
          <dl className="cb-items">{REVIEW_ITEMS.map(([k, label]) => <div key={k}><dd>{score1(sum.items[k])}</dd><i aria-hidden>★</i><dt>{label}</dt></div>)}</dl>
        </>}
      </section>
      {hiring.length > 0 && (
        <section className="cb-card cb-hiring"><h2>Việc công ty đang tuyển</h2>
          {hiring.slice(0, 5).map((j) => <Link key={j.id} to={`/viec-lam/${j.id}`}><b translate="no">{j.title}</b><span>Xem ›</span></Link>)}
        </section>
      )}
      {reviews.length > 0 && (
        <section className="cb-card"><h2 className="cb-h2"><span>Người đi làm nói gì</span> {sum?.count}</h2>
          {unlocked && <p className="cb-unlocked">🔓 <span>Cảm ơn bạn đã đánh giá. Tất cả đã được mở.</span></p>}
          {reviews.map((r) => (
            <div key={r.id} className="cb-review">
              <div><b>{score1(reviewScore(r))}</b> <Stars n={reviewScore(r)} /></div>
              <p translate="no">“{tr(r.id, r.headline)}”</p>
              <small><span>{r.stillWorking ? 'Đang làm' : 'Đã nghỉ'}</span>{r.jobRole && <> · <span translate="no">{tr(r.id, r.jobRole)}</span></>}</small>
              {([['👍', 'Điểm tốt', r.pros], ['👎', 'Điểm chưa tốt', r.cons], ['🚪', 'Lý do nghỉ', r.leaveReason]] as const).map(([icon, label, text]) => text && <div key={label} className="cb-said"><b>{icon} <span>{label}</span></b><span translate="no">{tr(r.id, text)}</span></div>)}
              {menu === r.id ? <ReportButton targetType="community_post" targetId={`review:${r.id}`} snapshot={{ title: r.headline, company: r.company, url: companyPath(r.company) }} />
                : <button type="button" className="cb-more" aria-label="Thêm" onClick={() => setMenu(r.id)}>⋯</button>}
            </div>
          ))}
          {hiddenCount > 0 && (
            <div className="cb-lock">
              <div className="cb-lock__blur" aria-hidden>{[24, 62, 30, 92, 78, 85, 24, 48, 88, 70].map((w, i) => <i key={i} style={{ width: `${w}%` }} />)}</div>
              <div className="cb-lock__box">
                <em aria-hidden>🔒</em>
                <b>{`Còn ${hiddenCount} đánh giá nữa`}</b>
                {mine === 'pending' ? <p>Đánh giá của bạn đang được kiểm tra. Xong là mở hết.</p> : <>
                  <p>Viết một đánh giá về công ty bạn để mở đánh giá của mọi công ty.</p>
                  <button type="button" className="cb-write" onClick={() => write('mine')}>Viết đánh giá và xem hết</button>
                  <small>Ẩn danh · chỉ 1 phút</small>
                </>}
              </div>
            </div>
          )}
        </section>
      )}
      {talk.length > 0 && <section className="cb-card"><h2 className="cb-h2">Chuyện ở công ty này</h2>{talk.map((p) => <PostItem key={p.id} post={p} tr={trPost} />)}</section>}
      {!loading && !failed && !sum && <div className="cb-card cb-empty"><p>Chưa ai đánh giá công ty này. Bạn mở hàng nhé?</p><button type="button" className="cb-write" onClick={() => write('this')}>Viết đánh giá</button></div>}
      {open && <ReviewModal company={open === 'this' ? name : ''} onClose={() => setOpen(null)} onDone={reload} />}
    </div>
  )
}
