"""Offline quality tests for crawler classification and payload shaping."""

from __future__ import annotations

import sys

import classifier
from job_criteria import deadline_passed as is_expired  # #973: 마감 판정은 job_criteria 한 곳(job_quality.is_expired는 입구로 합치며 지움)
import job_quality
from classifier import classify, map_to_new_taxonomy
from job_quality import (
    canonical_job_key,
    classify_work_location_candidate,
    compute_all_locations_c1_verified,
    compute_job_updates,
    detect_explicit_urgent_hiring,
    extract_salary_from_text,
    extract_work_hours_free_text,
    gate_auto_publish,
    guess_all_provinces_from_text,
    guess_province_from_text,
    guess_work_location_provinces,
    has_application_path,
    has_excluded_money_terms,
    looks_like_location,
    normalize_location,
    normalize_salary,
    split_work_locations,
    validate_job_payload,
)


def assert_equal(actual, expected, label: str) -> None:
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")


def assert_true(value, label: str) -> None:
    if not value:
        raise AssertionError(label)


def assert_false(value, label: str) -> None:
    if value:
        raise AssertionError(label)


def test_classifier() -> None:
    cases = [
        ("Nhân Viên Pha Chế Highlands Coffee", "Highlands", "", "cafe"),
        ("Phụ Bếp Nhà Hàng Hải Sản", "Quán Hải Sản 999", "", "restaurant"),
        ("Phục Vụ Bàn Jollibee Part-time", "Jollibee", "", "restaurant"),
        ("Thu Ngân Siêu Thị WinMart", "WinCommerce", "", "retail"),
        ("Nhân Viên Bán Hàng Cửa Hàng Tiện Lợi", "Circle K", "", "retail"),
        ("Công Nhân Sản Xuất Nhà Máy", "Samsung Bắc Ninh", "", "factory"),
        ("Nhân Viên Đóng Gói KCN Bình Dương", "ABC Mfg", "", "factory"),
        ("Tài Xế Giao Hàng GrabFood", "Grab", "", "delivery"),
        ("Nhân Viên Kho Part-time", "Lazada", "", "delivery"),
        ("Nhân Viên Vệ Sinh Văn Phòng", "CleanPro", "", "cleaning"),
        ("Giúp Việc Nhà Bán Thời Gian", "", "", "cleaning"),
        ("Nhân Viên Nhập Liệu Part-time", "Cty ABC", "", "office"),
        ("Trực Tổng Đài CSKH Ca Tối", "Call Center 24h", "", "office"),
        ("Telesale Part-time Buổi Tối", "Edu Online", "", "office"),
        ("Admin Bán Hàng Trực Page Facebook", "Shop Online", "", "office"),
        ("Lễ Tân Văn Phòng Part-time", "Spa ABC", "", "office"),
        ("Senior Developer Python", "Tech Co", "", "other"),
        ("Giám Đốc Kinh Doanh", "Corp X", "", "other"),
        ("Kế Toán Trưởng", "Tập Đoàn Y", "", "other"),
        ("Nhân Viên Sale Cửa Hàng Tiện Lợi", "GS25", "", "retail"),
    ]
    for title, company, description, expected in cases:
        assert_equal(classify(title, company, description), expected, title)

    # 실사례 회귀(2026-09-06, GPT 독립검증 — vieclam24h-new10-round2.zip에서
    # 발견): "Nhân Viên Kỹ Thuật Điện Tử"(전자기기 수리 기술직)의 실제 본문
    # 문장 그대로("...cho các dòng smartphone phổ biến: iPhone, Samsung,
    # Xiaomi..."). ascii_key 정규화 후 "phổ biến"(흔한/보편적)의 "phổ"가
    # "phở"(쌀국수)와 똑같이 "pho"로 접혀, 예전 _RESTAURANT의 단독 "pho\b"
    # 매칭이 이 전자기기 공고를 restaurant로 오분류했다.
    real_electronics_repair_title = "Nhân Viên Kỹ Thuật Điện Tử"
    real_electronics_repair_desc = (
        "Thao tác kỹ thuật: Chẩn đoán chính xác tình trạng thiết bị; thực hiện tháo ráp, "
        "thay thế linh kiện (màn hình, pin, vỏ, camera...) cho các dòng smartphone phổ biến: "
        "iPhone, Samsung, Xiaomi,..."
    )
    assert_equal(
        classify(real_electronics_repair_title, "Công Ty TNHH Giá Kho Group", real_electronics_repair_desc),
        "factory",
        "실제 전자기기 수리 기술직 — 본문의 'phổ biến'이 'phở'로 오인돼 restaurant로 잘못 분류되면 안 됨"
        "(제목의 'nhân viên kỹ thuật'로 인해 기존 규칙대로 factory가 정상 결과임)",
    )

    # 양성 fixture: 실제 쌀국수/식당 공고는 계속 restaurant로 분류돼야 한다.
    # (1) 제목/회사명에 "phở"가 바로 있는 경우(가장 흔한 실제 패턴).
    assert_equal(
        classify("Nhân Viên Bán Phở", "Phở Hà Nội 24", ""),
        "restaurant",
        "title/company에 'phở'가 직접 있으면 여전히 restaurant로 분류돼야 함",
    )
    # (2) 제목/회사명은 다른 _RESTAURANT 키워드와 전혀 무관한 일반 문구이고,
    # 본문의 실제 쌀국수 메뉴 결합("phở bò"/"phở gà")만으로 음식임을 알 수
    # 있는 경우 — _RESTAURANT의 다른 키워드가 우연히 함께 매칭되지 않도록
    # 제목/회사명을 완전히 중립적으로 구성해 이 결합 규칙 자체만 검증한다.
    assert_equal(
        classify("Nhân Viên Tổng Hợp", "Công Ty TNHH ABC", "Chuyên các món phở bò, phở gà truyền thống."),
        "restaurant",
        "본문의 'phở bò/phở gà' 같은 구체적 쌀국수 메뉴 결합은 여전히 restaurant 근거로 인정돼야 함",
    )

    # 실사례 회귀(2026-09-06, GPT 독립검증 — vieclam24h-blind-final10.zip
    # 표본 9에서 실제 발견): title 끝 "...Thẩm Định Giá"("...tham dinh gia")
    # 와 company 시작 "Công Ty..."("cong ty...")가 f"{title} {company}"로
    # 이어붙으며 공백 하나만 사이에 두고 "gia cong"(제조업 "가공")이 우연히
    # 만들어져 factory로 오분류됐다 — 실제 원문 어디에도 "gia công"이라는
    # 표현은 없다(제목과 회사명이 서로 다른 필드일 뿐).
    assert_equal(
        classify("Thực Tập Sinh Thẩm Định Giá", "Công Ty CP TM DV Và Tư Vấn Hồng Đức", ""),
        "other",
        "실제 감정평가 인턴 — title 끝 'Định Giá' + company 시작 'Công Ty'가 "
        "필드 경계를 넘어 'gia công'으로 오인돼 factory로 분류되면 안 됨",
    )
    # 양성 fixture: 한 필드 "안에" 실제 "gia công"이 있는 제조업 공고는
    # 여전히 factory로 분류돼야 한다(필드 경계 보호가 필드 내부의 정상
    # 매칭까지 깨뜨리면 안 됨을 확인).
    assert_equal(
        classify("Nhân Viên Gia Công Cơ Khí", "Công Ty TNHH Sản Xuất ABC", ""),
        "factory",
        "제목 한 필드 안에 실제 'gia công'이 있으면 여전히 factory로 분류돼야 함",
    )
    assert_equal(
        classify("Nhân Viên Vận Hành", "Công Ty Gia Công May Mặc XYZ", ""),
        "factory",
        "회사명 한 필드 안에 실제 'gia công'이 있으면 여전히 factory로 분류돼야 함",
    )

    # 2026-09-05 사용자 지시로 제거: classifier.is_blacklisted()가 직급
    # (팀장/부장/이사/대표)·전문성(IT/법률/의료/교육/부동산)만으로 정상
    # 공고를 수집 단계에서 제외하던 실사례 오제외(vieclam24h-new10-
    # independent.zip 표본에서 발견 — "Kế Toán Trưởng" 2건, "Trưởng Phòng
    # Kinh Doanh..." 1건)를 고쳤다. is_blacklisted() 자체가 crawl_topcv.py
    # 에서 삭제됐으므로 이 위치의 관련 단정문도 제거한다 — "Senior
    # Developer Python"/"Kế Toán Trưởng" 등이 여전히 category='other'로
    # 분류되는지는 위 cases에서 이미 확인됨(수집 제외가 아니라 카테고리
    # 분류일 뿐). 실제 수집 제외 여부는 crawl_topcv.py --dry-run-urls로
    # 실제 3개 URL을 재확인해 검증(순수 함수 레벨에서는 더 이상 테스트할
    # is_blacklisted 로직이 없음).


def test_quality_helpers() -> None:
    assert_equal(normalize_salary("  Thoả thuận  "), "Thỏa thuận", "salary agreement")
    assert_equal(normalize_salary("300 triệu/tháng"), "Thỏa thuận", "unrealistic salary cap")
    assert_equal(normalize_salary("8 - 12 triệu/tháng"), "8 - 12 triệu/tháng", "normal salary")
    assert_equal(
        extract_salary_from_text("Quyền lợi: Thu nhập từ 8 - 12 triệu/tháng + phụ cấp"),
        "Thu nhập từ 8 - 12 triệu/tháng",
        "salary extracted from detail text",
    )
    assert_equal(normalize_location("Địa điểm: Bình Dương"), "Bình Dương", "location prefix")
    assert_true(is_expired("2026-08-21", today="2026-08-22"), "expired deadline")
    assert_false(is_expired("2026-08-23", today="2026-08-22"), "future deadline")
    assert_equal(
        canonical_job_key("Nhân viên Đóng gói!!!", "Công ty Ánh Dương"),
        canonical_job_key("Nhan vien dong goi", "Cong ty Anh Duong"),
        "canonical key removes accents and punctuation",
    )
    # 2026-09-05 사용자 지시로 정정(vieclam24h-blind-10 독립검증에서 표본
    # 3/4/8 오탐 실사례 발견): "công nợ"가 본문(description)에만 있고
    # 제목/직종에 추심 전담 어근 조합이 없으면 더 이상 제외 근거가 아니다
    # — 주문·납품·영업·회계 업무의 일반적인 일부(theo dõi/quản lý/đối chiếu/
    # thu hồi + công nợ)로 허용한다. 이 텍스트는 실제 title이 아니라
    # description 위치에서 검사돼야 새 정책의 의미가 맞다.
    assert_false(
        has_excluded_money_terms(description="Theo dõi đơn hàng và quản lý, thu hồi công nợ theo quy định công ty."),
        "'thu hồi công nợ' in description only (not title/category) must now be ALLOWED — normal order/sales/accounting duty",
    )
    assert_false(
        has_excluded_money_terms(description="Nhân viên bán hàng cửa hàng tiện lợi, nhận ca linh hoạt."),
        "normal retail jobs should remain allowed",
    )


