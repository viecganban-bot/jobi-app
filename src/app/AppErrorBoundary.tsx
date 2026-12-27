import { Component, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isChunkLoadError } from './chunkError'

// 앱 화면 오류·불러오기 실패 때 빈 흰 화면 대신 안내와 '다시 시도'를 보여 준다(Google Play 출시 전 점검, 대표 2026-12-04).
// 대표 사례: ① 네트워크가 끊긴 채 아직 안 열어 본 화면으로 이동(화면 코드 조각을 못 받음) ② 앱을 새로 배포한 뒤 예전 화면이 지워진 조각을 요청.
// 새 배포로 옛 조각이 사라진 첫 실패는 기존 복구(lib/browserEnv installStaleBuildRecovery)가 새로 열어 처리한다 — 이 경계는 그 복구가 이미 쓰인 뒤(1분 안 두 번째)·오프라인 등으로 계속 실패할 때 빈 화면 대신 안내를 보인다.
// 화면 코드 조각 실패는 React.lazy가 실패를 기억하므로 다시 시도 = 페이지 새로 열기(이때 오프라인이면 서비스 워커가 오프라인 안내를 보여 줌).
// 일반 렌더 오류는 같은 화면을 다시 그린다. 네트워크가 돌아오면(online) 자동으로 다시 시도한다.
type State = { error: unknown | null }

export default class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State { return { error } }

  componentDidMount() { window.addEventListener('online', this.retry) }
  componentWillUnmount() { window.removeEventListener('online', this.retry) }

  retry = () => {
    if (this.state.error === null) return
    if (isChunkLoadError(this.state.error)) window.location.reload()
    else this.setState({ error: null })
  }

  render() {
    if (this.state.error === null) return this.props.children
    const offline = typeof navigator !== 'undefined' && !navigator.onLine
    return (
      <div className="app-page">
        <div className="app-state" role="alert" data-testid="app-error">
          <p>{offline ? 'Không có kết nối mạng. Hãy kiểm tra Wi‑Fi hoặc dữ liệu di động.' : 'Không tải được màn hình này. Hãy thử lại.'}</p>
          <button type="button" className="app-btn app-btn--primary" onClick={this.retry}>Thử lại</button>
          <p><Link to="/" onClick={() => this.setState({ error: null })}>Về trang chủ</Link></p>
        </div>
      </div>
    )
  }
}
