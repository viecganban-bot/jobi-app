// 익명 게시판(대표 2026-12-26, 블라인드 구성) 화면 조각 — 목록·글 보기·회사 화면이 같이 쓴다. 판정은 lib/communityBoard.ts.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Eye, Heart, MessageCircle } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useJobs } from '../../context/JobsContext'
import {
  ADMIN_NAME, CHANNELS, PHONE_MESSAGE, REVIEW_ERRORS, REVIEW_ITEMS, boardError, categoryOf, channelOf, companyKey, companyPath, hasPhone, randomNick, shortCount, type ReviewItem,
} from '../../lib/communityBoard'
import {
  addPost, loadFollowed, loadFollowerCounts, sendCompanyReview, toggleFollow, type ChannelKey, type CommunityPost,
} from '../../lib/communityStorage'
import { REVIEW_MAX, REVIEW_MIN, reviewTextProblem } from '../../lib/communityReviewRules.mjs'
import { useT } from '../../lib/i18n'
import { kvLocal } from '../../lib/kvStore'
import type { CommunityTr } from '../../lib/useCommunityTranslation'
import '../../pages/community.css'

const NICK = 'vgb:cd-nick', COMPANY = 'vgb:cd-company'
const read = (k: string) => { try { return kvLocal.get(k) ?? '' } catch { return '' } }
const write = (k: string, v: string) => { try { if (v) kvLocal.set(k, v); else kvLocal.remove(k) } catch { /* 저장 못 해도 글쓰기는 된다 */ } }
/** 별명·우리 회사는 이 기기에만 기억한다(서버 계정에 붙이지 않음). */
export function useMask() {
  const [nick, setNick] = useState('')
  const [company, setCompany] = useState('')
  useEffect(() => { setNick(read(NICK) || randomNick()); setCompany(read(COMPANY)) }, [])
  const save = useCallback((n: string, c: string) => { write(NICK, n.trim()); write(COMPANY, c.trim()); setNick(n); setCompany(c.trim()) }, [])
  return { nick, company, save }
}

export function useLoginGate() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const need = useCallback(() => {
    if (user) return false
    navigate(`/dang-nhap?redirect=${encodeURIComponent(pathname + search)}`)
    return true
  }, [user, navigate, pathname, search])
  return { user, need }
}

export const Avatar = ({ icon, color }: { icon: string; color: string }) => <span className="cb-av" style={{ background: color }} aria-hidden>{icon}</span>
export const Stars = ({ n }: { n: number }) => <span className="cb-stars" aria-label={`${n}/5 sao`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= Math.round(n) ? 'is-on' : ''}>★</i>)}</span>

/** 글쓴이 별명 — 운영자 이름만 화면 말로 바뀐다. */
export const Nick = ({ name }: { name: string }) => <span translate={name === ADMIN_NAME ? undefined : 'no'}>{name}</span>

export function PostItem({ post, tr }: { post: CommunityPost; tr: CommunityTr }) {
  const ch = channelOf(post)
  return (
    <article className="cb-post">
      <header className="cb-post__head">
        <Avatar {...ch} />
        <div><b>{ch.label}</b><small>{post.company ? <Link className="cb-post__co" translate="no" to={companyPath(post.company)}>{post.company}</Link> : <Nick name={post.authorName} />}</small></div>
      </header>
      <h3 className="cb-post__title" translate="no"><Link to={`/cong-dong/${post.id}`}>{tr(post.id, post.title)}</Link></h3>
      <p className="cb-post__text" translate="no">{tr(post.id, post.body)}</p>
      <div className="cb-nums">
        <span aria-label="Thích"><Heart size={18} aria-hidden />{shortCount(post.likes)}</span>
        <span aria-label="Bình luận"><MessageCircle size={18} aria-hidden />{shortCount(post.commentsCount)}</span>
        <span aria-label="Lượt xem"><Eye size={18} aria-hidden />{shortCount(post.views)}</span>
      </div>
    </article>
  )
}

