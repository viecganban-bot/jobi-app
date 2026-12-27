import { FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { changePassword, loginMethodOf, passwordProblem, type LoginMethod } from '../lib/accountSecurity'
import { PasswordField } from './PasswordField'

const METHOD_LABEL: Record<LoginMethod, string> = { password: 'Email và mật khẩu', google: 'Google', zalo: 'Zalo' }

/** 내 계정 — 로그인 방법, 비밀번호 바꾸기, 비밀번호 찾기, 계정 삭제. 구직자·기업 화면이 같이 쓴다. */
export function AccountSecurityCard({ email }: { email: string }) {
  const [method, setMethod] = useState<LoginMethod | null>(null)
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    supabase.auth.getSession().then(({ data }) => { if (live && data.session) setMethod(loginMethodOf(data.session.user)) })
    return () => { live = false }
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setDone(false)
    const problem = passwordProblem(current, next, confirm)
    setError(problem)
    if (problem) return
    setBusy(true)
    const failed = await changePassword(email, current, next)
    setBusy(false)
    setError(failed)
    if (failed) return
    setCurrent(''); setNext(''); setConfirm('')
    setOpen(false)
    setDone(true)
  }

  return (
    <section className="profile-card" aria-label="Tài khoản và mật khẩu">
      <h2 className="profile-card__title">Tài khoản và mật khẩu</h2>
      {method ? <p className="profile-employer__text"><span>Cách đăng nhập</span>: <strong>{METHOD_LABEL[method]}</strong></p> : null}
      {method === 'password' ? (open ? (
        <form onSubmit={submit} noValidate>
          <PasswordField label="Mật khẩu hiện tại" value={current} onChange={setCurrent} autoComplete="current-password" />
          <PasswordField label="Mật khẩu mới" value={next} onChange={setNext} placeholder="Tối thiểu 6 ký tự" autoComplete="new-password" />
          <PasswordField label="Xác nhận mật khẩu mới" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Đang lưu...' : 'Đổi mật khẩu'}</button>
          <p className="profile-tool-link"><Link to="/quen-mat-khau" className="text-link">Quên mật khẩu?</Link></p>
        </form>
      ) : (
        <button type="button" className="btn btn--ghost" onClick={() => { setOpen(true); setDone(false) }}>Đổi mật khẩu</button>
      )) : null}
      {done ? <p className="hint hint--success" role="status">Đã đổi mật khẩu.</p> : null}
      <p className="profile-tool-link"><Link to="/xoa-tai-khoan" className="text-link">Xóa tài khoản</Link></p>
    </section>
  )
}
