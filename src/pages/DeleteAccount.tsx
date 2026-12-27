// Google Play 요구: 계정을 만들 수 있는 앱은 계정·데이터 삭제를 요청하는 공개 주소가 필요하다(개인정보처리방침 6항의 '삭제 요청'을 구체화).
// 삭제 처리 자체는 기존 지원 창구(support@viecganban.vn)로 접수한다 — 새 인증·DB 기능 없음.
const h2 = { fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' } as const

export function DeleteAccount() {
  return (
    <div className="page page--narrow" style={{ padding: '2rem 1rem', maxWidth: 760, margin: '0 auto', lineHeight: 1.9 }}>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: '0.5rem' }}>Yêu cầu xóa tài khoản và dữ liệu</h1>
      <p style={{ color: '#888', marginBottom: '2rem' }}>Việc gần tôi · ứng dụng Việc gần tôi (vn.viecganban.app)</p>

      <h2 style={h2}>1. Cách gửi yêu cầu</h2>
      <p>
        Gửi email đến <a href="mailto:support@viecganban.vn?subject=Yêu cầu xóa tài khoản" style={{ color: '#e53935' }}>support@viecganban.vn</a> với
        tiêu đề “Yêu cầu xóa tài khoản”, từ chính địa chỉ email đã dùng để đăng ký (hoặc ghi rõ email/số điện thoại của tài khoản).
        Chúng tôi xác minh chủ tài khoản rồi xử lý yêu cầu trong vòng 30 ngày.
      </p>

      <h2 style={h2}>2. Dữ liệu bị xóa</h2>
      <ul style={{ paddingLeft: '1.5rem' }}>
        <li>Tài khoản đăng nhập, họ tên, email, số điện thoại.</li>
        <li>Hồ sơ và CV, ảnh hồ sơ, khu vực và điều kiện làm việc mong muốn.</li>
        <li>Việc đã lưu, đã xem, lịch sử ứng tuyển, tin nhắn và thông báo của tài khoản.</li>
        <li>Với tài khoản nhà tuyển dụng: thông tin công ty và tin tuyển dụng do tài khoản đó đăng.</li>
      </ul>

      <h2 style={h2}>3. Dữ liệu có thể được giữ lại</h2>
      <p>
        Nhật ký bảo mật và chống gian lận, cùng dữ liệu bắt buộc lưu theo quy định pháp luật, được giữ trong thời hạn cần thiết rồi xóa.
        Nội dung bạn đã gửi cho nhà tuyển dụng qua ứng tuyển có thể còn nằm ở phía nhà tuyển dụng.
      </p>

      <h2 style={h2}>4. Xem thêm</h2>
      <p><a href="/chinh-sach-bao-mat" style={{ color: '#e53935' }}>Chính sách bảo mật</a></p>
    </div>
  )
}
