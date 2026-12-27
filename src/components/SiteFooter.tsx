// Lee 2026-11-08 "왜 이렇게 촌스럽냐 → 지금 바꿔": 사이트 바닥을 알바몬 구성 그대로(위 줄 = 도움말 링크, 가운데 = 회사 정보·고객센터, 아래 = 약관 링크·저작권).
// PC·모바일 공용(LayoutDesktop·LayoutMobile). 내용(이메일·시간·링크)은 기존 바닥 그대로 옮김, 새 정보 없음.
// 주의: JSX 글자에 &nbsp; 같은 HTML 엔티티를 쓰지 않는다(2026-09-22 SSR/클라이언트 hydration 불일치 사고).

export function SiteFooter() {
  return (
    <footer className="layout__footer site-footer">
      <div className="site-footer__bar">
        <div className="site-footer__in site-footer__bar-in">
          <nav className="site-footer__help" aria-label="Hỗ trợ">
            <a href="/ho-tro">Câu hỏi thường gặp ›</a>
            <a href="/ho-tro?tab=hoi">Liên hệ 1:1 ›</a>
          </nav>
        </div>
      </div>
      <div className="site-footer__in site-footer__main">
        <div className="site-footer__co">
          <p className="site-footer__logo"><img src="/logo.png" alt="" width="24" height="24" />Việc gần tôi</p>
                    <p className="site-footer__txt">Email: support@viecganban.vn</p>
        </div>
        <div className="site-footer__cs">
          <p className="site-footer__cs-h">Trung tâm hỗ trợ</p>
          <p className="site-footer__cs-mail">support@viecganban.vn</p>
          <p className="site-footer__txt">T2–T6, 09:00–18:00</p>
        </div>
      </div>
      <div className="site-footer__in">
        <nav className="site-footer__links" aria-label="Liên kết">
          <a href="/dieu-khoan">Điều khoản sử dụng</a>
          <a href="/chinh-sach-bao-mat"><b>Chính sách bảo mật</b></a>
          <a href="/">Tìm việc làm</a>
          <a href="/dang-tin">Tuyển dụng</a>
          <a href="/lam-poster">Làm poster tuyển dụng</a>
          <a href="/cong-dong">Cộng đồng</a>
        </nav>
        <p className="site-footer__copy">© {new Date().getFullYear()} Việc gần tôi. All rights reserved.</p>
      </div>
    </footer>
  )
}
