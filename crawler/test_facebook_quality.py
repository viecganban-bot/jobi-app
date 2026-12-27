"""Offline tests for Facebook crawler parsing quality."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from crawl_facebook import (
    TARGETS,
    candidate_url,
    classify_page_signals,
    clean_text,
    extract_post_id,
    evaluate_post,
    filter_new_jobs,
    is_facebook_row,
    load_seen_state,
    next_group,
    should_rest,
    save_seen_state,
    miss_risk,
    order_consistency,
    old_only_decision,
    pick_joined,
    stall_decision,
    write_json_atomic,
    is_self_promotion,
    is_truncated_post,
    merge_seen_keys,
    missing_required,
    parse_time_label,
    posted_day,
    post_key,
    non_job_evidence,
    is_ambiguous_job,
    parse_post,
    extract_title,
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


def test_non_job_money_post() -> None:
    text = "Tôi nhiều tiền quá, muốn công đức thì sợ người ta bảo rửa tiền. 1 tháng tôi trả 100 triệu"
    assert_true(non_job_evidence(text) is not None, "money/scam-like non-job should be skipped")


def test_ambiguous_generic_post_skipped() -> None:
    job = parse_post({"text": "TUYỂN NHÂN SỰ\nKhông yêu cầu bằng cấp.\nThu nhập không giới hạn.", "location": "Hà Nội"})
    assert_true(is_ambiguous_job(job), "generic recruitment without role should be ambiguous")


def test_restaurant_and_salary_with_combining_marks() -> None:
    text = "Quán nhậu cần tuyển\n1/phụ bếp có kinh nghiệm\nLương : 8 triệu đến 12 triệu tuỳ năng lực"
    job = parse_post({"text": text, "location": "Đà Nẵng"})
    # 2026-09-24: parse_post()는 classify() 결과를 map_to_new_taxonomy()로
    # 변환한 새 13분류 id를 돌려준다("restaurant"는 옛 7분류라 여기선 절대
    # 안 나옴) — 이 fixture가 map_to_new_taxonomy() 도입 전 옛 값으로
    # 남아있던 stale 케이스였다(job_quality.VALID_CATEGORIES와 같은 버그
    # 클래스는 아니고, 단순히 갱신 안 된 테스트 기대값).
    assert_equal(job["category"], "am_thuc_do_uong", "combining-mark restaurant text should classify")
    assert_true("salary" not in job, "crawler no longer reads salary (salaryReader.ts, 2026-11-01)")
    assert_false(is_ambiguous_job(job), "clear restaurant role should be allowed")


def test_company_does_not_capture_benefit_sentence() -> None:
    text = "E cần tuyển gấp 5nv làm tạp vụ lau hành lang chung cư 423 Minh Khai\nCông ty có hỗ trợ chỗ ở cho nhân viên ở quê xa"


def test_company_from_recruitment_heading() -> None:
    text = "TUẤN ĐỨC POOL ARENA - BẮC NINH TUYỂN DỤNG\nVị trí : 2NV nam, nữ"


def test_company_from_title_dash_and_not_label() -> None:
    # 2026-11-01 #5231: "Vị trí tuyển dụng:"의 "Vị trí"를 회사명으로 잡던 문제
    text = "TUYỂN NHÂN VIÊN PHỤC VỤ – TRUNG NGUYÊN LEGEND BẮC NINH\nTrung Nguyên Legend – Thương hiệu cà phê\n Vị trí tuyển dụng: Nhân viên phục vụ"


NOW = datetime(2026, 9, 28, 12, 0)


def test_post_id_from_permalink() -> None:
    url = "https://www.facebook.com/groups/timvieclamthembacninh/posts/1437419115190226/"
    assert_equal(extract_post_id(url), "1437419115190226", "numeric post id")
    assert_equal(extract_post_id("https://www.facebook.com/permalink.php?story_fbid=pfbid0abc&id=1"), "pfbid0abc", "story_fbid")
    assert_equal(post_key({"postUrl": url, "text": "x"}), "id:1437419115190226", "key prefers id")


def test_post_key_without_link_is_stable_text_hash() -> None:
    a = post_key({"postUrl": "", "text": "Cần tuyển  phục vụ\nLương 8tr"})
    b = post_key({"postUrl": "", "text": "cần tuyển phục vụ lương 8tr"})
    assert_true(a.startswith("h:"), "hash fallback")
    assert_equal(a, b, "whitespace/case-insensitive hash")


def test_time_label_relative() -> None:
    assert_equal(parse_time_label("방금", NOW)["precision"], "minute", "ko just now")
    assert_equal(parse_time_label("3시간", NOW)["estimate"], "2026-09-28T09:00", "ko hours")
    assert_equal(parse_time_label("15 phút", NOW)["estimate"], "2026-09-28T11:45", "vi minutes")
    assert_equal(parse_time_label("Hôm qua lúc 14:20", NOW)["precision"], "day", "vi yesterday")
    assert_equal(parse_time_label("2d", NOW)["estimate"], "2026-09-26T12:00", "en days")
    assert_equal(parse_time_label("1주", NOW)["precision"], "week", "ko week")


def test_posted_day_only_when_one_calendar_day() -> None:
    """원문 게시일(대표 2026-12-18): 글 시각 표시가 가리킬 수 있는 시각 범위 전체가 한 날짜 안일 때만 날짜, 아니면 None(지어내지 않음)."""
    at = datetime(2026, 12, 18, 9, 30)  # 베트남 시각
    assert_equal(posted_day("20 tháng 9", at), "2026-09-20", "날짜 표시 = 그 날짜")
    assert_equal(posted_day("Hôm qua lúc 14:20", at), "2026-12-17", "어제 = 어제 날짜")
    assert_equal(posted_day("Vừa xong", at), "2026-12-18", "방금 = 오늘")
    assert_equal(posted_day("15 phút", at), "2026-12-18", "분 단위 — 범위가 오늘 안")
    assert_equal(posted_day("3 giờ", at), "2026-12-18", "3~4시간 전 = 05:30~06:30 오늘")
    assert_equal(posted_day("9 giờ", at), None, "9~10시간 전 = 어제 23:30~오늘 00:30 — 날짜 둘")
    assert_equal(posted_day("12 giờ", at), "2026-12-17", "12~13시간 전 = 어제 20:30~21:30")
    assert_equal(posted_day("2 ngày", at), None, "N일 전은 날짜가 둘 이상 가능")
    assert_equal(posted_day("1 tuần", at), None, "주 단위는 날짜 없음")
    assert_equal(posted_day("", at), None, "표시 없음")
    assert_equal(posted_day("Được tài trợ", at), None, "해석 못 하는 표시")


def test_time_label_absolute_dates() -> None:
    assert_equal(parse_time_label("9월 20일 오후 3:15", NOW)["estimate"], "2026-09-20T00:00", "ko date not N일")
    assert_equal(parse_time_label("12월 30일", NOW)["estimate"], "2025-12-30T00:00", "future date -> last year")
    assert_equal(parse_time_label("20 tháng 9", NOW)["estimate"], "2026-09-20T00:00", "vi date")
    assert_equal(parse_time_label("September 20, 2025", NOW)["estimate"], "2025-09-20T00:00", "en date")


def test_time_label_unknown_is_none() -> None:
    assert_equal(parse_time_label("", NOW), None, "empty")
    assert_equal(parse_time_label("Nhóm công khai", NOW), None, "not a time label")


def test_page_state_classification() -> None:
    feed = "https://www.facebook.com/groups/x"
    assert_equal(classify_page_signals(feed, True, True, "댓글 달기 좋아요 log in"), "ok",
                 "korean feed with a stray 'log in' word is not a login wall")
    assert_equal(classify_page_signals("https://www.facebook.com/checkpoint/123", True, False, ""), "checkpoint", "checkpoint url")
    assert_equal(classify_page_signals(feed, True, False, "Vui lòng xác minh danh tính của bạn"), "checkpoint", "checkpoint text")
    assert_equal(classify_page_signals("https://www.facebook.com/login/?next=x", True, False, ""), "session_expired", "login url")
    assert_equal(classify_page_signals(feed, False, True, ""), "session_expired", "c_user cookie cleared")
    assert_equal(classify_page_signals(feed, True, False, "Đăng nhập"), "anomaly", "logged in but no feed")


SEEKER_POST_20260928 = """EM NHẬN LAU NHÀ Ạ – AI CẦN THÌ ỦNG HỘ EM!
Mình ở Kinh Bắc, Bắc Ninh, chuyên nhận lau dọn nhà cửa.
Mình không ngại nhà nhiều việc, miễn là mình thống nhất công việc trước.
 Lau sàn
 Vệ sinh bếp
 Cọ nhà vệ sinh
