"""Integration-adjacent tests for the address pipeline pieces that live in
geocode.py / crawl_topcv.py (not job_quality.py, which stays dependency-free).
No live network calls and no DB writes — geocode.py's region-match helper is
tested directly with synthetic Geoapify-shaped dicts, and crawl_topcv.py's
duplicate-location logic is tested with synthetic resolved rows. Needs
SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY in the environment only because
crawl_topcv.py and geocode.py both create a Supabase client at import time
(same requirement as running the real crawler) — this test never calls it.
"""

from __future__ import annotations

import asyncio
import os
from contextlib import contextmanager

import crawl_topcv
import ingest_gateway

import geocode

_read_site_default = ingest_gateway.READ_SITE_ADDRESSES
from crawl_topcv import (
    _address_core,
    _compute_job_recruitment_regions,
    _filter_new_only_candidates,
    candidate_key,
    load_seen_hrefs,
    seen_keys_from_details,
    remember_seen_hrefs,
    _group_candidates_by_core_location,
    _haversine_km,
    _is_duplicate_location,
    _segment_has_specific_place_signal,
    _select_group_representative,
    _select_sample_window,
    _specificity_score,
    _strip_recruitment_region_suffix,
    resolve_work_locations,
)
from geocode import (
    _bbox_for_province,
    _largest_cluster_within_km,
    _place_name_matches,
    _region_text_matches,
    build_query_variants,
    extract_place_name,
    normalize_address_for_query,
    resolve_coordinate_accuracy,
    source_coordinate_matches_location,
)
from job_quality import (
    ascii_key,
    canonical_job_key,
    classify_work_location_candidate,
    compute_all_locations_c1_verified,
    gate_auto_publish,
    has_application_path,
)


@contextmanager
def _intake(answer=None):
    """받는 곳(api/intake) 보내기를 가짜로 — 넘긴 글을 모아 돌려준다(실제 호출 없음, 받기 전용 열쇠가 있는 실행처럼)."""
    sent: list[dict] = []
    send, key = crawl_topcv.intake_send.send, os.environ.get("INTAKE_RECEIVE_KEY")
    crawl_topcv.intake_send.send = lambda job, **_k: sent.append(job) or dict(answer or {"kind": "done", "status": "registered", "job_ids": [4572]})
    os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40
    try:
        yield sent
    finally:
        crawl_topcv.intake_send.send = send
        os.environ.pop("INTAKE_RECEIVE_KEY", None) if key is None else os.environ.__setitem__("INTAKE_RECEIVE_KEY", key)


def assert_equal(actual, expected, label: str) -> None:
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")


def assert_true(value, label: str) -> None:
    if not value:
        raise AssertionError(label)


def assert_false(value, label: str) -> None:
    if value:
        raise AssertionError(label)


def test_region_text_matches() -> None:
    # No expectation given -> always considered a match (nothing to check against).
    assert_true(_region_text_matches({"state": "Bình Dương"}, None), "no expected region -> always matches")
    assert_true(_region_text_matches({"state": "Bình Dương"}, ""), "empty expected region -> always matches")

    # Real match in 'state'.
    assert_true(
        _region_text_matches({"state": "Bình Dương", "county": None, "city": None, "formatted": ""}, "Bình Dương"),
        "expected province found in 'state' field",
    )
    # Real match only in 'formatted' (state/county/city all missing/empty).
    assert_true(
        _region_text_matches({"formatted": "123 Abc, Thủ Dầu Một, Bình Dương, Việt Nam"}, "Bình Dương"),
        "expected province found only in 'formatted' still counts",
    )
    # Mismatch — a genuinely unrelated province (not in the same 2025 merger
    # group as the expected one) must still be rejected.
    assert_false(
        _region_text_matches(
            {"state": "Hà Nội", "county": "Cầu Giấy", "city": "", "formatted": "..., Cầu Giấy, Hà Nội, Việt Nam"},
            "Cần Thơ",
        ),
        "candidate resolves to Hà Nội when the source line said Cần Thơ (unrelated provinces) -> must NOT match",
    )
    # Diacritics/case must not cause a false mismatch.
    assert_true(
        _region_text_matches({"state": "binh duong"}, "Bình Dương"),
        "ascii-folded comparison must still match despite diacritics/case differences",
    )

    # Notation variants of the SAME province (not a merger) must match in
    # either direction — vieclam24h/Geoapify write Hồ Chí Minh several ways.
    assert_true(
        _region_text_matches({"state": "Thành phố Hồ Chí Minh"}, "TP.HCM"),
        "'TP.HCM' expected must match a 'Thành phố Hồ Chí Minh' state field (same province, different notation)",
    )
    assert_true(
        _region_text_matches({"state": "Hồ Chí Minh"}, "HCM"),
        "'HCM' abbreviation must match a full 'Hồ Chí Minh' state field",
    )


def test_region_alias_2025_merger_binh_duong_to_ho_chi_minh() -> None:
    # General, versioned 2025 province-merger table (vn_province_merger_2025.py)
    # — NOT a per-province special case. Every merged pair must match in BOTH
    # directions: raw text using the old name vs. the new name, and Geoapify/
    # OSM (which lags real administrative changes) returning either.

    # Bình Dương (old) <-> Hồ Chí Minh (new, merged group also includes Bà Rịa
    # - Vũng Tàu) — this direction was already covered by the old one-off
    # district-list exception; still covered here by the general table.
    assert_true(
        _region_text_matches({"state": "Hồ Chí Minh", "county": "Dĩ An"}, "Bình Dương"),
        "expected 'Bình Dương' + returned Hồ Chí Minh/Dĩ An -> must match (same 2025 merger group)",
    )
    # The reverse direction — expected the NEW name, geocoder returns the OLD
    # one — was the original bug this whole session's user report is about
    # (sb-4369: raw text said "Tây Ninh", Geoapify returned "Long An"). Must
    # now match too, and this is no longer conditional on a hand-picked
    # district list (e.g. "Quận 1" was previously rejected as "not an
    # evidenced ex-Bình Dương district" — under the general table it's simply
    # a district of the same (now-merged) province and must match).
    assert_true(
        _region_text_matches({"state": "Bình Dương", "county": "Thuận An"}, "TP.HCM"),
        "expected 'TP.HCM' + returned Bình Dương -> must match (reverse direction of the same merger)",
    )
    assert_true(
        _region_text_matches({"state": "Hồ Chí Minh", "county": "Quận 1"}, "Bình Dương"),
        "expected 'Bình Dương' + returned Hồ Chí Minh/Quận 1 -> must match (any district of the merged province, not just an evidenced list)",
    )

    # The real sb-4369 case: raw address said "Tây Ninh" (new name), Geoapify
    # returned "Long An" (old name, merged into the same new Tây Ninh).
    assert_true(
        _region_text_matches({"state": "Long An", "county": "Tân An"}, "Tây Ninh"),
        "expected 'Tây Ninh' + returned Long An -> must match (2025 merger: Long An + Tây Ninh -> new Tây Ninh)",
    )
    # And the reverse: raw text uses the old "Long An" name, geocoder returns
    # the new "Tây Ninh".
    assert_true(
        _region_text_matches({"state": "Tây Ninh"}, "Long An"),
        "expected 'Long An' + returned Tây Ninh -> must match (reverse direction)",
    )

    # A province genuinely NOT in the same merger group must still be
    # rejected — the general table must not become "anything matches
    # anything". Long An merged into Tây Ninh, not into Hà Nội.
    assert_false(
        _region_text_matches({"state": "Hà Nội"}, "Long An"),
        "expected 'Long An' + returned Hà Nội (unrelated province, not the same merger group) -> must NOT match",
    )


def test_region_match_recognizes_known_sub_city() -> None:
    # 실사례 회귀(2026-09-04, 사용자 지시 4단계 — C3 31건 중 10건 이상 개별
    # 분석 중 발견): "Thủ Đức"는 2021년부터 Hồ Chí Minh 산하 thành phố일 뿐
    # 별도 성이었던 적이 없는데도, Geoapify가 city 필드에 "Thủ Đức"만 채우고
    # state/county는 비워서 반환하는 경우가 많아(실측), 상위 지역명("TP.HCM")
    # 과 문자열이 전혀 겹치지 않는다는 이유로 최소 6건이 "다른 행정구역과
    # 충돌"로 잘못 거부됐다(실제로는 전부 정확한 TP.HCM 주소). "Dĩ An"/
    # "Thuận An"도 동일 패턴(구 Bình Dương 산하 thành phố, 2025 통합 이후
    # Hồ Chí Minh 그룹에 속함).
    assert_true(
        _region_text_matches({"city": "Thủ Đức"}, "TP.HCM"),
        "expected 'TP.HCM' + returned bare city='Thủ Đức' (no state/county at all) -> must match, Thủ Đức has been part of HCMC since 2021",
    )
    assert_true(
        _region_text_matches({"city": "Dĩ An"}, "Bình Dương"),
        "expected 'Bình Dương' + returned city='Dĩ An' -> must match (Dĩ An is a city within old Bình Dương)",
    )
    assert_true(
        _region_text_matches({"city": "Thuận An"}, "TP.HCM"),
        "expected 'TP.HCM' (new name) + returned city='Thuận An' (a city of old Bình Dương) -> must match through the 2025 merger group too",
    )
    # Must not over-generalize: a known sub-city name must still be rejected
    # when the expected province is genuinely unrelated to its real parent.
    assert_false(
        _region_text_matches({"city": "Thủ Đức"}, "Hà Nội"),
        "expected 'Hà Nội' + returned city='Thủ Đức' (belongs to HCMC, not Hà Nội) -> must NOT match",
    )


def test_normalize_address_for_query() -> None:
    # Strategy 3: strip "(cũ)"-style former-name annotations and dedupe
    # repeated comma segments — the real job 4366 text that motivated this.
    assert_equal(
        normalize_address_for_query("KCN Sóng Thần 1, Dĩ An, Bình Dương (cũ)., Dĩ An"),
        "KCN Sóng Thần 1, Dĩ An, Bình Dương",
        "strips (cũ) annotation and collapses the repeated 'Dĩ An' segment",
    )
    assert_equal(
        normalize_address_for_query("17 Phạm Hùng, Nam Từ Liêm"),
        "17 Phạm Hùng, Nam Từ Liêm",
        "an address with nothing to normalize is returned unchanged",
    )


def test_extract_place_name() -> None:
    assert_equal(extract_place_name("Lô K, Đường Số 6, KCN Liên Chiểu, Liên Chiểu"), "Lô K", "leading 'Lô X' extracted")
    assert_equal(
        extract_place_name("KCN Thăng Long 2 – Hưng Yên, Yên Mỹ"),
        "KCN Thăng Long 2 – Hưng Yên",
        "'KCN ...' extracted up to the next comma",
    )
    assert_equal(extract_place_name("17 Phạm Hùng, Nam Từ Liêm"), None, "no KCN/CCN/Tòa nhà/Lô signal -> None")


def test_build_query_variants() -> None:
    variants = build_query_variants("KCN Sóng Thần 1, Dĩ An, Bình Dương (cũ)., Dĩ An", "Bình Dương")
    types = [v["type"] for v in variants]
    assert_true("raw" in types, "raw variant always present")
    assert_true("normalized" in types, "normalized variant present when (cũ)/dedup changes the text")
    assert_true("place_name_only" in types, "place_name_only variant present when a KCN/Lô/... name is extractable")
    # 'structured' variant only makes sense when the trailing comma segment
    # differs from the province itself (otherwise it would just repeat "X, Bình Dương, Bình Dương, Vietnam").
    variants2 = build_query_variants("17 Phạm Hùng, Hà Nội", "Hà Nội")
    types2 = [v["type"] for v in variants2]
    assert_true("structured" not in types2, "structured variant skipped when the trailing segment IS the province itself")

    variants3 = build_query_variants("Lô 2.19B, Khu Công Nghiệp Trà Nóc 2, Ô Môn", "Cần Thơ")
    types3 = [v["type"] for v in variants3]
    assert_true("structured" in types3, "structured variant present when the trailing segment is a real district, not the province")


def test_place_name_matches() -> None:
    assert_equal(_place_name_matches({"formatted": "abc"}, None), None, "no place name to check -> None (not applicable)")
    assert_true(
        _place_name_matches({"name": "KCN Sóng Thần 1", "formatted": "..."}, "KCN Sóng Thần 1"),
        "exact place name found in 'name' field",
    )
    assert_false(
        _place_name_matches({"formatted": "Ga Liên Chiểu, Lien Chieu, Vietnam"}, "Lô K"),
        "place name not present anywhere in the result -> False",
    )


def test_source_coordinate_matches_location() -> None:
    """실사례로 검증(2026-09-04, 사용자 지시 — vieclam24h 상세페이지 30건
    읽기 전용 구조 조사로 확인된 2건의 실제 employer_info 좌표):
    - DOJI: contact_address와 이 공고의 근무지 텍스트가 실제로 같은 건물을
      가리킴(Google 지도 독립 대조 완료, 오차 ~27m) -> True여야 함.
    - "Pha Ánh Ráng Chiều" 식당: 공고 하나에 근무지 2곳 — contact_address는
      그중 "Hàn Thuyên" 쪽과만 일치하고 "Hai Bà Trưng" 쪽과는 다른 곳(각각
      Google 지도로 독립 검증 완료, ~17m/~47m) -> 하나는 True, 하나는 False."""
    doji_contact = "Tầng 7 - Tòa nhà DOJI Tower - Số 5 Lê Duẩn - Ba Đình - Hà Nội"
    doji_location = "DOJI Tower, Số 5 Lê Duẩn, Ba Đình, Hà Nội, Ba Đình"
    assert_true(
        source_coordinate_matches_location(doji_contact, doji_location),
        "DOJI's employer contact_address must match this job's own DOJI Tower work-location text",
    )

    restaurant_contact = "23 Hàn Thuyên, P. Bến Nghé, Q1"
    han_thuyen_location = "23 Hàn Thuyên, Quận 1"
    hai_ba_trung_location = "74/7C Hai Bà Trưng, Quận 1"
    assert_true(
        source_coordinate_matches_location(restaurant_contact, han_thuyen_location),
        "employer contact_address ('23 Hàn Thuyên...') must match the work location that's the same street+number",
    )
    assert_false(
        source_coordinate_matches_location(restaurant_contact, hai_ba_trung_location),
        "employer contact_address ('23 Hàn Thuyên...') must NOT be applied to a genuinely different work location ('Hai Bà Trưng') just because they're the same job posting",
    )

    # Edge cases.
    assert_false(source_coordinate_matches_location("", doji_location), "empty contact_address -> never matches")
    assert_false(source_coordinate_matches_location(doji_contact, ""), "empty location_address -> never matches")
    assert_false(source_coordinate_matches_location(None, doji_location), "None contact_address -> never raises, never matches")
    assert_false(
        source_coordinate_matches_location("Hồ Chí Minh", "123 Nguyễn Huệ, Quận 1, TP.HCM"),
        "genuinely unrelated contact_address (no shared core identifier text) must not match",
    )
    assert_false(
        source_coordinate_matches_location("Số 1, Quận 1, TP.HCM", "1, Quận 1"),
        "a too-short core identifier (below the minimum length guard) must never trivially match, even if it's technically a substring",
    )