def test_payload_validation() -> None:
    good_job = {
        "title": "Nhân Viên Đóng Gói KCN Bình Dương",
        "company": "Công ty Ánh Dương",
        "location": "Bình Dương",
        "salary": "8 - 12 triệu/tháng",
        "description": "[source:vieclam24h] ## Mô tả công việc\nĐóng gói hàng hóa",
        "category": "san_xuat_xay_dung",
        "posted_at": "2026-08-22",
        "urgent": False,
        "employer_phone": "",
        "application_deadline": "2026-09-01",
        "active": True,
        "origin": "crawler",
        "admin_hidden": False,
        "image_url": None,
    }
    assert_equal(validate_job_payload(good_job, today="2026-08-22"), [], "good payload")

    bad_job = {**good_job, "description": "missing source", "category": "security"}
    errors = validate_job_payload(bad_job, today="2026-08-22")
    assert_true("missing source tag: vieclam24h" in errors, "missing source tag error")
    assert_true("invalid category: security" in errors, "invalid category error")

    expired_job = {**good_job, "application_deadline": "2026-08-21"}
    # #973: 마감 지남은 품질 오류가 아니다 — 새 공고는 등록 입구가 원문과 함께 보류함에 남긴다(test_ingest_gateway), 기존 공고 갱신은 upsert_job_record가 막는다.
    assert_false("deadline is expired" in validate_job_payload(expired_job, today="2026-08-22"), "expired job is not dropped here (kept by the ingest entrance)")
    deadline_day_job = {**good_job, "application_deadline": "2026-08-22"}
    assert_false("deadline is expired" in validate_job_payload(deadline_day_job, today="2026-08-22"), "the deadline day itself is not expired")

    # 2026-09-05 사용자 지시로 정정(실사례 오탐 — vieclam24h-blind-10 독립검증
    # 표본 3): 제목이 일반 영업직이고 "thu hồi công nợ"가 본문에만(주문·납품
    # 업무의 일부로) 있으면 더 이상 제외되면 안 된다. 이 fixture는 표본 3의
    # 실제 모양(철강 영업, 제목에 추심 언어 없음, 본문에 "quản lý, thu hồi
    # công nợ")을 그대로 축소 재현한다.
    normal_sales_job_with_debt_mention_in_body = {
        **good_job,
        "title": "NV Kinh Doanh Tôn Thép",
        "description": "[source:vieclam24h] Theo dõi đơn hàng, quản lý và thu hồi công nợ theo quy định công ty.",
        "category": "quan_ly_ban_hang",
    }
    errors_for_normal_sales = validate_job_payload(normal_sales_job_with_debt_mention_in_body, today="2026-08-22")
    assert_true(
        not any(e.startswith("excluded money/debt collection job") for e in errors_for_normal_sales),
        f"title has no debt-collection stems and 'công nợ' is only in the body -> must NOT be excluded, got errors={errors_for_normal_sales!r}",
    )

    # 실제 추심 전담 공고는 제목 자체에 어근 조합이 있으므로 계속 제외돼야 한다.
    real_debt_collector_job = {
        **good_job,
        "title": "Nhân Viên Thu Hồi Nợ",
        "description": "[source:vieclam24h] Gọi điện nhắc khách hàng thanh toán khoản vay quá hạn.",
        "category": "van_phong",
    }
    errors_for_collector = validate_job_payload(real_debt_collector_job, today="2026-08-22")
    assert_true(
        any(e.startswith("excluded money/debt collection job") for e in errors_for_collector),
        f"title itself is a dedicated debt-collector role ('Thu Hồi Nợ') -> must still be excluded, got errors={errors_for_collector!r}",
    )


def test_debt_collection_quality_filter_fix() -> None:
    """2026-09-05 사용자 지시 — vieclam24h-blind-10.zip 독립검증에서 발견된
    3건의 실제 오제외(표본 3/4/8)를 고정 fixture로 재현하고, 정정된 규칙
    (title/category에서만 어근 조합 검사, description은 절대 근거로 안 씀)
    이 그 3건은 통과시키면서 진짜 추심 전담 공고 3건(제목 자체에 어근 조합이
    있음)은 여전히 막는지 확인한다. 특정 표본 번호/URL/회사명을 예외처리하는
    코드가 아니라 job_quality.py의 공통 규칙만으로 이 결과가 나와야 한다."""

    def _minimal_job(title: str, description: str, category: str = "van_phong") -> dict:
        return {
            "title": title,
            "company": "Công Ty TNHH Test",
            "location": "TP.HCM",
            "salary": "10 - 15 triệu",
            "description": f"[source:vieclam24h] {description}",
            "category": category,
            "posted_at": "2026-09-05",
            "urgent": False,
            "employer_phone": "0901234567",
            "application_deadline": "2026-09-30",
            "active": True,
            "origin": "crawler",
            "admin_hidden": False,
            "image_url": None,
        }

    def _assert_not_money_excluded(job: dict, label: str) -> None:
        errors = validate_job_payload(job, today="2026-09-05")
        assert_true(
            not any(e.startswith("excluded money/debt collection job") for e in errors),
            f"{label}: must NOT be excluded, got errors={errors!r}",
        )

    def _assert_money_excluded(job: dict, label: str) -> None:
        errors = validate_job_payload(job, today="2026-09-05")
        assert_true(
            any(e.startswith("excluded money/debt collection job") for e in errors),
            f"{label}: must be excluded, got errors={errors!r}",
        )

    # ── 실제 오탐 3건(vieclam24h-blind-10.zip crawler_dry_run.json에서 그대로
    # 가져온 title/category/description — 요약·교정 없음) ──
    sample_3 = _minimal_job(
        "Nhân Viên Kinh Doanh Tôn Thép - Không Yêu Cầu Kinh Nghiệm - Lương Cứng Upto 10Tr",
        "Theo dõi đơn hàng, tiến độ giao hàng, phối hợp xử lý các vấn đề phát sinh và quản lý, thu hồi công nợ theo quy định công ty.",
        category="quan_ly_ban_hang",
    )
    _assert_not_money_excluded(sample_3, "sample_3 (steel sales, 'thu hồi công nợ' only in body)")

    sample_4 = _minimal_job(
        "Chuyên Viên Kinh Doanh Phụ Gia & Nguyên Liệu Thực Phẩm",
        "Báo giá, đàm phán, ký kết hợp đồng và theo dõi đơn hàng, công nợ",
        category="van_phong",
    )
    _assert_not_money_excluded(sample_4, "sample_4 (food additive sales, 'công nợ' only in body)")

    sample_8 = _minimal_job(
        "Kế Toán Tổng Hợp",
        "Theo dõi và quản lý công nợ",
        category="van_phong",
    )
    _assert_not_money_excluded(sample_8, "sample_8 (general accountant, 'quản lý công nợ' only in body)")

    # ── 제목 자체가 추심 전담인 경우는 계속 제외돼야 한다(고정 테스트) ──
    _assert_money_excluded(
        _minimal_job("Nhân viên thu hồi nợ", "Công việc văn phòng thông thường."),
        "title='Nhân viên thu hồi nợ'",
    )
    _assert_money_excluded(
        _minimal_job("Chuyên viên xử lý nợ xấu", "Công việc văn phòng thông thường."),
        "title='Chuyên viên xử lý nợ xấu'",
    )
    _assert_money_excluded(
        _minimal_job("Cộng tác viên nhắc nợ khoản vay", "Công việc văn phòng thông thường."),
        "title='Cộng tác viên nhắc nợ khoản vay'",
    )

    # ── 제목은 일반 영업/사무직이고 본문에만 công nợ가 있는 합성 케이스
    # (실 표본과 별개로, 규칙 자체를 직접 확인) ──
    _assert_not_money_excluded(
        _minimal_job("Nhân viên kinh doanh khu vực", "Đối chiếu và theo dõi công nợ khách hàng hàng tháng."),
        "generic sales title, 'đối chiếu/theo dõi công nợ' only in body",
    )

    # ── "đối"(대조, 허용)와 "đòi"(독촉, 제외) ascii_key 충돌 방지 확인 —
    # "đối chiếu công nợ"가 제목에 있어도 오제외되면 안 된다(둘 다
    # ascii_key 정규화 후 "doi"가 되므로, 근접거리를 좁게 잡아 구분해야 함).
    _assert_not_money_excluded(
        _minimal_job("Nhân viên đối chiếu công nợ", "Thực hiện đối chiếu số liệu công nợ với khách hàng."),
        "title='Nhân viên đối chiếu công nợ' (đối/reconcile, not đòi/collect) must NOT be excluded",
    )

    # ── 실사례 회귀(2026-09-05, GPT 독립검증 — vieclam24h-new10-independent.zip
    # 표본 2에서 실제 발견된 오제외): "Xử Lý Nước [Hà Nội]"(수처리 시스템 유지
    # 보수)가 ascii_key 정규화 후 "xu ly nuoc ha noi"가 되는데, 예전 코드는
    # target "no"를 부분 문자열로만 찾아 "Hà Nội" → "ha noi"의 앞 두 글자
    # "no"(사실은 "nội"의 일부)에 우연히 걸려 "xu ly...no"로 오판정했다 —
    # "nợ"(빚)와 아무 관련 없는 "Hà Nội"라는 지명일 뿐이다. 독립 단어 경계
    # 없이 부분 문자열만 보던 설계 결함이 원인.
    _assert_not_money_excluded(
        _minimal_job(
            "Kỹ Thuật Viên Bảo Trì Hệ Thống Xử Lý Nước [Hà Nội]",
            "Bảo trì, vận hành hệ thống xử lý nước thải, nước cấp cho nhà máy.",
        ),
        "title='Kỹ Thuật Viên Bảo Trì Hệ Thống Xử Lý Nước [Hà Nội]' — "
        "'Xử lý nước'/'Hà Nội' must NOT collide with the 'nợ' root as a substring",
    )
    _assert_not_money_excluded(
        _minimal_job("Kỹ Sư Vận Hành Hệ Thống Xử Lý Nước Thải", "Vận hành hệ thống xử lý nước thải công nghiệp."),
        "title contains 'xử lý nước thải' (wastewater treatment) — must NOT be excluded",
    )
    _assert_not_money_excluded(
        _minimal_job("Nhân Viên Kinh Doanh Khu Vực Hà Nội", "Chăm sóc khách hàng khu vực Hà Nội."),
        "title contains plain 'Hà Nội' as a location — must NOT be excluded",
    )

    # ── 이 수정 이후에도 실제 추심 전담 제목은 계속 제외돼야 한다(사용자
    # 지시로 명시된 전체 목록, 부분 문자열이 아닌 단어경계 매칭으로도 여전히
    # 잡혀야 함) ──
    _assert_money_excluded(
        _minimal_job("Chuyên viên xử lý nợ", "Công việc văn phòng thông thường."),
        "title='Chuyên viên xử lý nợ' (no 'xấu' suffix) must still be excluded",
    )
    _assert_money_excluded(
        _minimal_job("Nhân viên nhắc nợ", "Công việc văn phòng thông thường."),
        "title='Nhân viên nhắc nợ' must still be excluded",
    )
    _assert_money_excluded(
        _minimal_job("Field Collection Specialist", "Công việc văn phòng thông thường."),
        "title='Field Collection Specialist' must still be excluded",
    )