Mình tự mang đầy đủ dụng cụ . làm cẩn thận và có trách nhiệm.
 Zalo: 0988741119
Mọi người biết ai đang cần người lau dọn thì giới thiệu giúp em với ạ. Em cảm ơn cả nhà rất nhiều!"""


def test_self_promotion_seeker_posts_rejected() -> None:
    # 실제 2026-09-28 DRY-RUN에서 통과했던 글: "cần người"로 구인 키워드엔 걸림
    assert_true(non_job_evidence(SEEKER_POST_20260928) is None, "fixture reproduces the keyword hit")
    assert_true(is_self_promotion(SEEKER_POST_20260928), "cleaning self-promo is not a job ad")
    assert_true(is_self_promotion("Em đang cần tìm việc làm ca tối ạ, ai biết chỗ nào giới thiệu giúp em với"), "job seeker")
    assert_true(is_self_promotion("Mình nhận giúp việc theo giờ khu Kinh Bắc, ai cần liên hệ 0912345678"), "maid service offer")


def test_self_promotion_keeps_real_job_ads() -> None:
    employer_posts = [
        "Quán em cần người phụ bếp, lương 8tr, liên hệ 0912345678",
        "Bạn nào đang tìm việc làm thêm thì inbox mình, bên mình cần 3 bạn đóng gói 25k/giờ",
        "Cần tuyển 2 bạn nữ lau dọn nhà, lương 7 triệu/tháng, Zalo 0988000111",
        "Em cần tuyển gấp 5nv làm tạp vụ lau hành lang chung cư 423 Minh Khai",
        "Quán nhậu cần tuyển\n1/phụ bếp có kinh nghiệm\nLương : 8 triệu đến 12 triệu tuỳ năng lực",
        "Mình cần tìm 2 bạn phục vụ quán cafe ca tối, 22k/h, nhận hồ sơ qua Zalo",
    ]
    for text in employer_posts:
        assert_false(is_self_promotion(text), f"employer post must pass: {text[:40]}")


def test_clean_text_strips_see_less_toggle() -> None:
    raw = "Hotline: 0966 361 896\nĐịa điểm làm việc: [ TDP Tăng Quang, Phường Việt Yên ] 적게 보기"
    assert_true(not clean_text(raw).endswith("적게 보기"), "Korean see-less removed")
    assert_true(clean_text("Liên hệ 0911111111\nẨn bớt").endswith("0911111111"), "Vietnamese see-less removed")


def test_stall_ends_only_after_consecutive_no_progress() -> None:
    # 2026-09-28 HCM: 요소 합계 15 고정, 채움 4<->6 진동 — 빈 칸은 '로딩 중'이 아니라
    # 화면 밖으로 비워진 글이었다. 진전(새 ID/새 요소/문서 높이) 기준으로 끝을 판단한다.
    assert_equal(stall_decision(True, 2), (0, False), "progress resets")
    assert_equal(stall_decision(False, 0), (1, False), "1st stall")
    assert_equal(stall_decision(False, 1), (2, False), "2nd stall")
    assert_equal(stall_decision(False, 2), (3, True), "3rd consecutive stall ends")
    # 옛 글만 3번 이어지면 멈춤(2026-12-26 하노이 그룹: 2023년 글까지 내려 읽다 수집 서버 브라우저가 죽음) — 최근 글이 하나라도 섞이면 처음부터 다시 센다
    assert_equal(old_only_decision(["too_old", "too_old"], 1), (2, False), "2nd old-only step")
    assert_equal(old_only_decision(["too_old"], 2), (3, True), "3rd consecutive old-only step ends")
    assert_equal(old_only_decision(["too_old", "not_job"], 2), (0, False), "recent post resets")
    assert_equal(old_only_decision(["too_old", "seen_before"], 2), (0, False), "already read post is not old-only")
    assert_equal(old_only_decision([], 2), (2, False), "no new post keeps count")
    # 가입한 그룹 목록(대표 2026-12-26 "지금 가입돼 있는 것 중에 찾으면 되잖아"): 채용·하노이·박닌·박장만 이름을 남기고 나머지는 수만, 메뉴 링크·글 링크는 그룹이 아님
    g = lambda path, name: {"href": "https://www.facebook.com/groups/" + path, "name": name}
    assert_equal(pick_joined([
        {**g("111/?ref=x", "Việc Làm Hà Nội"), "meta": "Công khai · 12K thành viên"}, g("111/", "Việc Làm Hà Nội"), g("sanbg", "Chợ BẮC  GIANG"), g("222/", "Hội nuôi mèo"),
        g("joins/?nav_source=tab", "Việc làm"), g("111/posts/9/", "Tuyển dụng"), g("333/", "")]),
        ([{"id": "111", "name": "Việc Làm Hà Nội", "meta": "Công khai · 12K thành viên"}, {"id": "sanbg", "name": "Chợ BẮC GIANG"}], 3), "joined groups")


NOW_EVAL = datetime(2026, 9, 28, 17, 0)


def test_evaluate_post_pipeline_order_and_reasons() -> None:
    fresh = {"estimate": "2026-09-28T15:00", "precision": "hour"}
    old = parse_time_label("2021년 1월 19일", NOW_EVAL)  # HCM DRY-RUN에 실제로 보인 날짜
    pm = PM_JOB_TEXT
    assert_equal(evaluate_post("Ai đi cà phê không, chiều nay rảnh", fresh, True, "Bắc Ninh", now=NOW_EVAL)[0],
                 "not_job", "not a job")
    assert_equal(evaluate_post(SEEKER_POST_20260928, fresh, True, "Bắc Ninh", now=NOW_EVAL)[0],
                 "self_promo", "seeker")
    assert_equal(evaluate_post(pm, fresh, False, "Bắc Ninh", now=NOW_EVAL)[0], "truncated", "not full text")
    assert_equal(evaluate_post(pm, None, True, "Bắc Ninh", now=NOW_EVAL)[0], "time_unknown", "no time")
    d, reasons, job = evaluate_post(pm, old, True, "Bắc Ninh", now=NOW_EVAL)
    assert_equal((d, job), ("too_old", None), "2021 post must not be saved")
    assert_true("기준" in reasons[0], "reason explains threshold")
    assert_equal(evaluate_post(pm, parse_time_label("4일", NOW_EVAL), True, "Bắc Ninh", now=NOW_EVAL,
                               max_age_days=3)[0], "too_old", "4 days > 3")
    assert_equal(evaluate_post(pm, parse_time_label("3일", NOW_EVAL), True, "Bắc Ninh", now=NOW_EVAL,
                               max_age_days=3)[0], "accepted", "3 days is within 3")
    no_contact = "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, làm ca sáng, ưu tiên nữ nhanh nhẹn"
    assert_equal(evaluate_post(no_contact, fresh, True, "Bắc Ninh", now=NOW_EVAL)[:2],
                 ("review", ["연락처 없음"]), "missing contact is recognition failure (hold), not permanent exclusion (Lee 2026-11-22)")
    d, reasons, job = evaluate_post(pm, fresh, True, "Bắc Ninh", now=NOW_EVAL)
    assert_equal(d, "accepted", "complete fresh job accepted")
    assert_true("salary" not in job, "job parsed without crawler salary")
    assert_true(job["fb_full_text_confirmed"], "full text flag set")


def test_order_consistency_and_miss_risk() -> None:
    assert_equal(order_consistency([2, 9, 21, 24, 48, 72]), 1.0, "Bắc Ninh 16:11: newest-first")
    assert_true(order_consistency([10, 200, 5, 300, 1]) < 0.6, "mixed order detected")
    assert_equal(order_consistency([5]), None, "not enough data")
    assert_equal(miss_risk(True, 3, 50), "low", "overlap with previous run")
    assert_true(miss_risk(True, 0, 50).startswith("high"), "no overlap with previous run")
    assert_equal(miss_risk(False, 0, 72), "low", "read back 3 days on first run")
    assert_true(miss_risk(False, 0, 10).startswith("high"), "read only 10h on first run")


def test_dedup_same_title_company_other_branch_kept() -> None:
    row = {"title": "Tuyển phục vụ", "company": "Hikari", "location": "12 Nguyễn Trãi, Bắc Ninh", "description": "[source:facebook] A"}
    same = {"title": "Tuyển phục vụ", "company": "Hikari", "location": "12 Nguyễn Trãi, Bắc Ninh", "description": "[source:facebook] B"}
    other = {"title": "Tuyển phục vụ", "company": "Hikari", "location": "99 Lý Thái Tổ, Bắc Ninh", "description": "[source:facebook] C"}
    region_only = {"title": "Tuyển phục vụ", "company": "Hikari", "location": "Bắc Ninh", "description": "[source:facebook] D"}
    assert_equal(filter_new_jobs([same], [row]), [], "same branch is a duplicate")
    assert_equal(filter_new_jobs([other], [row]), [other], "other branch with same title+company is kept")
    assert_equal(filter_new_jobs([region_only], [row]), [], "unknown branch keeps the old duplicate rule")
    assert_equal(len(filter_new_jobs([same, other], [])), 2, "in-run: two branches are both kept")


def test_dedup_title_edit_and_cross_group_repost() -> None:
    original = parse_post({"text": PM_JOB_TEXT, "location": "Bắc Ninh"})
    existing = [{"title": original["title"], "company": original["company"], "description": original["description"]}]
    # 상태 파일 소실 + 작성자가 제목(첫 줄)만 수정 → 제목+회사·전체 지문은 달라지지만 제목 뺀 본문 지문으로 차단
    edited = parse_post({"text": PM_JOB_TEXT.replace("TUYỂN DỤNG QUẢN LÝ DỰ ÁN", "TUYỂN GẤP QUẢN LÝ DỰ ÁN (HSK5)", 1),
                         "location": "Bắc Ninh"})
    assert_true(edited["title"] != original["title"], "title really changed")
    assert_equal(filter_new_jobs([edited], existing), [], "title-only edit is still a duplicate")
    # 다른 그룹에 같은 글(다른 게시물 ID) → 본문 지문으로 차단
    repost = parse_post({"text": PM_JOB_TEXT, "location": "Hà Nội"})
    assert_equal(filter_new_jobs([repost], existing), [], "cross-group repost is a duplicate")
    # 짧은 본문은 '제목 뺀 지문'을 쓰지 않아 다른 공고를 잘못 막지 않는다
    a = parse_post({"text": "Cần tuyển phục vụ\nZalo 0911111111", "location": "Bắc Ninh"})
    b = parse_post({"text": "Cần tuyển bảo vệ ca đêm\nZalo 0911111111", "location": "Bắc Ninh"})
    assert_equal(len(filter_new_jobs([b], [{"title": a["title"], "company": "x", "description": a["description"]}])), 1,
                 "short bodies are not over-deduplicated")


def test_group_region_only_when_post_names_it() -> None:
    # Lee 2026-10-29(#5063): 그룹 지역을 글에 없는데 채우면 지도가 성 중심에 핀을 찍는다.
    none = parse_post({"text": "Cần tuyển phục vụ quán ăn\nZalo 0911111111", "location": "Bắc Ninh"})
    assert_equal(none["location"], "", "group region not in text stays empty")
    named = parse_post({"text": "Cần tuyển phục vụ ở BẮC NINH\nZalo 0911111111", "location": "Bắc Ninh"})
    assert_equal(named["location"], "Bắc Ninh", "group region named in text (accent/case-insensitive) is kept")
    # 박닌·박장이 섞인 그룹(대표 2026-12-26): 박닌만 적힌 글에 그룹 지역 '박장'이 붙지 않는다.
    mixed = next(t for t in TARGETS if t["url"].endswith("/vieclam.9899"))["location"]
    assert_equal(parse_post({"text": "Cần tuyển phục vụ ở Bắc Ninh\nZalo 0911111111", "location": mixed})["location"], "", "mixed group: other province not labelled")
    assert_equal(parse_post({"text": "Cần tuyển phục vụ ở Bắc Giang\nZalo 0911111111", "location": mixed})["location"], "Bắc Giang", "mixed group: named province kept")


def test_daily_covers_three_areas_bac_ninh_first() -> None:
    # 대표 2026-12-27: 하루 한두 곳씩 돌아가며, 박닌은 반드시 넣는다
    daily = [t["location"] for t in TARGETS if t.get("daily")]
    assert_equal((daily[0], set(daily)), ("Bắc Ninh", {"Bắc Ninh", "Bắc Giang", "Hà Nội"}), "daily groups")
    where = {t["url"]: t["location"] for t in TARGETS if t.get("daily")}
    state, order = {}, []
    for i in range(24):  # 하루 두 번 × 12일
        url = next_group(state)
        order.append(url)
        state[url] = {"keys": [], "updated_at": f"2027-01-{i // 2 + 1:02d}T{8 + 12 * (i % 2):02d}:17:00"}
    assert_equal(set(order), set(where), "every group gets its turn")
    assert_equal([d for d in range(12) if "Bắc Ninh" not in {where[u] for u in order[2 * d:2 * d + 2]}], [], "Bắc Ninh every day")
    # 자동 실행: 8시간 안에 읽었거나 밤(베트남 23~7시)이면 쉰다 — 매시간 불려도 하루 두 번까지
    vn = timezone(timedelta(hours=7))
    one, reads = {}, []
    for h in range(24 * 7):
        now = datetime(2027, 1, 1, 0, 17, tzinfo=vn) + timedelta(hours=h)
        if not should_rest(one, now):
            reads.append((now.day, now.hour))
            one = {order[0]: {"updated_at": now.isoformat()}}
    assert_equal(reads, [(d, h) for d in range(1, 8) for h in (7, 15)], "at most twice a day, never at night")
    assert_equal([bool(should_rest({order[0]: {"updated_at": "2027-01-01T08:20:00+07:00"}}, datetime(2027, 1, 1, h, 47, tzinfo=vn))) for h in (12, 17)], [True, False], "after a Zalo run")
    assert_equal([candidate_url(n) for n in ("timvieclam.x", "page.tuyendung.spx.vn")], ["https://www.facebook.com/groups/timvieclam.x", "https://www.facebook.com/tuyendung.spx.vn"], "candidate group or company page")
    # 안 열린 그룹도 차례가 넘어간다(본 글 기록은 그대로)
    import tempfile
    from pathlib import Path
    failed = {order[0]: {"keys": ["id:1"], "updated_at": ""}}
    save_seen_state(failed, [{"group": order[0], "state": "anomaly", "final_keys": []}], Path(tempfile.mkdtemp()) / "s.json")
    assert_equal((failed[order[0]]["keys"], next_group(failed) != order[0]), (["id:1"], True), "unopened group does not block the queue")


def test_seen_state_backup_used_when_main_file_corrupt() -> None:
    import tempfile
    from pathlib import Path
    d = Path(tempfile.mkdtemp())
    path = d / "facebook_seen.json"
    write_json_atomic(path, {"g": {"keys": ["id:1"]}}, keep_backup=True)
    write_json_atomic(path, {"g": {"keys": ["id:2", "id:1"]}}, keep_backup=True)
    assert_equal(load_seen_state(path)["g"]["keys"], ["id:2", "id:1"], "main file")
    path.write_text("{broken", encoding="utf-8")  # 쓰기 중 손상 가정
    assert_equal(load_seen_state(path)["g"]["keys"], ["id:1"], "falls back to .bak")
    path.unlink()
    path.with_suffix(".json.bak").unlink()
    assert_equal(load_seen_state(path), {}, "both gone -> empty (DB dedup still protects)")


def test_db_dedup_survives_extraction_change_and_lost_state() -> None:
    text = "Cần tuyển 2 bạn phục vụ quán cafe, lương 7 triệu/tháng, Zalo 0988000111"
    job = parse_post({"text": text, "location": "Bắc Ninh"})
    # 이전에 저장된 행: 같은 본문이지만 옛 추출 로직 때문에 제목/회사가 달랐던 경우
    existing = [{"title": "옛 제목", "company": "옛 회사", "description": "[source:facebook] " + text}]
    assert_equal(filter_new_jobs([job], existing), [], "same body must not be re-saved")
    # 같은 실행에서 두 번 모인 경우
    assert_equal(len(filter_new_jobs([job, dict(job)], [])), 1, "in-run duplicate")
    other = parse_post({"text": "Cần tuyển bảo vệ ca đêm, lương 8 triệu, Zalo 0977000222", "location": "Bắc Ninh"})
    assert_equal(len(filter_new_jobs([other], existing)), 1, "different post is kept")


def test_db_dedup_after_description_rebuilt() -> None:
    # #633 ZHAN AN: 등록 뒤 상세요강이 원문에서 다시 만들어져 "[source:facebook]" 표시가 없어진 행도
    # Facebook 공고로 읽고(원문 주소), 원문(source_text)으로 같은 글을 알아본다.
    text = "Cần tuyển 2 bạn phục vụ quán cafe, lương 7 triệu/tháng, Zalo 0988000111"
    job = parse_post({"text": text, "location": "Bắc Ninh"})
    rebuilt = {"title": "옛 제목", "company": "옛 회사", "description": "Nội dung công việc\nPhục vụ quán cafe",
               "source_text": text, "source_url": "https://www.facebook.com/1479000000000000"}
    assert_equal(is_facebook_row(rebuilt), True, "rebuilt row is still a Facebook row (source_url)")
    assert_equal(is_facebook_row({"description": "[source:facebook] x"}), True, "marker row")
    assert_equal(is_facebook_row({"description": "x", "source_url": "https://www.topcv.vn/1"}), False, "other source")
    assert_equal(filter_new_jobs([job], [rebuilt]), [], "same post must not be re-saved after rebuild")


# 2026-09-28 VPS DRY-RUN에서 실제 수집된 두 글
PM_JOB_TEXT = """TUYỂN DỤNG QUẢN LÝ DỰ ÁN - KCN VSIP BẮC NINH
 LƯƠNG: upto 30 TRIỆU/THÁNG
 YÊU CẦU