def test_resolve_coordinate_accuracy_tiers_with_mocked_geocoder() -> None:
    """No live network — geocode._geocode_query_raw is monkeypatched so each
    of the 4 tiers can be regression-tested deterministically. The exact
    scenarios (data shapes, not addresses) mirror the real vieclam24h cases
    validated live this round: 'exact' (Hà Nội, 17 Phạm Hùng — 3 variants,
    same building), 'ward' (Hưng Yên, KCN Thăng Long 2 — converge on a real
    district, place name unconfirmed), 'region' (Cần Thơ — only a province-
    wide centroid), 'unresolved' (Bình Dương, 230A/2 — a near-correct hit
    outvoted 1-vs-1 by a same-named-but-far-away centroid), plus 2 further
    real-case regressions found during the 2026-09-04 C1 전수검증: addr5
    (OfficeHaus — sparse-metadata false conflict) and addr6 (Bình Đường 3 —
    low-confidence street-name mismatch wrongly reaching 'exact')."""
    import geocode as geocode_module

    def _success(lat, lng, result_type, state=None, county=None, city=None, name=None, formatted="", street=None, address_line1=None):
        return {
            "status": "success", "lat": lat, "lng": lng,
            "top": {
                "result_type": result_type, "state": state, "county": county, "city": city,
                "name": name, "formatted": formatted, "street": street, "address_line1": address_line1,
            },
        }

    def make_fake_raw(responses_by_query: dict[str, dict]):
        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            if query in responses_by_query:
                return responses_by_query[query]
            return {"status": "no_results", "lat": None, "lng": None, "top": None}
        return _fake

    original = geocode_module._geocode_query_raw
    try:
        # ── 'exact': 3 independent variants agree on the same building, no place name to confirm ──
        addr = "17 Phạm Hùng, Nam Từ Liêm"
        province = "Hà Nội"
        variants = build_query_variants(addr, province)
        same_point = _success(21.0165865, 105.7850047, "building", state="Ha Noi", city="Hanoi", county="Hoan Kiem", street="Phạm Hùng")
        geocode_module._geocode_query_raw = make_fake_raw({v["query"]: same_point for v in variants})
        r = resolve_coordinate_accuracy(addr, province)
        assert_equal(r["coordinate_accuracy"], "exact_candidate", "3 variants converging on the same building -> exact")
        assert_equal((r["lat"], r["lng"]), (21.0165865, 105.7850047), "exact tier carries the converged coordinate")

        # ── 'ward': 2+ variants agree on a real district, but the KCN name itself is never confirmed ──
        addr2 = "KCN Thăng Long 2 – Hưng Yên, Yên Mỹ"
        province2 = "Hưng Yên"
        variants2 = build_query_variants(addr2, province2)
        same_ward_point = _success(20.8521493, 106.0331637, "building", state="Hưng Yên Province", city="Yên Mỹ Commune")
        geocode_module._geocode_query_raw = make_fake_raw({v["query"]: same_ward_point for v in variants2})
        r2 = resolve_coordinate_accuracy(addr2, province2)
        assert_equal(r2["coordinate_accuracy"], "ward", "district confirmed by 2+ variants, but 'KCN Thăng Long 2' place name never matched -> ward, not exact")

        # ── 'region': only a province-wide centroid, nothing more specific ──
        addr3 = "Lô 2.19B, Khu Công Nghiệp Trà Nóc 2, Ô Môn"
        province3 = "Cần Thơ"
        variants3 = build_query_variants(addr3, province3)
        centroid_only = _success(10.0362046, 105.7872656, "city", city="Cần Thơ")
        geocode_module._geocode_query_raw = make_fake_raw({v["query"]: centroid_only for v in variants3})
        r3 = resolve_coordinate_accuracy(addr3, province3)
        assert_equal(r3["coordinate_accuracy"], "region", "only a province-wide centroid available -> region, not ward")
        assert_equal(r3["lat"], None, "region tier carries no lat/lng (no internal map marker)")

        # ── 'unresolved': a near-correct non-centroid hit outvoted 1-vs-1 by a same-named, far-away centroid ──
        addr4 = "230A/2 đường An Phú 13, KP1B, Phường An Phú, Thuận An"
        province4 = "Bình Dương"
        variants4 = build_query_variants(addr4, province4)
        wrong_far = _success(14.23966, 109.16417, "city", city="Thuan An")  # a different, unrelated "Thuan An"
        right_near = _success(10.95923, 106.7322584, "street", city="Thuận An")  # the real Thuận An, Bình Dương
        by_variant = {v["type"]: v["query"] for v in variants4}
        responses = {}
        if "raw" in by_variant:
            responses[by_variant["raw"]] = wrong_far
        if "structured" in by_variant:
            responses[by_variant["structured"]] = right_near
        geocode_module._geocode_query_raw = make_fake_raw(responses)
        r4 = resolve_coordinate_accuracy(addr4, province4)
        assert_equal(r4["coordinate_accuracy"], "unresolved", "1 correct-looking hit outvoted by 1 same-named-but-far-away hit -> unresolved, not region")

        # ── 실사례 회귀(2026-09-04, 실제 공고 100건 주소 품질 조사 중 발견):
        # Geoapify가 같은 실제 장소(좌표 동일)를 두고도 질의 문구에 따라
        # state/county를 통째로 비워서 반환하는 경우가 있다 — 이 경우 그
        # 변형 하나만으로 province_ok=False가 되어 곧바로 "충돌"로 전체가
        # unresolved 처리되던 결함(3/4 변형이 정확히 일치하는데도 거부됨).
        # 실제 케이스: "OfficeHaus, 32 Tân Thắng..." — raw/structured/bbox
        # 3개 변형은 동일 좌표에서 state="Ho Chi Minh"으로 일치했지만,
        # normalized 변형만 county/state가 비어 있어 전체가 잘못 거부됐다.
        addr5 = "OfficeHaus, 32 Tân Thắng, Phường Tân Sơn Nhì (Tân Phú Cũ), Thành phố Hồ Chí Minh, Tân Phú"
        province5 = "TP.HCM"
        variants5 = build_query_variants(addr5, province5)
        same_point_full_meta = _success(10.7999786, 106.6147282, "building", state="Ho Chi Minh", county="Quan 8", city="Thuận An", name="OfficeHaus")
        same_point_sparse_meta = _success(10.7999786, 106.6147282, "amenity", state=None, county=None, city="Thuận An", name="OfficeHaus")
        by_variant5 = {v["type"]: v["query"] for v in variants5}
        responses5 = {}
        for vtype, query in by_variant5.items():
            responses5[query] = same_point_sparse_meta if vtype == "normalized" else same_point_full_meta
        geocode_module._geocode_query_raw = make_fake_raw(responses5)
        r5 = resolve_coordinate_accuracy(addr5, province5)
        assert_true(
            r5["coordinate_accuracy"] != "unresolved",
            f"3/4 variants converge on the identical coordinate with province confirmed — a 4th variant with empty state/county at the SAME coordinate must not veto the whole match (got {r5['coordinate_accuracy']!r}, evidence: {r5['evidence']!r})",
        )

        # ── 실사례 회귀(2026-09-04, 사용자 지시 3단계 — C1 판정 7건 원문 전수검증
        # 중 발견): 신뢰도가 극히 낮은(confidence 0.06~0.08, 실측) 두 변형이
        # 서로 다른 질의 문구에도 불구하고 완전히 무관한 도로명("Bình Đường 3"
        # 을 "Đường Hòa Bình"로 — 글자만 비슷하고 실제로는 다른 길)으로
        # 오매칭되어 우연히 동일 좌표에 수렴 — "2개 변형 수렴"만으로 exact
        # 판정됨(실측: 진짜 위치인 Dĩ An에서 Google 지도 독립 대조로 약 15km
        # 떨어진 완전히 다른 동네 "Bình Thới"였음, sb 대상 job 미저장·dry-run
        # 전용 검증 중 발견 — 로컬 job id 없음). KCN/Tòa nhà/Lô 같은 명명된
        # 건물이 없는 일반 도로명 주소는 도로명 텍스트 확인 없이 좌표 수렴
        # 만으로 exact를 내주던 결함 — 이 시나리오에서 두 변형의 응답 모두
        # street/name/address_line1 어디에도 "Bình Đường"이 나타나지 않는다
        # (완전히 다른 길 이름). 수정 후에는 도로명 주소도 (건물명과 동일하게)
        # 이 텍스트 확인을 거쳐야 exact가 되고, 확인되지 않으면 ward로
        # 낮아져야 한다(이미 검증된 KCN Thăng Long 2 케이스와 동일한 경로).
        addr6 = "98/3D Bình Đường 3, phường Dĩ An, TP. HCM, Thủ Đức"
        province6 = "TP.HCM"
        variants6 = build_query_variants(addr6, province6)
        wrong_street_match = _success(
            10.768535, 106.636064, "building", state="Ho Chi Minh", county="Quan 8", city="Ho Chi Minh City",
            street="Đường Hòa Bình", address_line1="3, Đường Hòa Bình",
        )
        by_variant6 = {v["type"]: v["query"] for v in variants6}
        responses6 = {}
        for vtype in ("raw", "structured"):
            if vtype in by_variant6:
                responses6[by_variant6[vtype]] = wrong_street_match
        geocode_module._geocode_query_raw = make_fake_raw(responses6)
        r6 = resolve_coordinate_accuracy(addr6, province6)
        assert_true(
            r6["coordinate_accuracy"] != "exact_candidate",
            f"2 low-confidence variants converging on a coordinate whose street text ('Đường Hòa Bình') doesn't match "
            f"the queried street ('Bình Đường 3') must never reach exact — coordinate convergence alone isn't enough "
            f"for a plain street address any more than it is for a named building (got {r6['coordinate_accuracy']!r}, evidence: {r6['evidence']!r})",
        )

        # ── 실사례 회귀(2026-09-04, 사용자 지시 6단계 — 새 20건 첫 검증 중 발견):
        # "Parc Mall, 547-549 Tạ Quang Bửu, Phường Chánh Hưng. TP HCM, Quận 8"
        # — raw/bbox 2개 변형은 city="Thủ Đức"로 동일 좌표(진짜 위치, TP.HCM
        # 소속)에 수렴했는데, structured 변형 1개가 신뢰도 0에 가까운 완전
        # 무관한 Lâm Đồng 지역 결과를 반환했다는 이유만으로 전체가 즉시
        # unresolved 처리됐다(2:1로 명백히 열세인 단독 반대표가 무조건 거부권을
        # 행사하던 결함 — 아래 "outvoted" 검사가 이미 이런 표수 비교를 하고
        # 있었지만, 그 앞의 무조건 검사가 먼저 실행돼 판단 기회 자체가 없었음).
        addr7 = "Parc Mall, 547-549 Tạ Quang Bửu, Phường Chánh Hưng. TP HCM, Quận 8"
        province7 = "TP.HCM"
        variants7 = build_query_variants(addr7, province7)
        real_place = _success(10.7407426, 106.6791547, "amenity", city="Thủ Đức", name="Parc Mall")
        garbage_far = _success(11.9460186, 108.5012536, "building", state="Lâm Đồng Province", county="Lộc Quý")
        by_variant7 = {v["type"]: v["query"] for v in variants7}
        responses7 = {}
        for vtype, query in by_variant7.items():
            responses7[query] = garbage_far if vtype == "structured" else real_place
        geocode_module._geocode_query_raw = make_fake_raw(responses7)
        r7 = resolve_coordinate_accuracy(addr7, province7)
        assert_true(
            r7["coordinate_accuracy"] != "unresolved",
            f"2 variants (raw+bbox) converge on the correct Thủ Đức/TP.HCM location — a 3rd, lone, unrelated "
            f"Lâm Đồng result from a single variant must not veto them (got {r7['coordinate_accuracy']!r}, evidence: {r7['evidence']!r})",
        )
    finally:
        geocode_module._geocode_query_raw = original


def test_resolve_coordinate_accuracy_is_deterministic_given_fixed_fixture() -> None:
    """실사례 회귀(2026-09-05, GPT 독립검증 지적): id 4379(당시 4377) 저장
    직전 --dry-run-urls에서는 'exact_candidate'(4개 변형 수렴)였는데, 몇 분
    뒤 --verify-write-urls 실제 저장 시점에는 같은 주소가 'unresolved'
    (geocode_status='failed')로 바뀌어 저장됐다. 라이브 Geoapify를 반복
    호출해 우연히 같은 결과가 나오는지 보는 방식으로는 원인을 알 수
    없으므로, resolve_coordinate_accuracy() 자체를 고정 fixture로 여러 번
    호출해 순수 함수로서 결정적인지를 직접 증명한다.

    결론(코드 추적으로 확인, 아래 근거): resolve_coordinate_accuracy()의
    집계 로직 자체(클러스터링/충돌 판정/최다득표 선정)는 전부 len()/포함
    비교만 쓰고 정렬되지 않은 set의 반복 순서에 의존하지 않으므로 이미
    결정적이다 — 이 테스트가 그것을 직접 증명한다. 실제 불일치의 원인은
    이 함수가 아니라 그 아래 계층인 geocode._geocode_query_raw()에 있다:
    'api_error'(네트워크 오류/타임아웃) 응답은 의도적으로 캐시되지 않는다
    (geocode_address()의 docstring 참고 — 일시 오류를 "확정적으로 나쁜
    주소"로 오인하지 않기 위한 설계) — 따라서 dry-run 때 수렴했던 질의
    변형 중 하나가 실제 저장 시점에 타임아웃/일시 오류를 겪으면, 이번에는
    그 변형이 'valid' 결과 집합에서 아예 빠져 클러스터 수렴 조건(2개 이상)
    을 못 채워 등급이 낮아질 수 있다 — 함수 자체의 비결정성이 아니라
    "매 실행마다 다시 호출되는 라이브 API 응답 집합"이라는 입력 자체가
    실행마다 달라질 수 있다는 것. 아래 test_resolve_coordinate_accuracy_
    distinguishes_transient_api_error_from_confirmed_no_results가 이
    api_error 상태를 별도로 분리해 검증한다."""
    import geocode as geocode_module

    def _success(lat, lng, result_type, state=None, county=None, city=None, name=None, formatted="", street=None, address_line1=None):
        return {
            "status": "success", "lat": lat, "lng": lng,
            "top": {
                "result_type": result_type, "state": state, "county": county, "city": city,
                "name": name, "formatted": formatted, "street": street, "address_line1": address_line1,
            },
        }

    def make_fake_raw(responses_by_query: dict[str, dict]):
        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            if query in responses_by_query:
                return responses_by_query[query]
            return {"status": "no_results", "lat": None, "lng": None, "top": None}
        return _fake

    original = geocode_module._geocode_query_raw
    try:
        # id 4379(당시 4377) 실제 주소 — dry-run 시점 실측: "4 variants
        # converged <=300m, province+place confirmed" -> exact_candidate.
        addr = "19 Đặng Hữu Phổ, phường Thảo Điền, thành phố Thủ Đức (Quận 2 cũ), Thủ Đức"
        province = "TP.HCM"
        variants = build_query_variants(addr, province)
        assert_true(len(variants) >= 2, "fixture must exercise the multi-variant convergence path, not a single query")
        converged_point = _success(
            10.8033156, 106.7357165, "building",
            state="Ho Chi Minh", county="Thu Duc", city="Thủ Đức",
            street="Đặng Hữu Phổ", address_line1="19 Đặng Hữu Phổ",
        )
        fixture = {v["query"]: converged_point for v in variants}

        results = []
        for _ in range(5):
            geocode_module._geocode_query_raw = make_fake_raw(fixture)
            results.append(resolve_coordinate_accuracy(addr, province))

        first = results[0]
        for i, r in enumerate(results[1:], start=2):
            assert_equal(
                r, first,
                f"call #{i} must return byte-identical output to call #1 given the identical fixture "
                f"(got {r!r} vs {first!r}) — resolve_coordinate_accuracy() must be a pure function of its inputs",
            )
        assert_equal(first["coordinate_accuracy"], "exact_candidate", "sanity: the fixture itself should converge to exact_candidate, matching the real dry-run observation")
    finally:
        geocode_module._geocode_query_raw = original


