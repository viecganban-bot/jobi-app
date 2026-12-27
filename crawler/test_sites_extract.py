"""sites_extract 시험(네트워크 없음): JSON-LD JobPosting 읽기·연락 줄·등록 입구 변환·못 찾은 칸·선택·상한."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import sites_extract as x

PAGE = """<html><head><title>Công nhân - CareerLink</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},
{"@type":"JobPosting","title":"[Bắc Ninh] Công Nhân Sản Xuất","hiringOrganization":{"@type":"Organization","name":"Công Ty TNHH Mẫu Việt Nam"},
"jobLocation":{"@type":"Place","address":{"@type":"PostalAddress","streetAddress":"Lô A1 KCN Quế Võ","addressLocality":"Quế Võ","addressRegion":"Bắc Ninh"}},
"baseSalary":{"@type":"MonetaryAmount","currency":"VND","value":{"@type":"QuantitativeValue","minValue":8000000,"maxValue":10000000,"unitText":"MONTH"}},
"employmentType":"FULL_TIME","validThrough":"2026-12-31T00:00:00+07:00","description":"<p>Đứng máy, kiểm hàng.</p><p>Làm toàn thời gian, ca ngày 8h-17h, có tăng ca, đóng BHXH đầy đủ theo quy định.</p>"}]}
</script></head><body><h1>Công Nhân</h1><p>Số lượng tuyển: 20</p><div>Thông tin liên hệ Tên liên hệ: Phòng Nhân Sự 0912 345 300</div>
<footer>Hotline 1900 1234</footer></body></html>"""

jp = x.job_posting(PAGE)
assert jp["title"].startswith("[Bắc Ninh]"), jp
rec = x.html_record(17, "CareerLink", "https://www.careerlink.vn/tim-viec-lam/cong-nhan-san-xuat/3700001", PAGE)
assert rec["company"] == "Công Ty TNHH Mẫu Việt Nam" and rec["address"] == "Lô A1 KCN Quế Võ, Quế Võ, Bắc Ninh", rec
assert rec["salary_text"] == "8000000-10000000 VND MONTH" and rec["_deadline"] == "2026-12-31" and rec["_quantity"] == "20", rec
assert "0912 345 300" in rec["body"] and rec["_jsonld"], rec["body"]
line, has_contact = x.report(17, rec, set())
assert has_contact and "…300" in line and "0912" not in line and "입구 판정 ingest" in line, line
# 시간은 본문 문장('ca ngày 8h-17h')에만 있음 → 원문에는 있는데 못 읽은 것 = 추출 누락으로 나눠 표시
assert "원문 없음 -" in line and "추출 누락 ['근무시간']" in line, line

# 회사 이름 판정은 수집기에서 하지 않음 — 사이트 회사 칸은 그대로 넘기고 공통 판정(locationPrecheck.precheckCompany)이 정함(#1377 중복 규칙 제거)
hid = x.html_record(17, "CareerLink", "https://www.careerlink.vn/tim-viec-lam/ky-su/3700002", PAGE.replace("Công Ty TNHH Mẫu Việt Nam", "CareerLink&#39;s Client"))
assert hid["company"] == "CareerLink's Client" and "_hidden_company" not in hid and not hasattr(x, "HIDDEN_COMPANY"), hid

# 사이트 구조 칸(고용형태·마감)은 등록 입구 값으로 전달 — #1361 payload 실행에서 FULL_TIME·validThrough가 빠졌던 것
import marketplace_parse as mp
job = mp.to_ingest_job({k: val for k, val in rec.items() if not k.startswith("_")})
assert job["employment_type"] == "full_time" and job["application_deadline"] == "2026-12-31", job
assert x.site_employment(["FULL_TIME", "PART_TIME"]) is None and x.site_employment("INTERN") is None and x.site_employment(["full_time"]) == "full_time"
# 근무시간: 줄 나뉜 본문 먼저, 화면 글은 다음 소제목 앞에서 자름 — #1361 payload 실행의 '…Thứ Bảy TRÁCH NHIỆM CHÍNH: …'
assert x.label_value(x.HOURS, "* Thời gian làm việc: Giờ hành chính từ Thứ Hai - Thứ Bảy\n* TRÁCH NHIỆM CHÍNH:", "") == "Giờ hành chính từ Thứ Hai - Thứ Bảy"
assert x.label_value(x.HOURS, "", "Thời gian làm việc: Giờ hành chính từ Thứ Hai - Thứ Bảy TRÁCH NHIỆM CHÍNH: Lập kế hoạch") == "Giờ hành chính từ Thứ Hai - Thứ Bảy"
assert x.label_value(x.HOURS, "", "Thời gian làm việc: Từ 8:00 đến 17:00 * Quyền lợi") == "Từ 8:00 đến 17:00"
# '|'로 칸이 이어지는 화면 글(#872 실행 47058786103 Việc Làm Nhà Máy 'Giờ hành chính | Số lượng cần …')
assert x.label_value(x.HOURS, "", "Thời gian làm việc: Giờ hành chính | Số lượng cần tuyển: 2") == "Giờ hành chính"
# 사이트 마감 칸: ISO 그대로, 베트남 일-월-연은 순서만 바꿈(Hoteljob '15-12-2026'), 그 밖은 빈 값
assert x.site_date("2026-12-31T00:00:00+07:00") == "2026-12-31" and x.site_date("15-12-2026") == "2026-12-15" and x.site_date("02/01/2027") == "2027-01-02"
assert x.site_date("31-02-2027") == "" and x.site_date("Hạn: tháng 12") == "" and x.site_date(None) == ""
# 고용형태 표시: 사이트 칸이 직종('Bếp')이면 고용형태로 보이지 않음(등록 입구 값만)
r_b = dict(rec, employment_type=x.site_employment("Bếp"), _employment="Bếp")
assert "형태 Bếp" not in x.report(17, r_b, set())[0]

# 사이트 대표 번호는 업체 연락처가 아님 — 표시(report)와 등록 판정(body_contact·route_job·to_ingest_job)이 같은 값(첫 화면 번호 전체 숫자)으로 뺀다
_, c2 = x.report(17, rec, {"0912345300"})
assert not c2
# #872 PR #1418 후속(기존 39건 화면 글: Việc Làm Nhà Máy 바닥 'TƯ VẤN VÀ HỖ TRỢ ỨNG VIÊN … 091 668 0330', Timviec365 'Hotline: 0979.524.615' — 번호는 가짜):
# 첫 화면에 있는 사이트 자체 연락처만 든 연락 줄은 본문에 붙이지 않고, 본문에 있어도 등록 연락처로 쓰지 않는다.
import vieclamnhamay_probe as v
HOME = '<header><a href="tel:+84911222333">Hotline</a></header><footer>Liên hệ: 0911 222 333 · Mail: info@site-mau.vn · 0911 444 555</footer>'
site = v.site_contacts(HOME)
assert site == {"0911222333", "0911444555", "info@site-mau.vn"} and v.site_numbers(HOME) == {"…333", "…555"}, site
ONLY_SITE = PAGE.replace("Thông tin liên hệ Tên liên hệ: Phòng Nhân Sự 0912 345 300", "Liên hệ: 0911 222 333 info@site-mau.vn")
r_site = x.html_record(4, "Việc Làm Nhà Máy", "https://vieclamnhamay.vn/viec-lam/1-cong-nhan", ONLY_SITE, site)
assert "0911" not in r_site["body"] and r_site["_site_contacts"] == sorted(site), r_site["body"]
assert mp.route_job(r_site) == (mp.ROUTE_HOLD_REVIEW, mp.HOLD_NO_CONTACT) and mp.to_ingest_job(r_site)["employer_phone"] is None
r_nosite = x.html_record(4, "Việc Làm Nhà Máy", "https://vieclamnhamay.vn/viec-lam/1-cong-nhan", ONLY_SITE)  # 첫 화면을 모르면 예전대로(막지 않음)
assert "0911 222 333" in r_nosite["body"]
# 사이트 번호가 먼저 적히고 업체 번호가 뒤에 있으면 업체 번호를 쓴다(첫 번호를 그대로 쓰던 것)
mixed = dict(rec, body="Hotline hỗ trợ 0911 222 333. Liên hệ tuyển dụng: 0912 345 300", _site_contacts=sorted(site))
assert mp.body_contact(mixed) == "0912345300" and mp.to_ingest_job(mixed)["employer_phone"] == "0912345300"
assert x.report(4, mixed, set())[1] and "…333" not in x.report(4, mixed, set())[0]
# 등록 입구도 같은 판정 — 사이트 번호만 있는 공고는 위치 확인 전에 연락처 없음 보류(job_criteria.core_hold_reason)
import job_criteria
assert job_criteria.core_hold_reason(mp.to_ingest_job(r_site)) == "no_contact"

# JobPosting 없는 페이지(회사 소개·기사)는 공고가 아님 — #1358 실행의 Việc Làm Nhà Máy 회사 페이지·Timviec365 회사 페이지·CareerViet 기사
assert x.html_record(4, "Việc Làm Nhà Máy", "https://vieclamnhamay.vn/cong-ty-tnhh-emc-vina-26100",
                     "<title>Công Ty TNHH Emc Vina tuyển dụng 26100</title><p>Lương 8.000.000-10.000.000</p>") is None

# 급여 범위를 전화번호로 읽지 않음(공통 job_quality 규칙) — #1358 실행의 '…000' 오판
import vieclamnhamay_probe as v
assert v.PHONE.findall("Lương 8.000.000-10.000.000 VNĐ") == [] and [v.tail3(p) for p in v.PHONE.findall("Liên hệ 0912.345.300")] == ["…300"]

# 원문 없음 / 추출 누락 / 입구 뒤 확인
r3 = {"body": "Mô tả: đứng máy. Mức lương: thỏa thuận", "company": "", "address": ""}
assert x.missing_kind(r3, ["급여", "모집인원"]) == (["모집인원"], ["급여"])
assert x.gateway_risk(r3) == ["회사 이름 원문 읽기 필요(못 읽으면 no_company)", "주소 없음 → 위치 확인 실패 시 보류(location-hold)"]

import re
assert re.search(x.RENDER_SITES[12][3], "https://careerviet.vn/vi/tim-viec-lam/nhan-vien-kho.35C1B2A3.html")
assert not re.search(x.RENDER_SITES[12][3], "https://careerviet.vn/vi/talentcommunity/nghi-1-ngay-van-hoa.html")
assert re.search(x.RENDER_SITES[16][3], "https://glints.com/vn/opportunities/jobs/cong-nhan/8a1b2c3d-4e5f-6789-abcd-ef0123456789")
assert x.selected("") == list(x.DEFAULT_ORDER) and x.selected(" 17,4") == [17, 4] and x.selected("99") == []
assert sum(x.BUDGET.values()) == x.TOTAL_DETAILS == 20
assert isinstance(x.installed_chromium(), str)
assert x.payload("https://example.com/x-123456") == 1  # 모르는 주소는 열지 않음
# Muaban 단건 payload(2026-12-10): 세션 읽기(run_muaban_session)를 그 1건에만 — 세션 없음·공고 주소 아님은 열지 않음, 결과 1건만 보관 결과로
import io, contextlib, json as _json, os as _os, tempfile as _tf
_env = _os.environ.pop("MUABAN_SESSION", None)
assert x.payload("https://muaban.net/viec-lam/nhan-vien-kho-id71431287") == 1  # 세션 없음 → 번호 못 풂, 열지 않음
_os.environ["MUABAN_SESSION"] = "cookie=1"
_orig_init, _orig_run = x.session_init_script, x.run_muaban_session
x.session_init_script = lambda raw: "init" if raw else ""
assert x.payload("https://muaban.net/viec-lam/khong-co-id") == 1  # 공고 주소(-id숫자) 아님
_called = []
def _fake_run(budget, init, urls=None):
    _called.append((budget, init, urls))
    x.COLLECTED.append({"route": "ingest", "reason": "", "job": {"title": "NV kho", "employer_phone": "0912345678", "source_url": "https://muaban.net/a-id1", "source_text": "Liên hệ: 0912345678"}})
    return [("   · [3] NV kho | 회사 A", True)]
x.run_muaban_session = _fake_run
_out = _tf.mktemp(suffix=".json"); _os.environ["PAYLOAD_OUT"] = _out
_buf = io.StringIO()
with contextlib.redirect_stdout(_buf):
    assert x.payload("https://muaban.net/viec-lam/nhan-vien-kho-id71431287") == 0
assert _called == [(1, "init", ["https://muaban.net/viec-lam/nhan-vien-kho-id71431287"])], _called
assert _json.load(open(_out))["title"] == "NV kho"  # 공고 1건(객체) — 저장 잡이 그 1건만 저장
assert "0912345678" not in _buf.getvalue() and "…678" in _buf.getvalue() and "muaban.net/a-id1" not in _buf.getvalue(), _buf.getvalue()  # 번호 끝 3자리·원본 주소 안 찍음
x.session_init_script, x.run_muaban_session = _orig_init, _orig_run
x.COLLECTED.clear(); _os.environ.pop("PAYLOAD_OUT"); _os.remove(_out)
if _env is None:
    _os.environ.pop("MUABAN_SESSION")
else:
    _os.environ["MUABAN_SESSION"] = _env
# 원문 대조 재추출(#872 기존 39건): 지정 주소만 같은 읽기 함수로 다시 읽고 원문·구조 자료·추출값을 남김. 모르는 주소는 열지 않음
_get = v.get
v.get = lambda u: (200, HOME if u.endswith(".vn/") else PAGE)
a = x.audit_one("https://www.careerlink.vn/tim-viec-lam/cong-nhan-san-xuat/3700001")
assert a["site"] == 17 and a["raw"]["title"].startswith("[Bắc Ninh]") and "Phòng Nhân Sự" in a["text"], a
assert a["job"]["company"] == "Công Ty TNHH Mẫu Việt Nam" and a["route"] == ["ingest", ""] and "_text" not in a["record"], a
# 원문 대조·단건 payload도 정기 추출과 같이 첫 화면 자체 연락처를 뺀다(home_contacts 한 곳)
x._HOME_CONTACTS.clear()
v.get = lambda u: (200, HOME if u.endswith(".vn/") else ONLY_SITE)
a2 = x.audit_one("https://vieclamnhamay.vn/viec-lam/1-cong-nhan")
assert a2["route"] == [mp.ROUTE_HOLD_REVIEW, mp.HOLD_NO_CONTACT] and a2["job"]["employer_phone"] is None, a2["route"]
v.get = _get
x._HOME_CONTACTS.clear()
assert x.audit_one("https://example.com/x-1") == {"url": "https://example.com/x-1", "site": None, "error": "알려진 수집원 주소가 아님"}
# #872 Codex: 가린 번호는 연락처 집계에도 세지 않음(등록 판정과 같은 공통 추출), 차단된 사이트는 남은 주소를 읽지 않음, 번지에 성이 있어도 동·구 칸은 보존
masked = {**rec, "body": "Điện thoại: 0972 000000"}
assert x.report(1, masked, set())[1] is False and x.mp.route_job(masked) == ("hold_review", "no_contact")
assert v.contact_summary("<p>Điện thoại: 0972 000000</p>")["phones"] == []
calls = []
_ao = x.audit_one
x.audit_one = lambda u, f=None: calls.append(u) or {"url": u, "site": 17, "status": 403, "blocked": "403"}
_sleep = x.time.sleep
x.time.sleep = lambda s: None
x.audit(["https://www.careerlink.vn/a-1", "https://www.careerlink.vn/b-2", "https://vieclamnhamay.vn/c-3"])
assert calls == ["https://www.careerlink.vn/a-1", "https://vieclamnhamay.vn/c-3"], calls
x.audit_one, x.time.sleep = _ao, _sleep
addr = lambda a: x._addr({"jobLocation": [{"address": a}]})
assert addr({"streetAddress": "KCN Quế Võ, Bắc Ninh", "addressLocality": "Phương Liễu", "addressRegion": "Bắc Ninh"}) == "KCN Quế Võ, Bắc Ninh, Phương Liễu"
assert addr({"streetAddress": "91 Lĩnh Nam, Mai Động, Hoàng Mai, Hà Nội", "addressLocality": "Quận Hoàng Mai", "addressRegion": "Hà Nội"}) == "91 Lĩnh Nam, Mai Động, Hoàng Mai, Hà Nội"
assert addr({"streetAddress": "Km 9, Huyện Mê Linh, Thành phố Hà Nội", "addressRegion": "Bắc Ninh"}) == "Km 9, Huyện Mê Linh, Thành phố Hà Nội"
print("sites_extract: JSON-LD, contact block, ingest conversion, missing fields, budget passed")
# 2026-12-07: Vieclam.net은 박닌 목록에서 고르고, 한 수집원만 돌릴 때 budget=N으로 그 실행 상세 상한을 바꿀 수 있다(전체 20 상한 그대로)
assert x.HTML_SITES[2][2] == "https://vieclam.net/tuyen-dung-tai-bac-ninh"
assert "budget=" in open(x.__file__, encoding="utf-8").read()
print("sites_extract: Vieclam.net 박닌 목록·budget 시험 통과")
# 2026-12-07: 지역 목록 화면에만 있는 공고가 첫 화면에도 있는 전국 추천 공고보다 먼저(실행 47763670553 호찌민 12건 사례)
_src = open(x.__file__, encoding="utf-8").read()
assert "[u for u in listed if u not in urls] + [u for u in listed if u in urls]" in _src
print("sites_extract: 지역 목록 공고 우선 시험 통과")
# 2026-12-08: Muaban 연락처 진단(reveal) — 저장해 둔 세션을 localStorage로 넣는 스크립트(값 형식 검사, 잘못되면 빈 글자)
assert x.session_init_script("") == "" and x.session_init_script("not json") == "" and x.session_init_script('{"a":"b"}') == ""
_s = x.session_init_script('{"tokens":"{\\"1\\":\\"abc\\"}","token":"zzz","extra":"no"}')
assert "localStorage.setItem(\"tokens\"" in _s and "localStorage.setItem(\"token\"" in _s and "extra" not in _s
assert x.REVEAL_BUTTON.search("Hiện số") and x.new_numbers("Hiện số", "Liên hệ: 0848.818.867") == ["0848818867"]  # 번호 읽기는 공통 extract_phones(점 무시)
print("sites_extract: Muaban reveal 진단 세션 주입·버튼·번호 형식 시험 통과")
# 2026-12-08: Muaban 진단은 광고 요청이 끝나지 않아 networkidle이 45초 시간 초과(실행 48004725037) — domcontentloaded 뒤 대기
_rp = _src[_src.index("def reveal_probe"):]
assert 'wait_until="domcontentloaded"' in _rp and "networkidle\", timeout" not in _rp.split("def main")[0]
print("sites_extract: Muaban reveal 대기 기준 시험 통과")
# 2026-12-27: Chợ Tốt도 같은 진단으로 — 다른 사이트는 열지 않고, Muaban 로그인 세션은 Muaban에만 넣는다. 차단이면 누르기 전에 멈춘다
assert x.reveal_probe("https://example.com/1.htm") == 1
assert 'if host == "muaban.net" else ""' in _rp and _rp.index("v.blocked(") < _rp.index("reveal_on_page(pg)")
class _Layers:
    def count(self): return 1
    def nth(self, _i): return self
    def inner_text(self, **_k): return "Đăng nhập\n 0912 345 678"
assert x.layer_text(type("P", (), {"locator": lambda self, _s: _Layers()})()) == "Đăng nhập #### ### 678"
# 2026-12-08: Muaban 세션 수집 — 풀린 번호를 가려진 번호 자리에 넣어 기존 판정(본문 속 번호)이 그대로 읽게 한다
assert x.fill_revealed("Liên hệ: 084 881 **** gấp", "0848.818.867") == "Liên hệ: 0848.818.867 gấp"
assert x.fill_revealed("Liên hệ: 0848****** ", "0848.818.867") == "Liên hệ: 0848.818.867 "
assert x.fill_revealed("번호 없는 본문", "0848.818.867") == "번호 없는 본문" and x.fill_revealed(None, "0848.818.867") == ""
import marketplace_parse as _mp
_rec = _mp.normalize_muaban({"id": "1", "title": "t", "body": x.fill_revealed("Liên hệ: 084 881 ****", "0848.818.867")})
assert _mp.body_contact(_rec) == "0848818867"
os_env_before = x.os.environ.pop("MUABAN_SESSION", None)
assert x.session_init_script(x.os.environ.get("MUABAN_SESSION", "")) == ""  # 세션 없으면 로그인 없는 읽기(기존 경로) 그대로
print("sites_extract: Muaban 세션 수집(풀린 번호 반영) 시험 통과")

# 풀린 번호 반영: 본문에 가려진 번호가 없는 Muaban 상세(실행 48009778104)는 연락 줄로 덧붙인다
assert x.apply_revealed("Liên hệ: 084 881 **** gấp", "0848.818.867") == "Liên hệ: 0848.818.867 gấp"
assert x.apply_revealed("본문만\n", "0848.818.867") == "본문만\nLiên hệ: 0848.818.867" and x.apply_revealed("본문", "") == "본문"
_rec2 = _mp.normalize_muaban({"id": "2", "title": "t", "body": x.apply_revealed("Tuyển gấp kho", "0848.818.867")})
assert _mp.body_contact(_rec2) == "0848818867", _mp.body_contact(_rec2)

# 받는 곳 넘기기(#1503 7-2): 정기 운영 모드 + 받는 수집원(한국 제외) + 받기 전용 열쇠일 때만 받는 곳으로 보내고 옛 저장 준비 목록에는 넣지 않는다(한쪽만).
# 회사 이름 칸은 판독하지 않고 그대로 넘긴다 — 사이트 칸이 비었으면 '원문에서 읽으라'는 표시(_company_from_text)를 함께 보내 받는 곳(AI 판독)이 읽게 한다.
import intake_send as _s
_key = _os.environ.pop("INTAKE_RECEIVE_KEY", None)
_handed, _orig_send = [], _s.send
_read_ats = []
_s.send = lambda job, **kw: (_handed.append(job), _read_ats.append(kw.get("read_at")), {"kind": "done"})[2]
_market = lambda company: x.market_record({"source": "muaban", "source_id": "71", "source_url": "https://muaban.net/x-id71", "title": "NV kho", "company": company,  # noqa: E731
                                           "body": "Tuyển NV kho. LH 0912345678", "address": "Bắc Ninh", "salary_text": ""})
try:
    _os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40
    x.COLLECTED.clear(); x.HANDED.clear()
    x.HAND_OFF = False
    x.report(3, _market("A"), set())
    assert len(x.COLLECTED) == 1 and _handed == [], "추출 시험·단건 실행은 받는 곳으로 보내지 않는다"
    x.COLLECTED.clear(); x.HAND_OFF = True
    x.report(3, _market("A"), set())
    assert x.COLLECTED == [] and len(_handed) == 1 and x.HANDED == ["done"], "받는 수집원: 받는 곳으로만"
    assert _read_ats[0] and _read_ats[0].endswith("+00:00"), "원문을 읽은 시각을 함께 넘긴다(보낸 시각이 아님)"
    assert len(x.HANDED_DETAIL) >= 1 and x.HANDED_DETAIL[-1][0] == "done" and isinstance(x.HANDED_DETAIL[-1][1], int), "건별 판정 종류·걸린 초를 요약에 남긴다"
    assert _handed[0]["company"] == "A" and "_company_from_text" not in _handed[0] and _handed[0]["title"] == "NV kho"
    assert _handed[0].get("category") and _handed[0]["origin"] == "crawler" and _handed[0]["admin_hidden"] is False, "업종 분류는 옛 저장 단계와 같은 함수로 붙여 보낸다"
    x.report(3, _market(""), set())
    assert _handed[1]["company"] == "" and _handed[1]["_company_from_text"] is True, "회사 칸이 비면 원문에서 읽으라는 표시를 그대로 넘긴다(수집기가 이름을 지어내지 않음)"
    _os.environ.pop("INTAKE_RECEIVE_KEY")
    x.report(3, _market("A"), set())
    assert x.COLLECTED == [] and len(_handed) == 3, "열쇠 없는 실행도 넘기는 경로(send가 쌓아 두고 다음 실행에 다시) — 옛 목록으로 빠지지 않는다"
    # Chợ Tốt·일반 채용 사이트도 같은 한 곳(report)에서 넘어간다. 한국 수집원만 받는 곳으로 보내지 않는다.
    _os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40
    _other = lambda source: {**_market("A"), "source": source, "source_url": f"https://example.vn/{source}/viec-71"}  # noqa: E731
    x.COLLECTED.clear()
    x.report(1, _other("chotot"), set()); x.report(5, _other("site5"), set()); x.report(5, _other("korea_site"), set())
    assert [j["source"] for j in _handed[3:]] == ["chotot", "site5"] and len(x.COLLECTED) == 1, "베트남 수집원은 모두 받는 곳, 한국 수집원은 옛 저장 준비 목록"
finally:
    _s.send, x.HAND_OFF = _orig_send, False
    x.COLLECTED.clear(); x.HANDED.clear()
    _os.environ.pop("INTAKE_RECEIVE_KEY", None)
    if _key is not None:
        _os.environ["INTAKE_RECEIVE_KEY"] = _key
print("sites_extract: 받는 곳 넘기기(한국 제외·한쪽만) 시험 통과")

# 정기 운영 모드 첫머리(새 글 0건이어도): 못 보낸 글 다시 보내기 + 받는 곳 보류함 다시 확인 — 받기 전용 열쇠가 있을 때만
_calls, _orig_resend, _orig_retry = [], _s.resend, _s.retry_held
_s.resend = lambda *a, **k: (_calls.append("resend"), {"sent": 0, "refused": 0, "left": 0})[1]
_s.retry_held = lambda *a, **k: (_calls.append("retry_held"), ([], ""))[1]
_key = _os.environ.pop("INTAKE_RECEIVE_KEY", None)
try:
    x.recover_undelivered()
    assert _calls == [], "열쇠가 없으면 부르지 않는다"
    _os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40
    x.recover_undelivered()
    assert _calls == ["resend", "retry_held"], _calls
    import inspect as _inspect
    _src = _inspect.getsource(x.main)
    assert _src.index("recover_undelivered()") < _src.index("for num in order"), "새 글을 읽기 전에(새 글 0건이어도) 부른다"
    assert "INTAKE_RECEIVE_KEY" not in _inspect.getsource(x.recover_undelivered), "열쇠 유무는 intake_send.has_key 한 곳에서 읽는다"
finally:
    _s.resend, _s.retry_held = _orig_resend, _orig_retry
    _os.environ.pop("INTAKE_RECEIVE_KEY", None)
    if _key is not None:
        _os.environ["INTAKE_RECEIVE_KEY"] = _key
print("sites_extract: 정기 운영 첫머리 다시 보내기·보류함 다시 확인 시험 통과")

# 원문을 실제로 읽은 공고만 이미 본 기록(seen_state, 14일)에 — 차단·HTTP 오류·열기 전에 멈춘 공고는 다음 실행에서 다시
import json as _json, sys as _sys, tempfile as _tempfile
from pathlib import Path as _Path
import seen_state
st = _Path(_tempfile.mkdtemp()) / "seen.tsv"
_os.environ["CRAWL_SEEN_FILE"] = str(st)
json, sys = _json, _sys
# 공고를 꺼내 넘긴 것만 '본 공고'로 — HTTP 오류·차단·열기 전에 멈춘 공고·공고 객체를 못 꺼낸 상세(읽기 실패)·처리 중 오류는 다음 실행에서 다시.
# 예전 시험은 공고 객체가 없는 응답('D'·'{}')도 '본 공고'로 기대했다 — 읽기 실패 공고가 14일 동안 다시 안 열리던 결함(C-02)을 시험이 굳혔던 것.
import muaban_probe as _mb
import chotot_probe as _ct
_orig = (_mb.get, _mb.detail_links, _mb.is_blocked, x.time.sleep, _ct.get, x.report, x.mp.parse_muaban_detail, x.mp.parse_chotot_detail)
_reported: list = []
def _fake_report(num, rec, site):
    if rec.get("title") == "BOOM":
        raise RuntimeError("처리 중 오류")
    _reported.append(rec.get("title"))
    return ("line", False)
x.report = _fake_report
x.time.sleep = lambda s: None
# Muaban: m1 공고(넘김) · m2 HTTP 오류 · m3 차단(멈춤) · m4 못 염 / 순서를 바꿔 m5 읽기 실패 · m6 처리 중 오류도 본다
_mb.get = lambda url: (200, "LIST") if url == _mb.LIST_URL else ((500, "ERR") if url.endswith("/m2") else (200, "BLOCK" if url.endswith("/m3") else url[-2:]))
_mb.is_blocked = lambda status, text: text == "BLOCK"
x.mp.parse_muaban_detail = lambda html, ad_id: {"id": "1", "title": "NV kho", "body": ""} if html == "m1" else ({"id": "6", "title": "BOOM"} if html == "m6" else None)
_mb.detail_links = lambda page: ["https://m/m1", "https://m/m2", "https://m/m3", "https://m/m4"]
x.run_muaban(10)
_seen = seen_state.load_seen_hrefs(str(st))
assert "https://m/m1" in _seen and not {"https://m/m2", "https://m/m3", "https://m/m4"} & _seen, _seen  # m2 HTTP 오류·m3 차단(멈춤)·m4 못 염
_mb.detail_links = lambda page: ["https://m/m5", "https://m/m6"]
try:
    x.run_muaban(10)
    raise AssertionError("처리 중 오류는 밖으로 알린다(삼키지 않음)")
except RuntimeError:
    pass
_seen = seen_state.load_seen_hrefs(str(st))
assert "https://m/m5" not in _seen and "https://m/m6" not in _seen, _seen  # 읽기 실패·처리 중 오류는 '본 공고'가 아니다
# Chợ Tốt: 91 공고(넘김) · 92 HTTP 오류 · 93 차단 문구 · 94 공고 객체 없음('{}' — 읽기 실패)
x.mp.parse_chotot_detail = _orig[7]
_list = json.dumps({"ads": [{"list_id": n, "region_name": "Bắc Ninh"} for n in (91, 92, 93, 94)]})
_ct.get = lambda url: (200, _list) if "?" in url else ((403, "") if url.endswith("/92") else (200, "captcha" if url.endswith("/93") else (
    json.dumps({"ad": {"list_id": 91, "subject": "NV kho", "body": "x"}}) if url.endswith("/91") else "{}")))
x.run_chotot(10)
_seen = seen_state.load_seen_hrefs(str(st))
assert f"{_ct.GATEWAY}/91" in _seen and not {f"{_ct.GATEWAY}/{n}" for n in (92, 93, 94)} & _seen, _seen
# 일반 채용 사이트(read_details — HTML·그린 화면 공통): 공고 페이지는 넘긴 뒤 '본 공고', 공고 아님(회사·기사 페이지)은 읽은 페이지라 기존대로 제외 기록,
# HTTP 오류·차단(멈춤)·그 뒤 못 연 상세는 다음 실행에서 다시(C-01)
_orig_html = x.html_record
x.html_record = lambda num, name, u, pg, site: {"title": "NV kho"} if pg == "JOB" else None
_pages = {"https://h/1": (200, "JOB"), "https://h/2": (200, "COMPANY"), "https://h/3": (500, "ERR"), "https://h/4": (403, "BLOCK"), "https://h/5": (200, "JOB")}
_orig_blocked = x.v.blocked
x.v.blocked = lambda status, text: "403" if status == 403 else ""
_rows = x.read_details(9, "Mẫu", list(_pages), set(), lambda u: _pages[u])
_seen = seen_state.load_seen_hrefs(str(st))
assert {"https://h/1", "https://h/2"} <= _seen and not {"https://h/3", "https://h/4", "https://h/5"} & _seen, _seen
assert any("공고 아님" in line for line, _ in _rows) and any("멈춤" in line for line, _ in _rows), _rows
x.html_record, x.v.blocked = _orig_html, _orig_blocked
# Muaban 세션 읽기(브라우저): s1 공고(넘김) · s0 읽기 실패 · s2 HTTP 오류로 멈춤 · s3 못 염
import types as _types
class _Resp:
    def __init__(self, status): self.status = status
class _Page:
    def __init__(self): self.url = ""
    def goto(self, url, **_k): self.url = url; return _Resp(502 if url.endswith("/s2") else 200)
    def wait_for_timeout(self, _ms): pass
    def content(self): return self.url[-2:]
    def get_by_role(self, *_a, **_k): return _types.SimpleNamespace(count=lambda: 0)
class _Browser:
    def new_context(self, **_k): return _types.SimpleNamespace(add_init_script=lambda _s: None, new_page=_Page)
    def close(self): pass
class _PW:
    def __enter__(self): return self
    def __exit__(self, *a): return False
_orig_pw, _orig_launch = sys.modules.get("playwright.sync_api"), x.launch_browser
sys.modules["playwright.sync_api"] = _types.SimpleNamespace(sync_playwright=_PW)
x.launch_browser = lambda p: _Browser()
x.mp.parse_muaban_detail = lambda html, ad_id: {"id": "1", "title": "NV kho", "body": ""} if html == "s1" else None
x.run_muaban_session(10, "init", ["https://m/s1", "https://m/s0", "https://m/s2", "https://m/s3"])
_seen = seen_state.load_seen_hrefs(str(st))
assert "https://m/s1" in _seen and not {"https://m/s0", "https://m/s2", "https://m/s3"} & _seen, _seen
x.launch_browser = _orig_launch
if _orig_pw is None:
    del sys.modules["playwright.sync_api"]
else:
    sys.modules["playwright.sync_api"] = _orig_pw
_mb.get, _mb.detail_links, _mb.is_blocked, x.time.sleep, _ct.get, x.report, x.mp.parse_muaban_detail, x.mp.parse_chotot_detail = _orig
del _os.environ["CRAWL_SEEN_FILE"]
print("sites_extract: 원문을 읽은 공고만 이미 본 기록 시험 통과")

# Muaban 번호 보기(C-11): 번호 읽기는 공통 extract_phones(10자리 휴대폰·11자리 유선), 버튼이 든 연락 칸 안의 새 번호만, 둘 이상이면 고르지 않는다
assert x.new_numbers("Liên hệ 0912 345 *** Hiện số", "Liên hệ 0912345678") == ["0912345678"], "띄어쓰기 없는 10자리 휴대폰(예전 정규식이 놓침)"
assert x.new_numbers("Hiện số", "Điện thoại: 023.636.56136") == ["02363656136"], "11자리 유선"
assert x.new_numbers("Hiện số", "0912345678 / 0987654321") == ["0912345678", "0987654321"]
assert x.new_numbers("Hotline 0909123456 Hiện số", "Hotline 0909123456 0912345678 0912345678") == ["0912345678"], "누르기 전 번호·같은 번호 반복은 뺀다"
class _Box:
    def __init__(self, page): self.page, self.first = page, self
    def inner_text(self, **_k): return self.page.box[self.page.clicked]
    def count(self): return 1
class _Btn:
    def __init__(self, page): self.page, self.first = page, self
    def count(self): return 1
    def evaluate(self, script): assert script == x.MARK_CONTACT_BOX; self.page.marked = True
    def click(self, **_k): self.page.clicked = True
class _RevealPage:
    def __init__(self, box_before, box_after, body_after):
        self.box, self.body, self.clicked, self.marked = {False: box_before, True: box_after}, body_after, False, False
    def get_by_role(self, *_a, **_k): return _Btn(self)
    def locator(self, sel): assert sel == "[data-jobi-contact]" and self.marked; return _Box(self)
    def inner_text(self, _sel): return self.body
    def wait_for_timeout(self, _ms): pass
assert x.reveal_on_page(_RevealPage("Hiện số", "0912345678", "Hotline 1900 0912345678 0987000111")) == ["0912345678"]
assert x.reveal_on_page(_RevealPage("Hiện số", "Hiện số", "Liên hệ quảng cáo 0987654321")) == [], "화면 다른 곳(광고·옆 공고)에 나타난 번호는 보지 않는다"
assert len(x.reveal_on_page(_RevealPage("Hiện số", "0912345678 / 0987654321", ""))) == 2
# 2026-12-27 Chợ Tốt(실행 52035467396): 안내 창이 버튼을 덮어 마우스 누르기가 시간 초과면 같은 버튼을 키보드로 한 번
class TimeoutError_(Exception): pass
TimeoutError_.__name__ = "TimeoutError"
class _CoveredBtn(_Btn):
    def click(self, **_k): raise TimeoutError_()
    def focus(self): self.page.focused = True
class _CoveredPage(_RevealPage):
    def get_by_role(self, *_a, **_k): return _CoveredBtn(self)
    @property
    def keyboard(self): return self
    def press(self, key): self.clicked = key == "Enter" and self.focused
assert x.reveal_on_page(_CoveredPage("Hiện số 036391****", "0912345678", "")) == ["0912345678"]
# 세션 읽기: 연락 칸에 새 번호가 둘이면 아무거나 고르지 않고 가려진 번호 그대로, 하나면 본문에 반영
_bodies: list = []
_orig_rv, _orig_rep = x.reveal_on_page, x.report
x.report = lambda num, rec, site: (_bodies.append(rec.get("body")), ("line", False))[1]
x.mp.parse_muaban_detail = lambda html, ad_id: {"id": "1", "title": "NV kho", "body": "Liên hệ 0912 345 ***"}
sys.modules["playwright.sync_api"] = _types.SimpleNamespace(sync_playwright=_PW)
x.launch_browser = lambda p: _Browser()
try:
    x.reveal_on_page = lambda pg: ["0912345678", "0987654321"]
    x.run_muaban_session(1, "init", ["https://m/s1"])
    x.reveal_on_page = lambda pg: ["0912345678"]
    x.run_muaban_session(1, "init", ["https://m/s1"])
finally:
    x.reveal_on_page, x.report, x.launch_browser, x.mp.parse_muaban_detail = _orig_rv, _orig_rep, _orig_launch, _orig[6]
    if _orig_pw is None:
        del sys.modules["playwright.sync_api"]
    else:
        sys.modules["playwright.sync_api"] = _orig_pw
assert "0912 345 ***" in _bodies[0] and "0987654321" not in _bodies[0], _bodies
assert "0912345678" in _bodies[1], _bodies
print("sites_extract: 번호 보기 연락 칸·후보 둘이면 고르지 않음 시험 통과")
