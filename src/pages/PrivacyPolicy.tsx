export function PrivacyPolicy() {
  return (
    <div className="page page--narrow" style={{ padding: '2rem 1rem', maxWidth: 760, margin: '0 auto', lineHeight: 1.9 }}>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: '0.5rem' }}>Chính sách bảo mật</h1>
      <p style={{ color: '#888', marginBottom: '2rem' }}>Cập nhật lần cuối: 03/12/2026</p>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>1. Thông tin chúng tôi thu thập</h2>
      <p>Việc gần tôi thu thập các thông tin sau khi bạn sử dụng dịch vụ:</p>
      <ul style={{ paddingLeft: '1.5rem' }}>
        <li>Thông tin tài khoản: họ tên, địa chỉ email, số điện thoại khi đăng ký. Khi đăng nhập bằng Zalo: tên hiển thị và mã định danh Zalo của bạn.</li>
        <li>Hồ sơ xin việc (CV): ngày sinh, kinh nghiệm làm việc, học vấn, kỹ năng, người tham chiếu (tên, số điện thoại), ảnh hồ sơ nếu bạn tải lên, khu vực và điều kiện làm việc mong muốn.</li>
        <li>Đơn ứng tuyển: tin tuyển dụng bạn ứng tuyển, kèm bản sao CV bạn gửi cho nhà tuyển dụng.</li>
        <li>Nội dung giao tiếp: tin nhắn giữa ứng viên và nhà tuyển dụng; lịch phỏng vấn (thời gian, địa điểm, ghi chú).</li>
        <li>Cộng đồng: bài viết, bình luận và lượt thích bạn đăng. Bài viết và bình luận hiển thị công khai kèm tên hiển thị của bạn.</li>
        <li>Báo cáo vi phạm và yêu cầu hỗ trợ bạn gửi (tên, thông tin liên hệ, nội dung).</li>
        <li>Với tài khoản nhà tuyển dụng: thông tin công ty và nội dung tin tuyển dụng bạn đăng.</li>
        <li>Vị trí: khi bạn cho phép, vị trí hiện tại chỉ được dùng trên thiết bị của bạn để tính khoảng cách và không được gửi về máy chủ của chúng tôi. Khi bạn đã đăng nhập và tự chọn khu vực trên bản đồ, chúng tôi lưu tên khu vực đó (không phải tọa độ) trong tài khoản để mở lại ở lần sau. Nếu bạn bật thông báo việc làm gần nhà, chúng tôi lưu vị trí nhà đã làm tròn (khoảng 110 m) cùng thời điểm bạn đồng ý.</li>
        <li>Dữ liệu sử dụng: từ khóa tìm kiếm được thống kê gộp theo ngày, không gắn với tài khoản; log máy chủ và cookie.</li>
        <li>Thông tin thiết bị: loại trình duyệt, hệ điều hành, địa chỉ IP.</li>
        <li>Lưu trên thiết bị của bạn: việc đã lưu, việc đã xem, bản nháp hồ sơ và tin đăng, thông tin liên hệ đã lưu khi đăng tin (có thể bỏ chọn ô &quot;Lưu thông tin người liên hệ&quot;), khu vực đã chọn. Xóa dữ liệu trình duyệt hoặc ứng dụng sẽ xóa các mục này.</li>
      </ul>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>2. Mục đích sử dụng thông tin</h2>
      <ul style={{ paddingLeft: '1.5rem' }}>
        <li>Cung cấp và cải thiện các tính năng của nền tảng.</li>
        <li>Kết nối người tìm việc với nhà tuyển dụng phù hợp.</li>
        <li>Gửi thông báo về việc làm mới, trạng thái ứng tuyển.</li>
        <li>Phân tích hành vi người dùng để cải thiện trải nghiệm.</li>
        <li>Ngăn chặn gian lận và bảo vệ an toàn hệ thống.</li>
      </ul>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>3. Chia sẻ thông tin</h2>
      <p>Chúng tôi không bán thông tin cá nhân của bạn cho bên thứ ba. Thông tin chỉ được chia sẻ trong các trường hợp:</p>
      <ul style={{ paddingLeft: '1.5rem' }}>
        <li>Nhà tuyển dụng xem hồ sơ ứng tuyển (kèm bản sao CV) bạn đã nộp và tin nhắn trong cuộc trò chuyện với họ.</li>
        <li>Bài viết và bình luận trong Cộng đồng hiển thị công khai.</li>
        <li>Đối tác cung cấp dịch vụ kỹ thuật theo hợp đồng bảo mật: Supabase (lưu trữ dữ liệu, đăng nhập), Vercel (máy chủ web), Zalo (đăng nhập bằng Zalo, thông tin hồ sơ Zalo được lấy qua một máy chủ trung chuyển do chúng tôi vận hành), VietMap (bản đồ), Google (phông chữ; Google Maps khi bạn bấm chỉ đường; quảng cáo AdSense).</li>
        <li>Cơ quan nhà nước khi có yêu cầu hợp pháp.</li>
      </ul>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>4. Cookie, lưu trữ trên thiết bị và quảng cáo</h2>
      <p>
        Chúng tôi sử dụng cookie và bộ nhớ trên thiết bị để lưu trạng thái đăng nhập, các mục bạn đã lưu và cá nhân hóa nội dung.
        Phiên bản web có thể hiển thị quảng cáo từ Google AdSense. Google sử dụng cookie để
        hiển thị quảng cáo phù hợp với sở thích của bạn. Bạn có thể tắt quảng cáo cá nhân hóa
        tại <a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer" style={{ color: '#e53935' }}>adssettings.google.com</a>.
      </p>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>5. Bảo mật dữ liệu</h2>
      <p>
        Dữ liệu được mã hóa khi truyền tải (HTTPS) và lưu trữ trên hạ tầng bảo mật.
        Chúng tôi áp dụng các biện pháp kỹ thuật và tổ chức để bảo vệ thông tin cá nhân
        khỏi truy cập trái phép, mất mát hoặc tiết lộ.
      </p>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>6. Quyền của người dùng</h2>
      <ul style={{ paddingLeft: '1.5rem' }}>
        <li>Truy cập và chỉnh sửa thông tin cá nhân trong phần Hồ sơ.</li>
        <li>Yêu cầu xóa tài khoản và toàn bộ dữ liệu liên quan: <a href="/xoa-tai-khoan" style={{ color: '#e53935' }}>cách gửi yêu cầu xóa tài khoản</a>.</li>
        <li>Tắt thông báo việc làm gần nhà và xóa vị trí nhà đã lưu trong phần Thông báo việc làm.</li>
        <li>Từ chối nhận email thông báo bằng cách hủy đăng ký trong email.</li>
      </ul>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>7. Thay đổi chính sách</h2>
      <p>
        Chúng tôi có thể cập nhật chính sách này theo thời gian. Khi có thay đổi quan trọng,
        chúng tôi sẽ thông báo qua email hoặc thông báo trên trang web. Việc tiếp tục sử dụng
        dịch vụ sau khi chính sách được cập nhật đồng nghĩa với việc bạn chấp nhận các thay đổi đó.
      </p>

      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '1.5rem 0 0.5rem' }}>8. Liên hệ</h2>
      <p>
        Mọi thắc mắc về chính sách bảo mật, vui lòng liên hệ:<br />
        Email: <a href="mailto:support@viecganban.vn" style={{ color: '#e53935' }}>support@viecganban.vn</a>
      </p>
    </div>
  )
}