def test_work_locations() -> None:
    # Regression fixture for local_jobs id 3981 (Vieclam24h original) — this is
    # the exact raw text captured live from the real detail page's DOM via
    # fetch_job_detail's generic section walker (no <li> tags in this section,
    # so no "• " bullets; each row is "<province>:<address>" with no space
    # around the colon). The QTSC Building 1 company HQ address lives under a
    # different heading and is never part of this text.
    section_3981 = (
        "TP.HCM:OfficeHaus, 32 Tân Thắng, Phường Tân Sơn Nhì, Tân Phú\n"
        "TP.HCM:Onehub Saigon Tower 1 - Đường D1, Khu Công Nghệ Cao, "
        "Phường Tăng Nhơn Phú, Thủ Đức"
    )
    locations = split_work_locations(section_3981)
    assert_equal(len(locations), 2, "job 3981 must yield exactly 2 work locations")
    assert_equal(
        locations[0],
        "OfficeHaus, 32 Tân Thắng, Phường Tân Sơn Nhì, Tân Phú",
        "job 3981 location 1",
    )
    assert_equal(
        locations[1],
        "Onehub Saigon Tower 1 - Đường D1, Khu Công Nghệ Cao, Phường Tăng Nhơn Phú, Thủ Đức",
        "job 3981 location 2",
    )
    assert_true(
        not any("QTSC" in loc for loc in locations),
        "job 3981 must never include the QTSC Building 1 company HQ address",
    )

    # Re-running on the same input must be stable (idempotent regression check).
    assert_equal(
        split_work_locations(section_3981),
        locations,
        "job 3981 result must stay stable across repeated runs",
    )

    # Non-list single-paragraph address still yields exactly one location.
    assert_equal(
        split_work_locations("123 Đường Lê Lợi, Phường Bến Nghé, Quận 1"),
        ["123 Đường Lê Lợi, Phường Bến Nghé, Quận 1"],
        "single-paragraph address",
    )

    # Boilerplate-only / empty section yields no fabricated location.
    assert_equal(split_work_locations("Xem bản đồ"), [], "map CTA noise filtered out")
    assert_equal(split_work_locations(""), [], "empty section yields no locations")
    assert_equal(split_work_locations(None), [], "missing section yields no locations")

    # Duplicate bullets collapse to one entry.
    assert_equal(
        split_work_locations("• 1 Đường A, Quận 1\n• 1 Đường A, Quận 1"),
        ["1 Đường A, Quận 1"],
        "duplicate bullets deduplicated",
    )

    # Regression fixture for local_jobs id 4311 (Unilever Củ Chi wastewater
    # operator, vieclam24h) — the exact raw text captured live from the real
    # detail page's "Địa điểm làm việc" section. This is a company shuttle-bus
    # pickup-point list (one plant, five pickup districts), not five distinct
    # work sites — treating each line as its own work location would fabricate
    # 4 fake workplaces. All 5 lines must be dropped, yielding no locations at
    # all (never a partial/guessed subset).
    section_4311 = (
        "TP.HCM:xe đưa đón, Củ Chi\n"
        "TP.HCM:xe đưa đón, Thủ Đức\n"
        "TP.HCM:xe đưa đón, Quận 5\n"
        "TP.HCM:xe đưa đón, Quận 1\n"
        "TP.HCM:xe đưa đón, Quận 7"
    )
    assert_equal(
        split_work_locations(section_4311),
        [],
        "job 4311 shuttle pickup-point list must yield zero fabricated work locations",
    )

    # A shuttle-pickup line mixed into an otherwise-real list must only drop
    # the shuttle line, not the genuine address next to it.
    assert_equal(
        split_work_locations("TP.HCM:xe đưa đón, Quận 1\nTP.HCM:456 Đường Cách Mạng Tháng 8, Quận 3"),
        ["456 Đường Cách Mạng Tháng 8, Quận 3"],
        "shuttle pickup line filtered out even when mixed with a real address",
    )