/** 팔로우 상태 한 곳(목록·오른쪽 칸·채널 화면이 같은 값을 쓴다). */
export function useFollows() {
  const { user, need } = useLoginGate()
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [mine, setMine] = useState<Set<string>>(new Set())
  const busy = useRef(false)
  useEffect(() => { loadFollowerCounts().then(setCounts).catch(() => undefined) }, [])
  useEffect(() => { if (user) loadFollowed(user.id).then(setMine).catch(() => undefined); else setMine(new Set()) }, [user])
  const toggle = async (ch: ChannelKey) => {
    if (need() || !user || busy.current) return
    busy.current = true
    try {
      const on = await toggleFollow(ch, user.id, mine.has(ch))
      setMine((s) => { const n = new Set(s); if (on) n.add(ch); else n.delete(ch); return n })
      setCounts((c) => ({ ...c, [ch]: Math.max(0, (c[ch] ?? 0) + (on ? 1 : -1)) }))
    } catch { /* 다음에 열 때 다시 맞춰진다 */ } finally { busy.current = false }
  }
  return { counts, mine, toggle }
}
export type Follows = ReturnType<typeof useFollows>

export function HotChannels({ follows, max = 3 }: { follows: Follows; max?: number }) {
  const hot = [...CHANNELS].sort((a, b) => (follows.counts[b.key] ?? 0) - (follows.counts[a.key] ?? 0)).slice(0, max)
  return <>{hot.map((c) => {
    const on = follows.mine.has(c.key), n = follows.counts[c.key] ?? 0
    return (
      <div key={c.key} className="cb-row">
        <Avatar {...c} />
        <Link to={`/cong-dong?kenh=${c.key}`}><b>{c.label}</b><small>{n > 0 ? `${shortCount(n)} người theo dõi` : c.note}</small></Link>
        <button type="button" className={'cb-follow' + (on ? ' is-on' : '')} aria-pressed={on} onClick={() => follows.toggle(c.key)}>{on ? 'Đang theo dõi' : 'Theo dõi'}</button>
      </div>
    )
  })}</>
}

/** 회사 이름 적기: 우리 공고에 있는 회사 이름을 골라 쓸 수 있다(없는 이름도 적을 수 있음). */
export function CompanyInput({ value, onChange, required, placeholder = 'VD: Highlands Coffee' }: { value: string; onChange: (v: string) => void; required?: boolean; placeholder?: string }) {
  const { jobs } = useJobs()
  const names = useMemo(() => {
    const m = new Map<string, string>()
    for (const j of jobs) if (j.company?.trim()) m.set(companyKey(j.company), j.company.trim())
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'vi'))
  }, [jobs])
  return <>
    <input className="cb-input" list="cb-companies" value={value} required={required} maxLength={80} placeholder={placeholder} aria-label="Tên công ty" onChange={(e) => onChange(e.target.value)} />
    <datalist id="cb-companies" translate="no">{names.map((n) => <option key={n} value={n} />)}</datalist>
  </>
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="cb-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cb-modal__box">
        <header><h2>{title}</h2><button type="button" onClick={onClose} aria-label="Đóng">×</button></header>
        {children}
      </div>
    </div>
  )
}

