import { useEffect, useMemo, useState } from 'react'
import { listAdminUsers, setAccountStatus, type AccountStatus, type AdminUser } from '../../lib/adminOperations'

export function AdminUsers({initialRole='all'}:{initialRole?:'all'|'employer'}) {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [search, setSearch] = useState('')
  const [role, setRole] = useState<'all' | 'seeker' | 'employer'>(initialRole)
  const [status, setStatus] = useState<'all' | AccountStatus>('all')
  // 실제 가입자만 기본으로 본다(대표 2026-12-19 "실제 유저를 넣어야 돼") — 시험 스크립트 계정은 체크하면 함께 보임.
  const [showTest, setShowTest] = useState(false)
  const [error, setError] = useState('')
  const reload = () => listAdminUsers().then(setUsers).catch((e: Error) => setError(e.message))
  useEffect(() => { void reload() }, [])
  const filtered = useMemo(() => users.filter(user =>
    (showTest || !user.is_test)
    && (!search.trim() || `${user.display_name} ${user.email ?? ''} ${user.phone ?? ''} ${user.user_id}`.toLowerCase().includes(search.toLowerCase()))
    && (role === 'all' || user.role === role) && (status === 'all' || user.status === status)
  ), [users, search, role, status, showTest])
  const realUsers = users.filter(user => !user.is_test)
  const realCount = realUsers.length
  // 신규 가입: 오늘 0시부터 / 오늘을 포함한 7일(대표 2026-12-27 "가입 날짜 넣기") — 시험 계정은 세지 않는다.
  const joinedSince = (daysAgo: number) => { const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - daysAgo); return realUsers.filter(user => new Date(user.joined_at) >= from).length }

  async function toggle(user: AdminUser) {
    const next = user.status === 'active' ? 'suspended' : 'active'
    const reason = next === 'suspended' ? window.prompt('Lý do tạm khóa tài khoản:') : ''
    if (next === 'suspended' && reason === null) return
    try { await setAccountStatus(user.user_id, next, reason || ''); await reload() }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể cập nhật tài khoản.') }
  }

  return <section className="admin-panel">
    <div className="admin-toolbar"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm tên, email, số điện thoại" />
      <select value={role} onChange={e => setRole(e.target.value as typeof role)}><option value="all">Mọi vai trò</option><option value="seeker">Người tìm việc</option><option value="employer">Nhà tuyển dụng</option></select>
      <select value={status} onChange={e => setStatus(e.target.value as typeof status)}><option value="all">Mọi trạng thái</option><option value="active">Active</option><option value="suspended">Suspended</option></select>
      <label className="admin-checkbox"><input type="checkbox" checked={showTest} onChange={e => setShowTest(e.target.checked)} /> Hiện tài khoản thử nghiệm (시험 계정 보기)</label>
    </div>
    <p style={{ margin: '0 0 10px', fontSize: 13, color: '#4a5568' }}>Người dùng thật (실제 사용자): <strong>{realCount}</strong> · Mới hôm nay (오늘 가입): <strong>{joinedSince(0)}</strong> · 7 ngày qua (최근 7일): <strong>{joinedSince(6)}</strong> · Tài khoản thử nghiệm (시험 계정): {users.length - realCount}</p>
    {error && <p className="admin-error">{error}</p>}
    <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Người dùng</th><th>Tham gia (가입일)</th><th>Liên hệ</th><th>Vai trò</th><th>Đăng nhập gần nhất</th><th>Hoạt động</th><th>Trạng thái</th><th></th></tr></thead>
      <tbody>{filtered.length === 0 && <tr><td colSpan={8}><em>Không có người dùng.</em></td></tr>}{filtered.map(user => <tr key={user.user_id}><td><strong>{user.display_name || 'Chưa đặt tên'}</strong>{user.is_test && <><br /><span className="admin-badge admin-badge--guest">Thử nghiệm</span></>}</td>
        <td>{new Date(user.joined_at).toLocaleDateString('vi-VN')}</td>
        <td>{user.email || '—'}{user.phone && <small>{user.phone}</small>}</td>
        <td>{user.role || '—'}</td><td>{user.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleDateString('vi-VN') : '—'}</td><td>{user.job_count} tin · {user.application_count} hồ sơ</td><td>{user.status}</td>
        <td><button className="admin-action" onClick={() => toggle(user)}>{user.status === 'active' ? 'Tạm khóa' : 'Mở khóa'}</button></td></tr>)}</tbody></table></div>
  </section>
}
