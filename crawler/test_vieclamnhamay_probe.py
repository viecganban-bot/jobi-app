"""vieclamnhamay_probe 판정 시험(네트워크 없음): 가림 없는 번호·tel·Zalo 링크·가린 번호·상세 후보 순서."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import vieclamnhamay_probe as p

open_page = '<title>Tuyển công nhân HYC</title><p>Hạn nộp: 30/12/2026</p><p>Liên hệ: 0912 345 678</p><a href="tel:0912345678">Gọi</a><a href="https://zalo.me/0912345678">Zalo</a>'
c = p.contact_summary(open_page)
assert c["phones"] == ["…678"] and c["tel_links"] == ["…678"] and c["zalo_links"] == 1 and c["masked"] == 0, c
assert "Hạn nộp" in c["deadline"], c
masked = p.contact_summary('<p>Liên hệ: 0912 xxx xxx — Đăng nhập để xem số điện thoại</p>')
assert masked["masked"] == 1 and masked["phones"] == [] and masked["login_hint"], masked
urls = ["https://vieclamnhamay.vn/viec-lam/abc-123", "https://vieclamnhamay.vn/viec-lam/hyc-bac-ninh-456", "https://vieclamnhamay.vn/gioi-thieu"]
assert p.pick_details(urls)[0].endswith("hyc-bac-ninh-456"), p.pick_details(urls)
assert "gioi-thieu" not in " ".join(p.pick_details(urls))
home = '<header><a href="tel:1900123330">Hotline 1900 123 330</a></header>'
assert p.site_numbers(home) == {"…330"}, p.site_numbers(home)
robot = '<nav><a href="/viec-lam">Việc làm</a></nav><p>Xác nhận bạn không phải robot</p>'
assert p.blocked(200, robot) == "Xác nhận bạn không phải robot", p.blocked(200, robot)  # 메뉴 링크가 있어도 로봇 확인 화면은 차단(#872)
assert p.blocked(200, open_page) == "", p.blocked(200, open_page)
import os
os.environ["PROBE_URLS"] = "https://vieclamnhamay.vn/viec-lam/252950-nhan-vien-co-dien, https://evil.example/x https://vieclamnhamay.vn/viec-lam/253149-nhan-vien-nang-ha-khuon"
assert p.target_urls() == ["https://vieclamnhamay.vn/viec-lam/252950-nhan-vien-co-dien", "https://vieclamnhamay.vn/viec-lam/253149-nhan-vien-nang-ha-khuon"], p.target_urls()
print("vieclamnhamay_probe: open/masked contact, deadline, detail ordering passed")