def test_address_pipeline_standard() -> None:
    """Tests for the general classify -> gate pipeline (job_quality.py's
    classify_work_location_candidate / has_application_path / gate_auto_publish).
    These are the standard applied to EVERY job — no id/company branching
    anywhere in job_quality.py or crawl_topcv.py. local_jobs id 4366/4367/4368
    (kept after the bulk local_jobs cleanup) supply 3 of the fixtures below,
    used purely as real-world regression DATA — not as special-cased code."""

    # 'exact' — specific, named places (house number / KCN / street / tower).
    exact_cases = [
        "OfficeHaus, 32 Tân Thắng, Phường Tân Sơn Nhì, Tân Phú",  # job 3981
        "Onehub Saigon Tower 1 - Đường D1, Khu Công Nghệ Cao, Phường Tăng Nhơn Phú, Thủ Đức",  # job 3981
        "KCN Sóng Thần 1, Dĩ An, Bình Dương (cũ)., Dĩ An",  # job 4366
        "17 Phạm Hùng, Nam Từ Liêm",  # job 4367
        "262 Nguyễn Văn Tạo, Hiệp Phước (Nhà Bè cũ), Nhà Bè",  # job 4368
        "Lô A2-3 KCN Tây Bắc Củ Chi, Xã Tân An Hội, Huyện Củ Chi",  # job 4311 company plant addr shape
        "Cụm CN Tập Đoàn Anova, Xã Long Cang, Cần Đước",  # id 4379 — "Cụm CN" (space-separated abbreviation) regression
        "CCN Tân Quy, Xã Đông Thạnh, Hóc Môn",  # concatenated "CCN" abbreviation, no other signal
        "Nhà máy Vĩnh Phúc, Xã Sơn Lôi, Huyện Bình Xuyên",  # named facility type, no digit/street/KCN
        "Bệnh viện Đa Khoa Tâm Trí, Sài Gòn",
        "Cửa hàng Bách Hoá Xanh, Quận Bình Tân",
        "Siêu thị Coopmart, Biên Hòa",
    ]
    for addr in exact_cases:
        assert_equal(classify_work_location_candidate(addr), "exact", f"should classify exact: {addr!r}")

    # 'region_only' — real administrative names, but no specific site.
    region_cases = [
        "Dĩ An, Bình Dương (cũ)., Thủ Đức",  # job 4366's second, unnamed line
        "Hồ Chí Minh",
        "Quận 1, TP.HCM",
        "Huyện Củ Chi, TP Hồ Chí Minh",
        # 고정 테스트 #15 (2026-09-05 사용자 지시): 일반 시설 단어 하나만
        # 행정구역명에 붙어 있고 실제 고유명사가 없으면, 특정 공고/회사명을
        # 예외처리하는 게 아니라 이 공통 규칙 자체로 region_only로 남아야
        # 한다(과대 분류 금지) — 텍스트 자체는 삭제하지 않고 지역 수준
        # 위치로 보존된다(resolve_work_locations()가 이제 region_only도
        # 행으로 만든다, address_accuracy='region_only').
        "Cửa hàng, Hà Nội",
        "Nhà máy, Bình Dương",
        "Xưởng, Long An",
    ]
    for addr in region_cases:
        assert_equal(classify_work_location_candidate(addr), "region_only", f"should classify region_only: {addr!r}")

    # 'undetermined' — too short / no recognizable place signal at all.
    undetermined_cases = ["abc", "N/A", "  "]
    for addr in undetermined_cases:
        assert_equal(classify_work_location_candidate(addr), "undetermined", f"should classify undetermined: {addr!r}")

    # has_application_path: true with any ONE of phone/zalo/source_url; false with none.
    assert_true(has_application_path("0901234567", "", ""), "phone alone is an application path")
    assert_true(has_application_path("", "https://zalo.me/0901234567", ""), "zalo alone is an application path")
    assert_true(has_application_path("", "", "https://vieclam24h.vn/abc.html"), "source_url alone is an application path")
    assert_false(has_application_path("", "", ""), "no phone/zalo/source_url -> no application path")
    assert_false(has_application_path(None, None, None), "None values -> no application path")

    # gate_auto_publish: 2026-09-05 최종 제품 정책(2026-09-04 "모든 근무지
    # C1 검증 필수" 정책을 사용자 지시로 대체) — 공개 가능 = 유효한 지원
    # 경로 + 근무지 또는 모집지역 정보가 하나 이상 존재. 좌표 검증 여부는
    # 더 이상 게이트가 아니다(has_location_or_region만 있으면 되고, 좌표
    # 정확도/검증 인자 자체가 함수 시그니처에서 빠졌다).
    assert_equal(
        gate_auto_publish(True, True), (True, "ok"),
        "location-or-region info + application path -> publish, regardless of coordinate verification",
    )
    assert_equal(
        gate_auto_publish(False, True), (False, "no_address_text"),
        "no location/region info at all -> held",
    )
    assert_equal(
        gate_auto_publish(True, False), (False, "no_application_path"),
        "no application path -> held even with location/region info",
    )
    assert_equal(
        gate_auto_publish(False, False), (False, "no_address_text"),
        "neither -> held, location/region checked first",
    )

    # 고정 테스트 #1 (2026-09-05): 성·시만 있음 + 지원 경로 있음 → 공개.
    province_only_candidates = ["Hồ Chí Minh"]
    assert_equal(
        [classify_work_location_candidate(c) for c in province_only_candidates], ["region_only"],
        "a bare province name classifies region_only, not exact",
    )
    should_publish_province, reason_province = gate_auto_publish(
        has_location_or_region=True,  # region_only 후보도 이제 resolved_locations에 행으로 남는다(resolve_work_locations() 참고)
        has_application_path_=has_application_path("0901234567", "", ""),
    )
    assert_true(should_publish_province, "province-only location + valid application path must publish")
    assert_equal(reason_province, "ok", "publish reason must be ok")

    # 고정 테스트 #2 (2026-09-05): 구·군·동만 있음 + 지원 경로 있음 → 공개.
    district_only_candidates = ["Huyện Củ Chi, TP Hồ Chí Minh"]
    assert_equal(
        [classify_work_location_candidate(c) for c in district_only_candidates], ["region_only"],
        "a bare district/ward chain classifies region_only, not exact",
    )
    should_publish_district, reason_district = gate_auto_publish(
        has_location_or_region=True,
        has_application_path_=has_application_path("", "https://zalo.me/0901234567", ""),
    )
    assert_true(should_publish_district, "district-only location + valid application path must publish")
    assert_equal(reason_district, "ok", "publish reason must be ok")

    # 고정 테스트 #5 (2026-09-05): 모집지역만 있음(근무지 후보 자체가 0건) +
    # 지원 경로 있음 → 공개. crawl_topcv._compute_job_recruitment_regions()
    # 자체의 계산 로직은 test_address_pipeline_integration.py의
    # test_compute_job_recruitment_regions_survives_zero_work_location_rows가
    # 검증한다(이 파일은 crawl_topcv/geocode에 의존하지 않는 offline 테스트
    # 라 여기서는 그 결과를 그대로 흉내낸 리스트만 쓴다) — 여기서 확인할
    # 것은 gate_auto_publish()가 "근무지 행 0건"이어도 "모집지역 정보 있음"
    # 쪽 OR만으로 공개시킨다는 점이다.
    resolved_work_location_rows: list[dict] = []  # 근무지 후보 자체가 0건
    recruitment_regions_only = ["TP.HCM", "Long An"]  # 원문 어딘가 언급된 지역명만으로 채워진 경우
    should_publish_region_only, reason_region_only = gate_auto_publish(
        has_location_or_region=len(resolved_work_location_rows) > 0 or len(recruitment_regions_only) > 0,
        has_application_path_=True,
    )
    assert_true(should_publish_region_only, "recruitment-regions-only (zero work-location rows) + valid application path must publish")
    assert_equal(reason_region_only, "ok", "publish reason must be ok")

    # 고정 테스트 #6 (2026-09-05): 근무지와 모집지역 모두 없음 → 비공개.
    should_publish_nothing, reason_nothing = gate_auto_publish(
        has_location_or_region=len([]) > 0 or len([]) > 0,
        has_application_path_=True,
    )
    assert_false(should_publish_nothing, "zero work-location rows AND zero recruitment regions -> must never publish")
    assert_equal(reason_nothing, "no_address_text", "held reason must be no_address_text")

    # 고정 테스트 #7 (2026-09-05): 위치 있음(성·시만이라도) + 지원 경로 없음 → 비공개.
    should_publish_no_apply, reason_no_apply = gate_auto_publish(
        has_location_or_region=True,
        has_application_path_=has_application_path("", "", ""),
    )
    assert_false(should_publish_no_apply, "location/region info present but no phone/zalo/source_url -> must never publish")
    assert_equal(reason_no_apply, "no_application_path", "held reason must be no_application_path")

    # 'no_verified_coordinate'는 gate_auto_publish()가 더 이상 반환하지 않는다
    # — DB CHECK에는 과거 데이터 호환을 위해서만 남아있다(migration 0017).
    # 위 모든 분기(publish/no_address_text/no_application_path)를 이미
    # 직접 값으로 확인했으므로 — 이 함수가 반환할 수 있는 reason은 오직
    # 그 3가지뿐임을 아래에서 한 번 더 총괄로 확인한다.
    for has_loc in (True, False):
        for has_app in (True, False):
            _, reason = gate_auto_publish(has_loc, has_app)
            assert_true(
                reason in ("ok", "no_address_text", "no_application_path"),
                f"gate_auto_publish({has_loc}, {has_app}) reason must be one of ok/no_address_text/no_application_path, got {reason!r} — 'no_verified_coordinate' must never be returned by the new policy",
            )

    # End-to-end on the 3 regression fixtures (4366/4367/4368) — classification only,
    # geocoding itself is exercised separately (it needs network + writes to
    # geocode_cache, out of scope for this offline test suite).
    job_4366_candidates = ["KCN Sóng Thần 1, Dĩ An, Bình Dương (cũ)., Dĩ An", "Dĩ An, Bình Dương (cũ)., Thủ Đức"]
    exact_4366 = [c for c in job_4366_candidates if classify_work_location_candidate(c) == "exact"]
    assert_equal(len(exact_4366), 1, "job 4366 must resolve to exactly 1 exact candidate, not 2 (2nd line is region_only)")
    assert_true(
        gate_auto_publish(True, True)[0],
        "job 4366 with real address text + source_url -> would publish",
    )

    job_4367_candidates = ["17 Phạm Hùng, Nam Từ Liêm"]
    assert_equal(
        [classify_work_location_candidate(c) for c in job_4367_candidates], ["exact"],
        "job 4367's single address must classify exact",
    )

    job_4368_candidates = ["262 Nguyễn Văn Tạo, Hiệp Phước (Nhà Bè cũ), Nhà Bè"]
    assert_equal(
        [classify_work_location_candidate(c) for c in job_4368_candidates], ["exact"],
        "job 4368's single address must classify exact",
    )


def test_compute_job_updates() -> None:
    existing = {
        "id": 3981,
        "title": "Nhân Viên Hành Chính Nhắc Phí Tại Văn Phòng",
        "company": "Công Ty TNHH Vietnam Concentrix Services",
        "salary": "9 - 25 triệu",
        "application_deadline": "2026-09-02",
        "description": "[source:vieclam24h] ## Mô tả công việc\nGọi điện thoại...",
        "location": "Hồ Chí Minh",
    }

    # Nothing changed → no fields to update at all.
    unchanged_job = {**existing}
    assert_equal(compute_job_updates(existing, unchanged_job), {}, "no change yields empty update dict")
    assert_equal(compute_job_updates(existing, {**unchanged_job, "salary": "  ", "description": ""}), {}, "blank values never overwrite existing info")

    # Only the deadline moved — only that one field should be in the result,
    # not salary/description/location which stayed identical.
    deadline_changed = {**existing, "application_deadline": "2026-09-10"}
    assert_equal(
        compute_job_updates(existing, deadline_changed),
        {"application_deadline": "2026-09-10"},
        "deadline-only change isolates that field",
    )

    # 다시 수집 갱신 규칙은 이 함수 한 곳(TopCV·공통 입구 공유, Lee 2026-12-09): 짧아진 설명·날짜 모양이 아닌 마감으로는 기존 값을 덮지 않는다.
    assert_equal(compute_job_updates(existing, {**existing, "description": "[source:vieclam24h] ## Mô tả"}), {}, "shorter description never overwrites")
    assert_equal(compute_job_updates(existing, {**existing, "description": existing["description"] + " thêm chi tiết"}), {"description": existing["description"] + " thêm chi tiết"}, "longer description is taken")
    assert_equal(compute_job_updates(existing, {**existing, "application_deadline": "Hết hạn sớm"}), {}, "non-date deadline never overwrites")

    # Multiple tracked fields changed at once — 급여는 값이 다르다는 것만으로 바꾸지 않는다(빈 칸만 채움, Lee 2026-12-09 — 받는 곳 supplementUpdates와 같음).
    # (예전 기대값 {"salary": …, "location": …}은 다른 급여로 덮던 결함을 담고 있었다.) 위치 글자는 다시 수집의 위치 판정이 쓸지 정한다.
    multi_changed = {
        **existing,
        "salary": "10 - 20 triệu",
        "location": "Bình Dương",
    }
    assert_equal(
        compute_job_updates(existing, multi_changed),
        {"location": "Bình Dương"},
        "changed salary is not replaced; changed location goes to the location decision",
    )
    assert_equal(compute_job_updates({**existing, "salary": None, "hours": ""}, {**existing, "salary": "10 - 20 triệu", "hours": "8h-17h"}),
                 {"salary": "10 - 20 triệu", "hours": "8h-17h"}, "blank fields are filled")
    assert_equal(compute_job_updates(existing, {**existing, "application_deadline": "2026-08-30"}), {}, "earlier deadline never replaces a later one")
    assert_equal(compute_job_updates({**existing, "application_deadline": None}, {**existing, "application_deadline": "2026-08-30"}),
                 {"application_deadline": "2026-08-30"}, "deadline fills a blank deadline")
    assert_equal(compute_job_updates(existing, {**existing, "hours": "8h-17h", "work_days": "T2-T7"}), {},
                 "fields not read from the DB row are unknown — never treated as blank")
    assert_equal(compute_job_updates({**existing, "recruitment_regions": []}, {**existing, "recruitment_regions": ["Bắc Ninh"]}),
                 {"recruitment_regions": ["Bắc Ninh"]}, "empty list is blank")

    # A re-scrape that yields None for a field (e.g. deadline missing this
    # time) must never be treated as "cleared it out" — None is ignored, the
    # existing value is left alone.
    none_value_job = {**existing, "application_deadline": None}
    assert_equal(
        compute_job_updates(existing, none_value_job),
        {},
        "new None value never overwrites an existing value",
    )

    # title/company/category are the matching key / not tracked at all — even
    # if a caller's job dict carries different values for them, they must
    # never leak into the update payload.
    with_untracked_fields = {**existing, "title": "Different Title", "category": "quan_ly_ban_hang"}
    assert_equal(
        compute_job_updates(existing, with_untracked_fields),
        {},
        "title/category are never part of the update payload",
    )


