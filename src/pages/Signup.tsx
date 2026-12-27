import { useEffect, useState } from 'react'
import { useNavigate, Link, Navigate, useSearchParams } from 'react-router-dom'
import { sanitizeInternalRedirect, useAuth, type UserRole } from '../context/AuthContext'
import { AtSign } from 'lucide-react'
import { PasswordField } from '../components/PasswordField'
import { GoogleIcon } from '../components/GoogleIcon'
import { ZaloIcon } from '../components/ZaloIcon'
import { useLang } from '../lib/i18n'
import { supabase } from '../lib/supabase'
import { hasGuestCvEdited } from '../lib/accountMigrationStorage'
import { needsGoogleSignup } from '../lib/accountSecurity'
import './login.css'

const ZALO = Boolean(import.meta.env.VITE_ZALO_APP_ID)

export function Signup() {
  const navigate = useNavigate()
  const { signup, user, loading: authLoading, logout, loginWithZalo, loginWithGoogle } = useAuth()
  const [searchParams] = useSearchParams()
  const { lang } = useLang()

  const roleParam = searchParams.get('role') as UserRole | null
  const redirectTo = searchParams.get('redirect') || (roleParam === 'employer' ? '/bang-dieu-khien' : '/')

  // 로그인하지 않고 쓰던 이력서가 있으면 구직자는 프로필로 돌아가 계정에 저장할지 고른다
  const seekerHome = hasGuestCvEdited() ? '/ho-so' : '/'
  const [step, setStep] = useState<'choose' | 'form'>(roleParam ? 'form' : 'choose')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [role, setRole] = useState<UserRole>(roleParam === 'employer' ? 'employer' : 'seeker')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [consent, setConsent] = useState(false)

  // 기업 가입에서 Google로 갔다가 돌아온 경우: 새 계정이면 기업으로 정하고, 전에 구직자로 가입한 계정이면 알려 준다
  const [googleEmployer, setGoogleEmployer] = useState(() => sessionStorage.getItem('google_role') === 'employer')
  const needsRole = googleEmployer && user?.role === 'seeker'
  useEffect(() => {
    if (!user || sessionStorage.getItem('google_role') !== 'employer') return
    sessionStorage.removeItem('google_role')
    if (user.role === 'employer') return
    void (async () => {
      const { data } = await supabase.auth.getSession()
      const res = await fetch('/api/google-role', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` } }).catch(() => null)
      if (res?.ok) {
        await supabase.auth.refreshSession()
        setGoogleEmployer(false)
      } else {
        setError(res?.status === 409
          ? 'Tài khoản Google này đã được dùng để tìm việc. Vui lòng đăng ký tuyển dụng bằng email.'
          : 'Đăng ký chưa hoàn tất. Vui lòng thử lại.')
      }
    })()
  }, [user])

  // 로그인 화면의 단추로 처음 온 사람(moi=google|zalo): Google은 계정이 이미 만들어져 있어 종류·동의만 받고, 전부터 있던 계정은 바로 보낸다
  const from = searchParams.get('moi')
  const [fresh, setFresh] = useState<boolean | null>(from === 'google' ? null : false)
  useEffect(() => {
    if (from !== 'google' || !user) return
    supabase.auth.getSession().then(({ data }) => setFresh(needsGoogleSignup(data.session?.user)))
  }, [from, user])

  const finishGoogle = async () => {
    if (!agreed()) return
    setLoading(true)
    const { data } = await supabase.auth.getSession()
    if (role === 'employer') {
      const res = await fetch('/api/google-role', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` } }).catch(() => null)
      if (!res?.ok) { setLoading(false); setError('Đăng ký chưa hoàn tất. Vui lòng thử lại.'); return }
      await supabase.auth.refreshSession()
    }
    await supabase.auth.updateUser({ data: { terms_agreed_at: new Date().toISOString() } })
    navigate(role === 'employer' ? '/bang-dieu-khien' : sanitizeInternalRedirect(searchParams.get('redirect')) ?? seekerHome, { replace: true })
  }

  if (from === 'google' && user && fresh === false) {
    return <Navigate to={sanitizeInternalRedirect(searchParams.get('redirect')) ?? (user.role === 'employer' ? '/bang-dieu-khien' : seekerHome)} replace />
  }
  if (from === 'google' && (authLoading || (user && fresh === null))) return null
  const googleNew = from === 'google' && !!user && fresh === true

  if (user && !needsRole && !googleNew) {
    return <Navigate to={user.role === 'employer' ? '/bang-dieu-khien' : seekerHome} replace />
  }

  const chooseRole = (r: UserRole) => {
    setRole(r)
    setStep('form')
  }

  function agreed() {
    setError(consent ? null : 'Vui lòng đồng ý với Điều khoản sử dụng và Chính sách bảo mật.')
    return consent
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!name.trim() || !email.trim() || !password.trim() || !confirmPassword.trim()) {
      setError('Vui lòng điền đầy đủ thông tin.')
      return
    }
    if (password.length < 6) {
      setError('Mật khẩu tối thiểu 6 ký tự.')
      return
    }
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.')
      return
    }
    if (!agreed()) return
    setLoading(true)
    const result = await signup(name.trim(), email.trim(), password, role)
    setLoading(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    navigate(role === 'employer' ? redirectTo : seekerHome, { replace: true })
  }

  if (step === 'choose') {
    return (
      <div className="signup-choose">
        <div className="signup-choose__head">
          <h1 className="signup-choose__title"><img src="/images/logo-wordmark.webp" alt="Việc gần tôi" width={707} height={260} /></h1>
          <p className="signup-choose__sub">{from ? 'Bạn chưa có tài khoản. Hãy chọn loại tài khoản để đăng ký.' : 'Tạo tài khoản miễn phí và bắt đầu ngay hôm nay'}</p>
        </div>

        <div className="signup-choose__cards">
          <button className="signup-role-card signup-role-card--seeker" onClick={() => chooseRole('seeker')}>
            <h2 className="signup-role-card__title">Tìm việc làm</h2>
            <p className="signup-role-card__desc">Đăng CV và tìm việc làm phù hợp với bạn</p>
            <div className="signup-role-card__mascot">
              <img src="/images/mascot.webp" alt="" />
            </div>
            <span className="signup-role-card__btn signup-role-card__btn--seeker">
              Đăng ký tìm việc
            </span>
          </button>

          <button className="signup-role-card signup-role-card--employer" onClick={() => chooseRole('employer')}>
            <h2 className="signup-role-card__title">Tuyển dụng</h2>
            <p className="signup-role-card__desc">Đăng tin tuyển dụng và tìm nhân tài</p>
            <div className="signup-role-card__mascot">
              <img src="/images/mascot-blue.webp" alt="" />
            </div>
            <span className="signup-role-card__btn signup-role-card__btn--employer">
              Đăng ký tuyển dụng
            </span>
          </button>
        </div>

        <div className="signup-choose__footer">
          <span>Đã có tài khoản?</span>
          <Link to="/dang-nhap" className="text-link">Đăng nhập ngay →</Link>
        </div>
      </div>
    )
  }

  const seekerRedirect = role === 'seeker' && seekerHome !== '/' ? seekerHome : undefined
  const terms = <a href="/dieu-khoan" target="_blank">Điều khoản sử dụng</a>
  const privacy = <a href="/chinh-sach-bao-mat" target="_blank">Chính sách bảo mật</a>
  // 단추 아래, 이메일 칸을 열면 가입 단추 바로 위
  const agree = (
    <label className="login-page__agree">
      <input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); setError(null) }} />
      <span>{lang === 'ko' ? <>{terms}과 {privacy}에 동의합니다. (필수)</> : lang === 'en' ? <>I agree to the {terms} and {privacy}. (Required)</> : <>Tôi đồng ý với {terms} và {privacy}. (Bắt buộc)</>}</span>
    </label>
  )
  if (googleNew) {
    return (
      <div className="page page--narrow auth-page login-page login-page--signup">
        <button type="button" className="login-page__back" onClick={() => { setStep('choose'); setError(null) }}>← Quay lại</button>
        <div className="login-page__intro">
          <img src="/images/logo-wordmark.webp" alt="" width={707} height={260} />
          <h1>{role === 'seeker' ? 'Đăng ký tìm việc' : 'Đăng ký tuyển dụng'}</h1>
        </div>
        <div className="form-card">
          <p className="login-page__note"><span>Tài khoản Google</span>: <strong>{user.email}</strong></p>
          {error && <p className="form-error" role="alert">{error}</p>}
          {agree}
          <button type="button" className="btn btn--primary btn--block" disabled={loading} onClick={finishGoogle}>
            {loading ? 'Đang tạo tài khoản...' : 'Hoàn tất đăng ký'}
          </button>
          <p className="auth-page__footer"><button type="button" className="login-page__cancel" onClick={() => { void logout().then(() => navigate('/dang-nhap', { replace: true })) }}>Dùng tài khoản khác</button></p>
        </div>
      </div>
    )
  }
  return (
    <div className="page page--narrow auth-page login-page login-page--signup">
      <button type="button" className="login-page__back" onClick={() => { setStep('choose'); setEmailOpen(false); setError(null) }}>
        ← Quay lại
      </button>
      <div className="login-page__intro">
        <img src="/images/logo-wordmark.webp" alt="" width={707} height={260} />
        <h1>{role === 'seeker' ? 'Đăng ký tìm việc' : 'Đăng ký tuyển dụng'}</h1>
      </div>
      <form className="form-card" onSubmit={onSubmit} noValidate>
        {error && <p className="form-error" role="alert">{error}</p>}
        {ZALO && (
          <button type="button" className="btn-zalo-login" onClick={() => { if (agreed()) loginWithZalo(searchParams.get('redirect') ?? seekerRedirect, role) }}>
            <ZaloIcon size={22} />
            Bắt đầu ngay với Zalo
          </button>
        )}
        <button type="button" className="login-page__google" onClick={() => { if (agreed()) loginWithGoogle(searchParams.get('redirect') ?? seekerRedirect, role) }}>
          <GoogleIcon size={22} />
          Tiếp tục với Google
        </button>
        {!emailOpen ? (
          <>
            <button type="button" className="login-page__email" onClick={() => setEmailOpen(true)}>
              <AtSign size={22} aria-hidden />
              Đăng ký bằng email
            </button>
            {agree}
          </>
        ) : (
          <>
            <div className="auth-divider"><span>hoặc</span></div>
            <label className="field">
              <span className="field__label">Họ và tên</span>
              <input className="field__input" value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Họ và tên" autoComplete="name" />
            </label>
            <label className="field">
              <span className="field__label">Email</span>
              <input className="field__input" type="email" value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email" autoComplete="email" />
            </label>
            <PasswordField
              label="Mật khẩu"
              value={password}
              onChange={setPassword}
              placeholder="Mật khẩu (tối thiểu 6 ký tự)"
              autoComplete="new-password"
            />
            <PasswordField
              label="Xác nhận mật khẩu"
              value={confirmPassword}
              onChange={setConfirmPassword}
              placeholder="Nhập lại mật khẩu"
              autoComplete="new-password"
            />
            {agree}
            <button type="submit" className="btn btn--primary btn--block" disabled={loading}>
              {loading ? 'Đang tạo tài khoản...' : role === 'seeker' ? 'Đăng ký tìm việc' : 'Đăng ký tuyển dụng'}
            </button>
          </>
        )}
        <p className="auth-page__footer">
          Đã có tài khoản?{' '}
          <Link to="/dang-nhap" className="text-link">Đăng nhập</Link>
        </p>
      </form>
    </div>
  )
}