def test_resolve_coordinate_accuracy_distinguishes_transient_api_error_from_confirmed_no_results() -> None:
    """API 응답 차이 3가지(정상 수렴 성공 / 확정적으로 결과 없음(no_results) /
    일시적 네트워크 오류(api_error))가 서로 다른 상태로 판정되는지 분리
    검증. 'unresolved' 등급 자체는 no_results와 api_error 양쪽에서 나올 수
    있지만, had_transient_failure 플래그는 실제 api_error가 있었을 때만
    True여야 한다 — 이 플래그가 upsert_job_record()에서 "이미 공개 중인
    기존 공고를 이번 실행 한정의 일시 오류로 강등하지 않는다" 보호의
    유일한 신호이므로, 확정적 no_results와 뒤섞이면 그 보호가 무의미해진다
    (반대로 no_results인데 transient로 잘못 표시되면 진짜 나쁜 주소도
    "재시도하면 언젠가 좋아질 것"처럼 취급돼 영구히 재검증을 피하게 된다)."""
    import geocode as geocode_module

    def make_fake_raw(status: str):
        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            return {"status": status, "lat": None, "lng": None, "top": None}
        return _fake

    original = geocode_module._geocode_query_raw
    try:
        addr = "19 Đặng Hữu Phổ, phường Thảo Điền, thành phố Thủ Đức (Quận 2 cũ), Thủ Đức"
        province = "TP.HCM"

        # 전 변형이 확정적으로 '결과 없음' — 나쁜 주소로 판단할 근거가 있는
        # 상태. had_transient_failure는 False여야 한다(재시도로 나아질
        # 일시 오류가 아니라, 이 텍스트로는 애초에 아무 결과도 없었다는 뜻).
        geocode_module._geocode_query_raw = make_fake_raw("no_results")
        r_no_results = resolve_coordinate_accuracy(addr, province)
        assert_equal(r_no_results["coordinate_accuracy"], "unresolved", "no usable result anywhere -> unresolved")
        assert_false(r_no_results["had_transient_failure"], "confirmed no_results must NOT be flagged as a transient failure — it isn't a network problem, it's a confirmed non-match")

        # 전 변형이 네트워크/API 레벨 오류(타임아웃 등) — 이건 주소가
        # 나쁘다는 근거가 전혀 아니다. had_transient_failure는 True여야
        # 하고, 이 신호 덕분에 upsert_job_record()가 이미 공개 중인 기존
        # 공고를 이번 실행 한정으로 강등하지 않는다(crawl_topcv.py:1202,
        # test_transient_geocode_failure_never_republishes_or_corrupts_existing_verified_job
        # 참고).
        geocode_module._geocode_query_raw = make_fake_raw("api_error")
        r_api_error = resolve_coordinate_accuracy(addr, province)
        assert_equal(r_api_error["coordinate_accuracy"], "unresolved", "no successful result at all (all queries errored) -> unresolved, same tier as no_results")
        assert_true(r_api_error["had_transient_failure"], "a real api_error must be flagged transient — must never be conflated with a confirmed no_results")

        # 혼합 사례(실제 4377/4379 재현과 가장 가까움): 일부 변형은 수렴에
        # 성공하고, 나머지 한 변형만 일시 오류. 등급 자체는 성공한 변형들의
        # 수렴 결과를 따르되(이 케이스는 실제로 성공하는 변형이 1개뿐이라
        # exact/ward 조건인 "2개 이상 수렴"을 못 채워 region 이하로 떨어짐
        # — 바로 이 매커니즘이 dry-run과 실제 저장 사이에 등급이 달라진
        # 이유), 최소한 had_transient_failure=True로 "이번 판정은 일부
        # 정보 없이 내려졌다"는 사실이 유실되지 않아야 한다.
        #
        # 'structured' 변형의 질의 문구를 고른다 — 이 주소에서는 'raw'와
        # 'bbox' 변형이 완전히 동일한 질의 문자열을 쓴다(build_query_
        # variants()가 bbox_rect만 다르게 넘기고 텍스트 자체는 재사용하기
        # 때문 — 실제로 그렇다는 것을 위에서 build_query_variants() 실행
        # 결과로 확인함). 'raw'의 질의문을 골랐다면 fake가 'bbox'까지 함께
        # "성공"으로 매칭시켜버려 의도와 달리 2개 변형이 수렴한 것처럼
        # 되어버린다 — 정말로 "성공 1개"만 만들려면 다른 변형과 텍스트가
        # 겹치지 않는 'structured'를 써야 한다.
        variants = build_query_variants(addr, province)
        by_type = {v["type"]: v["query"] for v in variants}
        assert_true(len(variants) >= 2, "fixture needs 2+ variants to exercise the mixed success/error path")
        assert_true("structured" in by_type, "fixture address must produce a 'structured' variant for this test to isolate a single successful query")
        only_successful_query = by_type["structured"]
        query_texts = [v["query"] for v in variants]
        assert_equal(query_texts.count(only_successful_query), 1, "the chosen query text must be unique among this address's variants, or more than 1 slot would succeed")

        def _mixed(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            if query == only_successful_query:
                return {
                    "status": "success", "lat": 10.8033156, "lng": 106.7357165,
                    "top": {"result_type": "building", "state": "Ho Chi Minh", "county": "Thu Duc", "city": "Thủ Đức"},
                }
            return {"status": "api_error", "lat": None, "lng": None, "top": None}

        geocode_module._geocode_query_raw = _mixed
        r_mixed = resolve_coordinate_accuracy(addr, province)
        assert_true(r_mixed["had_transient_failure"], "at least one variant errored transiently — this must be visible on the result even though a usable single-variant result still came back")
        assert_true(
            r_mixed["coordinate_accuracy"] in ("region", "unresolved"),
            f"only 1 of several variants actually succeeded — that alone cannot satisfy the 2+-variant convergence required for 'exact_candidate'/'ward' (got {r_mixed['coordinate_accuracy']!r})",
        )
    finally:
        geocode_module._geocode_query_raw = original


def test_largest_cluster_within_km() -> None:
    a = {"lat": 10.0, "lng": 106.0}
    b = {"lat": 10.001, "lng": 106.001}  # ~150m from a
    c = {"lat": 11.0, "lng": 107.0}  # far away
    cluster = _largest_cluster_within_km([a, b, c], 0.3)
    assert_equal(len(cluster), 2, "the two nearby points form the largest cluster, the far one is excluded")
    assert_equal(_largest_cluster_within_km([a], 0.3), [a], "a single point is its own (size-1) cluster")


def test_bbox_for_province() -> None:
    assert_equal(_bbox_for_province("__not_a_real_province__"), None, "unknown province -> no bbox")
    bbox = _bbox_for_province("Hà Nội")
    assert_true(bbox is not None, "known province -> a bbox tuple")
    lon1, lat1, lon2, lat2 = bbox
    assert_true(lon1 < lon2 and lat1 < lat2, "bbox corners are correctly ordered (min, min, max, max)")


def test_region_match_avoids_cross_segment_substring_false_positive() -> None:
    # A naive "join every field into one string and substring-search" was
    # tried first and rejected: "Vĩnh Long" (a real province) followed by
    # "An Nhơn" (a real town in Bình Định) in a formatted address string
    # concatenates into "...vinh long an nhon..." — which contains "long an"
    # purely by adjacency, with nothing to do with Long An province.
    # Matching segment-by-segment (never across a comma) must reject this.
    assert_false(
        _region_text_matches(
            {"formatted": "12 Abc, Vĩnh Long, An Nhơn, Việt Nam"},
            "Long An",
        ),
        "'Long An' must NOT match a formatted address that merely juxtaposes unrelated 'Vĩnh Long' and 'An Nhơn' segments",
    )
    # The real province, written properly as its own segment, must still match.
    assert_true(
        _region_text_matches({"formatted": "12 Abc, Long An, Việt Nam"}, "Long An"),
        "'Long An' as its own real segment must still match",
    )


def test_haversine_and_duplicate_detection() -> None:
    # Same point -> 0 km.
    assert_true(_haversine_km(10.0, 106.0, 10.0, 106.0) < 0.001, "identical point -> ~0km")
    # Two points ~111km apart at the equator differ by 1 degree of latitude.
    assert_true(109 < _haversine_km(0.0, 0.0, 1.0, 0.0) < 112, "1 degree latitude ~111km")

    assert_equal(
        _address_core("số nhà 55 ngõ 124 đường tân triều, thanh trì"),
        "số nhà 55 ngõ 124 đường tân triều",
        "trailing comma segment (district label) stripped for core comparison",
    )
    assert_equal(_address_core("no comma at all"), "no comma at all", "no trailing comma -> unchanged")

    # The real case that motivated this: same office, 5 district labels.
    a = {"normalized_address": "số nhà 55 ngõ 124 đường tân triều, thanh trì", "lat": 20.9500, "lng": 105.7800}
    b = {"normalized_address": "số nhà 55 ngõ 124 đường tân triều, hà đông", "lat": 20.9501, "lng": 105.7801}
    assert_true(_is_duplicate_location(a, b), "same office address, different district label, near-identical coord -> duplicate")

    # Two DIFFERENT, genuinely distinct addresses must never merge just
    # because they happen to land on the same imprecise district centroid —
    # coordinate proximity alone is not enough without also matching text.
    c = {"normalized_address": "công ty tnhh abc, khu công nghiệp x", "lat": 20.9500, "lng": 105.7800}
    d = {"normalized_address": "trường mầm non y, quận z", "lat": 20.9500, "lng": 105.7800}
    assert_false(
        _is_duplicate_location(c, d),
        "same coordinate but unrelated address text -> must NOT be merged as duplicates",
    )

    # Same text-ish core but far apart -> not a duplicate (distance gate).
    e = {"normalized_address": "18 nguyễn huệ, quận 1", "lat": 10.77, "lng": 106.70}
    f = {"normalized_address": "18 nguyễn huệ, hà đông", "lat": 21.03, "lng": 105.80}
    assert_false(_is_duplicate_location(e, f), "same house-number text but ~1000km apart -> must NOT be merged")


def test_resolve_work_locations_no_api_key_is_not_a_transient_failure() -> None:
    # Force the 'no API key configured' path deterministically (never rely on
    # the ambient environment actually lacking the key — that would make this
    # test start silently hitting the live network the day someone adds it).
    # A candidate with real address text (address_accuracy='exact_text')
    # still gets a row even when geocoding can't run at all — address text
    # and coordinate accuracy are independent (see geocode.py's module
    # docstring) — but its coordinate_accuracy must be 'unresolved' with no
    # lat/lng, and this must NOT be treated as a transient failure (only a
    # real 'api_error' from the network/API should set that).
    original_key = geocode.GEOAPIFY_API_KEY
    geocode.GEOAPIFY_API_KEY = ""
    try:
        candidates = [{"text": "123 Đường ABC, Quận 1", "region_prefix": "TP.HCM"}]
        resolved, had_transient_failure = resolve_work_locations(candidates)
    finally:
        geocode.GEOAPIFY_API_KEY = original_key
    assert_equal(len(resolved), 1, "real address text still gets a row even with no GEOAPIFY_API_KEY")
    assert_equal(resolved[0]["address_accuracy"], "exact_text", "address text accuracy is independent of geocoding")
    assert_equal(resolved[0]["coordinate_accuracy"], "unresolved", "no API key -> can't resolve any coordinate")
    assert_equal(resolved[0]["lat"], None, "unresolved coordinate_accuracy carries no lat")
    assert_equal(resolved[0]["lng"], None, "unresolved coordinate_accuracy carries no lng")
    assert_false(had_transient_failure, "no_api_key must NOT be treated as a transient failure")


def test_resolve_work_locations_preserves_region_only_candidates_as_rows() -> None:
    """2026-09-05 사용자 지시(최종 제품 정책, 주소 보존 규칙 #2/#8): "Địa
    điểm làm việc에 성·시·구·군만 있어도 원문 행을 버리지 마세요." 이전
    라운드까지는 classify_work_location_candidate()가 'region_only'로
    판정한 candidate는 resolve_work_locations()가 아예 건너뛰어(continue)
    job_work_locations 행 자체가 생기지 않았다 — 원문 텍스트가 통째로
    사라졌다는 뜻. 이제는 'region_only'도 행으로 남되, 구체적 장소가 없어
    Geoapify 좌표 조회는 시도하지 않는다(address_accuracy='region_only',
    coordinate_accuracy='unresolved', lat/lng=None, geocode_status=
    'pending' — 전부 기존 CHECK 제약과 호환되는 값, migration 불필요).
    'undetermined'(진짜 장소 언급이 아닌 텍스트)만 여전히 버려진다."""
    geocode_calls: list[str] = []
    original = geocode._geocode_query_raw

    def _tracking_fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
        geocode_calls.append(query)
        return {"status": "no_results", "lat": None, "lng": None, "top": None}

    try:
        geocode._geocode_query_raw = _tracking_fake

        # 성·시만 있음 — 구체적 장소 신호 전혀 없음.
        province_only = [{"text": "Hồ Chí Minh", "region_prefix": "Hồ Chí Minh"}]
        resolved_province, had_transient = resolve_work_locations(province_only)
        assert_equal(len(resolved_province), 1, "province-only candidate must still get a row, not be dropped")
        assert_equal(resolved_province[0]["raw_address"], "Hồ Chí Minh", "raw text must be preserved verbatim, not deleted")
        assert_equal(resolved_province[0]["address_accuracy"], "region_only", "province-only text classifies region_only")
        assert_equal(resolved_province[0]["coordinate_accuracy"], "unresolved", "no specific place to geocode -> unresolved, not a fabricated tier")
        assert_equal(resolved_province[0]["lat"], None, "region_only row must carry no lat")
        assert_equal(resolved_province[0]["lng"], None, "region_only row must carry no lng")
        assert_equal(resolved_province[0]["geocode_status"], "pending", "no geocode attempt was made -> 'pending', not 'failed' (CHECK-compatible: pending/success/failed/manual)")
        assert_false(resolved_province[0]["source_verified"], "region_only can never be source_verified")
        assert_false(had_transient, "skipping geocoding for region_only is not a transient failure")

        # 구·군·동만 있음 — 마찬가지로 행 보존.
        district_only = [{"text": "Huyện Củ Chi, TP Hồ Chí Minh", "region_prefix": "TP.HCM"}]
        resolved_district, _ = resolve_work_locations(district_only)
        assert_equal(len(resolved_district), 1, "district-only candidate must still get a row, not be dropped")
        assert_equal(resolved_district[0]["raw_address"], "Huyện Củ Chi, TP Hồ Chí Minh", "raw text preserved verbatim")
        assert_equal(resolved_district[0]["address_accuracy"], "region_only", "district-only text classifies region_only")

        # 'undetermined'는 여전히 버려진다(진짜 장소 언급이 아님).
        undetermined_only = [{"text": "abc", "region_prefix": "TP.HCM"}]
        resolved_undetermined, _ = resolve_work_locations(undetermined_only)
        assert_equal(len(resolved_undetermined), 0, "undetermined (not a real place mention at all) must still be dropped, unlike region_only")

        # region_only 후보는 구체적 장소가 없으므로 Geoapify에 실제로 질의를
        # 보내지 않아야 한다(불필요한 API 호출/비용 방지, 그리고 잘못된
        # 확신을 주는 결과를 만들 여지 자체를 없앰).
        assert_equal(geocode_calls, [], "region_only/undetermined candidates must never trigger a Geoapify query")
    finally:
        geocode._geocode_query_raw = original


def test_gate_publishes_partially_verified_mixed_tiers() -> None:
    """고정 테스트 #4 (2026-09-05 최종 정책): "복수 근무지 중 일부만 좌표
    검증 + 지원 경로 있음 → 공개". 이 테스트는 예전에 정반대를 검증했다
    (C1_partial은 반드시 보류) — 2026-09-04 정책이 2026-09-05 사용자 지시로
    뒤집혔으므로 같은 실사례 fixture(하나는 exact_candidate, 하나는 ward,
    둘 다 source_verified=False)를 그대로 재사용해 이번엔 반대로 공개돼야
    함을 검증한다. resolve_work_locations()가 여전히 위치별 coordinate_
    accuracy/source_verified를 정확히 계산하는지는 그대로 확인하되(지도
    표시·거리검색 자격 판단에 계속 쓰이는 값이므로), 그 결과가 더 이상
    gate_auto_publish()에 들어가지 않음을 함께 보인다."""
    original = geocode._geocode_query_raw

    def _success(lat, lng, result_type, state=None, county=None, city=None, name=None, street=None):
        return {
            "status": "success", "lat": lat, "lng": lng,
            "top": {"result_type": result_type, "state": state, "county": county, "city": city, "name": name, "street": street},
        }

    def make_fake_raw(responses_by_query: dict[str, dict]):
        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            if query in responses_by_query:
                return responses_by_query[query]
            return {"status": "no_results", "lat": None, "lng": None, "top": None}
        return _fake

    try:
        exact_addr = "17 Phạm Hùng, Nam Từ Liêm"
        exact_variants = build_query_variants(exact_addr, "Hà Nội")
        exact_point = _success(21.0165865, 105.7850047, "building", state="Ha Noi", city="Hanoi", county="Hoan Kiem", street="Phạm Hùng")
        ward_addr = "KCN Thăng Long 2 – Hưng Yên, Yên Mỹ"
        ward_variants = build_query_variants(ward_addr, "Hưng Yên")
        ward_point = _success(20.8521493, 106.0331637, "building", state="Hưng Yên Province", city="Yên Mỹ Commune")

        responses: dict[str, dict] = {}
        for v in exact_variants:
            responses[v["query"]] = exact_point
        for v in ward_variants:
            responses[v["query"]] = ward_point
        geocode._geocode_query_raw = make_fake_raw(responses)

        candidates = [
            {"text": exact_addr, "region_prefix": "Hà Nội"},
            {"text": ward_addr, "region_prefix": "Hưng Yên"},
        ]
        resolved, had_transient_failure = resolve_work_locations(candidates)
        assert_equal(len(resolved), 2, "both real-address candidates get a row")
        tiers = sorted(r["coordinate_accuracy"] for r in resolved)
        assert_equal(tiers, ["exact_candidate", "ward"], "mixed-tier fixture actually produced one exact_candidate + one ward (C1_partial), not both exact_candidate")

        # 지도/거리검색 자격 판단용 계산 자체는 변경 없음 — 여전히 partial이다.
        verified = compute_all_locations_c1_verified(resolved)
        assert_false(verified, "one exact_candidate + one ward, neither source-verified -> still NOT all_locations_c1_verified (unrelated to the publish gate now)")

        job_recruitment_regions = _compute_job_recruitment_regions(candidates)
        should_publish, gate_reason = gate_auto_publish(
            has_location_or_region=len(resolved) > 0 or len(job_recruitment_regions) > 0,
            has_application_path_=has_application_path("0901234567", "", ""),
        )
        assert_true(should_publish, "final policy: coordinate verification tier no longer gates — a job with real work-location text and a valid application path must publish even when only partially/never coordinate-verified")
        assert_equal(gate_reason, "ok", "publish reason must be ok — 'no_verified_coordinate' is no longer returned by gate_auto_publish()")
    finally:
        geocode._geocode_query_raw = original


def test_gate_publishes_regardless_of_coordinate_verification_tier() -> None:
    """고정 테스트 #3 (2026-09-05 최종 정책): "구체적 주소 + 좌표 미검증 +
    지원 경로 있음 → 공개". 예전에는 이 실사례(DOJI Tower)로 정반대(원문
    좌표 검증 없이는 절대 공개 금지)를 증명했다 — 이제는 같은 fixture로
    좌표 검증 여부(exact_candidate만/틀린 employer_coordinate/올바른
    employer_coordinate 3가지 전부)와 무관하게 항상 공개됨을 증명한다.
    resolve_work_locations()/compute_all_locations_c1_verified()/
    source_coordinate_matches_location()의 좌표 검증 계산 자체는 전혀
    바뀌지 않았다(지도·거리검색 자격에는 여전히 쓰임) — 오직
    gate_auto_publish()만 이 값을 더 이상 참조하지 않는다."""
    original = geocode._geocode_query_raw

    def _success(lat, lng, result_type, state=None, county=None, city=None, name=None, street=None):
        return {
            "status": "success", "lat": lat, "lng": lng,
            "top": {"result_type": result_type, "state": state, "county": county, "city": city, "name": name, "street": street},
        }

    def make_fake_raw(responses_by_query: dict[str, dict]):
        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            if query in responses_by_query:
                return responses_by_query[query]
            return {"status": "no_results", "lat": None, "lng": None, "top": None}
        return _fake

    try:
        addr = "DOJI Tower, Số 5 Lê Duẩn, Ba Đình, Hà Nội, Ba Đình"
        variants = build_query_variants(addr, "Hà Nội")
        point = _success(21.029063, 105.841809, "building", state="Ha Noi", city="Hanoi", county="Ba Dinh", name="Doji Tower", street="Đường Lê Duẩn")
        geocode._geocode_query_raw = make_fake_raw({v["query"]: point for v in variants})

        candidates = [{"text": addr, "region_prefix": "Hà Nội"}]
        job_recruitment_regions = _compute_job_recruitment_regions(candidates)

        # ── 1) employer_coordinate 없음 -> exact_candidate뿐, source_verified=False ──
        resolved_no_source, _ = resolve_work_locations(candidates, employer_coordinate=None)
        assert_equal(len(resolved_no_source), 1, "single real address gets a row")
        assert_equal(resolved_no_source[0]["coordinate_accuracy"], "exact_candidate", "Geoapify converges -> exact_candidate tier")
        assert_false(resolved_no_source[0]["source_verified"], "no employer_coordinate given -> source_verified must be False")
        assert_false(compute_all_locations_c1_verified(resolved_no_source), "exact_candidate alone (no source verification) still does not count as C1 (unrelated to the publish gate now)")
        should_publish_no_source, reason_no_source = gate_auto_publish(
            has_location_or_region=len(resolved_no_source) > 0 or len(job_recruitment_regions) > 0,
            has_application_path_=True,
        )
        assert_true(should_publish_no_source, "final policy: a real work-address + valid application path publishes even with a Geoapify-only, never source-verified coordinate")
        assert_equal(reason_no_source, "ok", "publish reason must be ok")

        # ── 2) employer_coordinate 있지만 다른 곳(contact_address 불일치) — 여전히 미검증이지만 여전히 공개 ──
        wrong_employer_coordinate = {
            "lat": 10.7758, "lng": 106.7008,  # unrelated Hồ Chí Minh coordinate
            "contact_address": "123 Nguyễn Huệ, Quận 1, TP.HCM",
        }
        resolved_wrong, _ = resolve_work_locations(candidates, employer_coordinate=wrong_employer_coordinate)
        assert_false(resolved_wrong[0]["source_verified"], "employer_coordinate present but contact_address doesn't match this location -> must NOT be source_verified")
        assert_equal(resolved_wrong[0]["lat"], 21.029063, "unmatched employer_coordinate must NOT override the location's own lat")
        assert_false(compute_all_locations_c1_verified(resolved_wrong), "unmatched source coordinate still does not count as C1")
        should_publish_wrong, reason_wrong = gate_auto_publish(
            has_location_or_region=len(resolved_wrong) > 0 or len(job_recruitment_regions) > 0,
            has_application_path_=True,
        )
        assert_true(should_publish_wrong, "still publishes — coordinate mismatch/verification status is irrelevant to the gate now")
        assert_equal(reason_wrong, "ok", "publish reason must be ok")

        # ── 3) employer_coordinate가 이 근무지와 실제로 일치(DOJI 실사례) — 이 경우도 당연히 공개 ──
        real_employer_coordinate = {
            "lat": 21.029196, "lng": 105.841676,
            "contact_address": "Tầng 7 - Tòa nhà DOJI Tower - Số 5 Lê Duẩn - Ba Đình - Hà Nội",
        }
        assert_true(
            source_coordinate_matches_location(real_employer_coordinate["contact_address"], addr),
            "sanity check on the fixture: DOJI contact_address must textually match this job's own DOJI Tower address",
        )
        resolved_matched, _ = resolve_work_locations(candidates, employer_coordinate=real_employer_coordinate)
        assert_true(resolved_matched[0]["source_verified"], "employer_coordinate's contact_address matches this location -> source_verified must be True")
        assert_equal(
            (resolved_matched[0]["lat"], resolved_matched[0]["lng"]), (21.029196, 105.841676),
            "source-verified location must use the site's own employer coordinate, not Geoapify's guess",
        )
        assert_true(compute_all_locations_c1_verified(resolved_matched), "source-verified location -> still counts as C1 (relevant to map/distance-search eligibility, not to publishing)")
        should_publish_matched, reason_matched = gate_auto_publish(
            has_location_or_region=len(resolved_matched) > 0 or len(job_recruitment_regions) > 0,
            has_application_path_=True,
        )
        assert_true(should_publish_matched, "a genuinely source-verified location must of course still publish")
        assert_equal(reason_matched, "ok", "publish reason must be ok")
    finally:
        geocode._geocode_query_raw = original


class _FakeQuery:
    """Minimal stand-in for a supabase-py table/rpc call chain — records what
    was sent instead of touching a real database. Every chain method returns
    self so `.table(x).update(y).eq(a, b).execute()`-style chains work."""

    def __init__(self, calls: list[dict], kind: str, table_or_rpc: str, payload=None, select_result=None):
        self._calls = calls
        self._record = {"kind": kind, "table_or_rpc": table_or_rpc, "payload": payload, "filters": {}}
        self._select_result = select_result

    def update(self, payload):
        self._record["op"] = "update"
        self._record["payload"] = payload
        return self

    def insert(self, payload):
        self._record["op"] = "insert"
        self._record["payload"] = payload
        return self

    def upsert(self, payload, **_k):
        # 보류함 보관(ingest_gateway.hold_job — research_artifacts) 기록용
        self._record["op"] = "upsert"
        self._record["payload"] = payload
        return self

    def select(self, columns: str | None = None, *_a, **_k):
        # 실제 PostgREST처럼 요청한 컬럼만 돌려주기 위해 컬럼 목록을 기억해둔다
        # — select() 인자를 그냥 무시하면, 코드에서 컬럼을 select() 목록에서
        # 빠뜨려도(2026-09-05 GPT 독립검증 실제 결함: admin_hidden 누락) 이
        # 가짜 DB가 항상 select_result 전체를 그대로 돌려줘 테스트가 그 결함을
        # 절대 못 잡는다.
        if columns is not None:
            self._record["select_columns"] = [c.strip() for c in columns.split(",")]
        return self

    def like(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, *_a, **_k):
        return self

    def in_(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self._record["filters"][col] = val
        return self

    def execute(self):
        self._calls.append(self._record)
        # op이 없으면(update/insert가 호출된 적 없으면) 이 체인은 순수 SELECT다 —
        # select_result가 지정돼 있으면 그 실제 행 목록을, select()에 실제로
        # 지정된 컬럼만으로 잘라(진짜 PostgREST의 컬럼 프로젝션처럼) 돌려준다.
        if self._record.get("op") is None and self._select_result is not None:
            cols = self._record.get("select_columns")
            if cols is not None:
                filtered = [{k: v for k, v in row.items() if k in cols} for row in self._select_result]
                return type("Result", (), {"data": filtered})()
            return type("Result", (), {"data": self._select_result})()
        return type("Result", (), {"data": [{"id": self._record["filters"].get("id", 12345)}]})()


class _FakeSupabase:
    """Records every .table()/.rpc() call's final payload — see _FakeQuery."""

    def __init__(self, select_result=None):
        self.calls: list[dict] = []
        self.ingest_calls: list[dict] = []
        self.select_result = select_result

    def table(self, name):
        return _FakeQuery(self.calls, "table", name, select_result=self.select_result)

    def rpc(self, name, params=None):
        if name == "ingest_job":
            # 등록 입구(Lee 2026-10-29). 기존 시험이 보는 뜻(새 공고 insert / 다시 수집 update)으로 기록하고,
            # 입구 호출 자체는 ingest_calls에 따로 남긴다.
            p = dict((params or {}).get("p") or {})
            self.ingest_calls.append(p)
            job_id = p.get("job_id")
            if job_id is not None:
                fields = p.get("update_fields")
                payload = {k: v for k, v in p.items() if fields is None or k in fields}
                self.calls.append({"kind": "table", "table_or_rpc": "local_jobs", "op": "update", "payload": payload, "filters": {"id": job_id}})
                # 입구는 받은 근무지 줄(work_locations)을 같은 트랜잭션에서 replace_job_work_locations로 쓴다(20261029010000_ingest_one_door.sql ④).
                # 다시 수집도 근무지 줄을 입구에 실어 보내므로(지도 정상화 W4a 2차) 그 DB 동작을 같은 모양의 기록으로 남긴다(새 공고 기록은 그대로).
                if isinstance(p.get("work_locations"), list):
                    self.calls.append({"kind": "rpc", "table_or_rpc": "replace_job_work_locations",
                                       "payload": {"p_job_id": job_id, "p_rows": p["work_locations"]}, "filters": {}})
            else:
                payload = {k: v for k, v in p.items() if k != "channel"}
                self.calls.append({"kind": "table", "table_or_rpc": "local_jobs", "op": "insert", "payload": payload, "filters": {}})
                job_id = 12345
            return type("Q", (), {"execute": lambda _self: type("Result", (), {"data": job_id})()})()
        return _FakeQuery(self.calls, "rpc", name, payload=params)


def _make_existing_row(**overrides) -> dict:
    row = {
        "id": 999, "origin": "crawler", "active": True, "publish_gate_reason": "ok",
        "title": "Test Job Title", "company": "Test Company",
        "salary": "10 - 15 triệu", "application_deadline": "2026-12-31",
        "description": "[source:vieclam24h] test", "location": "TP.HCM",
        "source_url": "https://vieclam24h.vn/test-job-999.html",
        "preference": "1 năm", "education": "Đại học", "work_period": "Toàn thời gian cố định",
        "num_hires": "3", "hours": None, "work_days": None,
    }
    row.update(overrides)
    return row


def _make_rerun_job(**overrides) -> dict:
    job = {
        "title": "Test Job Title", "company": "Test Company", "location": "TP.HCM",
        "salary": "10 - 15 triệu", "description": "[source:vieclam24h] test", "category": "factory",
        "posted_at": "2026-09-04", "urgent": False, "employer_phone": "",
        "application_deadline": "2026-12-31", "active": False, "origin": "crawler",
        "admin_hidden": False, "image_url": None,
        "source_url": "https://vieclam24h.vn/test-job-999.html",
        "publish_gate_reason": "no_verified_coordinate", "crawler_version": "test-version-2",
        "preference": "1 năm", "education": "Đại học", "work_period": "Toàn thời gian cố định",
        "num_hires": "3", "hours": None, "work_days": None,
        "_resolved_locations": [], "_had_transient_geocode_failure": False,
    }
    job.update(overrides)
    return job


def test_transient_geocode_failure_never_republishes_or_corrupts_existing_verified_job() -> None:
    """실사례 회귀(2026-09-04, 사용자 지시 — 신규 20건 블라인드 시험 19번
    공고 "Kỹ Sư Xây Dựng"(86/29 Trần Thái Tông)에서 Geoapify 타임아웃
    (_had_transient_geocode_failure=True) 발생): job_work_locations 동기화는
    이미 not had_transient로 보호되고 있었지만, 같은 재처리 경로에서
    local_jobs.active/publish_gate_reason 갱신은 이 보호가 없어, 이미 정상
    공개(active=true) 중이던 공고가 이번 실행 한정의 일시적 API 오류 때문에
    잘못 강등(active: true -> false)될 수 있던 결함(crawl_topcv.py 수정으로
    해결). 이 테스트는 그 수정을 실제 upsert_job_record() 경로로 검증한다
    (가짜 Supabase 클라이언트로 기록만 하고 실제 DB는 건드리지 않음)."""
    original_supabase = crawl_topcv.supabase
    fake = _FakeSupabase()
    crawl_topcv.supabase = fake
    try:
        existing = _make_existing_row()
        by_source_url = {existing["source_url"]: existing}
        by_key = {canonical_job_key(existing["title"], existing["company"]): existing}

        # 시나리오 1: 이번 실행이 geocode 일시 오류를 겪었다 — 불완전한 판정
        # (active=False)이 나왔더라도, 기존에 정상 공개 중이던 값을 절대
        # 덮어써서는 안 된다.
        # 급여도 함께 바뀐 것으로 만들어(실제 재처리에서 자유 텍스트 필드는
        # geocode 성공 여부와 무관하게 갱신되는 게 정상이므로) update() 호출
        # 자체는 실제로 일어나게 하고, 그 payload 안에 active/publish_gate_reason
        # 등 geocode 파생 필드만 정확히 빠져 있는지 확인한다 — "update가 아예
        # 안 일어남"이 아니라 "일어나되 이 필드들만 제외됨"을 검증해야 더 강한
        # 보장이 된다.
        transient_job = _make_rerun_job(_had_transient_geocode_failure=True, application_deadline="2027-01-31")  # 연장된 마감 = 보완 대상(Lee 2026-12-09 — 다른 급여는 덮지 않음)
        with crawl_topcv.enable_writes():
            result = crawl_topcv.upsert_job_record(transient_job, by_source_url, by_key)
        assert_equal(result["action"], "updated", "deadline extended -> update() must still run for that field")
        table_calls = [c for c in fake.calls if c["kind"] == "table" and c.get("op") == "update"]
        assert_equal(len(table_calls), 1, "exactly one update() call for the salary change")
        payload = table_calls[0]["payload"] or {}
        assert_equal(payload.get("application_deadline"), "2027-01-31", "the genuinely-extended, geocode-independent field (deadline) must still be updated")
        assert_true(
            "active" not in payload and "publish_gate_reason" not in payload
            and "crawler_version" not in payload and "last_verified_at" not in payload,
            f"transient geocode failure must NOT touch active/publish_gate_reason/crawler_version/last_verified_at, got update payload {payload!r}",
        )
        rpc_calls = [c for c in fake.calls if c["kind"] == "rpc"]
        assert_equal(rpc_calls, [], "job_work_locations RPC must not run when this run's geocode result is incomplete (transient failure)")

        # 시나리오 2(대조군): 일시 오류가 없는 정상 재처리는 여전히 active/
        # publish_gate_reason을 정상적으로 갱신해야 한다 — 이 수정이 모든
        # 갱신을 막아버린 게 아님을 확인.
        fake.calls.clear()
        clean_job = _make_rerun_job(_had_transient_geocode_failure=False, active=False, publish_gate_reason="no_verified_coordinate")
        with crawl_topcv.enable_writes():
            crawl_topcv.upsert_job_record(clean_job, by_source_url, by_key)
        clean_updates = [c for c in fake.calls if c["kind"] == "table" and c.get("op") == "update"]
        assert_true(len(clean_updates) >= 1, "a clean (non-transient) re-verify with a changed active/gate_reason must still send an update")
        assert_true(
            any("active" in c["payload"] for c in clean_updates),
            "clean re-verify must update 'active' when the gate's conclusion legitimately changed",
        )
    finally:
        crawl_topcv.supabase = original_supabase


def test_new_job_transient_geocode_failure_still_saves_work_locations() -> None:
    """버그 재현(2026-09-07 실측, job_id=4572 "Kỹ Sư Xây Dựng" — 원문 근무지
    "Số 471 Tam Trinh, phường Hoàng Mai (Trụ sở công ty), Hoàng Mai" 1건이
    classify_work_location_candidate()='exact'로 정상 추출·분류됐는데도
    job_work_locations 행이 0건으로 남아 있었다).

    추적 결과: upsert_job_record()의 `if job_id and not had_transient:
    _replace_job_work_locations(...)` 가드는 "재크롤 중 geocode API가
    일시적으로 실패했을 때, 이미 알고 있던 좋은 기존 데이터를 불완전한
    결과로 덮어쓰지 않기 위한" 보호(2026-09-04 사용자 지시, DOJI Tower
    사례)다 — 그런데 이 가드가 existing이 None(이번에 처음 INSERT되는
    브랜드 뉴 잡)인 경우에도 똑같이 적용됐다. 신규 공고는 애초에 지킬
    기존 job_work_locations 행이 없으므로, transient 오류가 있어도 이번
    판정(raw_address 보존 + geocode_status='failed')을 그대로 저장하는
    것이 유일하게 안전한 선택이다 — 저장을 건너뛰면 그 공고는 재크롤
    스케줄이 다시 돌기 전까지 근무지 데이터가 영원히 0건으로 남는다(이
    크롤러에는 실패한 신규 공고만 골라 재시도하는 별도 루프가 없다).

    수정: job_work_locations에 기존 행이 하나도 없으면(_has_existing_
    work_locations) had_transient와 무관하게 저장한다(기존 공고 재크롤
    시의 보호는 그대로 유지 — 아래 대조군 및 기존
    test_transient_geocode_failure_never_republishes_or_corrupts_existing_verified_job
    참고). select_result=[]로 job_work_locations 조회가 항상 "행 없음"을
    반환하게 해 _has_existing_work_locations()가 실제로 False를 내도록
    한다(가짜 DB의 기본 fallback은 무조건 truthy를 반환해 이 케이스를
    검증 못 함)."""
    original_supabase = crawl_topcv.supabase
    fake = _FakeSupabase(select_result=[])
    crawl_topcv.supabase = fake
    try:
        new_job = _make_rerun_job(
            source_url="https://vieclam24h.vn/xay-dung/ky-su-xay-dung-c31p73id200927806.html",
            employer_phone="0912345678",  # 가짜 번호 — 핵심 정보 사전 검사(연락처, Lee 2026-12-05)를 통과해 이 시험이 보는 저장 경로까지 가게
            _had_transient_geocode_failure=True,
            _resolved_locations=[{
                "raw_address": "Số 471 Tam Trinh, phường Hoàng Mai (Trụ sở công ty), Hoàng Mai",
                "normalized_address": "so 471 tam trinh phuong hoang mai tru so cong ty hoang mai",
                "lat": None, "lng": None,
                "geocode_status": "failed", "geocode_source": None,
                "address_accuracy": "exact_text", "coordinate_accuracy": "unresolved",
                "address_evidence": "geocode API 일시 오류로 이번 판정 불완전", "source_verified": False,
                "matched_recruitment_regions": ["Hà Nội"],
            }],
        )
        # by_source_url/by_key를 둘 다 비워 match_existing_row()가 아무것도
        # 못 찾게 한다 — existing=None(브랜드 뉴 잡) 시나리오를 명시적으로 만듦.
        # 새 공고는 받는 곳(api/intake) 한 곳이 등록한다(#1503 8단계) — 수집기는 읽은 근무지 줄을 그대로 실어 넘긴다(옛 입구·직접 쓰기 없음).
        with _intake() as sent, crawl_topcv.enable_writes():
            result = crawl_topcv.upsert_job_record(new_job, {}, {})
        assert_equal(result["action"], "handed_done", "no existing match -> 새 공고는 받는 곳으로 넘김")
        assert_equal([c["kind"] for c in fake.calls if c["kind"] == "rpc"] + fake.ingest_calls, [], "새 공고는 수집기가 DB에 쓰지 않음(입구·근무지 쓰기 0번)")
        assert_equal(
            len(sent), 1,
            "브랜드 뉴 잡은 transient 오류가 있어도 raw_address 행이 함께 넘어가야 함(수정 전에는 0건 — 실측 job_id=4572)",
        )
        rows = sent[0].get("work_locations") or []
        assert_equal(len(rows), 1, "1건의 근무지 행이 RPC payload에 그대로 담겨야 함")
        assert_equal(
            rows[0]["raw_address"], "Số 471 Tam Trinh, phường Hoàng Mai (Trụ sở công ty), Hoàng Mai",
            "raw_address는 좌표 확보(geocode) 실패와 무관하게 원문 그대로 보존돼야 함",
        )
        assert_equal(rows[0]["geocode_status"], "failed", "좌표를 못 찾았으므로 geocode_status는 여전히 'failed'(재시도 대상 표시) — 'success'로 조작하면 안 됨")
    finally:
        crawl_topcv.supabase = original_supabase


def test_reprocessed_existing_job_with_zero_work_locations_still_saves_on_transient_failure() -> None:
    """버그 재현(2026-09-07 실측, job_id=4572 2차 재현) — 위 신규-INSERT
    수정을 적용한 뒤 실제로 job_id=4572를 `--reprocess-ids`로 다시 돌렸더니
    또 transient 오류를 만나 여전히 job_work_locations가 0건으로 남았다.
    원인: `--reprocess-ids`는 대상이 이미 local_jobs에 존재하는 공고이므로
    match_existing_row()가 항상 existing을 찾아(existing is not None) UPDATE
    경로를 타고, 1차 수정의 "existing is None이면 저장" 조건이 이 경로에서는
    전혀 적용되지 않았다 — "지킬 기존 데이터가 있는가"를 local_jobs 매칭
    여부가 아니라 job_work_locations에 실제 행이 있는가로 판단하도록
    _has_existing_work_locations()로 교체해 수정한다. 이 테스트는 '이미
    존재하는 local_jobs 행 + job_work_locations 0건 + 이번 재처리도
    transient 오류'라는 정확한 재현 조건을 만든다."""
    original_supabase = crawl_topcv.supabase
    fake = _FakeSupabase(select_result=[])
    crawl_topcv.supabase = fake
    try:
        existing = _make_existing_row(id=4572, source_url="https://vieclam24h.vn/xay-dung/ky-su-xay-dung-c31p73id200927806.html")
        by_source_url = {existing["source_url"]: existing}
        by_key = {canonical_job_key(existing["title"], existing["company"]): existing}

        rerun_job = _make_rerun_job(
            source_url=existing["source_url"],
            _had_transient_geocode_failure=True,
            _resolved_locations=[{
                "raw_address": "Số 471 Tam Trinh, phường Hoàng Mai (Trụ sở công ty), Hoàng Mai",
                "normalized_address": "so 471 tam trinh phuong hoang mai tru so cong ty hoang mai",
                "lat": None, "lng": None,
                "geocode_status": "failed", "geocode_source": None,
                "address_accuracy": "exact_text", "coordinate_accuracy": "unresolved",
                "address_evidence": "geocode API 일시 오류로 이번 판정 불완전", "source_verified": False,
                "matched_recruitment_regions": ["Hà Nội"],
            }],
        )
        with crawl_topcv.enable_writes():
            result = crawl_topcv.upsert_job_record(rerun_job, by_source_url, by_key)
        assert_equal(result["action"] in ("updated", "unchanged"), True, "이미 존재하는 공고를 재처리하는 경로여야 함(INSERT 아님)")

        rpc_calls = [c for c in fake.calls if c["kind"] == "rpc"]
        assert_equal(
            len(rpc_calls), 1,
            "이미 존재하는 공고라도 job_work_locations가 0건이면 지킬 데이터가 없으므로, "
            "재처리 중 또 transient 오류를 만나도 RPC가 실행돼 raw_address 행이 저장돼야 함",
        )
        rows = (rpc_calls[0]["payload"] or {}).get("p_rows") or []
        assert_equal(len(rows), 1, "1건의 근무지 행이 RPC payload에 담겨야 함")
        assert_equal(rows[0]["raw_address"], "Số 471 Tam Trinh, phường Hoàng Mai (Trụ sở công ty), Hoàng Mai", "raw_address는 원문 그대로 보존돼야 함")
    finally:
        crawl_topcv.supabase = original_supabase


def test_reprocessed_existing_job_with_existing_work_locations_still_protected_on_transient_failure() -> None:
    """대조군 — job_work_locations에 이미 좋은 행이 있는 공고를 재처리하다가
    transient 오류를 만나면, 기존 보호(2026-09-04, DOJI Tower 사례)가 여전히
    그대로 적용돼 RPC가 실행되면 안 된다. _has_existing_work_locations()로
    기준을 바꾼 것이 "무조건 저장"으로 퇴행하지 않았는지 확인하는 대조군."""
    original_supabase = crawl_topcv.supabase
    fake = _FakeSupabase(select_result=[{"id": 999001}])
    crawl_topcv.supabase = fake
    try:
        existing = _make_existing_row(id=4433, source_url="https://vieclam24h.vn/test-job-4433.html")
        by_source_url = {existing["source_url"]: existing}
        by_key = {canonical_job_key(existing["title"], existing["company"]): existing}

        rerun_job = _make_rerun_job(
            source_url=existing["source_url"],
            _had_transient_geocode_failure=True,
            _resolved_locations=[{
                "raw_address": "Hoàn Kiếm, Hoàn Kiếm",
                "normalized_address": "hoan kiem hoan kiem",
                "lat": None, "lng": None,
                "geocode_status": "failed", "geocode_source": None,
                "address_accuracy": "region_only", "coordinate_accuracy": "unresolved",
                "address_evidence": "geocode API 일시 오류", "source_verified": False,
                "matched_recruitment_regions": ["Hà Nội"],
            }],
        )
        with crawl_topcv.enable_writes():
            crawl_topcv.upsert_job_record(rerun_job, by_source_url, by_key)

        rpc_calls = [c for c in fake.calls if c["kind"] == "rpc"]
        assert_equal(rpc_calls, [], "job_work_locations에 이미 행이 있으면 transient 오류 시 여전히 RPC를 건너뛰어야 함(기존 보호 유지)")
    finally:
        crawl_topcv.supabase = original_supabase


def test_admin_hidden_row_never_republished_by_normal_recrawl() -> None:
    """실사례 회귀(2026-09-05, 사용자 지시 — VPS cron 재활성화 첫 실행에서
    실제 발견): --verify-write로 격리 저장한 검증용 비공개 공고(active=False,
    admin_hidden=True)가, 그 뒤 정상 재크롤(cron)이 같은 URL을 다시 만나면서
    active=False->True로 조용히 되살아난 결함(id=4381/4382 실사례). 원인은
    upsert_job_record()의 UPDATE 분기가 origin=='crawler'이고 geocode 일시
    오류만 없으면 이번 실행의 새 게이트 판정으로 active를 무조건 덮어써,
    관리자가 admin_hidden=True로 수동 격리한 상태를 전혀 몰랐던 것. 이제
    admin_hidden=True인 기존 행은 active/publish_gate_reason/crawler_version/
    last_verified_at 갱신 자체를 건너뛴다. 대조군(admin_hidden=False인 정상
    행)은 여전히 정상적으로 active가 갱신돼야 회귀가 아님을 함께 확인한다."""
    original_supabase = crawl_topcv.supabase
    fake = _FakeSupabase()
    crawl_topcv.supabase = fake
    try:
        # 시나리오 1: admin_hidden=True로 격리된 기존 행 — 새 게이트 판정이
        # active=True(정상 공개)를 내려도 절대 그 값을 되살리면 안 된다.
        hidden_existing = _make_existing_row(active=False, admin_hidden=True)
        by_source_url = {hidden_existing["source_url"]: hidden_existing}
        by_key = {canonical_job_key(hidden_existing["title"], hidden_existing["company"]): hidden_existing}
        rerun_job = _make_rerun_job(active=True, publish_gate_reason="ok", application_deadline="2027-01-31")  # 연장된 마감 = 보완 대상(Lee 2026-12-09 — 다른 급여는 덮지 않음)
        with crawl_topcv.enable_writes():
            result = crawl_topcv.upsert_job_record(rerun_job, by_source_url, by_key)
        assert_equal(result["action"], "updated", "deadline extended -> update() must still run for that field")
        table_calls = [c for c in fake.calls if c["kind"] == "table" and c.get("op") == "update"]
        assert_equal(len(table_calls), 1, "exactly one update() call")
        payload = table_calls[0]["payload"] or {}
        assert_equal(payload.get("application_deadline"), "2027-01-31", "geocode/gate-independent field (deadline) must still be updated")
        assert_true(
            "active" not in payload and "publish_gate_reason" not in payload
            and "crawler_version" not in payload and "last_verified_at" not in payload,
            f"admin_hidden=True existing row must NOT have active/publish_gate_reason/crawler_version/last_verified_at touched by a normal re-crawl, got update payload {payload!r}",
        )

        # 대조군: admin_hidden=False인 정상 행은 여전히 active가 정상 갱신돼야
        # 한다(이 보호가 정상적인 공개/비공개 전환까지 막아버린 게 아님을 확인).
        fake.calls.clear()
        visible_existing = _make_existing_row(active=False, admin_hidden=False)
        by_source_url2 = {visible_existing["source_url"]: visible_existing}
        by_key2 = {canonical_job_key(visible_existing["title"], visible_existing["company"]): visible_existing}
        rerun_job2 = _make_rerun_job(active=True, publish_gate_reason="ok")
        with crawl_topcv.enable_writes():
            crawl_topcv.upsert_job_record(rerun_job2, by_source_url2, by_key2)
        visible_updates = [c for c in fake.calls if c["kind"] == "table" and c.get("op") == "update"]
        assert_true(len(visible_updates) >= 1, "a normal (admin_hidden=False) re-verify with a changed active must still send an update")
        assert_true(
            any("active" in c["payload"] for c in visible_updates),
            "normal (admin_hidden=False) re-verify must still update 'active' when the gate's conclusion legitimately changed",
        )
    finally:
        crawl_topcv.supabase = original_supabase


def test_admin_hidden_survives_load_existing_lookup_maps_and_blocks_active_update() -> None:
    """실사례 회귀(2026-09-05, GPT 독립검증 — 위 test_admin_hidden_row_never_
    republished_by_normal_recrawl()이 놓친 실제 결함): upsert_job_record()는
    existing.get("admin_hidden")을 확인하지만, 그 existing dict를 실제로
    만들어주는 load_existing_lookup_maps()의 SELECT 목록에 admin_hidden
    컬럼 자체가 없어 운영에서는 이 값이 항상 None이었다 — 앞의 테스트는
    _make_existing_row(admin_hidden=True)로 dict를 손으로 만들어 이 SELECT
    누락을 우회했기 때문에 실제 결함(4381/4382가 정상 재크롤로 되살아난
    사고)을 잡지 못했다. 이 테스트는 손으로 만든 dict를 upsert_job_record()에
    바로 넣지 않고, 실제 load_existing_lookup_maps()가 반환한 행을 그대로
    써서 admin_hidden이 그 경로를 거쳐도 보존되는지, 그리고 그 행으로
    upsert했을 때도 active 관련 필드가 UPDATE payload에서 빠지는지 검증한다."""
    original_supabase = crawl_topcv.supabase
    existing_row = _make_existing_row(active=False, admin_hidden=True)
    fake = _FakeSupabase(select_result=[existing_row])
    crawl_topcv.supabase = fake
    try:
        by_source_url, by_key = crawl_topcv.load_existing_lookup_maps()
        loaded = by_source_url.get(existing_row["source_url"])
        assert_true(loaded is not None, "load_existing_lookup_maps() must find the row by source_url")
        assert_equal(
            loaded.get("admin_hidden"), True,
            "admin_hidden must survive load_existing_lookup_maps()'s SELECT column list — "
            "this is the exact field GPT's independent verification found missing in production",
        )

        fake.calls.clear()
        rerun_job = _make_rerun_job(active=True, publish_gate_reason="ok", application_deadline="2027-01-31")  # 연장된 마감 = 보완 대상(Lee 2026-12-09 — 다른 급여는 덮지 않음)
        with crawl_topcv.enable_writes():
            result = crawl_topcv.upsert_job_record(rerun_job, by_source_url, by_key)
        assert_equal(result["action"], "updated", "deadline extended -> update() must still run for that field")
        table_calls = [c for c in fake.calls if c["kind"] == "table" and c.get("op") == "update"]
        assert_equal(len(table_calls), 1, "exactly one update() call")
        payload = table_calls[0]["payload"] or {}
        assert_equal(payload.get("application_deadline"), "2027-01-31", "geocode/gate-independent field (deadline) must still be updated")
        assert_true(
            "active" not in payload and "publish_gate_reason" not in payload
            and "crawler_version" not in payload and "last_verified_at" not in payload,
            "admin_hidden=True loaded through the REAL load_existing_lookup_maps() SELECT must still "
            f"block active/publish_gate_reason/crawler_version/last_verified_at updates, got payload {payload!r}",
        )
    finally:
        crawl_topcv.supabase = original_supabase


def test_job_recruitment_regions_reaches_insert_payload_after_migration_0018() -> None:
    """운영 적용 회귀(2026-09-04, migration 0018이 실제로 운영 DB에 실행된
    뒤 사용자 지시 10번 — "local_jobs.recruitment_regions 저장 코드만
    활성화"). 이전 라운드에는 이 테스트가 반대로 "recruitment_regions가
    payload에 절대 없어야 한다"를 검증했다 — 그때는 컬럼 자체가 없어서
    안전장치였다. migration 0018이 2026-09-04 실제로 적용된 뒤로는 반대가
    맞는 동작이다: build_job_record()가 채운 job["recruitment_regions"]
    (job["_job_recruitment_regions"]와 항상 같은 값)가 실제 INSERT
    payload에 올바르게 실려야 한다. "_"로 시작하는 임시 필드는 여전히,
    항상 제외돼야 한다(이건 migration과 무관한 영구 규칙)."""
    original_supabase = crawl_topcv.supabase
    fake = _FakeSupabase()
    crawl_topcv.supabase = fake
    try:
        new_job = _make_rerun_job(
            source_url="https://vieclam24h.vn/test-job-verify-only.html",
            employer_phone="0912345678",  # 가짜 번호 — 핵심 정보 사전 검사(연락처, Lee 2026-12-05)를 통과해 저장 경로까지
            _job_recruitment_regions=["TP.HCM", "Long An"],
            recruitment_regions=["TP.HCM", "Long An"],
        )
        # 기존 행과 매칭되지 않는 완전히 새 공고 -> 받는 곳으로 넘긴다(#1503 8단계 — 수집기는 새 공고를 DB에 쓰지 않는다).
        with _intake() as sent, crawl_topcv.enable_writes():
            result = crawl_topcv.upsert_job_record(new_job, by_source_url={}, by_key={})
        assert_equal(result["action"], "handed_done", "no existing match -> must be handed to the receiving place")
        assert_equal(len(sent), 1, "exactly one hand-off")
        assert_equal([c for c in fake.calls if c["kind"] == "table" and c.get("op") == "insert"], [], "수집기는 새 공고를 직접 넣지 않음")
        payload = sent[0]
        assert_true(
            "recruitment_regions" in payload,
            f"after migration 0018, the real column key must reach the INSERT payload, got keys {sorted(payload.keys())!r}",
        )
        assert_equal(payload["recruitment_regions"], ["TP.HCM", "Long An"], "the value sent must match what build_job_record() computed")
        assert_true(
            "_job_recruitment_regions" not in payload,
            f"the '_'-prefixed transient field must still never leak into the INSERT payload (permanent rule, unrelated to migration state), got keys {sorted(payload.keys())!r}",
        )
        assert_true(
            all(not k.startswith("_") for k in payload),
            f"no '_'-prefixed transient field of any kind may leak into the INSERT payload, got keys {sorted(payload.keys())!r}",
        )
    finally:
        crawl_topcv.supabase = original_supabase


def test_coordinate_accuracy_never_leaks_exact_candidate_to_db() -> None:
    """실사례 회귀(2026-09-04, 사용자 지시 — 코드·DB 호환성 전수 확인 중 발견):
    운영 DB의 job_work_locations.coordinate_accuracy CHECK 제약(migration
    0015, 이미 실행됨)은 ('exact','ward','region','unresolved') 네 값만
    허용하는데, geocode.py의 'exact' -> 'exact_candidate' 개명(이전 커밋) 이후
    _work_location_rpc_rows()가 이 internal 값을 그대로 RPC payload에 흘려
    보내고 있었다 — 실제 쓰기가 재개되면 첫 exact_candidate 행에서 CHECK
    제약 위반으로 즉시 실패했을 결함(이번 라운드는 DB 쓰기 자체가 없어 아직
    실제 오류는 안 났음). _coordinate_accuracy_for_db()가 이를 막는지
    검증한다."""
    from crawl_topcv import _coordinate_accuracy_for_db, _work_location_rpc_rows

    # source_verified=True -> DB에는 'exact'로 승격, 좌표 그대로 유지.
    verified_loc = {
        "raw_address": "DOJI Tower, Số 5 Lê Duẩn", "normalized_address": "doji tower...",
        "lat": 21.029196, "lng": 105.841676, "geocode_status": "success",
        "geocode_source": "vieclam24h_employer_contact", "address_accuracy": "exact_text",
        "coordinate_accuracy": "exact_candidate", "address_evidence": "...", "source_verified": True,
    }
    tier, lat, lng, status = _coordinate_accuracy_for_db(verified_loc)
    assert_equal(tier, "exact", "source_verified=True must map to the DB-legal 'exact' value")
    assert_equal((lat, lng), (21.029196, 105.841676), "verified coordinate must be preserved as-is")
    assert_equal(status, "success", "verified location keeps geocode_status='success'")

    # exact_candidate이지만 source_verified가 아니면 -> DB에는 'unresolved'로
    # 낮추고 좌표도 null(=지도에 마커 안 뜸, 기존 unresolved 등급 의미와 일치).
    unverified_loc = {
        "raw_address": "OfficeHaus, 32 Tân Thắng", "normalized_address": "officehaus...",
        "lat": 10.7999786, "lng": 106.6147282, "geocode_status": "success",
        "geocode_source": "geoapify", "address_accuracy": "exact_text",
        "coordinate_accuracy": "exact_candidate", "address_evidence": "...", "source_verified": False,
    }
    tier2, lat2, lng2, status2 = _coordinate_accuracy_for_db(unverified_loc)
    assert_equal(tier2, "unresolved", "exact_candidate WITHOUT source verification must be downgraded to the DB-legal 'unresolved', never written as 'exact_candidate' or 'exact'")
    assert_equal((lat2, lng2), (None, None), "unverified location's coordinate must be nulled before DB storage — never show an unverified pin")
    assert_equal(status2, "failed", "unverified location's geocode_status must reflect that no trustworthy coordinate was stored")

    # ward/region/unresolved는 애초에 CHECK 제약과 호환되므로 그대로 통과.
    for tier_in in ("ward", "region", "unresolved"):
        loc = {"coordinate_accuracy": tier_in, "lat": 1.0, "lng": 2.0, "geocode_status": "success", "source_verified": False}
        tier_out, lat_out, lng_out, status_out = _coordinate_accuracy_for_db(loc)
        assert_equal(tier_out, tier_in, f"{tier_in} tier must pass through unchanged (already DB-legal)")
        # 지도 정상화 W4c(Lee 2026-11-24): 검증 안 된 대략 좌표(동·구·성 수준)는 위치 원본에 보내지 않는다 — 좌표만 비운다.
        assert_equal((lat_out, lng_out), (None, None), f"{tier_in} tier's unverified approximate coordinate must not be sent to the location source")

    # _work_location_rpc_rows()가 실제로 이 매핑을 적용하는지, 그리고
    # raw_address는 매핑과 무관하게 항상 그대로 보존되는지 엔드투엔드로 확인.
    rows = _work_location_rpc_rows([verified_loc, unverified_loc])
    assert_equal(rows[0]["coordinate_accuracy"], "exact", "RPC payload row 0 must carry the mapped 'exact' value")
    assert_equal(rows[0]["raw_address"], "DOJI Tower, Số 5 Lê Duẩn", "raw_address always preserved verbatim")
    assert_equal(rows[0]["location_verified"], True, "row 0 (source_verified) must carry location_verified=True in the RPC payload")
    assert_equal(rows[1]["coordinate_accuracy"], "unresolved", "RPC payload row 1 must carry the mapped 'unresolved' value, not raw 'exact_candidate'")
    assert_equal(rows[1]["raw_address"], "OfficeHaus, 32 Tân Thắng", "raw_address always preserved verbatim, even when the coordinate itself is dropped")
    assert_equal(rows[1]["lat"], None, "row 1's lat must be null in the RPC payload")
    assert_equal(rows[1]["location_verified"], False, "row 1 (not source_verified) must carry location_verified=False")


def test_strip_recruitment_region_suffix_kcn_real_case() -> None:
    """실사례(KCN Hiệp Phước 공고, 2026-09-04 실측): "알려진 모집지역 접미사"
    (특정 장소 신호가 없는 순수 행정구역 꼬리)만 반복 제거하면 4개 변형이
    모두 같은 core로 수렴해야 한다 — 번지·도로·Lô·건물·공장 신호가 있는
    segment(여기서는 "Khu Công nghiệp Hiệp Phước" 자체)는 절대 지워지지
    않는다."""
    variants = [
        "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè",
        "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Bình Chánh",
        "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Quận 7",
        "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Cần Giuộc",
    ]
    cores = {ascii_key(_strip_recruitment_region_suffix(v)) for v in variants}
    assert_equal(len(cores), 1, "all 4 real region-suffix variants must strip down to the exact same core")
    assert_equal(
        _strip_recruitment_region_suffix(variants[0]),
        "Khu Công nghiệp Hiệp Phước",
        "stripping must stop at the KCN name itself (a real specific-place signal), never remove it",
    )


def test_group_candidates_by_core_location_kcn_facility_dedup() -> None:
    """실사례 회귀(2026-09-04, "+N 모집지역" 실제 공고 24건 조사 중 발견):
    KCN Hiệp Phước 공고("Tuyển Công Nhân Sản Xuất Tại KCN Hiệp Phước, Nhà Bè",
    https://vieclam24h.vn/.../cong-nhan-san-xuat-tai-kcn-hiep-phuoc-nha-be-
    c10p122id200908817.html)의 'Địa điểm làm việc' 섹션을 실제 라이브 페이지에서
    그대로 대조한 4개 항목 — 같은 산업단지가 모집지역 접미사만 바뀐 채 4번
    나열된다. core(알려진 모집지역 접미사 제거)가 전부 같으므로 하나의
    근무구역으로 묶여야 한다."""
    candidates = [
        {"text": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè", "region_prefix": "TP.HCM"},
        {"text": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Bình Chánh", "region_prefix": "TP.HCM"},
        {"text": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Quận 7", "region_prefix": "TP.HCM"},
        {"text": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Cần Giuộc", "region_prefix": "Long An"},
    ]
    groups = _group_candidates_by_core_location(candidates)
    assert_equal(len(groups), 1, "all 4 region-suffix variants of the same KCN must collapse into exactly 1 work-location group")
    assert_equal(len(groups[0]["members"]), 4, "the single group must retain all 4 original candidates as members")

    representative = _select_group_representative(groups[0]["members"])
    assert_equal(
        representative["text"], "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè",
        "all 4 members tie on specificity (only the KCN name itself carries a signal) -> shortest wins as the tie-break only",
    )


def test_group_candidates_by_core_location_plain_address_region_suffix() -> None:
    """시설명(KCN 등)이 없는 일반 번지 주소도, 신호 없는 꼬리(순수 지역
    접미사)만 다르면 같은 근무구역으로 묶여야 한다."""
    candidates = [
        {"text": "45 Trần Mai Ninh, Tân Bình, TP.HCM", "region_prefix": "TP.HCM"},
        {"text": "45 Trần Mai Ninh, Tân Bình, TP.HCM, Bình Dương", "region_prefix": "Bình Dương"},
    ]
    groups = _group_candidates_by_core_location(candidates)
    assert_equal(len(groups), 1, "same address with only a trailing region tag appended must merge into 1 group")
    representative = _select_group_representative(groups[0]["members"])
    assert_equal(representative["text"], "45 Trần Mai Ninh, Tân Bình, TP.HCM", "tied specificity -> shorter (no trailing tag) variant wins as tie-break")


def test_group_candidates_merges_when_region_tag_contains_thanh_pho() -> None:
    """Lee 2026-11-29 실제 공고(vieclam24h 박닌 검색 시험, 같은 VSIP 공장에 모집지역 라벨만 5개): 라벨 하나가 "Thành phố Bắc Giang"을
    품고 있어 낱말 "phố"(거리)로 오인돼 그 후보만 따로 한 그룹이 됐고 공고가 같은 공장 2곳으로 갈라졌다. "Thành phố"는 도시 이름이지 거리가 아니다.
    진짜 거리 "Phố Huế"는 그대로 신호로 본다."""
    base = "Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh"
    candidates = [
        {"text": base + ", Xã Bắc Lũng (Huyện Lục Nam, Bắc Giang cũ)", "region_prefix": "Bắc Ninh"},
        {"text": base + ", Phường Cầu Giấy (Quận Cầu Giấy, Hà Nội cũ)", "region_prefix": "Hà Nội"},
        {"text": base + ", Phường Bắc Giang (Thành phố Bắc Giang | Huyện Yên Dũng, Bắc Giang cũ)", "region_prefix": "Bắc Ninh"},
    ]
    assert_equal(len(_group_candidates_by_core_location(candidates)), 1, "same factory with only recruitment-region tags must be 1 group")
    assert_equal(_segment_has_specific_place_signal("Phường Bắc Giang (Thành phố Bắc Giang | Huyện Yên Dũng"), False, "thành phố is a city, not a street")
    assert_equal(_segment_has_specific_place_signal("Phố Huế"), True, "a real street name is still a signal")


def test_group_candidates_by_core_location_does_not_merge_different_places() -> None:
    """서로 다른 시설명, 서로 다른 번지, 또는 같은 KCN 안의 서로 다른
    lot·도로·공장은 절대 하나로 묶이면 안 된다 — 우연히 같은 거리/단지 이름을
    공유해도 실제 특정 장소 신호가 다르면 다른 건물일 수 있다."""
    # 완전히 다른 두 KCN(시설명 자체가 다름).
    different_facilities = [
        {"text": "KCN Hiệp Phước, xã Hiệp Phước, Nhà Bè", "region_prefix": "TP.HCM"},
        {"text": "KCN Tân Tạo, Bình Tân", "region_prefix": "TP.HCM"},
    ]
    groups_a = _group_candidates_by_core_location(different_facilities)
    assert_equal(len(groups_a), 2, "two different named industrial parks must NOT be merged")

    # 같은 거리 이름이지만 번지가 다른 두 일반 주소.
    different_house_numbers = [
        {"text": "12 Nguyễn Trãi, Quận 1", "region_prefix": "TP.HCM"},
        {"text": "45 Nguyễn Trãi, Quận 5", "region_prefix": "TP.HCM"},
    ]
    groups_b = _group_candidates_by_core_location(different_house_numbers)
    assert_equal(len(groups_b), 2, "different house numbers on the same-named street must NOT be merged")

    # 사용자 지시(2026-09-04, "반복주소 대표값 선정 수정"): "같은 KCN 안의
    # 서로 다른 lot·도로·공장까지 잘못 병합하지 않는 테스트 추가" — 같은
    # KCN 이름이라도 서로 다른 Lô/도로가 명시되면(실제 특정 장소 신호가
    # 다름) 절대 병합되면 안 된다.
    same_kcn_different_lots = [
        {"text": "KCN ABC, Lô A1, Đường số 5, Quận 9", "region_prefix": "TP.HCM"},
        {"text": "KCN ABC, Lô B2, Đường số 8, Quận 9", "region_prefix": "TP.HCM"},
    ]
    groups_c = _group_candidates_by_core_location(same_kcn_different_lots)
    assert_equal(len(groups_c), 2, "same KCN name but different lot/road within it must NOT be merged")
    assert_equal(
        {ascii_key(_strip_recruitment_region_suffix(c["text"])) for c in same_kcn_different_lots},
        {ascii_key("KCN ABC, Lô A1, Đường số 5"), ascii_key("KCN ABC, Lô B2, Đường số 8")},
        "the road segment (a real specific-place signal) must survive stripping and keep the two cores distinct",
    )

    # 같은 KCN + 같은 lot/도로인데 모집지역 접미사만 다른 경우는 정상적으로
    # 병합돼야 한다(위 부정 케이스와의 대조군).
    same_kcn_same_lot_different_suffix = [
        {"text": "KCN ABC, Lô A1, Đường số 5, Quận 9", "region_prefix": "TP.HCM"},
        {"text": "KCN ABC, Lô A1, Đường số 5, Quận 9, Bình Chánh", "region_prefix": "TP.HCM"},
    ]
    groups_d = _group_candidates_by_core_location(same_kcn_same_lot_different_suffix)
    assert_equal(len(groups_d), 1, "same lot/road with only an extra trailing recruitment-region tag must still merge")


def test_segment_has_specific_place_signal_ignores_digits_inside_brand_names() -> None:
    """실측 회귀(2026-09-07, job_id=4596 "Các cửa hàng GS25" 4개 지점이 1개
    행으로 잘못 병합됨) — job_quality._SPECIFIC_PLACE_SIGNAL_RE의 bare \\d는
    "GS25"/"K7"처럼 브랜드명에 박힌 숫자에도 걸린다. 병합 판정 전용 신호
    (_segment_has_specific_place_signal, crawl_topcv.py 로컬)는 글자에 안
    붙은 독립 숫자 토큰(진짜 번지수)만 인정해야 한다 — 브랜드명 속 숫자는
    신호로 치지 않아야 한다."""
    assert_false(_segment_has_specific_place_signal("Các cửa hàng GS25"), "브랜드명(GS25)에 박힌 숫자는 물리적 장소 신호가 아니어야 함")
    assert_false(_segment_has_specific_place_signal("Circle K7"), "브랜드명(K7)에 박힌 숫자도 마찬가지")
    assert_true(_segment_has_specific_place_signal("212 Hoàng Hoa Thám"), "세그먼트 맨 앞의 독립된 번지수는 여전히 신호여야 함")
    assert_true(_segment_has_specific_place_signal("Số 26/26 Vương Thừa Vũ"), "'Số N' 표기의 번지수도 여전히 신호여야 함")
    assert_true(_segment_has_specific_place_signal("KCN ABC"), "KCN 등 기존 강한 신호 키워드는 그대로 유지돼야 함")


def test_strip_recruitment_region_suffix_never_collapses_pure_region_only_text_to_shared_filler() -> None:
    """실측 회귀(2026-09-07, job_id=4500) — "toàn khu vực, Tân Phú"와 "Toàn
    khu vực, Quận 11"은 서로 다른 근무구역인데, 기존 로직은 둘 다 신호 없는
    꼬리(구·군)를 전부 지워 "toàn khu vực"라는 같은 필러 문구 하나로
    수렴시켰다. 후보 전체에 물리적 장소 신호가 하나도 없으면, 꼬리를
    지우지 않고 원문 전체를 그대로 core로 써야(=서로 다른 구·군이면 core도
    달라져야) 한다."""
    core_a = _strip_recruitment_region_suffix("toàn khu vực, Tân Phú")
    core_b = _strip_recruitment_region_suffix("Toàn khu vực, Quận 11")
    assert_equal(ascii_key(core_a) == ascii_key(core_b), False, "신호가 전혀 없는 서로 다른 region-only 후보는 core도 달라야 함")
    assert_equal(core_a, "toàn khu vực, Tân Phú", "신호가 없으면 원문 전체를 그대로 core로 반환해야 함(꼬리를 지우지 않음)")

    # 대조군: 실제 물리적 장소 신호가 있으면 기존처럼 신호 없는 꼬리만 지워야 한다.
    assert_equal(
        _strip_recruitment_region_suffix("Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè"),
        "Khu Công nghiệp Hiệp Phước",
        "강한 신호가 있는 후보는 기존처럼 신호 없는 꼬리를 정상적으로 지워야 함(회귀 없음 확인)",
    )


def test_group_candidates_by_core_location_does_not_merge_different_region_only_districts() -> None:
    """실측 회귀(job_id=4500) — region_only 후보 3개(구체적 신호 전혀 없음)가
    서로 다른 구·군을 가리키면 절대 병합되면 안 된다. 병합되면 "Toàn khu
    vực, Quận 11"처럼 사라진 구·군은 DB 어디에도 남지 않는다(실측 확인됨)."""
    candidates = [
        {"text": "toàn khu vực, Tân Phú", "region_prefix": "TP.HCM"},
        {"text": "Toàn khu vực, Quận 11", "region_prefix": "TP.HCM"},
    ]
    groups = _group_candidates_by_core_location(candidates)
    assert_equal(len(groups), 2, "서로 다른 구를 가리키는 region-only 후보는 병합되지 않고 각각 별도 그룹이어야 함")

    candidates2 = [
        {"text": "Toàn khu vực, Vũng Tàu", "region_prefix": "Bà Rịa - Vũng Tàu"},
        {"text": "Toàn Khu Vực, Biên Hòa", "region_prefix": "Đồng Nai"},
    ]
    groups2 = _group_candidates_by_core_location(candidates2)
    assert_equal(len(groups2), 2, "실측 job_id=4482 사례 — Vũng Tàu와 Biên Hòa는 서로 다른 지역이므로 병합되면 안 됨")


def test_group_candidates_by_core_location_does_not_merge_chain_brand_different_districts() -> None:
    """실측 회귀(job_id=4596, "Các cửa hàng GS25" 편의점 체인) — 같은 브랜드
    이름이라도 서로 다른 구를 가리키면 서로 다른 실제 매장이므로 병합되면
    안 된다. 이전 결함: "GS25"의 숫자 '25'가 번지수로 오인돼 5개 지점이
    1개 행으로 병합됐다(실측 확인)."""
    candidates = [
        {"text": "Các cửa hàng GS25, Quận 1", "region_prefix": "TP.HCM"},
        {"text": "Các cửa hàng GS25, Thủ Đức", "region_prefix": "TP.HCM"},
        {"text": "Các cửa hàng GS25, Quận 7", "region_prefix": "TP.HCM"},
        {"text": "Các cửa hàng GS25, Quận 4", "region_prefix": "TP.HCM"},
        {"text": "Các cửa hàng GS25, Thuận An", "region_prefix": "Bình Dương"},
    ]
    groups = _group_candidates_by_core_location(candidates)
    assert_equal(len(groups), 5, "브랜드명이 같아도 구가 다르면 서로 다른 매장 — 5개 후보가 5개 그룹으로 전부 보존돼야 함")


def test_group_candidates_by_core_location_still_merges_real_repeated_physical_address() -> None:
    """실측 회귀(job_id=4562) — 사용자 지시 3번(기존 의도 보존): 동일한 구체적
    주소(번지·도로)가 반복되고 뒤의 모집지역(구) 라벨만 다르면, 여전히 하나의
    실제 근무지로 병합돼야 한다 — 위 두 부정 케이스와의 대조군."""
    candidates = [
        {"text": "Số 26/26 Vương Thừa Vũ, Phường Khương Đình, Thành phố Hà Nội, Thanh Xuân", "region_prefix": "Hà Nội"},
        {"text": "Số 26/26 Vương Thừa Vũ, Phường Khương Đình, Thành phố Hà Nội, Cầu Giấy", "region_prefix": "Hà Nội"},
        {"text": "Số 26/26 Vương Thừa Vũ, Phường Khương Đình, Thành phố Hà Nội, Đống Đa", "region_prefix": "Hà Nội"},
        {"text": "Số 26/26 Vương Thừa Vũ, Phường Khương Đình, Thành phố Hà Nội, Hoàng Mai", "region_prefix": "Hà Nội"},
        {"text": "Số 26/26 Vương Thừa Vũ, Phường Khương Đình, Thành phố Hà Nội, Bắc Từ Liêm", "region_prefix": "Hà Nội"},
    ]
    groups = _group_candidates_by_core_location(candidates)
    assert_equal(len(groups), 1, "동일한 번지·도로 주소가 구·군 라벨만 다르게 반복되면 여전히 1개 그룹으로 병합돼야 함(기존 의도 유지)")
    assert_equal(len(groups[0]["members"]), 5, "병합된 그룹은 5개 멤버를 모두 보유해야 함")


def test_select_group_representative_prefers_specificity_over_shortest_string() -> None:
    """사용자 지시(2026-09-04): "가장 짧은 문자열을 상세주소 대표값으로
    사용하지 않음 — 저장할 raw_address는 번지·도로·lot·건물·공장 정보가
    가장 구체적인 원문 후보를 선택. 최단 core는 중복 그룹 키와 검색어
    정리에만 사용." _select_group_representative()가 실제로 specificity를
    1순위로 쓰고, 길이는 동점일 때만 보조 기준으로 쓰는지 직접 확인한다
    (그룹핑 자체가 만드는 자연스러운 동점 상황에 기대지 않고, 인위적으로
    specificity가 다른 멤버를 넣어 검증)."""
    assert_equal(_specificity_score("45 Nguyễn Trãi"), 1, "sanity: a house number alone is 1 specific-place signal")
    assert_equal(_specificity_score("Lô 5, 45 Nguyễn Trãi"), 2, "sanity: Lô + house number is 2 specific-place signals")

    # specificity가 다르면, 더 긴(더 구체적인) 쪽이 이겨야 한다 — "짧은 문자열"
    # 규칙이었다면 틀린 답(첫 번째)을 골랐을 것이다.
    higher_specificity_but_longer = [
        {"text": "45 Nguyễn Trãi", "region_prefix": "TP.HCM"},
        {"text": "Lô 5, 45 Nguyễn Trãi", "region_prefix": "TP.HCM"},
    ]
    rep = _select_group_representative(higher_specificity_but_longer)
    assert_equal(rep["text"], "Lô 5, 45 Nguyễn Trãi", "member with MORE specific-place signals must win even though it is the longer string")

    # specificity가 동점일 때만(실제 그룹핑에서 흔한 경우) 최단 문자열이
    # 보조 기준으로 결정한다.
    tied_specificity = [
        {"text": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Bình Chánh", "region_prefix": "TP.HCM"},
        {"text": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè", "region_prefix": "TP.HCM"},
    ]
    rep2 = _select_group_representative(tied_specificity)
    assert_equal(rep2["text"], "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè", "tied specificity -> shortest is only a tie-break, not the primary rule")


def test_select_sample_window_offset_10_covers_different_candidates_than_offset_0() -> None:
    """2026-09-08 사용자 지시 2/3번 — --sample-offset 신설의 핵심 회귀
    테스트. offset=0/limit=10과 offset=10/limit=10이 서로 다른 후보 집합을
    골라야 한다(실측 문제: --sample-offset 없이 --sample-limit만 여러 번
    실행하면 항상 같은 카테고리 페이지의 같은 상위 10개만 재방문돼 2차
    실행의 신규 건수가 0이었다 — vieclam24h 20건 수집 작업에서 직접 확인)."""
    candidates = [{"href": f"https://vieclam24h.vn/job-{i}.html", "title": f"Job {i}"} for i in range(30)]

    first_batch = _select_sample_window(candidates, offset=0, limit=10)
    second_batch = _select_sample_window(candidates, offset=10, limit=10)

    assert_equal(len(first_batch), 10, "offset=0/limit=10은 정확히 10개를 골라야 함")
    assert_equal(len(second_batch), 10, "offset=10/limit=10도 정확히 10개를 골라야 함")
    assert_equal(first_batch, candidates[0:10], "offset=0은 후보 목록의 맨 앞 10개여야 함")
    assert_equal(second_batch, candidates[10:20], "offset=10은 그다음 10개(11~20번째)여야 함")

    first_hrefs = {c["href"] for c in first_batch}
    second_hrefs = {c["href"] for c in second_batch}
    assert_equal(first_hrefs & second_hrefs, set(), "두 배치는 절대 겹치는 후보가 있으면 안 됨(합쳐서 서로 다른 20개가 나와야 함)")

    # 경계값: 후보가 offset+limit보다 적으면 남은 만큼만 반환(범위 밖 접근으로 예외가 나면 안 됨).
    short_list = candidates[:15]
    tail_batch = _select_sample_window(short_list, offset=10, limit=10)
    assert_equal(tail_batch, short_list[10:15], "후보가 부족하면 남은 것만 반환해야 하고 예외가 나면 안 됨")


def test_filter_new_only_candidates_skips_existing_and_stops_exactly_at_target() -> None:
    """2026-09-08 사용자 지시 4/5번 — --new-only 신설의 핵심 회귀 테스트.
    이미 DB에 있는(href가 existing_hrefs에 있는) 후보는 결과에서 완전히
    제외되어야 하고(그 후보는 상세 수집·주소 처리·업데이트를 아예 하지
    않는다는 의미), 새 후보만 target(limit)개에 도달하는 즉시 멈춰야
    한다 — target을 채운 뒤에 남은 새 후보가 더 있어도 결과에 포함되면
    안 된다(배치 중간이라도 정확히 종료)."""
    candidates = [{"href": f"https://vieclam24h.vn/job-{i}.html", "title": f"Job {i}"} for i in range(10)]
    # 0,2,4는 이미 DB에 있음(기존 공고) -> 즉시 건너뛰어야 하고 절대 결과에 없어야 함.
    existing_hrefs = {candidates[0]["href"], candidates[2]["href"], candidates[4]["href"]}

    result = _filter_new_only_candidates(candidates, existing_hrefs, limit=3)

    assert_equal(len(result), 3, "target(limit)=3에 정확히 도달해야 함")
    result_hrefs = {c["href"] for c in result}
    assert_equal(result_hrefs & existing_hrefs, set(), "이미 있는 후보는 결과에 절대 포함되면 안 됨")
    # 새 후보는 순서대로 1,3,5,6,7,8,9번째(0,2,4 제외) -> target=3이면 1,3,5번째까지만.
    assert_equal(result, [candidates[1], candidates[3], candidates[5]], "새 후보를 순서대로 target개만 모으고 그 이후는 보면 안 됨")
    # candidates[6]~[9](모두 새 후보)는 target 도달 후라 결과에 없어야 함 — "정확히 멈춘다" 확인.
    later_new_hrefs = {candidates[i]["href"] for i in (6, 7, 8, 9)}
    assert_equal(result_hrefs & later_new_hrefs, set(), "target 도달 후의 새 후보는 결과에 포함되면 안 됨(정확히 멈춰야 함)")


def test_seen_hrefs_state_file_skips_recent_and_expires_old() -> None:
    """DB 없는 정기 수집이 매일 같은 공고를 다시 상세 수집하던 문제(2026-11-28~12-01: 59건 중 고유 38건) — VPS 상태 파일로 최근 14일 본 공고를 거른다.
    열쇠 = 원문 주소 + 카드 근무지(같은 글에 근무지가 붙으면 다시 수집). 오전·오후 슬롯·목록 순서 변경·신규 공고에도 누락이 없어야 한다."""
    import tempfile
    from datetime import date as _d
    d = tempfile.mkdtemp()
    path = os.path.join(d, "seen.tsv")
    U = lambda n, loc="Bắc Ninh": {"href": f"https://vieclam24h.vn/job-id{n}.html", "location": loc}
    K = lambda c: candidate_key(c, path)
    assert load_seen_hrefs(path) == set(), "missing file -> nothing seen"
    # 오전 슬롯: 목록 앞에서 안 본 공고 3건
    morning = _filter_new_only_candidates([U(1), U(2), U(3), U(4), U(5)], load_seen_hrefs(path, _d(2026, 12, 1)), limit=3, key=K)
    assert [c["href"][-8:] for c in morning] == ["id1.html", "id2.html", "id3.html"], morning
    remember_seen_hrefs(path, [K(c) for c in morning], today=_d(2026, 12, 1))
    # 오후 슬롯: 목록 순서가 바뀌고 신규 공고(6)가 앞에 들어와도 아직 안 본 공고만, 누락 없이
    afternoon = _filter_new_only_candidates([U(6), U(3), U(1), U(4), U(2), U(5)], load_seen_hrefs(path, _d(2026, 12, 1)), limit=3, key=K)
    assert [c["href"][-8:] for c in afternoon] == ["id6.html", "id4.html", "id5.html"], afternoon
    # 수집 실패(상세 못 받음)는 기록하지 않는다 → 다음 날 다시 후보(여기서는 5만 성공 기록)
    remember_seen_hrefs(path, [K(U(6)), K(U(4))], today=_d(2026, 12, 1))
    nxt = _filter_new_only_candidates([U(1), U(2), U(3), U(4), U(5), U(6)], load_seen_hrefs(path, _d(2026, 12, 2)), limit=10, key=K)
    assert [c["href"][-8:] for c in nxt] == ["id5.html"], nxt
    # 같은 글에 근무지가 새로 붙으면(카드 근무지 표시 변화) 다시 수집
    assert K(U(1, "Bắc Ninh, Hà Nội")) not in load_seen_hrefs(path, _d(2026, 12, 2)), "new workplace on same posting is collected again"
    # 14일 만료·정리
    assert load_seen_hrefs(path, today=_d(2026, 12, 16)) == set(), "entries older than 14 days are collected again"
    remember_seen_hrefs(path, [K(U(9))], today=_d(2026, 12, 20))
    assert open(path, encoding="utf-8").read().count("\n") == 1, "expired lines are pruned when writing"
    # 보관 자료(details.json)로 상태 파일 열쇠 복구 — 근무지 칸 없는 예전 보관분은 주소만(다시 수집되는 쪽)
    rebuilt = seen_keys_from_details([{"url": U(1)["href"], "detail": {}, "listing_location": "Bắc Ninh"}, {"url": U(2)["href"], "detail": {}}])
    assert rebuilt[0] == K(U(1)), rebuilt
    assert rebuilt[1] != K(U(2)), "old artifact without location -> not treated as seen (re-collected, never dropped)"
    print("✅ seen state file: slots·order change·new posting·failure·new workplace·14-day expiry·rebuild from artifact")


def test_filter_new_only_candidates_returns_fewer_than_limit_when_not_enough_new() -> None:
    """새 후보가 target보다 적으면(전부 이미 존재하거나 부족하면) 있는
    만큼만 반환하고 예외 없이 끝나야 한다."""
    candidates = [{"href": f"https://vieclam24h.vn/job-{i}.html", "title": f"Job {i}"} for i in range(5)]
    existing_hrefs = {candidates[0]["href"], candidates[1]["href"], candidates[2]["href"]}

    result = _filter_new_only_candidates(candidates, existing_hrefs, limit=10)

    assert_equal(result, [candidates[3], candidates[4]], "새 후보(2개)만 있는 만큼 반환해야 함")


def test_filter_new_only_candidates_all_existing_returns_empty() -> None:
    """모든 후보가 이미 DB에 있으면 빈 목록을 반환해야 한다(신규 0건 —
    상세 수집·업데이트가 하나도 일어나지 않는다는 뜻)."""
    candidates = [{"href": f"https://vieclam24h.vn/job-{i}.html", "title": f"Job {i}"} for i in range(4)]
    existing_hrefs = {c["href"] for c in candidates}

    result = _filter_new_only_candidates(candidates, existing_hrefs, limit=5)

    assert_equal(result, [], "모든 후보가 기존이면 빈 목록이어야 함")


def test_resolve_work_locations_dedupes_repeated_core_address_and_collects_matched_recruitment_regions() -> None:
    """엔드투엔드 회귀(2026-09-04, 반복주소 수정 + 대표값 선정 수정): KCN Hiệp
    Phước 실사례 4개 후보를 resolve_work_locations()에 그대로 넣으면 — 결과
    행은 1개뿐이고, raw_address는 대표(동점 상황에서 최단) 원문 그대로
    보존되며, geocode 검색어는 "알려진 모집지역 접미사"를 제거한 core로
    정리되어 전송된다(원문 그대로가 아님 — Bình Chánh/Quận 7/Cần Giuộc 같은
    접미사가 쿼리에 섞이면 Geoapify가 그쪽으로 편향된다는 게 실측 원인이었음).
    matched_recruitment_regions에 4개 후보의 서로 다른 지역 라벨(TP.HCM,
    Long An)이 중복 없이 전부 모여야 한다.

    2026-09-07 사용자 지시로 기댓값 갱신: 병합된 경우에도 사라지는 구·군
    라벨(대표 원문에서 잘려나간 꼬리의 마지막 세그먼트 — Nhà Bè/Bình
    Chánh/Quận 7/Cần Giuộc)을 matched_recruitment_regions에 전부 보존해야
    한다(기존에는 region_prefix인 TP.HCM/Long An만 담아 구·군 단위 정보가
    사라졌었다 — 실측 job_id=4562/4596에서 이 소실이 실제 DB 완전성
    문제로 이어짐이 확인됨)."""
    original = geocode._geocode_query_raw

    def _success(lat, lng, result_type, state=None, county=None, city=None, name=None, street=None):
        return {
            "status": "success", "lat": lat, "lng": lng,
            "top": {"result_type": result_type, "state": state, "county": county, "city": city, "name": name, "street": street},
        }

    try:
        short_addr = "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè"
        long_addr_variants = [
            "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Bình Chánh",
            "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Quận 7",
            "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Cần Giuộc",
        ]
        recruitment_tag_words = ["binh chanh", "quan 7", "can giuoc"]
        point = _success(10.7227835, 106.703405, "building", state="Ho Chi Minh", city="Nha Be", name="Khu Cong nghiep Hiep Phuoc", street="Khu Cong nghiep Hiep Phuoc")

        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            q_key = ascii_key(query)
            for tag in recruitment_tag_words:
                assert_false(tag in q_key, f"recruitment-region tag {tag!r} must never leak into the geocode query text: {query!r}")
            if "khu cong nghiep hiep phuoc" in q_key:
                return point
            return {"status": "no_results", "lat": None, "lng": None, "top": None}

        geocode._geocode_query_raw = _fake

        candidates = [
            {"text": short_addr, "region_prefix": "TP.HCM"},
            {"text": long_addr_variants[0], "region_prefix": "TP.HCM"},
            {"text": long_addr_variants[1], "region_prefix": "TP.HCM"},
            {"text": long_addr_variants[2], "region_prefix": "Long An"},
        ]
        resolved, had_transient_failure = resolve_work_locations(candidates)
        assert_false(had_transient_failure, "no transient failures expected in this fixture")
        assert_equal(len(resolved), 1, "4 region-suffix variants of the same physical KCN must collapse into exactly 1 resolved row, not 4")
        assert_equal(resolved[0]["raw_address"], short_addr, "stored raw_address must be the representative original text, never the stripped geocode-query core")
        assert_equal(resolved[0]["coordinate_accuracy"], "exact_candidate", "the cleaned query must actually resolve successfully (sanity: fake geocoder was reached with a valid query)")
        assert_equal(
            resolved[0]["matched_recruitment_regions"], ["TP.HCM", "Nhà Bè", "Bình Chánh", "Quận 7", "Long An", "Cần Giuộc"],
            "the single row must carry both distinct recruitment-region prefixes AND every distinct trailing district label "
            "that got stripped from the 4 members' original text (2026-09-07 fix, first-seen order per member) — not just "
            "the coarse TP.HCM/Long An prefixes",
        )
    finally:
        geocode._geocode_query_raw = original


def test_resolve_work_locations_merged_label_variants_store_core_without_other_region_tail() -> None:
    """2026-11-30 Foster Electric 운영 입력(vieclam24h): 같은 VSIP Bắc Ninh 주소가 모집지역 라벨마다 한 줄씩(Bắc Ninh/Hà Nội/Lạng Sơn 등) 나열되고 줄마다 그 라벨의
    "읍·면·동 (구·군, 옛 성 cũ)" 꼬리가 붙는다. 합쳐진 한 곳의 raw_address에 다른 성 꼬리("Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)")가 남으면 서버의
    원래 성 판정이 Bắc Ninh 주소를 Lạng Sơn으로 읽어 성 밖으로 떨어진다 → 꼬리를 뗀 같은 원문 앞부분이 저장돼야 한다. 줄 하나뿐인 주소의 동 이름은 그대로."""
    original = geocode._geocode_query_raw
    geocode._geocode_query_raw = lambda *a, **k: {"status": "no_results", "lat": None, "lng": None, "top": None}
    try:
        core = "Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh"
        tails = ["Xã Bắc Lũng (Huyện Lục Nam, Bắc Giang cũ)", "Phường Cầu Giấy (Quận Cầu Giấy, Hà Nội cũ)", "Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)"]
        candidates = [{"text": f"{core}, {t}", "region_prefix": r} for t, r in zip(tails, ["Bắc Ninh", "Hà Nội", "Lạng Sơn"])]
        # #1389 C: 꼬리는 서버 주소 읽기 한 곳(src/lib/addressReader.readSiteAddresses)이 뗀다 — 판독 자체는 src/lib/addressReader.test.ts·api/auto-location-runtime.test.ts가 보고,
        # 여기서는 수집기가 멤버 줄을 모두 보내고 읽은 주소를 쓰는지만 본다(네트워크 없음).
        sent: list = []
        ingest_gateway.READ_SITE_ADDRESSES = lambda texts: (sent.append(list(texts)), [core] * len(texts))[1]
        resolved, transient = resolve_work_locations(candidates)
        assert_equal(len(resolved), 1, "three label variants of one address are one work location")
        assert_equal(resolved[0]["raw_address"], core, "merged row uses the server-read address, not one region's tail")
        assert_equal(transient, False, "read succeeded")
        assert_equal(sent, [[c["text"] for c in candidates]], "all member lines (original text) go to the server reader")
        single, _ = resolve_work_locations([{"text": "45 Trần Mai Ninh, Phường Tân Bình (Quận Tân Bình, Hà Nội cũ)", "region_prefix": "Hà Nội"}])
        assert_equal(single[0]["raw_address"], "45 Trần Mai Ninh, Phường Tân Bình (Quận Tân Bình, Hà Nội cũ)", "a single address keeps its real old-district name")
        # 서버에 닿지 못하면 원문 그대로 두고 이번 판정을 불완전으로(다시 수집은 기존 근무지 줄 유지 — 정상 공고 핀을 잃지 않음)
        ingest_gateway.READ_SITE_ADDRESSES = lambda texts: None
        down, transient = resolve_work_locations(candidates)
        assert_equal((down[0]["raw_address"].endswith("cũ)"), transient), (True, True), "unreachable reader keeps the original and marks the run incomplete")
    finally:
        geocode._geocode_query_raw = original
        ingest_gateway.READ_SITE_ADDRESSES = _read_site_default



def test_resolve_work_locations_keeps_distinct_region_only_districts_as_separate_rows() -> None:
    """엔드투엔드 회귀(job_id=4500) — region_only 후보가 서로 다른 구·군이면
    resolve_work_locations()가 병합하지 않고 각각 별도 행으로 보존해야
    한다. region_only는 애초에 지오코딩을 시도하지 않으므로(구체적 장소
    신호가 없어 조회 자체를 생략) 이 테스트는 geocoder를 mock할 필요가
    없다."""
    candidates = [
        {"text": "toàn khu vực, Tân Phú", "region_prefix": "TP.HCM"},
        {"text": "Toàn khu vực, Quận 11", "region_prefix": "TP.HCM"},
    ]
    resolved, had_transient_failure = resolve_work_locations(candidates)
    assert_false(had_transient_failure, "region_only candidates never reach the geocoder, so no transient failures are possible")
    assert_equal(len(resolved), 2, "서로 다른 구를 가리키는 region_only 후보 2개는 반드시 2개 행으로 저장돼야 함(병합 금지)")
    raw_addresses = {r["raw_address"] for r in resolved}
    assert_equal(raw_addresses, {"toàn khu vực, Tân Phú", "Toàn khu vực, Quận 11"}, "두 원문 주소가 모두 그대로 보존돼야 함")


def test_resolve_work_locations_keeps_distinct_chain_stores_as_separate_rows() -> None:
    """엔드투엔드 회귀(job_id=4596, GS25 편의점 체인) — 같은 브랜드명이라도
    서로 다른 구를 가리키는 후보는 resolve_work_locations()가 병합하지
    않고 각각 별도 행으로 저장해야 한다(수정 전에는 'GS25'의 숫자 '25'가
    번지수로 오인돼 1개 행으로 뭉개졌었다)."""
    original = geocode._geocode_query_raw
    try:
        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            return {"status": "no_results", "lat": None, "lng": None, "top": None}

        geocode._geocode_query_raw = _fake

        candidates = [
            {"text": "Các cửa hàng GS25, Quận 1", "region_prefix": "TP.HCM"},
            {"text": "Các cửa hàng GS25, Quận 7", "region_prefix": "TP.HCM"},
        ]
        resolved, had_transient_failure = resolve_work_locations(candidates)
        assert_false(had_transient_failure, "no transient failures expected in this fixture")
        assert_equal(len(resolved), 2, "서로 다른 구의 GS25 매장은 2개 행으로 각각 저장돼야 함(하나로 병합되면 안 됨)")
        raw_addresses = {r["raw_address"] for r in resolved}
        assert_equal(raw_addresses, {"Các cửa hàng GS25, Quận 1", "Các cửa hàng GS25, Quận 7"}, "두 매장 원문 주소가 모두 보존돼야 함")
    finally:
        geocode._geocode_query_raw = original


def test_resolve_work_locations_geocodes_single_candidate_unstripped() -> None:
    """중복(그룹 멤버 2개 이상)이 없는 단일 후보는 core 정리를 거치지 않고
    원문 그대로 geocode한다 — 불필요하게 행정구역 상세 정보(구/시)를 잃지
    않기 위함(사용자 지시: "최단 core는 중복 그룹 키와 검색어 정리에만
    사용" — 중복이 없으면 애초에 정리할 이유도 없다)."""
    original = geocode._geocode_query_raw
    try:
        addr = "45 Trần Mai Ninh, Tân Bình, TP.HCM"

        def _fake(query_text_for_cache, query, bias_province=None, bbox_rect=None):
            assert_true("tan binh" in ascii_key(query), "single (non-duplicate) candidate must be geocoded with its full original text, unstripped")
            return {"status": "no_results", "lat": None, "lng": None, "top": None}

        geocode._geocode_query_raw = _fake
        resolved, _ = resolve_work_locations([{"text": addr, "region_prefix": "TP.HCM"}])
        assert_equal(len(resolved), 1, "single real address still gets a row")
    finally:
        geocode._geocode_query_raw = original


def test_work_location_rpc_rows_includes_matched_recruitment_regions() -> None:
    """_work_location_rpc_rows()가 matched_recruitment_regions를 RPC
    payload에 그대로 전달하는지 확인 — draft migration 0018이 실행되기
    전까지는 현재 RPC가 이 키를 조용히 무시하지만(하위 호환), payload
    자체는 항상 포함해야 migration 실행 즉시 저장되기 시작한다."""
    from crawl_topcv import _work_location_rpc_rows

    loc = {
        "raw_address": "Khu Công nghiệp Hiệp Phước, xã Hiệp Phước, Nhà Bè",
        "normalized_address": "khu cong nghiep hiep phuoc...",
        "lat": 10.7227835, "lng": 106.703405, "geocode_status": "success",
        "geocode_source": "geoapify", "address_accuracy": "exact_text",
        "coordinate_accuracy": "ward", "address_evidence": "...", "source_verified": False,
        "matched_recruitment_regions": ["TP.HCM", "Long An"],
    }
    rows = _work_location_rpc_rows([loc])
    assert_equal(rows[0]["matched_recruitment_regions"], ["TP.HCM", "Long An"], "matched_recruitment_regions must pass through to the RPC payload unchanged")

    loc_no_regions = {**loc, "matched_recruitment_regions": []}
    rows2 = _work_location_rpc_rows([loc_no_regions])
    assert_equal(rows2[0]["matched_recruitment_regions"], [], "missing/empty matched_recruitment_regions must default to an empty list, never null/KeyError")


def test_compute_job_recruitment_regions_survives_zero_work_location_rows() -> None:
    """사용자 지시(2026-09-04, "recruitment_regions 저장 위치 확인"): "공고
    전체 모집지역은 근무지 행이 0건이어도 보존되어야 함." split_work_
    locations()의 원본 후보 전체(region_prefix가 있는 모든 candidate) 기준
    이라, 그 중 하나도 'exact' 주소로 분류되지 않아 job_work_locations 행이
    0건인 경우에도 지역 라벨 자체는 그대로 남는다."""
    from crawl_topcv import _compute_job_recruitment_regions

    # 전부 region_only(번지/시설명 등 구체 신호 없음)라 resolve_work_locations()
    # 에서는 전원 걸러져 행이 0건이 되는 상황을 흉내낸다 — 그래도 원본
    # candidate 목록 자체에는 region_prefix가 살아있다.
    work_locations = [
        {"text": "Bắc Ninh", "region_prefix": "Bắc Ninh"},
        {"text": "Bình Dương", "region_prefix": "Bình Dương"},
        {"text": "Long An", "region_prefix": "Long An"},
        {"text": "Đà Nẵng", "region_prefix": "Đà Nẵng"},
    ]
    for wl in work_locations:
        assert_equal(classify_work_location_candidate(wl["text"]), "region_only", "sanity: bare province names never classify as 'exact' -> 0 job_work_locations rows")

    regions = _compute_job_recruitment_regions(work_locations)
    assert_equal(regions, ["Bắc Ninh", "Bình Dương", "Long An", "Đà Nẵng"], "job-level recruitment_regions must survive even when every candidate is dropped before any job_work_locations row is created")

    assert_equal(_compute_job_recruitment_regions([]), [], "no candidates at all -> empty list, never an error")
    assert_equal(
        _compute_job_recruitment_regions([{"text": "x", "region_prefix": "TP.HCM"}, {"text": "y", "region_prefix": "TP.HCM"}]),
        ["TP.HCM"],
        "duplicate region_prefix values across candidates must be deduped",
    )


def test_write_guard_blocks_unconfirmed_writes() -> None:
    # 회귀 테스트 — 2026-09-04, --dry-run-urls를 검증하다가 --process-url을
    # 실수로 호출해 운영 DB에 공고 1건이 실제로 저장된 사고(id=4370, 사용자
    # 승인 후 롤백 완료)의 재발 방지. 저장 함수(upsert_job_record)는 enable_writes() 컨텍스트 밖에서 호출되면
    # 반드시 예외로 실패해야 한다 — 조용히 저장되면 안 된다.
    assert_false(crawl_topcv._WRITE_ENABLED, "쓰기 플래그는 기본적으로 꺼져 있어야 한다")

    failed_job = {"_pipeline_failed": True, "_failure_stage": "x", "_failure_reason": "x"}
    try:
        crawl_topcv.upsert_job_record(failed_job, {}, {})
        raise AssertionError("upsert_job_record가 enable_writes() 밖에서 예외 없이 실행됨")
    except crawl_topcv.WriteNotEnabledError:
        pass

    # enable_writes() 안에서는 정상 동작 — _pipeline_failed 조기 반환 경로만
    # 확인한다(이 경로는 실제 supabase 호출을 하지 않으므로 네트워크 없이
    # 안전하게 테스트 가능).
    with crawl_topcv.enable_writes():
        result = crawl_topcv.upsert_job_record(failed_job, {}, {})
        assert_equal(result["action"], "failed_new_skipped", "enable_writes() 안에서는 정상 동작해야 한다")

    assert_false(crawl_topcv._WRITE_ENABLED, "enable_writes() 블록을 벗어나면 다시 비활성화돼야 한다")


def main() -> int:
    tests = [
        test_seen_hrefs_state_file_skips_recent_and_expires_old,
        test_region_text_matches,
        test_region_alias_2025_merger_binh_duong_to_ho_chi_minh,
        test_region_match_recognizes_known_sub_city,
        test_region_match_avoids_cross_segment_substring_false_positive,
        test_normalize_address_for_query,
        test_extract_place_name,
        test_build_query_variants,
        test_place_name_matches,
        test_source_coordinate_matches_location,
        test_resolve_coordinate_accuracy_tiers_with_mocked_geocoder,
        test_resolve_coordinate_accuracy_is_deterministic_given_fixed_fixture,
        test_resolve_coordinate_accuracy_distinguishes_transient_api_error_from_confirmed_no_results,
        test_largest_cluster_within_km,
        test_bbox_for_province,
        test_haversine_and_duplicate_detection,
        test_resolve_work_locations_no_api_key_is_not_a_transient_failure,
        test_resolve_work_locations_preserves_region_only_candidates_as_rows,
        test_gate_publishes_partially_verified_mixed_tiers,
        test_gate_publishes_regardless_of_coordinate_verification_tier,
        test_transient_geocode_failure_never_republishes_or_corrupts_existing_verified_job,
        test_new_job_transient_geocode_failure_still_saves_work_locations,
        test_reprocessed_existing_job_with_zero_work_locations_still_saves_on_transient_failure,
        test_reprocessed_existing_job_with_existing_work_locations_still_protected_on_transient_failure,
        test_admin_hidden_row_never_republished_by_normal_recrawl,
        test_admin_hidden_survives_load_existing_lookup_maps_and_blocks_active_update,
        test_job_recruitment_regions_reaches_insert_payload_after_migration_0018,
        test_coordinate_accuracy_never_leaks_exact_candidate_to_db,
        test_strip_recruitment_region_suffix_kcn_real_case,
        test_group_candidates_by_core_location_kcn_facility_dedup,
        test_group_candidates_by_core_location_plain_address_region_suffix,
        test_group_candidates_merges_when_region_tag_contains_thanh_pho,
        test_group_candidates_by_core_location_does_not_merge_different_places,
        test_segment_has_specific_place_signal_ignores_digits_inside_brand_names,
        test_strip_recruitment_region_suffix_never_collapses_pure_region_only_text_to_shared_filler,
        test_group_candidates_by_core_location_does_not_merge_different_region_only_districts,
        test_group_candidates_by_core_location_does_not_merge_chain_brand_different_districts,
        test_group_candidates_by_core_location_still_merges_real_repeated_physical_address,
        test_select_group_representative_prefers_specificity_over_shortest_string,
        test_select_sample_window_offset_10_covers_different_candidates_than_offset_0,
        test_filter_new_only_candidates_skips_existing_and_stops_exactly_at_target,
        test_filter_new_only_candidates_returns_fewer_than_limit_when_not_enough_new,
        test_filter_new_only_candidates_all_existing_returns_empty,
        test_resolve_work_locations_dedupes_repeated_core_address_and_collects_matched_recruitment_regions,
        test_resolve_work_locations_merged_label_variants_store_core_without_other_region_tail,
        test_resolve_work_locations_keeps_distinct_region_only_districts_as_separate_rows,
        test_resolve_work_locations_keeps_distinct_chain_stores_as_separate_rows,
        test_resolve_work_locations_geocodes_single_candidate_unstripped,
        test_work_location_rpc_rows_includes_matched_recruitment_regions,
        test_compute_job_recruitment_regions_survives_zero_work_location_rows,
        test_write_guard_blocks_unconfirmed_writes,
    ]
    for test in tests:
        test()
        print(f"✅ {test.__name__}")
    print(f"\n결과: {len(tests)}/{len(tests)} address pipeline integration tests passed")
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