def test_normalize_location_province_fallback() -> None:
    # sb-4312 회귀 테스트: 리스트 카드에서 지역을 못 찾아 location이 빈 값으로
    # 들어와도, 예전처럼 무조건 fallback 대도시(Hồ Chí Minh)로 대체하지 않고
    # 제목/상세 텍스트에서 실제 지역명(Hưng Yên처럼 8대도시 밖의 지역 포함)을
    # 다시 찾아야 한다.
    assert_equal(
        normalize_location(
            "",
            detail_text="Kỹ Thuật Viên Bảo Trì Hệ Thống Xử Lý Nước [Hưng Yên] Công ty TNHH ABC",
        ),
        "Hưng Yên",
        "sb-4312 style: empty listing location falls back to province guessed from title",
    )
    assert_equal(
        normalize_location("", detail_text="Nhân viên kho tại KCN Yên Phong, Bắc Ninh"),
        "Bắc Ninh",
        "location guessed from detail 'Địa điểm làm việc' section text",
    )
    # 상세 텍스트에도 알려진 지역명이 전혀 없을 때만 fallback 대도시를 쓴다.
    assert_equal(
        normalize_location("", detail_text="Không có thông tin địa điểm cụ thể"),
        "",
        "no province found anywhere -> empty (unknown), never a guessed default city",
    )
    # 리스트 카드에서 이미 값을 찾았으면 detail_text는 무시하고 그 값을 그대로 쓴다.
    assert_equal(
        normalize_location("Đà Nẵng", detail_text="Công ty ở Hưng Yên"),
        "Đà Nẵng",
        "non-empty listing location takes priority over detail_text guess",
    )
    assert_equal(guess_province_from_text("Nhà máy tại Hưng Yên, gần KCN"), "Hưng Yên", "guess_province_from_text finds province")
    assert_true(guess_province_from_text("không có địa danh nào ở đây") is None, "guess_province_from_text returns None when nothing matches")


def test_guess_province_from_text_recognizes_english_province_names() -> None:
    """2026-09-08 사용자 지시로 추가(VietnamWorks 크롤러 신설) — VietnamWorks
    공고는 근무지 주소가 영어 표기로만 적힌 실제 사례가 확인됐다(예: "...
    Yen Hoa Ward, Hanoi", 베트남어 표기가 전혀 없음). _PROVINCE_ALIASES에
    추가한 영어 표기 별칭이 실제로 인식되는지 확인 — 이게 안 되면
    resolve_coordinate_accuracy()의 지역 검증이 조용히 건너뛰어져(province=
    None -> _region_text_matches가 무조건 True) 지역 미확정 주소가 success로
    통과할 수 있다."""
    assert_equal(
        guess_province_from_text("5th Floor, CIC Tower building, No. 2 Nguyen Thi Due Street, Yen Hoa Ward, Hanoi"),
        "Hà Nội",
        "English 'Hanoi' must resolve to 'Hà Nội'",
    )
    assert_equal(guess_province_from_text("Ho Chi Minh City"), "Hồ Chí Minh", "English 'Ho Chi Minh City' must resolve")
    assert_equal(guess_province_from_text("Da Nang, Vietnam"), "Đà Nẵng", "English 'Da Nang' must resolve")
    assert_equal(guess_province_from_text("Hai Phong, Vietnam"), "Hải Phòng", "English 'Hai Phong' must resolve")
    # 목록에 아예 없는 지명(2025년 성급 통합 여부가 불분명한 "Binh Duong" 등)은
    # 임의로 추가하지 않았으므로 여전히 인식되지 않아야 한다 — 모르는 지명을
    # 추측해 확정하지 않는다는 원칙 확인.
    assert_true(guess_province_from_text("Binh Duong, Vietnam") is None, "unlisted English province name must stay unrecognized (not guessed)")


def test_location_validation_and_multi_province() -> None:
    # sb-4313 회귀 테스트: 리스트 카드가 location에 제목 전체를 그대로 넘겨도
    # (빈 값이 아니어도) 그걸 그대로 믿지 말고 무효 처리해야 한다.
    title = "Kho Shopee - Nhân Viên Kho Xử Lý Hàng Hóa Bắc Ninh / Bình Dương / Long An / Đà Nẵng (Lên Đến 15 Triệu*)"
    assert_false(looks_like_location(title, title=title), "full title must not pass as a location")
    assert_false(looks_like_location("9 - 15 triệu", salary="9 - 15 triệu"), "salary text must not pass as a location")
    assert_false(looks_like_location("Công Ty TNHH Spx Express", company="Công Ty TNHH Spx Express"), "company name must not pass as a location")
    assert_true(looks_like_location("Bắc Ninh"), "a real short place name should pass")
    assert_true(looks_like_location("Bắc Ninh", title=title), "place name substring of title is still a valid location itself")

    assert_equal(
        normalize_location(title, detail_text=title, title=title, company="", salary=""),
        "Bắc Ninh",
        "sb-4313 style: title-as-location is rejected, falls back to first province guessed from title",
    )

    # "Bình Dương" is intentionally not in LISTING_CITY_KEYWORDS — it's not one of
    # the current canonical provinces in src/data/jobRegions.ts (2025 administrative
    # merger absorbed it elsewhere), so it's correctly left unrecognized here too.
    provinces = guess_all_provinces_from_text(title)
    assert_equal(provinces, ["Bắc Ninh", "Long An", "Đà Nẵng"], "all recognized provinces found, in text order, no duplicates")
    assert_equal(guess_all_provinces_from_text("Làm việc tại TPHCM"), ["Hồ Chí Minh"], "TPHCM abbreviation recognized")
    assert_equal(guess_all_provinces_from_text("không có địa danh nào"), [], "no provinces found -> empty list")


def test_work_location_context_filtering() -> None:
    # 요구사항 1: 설명에 출장지/교육 장소/복지 여행/회사 주소가 있어도 근무지로
    # 채택하지 않아야 한다 — "làm việc tại" 같은 근무지 문맥이 없는 문장에서
    # 지역을 뽑으면 안 된다.
    title = "Nhân Viên Kinh Doanh"
    description = (
        "## Mô tả công việc\n"
        "• Chăm sóc khách hàng tại văn phòng công ty\n"
        "## Quyền lợi\n"
        "• Du lịch hàng năm tại Đà Nẵng, Nha Trang\n"
        "• Đào tạo tại Hà Nội cho nhân viên mới\n"
        "• Công ty có trụ sở tại Hồ Chí Minh\n"
    )
    assert_equal(
        guess_work_location_provinces(title, description),
        [],
        "business trip / training / company HQ mentions must not be adopted as work locations",
    )

    # 반대로 실제 근무지 문맥이 있으면 정상적으로 채택되어야 한다 (sb-4309 회귀).
    real_work_desc = "- Làm việc tại các dự án công trình mà công ty đang thi công (Long An, Đồng Nai)."
    assert_equal(
        guess_work_location_provinces("Kỹ Sư Cơ Điện", real_work_desc),
        ["Long An", "Đồng Nai"],
        "an explicit work-location sentence (làm việc tại ...) is still recognized",
    )

    # 제목에 지역이 여러 개 나열되면(사실상 근무지 목록) 그대로 신뢰한다 — 근무지
    # 문맥 문구가 본문에 따로 없어도 된다 (sb-4313 회귀).
    multi_title = "Kho Shopee - Nhân Viên Kho Xử Lý Hàng Hóa Bắc Ninh / Long An / Đà Nẵng"
    assert_equal(
        guess_work_location_provinces(multi_title, ""),
        ["Bắc Ninh", "Long An", "Đà Nẵng"],
        "provinces enumerated directly in the title are trusted without needing a context phrase",
    )


def test_unknown_location_never_defaults_to_a_city() -> None:
    # 요구사항 2: 지역 정보가 전혀 없을 때 Hồ Chí Minh(또는 다른 대도시)으로
    # 대체하지 않는다 — 빈 문자열("알 수 없음")을 그대로 반환해야 한다.
    no_info_job = {
        "title": "Nhân Viên Văn Phòng",
        "company": "Công Ty ABC",
        "location": normalize_location(
            "", detail_text="Không có thông tin địa điểm cụ thể",
            title="Nhân Viên Văn Phòng", company="Công Ty ABC", salary="Thỏa thuận",
        ),
        "salary": "Thỏa thuận",
        "description": "[source:vieclam24h] test",
        "category": "van_phong",
        "origin": "crawler",
        "active": True,
        "admin_hidden": False,
        "application_deadline": "2099-01-01",
    }
    assert_equal(no_info_job["location"], "", "no location info anywhere -> empty, not a guessed city")
    # 빈 location이 저장을 막는 사유가 되지 않아야 한다(더 이상 "location is missing" 거부 없음).
    errors = validate_job_payload(no_info_job, source="vieclam24h", today="2026-01-01")
    assert_false(
        any("location" in e for e in errors),
        "empty/unknown location must not be rejected by validate_job_payload",
    )