const MAX_PHOTOS = 4, MAX_BYTES = 8 * 1024 * 1024, PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export function WriteModal({ channel, onClose, onDone }: { channel?: string; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth()
  const t = useT()
  const mask = useMask()
  const [cat, setCat] = useState<ChannelKey>(CHANNELS.find((c) => c.key === channel)?.key ?? 'company')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [nick, setNick] = useState<string>()
  const [company, setCompany] = useState<string>()
  const [photos, setPhotos] = useState<File[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const shownNick = nick ?? mask.nick, shownCompany = company ?? mask.company

  const pick = (files: File[]) => {
    if (photos.length + files.length > MAX_PHOTOS) { setError('Chỉ được tối đa 4 ảnh.'); return }
    if (files.some((f) => !PHOTO_TYPES.includes(f.type))) { setError('Chỉ hỗ trợ ảnh JPG, PNG, WEBP.'); return }
    if (files.some((f) => f.size > MAX_BYTES)) { setError('Mỗi ảnh tối đa 8MB.'); return }
    setError(''); setPhotos((p) => [...p, ...files])
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!user || saving) return
    if (!title.trim()) { setError('Vui lòng nhập tiêu đề.'); return }
    if (!body.trim()) { setError('Vui lòng nhập nội dung.'); return }
    if (!shownNick.trim()) { setError('Vui lòng nhập biệt danh.'); return }
    if ([title, body, shownNick, shownCompany].some(hasPhone)) { setError(PHONE_MESSAGE); return }
    setSaving(true)
    try {
      await addPost({ category: categoryOf(cat), channel: cat, title: title.trim(), body: body.trim(), authorName: shownNick.trim(), company: shownCompany.trim() || undefined }, user.id, photos)
      mask.save(shownNick, shownCompany)
      onDone(); onClose()
    } catch (err) { setError(boardError(err, 'Không thể đăng bài, vui lòng thử lại.')) } finally { setSaving(false) }
  }
  return (
    <Modal title="Viết bài ẩn danh" onClose={onClose}>
      <form className="cb-form" onSubmit={submit}>
        <div className="cb-pick" role="group" aria-label="Kênh">
          {CHANNELS.map((c) => <button key={c.key} type="button" className={cat === c.key ? 'is-on' : ''} aria-pressed={cat === c.key} onClick={() => setCat(c.key)}>{c.icon} <span>{c.label}</span></button>)}
        </div>
        <input className="cb-input" value={title} maxLength={100} placeholder="Tiêu đề" aria-label="Tiêu đề" onChange={(e) => setTitle(e.target.value)} />
        <textarea className="cb-input" rows={7} value={body} placeholder={t('Kể chuyện chỗ làm của bạn. Đừng ghi tên thật hay số điện thoại của ai nhé.')} aria-label={t('Nội dung')} onChange={(e) => setBody(e.target.value)} />
        <div className="cb-two">
          <label><span>Biệt danh</span><input className="cb-input" value={shownNick} maxLength={40} onChange={(e) => setNick(e.target.value)} /></label>
          <label><span>Công ty (không bắt buộc)</span><CompanyInput value={shownCompany} onChange={setCompany} /></label>
        </div>
        <p className="cb-hint">Mọi người chỉ thấy công ty và biệt danh. Tài khoản của bạn không hiện ra.</p>
        <label className="cb-file"><input type="file" multiple accept={PHOTO_TYPES.join(',')} disabled={photos.length >= MAX_PHOTOS} onChange={(e) => { pick(Array.from(e.target.files ?? [])); e.target.value = '' }} /><span>📷 Thêm ảnh</span></label>
        {photos.length > 0 && <ul className="cb-files" translate="no">{photos.map((f, i) => <li key={f.name + i}>{f.name}<button type="button" aria-label="Xoá ảnh" onClick={() => setPhotos((p) => p.filter((_, k) => k !== i))}>×</button></li>)}</ul>}
        {error && <p className="cb-error" role="alert">{error}</p>}
        <button type="submit" className="cb-write" disabled={saving}>{saving ? 'Đang đăng…' : 'Đăng bài'}</button>
      </form>
    </Modal>
  )
}

export function ReviewModal({ company: initial = '', onClose, onDone }: { company?: string; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth()
  const t = useT()
  const mask = useMask()
  const [company, setCompany] = useState<string | undefined>(initial || undefined)
  const [recommend, setRecommend] = useState<boolean>()
  const [scores, setScores] = useState<Partial<Record<ReviewItem, number>>>({})
  const [headline, setHeadline] = useState('')
  const [pros, setPros] = useState('')
  const [cons, setCons] = useState('')
  const [reason, setReason] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [role, setRole] = useState('')
  const [still, setStill] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const name = company ?? mask.company
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!user || saving) return
    if (name.trim().length < 2) { setError('Vui lòng nhập tên công ty.'); return }
    if (recommend === undefined || REVIEW_ITEMS.some(([k]) => !scores[k])) { setError('Vui lòng chọn đủ các mục đánh giá.'); return }
    if (!headline.trim()) { setError('Vui lòng viết một câu về công ty.'); return }
    const problem = reviewTextProblem({ pros, cons })
    if (problem) { setError(REVIEW_ERRORS[problem]); return }
    if ([name, headline, role, pros, cons, reason].some(hasPhone)) { setError(PHONE_MESSAGE); return }
    setSaving(true); setError('')
    try {
      const state = await sendCompanyReview({
        company: name.trim(), recommend, ...(scores as Record<ReviewItem, number>), headline: headline.trim(), pros: pros.trim(), cons: cons.trim(),
        leaveReason: still ? undefined : reason.trim() || undefined, jobRole: role.trim() || undefined, stillWorking: still,
      })
      onDone()
      if (state === 'pending') setWaiting(true); else onClose()
    } catch (err) { setError(boardError(err, 'Không thể gửi đánh giá, vui lòng thử lại.')) } finally { setSaving(false) }
  }
  if (waiting) return (
    <Modal title="Đánh giá công ty" onClose={onClose}>
      <p className="cb-empty" role="status">Đã nhận đánh giá của bạn. Chúng tôi đang kiểm tra, lát nữa mở lại trang này là xem được hết.</p>
    </Modal>
  )
  const long = [['Điểm tốt', '👍', pros, setPros, 'VD: Lương trả đúng ngày, có xe đưa đón.'], ['Điểm chưa tốt', '👎', cons, setCons, 'VD: Tháng cao điểm tăng ca cả tuần.']] as const
  return (
    <Modal title="Đánh giá công ty" onClose={onClose}>
      <form className="cb-form" onSubmit={submit}>
        <CompanyInput value={name} onChange={setCompany} />
        <div className="cb-ask">Bạn có giới thiệu công ty này cho bạn bè không?</div>
        <div className="cb-votes">
          <button type="button" className={'is-yes' + (recommend === true ? ' is-on' : '')} aria-pressed={recommend === true} onClick={() => setRecommend(true)}>👍 <span>Giới thiệu</span></button>
          <button type="button" className={'is-no' + (recommend === false ? ' is-on' : '')} aria-pressed={recommend === false} onClick={() => setRecommend(false)}>👎 <span>Không giới thiệu</span></button>
        </div>
        {REVIEW_ITEMS.map(([k, label]) => (
          <div key={k} className="cb-rate" role="group" aria-label={label}><span>{label}</span>
            <span className="cb-stars">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" className={(scores[k] ?? 0) >= n ? 'is-on' : ''} aria-label={`${n}/5 sao`} aria-pressed={scores[k] === n} onClick={() => setScores((s) => ({ ...s, [k]: n }))}>★</button>)}</span>
          </div>
        ))}
        <input className="cb-input" value={headline} maxLength={100} placeholder="Một câu về công ty" aria-label="Một câu về công ty" onChange={(e) => setHeadline(e.target.value)} />
        {long.map(([label, icon, value, set, hint]) => (
          <label key={label} className="cb-long"><span>{icon} <span>{label}</span> <small className={value.trim().length >= REVIEW_MIN ? 'is-ok' : ''}>{Math.min(value.trim().length, REVIEW_MIN)}/{REVIEW_MIN}</small></span>
            <textarea className="cb-input" rows={3} value={value} maxLength={REVIEW_MAX} placeholder={t(hint)} onChange={(e) => set(e.target.value)} /></label>
        ))}
        <div className="cb-two">
          <label><span>Công việc (không bắt buộc)</span><input className="cb-input" value={role} maxLength={60} onChange={(e) => setRole(e.target.value)} /></label>
          <label><span>Tình trạng</span><select className="cb-input" value={still ? '1' : '0'} onChange={(e) => setStill(e.target.value === '1')}><option value="1">Đang làm</option><option value="0">Đã nghỉ</option></select></label>
        </div>
        {!still && <label className="cb-long"><span>🚪 <span>Lý do nghỉ (không bắt buộc)</span></span><input className="cb-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>}
        <p className="cb-hint">Khen hay chê đều được, chỉ cần là chuyện thật ở chỗ làm.</p>
        {error && <p className="cb-error" role="alert">{error}</p>}
        <button type="submit" className="cb-write" disabled={saving}>{saving ? 'Đang kiểm tra…' : 'Gửi đánh giá ẩn danh'}</button>
      </form>
    </Modal>
  )
}
