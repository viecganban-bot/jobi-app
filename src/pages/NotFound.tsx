import { Link } from 'react-router-dom'

/** 없는 주소 안내 — 예전에는 아무 말 없이 메인으로 보냈다 */
export function NotFound() {
  return (
    <div className="page page--narrow auth-page">
      <header className="page-header">
        <h1 className="page-header__title">Không tìm thấy trang</h1>
        <p className="page-header__lead">Trang này không tồn tại hoặc đã được chuyển đi.</p>
      </header>
      <p><Link to="/" className="btn btn--primary btn--block">Về trang chủ</Link></p>
    </div>
  )
}