def test_exact_address_takes_priority_over_approximate() -> None:
    # 요구사항 4: 실제(구조화된) 주소가 있으면 그것을 우선하고, 여러 지역명 근사
    # 처리로 덮어쓰지 않는다 — crawl_topcv.py의 `if not work_locations:` 가드와
    # 동일한 우선순위를 여기서도 검증한다.
    detail_section = "• 71 Trần Trọng Cung, Phường Tân Thuận Đông, Quận 7, Hồ Chí Minh"
    exact_addresses = split_work_locations(detail_section)
    assert_true(len(exact_addresses) > 0, "structured 'Địa điểm làm việc' section yields a real address")

    title = "Tài Xế - Hà Nội / Hồ Chí Minh"
    desc_text = "Làm việc tại các depot ở Hà Nội và Hồ Chí Minh."
    # crawl_topcv.py's own guard: only fall back to province-guessing when no
    # structured addresses were already found.
    work_locations = exact_addresses if exact_addresses else guess_work_location_provinces(title, desc_text)
    assert_equal(work_locations, exact_addresses, "exact structured address list wins; approximate province guessing is never consulted")


def test_extract_work_hours_free_text_preserves_split_shifts() -> None:
    # 실측 회귀(2026-09-04, 사용자 지시 — 신규 20건 블라인드 시험 14번 공고
    # "Kỹ Sư Kỹ Thuật Điện (M&E)"에서 발견): 오전/오후 분할 근무가 한 문장에
    # 시간 범위 2개로 적혀 있는데(g 플래그 없는 단일 매치 정규식이) 앞쪽
    # ("7h - 11h")만 잡고 뒤쪽("Chiều: 12h - 16h")을 통째로 버렸다. 실제 원문
    # 그대로 두 범위 모두 보존해야 한다.
    real_desc = "- Thời gian làm việc: từ thứ 2 - thứ 7  (Sáng: 7h - 11h, Chiều: 12h - 16h)."
    result = extract_work_hours_free_text(real_desc)
    assert_true("7h - 11h" in result, f"morning shift must survive: {result!r}")
    assert_true("12h - 16h" in result, f"afternoon shift must not be dropped: {result!r}")
    assert_equal(result, "Sáng: 7h - 11h, Chiều: 12h - 16h", "both shifts joined, each keeping its Sáng/Chiều label")

    # 단일 근무시간(분할 아님)은 기존과 동일하게 그 하나만 반환돼야 한다 —
    # 회귀 수정이 정상 케이스를 깨지 않았는지 확인.
    assert_equal(
        extract_work_hours_free_text("Có thể làm việc xoay ca (ca sáng 5-13H, ca chiều 13-21H, ca tối 15-23H)."),
        "",
        "non-'Hh' hour formats (e.g. '5-13H' without the lowercase h-before-digits shape) are out of scope — must stay empty, not fabricate a match",
    )
    assert_equal(
        extract_work_hours_free_text("Làm việc 8h - 17h các ngày trong tuần."),
        "8h - 17h",
        "a single plain time range (no Sáng/Chiều label) still extracts correctly",
    )
    assert_equal(extract_work_hours_free_text(""), "", "empty description -> empty (not found), not fabricated")
    assert_equal(extract_work_hours_free_text(None), "", "None description -> empty, never raises")


def test_hours_and_work_days_extraction_fix() -> None:
    """2026-09-05 사용자 지시 — vieclam24h-blind-10.zip 독립검증에서 발견된
    표본 4/8/9의 hours=null/work_days=null(또는 불완전) 실패를 그 공고들의
    실제 "Mô tả công việc" 원문(source_dom.json/crawler_dry_run.json에서
    그대로 가져온 문장 — 요약·교정 없음)으로 재현하고, 정정된 정규식이
    원문에 적힌 시간/요일 정보를 소실 없이 담아내는지 확인한다. 적혀 있지
    않은 정보(휴무 사유, 교대조 의미 등)를 새로 만들어내지 않았는지도
    함께 확인한다."""
    # 표본 4 — "Mô tả công việc"의 실제 근무시간 문장 3줄(DOM 순서 그대로).
    sample_4_desc = (
        "Thứ Hai – Thứ Sáu: 08:00 – 17:00\n"
        "Thứ Bảy: 08:00 – 12:00\n"
        "Nghỉ trưa: 12:00 – 13:00"
    )
    s4_hours = extract_work_hours_free_text(sample_4_desc)
    assert_true(s4_hours != "", "sample_4: hours must not be empty")
    assert_true("08:00" in s4_hours and "17:00" in s4_hours, f"sample_4: hours must preserve 'Thứ Hai – Thứ Sáu: 08:00 – 17:00', got {s4_hours!r}")
    assert_true("12:00" in s4_hours, f"sample_4: hours must preserve Saturday's '08:00 – 12:00', got {s4_hours!r}")

    # 표본 8 — 실제 원문 3줄(라벨 "Thời gian làm việc:"은 별도 문단, 시간/
    # 요일 정보는 그 아래 li 3개).
    sample_8_desc = (
        "08h00 – 17h00, nghỉ trưa 1 tiếng\n"
        "Nghỉ chiều Thứ 7 & Chủ nhật\n"
        "Tăng ca nếu làm ngày lễ, cuối tuần : 200% lương cơ bản"
    )
    s8_hours = extract_work_hours_free_text(sample_8_desc)
    assert_true("08h00" in s8_hours and "17h00" in s8_hours, f"sample_8: hours must preserve '08h00 – 17h00', got {s8_hours!r}")

    # 표본 9 — 실제 원문(단일 문장, "Thời gian làm việc:" 라벨 + 시간 +
    # 요일 + 점심시간 + 일요일 휴무가 한 문장에 전부 있음).
    sample_9_desc = (
        "Thời gian làm việc: Từ 08:30 đến 20:00, thứ Hai đến thứ Bảy "
        "(nghỉ trưa từ 12:00 đến 14:00, nghỉ ngày Chủ nhật)."
    )
    s9_hours = extract_work_hours_free_text(sample_9_desc)
    assert_true("08:30" in s9_hours and "20:00" in s9_hours, f"sample_9: hours must preserve '08:30 đến 20:00', got {s9_hours!r}")

    # 추측 금지 확인: 세 표본 원문 어디에도 "교대조"/"buổi sáng"(표본 4의
    # 토요일 줄에는 실제로 없음) 같은 단어가 없으므로, 출력에도 나타나면
    # 안 된다 — 있지도 않은 의미를 새로 만들어 붙이지 않았는지 직접 확인.
    assert_true("ca " not in s4_hours.lower(), f"sample_4: source never mentions shifts ('ca') — must not invent shift wording, got {s4_hours!r}")

    # 점심 휴게시간 오분류 방지: "Nghỉ trưa: 12:00 – 13:00" /
    # "nghỉ trưa từ 12:00 đến 14:00"은 휴게시간이지 근무시간이 아니므로
    # hours에 섞여 들어가면 안 된다(자체 재검증 중 발견 — 처음 수정에서는
    # 이 구분 없이 모든 숫자 범위를 hours로 잡아 실패했었다).
    assert_true("13:00" not in s4_hours, f"sample_4: lunch break '12:00 – 13:00' must not be misclassified as work hours, got {s4_hours!r}")
    assert_true("14:00" not in s9_hours, f"sample_9: lunch break '12:00 đến 14:00' must not be misclassified as work hours, got {s9_hours!r}")


def test_compute_all_locations_c1_verified_requires_every_location_source_verified() -> None:
    # 2026-09-04 사용자 지시로 만들어진 compute_all_locations_c1_verified()의
    # 순수 계산 로직 자체(coordinate_accuracy가 아니라 source_verified
    # 필드만 봄)는 2026-09-05 공개 게이트 정책 전환 이후로도 그대로다 — 단지
    # 더 이상 gate_auto_publish()에 들어가지 않을 뿐, 지도 표시 등급/거리검색
    # 자격 판단에는 여전히 쓰인다(job_quality.compute_all_locations_
    # c1_verified() docstring 참고). 엔드투엔드(실제 resolve_work_locations()
    # 경로) 버전은 test_address_pipeline_integration.py의
    # test_gate_publishes_partially_verified_mixed_tiers /
    # test_gate_publishes_regardless_of_coordinate_verification_tier 참고
    # (이름이 바뀐 이유도 동일 — 이제는 "공개해야 함"을 검증한다).
    assert_true(
        compute_all_locations_c1_verified([{"coordinate_accuracy": "exact_candidate", "source_verified": True}]),
        "single location, source-verified -> True",
    )
    assert_true(
        compute_all_locations_c1_verified([
            {"coordinate_accuracy": "exact_candidate", "source_verified": True},
            {"coordinate_accuracy": "exact_candidate", "source_verified": True},
        ]),
        "multiple locations, all source-verified -> True",
    )
    assert_false(
        compute_all_locations_c1_verified([
            {"coordinate_accuracy": "exact_candidate", "source_verified": True},
            {"coordinate_accuracy": "ward", "source_verified": False},
        ]),
        "one source-verified + one ward (C1_partial) -> False, not all locations verified",
    )
    assert_false(
        compute_all_locations_c1_verified([
            {"coordinate_accuracy": "ward", "source_verified": False},
            {"coordinate_accuracy": "exact_candidate", "source_verified": True},
        ]),
        "order must not matter -> still False when any single location is not source-verified",
    )
    assert_false(
        compute_all_locations_c1_verified([]),
        "zero resolved locations -> False (no address text at all, never vacuously True)",
    )
    assert_false(
        compute_all_locations_c1_verified([{"coordinate_accuracy": "unresolved", "source_verified": False}]),
        "single location, unresolved -> False",
    )
    # 핵심 회귀(2026-09-04, 2차 지시): coordinate_accuracy=='exact_candidate'
    # 여도 source_verified가 False면(Geoapify만 성공, 원문 좌표 검증 없음)
    # C1로 인정하지 않는다 — 이게 바로 이번 강화 지시의 핵심.
    assert_false(
        compute_all_locations_c1_verified([{"coordinate_accuracy": "exact_candidate", "source_verified": False}]),
        "exact_candidate tier alone (Geoapify self-convergence, no source verification) must NOT count as C1",
    )
    assert_false(
        compute_all_locations_c1_verified([{"coordinate_accuracy": "exact_candidate"}]),
        "source_verified missing entirely (old-shape row) -> treated as not verified, never vacuously True",
    )