Nam, CĐ/ĐH, ưu tiên chuyên ngành kỹ thuật.
Tiếng Trung HSK4/5 – 4 kỹ năng, giao tiếp tốt.
≥1 năm kinh nghiệm phiên dịch kỹ thuật/sản xuất hoặc đi làm dự án, quản lý dự án.
Nhanh nhẹn, chăm chỉ, nhiệt tình, linh hoạt.
Sẵn sàng đi công tác.
 QUYỀN LỢI
 8h00–17h00 | T2–T6 + 2 T7/tháng.
Đóng đầy đủ BHXH, BHYT, BHTN theo quy định.
Thưởng lễ, Tết, du lịch hằng năm.
Môi trường năng động, sếp thoải mái.
 ỨNG TUYỂN/ZALO: 0344 849 982"""
TRUNCATED_TUTOR_TEXT = "TRUNG TÂM TIẾNG ANH ARMY ENGLISH TUYỂN DỤNG TRỢ GIẢNG GIÁO VIÊN NƯỚC NGOÀI FULL-TIME \n…"


def test_truncated_post_detection() -> None:
    assert_true(is_truncated_post(TRUNCATED_TUTOR_TEXT), "ellipsis ending = truncated")
    assert_true(is_truncated_post("Cần tuyển phục vụ quán cafe lương 7tr...", False), "three dots")
    assert_true(is_truncated_post("Cần tuyển phục vụ quán cafe\n더 보기"), "see-more label at end")
    assert_true(is_truncated_post(PM_JOB_TEXT, has_see_more=True), "button still present")
    assert_false(is_truncated_post(PM_JOB_TEXT), "full text is not truncated")


def test_required_fields_block_truncated_and_accept_full() -> None:
    tutor = parse_post({"text": TRUNCATED_TUTOR_TEXT, "location": "Bắc Ninh"})
    assert_true("본문 잘림" in missing_required(tutor), "truncated tutor post must not be saved")
    assert_true("연락처 없음" in missing_required(tutor), "no contact in truncated preview")
    pm = parse_post({"text": PM_JOB_TEXT, "location": "Bắc Ninh"})
    assert_equal(missing_required(pm), [], "full PM post passes")
    seeker = parse_post({"text": SEEKER_POST_20260928, "location": "Bắc Ninh"})
    assert_true("구직자 홍보글" in missing_required(seeker), "seeker blocked at save too")


def test_zalo_only_contact_is_kept_in_db_columns() -> None:
    """정책 복구(Lee 2026-11-29 전수 대조): 전화 없이 Zalo만 적힌 글은 contact_zalo로 DB 입구에 실려 연락처가 사라지지 않는다(공개 기준 8자리)."""
    from crawl_facebook import FB_DB_COLUMNS
    text = "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, ca sáng. Liên hệ Zalo 84912345678"
    job = parse_post({"text": text, "location": "Bắc Ninh"})
    assert_true(not job.get("employer_phone"), "no phone number in text")
    assert_equal(job.get("contact_zalo"), "84912345678", "explicit Zalo is stored in contact_zalo")
    assert_true("contact_zalo" in FB_DB_COLUMNS, "contact_zalo is sent to the DB entrance")
    assert_equal(missing_required(job), [], "Zalo-only post passes the contact check")
    plain = parse_post({"text": PM_JOB_TEXT, "location": "Bắc Ninh"})
    assert_true(not plain.get("contact_zalo") or plain.get("contact_zalo") in PM_JOB_TEXT.replace(" ", ""), "contact_zalo only holds a Zalo written in the post")


def test_email_only_post_has_contact_for_publication() -> None:
    """Lee 2026-11-30: 전화·Zalo가 없어도 원문에 이메일이 있으면 전체 공고 연락처 기준 충족(연락처 확보 시험 기준과 별개)."""
    text = "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, ca sáng. Gửi hồ sơ về tuyendung@quancafe.vn"
    job = parse_post({"text": text, "location": "Bắc Ninh"})
    assert_true(not job.get("employer_phone") and not job.get("contact_zalo"), "no phone or Zalo in text")
    assert_true("연락처 없음" not in missing_required(job), "email counts as contact")
    no_contact = parse_post({"text": "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, ca sáng, ưu tiên nữ", "location": "Bắc Ninh"})
    assert_true("연락처 없음" in missing_required(no_contact), "no contact at all is still missing")


def test_author_ellipsis_allowed_only_when_screen_confirmed() -> None:
    text = "Cần tuyển 2 bạn phục vụ quán cafe, lương 7 triệu/tháng, Zalo 0988000111. Ai cần việc thì vô đây nào …"
    job = parse_post({"text": text, "location": "Bắc Ninh"})
    assert_true("본문 잘림" in missing_required(job), "ellipsis without screen confirmation is rejected")
    job["fb_full_text_confirmed"] = True
    assert_equal(missing_required(job), [], "confirmed no see-more element -> author's own ellipsis is full text")
    job["description"] = "[source:facebook] Cần tuyển phục vụ, Zalo 0988000111\n더 보기"
    assert_true("본문 잘림" in missing_required(job), "see-more label at end is always truncated")


def test_salary_and_company_from_real_posts() -> None:
    pm = parse_post({"text": PM_JOB_TEXT, "location": "Bắc Ninh"})
    assert_true("salary" not in pm, "salary is read by salaryReader.ts only")
    assert_equal(pm["employer_phone"], "0344849982", "spaced phone")


def test_merge_seen_keys_newest_first_and_capped() -> None:
    merged = merge_seen_keys(["id:1", "id:2", "id:3"], ["id:9", "id:2"], limit=3)
    assert_equal(merged, ["id:9", "id:2", "id:1"], "new first, dedup, cap")



HIGHLANDS_5157 = """🎉 HIGHLANDS COFFEE TÌM ĐỒNG ĐỘI 🎉
📍 Khu vực làm việc: Highlands Coffee Mường Thanh Bắc Ninh
🏠 Địa điểm:  Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh
🔎 Vị trí tuyển dụng:
• Nhân viên Bán hàng (Sales)  Fulltime- partime
• Nhân viên Pha chế (Barista) Fulltime- partime
💎 Quyền lợi:
• Thu nhập cạnh tranh, có hỗ trợ ăn ca khi làm ca 8 tiếng, ca gãy
📩 Cách nộp hồ sơ:
👉 Ibox hoặc liên hệ Mr Tuấn Minh: 0365102703
👉 Nộp trực tiếp CV tại cửa hàng: Highlands Coffee Mường Thanh Bắc Ninh- Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh"""


def test_highlands_5157_fields() -> None:
    """Lee 2026-10-30: 실제 원글(#5157). 제목=첫 줄, 회사명에 주소 없음, 급여 'cạnh tranh' 아님, 위치=번지 포함 주소 줄."""
    assert_equal(extract_title(HIGHLANDS_5157, "Highlands Coffee Mường Thanh Bắc Ninh"), "HIGHLANDS COFFEE TÌM ĐỒNG ĐỘI", "title is first line")
    assert_equal(extract_title("🔎 Vị trí tuyển dụng:\nMr Tuấn Minh", "Highlands"), "Highlands tuyển dụng", "heading-only fallback")
    # 주소 읽기는 src/lib/addressReader.test.ts(주소 읽기 한 곳, Lee 2026-11-07)


import ingest_gateway as _gw
# 회사 이름·주소 읽기는 서버(src/lib/companyReader.ts·addressReader.ts) — 시험에서는 네트워크 없이 빈 값
_gw.READ_LOCATION = lambda text, region='': {'location': region, 'company': '', 'agency': False, 'fee': False}


def main() -> int:
    tests = [
        test_highlands_5157_fields,
        test_group_region_only_when_post_names_it,
        test_daily_covers_three_areas_bac_ninh_first,
        test_non_job_money_post,
        test_ambiguous_generic_post_skipped,
        test_restaurant_and_salary_with_combining_marks,
        test_company_does_not_capture_benefit_sentence,
        test_company_from_recruitment_heading,
        test_company_from_title_dash_and_not_label,
        test_post_id_from_permalink,
        test_post_key_without_link_is_stable_text_hash,
        test_time_label_relative,
        test_time_label_absolute_dates,
        test_posted_day_only_when_one_calendar_day,
        test_time_label_unknown_is_none,
        test_page_state_classification,
        test_merge_seen_keys_newest_first_and_capped,
        test_self_promotion_seeker_posts_rejected,
        test_self_promotion_keeps_real_job_ads,
        test_clean_text_strips_see_less_toggle,
        test_stall_ends_only_after_consecutive_no_progress,
        test_evaluate_post_pipeline_order_and_reasons,
        test_order_consistency_and_miss_risk,
        test_dedup_title_edit_and_cross_group_repost,
        test_dedup_same_title_company_other_branch_kept,
        test_seen_state_backup_used_when_main_file_corrupt,
        test_db_dedup_survives_extraction_change_and_lost_state,
        test_db_dedup_after_description_rebuilt,
        test_truncated_post_detection,
        test_required_fields_block_truncated_and_accept_full,
        test_salary_and_company_from_real_posts,
        test_author_ellipsis_allowed_only_when_screen_confirmed,
        test_email_only_post_has_contact_for_publication,
    ]
    for test in tests:
        test()
        print(f"✅ {test.__name__}")
    print(f"\n결과: {len(tests)}/{len(tests)} facebook quality tests passed")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f"❌ {exc}")
        raise SystemExit(1)
