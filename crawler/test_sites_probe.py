"""sites_probe 시험(네트워크 없음): 상세 링크 고르기·다른 곳 링크 제외·목록 우선."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import sites_probe as s
import vieclamnhamay_probe as v

urls = ["https://jobsgo.vn/viec-lam/cong-nhan-san-xuat-123456.html", "https://jobsgo.vn/blog/meo-12345", "https://jobsgo.vn/cong-ty/abc-12345",
        "https://jobsgo.vn/viec-lam-bac-ninh/cong-nhan-bac-ninh-654321.html", "https://jobsgo.vn/gioi-thieu"]
d = s.detail_links(urls)
assert d[0].endswith("654321.html") and "blog" not in " ".join(d) and "cong-ty" not in " ".join(d) and len(d) == 2, d
assert v.links('<a href="/viec-lam/x-123456">a</a><a href="https://other.vn/y-123456">b</a>', "https://jobsgo.vn") == ["https://jobsgo.vn/viec-lam/x-123456"]
assert [x[0] for x in s.selected("")] == [8, 10, 14, 16, 17, 18, 19, 20]
assert [x[0] for x in s.selected("2,6,7,11,12,15")] == [2, 6, 7, 11, 12, 15]
assert [x[0] for x in s.SITES] == sorted(x[0] for x in s.SITES) and len({x[0] for x in s.SITES}) == len(s.SITES)
assert s.detail_links(["https://vieclam.net/_next/static/css/6fc6c309ce9c8225.css", "https://cdn.vieclam.net/orgs/thumb-logo/2026/08/05/309/d8.jpeg",
                       "https://123job.vn/vendor/app/build/assets/app-jobs-7a787436.js", "https://vieclam.net/viec-lam/cong-nhan-12345"]) == ["https://vieclam.net/viec-lam/cong-nhan-12345"]
assert s.job_paths('{"url":"/viec-lam/cong-nhan-san-xuat-123456","logo":"/viec-lam/a.png"}') == ["/viec-lam/cong-nhan-san-xuat-123456"]
assert v.links("<a href='/tim-viec/x-123456'>a</a>", "https://careerlink.vn") == ["https://careerlink.vn/tim-viec/x-123456"]
assert s.detail_links(["https://www.careerlink.vn/tim-viec-lam/cong-nhan-san-xuat/4123456", "https://www.careerlink.vn/viec-lam/san-xuat-van-hanh-san-xuat/23"]) == ["https://www.careerlink.vn/tim-viec-lam/cong-nhan-san-xuat/4123456"]
# 업체 공식 사이트(31번부터): 박닌 목록이 없으면 채용 메뉴를 연다. 채용사이트(20번까지)는 예전 그대로
def _run(num):
    seen = []
    def fake(u):
        seen.append(u); v._count += 1
        return 200, '<a href="/gioi-thieu">x</a><a href="/tuyen-dung">Tuyển dụng</a>'
    old, sleep, v.get, s.time.sleep = v.get, s.time.sleep, fake, lambda *_: None
    try: s.check(num, "x", "https://cty.vn")
    finally: v.get, s.time.sleep = old, sleep
    return seen
assert _run(38) == ["https://cty.vn/", "https://cty.vn/tuyen-dung"]
assert _run(8) == ["https://cty.vn/"]
ctx = s.number_context("<p>Liên hệ: Ms Lan - phòng nhân sự 0912 345 300</p>", ["…300"])
assert len(ctx) == 1 and ctx[0].startswith("Liên hệ: Ms Lan") and ctx[0].endswith("➜…300") and "0912" not in ctx[0], ctx
assert s.zalo_targets('<a href="https://zalo.me/0912345300">z</a><a href="https://zalo.me/0912345300">z</a>') == ["…300"]
print("sites_probe: detail pick, foreign link exclusion, #872 numbering passed")