def test_detect_explicit_urgent_hiring() -> None:
    # 참(True) — 2026-09-10 운영 DB 읽기 전용 조회로 실제 확인된 표현 3건
    # (job_id 4487/4507/4533)과 동일한 형태.
    assert_true(
        detect_explicit_urgent_hiring("", "Cần tuyển gấp, đi làm ngay"),
        "explicit 'Cần tuyển gấp' phrase in description must be detected",
    )
    assert_true(
        detect_explicit_urgent_hiring("", "• Tuyển gấp, đi làm ngay"),
        "explicit 'Tuyển gấp' phrase in description must be detected",
    )
    assert_true(
        detect_explicit_urgent_hiring("Tuyển gấp nhân viên bán hàng", ""),
        "explicit phrase in title must also be detected (not description-only)",
    )
    assert_true(
        detect_explicit_urgent_hiring("", "CẦN TUYỂN GẤP ĐI LÀM NGAY"),
        "all-caps / diacritic-insensitive match must still be detected",
    )

    # 거짓(False) — 급구 표현이 전혀 없는 평범한 공고.
    assert_false(
        detect_explicit_urgent_hiring("Nhân viên pha chế", "Yêu cầu: nhanh nhẹn, trung thực."),
        "ordinary posting with no urgency language must not be classified as urgent",
    )

    # 오탐 방지(2026-09-10 실측 근거) — 'gấp' 단독이나 'khẩn cấp'는 채용
    # 긴급성과 무관한 문맥(예: HSE 직무의 비상 대응 업무 설명)에서도 흔히
    # 쓰이는 것이 운영 DB에서 실제로 확인됐다(job_id 4419/4620,
    # "ứng phó tình huống khẩn cấp") — 이런 문구만으로는 급구로 분류하지 않는다.
    assert_false(
        detect_explicit_urgent_hiring(
            "Nhân Viên An Toàn - HSE",
            "Xây dựng biện pháp khắc phục và ứng phó khẩn cấp.",
        ),
        "'khẩn cấp' in an emergency-response job description must NOT be classified as urgent hiring",
    )
    assert_false(
        detect_explicit_urgent_hiring("", "Công việc đòi hỏi xử lý gấp các đơn hàng trong ngày."),
        "'gấp' alone (describing task urgency, not hiring urgency) must NOT be classified as urgent",
    )
    assert_false(
        detect_explicit_urgent_hiring("", "Lương cao, thưởng hấp dẫn, hạn nộp hồ sơ 20/09."),
        "high salary / near deadline alone (no urgency wording) must NOT be classified as urgent",
    )


def test_valid_categories_matches_new_taxonomy_and_classify_output_passes_validation() -> None:
    """2026-09-24 회귀 테스트 — job_quality.VALID_CATEGORIES가 옛 7분류로
    남아있던 버그 재발 방지(집 PC에서 발견, 2026-09-17 도입된 새 13분류
    classifier.MAJOR_LABELS 대신 하드코딩된 옛 집합을 쓰고 있었음).

    crawl_topcv.py는 classify() -> map_to_new_taxonomy()를 거친 새 대분류
    id를 job["category"]에 넣고 나서 validate_job_payload()를 부른다
    (map_to_new_taxonomy() 자체의 docstring이 "DB에 쓰기 직전 마지막 단계에서
    반드시 호출한다"고 명시함). VALID_CATEGORIES가 옛 분류에 머물러 있으면
    이 경로로 나온 모든 카테고리가 "invalid category"로 거부돼 크롤러가
    수집한 공고를 전부 스킵하게 된다 — 이 테스트는 그 경로 전체를 재현해
    통과하는지 확인한다."""
    assert_equal(
        job_quality.VALID_CATEGORIES,
        set(classifier.MAJOR_LABELS.keys()),
        "VALID_CATEGORIES must always mirror classifier.MAJOR_LABELS (single source of truth)",
    )

    legacy_category = classify("Công Nhân Sản Xuất Nhà Máy", "Samsung Bắc Ninh", "")
    assert_equal(legacy_category, "factory", "classify() still returns legacy id by design")
    new_category, _new_subcategory = map_to_new_taxonomy(legacy_category, None)
    assert_equal(new_category, "san_xuat_xay_dung", "map_to_new_taxonomy() converts factory -> san_xuat_xay_dung")

    job = {
        "title": "Công Nhân Sản Xuất Nhà Máy",
        "company": "Samsung Bắc Ninh",
        "location": "Bắc Ninh",
        "salary": "8 - 12 triệu/tháng",
        "description": "[source:vieclam24h] Sản xuất, đóng gói.",
        "category": new_category,
        "posted_at": "2026-09-24",
        "urgent": False,
        "employer_phone": "",
        "application_deadline": "2026-10-24",
        "active": True,
        "origin": "crawler",
        "admin_hidden": False,
        "image_url": None,
    }
    errors = validate_job_payload(job, source="vieclam24h", today="2026-09-24")
    assert_equal(errors, [], f"classify()+map_to_new_taxonomy() output must pass validate_job_payload(), got {errors!r}")


def test_title_first_classification_company_not_used_for_cafe_cleaning() -> None:
    """2026-10-06 사용자 지시: 제목 우선 판정, 카페·청소 규칙에서 회사명 제외, 'dich vu nha' 단어 경계.
    실제 Production 오분류 사례(#4680, #4582)를 그대로 고정한다."""
    # #4680: 회사명 "...Dịch Vụ Nhất Long"이 청소 규칙 'dich vu nha'에 걸려 cleaning(Dịch vụ)이 됐었다.
    assert_equal(
        classify("Kế Toán Tổng Hợp (Lương Từ 20 Triệu - 25 Triệu)", "Công Ty Cổ Phần Đầu Tư Thương Mại Và Phát Triển Dịch Vụ Nhất Long", ""),
        "office", "회계 공고는 회사명의 '...Dịch Vụ Nhất...' 때문에 청소(Dịch vụ)가 되면 안 됨",
    )
    # #4582: 회사명 "Americano Coffee"가 카페 규칙에 걸려 cafe(음식·음료)가 됐었다.
    assert_equal(
        classify("Kế Toán Kho", "Công Ty Cổ Phần Americano Coffee", ""),
        "office", "창고 회계 공고는 회사명 'Coffee' 때문에 카페가 되면 안 됨",
    )
    # 단어 경계: 'dịch vụ nhà'(가사 서비스) 자체는 여전히 청소, 'dịch vụ nhất'은 아님
    assert_equal(classify("Nhân Viên Dịch Vụ Nhà Ở", "", ""), "cleaning", "'dịch vụ nhà' 직무는 여전히 청소로 분류")
    # 제목에 직무 신호가 없으면 기존처럼 회사명·본문으로 판정(카페 회사의 일반직은 본문/제목 신호가 있을 때만 카페)
    assert_equal(classify("Nhân Viên Pha Chế", "Công Ty ABC", ""), "cafe", "제목에 카페 직무가 있으면 카페")
    assert_equal(classify("Nhân Viên", "Highlands Coffee", ""), "other", "제목에 신호가 없고 회사명만 카페면 카페로 단정하지 않음")


def test_extract_phones_only_real_vietnam_mobile_numbers() -> None:
    """Lee 2026-11-18 #6255: vieclam24h 숨긴 자료의 가짜 번호 0111111111이 전화번호로 읽혀 사이트에 "Gọi ngay"로 나갔다.
    베트남 10자리 휴대폰은 03·05·07·08·09로 시작한다(2018 번호 전환 뒤 01x 없음) — 그 밖은 번호가 아니다."""
    from job_quality import extract_phones, extract_phone
    assert extract_phones("0111111111") == [], extract_phones("0111111111")
    assert extract_phone("Liên hệ: 0111111111") == ""
    for bad in ("0000000000", "0411111111", "0611111111", "0211111111"):
        assert extract_phones(bad) == [], bad
    for good in ("0987 654 321", "0901.234.567", "0388-123-456", "0566123456", "0777123456", "0812345678"):
        assert extract_phones(good) == [good.replace(" ", "").replace(".", "").replace("-", "")], good
    # 실제 공고 정답지 회귀(Lee 2026-11-29, 번호는 같은 모양의 가짜 값): 점으로 나눈 휴대폰·11자리 유선이 " - "·"/"로 이어진 줄에서 모두 읽힌다.
    # 예전엔 구분자를 먼저 지워 이웃한 번호가 한 덩어리가 되어 휴대폰까지 둘 다 버려졌고, 유선(02x…)은 아예 읽히지 않았다.
    assert extract_phones("Liên hệ: 091.234.5678 - 023.912.34567 - 0922.333.444") == ["0912345678", "02391234567", "0922333444"]
    assert extract_phones("0912 345 678 / 028.3456.7890") == ["0912345678", "02834567890"]
    assert extract_phones("(Mr Nam) 024 3825 1234") == ["02438251234"]
    for bad in ("02111111111", "0211111111", "0901234567890", "Lương 15.000.000 - 20.000.000"):
        assert extract_phones(bad) == [], bad
    # 0으로 가린 화면 값(#872 기존 39건 재추출 47470570246, Việc Làm Nhà Máy 'Điện thoại: 0972 000000')은 번호가 아니다 — 가짜 연락처로 등록되지 않게
    assert extract_phones("Người liên hệ: Ms Nguyệt Email: hr@t 000000000000 Điện thoại: 0972 000000") == []
    assert extract_phones("0354 000000 / 0912 345 678") == ["0912345678"] and extract_phones("0912 300 000") == ["0912300000"]


def test_deadline_day_is_open_like_the_screen_and_db() -> None:
    """1-B(F2): 마감 당일은 열림, 지난 날만 만료 — 화면(isJobOpen)·알림 RPC와 같은 기준. 오늘은 베트남 날짜."""
    assert_false(is_expired("2026-11-23", today="2026-11-23"), "the deadline day itself is still open")
    assert_true(is_expired("2026-11-22", today="2026-11-23"), "the day after the deadline is expired")
    assert_false(is_expired("", today="2026-11-23"), "no deadline stays open")
    from datetime import datetime, timezone
    from job_criteria import today_vn
    assert_equal(today_vn(datetime(2026, 11, 22, 18, 30, tzinfo=timezone.utc)), "2026-11-23", "UTC 18:30 is already the next day in Vietnam")
    assert_equal(today_vn(datetime(2026, 11, 22, 16, 59, tzinfo=timezone.utc)), "2026-11-22", "UTC 16:59 is still the same day in Vietnam")


def test_contact_needs_enough_digits_like_the_db_gate() -> None:
    """1-B(F3): '연락처 있음' = 전화·Zalo에 숫자 8자리 이상(DB 공개 게이트와 같은 기준). 정상 연락처는 어떤 표기든 통과해야 한다."""
    normal = ["0912345678", "0912 345 678", "091.234.5678", "+84 912 345 678", "84912345678", "(028) 3822 1234", "028-3822-1234", "09123456"]
    for value in normal:
        assert_true(has_application_path(value, "", ""), f"normal phone is accepted: {value!r}")
        assert_true(has_application_path("", value, ""), f"normal zalo value is accepted: {value!r}")
    assert_true(has_application_path("", "https://zalo.me/0912345678", ""), "zalo link with the number is accepted")
    for value in ["", "0912345", "abc", "---", "zalo", "N/A"]:
        assert_false(has_application_path(value, "", ""), f"not a contact: {value!r}")
        assert_false(has_application_path("", value, ""), f"not a zalo contact: {value!r}")
    assert_true(has_application_path("---", "", "https://vieclam24h.vn/abc.html"), "a valid source page is still its own path (unchanged)")
    from job_criteria import CRITERIA, MIN_CONTACT_DIGITS
    assert_equal(MIN_CONTACT_DIGITS, 8, "contact needs 8 digits (the DB publish-gate value)")
    assert_true(CRITERIA["deadline"]["open_through_deadline_day"] is True, "deadline day is open (shared with the screen)")
    assert_equal(len(CRITERIA["required_fields"]), 9, "the confirmed nine required fields")


def test_email_counts_as_public_contact_but_not_as_phone_zalo_test_criterion() -> None:
    """Lee 2026-11-30: 전체 채용공고 연락처 인정 기준 = 전화·Zalo 8자리 또는 원문 이메일. 연락처 확보 시험의 기준(has_enough_contact)은 전화·Zalo 그대로."""
    from job_criteria import has_email_contact, has_enough_contact
    from job_quality import has_application_path
    text = "Cần tuyển công nhân. Gửi hồ sơ về tuyendung@congty-abc.com.vn hoặc gọi sau"
    assert has_email_contact(text) and has_email_contact("", "HR@Example.COM")
    assert not has_email_contact("abc@", "@xyz.com", "email: không có", "a@b", None, "")
    assert not has_enough_contact("tuyendung@congty-abc.com.vn", ""), "전화·Zalo 시험 기준은 이메일을 세지 않는다"
    assert has_application_path("", "", "", source_page_valid=False, has_apply_affordance=False, contact_text=text)
    assert not has_application_path("", "", "", source_page_valid=False, has_apply_affordance=False, contact_text="liên hệ trực tiếp")

def test_log_lines_mask_phone_and_email() -> None:
    """공개 저장소 실행 기록: 제목·오류 줄의 전화번호(10자리 휴대폰·11자리 유선)·이메일은 가린다(C-12). 번호 읽기는 extract_phones와 같은 정규식."""
    import job_quality as jq
    from source_fields import JobErrors, RuleRejections
    assert jq.mask_contacts("Tuyển NV LH 0912.345.678 / 023.636.56136 hr@cty.vn") == "Tuyển NV LH [số] / [số] [email]"
    assert jq.mask_contacts(None) == "" and jq.mask_contacts("Tuyển 20 người") == "Tuyển 20 người"
    errs, rej = JobErrors(), RuleRejections()
    errs.add("Tuyển gấp 0912345678", ValueError("x 0987654321"), key="id:1")
    rej.add("no_contact", "Tuyển gấp 0912345678")
    assert "0912345678" not in str(errs.failed) and "0987654321" not in str(errs.failed) and "0912345678" not in str(rej.samples)


def test_province_centers_are_search_bias_only() -> None:
    """#1380 묶음 4: 성 중심 좌표는 지오코딩 검색 치우침·범위에만 쓰고 핀으로 쓰지 않는다(지도 위치 절대 원칙). 성 목록과 좌표 표는 같은 성만 가진다."""
    import pathlib
    import re
    from job_quality import LISTING_CITY_KEYWORDS, PROVINCE_COORDS
    assert set(PROVINCE_COORDS) == set(LISTING_CITY_KEYWORDS), "성 목록과 성 중심 좌표 표가 어긋남"
    here = pathlib.Path(__file__).parent
    users = [f.name for f in here.glob("*.py") if not f.name.startswith("test_") and f.name != "job_quality.py"
             and re.search(r"^\s*from job_quality import[^\n]*\bPROVINCE_COORDS\b", f.read_text(encoding="utf8"), re.M)]
    assert users == ["geocode.py"], f"성 중심 좌표를 쓰는 곳이 늘었음: {users}"
    geo = (here / "geocode.py").read_text(encoding="utf8")
    assert re.search(r"REGION_BIAS_CENTERS[^\n]*=\s*\{[^}]*PROVINCE_COORDS", geo), "geocode는 검색 치우침 표로만 받는다"


def test_province_names_single_source() -> None:
    """#1380 C·#1388: 성 이름·별칭·좌표는 policy/province-names.json 한 곳 — job_quality.py는 그 파일만 읽고 따로 들고 있지 않는다.
    값은 이전과 같다(29개 성·순서·좌표·영어 표기 인식)."""
    import json
    import pathlib
    import re
    import job_quality
    root = pathlib.Path(__file__).resolve().parents[1]
    data = json.loads((root / "policy/province-names.json").read_text("utf-8"))
    assert job_quality.LISTING_CITY_KEYWORDS == [e["name"] for e in data["listing"]]
    assert {n: list(c) for n, c in job_quality.PROVINCE_COORDS.items()} == {e["name"]: [e["lat"], e["lng"]] for e in data["listing"]}
    src = (root / "crawler/job_quality.py").read_text("utf-8")
    assert not re.search(r"^LISTING_CITY_KEYWORDS\s*=|^PROVINCE_COORDS[^\n]*=\s*\{|re\.compile\(r\"\\b(?:hanoi|hcm)", src, re.M), "성 목록·좌표·별칭은 job_quality.py에 다시 적지 않는다"
    # 화면(administrativeArea.ts)이 쓰는 원래 성 key에 모두 들어 있다 — 같은 성을 두 곳에서 다르게 부르지 않는다.
    keys = {p["key"] for p in data["provinces"]}
    assert len(data["listing"]) == 29 and len(data["provinces"]) == 63 and all(e["key"] in keys for e in data["listing"])
    # 이전 결과 그대로: 베트남어·영어·약어 표기 인식과 첫 등장 순서.
    assert job_quality.LISTING_CITY_KEYWORDS[:2] == ["Hồ Chí Minh", "Hà Nội"] and job_quality.LISTING_CITY_KEYWORDS[-1] == "Cà Mau"
    assert job_quality.PROVINCE_COORDS["Hồ Chí Minh"] == (10.7769, 106.7009) and job_quality.PROVINCE_COORDS["Gia Lai"] == (13.9833, 108.0)
    assert job_quality.guess_all_provinces_from_text("Yen Hoa Ward, Hanoi; TPHCM; Đà Nẵng") == ["Hà Nội", "Hồ Chí Minh", "Đà Nẵng"]
    assert job_quality.guess_all_provinces_from_text("Hanoi, TP.HCM") == ["Hà Nội", "Hồ Chí Minh"]
    assert job_quality.guess_province_from_text("Ho Chi Minh City") == "Hồ Chí Minh"
    assert job_quality.guess_province_from_text("Bình Dương") is None


def main() -> int:
    tests = [
        test_province_centers_are_search_bias_only, test_province_names_single_source,
        test_classifier, test_quality_helpers, test_payload_validation,
        test_debt_collection_quality_filter_fix,
        test_work_locations, test_address_pipeline_standard, test_compute_job_updates,
        test_normalize_location_province_fallback, test_guess_province_from_text_recognizes_english_province_names,
        test_location_validation_and_multi_province,
        test_work_location_context_filtering, test_unknown_location_never_defaults_to_a_city,
        test_exact_address_takes_priority_over_approximate,
        test_extract_work_hours_free_text_preserves_split_shifts,
        test_hours_and_work_days_extraction_fix,
        test_compute_all_locations_c1_verified_requires_every_location_source_verified,
        test_detect_explicit_urgent_hiring,
        test_valid_categories_matches_new_taxonomy_and_classify_output_passes_validation,
        test_title_first_classification_company_not_used_for_cafe_cleaning,
        test_extract_phones_only_real_vietnam_mobile_numbers,
        test_deadline_day_is_open_like_the_screen_and_db,
        test_contact_needs_enough_digits_like_the_db_gate,
        test_email_counts_as_public_contact_but_not_as_phone_zalo_test_criterion,
        test_log_lines_mask_phone_and_email,
    ]
    for test in tests:
        test()
        print(f"✅ {test.__name__}")
    print(f"\n결과: {len(tests)}/{len(tests)} job quality tests passed")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f"❌ {exc}")
        raise SystemExit(1)
    except Exception as exc:
        print(f"❌ unexpected error: {exc}")
        raise SystemExit(1)
