"""
vieclam24h.vn 채용공고 크롤러
- 카테고리 페이지에서 실제 공고 수집
- 실행: python3 crawl_topcv.py
"""

import argparse
import asyncio
import json
import os
import re
import urllib.parse
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv
from playwright.async_api import async_playwright
try:
    from playwright_stealth import stealth_async
except ImportError:
    async def stealth_async(page): pass

load_dotenv(Path(__file__).parent / ".env")

from classifier import classify, classify_subcategory, map_to_new_taxonomy
from geocode import resolve_coordinate_accuracy, source_coordinate_matches_location
from job_quality import (
    CRAWLER_VERSION,
    _NUMBERED_ADMIN_UNIT_RE,
    ascii_key,
    canonical_job_key,
    classify_work_location_candidate,
    compute_job_updates,
    detect_explicit_urgent_hiring,
    MARK_CONTACT_BOX,
    extract_phones,
    extract_salary_from_text,
    gate_auto_publish,
    guess_province_from_text,
    guess_work_location_provinces,
    has_application_path,
    normalize_location,
    normalize_salary,
    normalize_whitespace,
    split_work_locations,
    validate_job_payload,
)
from job_posting_policy import crawler_policy_errors
from source_fields import JOB_ERRORS, REJECTIONS, rule_code, source_fields
import intake_send  # noqa: E402 — 받는 곳으로 전환한 수집원의 새 공고 넘기기(#1503 7단계)
import ingest_gateway  # noqa: E402 — 서버 주소 읽기(READ_SITE_ADDRESSES)는 시험이 바꿔 넣는다
from ingest_gateway import refresh_job, retry_held_once, hold_job, REVIEW_STATUS, SITE_ORIGINS, canonical_source_url, existing_branch_key, match_existing_row  # noqa: F401 — 같은 공고 판정은 등록 입구 한 곳
from pin_guard import _key as _address_key, location_identity, location_text_decision, other_stores
from job_criteria import core_hold_reason, deadline_passed, today_vn
from supabase import create_client
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
supabase = create_client(SUPABASE_URL, SUPABASE_KEY) if SUPABASE_URL and SUPABASE_KEY else None
print(f"  Supabase: {'연결됨' if supabase else '없음 (URL/KEY 확인 필요)'}")

TARGET_COUNT = int(os.getenv("CRAWLER_TARGET_COUNT", "500"))


# ══════════════════════════════════════════════════════════════════════════
# 쓰기 안전장치 — 2026-09-04, --dry-run-urls 검증 중 --process-url을 잘못
# 호출해 운영 DB에 실수로 공고 1건이 저장된 사고(사용자 승인 후 롤백 완료)
# 재발 방지용 구조적 가드. local_jobs/job_work_locations에 실제로 쓰는
# 지점(upsert_job_record)은 이 플래그가
# 켜져 있을 때만 동작한다. --dry-run-urls/process_urls_dry_run()은 이 플래그를
# 절대 켜지 않으므로, 나중에 실수로 저장 함수 호출이 그 경로에 섞여 들어가도
# 조용히 저장되는 대신 즉시 예외로 실패한다.
# ══════════════════════════════════════════════════════════════════════════
_WRITE_ENABLED = False


class WriteNotEnabledError(RuntimeError):
    """저장 함수(upsert_job_record)가
    enable_writes() 컨텍스트 밖에서 호출됐다 — DB에 아무것도 쓰지 않고
    즉시 실패한다."""


def _require_write_enabled() -> None:
    if not _WRITE_ENABLED:
        raise WriteNotEnabledError(
            "DB 쓰기가 비활성화된 상태에서 저장 함수가 호출됐다 — "
            "정상적인 크롤/재처리 경로는 반드시 enable_writes() 컨텍스트 "
            "안에서만 저장 함수를 호출해야 한다(--dry-run-urls는 이 컨텍스트에 "
            "절대 들어가지 않는다)."
        )


@contextmanager
def enable_writes():
    """실제 DB 쓰기가 필요한 경로(save_to_supabase — 정상 크롤,
    --save-details with --confirm-write)만 이 컨텍스트 안에서
    저장 함수를 호출한다. 블록을 벗어나면 다시 비활성화된다."""
    global _WRITE_ENABLED
    _WRITE_ENABLED = True
    try:
        yield
    finally:
        _WRITE_ENABLED = False
TODAY = today_vn()  # 1-B(F2): 서버 시간대가 아니라 베트남 날짜(화면·DB와 같은 기준)


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    from math import atan2, cos, radians, sin, sqrt
    r = 6371.0
    d_lat, d_lng = radians(lat2 - lat1), radians(lng2 - lng1)
    a = sin(d_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lng / 2) ** 2
    return r * 2 * atan2(sqrt(a), sqrt(1 - a))


def _address_core(normalized_address: str) -> str:
    """The address text minus its trailing comma-segment (typically a
    district/ward label) — used ONLY to decide "is this the same place as
    that other candidate", never for what gets geocoded or stored."""
    parts = normalized_address.rsplit(",", 1)
    return parts[0].strip() if len(parts) > 1 else normalized_address.strip()


def _is_duplicate_location(a: dict, b: dict) -> bool:
    """Two resolved rows count as the same real place only when BOTH signals
    agree: their coordinates are within ~100m AND their address text shares
    the same core (identical, or identical once the trailing district label
    is dropped). Coordinate-only matching was tried first and rejected — two
    genuinely different, imprecisely-specified addresses can independently
    geocode to the same district/ward centroid (Geoapify's fallback behavior
    for low-detail queries), and merging those would silently drop a real,
    distinct workplace instead of just de-duplicating a repeated one."""
    if _haversine_km(a["lat"], a["lng"], b["lat"], b["lng"]) > 0.1:
        return False
    if a["normalized_address"] == b["normalized_address"]:
        return True
    core_a, core_b = _address_core(a["normalized_address"]), _address_core(b["normalized_address"])
    return bool(core_a) and core_a == core_b


# 2026-09-07 사용자 지시로 신설 — _segment_has_specific_place_signal()이
# "이 세그먼트가 실제 물리적 장소를 식별하는가"(그룹핑 병합 판정 전용)를
# 볼 때, job_quality.classify_work_location_candidate()가 쓰는 공유
# _SPECIFIC_PLACE_SIGNAL_RE를 그대로 재사용하면 실측 두 가지 결함이 있었다:
#   (1) 그 regex의 bare \d(숫자 아무 데나)가 "GS25"/"K7"처럼 브랜드명에
#       박힌 숫자에도 걸려, 실제로는 서로 다른 매장(Quận 1/Quận 7/...)인데도
#       "Các cửa hàng GS25"가 하나의 물리적 장소인 것처럼 오판됐다(실측
#       job_id=4596 — GS25 편의점 5개 지점이 1개 행으로 잘못 병합됨).
#   (2) (아래 _strip_recruitment_region_suffix의 while 루프 자체 결함) 세그먼트가
#       1개 남으면 신호 여부와 무관하게 멈추다 보니, 그 마지막 세그먼트조차
#       신호가 전혀 없으면(예: "toàn khu vực"만 남음) 그 범용 필러 문구
#       자체가 core가 되어, 완전히 다른 구·군을 가리키는 서로 다른 candidate가
#       우연히 같은 core로 수렴해 병합됐다(실측 job_id=4500 — "toàn khu vực,
#       Tân Phú"/"Toàn khu vực, Quận 11"이 하나로 뭉개짐, 82건 중 51건의
#       근무지가 이 패턴으로 소실 — 2026-09-07 완전성 스캔으로 확인).
# 이 두 결함은 job_quality.py의 공유 regex 자체를 바꾸지 않고(그건
# address_accuracy 분류 등 훨씬 넓은 범위에 쓰여 손대면 회귀 위험이 큼) 이
# 파일의 병합 판정 전용 신호를 별도로 엄격하게 정의해 해결한다 — "물리적
# 장소를 실제로 식별하는 강한 신호"만 인정한다: 글자에 안 붙은 독립 숫자
# 토큰(진짜 번지수, 예: "212 Hoàng Hoa Thám"/"26/26") 또는 "Số N" 표기,
# KCN/CCN/공단, 도로/골목류 단어, 이름 있는 건물 유형, Lô, 신도시. "cửa
# hàng/nhà máy/siêu thị + 브랜드명" 같은 일반 시설어+이름 패턴(job_quality의
# _GENERIC_FACILITY_WORD_WITH_NAME_RE)은 의도적으로 제외한다 — 체인·
# 프랜차이즈는 지점이 여러 곳일 수 있어 "이 후보들이 전부 같은 물리적
# 장소"라는 증거로 쓰기엔 약하다(classify_work_location_candidate()가 이
# 패턴을 'exact_text'로 분류하는 것 자체는 그대로 — 표시/지오코딩 대상
# 여부와 "여러 후보를 하나로 합쳐도 되는가"는 서로 다른 질문이다).
_MERGE_HOUSE_NUMBER_RE = re.compile(
    r"(?:^|[\s,])\d{1,4}[A-Za-z]?(?:/\d+[A-Za-z]?)*(?=[\s,]|$)"
    r"|\bsố\s*\d",
    re.IGNORECASE,
)
_MERGE_STRONG_PLACE_SIGNAL_RE = re.compile(
    r"\bkcn\b|\bccn\b|\bkhu công nghiệp\b|\bcụm công nghiệp\b|\bcụm\s+cn\b"
    r"|\bđường\b|(?<!thành )\bphố\b|\bngõ\b|\bhẻm\b|\bngách\b"
    r"|\btòa nhà\b|\bplaza\b|\btower\b|\bbuilding\b|\bcao ốc\b"
    r"|\blô\b|\bkhu đô thị\b|\bkđt\b",
    re.IGNORECASE,
)


def _segment_has_specific_place_signal(segment: str) -> bool:
    """comma-segment 하나가 (Quận/Phường + 숫자 같은 행정단위 번호 표기는
    먼저 제외하고) 그룹핑 병합을 정당화할 만큼 "실제 물리적 장소를 식별하는
    강한" 신호를 담고 있는지 — 위 _MERGE_HOUSE_NUMBER_RE/_MERGE_STRONG_
    PLACE_SIGNAL_RE 설명 참고. job_quality.classify_work_location_candidate()
    가 address_accuracy(표시/지오코딩 대상 여부) 판정에 쓰는 더 관대한
    신호와는 의도적으로 다르다."""
    stripped = _NUMBERED_ADMIN_UNIT_RE.sub("", segment)
    return bool(_MERGE_HOUSE_NUMBER_RE.search(stripped) or _MERGE_STRONG_PLACE_SIGNAL_RE.search(stripped))


def _strip_recruitment_region_suffix(text: str) -> str:
    """뒤에서부터 특정 장소 신호가 없는 comma-segment(순수 행정구역 명칭으로
    추정 — "알려진 모집지역 접미사" 후보)를 반복 제거한 core를 반환한다.
    번지·도로·Lô·건물·공장 등 실제 신호가 있는 segment를 만나면 즉시
    멈춘다 — 같은 KCN 안의 서로 다른 lot/도로/공장을 서로 다른 core로 만드는
    핵심 안전장치(2026-09-04 사용자 지시: "같은 KCN 안의 서로 다른 lot·도로·
    공장까지 잘못 병합하지 않는 테스트 추가").

    2026-09-07 사용자 지시로 추가된 안전장치: 후보 전체(모든 segment)에
    강한 물리적 장소 신호가 하나도 없으면, 꼬리를 지우지 않고 원문 전체를
    그대로 반환한다. 신호가 전혀 없는 상태에서 "세그먼트 1개 남으면 멈춤"
    규칙만 믿으면, 그 마지막 하나 남은 세그먼트가 실제로는 아무 신호도 없는
    범용 필러 문구(예: "toàn khu vực")일 수 있고, 이걸 core로 써버리면 서로
    다른 구·군을 가리키는 완전히 다른 candidate들이 그 필러 문구 하나로
    잘못 수렴해 병합된다(실측 job_id=4500). 신호가 전혀 없는 candidate는
    애초에 "하나의 물리적 장소"라고 판단할 근거 자체가 없으므로, 원문
    전체를 core로 남겨 트레일링 구·군이 다르면 core도 달라지게(=병합되지
    않게) 한다.

    오직 두 용도로만 쓴다:
    1. 근무구역 그룹핑 키 비교(_group_candidates_by_core_location) — 저장할
       raw_address 자체는 절대 이 함수를 거치지 않는다(항상 원문 그대로,
       _select_group_representative 참고).
    2. 병합된 그룹(멤버 2개 이상)의 geocode 검색어 정리 — 단일 후보(중복
       없음)는 이 함수를 거치지 않고 원문 그대로 geocode한다(불필요하게
       행정구역 상세 정보를 잃지 않기 위함, resolve_work_locations 참고)."""
    segs = [s.strip() for s in str(text or "").split(",") if s.strip()]
    original_segs = list(segs)
    while len(segs) > 1 and not _segment_has_specific_place_signal(segs[-1]):
        segs.pop()
    if not any(_segment_has_specific_place_signal(s) for s in segs):
        return ", ".join(original_segs)
    return ", ".join(segs)


def _specificity_score(text: str) -> int:
    """저장할 raw_address 대표값 선정 기준(2026-09-04 사용자 지시: "번지·
    도로·lot·건물·공장 정보가 가장 구체적인 원문 후보를 선택") — 실제 특정
    장소 신호가 있는 comma-segment 개수를 센다. 최단 문자열 여부와는 무관한
    별개 기준이다 — 같은 그룹에 속한 후보들은 정의상(그룹핑 기준 자체가
    "신호 없는 꼬리만 다름") 이 점수가 항상 동일한 경우가 대부분이며, 그때는
    _select_group_representative의 보조 기준(최단 원문)이 실제로 결정한다."""
    segs = [s.strip() for s in str(text or "").split(",") if s.strip()]
    return sum(1 for s in segs if _segment_has_specific_place_signal(s))


def _select_group_representative(members: list[dict]) -> dict:
    """그룹에 속한 후보 중 실제로 저장할 raw_address/normalized_address로
    쓸 원문 후보를 고른다. 2026-09-04 사용자 지시: "가장 짧은 문자열을
    상세주소 대표값으로 사용하지 않음 — 저장할 raw_address는 번지·도로·
    lot·건물·공장 정보가 가장 구체적인 원문 후보를 선택." 1순위 =
    _specificity_score 최댓값(실제 상세 정보가 가장 많은 후보). 동점일
    때만(같은 그룹의 후보는 정의상 신호 있는 부분이 서로 같으므로 흔함)
    가장 짧은 원문을 보조 기준으로 쓴다 — 대표값 선정의 주 기준이 아니라
    순수 동점 처리용이다."""
    return max(members, key=lambda m: (_specificity_score(m["text"]), -len(m["text"])))


def _group_candidates_by_core_location(candidates: list[dict]) -> list[dict]:
    """2026-09-04 사용자 지시(반복주소 수정): 같은 물리적 근무지가 모집지역
    접미사만 다르게 붙어 'Địa điểm làm việc' 섹션에 여러 번 나열되는 경우
    (실측: KCN Hiệp Phước 공고 — "...Thành phố Hồ Chí Minh, Bình Chánh" /
    "...Quận 7" / "...Cần Giuộc" 3개 변형이 전부 같은 산업단지), 이를 geocode
    이전에 먼저 하나의 근무구역으로 묶는다 — 각각 따로 geocode하면 접미사
    텍스트 때문에 Geoapify 쿼리 결과가 서로 다른 곳으로 갈라진다(실측: 최대
    ~15km 차이, 전부 'ward' 등급/'success' 상태로 나와 겉보기엔 정상처럼
    보였음 — 2026-09-04, "+N 모집지역" 실제 공고 24건 조사 중 발견).

    묶는 기준: 두 후보의 core(_strip_recruitment_region_suffix — "알려진
    모집지역 접미사"만 제거한 나머지)가 완전히 같을 때만 같은 근무구역으로
    묶는다. 같은 거리 이름만으로는 절대 묶지 않는다 — 번지가 다르거나
    (_specific_place_signal이 있는 segment) Lô/도로/공장이 다르면 core
    자체가 달라져 병합되지 않는다.

    반환: [{'core': str, 'members': [candidate_dict,...]}] — 순서는 최초
    등장 순서를 유지한다. 저장/geocode에 실제로 쓸 대표 후보는 여기서
    고르지 않는다 — 호출부가 _select_group_representative()로 별도 선정."""
    groups: list[dict] = []
    for cand in candidates:
        core = ascii_key(_strip_recruitment_region_suffix(cand["text"]))
        placed_group = next((g for g in groups if g["core"] == core), None)
        if placed_group is None:
            groups.append({"core": core, "members": [cand]})
            continue
        placed_group["members"].append(cand)
    return groups


def _trailing_district_label(text: str) -> str | None:
    """2026-09-07 사용자 지시 — 병합된 그룹에서 이 멤버만의 구분 라벨(핵심
    core를 뺀 나머지 중 마지막 segment, 보통 실제 구·군 이름)을 반환한다.
    _strip_recruitment_region_suffix()가 잘라낸 꼬리 전체를 그대로 이어
    붙이면(예: "xã Hiệp Phước, huyện Nhà Bè, Thành phồ Hồ Chí Minh, Bình
    Chánh") 프런트의 "Tuyển tại: ..." 문구가 지나치게 장황해지므로, 사람이
    바로 알아볼 수 있는 마지막 admin-unit 하나만 뽑는다. core와 원문이
    같으면(신호가 있어 잘라낼 꼬리가 없거나, 애초에 신호가 전혀 없어 원문
    전체가 그대로 core가 된 경우) None을 반환한다 — 이 두 경우 모두 "잘려
    나가서 보존해야 할 라벨"이 없다는 뜻이다."""
    core = _strip_recruitment_region_suffix(text)
    text_segs = [s.strip() for s in str(text or "").split(",") if s.strip()]
    core_segs = [s.strip() for s in str(core or "").split(",") if s.strip()]
    trailing_segs = text_segs[len(core_segs):]
    return trailing_segs[-1] if trailing_segs else None


def resolve_work_locations(
    candidates_with_region: list[dict],
    employer_coordinate: dict | None = None,
) -> tuple[list[dict], bool]:
    """Standard address pipeline, stage 4-7 (classify -> multi-candidate
    geocode cascade -> coordinate-accuracy scoring -> source-coordinate
    verification), applied identically for every job — never branched on
    job id or company.

    candidates_with_region: split_work_locations(..., with_region=True) output
    — each candidate carries the province/city label vieclam24h prefixed it
    with (e.g. "Bình Dương"), used by geocode.resolve_coordinate_accuracy()
    to validate the geocoder didn't quietly resolve it to a different
    province, and to bias the query toward the right area.

    employer_coordinate: {'lat': float, 'lng': float, 'contact_address': str}
    | None — vieclam24h가 원문으로 제공하는 고용주 연락처 좌표(있으면). 2026-
    09-04 30건 원문 구조 조사로 확인: 이 사이트는 JSON-LD/지도 iframe·링크/
    data-lat 속성/XHR 응답 어디에도 "이 공고의 근무지" 좌표를 두지 않고,
    __NEXT_DATA__의 employer_info에만 고용주 연락처 좌표가 있다(30건 중
    6.7%만 값 존재). 이 좌표는 공고별 근무지가 아니라 고용주 연락처
    주소이므로, geocode.source_coordinate_matches_location()으로 이
    contact_address와 각 근무지 텍스트가 실제로 같은 곳을 가리키는지 확인한
    경우에만 그 근무지의 좌표로 채택한다(source_verified=True) — 일치하지
    않으면 이 좌표를 절대 그 근무지에 갖다 붙이지 않는다(예: Aeon Delight
    공고처럼 근무지가 회사 연락처 주소와 무관한 여러 매장인 경우).

    address_accuracy (is the raw TEXT a genuine, specific address) and
    coordinate_accuracy (can a map pin be trusted for it) are deliberately
    independent — see geocode.py's module docstring for why a single-query
    confidence gate was tried first and rejected (it published only 2/10 on
    real addresses that all had genuine, displayable text).

    2026-09-05 사용자 지시로 정책 전환: 'undetermined'(장소 언급 자체가
    아닌 텍스트)만 계속 버린다 — 'region_only'(성·시/구·군·동만 있는 실제
    지역명)도 이제 행으로 보존된다(address_accuracy='region_only',
    coordinate_accuracy='unresolved', lat/lng=None, geocode_status='pending'
    — 구체적 장소가 없어 Geoapify 조회 자체를 시도하지 않는다). 'exact'
    (address_accuracy='exact_text')로 분류된 candidate만 기존처럼 전체
    geocode cascade를 거친다 — 그 결과 coordinate_accuracy가 무엇이든
    (exact_candidate'/'ward'/'region'/'unresolved') 행은 그대로 유지된다
    ('exact_candidate'/'ward'는 실제 lat/lng을 가지고, 'region'/'unresolved'
    는 source-verified가 아닌 한 좌표 없이 원문 텍스트만 남는다).

    2026-09-04 사용자 지시(2차, "Geoapify 단일 공급자의 쿼리 자기수렴만으로는
    실제 사업장 정확도를 보장할 수 없다"): coordinate_accuracy=='exact_
    candidate'는 더 이상 그 자체로 신뢰된 좌표가 아니다 — 각 행의
    source_verified 필드만이 실제 C1 승격 근거다(job_quality.
    compute_all_locations_c1_verified() 참고). source_verified=True인
    행은 lat/lng을 Geoapify 결과 대신 검증된 employer_coordinate로 덮어써
    지도에 표시한다(사이트 자체 데이터가 Geoapify 추정보다 더 권위 있는
    출처이므로).

    2026-09-04 사용자 지시(반복주소 수정): geocode 이전에 먼저
    _group_candidates_by_core_location()으로 같은 물리적 근무지(모집지역
    접미사만 다른 동일 주소 — core 비교)를 하나로 묶는다. 저장할 raw_address는
    그룹 내에서 _select_group_representative()로 고른, 번지·도로·Lô·건물·
    공장 정보가 가장 구체적인 원문(최단 문자열이 아님 — 동점일 때만 보조
    기준). 그룹에 속한 서로 다른 모집지역 라벨은 좌표를 복제하지 않은 채
    반환 행의 matched_recruitment_regions 목록으로만 합친다(공고 전체
    모집지역인 local_jobs.recruitment_regions와는 별개 — build_job_record
    참고, 근무지 행이 0건이어도 보존됨).

    Returns (resolved_rows, had_transient_failure). had_transient_failure is
    True when ANY candidate's cascade hit a transient geocode API failure —
    the caller MUST treat that as "this run's result is incomplete" and must
    not use it to replace/wipe previously-stored, known-good rows.
    """
    resolved: list[dict] = []
    had_transient_failure = False
    seen_texts: set[str] = set()
    for group in _group_candidates_by_core_location(candidates_with_region):
        members = group["members"]
        representative = _select_group_representative(members)
        text = representative["text"]
        if len(members) > 1:
            # 합쳐진 그룹(같은 주소가 모집지역 라벨마다 한 줄씩): 대표 원문에 남은 라벨 꼬리 "…, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)"는 다른 모집지역의 것이라
            # 원래 성 판정(Bắc Ninh 주소에 Lạng Sơn cũ)을 틀어 버린다 — 멤버 줄을 합친 줄로 표시해 주소 읽기 한 곳(서버 addressReader.readSiteAddresses)에 보내 꼬리를 뗀다(#1389 C).
            # 모든 멤버가 같은 주소로 읽힐 때만 그 주소를 쓴다. 서버에 닿지 못하면 원문 그대로 두고 이번 판정을 불완전으로(다시 수집은 기존 줄 유지).
            read = ingest_gateway.READ_SITE_ADDRESSES([m["text"] for m in members])
            if read is None:
                had_transient_failure = True
            elif len(set(read)) == 1 and read[0]:
                text = read[0]
        region_prefix = representative.get("region_prefix")
        address_accuracy = classify_work_location_candidate(text)
        # 2026-09-05 사용자 지시(최종 제품 정책): 'undetermined'(장소 언급
        # 자체가 아닌 텍스트, 예: "abc"/"N/A")만 계속 버린다. 'region_only'
        # (성·시/구·군·동만 있는 실제 지역명)는 더 이상 버리지 않는다 —
        # 성·시·구·군만 있어도 원문 위치 행을 보존해야 하기 때문(job_
        # work_locations_address_accuracy_check가 이미 'region_only'를
        # 허용하도록 만들어져 있었다 — migration 추가 불필요). 특정
        # 지오코딩(정확한 주소 좌표 조회)은 'region_only'에는 시도하지
        # 않는다 — 조회할 구체적 장소 자체가 없고, 성·시/구·군 수준의
        # "행정 중심" 지도 표시는 프론트가 이미 가진 정적 지역 중심 좌표
        # 테이블(src/lib/jobCoords.ts의 PLACES/findRegionCenter)로 처리한다.
        if address_accuracy == "undetermined":
            continue
        text_key = text.strip().lower()
        if text_key in seen_texts:
            continue
        seen_texts.add(text_key)

        # 이 근무구역을 가리키는 모든 모집지역 라벨(중복 제거, 최초 등장 순서
        # 유지) — 사용자 지시: "복수 모집지역은 전부 표시하되 한 위치 좌표를
        # 다른 지역에 복제하지 않음". 위치별로 실제 매칭된 라벨이라
        # job_work_locations.matched_recruitment_regions로 저장한다(공고
        # 전체 모집지역 local_jobs.recruitment_regions와 의미 구분).
        #
        # 2026-09-07 사용자 지시로 추가 — 그룹이 실제로 병합됐을 때(멤버 2개
        # 이상), region_prefix(광역, 예: "Hà Nội")만으로는 병합 과정에서
        # 잘려나간 구·군 단위 라벨(예: Đống Đa/Cầu Giấy/Thanh Xuân)이 DB
        # 어디에도 남지 않는다(실측 job_id=4562/4596에서 이 소실이 실제
        # 완전성 문제로 이어짐 확인). 병합된 경우에만 각 멤버의 트레일링
        # 구·군 라벨(_trailing_district_label)도 함께 모은다 — 단일 후보
        # 그룹(병합 없음)은 기존 동작 그대로 region_prefix만 담는다.
        matched_recruitment_regions: list[str] = []
        for m in members:
            rp = m.get("region_prefix")
            if rp and rp not in matched_recruitment_regions:
                matched_recruitment_regions.append(rp)
            if len(members) > 1:
                trailing = _trailing_district_label(m["text"])
                if trailing and trailing not in matched_recruitment_regions:
                    matched_recruitment_regions.append(trailing)

        if address_accuracy == "region_only":
            row = {
                "raw_address": text,
                "normalized_address": text_key,
                "lat": None,
                "lng": None,
                "geocode_status": "pending",
                "geocode_source": None,
                "address_accuracy": "region_only",
                "coordinate_accuracy": "unresolved",
                "address_evidence": "구체적 장소 신호 없음 — 성·시/구·군·동 수준의 지역명만 확인됨, 좌표 조회 생략",
                "source_verified": False,
                "matched_recruitment_regions": matched_recruitment_regions,
            }
            resolved.append(row)
            continue

        # 병합된 그룹(후보 2개 이상)만 geocode 검색어에서 "알려진 모집지역
        # 접미사"를 제거한 core로 정리한다 — 단일 후보(중복 없음)는 원문
        # 그대로 geocode한다(불필요하게 실제 행정구역 상세 정보를 잃지 않기
        # 위함). raw_address 저장값 자체는 이 정리와 무관하게 항상 원문
        # 그대로(representative["text"]).
        geocode_query_text = _strip_recruitment_region_suffix(text) if len(members) > 1 else text
        coord = resolve_coordinate_accuracy(geocode_query_text, region_prefix)
        if coord.get("had_transient_failure"):
            had_transient_failure = True
        tier = coord["coordinate_accuracy"]
        print(f"    📍 {tier:11} {text!r} (geocode: {geocode_query_text!r}) — {coord['evidence']}")

        row_lat, row_lng = coord["lat"], coord["lng"]
        geocode_source = coord.get("geocode_source")
        source_verified = False
        if employer_coordinate and employer_coordinate.get("lat") is not None:
            if source_coordinate_matches_location(employer_coordinate.get("contact_address") or "", text):
                source_verified = True
                row_lat, row_lng = employer_coordinate["lat"], employer_coordinate["lng"]
                geocode_source = "vieclam24h_employer_contact"
                print(f"    ✅ 원문 좌표 검증 성공: {text!r} <- {employer_coordinate.get('contact_address')!r}")

        row = {
            "raw_address": text,
            "normalized_address": text_key,
            "lat": row_lat,
            "lng": row_lng,
            "geocode_status": "success" if (tier in ("exact_candidate", "ward") or source_verified) else "failed",
            "geocode_source": geocode_source,
            "address_accuracy": "exact_text",
            "coordinate_accuracy": tier,
            "address_evidence": coord.get("evidence"),
            "source_verified": source_verified,
            "matched_recruitment_regions": matched_recruitment_regions,
        }
        # 좌표가 있는 행(exact_candidate/ward/source_verified)만 좌표 기준
        # 중복 제거 대상 — region/unresolved는 좌표가 없으므로 텍스트 중복
        # (seen_texts)만으로 충분하다. 사전 그룹핑 이후에도 서로 다른
        # 그룹이 geocode 결과 우연히 같은 좌표로 수렴하면, 새 행을 추가하는
        # 대신 기존 행에 이번 그룹의 모집지역만 합친다 — 좌표를 복제하지
        # 않으면서도 모집지역 정보는 잃지 않기 위함.
        if row["lat"] is not None:
            merged_into = next(
                (e for e in resolved if e.get("lat") is not None and _is_duplicate_location(row, e)), None
            )
            if merged_into is not None:
                for rp in matched_recruitment_regions:
                    if rp not in merged_into["matched_recruitment_regions"]:
                        merged_into["matched_recruitment_regions"].append(rp)
                continue
        resolved.append(row)
    return resolved, had_transient_failure

CATEGORY_URLS = [
    # ── 박닌·박장 목록 우선(Lee 2026-11-29): 이 두 주소는 지역 목록이 아니라 전국 목록을 돌려줘서(실행 46242143810·46242156524 — 첫 5건이 TP.HCM·Hà Nội·Nghệ An 등)
    #    아래 REGION_WORDS_BY_LIST로 카드의 지역이 박닌·박장인 것만 남긴다. 합쳐진 Bắc Ninh 지역 한 곳으로 본다(vn_provinces_lookup.py).
    # 검색 기반(Lee 2026-11-29 시험): 검색창 주소(브랜드 검색과 같은 /tim-kiem-viec-lam-nhanh?q=)에 지역 이름을 넣어 박닌·박장 공고가 더 많이 나오게 한다 — 같은 카드 지역 거르기(REGION_WORDS_BY_LIST)를 거친다.
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=B%E1%BA%AFc+Ninh",
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=B%E1%BA%AFc+Giang",
    "https://vieclam24h.vn/viec-lam-bac-ninh.html",
    "https://vieclam24h.vn/viec-lam-bac-giang.html",
    # ── 생활밀착형 10개 ──────────────────────────
    "https://vieclam24h.vn/viec-lam-khach-san-nha-hang-du-lich-o5.html",   # 식당·카페·호텔
    "https://vieclam24h.vn/viec-lam-nha-may-o7.html",                       # 공장·생산
    "https://vieclam24h.vn/viec-lam-giao-hang-o44.html",                    # 배달·배송
    "https://vieclam24h.vn/viec-lam-bao-ve-tap-vu-ve-sinh-o14.html",       # 경비·청소·잡부
    "https://vieclam24h.vn/viec-lam-ban-si-ban-le-quan-ly-cua-hang-o6.html", # 소매·마트
    "https://vieclam24h.vn/viec-lam-van-tai-kho-van-o25.html",              # 물류·창고
    "https://vieclam24h.vn/viec-lam-tai-xe-o45.html",                       # 운전기사
    "https://vieclam24h.vn/viec-lam-xay-dung-o22.html",                     # 건설·현장
    "https://vieclam24h.vn/viec-lam-ban-hang-kinh-doanh-o13.html",          # 판매(현장)
    "https://vieclam24h.vn/viec-lam-nong-lam-ngu-nghiep-o17.html",          # 농업·수산
    # ── 사무직 2개 ──────────────────────────────
    "https://vieclam24h.vn/viec-lam-ke-toan-kiem-toan-o2.html",             # 회계
    "https://vieclam24h.vn/viec-lam-hanh-chinh-van-phong-o3.html",          # 사무행정
    # ── 지역별 (혼합, 현장직 다수) ─────────────
    "https://vieclam24h.vn/viec-lam-binh-duong.html",
    "https://vieclam24h.vn/viec-lam-ho-chi-minh.html",
    "https://vieclam24h.vn/viec-lam-dong-nai.html",
    "https://vieclam24h.vn/viec-lam-ha-noi.html",
    # 2026-09-23 사용자 지시로 추가 — 실제 접근 가능 확인됨(curl 200, 페이지
    # 구조가 viec-lam-bac-ninh.html과 동일 패턴). 2025-07-01 행정구역 개편으로
    # Bắc Giang은 Bắc Ninh에 통합됐지만(vn_provinces_lookup.py 실측 확인),
    # 소스 사이트는 옛 지역명 URL을 그대로 유지하고 있어 위 URL과 다른 공고를
    # 추가로 잡아낼 수 있다 — 수집 후 resolved_province가 두 URL 결과 모두
    # 동일하게 "Thành phố Bắc Ninh"로 정규화되므로 검색에서는 하나의 지역으로
    # 합쳐진다.
    "https://vieclam24h.vn/viec-lam-hai-phong.html",
    "https://vieclam24h.vn/viec-lam-da-nang.html",
    "https://vieclam24h.vn/viec-lam-can-tho.html",
    # ── 대표 브랜드 키워드 검색 (Thương hiệu 드롭다운 카드 실데이터 확보용) ──
    # URL 패턴은 실제 검색창 제출로 확인됨: /tim-kiem-viec-lam-nhanh?q=<keyword>
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=Highlands+Coffee",
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=WinMart",
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=Grab",
]


# guess_category → classifier.py 의 classify() 로 위임 (하위호환 유지)
def guess_category(title: str, company: str = "", description: str = "") -> str:
    return classify(title, company, description)


# 차단·확인 화면 제목(Cloudflare 등). 예전에는 "Attention"만 봐서 "Just a moment..." 확인 화면이면 0건을 조용히 넘겼다(#872 시험 run 44026690666).
_BLOCK_TITLES = ("attention required", "just a moment", "verify you are human", "access denied", "checking your browser")


def is_blocked_title(title: str) -> bool:
    t = (title or "").lower()
    return any(b in t for b in _BLOCK_TITLES)


def listing_failure(pages: int, empty: int) -> str | None:
    """목록 페이지를 하나 이상 열었는데 전부 0건이면 차단이나 화면 구조 변경 — 조용히 '수집 0개 완료'로 끝내지 않는다."""
    if pages and empty == pages:
        return f"목록 페이지 {pages}곳 모두 0건 — 차단 화면 또는 사이트 구조 변경 의심(위 제목 확인)"
    return None


async def crawl_category(page, url: str) -> list[dict]:
    print(f"  📄 로딩: {url}")
    await page.goto(url, wait_until="domcontentloaded", timeout=30000)
    await page.wait_for_timeout(3000)

    title_text = await page.title()
    if is_blocked_title(title_text):
        print(f"  ⛔ 차단 화면(제목: {title_text[:60]!r})")
        return []

    # 스크롤로 더 로드
    for _ in range(5):
        await page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
        await page.wait_for_timeout(1500)

    raw_jobs = await page.evaluate("""() => {
        const items = []
        const seen = new Set()
        document.querySelectorAll("a[href]").forEach(el => {
            const href = el.getAttribute('href') || ''
            if (!href.includes('.html')) return
            if (!href.match(/id\\d+/)) return
            if (seen.has(href)) return
            seen.add(href)
            const lines = (el.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean)
            if (!lines[0]) return
            // Badge/label lines that can render before the real title on some card
            // templates (sponsored slots, category grid view, etc.) — confirmed live
            // on vieclam24h cards. lines[0] used to be trusted blindly as the title,
            // so when one of these came first the badge became the "title" and the
            // real title got bumped into the "company" slot instead.
            const TITLE_BADGE_LINES = new Set(['Không cần CV', 'HOT', 'Tin ưu tiên'])
            const title = lines.find(l => !TITLE_BADGE_LINES.has(l)) || lines[0]
            // The length sanity check has to run on the resolved title, not lines[0] —
            // a short badge as lines[0] (e.g. "HOT", 3 chars) must not disqualify an
            // otherwise-valid card whose real title is further down.
            if (title.length < 5) return
            const company = lines.find(l => l.length > 2 && l !== title && !TITLE_BADGE_LINES.has(l)) || ''
            const salary = lines.find(l => l.includes('triệu') || l.includes('VND') || l.includes('Thỏa thuận') || l.includes('Cạnh tranh')) || ''
            // Search location keywords only outside the title line — otherwise a job
            // whose title happens to mention a city (e.g. "... _ Hà Nội") with no
            // separate location line on the card gets its own title mistaken for location.
            const location = lines.filter(l => l !== title).find(l => ['Hồ Chí Minh','Hà Nội','Hải Phòng','Quảng Ninh','Bắc Ninh','Bắc Giang','Hưng Yên','Thái Nguyên','Phú Thọ','Ninh Bình','Thanh Hóa','Nghệ An','Hà Tĩnh','Quảng Trị','Huế','Đà Nẵng','Quảng Ngãi','Gia Lai','Đắk Lắk','Khánh Hòa','Lâm Đồng','Đồng Nai','Tây Ninh','Long An','Đồng Tháp','An Giang','Vĩnh Long','Cần Thơ','Cà Mau'].some(c => l.includes(c))) || ''
            const fullHref = href.startsWith('http') ? href : 'https://vieclam24h.vn' + href
            const img = el.querySelector('img')
            const logoUrl = img ? (img.src || img.getAttribute('data-src') || '') : ''
            items.push({ title, company, salary, location, href: fullHref, logoUrl })
        })
        return items
    }""")

    for item in raw_jobs:
        item["href"] = canonical_source_url(item["href"])
    print(f"    수집: {len(raw_jobs)}개" + ("" if raw_jobs else f" (화면 제목: {title_text[:60]!r})"))
    return raw_jobs


# Phrases vieclam24h (or a since-removed/expired posting) uses to say "this
# listing isn't actually open right now" — checked against the page's own
# body text so a stale source_url doesn't get trusted as a real application
# path just because the URL still 200s.
_EXPIRED_PAGE_PATTERNS = [
    "đã hết hạn", "đã bị gỡ", "tin không tồn tại", "đang được xét duyệt",
    "đang chờ duyệt", "tin đã đóng", "ngừng tuyển", "đã dừng tuyển",
    "tin tuyển dụng đã kết thúc",
]


# vieclam24h 공개 연락처(Lee 2026-11-18): 상세 화면의 "xem số/hiện số" 같은 공개 버튼을 한 번 눌러 보이는 번호만 읽는다.
# 로그인 창·로그인 안내가 뜨면 거기서 멈춘다(로그인·우회 없음). 번호는 기록에 남기지 않는다(결과 종류만).
_PHONE_REVEAL_TEXT = re.compile(r"(?:xem|hiện|hiển thị|bấm để xem)\s*(?:số|sđt|số điện thoại|điện thoại|liên hệ)", re.IGNORECASE)
_LOGIN_HINT = re.compile(r"đăng nhập|login", re.IGNORECASE)


# 버튼을 못 찾았을 때 "연락처가 정말 없음"과 "버튼 글자가 달라 못 찾음"을 가르는 근거(Lee 2026-11-18). 시험 수집에서만 쓰인다.
# 연락처 낱말이 든 짧은 글자(숫자는 #로 가림)와, 사이트 상태(__NEXT_DATA__ jobDetailHiddenContact.data)의 칸 이름·값 종류만 — 번호는 남기지 않는다.
_CONTACT_HINT_JS = """() => {
  const re = /(liên hệ|điện thoại|sđt|số đt|hotline|zalo|đăng nhập để|xem số|hiện số)/i
  const texts = []
  for (const el of document.querySelectorAll('button, a, span, div, p, li')) {
    const t = (el.innerText || '').trim()
    if (!t || t.length > 80 || !re.test(t) || el.children.length > 3) continue
    const m = t.replace(/\\d/g, '#').replace(/\\s+/g, ' ')
    if (!texts.includes(m)) texts.push(m)
    if (texts.length >= 6) break
  }
  let keys = ''
  try {
    const nd = JSON.parse(document.getElementById('__NEXT_DATA__')?.textContent || 'null')
    const d = nd?.props?.initialState?.api?.jobDetailHiddenContact?.data
    const kind = (v, depth = 0) => {
      if (v === null || v === undefined || v === '') return 'empty'
      if (typeof v === 'object') return depth > 0 ? 'obj' : '{' + Object.entries(v).slice(0, 8).map(([k, x]) => k + ':' + kind(x, 1)).join(';') + '}'
      const t = String(v)
      // 값 종류만: 가림(* 또는 x) / 이메일 / 숫자 / 그 밖 — 값 자체는 남기지 않는다
      if (/[*•]|x{3,}/i.test(t)) return 'masked'
      if (/^[^\\s@]+@[^\\s@]+\\.[a-z]{2,}$/i.test(t.trim())) return 'email'
      if (/\\d{6,}/.test(t.replace(/\\D/g, ''))) return 'digits'
      return typeof v
    }
    if (d && typeof d === 'object') {
      // 연락처로 보이는 칸만(한 단계 아래 객체 포함) — 전체 칸 목록은 400자에서 잘려 연락처 칸을 못 봤다(run 44225381066)
      const cre = /phone|mobile|tel|contact|email|zalo|hotline|sdt/i
      const out = []
      for (const [k, v] of Object.entries(d)) {
        if (cre.test(k)) out.push(k + ':' + kind(v))
        if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) if (cre.test(k2)) out.push(k + '.' + k2 + ':' + kind(v2))
      }
      keys = out.length ? out.join(',') : 'no_contact_keys(' + Object.keys(d).length + ' keys)'
    }
    else keys = d === undefined ? 'no_hidden_contact' : 'hidden_contact_' + kind(d)
  } catch (e) { keys = 'next_data_error' }
  return texts.join(' | ').slice(0, 400) + ' || state ' + keys.slice(0, 400)
}"""


# 사람이 누르는 "전화번호 보기" 버튼을 못 찾는 원인 확인용(Lee 2026-11-18 15:33) — 시험 수집에서만.
# 누를 수 있는 요소(button·a·role=button·손 모양 커서) 중 연락·지원 낱말이 든 글자만(숫자는 #), vieclam24h 자체 Hotline 줄은 뺌.
_PHONE_UI_SCAN_JS = """() => {
  const re = /(liên hệ|điện thoại|sđt|số đt|xem số|hiện số|gọi|zalo|ứng tuyển|nộp hồ sơ|đăng nhập|nhà tuyển dụng|call|phone)/i
  const out = []
  let tel = 0
  for (const el of document.querySelectorAll('button, a, [role=button], div, span')) {
    const tag = el.tagName.toLowerCase()
    if ((el.getAttribute('href') || '').startsWith('tel:')) tel++
    const clickable = tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button' || getComputedStyle(el).cursor === 'pointer'
    if (!clickable) continue
    const t = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\\s+/g, ' ')
    if (!t || t.length > 60 || !re.test(t) || /hotline/i.test(t)) continue
    const r = el.getBoundingClientRect()
    const m = tag + (r.width > 0 && r.height > 0 ? '' : '(숨김)') + ':' + t.replace(/\\d/g, '#')
    if (!out.includes(m)) out.push(m)
    if (out.length >= 15) break
  }
  return 'tel링크 ' + tel + ' | ' + out.join(' | ').slice(0, 700)
}"""


async def _phone_ui_scan(page) -> str:
    try:
        return str(await page.evaluate(_PHONE_UI_SCAN_JS))
    except Exception as exc:  # noqa: BLE001
        return f"scan_error:{type(exc).__name__}"


async def _scroll_through(page) -> None:
    """늦게 그려지는 칸(화면 아래 연락처 등)을 그리게 아래까지 천천히 내렸다가 위로."""
    try:
        for _ in range(8):
            await page.mouse.wheel(0, 900)
            await page.wait_for_timeout(300)
        await page.wait_for_timeout(1500)
        await page.evaluate("window.scrollTo(0, 0)")
    except Exception:  # noqa: BLE001
        pass


_MOBILE_PROBE_LIMIT = 2  # 시험 수집 1회에 모바일 화면 대조는 앞 2건만


async def probe_phone_button_views(page, url: str) -> dict:
    """PC에서 버튼을 못 찾았을 때: ① 아래까지 내린 뒤 PC 다시 ② 모바일 화면(390px) — 버튼 위치·글자 대조. 번호는 출력하지 않는다."""
    global _MOBILE_PROBE_LIMIT
    await _scroll_through(page)
    again = await reveal_employer_phone(page)
    print(f"    📞 [PC 아래까지 내린 뒤] 버튼: {again['phoneProbe']}" + (f" ('{again['phoneButtonText']}')" if again.get("phoneButtonText") else ""))
    print(f"    📞 [PC] 누를 수 있는 연락 요소: {await _phone_ui_scan(page)}")
    if _MOBILE_PROBE_LIMIT <= 0:
        return again
    _MOBILE_PROBE_LIMIT -= 1
    ctx = None
    try:
        ctx = await page.context.browser.new_context(
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="vi-VN",  # browser_page()와 같은 언어·stealth
            user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36")
        mpage = await ctx.new_page()
        await stealth_async(mpage)
        await mpage.goto(url, wait_until="domcontentloaded", timeout=20000)
        await mpage.wait_for_timeout(2000)
        await _scroll_through(mpage)
        m = await reveal_employer_phone(mpage)
        print(f"    📞 [모바일] 버튼: {m['phoneProbe']}" + (f" ('{m['phoneButtonText']}')" if m.get("phoneButtonText") else ""))
        print(f"    📞 [모바일] 누를 수 있는 연락 요소: {await _phone_ui_scan(mpage)}")
        return m if m.get("detailPhone") else again
    except Exception as exc:  # noqa: BLE001
        print(f"    📞 [모바일] 확인 실패: {type(exc).__name__}")
        return again
    finally:
        if ctx:
            await ctx.close()


async def _contact_hint(page) -> str:
    try:
        return str(await page.evaluate(_CONTACT_HINT_JS))
    except Exception as exc:  # noqa: BLE001
        return f"hint_error:{type(exc).__name__}"


async def reveal_employer_phone(page) -> dict:
    """{"detailPhone": 번호 또는 "", "phoneProbe": 결과 종류, "phoneButtonText": 버튼 글자(40자)}.
    결과 종류: revealed(눌러서 연락처 칸에 새로 보인 번호) / no_button(번호가 화면에 있어도 어느 칸인지 몰라 쓰지 않음: no_button_phone_in_page) /
    login_required / click_no_number / error. 번호는 버튼이 있는 연락처 칸 안에서, 누른 뒤 새로 나타난 번호만 쓴다(대표번호·광고 칸 제외)."""
    try:
        body_before = await page.locator("body").inner_text(timeout=5000)
        button = page.get_by_text(_PHONE_REVEAL_TEXT).first
        if not await button.count() or not await button.is_visible():
            return {"detailPhone": "", "phoneProbe": "no_button_phone_in_page" if extract_phones(body_before) else "no_button", "phoneButtonText": "",
                    "phoneHint": await _contact_hint(page)}
        label = normalize_whitespace(await button.inner_text(timeout=3000))[:40]
        if _LOGIN_HINT.search(label):  # "Đăng nhập để xem số" 같은 로그인 유도 버튼은 누르지 않는다
            return {"detailPhone": "", "phoneProbe": "login_required", "phoneButtonText": label}
        await button.evaluate(MARK_CONTACT_BOX)
        box = page.locator("[data-jobi-contact]").first
        box_before = await box.inner_text(timeout=3000)
        login_before = bool(_LOGIN_HINT.search(body_before))
        await button.click(timeout=5000)
        await page.wait_for_timeout(1500)
        body_after = await page.locator("body").inner_text(timeout=5000)
        box_after = await box.inner_text(timeout=3000) if await box.count() else ""
        seen = set(extract_phones(box_before)) | set(extract_phones(body_before))
        new_phone = next((p for p in extract_phones(box_after) if p not in seen), "")
        if new_phone:
            return {"detailPhone": new_phone, "phoneProbe": "revealed", "phoneButtonText": label}
        dialog_login = await page.locator("[role=dialog]:visible, .modal:visible").filter(has_text=_LOGIN_HINT).count()
        to_login_page = bool(re.search(r"dang-nhap|login", page.url, re.IGNORECASE))
        login_now = bool(dialog_login) or to_login_page or (bool(_LOGIN_HINT.search(body_after)) and not login_before)
        return {"detailPhone": "", "phoneProbe": "login_required" if login_now else "click_no_number", "phoneButtonText": label}
    except Exception as exc:  # noqa: BLE001 — 연락처는 보조 정보: 실패해도 상세 수집은 그대로
        return {"detailPhone": "", "phoneProbe": f"error:{type(exc).__name__}", "phoneButtonText": ""}


async def fetch_job_detail(page, url: str) -> dict:
    """Single detail-page fetch, used for every URL this crawler ever visits
    (fresh discovery, re-visit of a known job, or a --dry-run-urls check;
    the old --process-url/--reprocess-ids modes were removed) — one page load, one shared extraction.
    fetchOk=False + fetchError set means the page itself could not be read at
    all; callers must treat that as a genuine failure (record the stage/
    reason) rather than silently falling back to empty-but-successful data."""
    try:
        response = await page.goto(url, wait_until="domcontentloaded", timeout=20000)
        http_status = response.status if response else None
        await page.wait_for_timeout(2000)
        result = await page.evaluate("""(expiredPatterns) => {
            // 마감일
            let deadline = null
            document.querySelectorAll('*').forEach(el => {
                if (deadline) return
                const t = el.innerText || ''
                if (t.includes('Hạn nộp') && t.length < 80) {
                    const m = t.match(/(\\d{2})\\/(\\d{2})\\/(\\d{4})/)
                    if (m) deadline = m[3] + '-' + m[2] + '-' + m[1]
                }
            })

            // 근무지("Địa điểm làm việc")는 기존 방식 그대로(변경 없음 — 완전성
            // 결함이 보고된 적 없음): 헤딩 다음 형제들을 훑어 li가 있으면
            // li만, 없으면 그 형제의 텍스트를 그대로 쓴다.
            const LOCATION_TARGET = ['Địa điểm làm việc']
            const sections = {}
            document.querySelectorAll('h2, h3, h4').forEach(h => {
                const heading = h.innerText?.trim() || ''
                const matched = LOCATION_TARGET.find(t => heading.includes(t))
                if (!matched) return
                let content = ''
                let el = h.nextElementSibling
                while (el && !['H2','H3','H4'].includes(el.tagName)) {
                    const items = el.querySelectorAll('li')
                    if (items.length > 0) {
                        items.forEach(li => {
                            const txt = li.innerText?.trim()
                            if (txt) content += '• ' + txt + '\\n'
                        })
                    } else {
                        const txt = el.innerText?.trim()
                        if (txt && txt.length > 3) content += txt + '\\n'
                    }
                    el = el.nextElementSibling
                }
                if (content.trim()) sections[matched] = content.trim()
            })

            // 2026-09-05 사용자 지시로 정정(vieclam24h-blind-10 독립검증에서
            // 실제 발견된 본문 누락 4건 — 표본 1/4/7/9): "Mô tả công việc"/
            // "Yêu cầu công việc"/"Quyền lợi" 섹션의 실제 DOM은 헤딩 바로
            // 다음의 "단 하나"의 래퍼 요소 안에 문단(P/DIV)과 목록(UL/OL)이
            // 뒤섞여 있다(실측: 표본1 자식=[P,UL,P], 표본4=[P,UL], 표본7=
            // [DIV,P,P,UL,P,DIV], 표본9=[DIV,UL]). 예전 코드는 그 래퍼 안에
            // li가 "하나라도" 있으면 통째로 "목록"으로 취급해 li만 뽑고 같은
            // 래퍼의 일반 문단(제품/센터 소개 첫 문장, "Chế độ khác:" 하위
            // 항목, 급여 설명 문장 등)을 전부 버렸다 — 이게 그 4건 누락의
            // 실제 원인이다(글자 수가 아니라 DOM 자식 나열 순서로 직접 확인).
            //
            // 이제 각 래퍼의 "직계 자식"을 DOM 순서 그대로 훑어 타입별로
            // 처리한다 — UL/OL이면 그 안의 li(중첩 목록 포함, querySelectorAll
            // 로 전부 수집)를 "• " 접두사로, 그 외(P/DIV 등)는 그 요소 자신의
            // 텍스트를 한 줄로 — 구조화 필드와 겹친다는 이유로 원문 문장을
            // 지우지 않는다(완전 동일 중복/빈 줄만 정리).
            //
            // 탐색 범위는 "공고 상세 본문 컨테이너"(h1에서 위로 올라가며
            // "Thông tin chung"을 처음 포함하는 조상)로 좁힌다 — 회사 소개/
            // 유사 공고("Việc làm tương tự cho bạn")/키워드/광고는 이 컨테이너
            // 밖에 있어 절대 섞이지 않는다(실측 확인: h1 기준 3단계 위 조상이
            // 'Thông tin chung'은 포함하되 'Việc làm tương tự'는 포함하지 않음).
            // 2026-09-05 사용자 지시로 정정(GPT 2차 독립검증): 신뢰할 수 있는
            // 상세 공고 컨테이너("Thông tin chung"을 포함하는 h1 조상)를 못
            // 찾으면 document.body를 대신 쓰던 fallback을 제거한다 — 그
            // fallback은 회사 소개/유사 공고("Việc làm tương tự")/키워드/광고가
            // 섞여 들어갈 수 있어 "본문에 절대 섞지 않는다"는 안전 원칙과
            // 모순된다. 컨테이너를 못 찾으면 null을 반환하고, 호출부는 그
            // 경우 이 3개 섹션을 전혀 채우지 않는다(다른 파서 결과는 그대로
            // 유지, 이 섹션만 파싱 실패로 빈 값 처리).
            function findDetailContainer() {
                const h1 = document.querySelector('h1')
                let el = h1 ? h1.parentElement : null
                while (el) {
                    if ((el.innerText || '').includes('Thông tin chung')) return el
                    el = el.parentElement
                }
                return null
            }
            const detailContainer = findDetailContainer()

            // 헤더 비교 전 정규화: Unicode(NFC)/대소문자/앞뒤 공백/연속 공백/
            // 끝 콜론만 — 실제 원문에서 확인 안 된 유사 헤더나 임의 키워드는
            // 추가하지 않는다(기존 3개 라벨 그대로). 2026-09-05 사용자 지시로
            // 정정: 부분포함(a.includes(b) || b.includes(a)) 대신 정규화 후
            // 완전 일치만 헤더로 인정한다 — 부분포함은 예: "Yêu cầu công việc"
            // 헤더가 "Yêu cầu công việc khác" 같은 다른 헤더까지 잘못 인정할
            // 여지가 있었다.
            function normalizeHeading(t) {
                return (t || '').normalize('NFC').trim().replace(/\\s+/g, ' ').replace(/:$/, '').toLowerCase()
            }
            function headingMatches(actual, target) {
                return normalizeHeading(actual) === normalizeHeading(target)
            }

            // 요구된 고정 경계: Mô tả công việc → Yêu cầu công việc 전까지,
            // Yêu cầu công việc → Quyền lợi 전까지, Quyền lợi → Thông tin
            // chung 전까지. 예상된 다음 헤딩이 아닌 다른 헤딩을 만나면 거기서
            // 멈춘다(다른 섹션과 섞지 않음 — 안전한 fallback).
            const CONTENT_SECTIONS = [
                { name: 'Mô tả công việc', nextHeading: 'Yêu cầu công việc' },
                { name: 'Yêu cầu công việc', nextHeading: 'Quyền lợi' },
                { name: 'Quyền lợi', nextHeading: 'Thông tin chung' },
            ]

            // 2026-09-05 사용자 지시로 정정(GPT 2차 독립검증 — 중첩 목록 중복
            // 저장 위험): li.innerText는 중첩된 하위 <ul>/<ol>의 텍스트까지
            // 전부 포함한다 — querySelectorAll('li')로 중첩 li를 "또" 따로
            // 방문하면, 바깥 li 한 줄 안에 이미 포함된 문장이 안쪽 li의
            // 독립된 줄로 한 번 더 저장되어 같은 문장이 중복된다. 각 li의
            // "자신의" 텍스트만(중첩 ul/ol 서브트리 제외) 모으면 바깥 li와
            // 안쪽 li가 겹치는 부분 없이 각자 정확히 한 번씩만 남는다.
            // (실측 재검증 중 자체 발견·정정: 실제 원문 DOM에 Word 붙여넣기
            // 흔적인 <!--StartFragment-->/<!--EndFragment--> 주석 노드가
            // 섞여 있어, nodeType을 텍스트/엘리먼트 둘로만 나누던 첫 버전은
            // 주석 노드(nodeType 8)까지 textContent로 읽어 "StartFragment"
            // 문자열이 그대로 새어 들어갔다 — element(1)/text(3) 노드만
            // 명시적으로 포함하고 그 외(주석 등)는 전부 무시하도록 정정.)
            function ownTextExcludingNestedLists(li) {
                let text = ''
                li.childNodes.forEach(node => {
                    if (node.nodeType === 1) {
                        if (node.tagName === 'UL' || node.tagName === 'OL') return
                        text += node.innerText || ''
                    } else if (node.nodeType === 3) {
                        text += node.textContent || ''
                    }
                })
                return text.trim()
            }

            function collectDirectChildrenText(el, lines) {
                const children = Array.from(el.children)
                if (children.length === 0) {
                    const txt = (el.innerText || '').trim()
                    if (txt && txt.length > 3) lines.push(txt)
                    return
                }
                for (const child of children) {
                    if (child.tagName === 'UL' || child.tagName === 'OL') {
                        child.querySelectorAll('li').forEach(li => {
                            const txt = ownTextExcludingNestedLists(li)
                            if (txt) lines.push('• ' + txt)
                        })
                    } else {
                        const txt = (child.innerText || '').trim()
                        if (txt && txt.length > 3) lines.push(txt)
                    }
                }
            }

            const contentHeadingEls = detailContainer ? Array.from(detailContainer.querySelectorAll('h2, h3, h4')) : []
            for (const spec of CONTENT_SECTIONS) {
                const h = contentHeadingEls.find(el => headingMatches(el.innerText, spec.name))
                if (!h) continue
                const lines = []
                let el = h.nextElementSibling
                let stoppedAtKnownBoundary = false
                while (el) {
                    if (['H2', 'H3', 'H4'].includes(el.tagName)) {
                        if (headingMatches(el.innerText, spec.nextHeading)) stoppedAtKnownBoundary = true
                        break
                    }
                    collectDirectChildrenText(el, lines)
                    el = el.nextElementSibling
                }
                // 다음 헤딩이 있었는데 그게 예상된 다음 섹션이 아니었다면(다른
                // 구조) — 지금까지 모은 것과 섞지 않기 위해 이번 섹션 자체를
                // 비운다(파싱 실패로 취급, 회사소개/유사공고 유입보다 누락이 낫다).
                if (el && ['H2', 'H3', 'H4'].includes(el.tagName) && !stoppedAtKnownBoundary) continue
                // 완전 동일한 중복 줄과 빈 줄만 정리 — 원문 문장은 지우지 않는다.
                const seen = new Set()
                const deduped = []
                for (const line of lines) {
                    const key = line.trim().toLowerCase()
                    if (!key || seen.has(key)) continue
                    seen.add(key)
                    deduped.push(line)
                }
                if (deduped.length) sections[spec.name] = deduped.join('\\n')
            }

            // 실제 지원 버튼("Ứng tuyển ...") 존재 여부 + 만료/검수중/삭제 배너 여부.
            // source_url을 지원 경로로 신뢰해도 되는지 판단하는 근거.
            const bodyText = (document.body.innerText || '').toLowerCase()
            const hasApplyButton = Array.from(document.querySelectorAll('button, a'))
                .some(el => (el.innerText || '').includes('Ứng tuyển'))
            const expiredBanner = expiredPatterns.some(p => bodyText.includes(p))

            // 상세페이지 자체에서 title/company/근무지역 라벨을 독립적으로 추출한다 —
            // 리스팅 카드 파싱(crawl_category)과 완전히 분리된 경로라 배지 오추출/
            // title=location 오추출 버그의 영향을 받지 않는다. source_url이 없어
            // 재검색으로 URL을 다시 찾아야 하는 기존 공고 재처리 시, 리스팅 카드
            // 없이도 이 값들만으로 필수정보를 온전히 재추출할 수 있다.
            const h1 = document.querySelector('h1')
            const detailTitle = h1 ? h1.innerText.trim() : ''
            // 제목 바로 아래 배지 행의 첫 칸이 항상 "Mức lương<값>"(레이블+값이
            // 같은 텍스트 노드에 붙어 있음, 실측 확인) — 이 구조화된 값이 목록 카드
            // salary나 본문 정규식 추출보다 훨씬 신뢰도가 높다(실측: 10건 중 7건에서
            // 본문 정규식 추출이 이 배지 값과 다르거나 아예 "Thỏa thuận"으로 잘못
            // 대체됨 — 예: 배지 "9 - 20 triệu"인데 본문 문장 중 "13.000.000đ"만
            // 잘못 집힘).
            const badgeRow = h1 ? h1.nextElementSibling : null
            const badgeTexts = badgeRow ? [...badgeRow.children].map(c => c.textContent.trim()) : []
            const salaryBadgeRaw = badgeTexts[0] || ''
            const detailSalary = salaryBadgeRaw.replace(/^Mức lương/, '').trim()
            // "Trình độ<값>" 배지는 "Thông tin chung" 표에는 아예 없고 이 배지 행에만
            // 있다(실측 확인) — 일부 공고는 이 배지 자체가 없다(원문에 학력 요건이
            // 없다는 뜻, 파서 실패가 아님).
            const educationBadge = badgeTexts.find(t => t.startsWith('Trình độ'))
            const detailEducation = educationBadge ? educationBadge.replace(/^Trình độ/, '').trim() : ''

            // "Thông tin chung" 표의 라벨:값 쌍 — 라벨은 children이 없는 leaf 노드,
            // 값은 그 바로 다음 형제. 표에 없는 라벨은 원문 자체에 그 정보가 없다는
            // 뜻(예: 이 표에는 "Thời gian làm việc"/"Ngày làm việc"가 애초에 존재하지
            // 않음 — 실측 확인, 이 사이트는 근무시간/근무일을 구조화된 필드로 두지
            // 않는다).
            function tableLabelValue(label) {
                for (const el of document.querySelectorAll('*')) {
                    if (el.children.length === 0 && (el.textContent || '').trim() === label) {
                        const next = el.nextElementSibling
                        if (next) return next.textContent.trim()
                    }
                }
                return ''
            }
            const detailExperience = tableLabelValue('Yêu cầu kinh nghiệm')
            const detailWorkType = tableLabelValue('Hình thức làm việc')
            const detailHeadcount = tableLabelValue('Số lượng tuyển')
            // 회사 링크(-ntd 패턴)가 페이지 안에 여러 번 나온다 — 제목 바로 아래의
            // 첫 번째는 사이트 자체가 "..."로 잘라놓은 축약 텍스트이고(예: "Công Ty
            // Cổ Phần Dịch ..."), 실제 전체 회사명은 하단 "회사 정보" 블록의 링크에만
            // 있다(실측 확인: -ntd202370992 공고). 첫 번째 매치를 그대로 쓰면 회사명이
            // 항상 잘려서 저장되는 버그가 되므로, "..."로 끝나지 않는 후보를 우선한다
            // ("Xem trang công ty" CTA 텍스트, 로고 이미지만 있는 빈 텍스트는 제외).
            const companyCandidates = Array.from(document.querySelectorAll('a'))
              .filter(a => (a.getAttribute('href') || '').includes('/nha-tuyen-dung/')
                || (a.getAttribute('href') || '').match(/-ntd\\d+/))
              .map(a => a.textContent.trim())
              .filter(t => t && t !== 'Xem trang công ty')
            const detailCompany = companyCandidates.find(t => !t.endsWith('...')) || companyCandidates[0] || ''
            const detailLocationLabel = tableLabelValue('Khu vực tuyển')

            // 근무시간/근무일은 "Thông tin chung" 표에 구조화된 필드가 없다(실측
            // 확인 — 이 사이트 자체가 이 정보를 표로 두지 않는다). 일부 공고만
            // 본문(Mô tả công việc)에 자유 텍스트로 적어둔다 — best-effort로만
            // 찾고, 못 찾으면 빈 문자열(= 원문에 없음, 파서 실패 아님)로 둔다.
            // 2026-09-06 사용자 지시로 정정(GPT 독립검증 — vieclam24h-blind-
            // final10.zip 표본 9): 근무시간이 'Mô tả công việc'이 아니라
            // 'Yêu cầu công việc' 섹션에 적힌 실사례("Thời gian làm việc:
            // Theo giờ hành chính.")가 발견돼 hours=null로 누락됐다. 세 섹션을
            // 줄바꿈으로 이어붙여 탐색 범위를 넓힌다 — 섹션 사이는 항상 개행
            // 하나로만 연결해 서로 다른 섹션의 문장이 공백으로 맞닿아 가짜
            // 패턴을 만들지 않게 한다(아래 정규식들은 전부 \\n을 건너뛰는
            // \\s를 쓰므로 이 정도 경계로 충분하며, 숫자 시간대/분할 시간대/
            // 휴게시간 제외/work_days 로직 자체는 전혀 바꾸지 않는다).
            const descText = [
                sections['Mô tả công việc'],
                sections['Yêu cầu công việc'],
                sections['Quyền lợi'],
            ].filter(Boolean).join('\\n')
            // 2026-09-05 사용자 지시로 정정(vieclam24h-blind-10 독립검증에서
            // 실제 hours/work_days 누락·불완전 발견 — 표본 4/8/9): 시간
            // 표기가 "8h-17h"(문자 h) 형식뿐 아니라 "08:00 – 17:00"(콜론)
            // 형식도 흔하고, 범위 구분자가 대시(-/–)뿐 아니라 단어 "đến"인
            // 경우도 실측 확인됐다(표본 9: "Từ 08:30 đến 20:00"). 요일도
            // 숫자형("thứ 2")뿐 아니라 단어형(Thứ Hai/Ba/Tư/Năm/Sáu/Bảy,
            // Chủ nhật)이 훨씬 흔하다(표본 4/8/9 전부 단어형만 씀 — 예전
            // 정규식은 숫자형만 지원해 전부 놓쳤다). 근무시간은 job_quality.py의
            // extract_work_hours_free_text() 순수 거울로 먼저 검증한 것과 동일한
            // 패턴 — 두 쪽 다 갱신(한쪽만 고치면 실제 크롤 동작과 오프라인 테스트가 어긋난다).
            //
            // "Thứ Hai – Thứ Sáu: 08:00 – 17:00"처럼 요일(범위) 라벨이 시간
            // 앞에 붙은 경우 그 라벨까지 하나의 매치로 묶어 보존한다(따로
            // 떨어지거나 사라지지 않게). g 플래그로 한 문장에 시간 범위가
            // 여럿(오전/오후 분할 근무 등)이어도 전부 이어붙인다 — 단일
            // 범위 공고는 기존과 동일하게 그 하나만 반환된다.
            // 2026-09-05 자체 재검증 중 발견·정정(첫 수정에서는 놓쳤던 결함):
            // "Nghỉ trưa: 12:00 – 13:00" / "nghỉ trưa từ 12:00 đến 14:00"처럼
            // 점심 휴게시간도 숫자 범위로 적혀 있어, 매치 바로 앞(최대 40자)에
            // "nghỉ [trưa/giữa giờ/giải lao] [từ]:" 휴게 라벨이 있으면 그
            // 범위는 근무시간이 아니라 휴게시간이므로 hours에서 제외한다
            // (job_quality.py의 _is_break_time_prefix()와 동일 규칙).
            const breakTimePrefixRe = /nghỉ\\s+(?:trưa|giữa\\s*giờ|giải\\s*lao)?\\s*(?:từ\\s*)?[:：]?\\s*$/i
            const isBreakTimePrefix = (idx) => breakTimePrefixRe.test(descText.slice(Math.max(0, idx - 40), idx))
            const hoursMatches = [...descText.matchAll(/(?:(?:Thứ\\s*(?:Hai|Ba|Tư|Năm|Sáu|Bảy|[2-7])|Chủ\\s*[Nn]hật)(?:\\s*[-–]\\s*(?:Thứ\\s*(?:Hai|Ba|Tư|Năm|Sáu|Bảy|[2-7])|Chủ\\s*[Nn]hật))?\\s*[:：]\\s*)?(?:(?:sáng|chiều|tối)\\s*[:：]\\s*)?\\d{1,2}[h:]\\d{0,2}\\s*(?:[-–]|đến)\\s*\\d{1,2}[h:]\\d{0,2}/gi)]
                .filter(m => !isBreakTimePrefix(m.index))
                .map(m => m[0])
            let detailWorkHoursFreeText = ''
            if (hoursMatches && hoursMatches.length) {
                const seenHours = new Set()
                const hoursOut = []
                hoursMatches.forEach(s => {
                    const trimmed = s.trim()
                    const key = trimmed.toLowerCase()
                    if (trimmed && !seenHours.has(key)) { seenHours.add(key); hoursOut.push(trimmed) }
                })
                detailWorkHoursFreeText = hoursOut.join(', ')
            } else {
                const hoursLabelMatch = descText.match(/(?:giờ làm việc|thời gian làm việc)\\s*[:：]?\\s*([^\\n]{3,80})/i)
                if (hoursLabelMatch) detailWorkHoursFreeText = (hoursLabelMatch[1] || hoursLabelMatch[0]).trim()
            }
            // 근무일/휴무 — 요일(범위) 언급 + "Nghỉ ngày/chiều/sáng/trưa ..."
            // 형태의 휴무 언급을 찾는다. hours와 별개 필드이므로 시간 부분은
            // work_days에 다시 담지 않는다(같은 문장에 요일+시간이 같이
            // 있어도 work_days는 요일/휴무 부분만).
            const daysMatches = descText.match(/(?:nghỉ\\s+(?:ngày|chiều|sáng|trưa)\\s*)?(?:Thứ\\s*(?:Hai|Ba|Tư|Năm|Sáu|Bảy|[2-7])|Chủ\\s*[Nn]hật)(?:\\s*(?:đến|-|–)\\s*(?:Thứ\\s*(?:Hai|Ba|Tư|Năm|Sáu|Bảy|[2-7])|Chủ\\s*[Nn]hật))?/gi)
            let detailWorkDaysFreeText = ''
            if (daysMatches && daysMatches.length) {
                const seenDays = new Set()
                const daysOut = []
                daysMatches.forEach(s => {
                    const trimmed = s.trim()
                    const key = trimmed.toLowerCase()
                    if (trimmed && !seenDays.has(key)) { seenDays.add(key); daysOut.push(trimmed) }
                })
                detailWorkDaysFreeText = daysOut.join(', ')
            } else {
                const daysLabelMatch = descText.match(/(?:ngày làm việc)\\s*[:：]?\\s*([^\\n]{3,60})/i)
                if (daysLabelMatch) detailWorkDaysFreeText = (daysLabelMatch[1] || daysLabelMatch[0]).trim()
            }

            // 사이트 자체가 제공하는 고용주 등록 좌표(있으면) — __NEXT_DATA__
            // (Next.js SSR 상태, 이 사이트의 표준 메커니즘)의
            // jobDetailHiddenContact.data.employer_info에 latitude/longitude/
            // contact_address 필드가 존재한다(2026-09-04, 30건 원문 구조 읽기
            // 전용 조사로 실측 확인 — JSON-LD/지도 iframe/지도 링크/data-lat 속성/
            // XHR 응답 어디에도 좌표가 없었고, 이 경로만 유일하게 좌표를 가짐).
            // 이 좌표는 "이 공고의 근무지" 좌표가 아니라 고용주의 등록 연락처
            // 주소 좌표일 뿐이며, 표본 30건 중 2건(6.7%)만 값이 채워져 있었다
            // (null이 기본값). 상위 호출부가 이 contact_address와 실제 근무지
            // 주소 텍스트가 일치하는 경우에만 신뢰할 좌표로 채택해야 한다 —
            // 이 함수는 원문 그대로만 반환한다(일치 판정은 하지 않음).
            let detailEmployerLat = null, detailEmployerLng = null, detailEmployerContactAddress = ''
            try {
                const nextDataEl = document.getElementById('__NEXT_DATA__')
                if (nextDataEl) {
                    const nextData = JSON.parse(nextDataEl.textContent)
                    const jdhc = nextData?.props?.initialState?.api?.jobDetailHiddenContact?.data
                    const ei = jdhc?.employer_info
                    if (ei && typeof ei.latitude === 'number' && typeof ei.longitude === 'number') {
                        detailEmployerLat = ei.latitude
                        detailEmployerLng = ei.longitude
                        detailEmployerContactAddress = ei.contact_address || ''
                    }
                }
            } catch (e) {
                // __NEXT_DATA__가 없거나 구조가 다르면(사이트 개편 등) 조용히
                // 무시 — 이 좌표는 보조 신호일 뿐, 없어도 기존 파이프라인은
                // 그대로 동작한다(Geoapify 경로가 대체).
            }

            return {
                deadline, sections, hasApplyButton, expiredBanner,
                detailTitle, detailCompany, detailLocationLabel, detailSalary,
                detailEducation, detailExperience, detailWorkType, detailHeadcount,
                detailWorkHoursFreeText, detailWorkDaysFreeText,
                detailEmployerLat, detailEmployerLng, detailEmployerContactAddress,
            }
        }""", _EXPIRED_PAGE_PATTERNS)
        result = result or {
            "deadline": None, "sections": {}, "hasApplyButton": False, "expiredBanner": False,
            "detailTitle": "", "detailCompany": "", "detailLocationLabel": "", "detailSalary": "",
            "detailEducation": "", "detailExperience": "", "detailWorkType": "", "detailHeadcount": "",
            "detailWorkHoursFreeText": "", "detailWorkDaysFreeText": "",
            "detailEmployerLat": None, "detailEmployerLng": None, "detailEmployerContactAddress": "",
        }
        if not result.get("sections"):
            # DOM heading selectors occasionally miss SPA detail layouts; keep a
            # bounded body fallback so crawler jobs are not saved as URL-only.
            body_text = await page.locator("body").inner_text(timeout=5000)
            fallback = normalize_whitespace(body_text)[:1800]
            if fallback:
                result["sections"] = {"Mô tả công việc": fallback}
                result["sectionsFallback"] = True  # 화면 전체 글(고객센터 번호 포함) — 본문 연락처로 쓰지 않는다
        # 버튼 누르기는 DB 연결이 없는 실행(crawl.yml 시험 수집 — 열쇠를 비움, 저장 불가)에서만(#896 독립 검토 1).
        # 저장하는 수집·다시 처리는 지금과 같다(전화 빈칸) — 저장 반영은 Lee 승인 뒤 따로 켠다.
        if supabase is None:
            result.update(await reveal_employer_phone(page))
            print(f"    📞 연락처 버튼: {result['phoneProbe']}" + (f" ('{result['phoneButtonText']}')" if result.get("phoneButtonText") else ""))
            if result["phoneProbe"].startswith("no_button"):
                later = await probe_phone_button_views(page, url)
                if later and later.get("detailPhone"):
                    result.update({k: later[k] for k in ("detailPhone", "phoneProbe", "phoneButtonText")})
            if result.get("phoneHint"):
                print(f"    📞 연락처 단서(숫자 가림): {result['phoneHint']}")
            if not result.get("detailPhone"):
                # 고용주가 공고 본문(상세 칸)에 직접 적은 번호만 쓴다 — 공개된 글이라 Facebook 원문 번호와 같은 성격(Lee 2026-11-18 최종 지시).
                # 페이지 자료(jobDetailHiddenContact)의 번호는 화면에서 숨긴 담당자 연락처라 쓰지 않고 있음/없음만 기록한다
                # (개인정보보호법 2025: 전화·이메일 = 기본 개인정보, 공개도 처리 — 재공개 허용 근거 없음).
                body_text = "" if result.get("sectionsFallback") else "\n".join(str(v) for v in (result.get("sections") or {}).values())
                body_phone = next(iter(extract_phones(body_text)), "")
                if body_phone:
                    result["detailPhone"], result["phoneProbe"] = body_phone, "description_text"
                print(f"    📞 공고 본문 연락처: 전화 {'있음' if body_phone else '없음'}")
        result["httpStatus"] = http_status
        result["fetchOk"] = True
        result["fetchError"] = None
        return result
    except Exception as exc:
        print(f"    ⚠️  상세 수집 실패: {url} ({exc})")
        return {
            "deadline": None, "sections": {}, "hasApplyButton": False, "expiredBanner": False,
            "httpStatus": None, "detailTitle": "", "detailCompany": "", "detailLocationLabel": "", "detailSalary": "",
            "detailEducation": "", "detailExperience": "", "detailWorkType": "", "detailHeadcount": "",
            "detailWorkHoursFreeText": "", "detailWorkDaysFreeText": "",
            "detailEmployerLat": None, "detailEmployerLng": None, "detailEmployerContactAddress": "",
            "fetchOk": False, "fetchError": str(exc),
        }


def format_description(sections: dict, order: list[str] | None = None) -> str:
    # order 기본값(vieclam24h 3개 섹션명)은 기존 호출부와 100% 동일하게 유지 —
    # 2026-09-08 사용자 지시로 VietnamWorks 재사용을 위해 order를 인자로
    # 뺐을 뿐, 기존 동작은 그대로다(VietnamWorks는 "Quyền lợi" 대신 "Các
    # phúc lợi dành cho bạn"이라는 다른 이름을 쓰므로 build_vietnamworks_
    # job_record()가 다른 order를 넘긴다).
    order = order or ["Mô tả công việc", "Yêu cầu công việc", "Quyền lợi"]
    parts = []
    for key in order:
        if key in sections and sections[key]:
            content = str(sections[key]).strip()[:2000]
            parts.append(f"## {key}\n{content}")
    return "\n\n".join(parts)[:5000]


def _source_fields_from_sections(title: str, company: str, sections: dict, extras: tuple | list = ()) -> dict:
    """원문 근거 칸(source_text 등). 상세페이지에서 읽은 제목·회사·섹션 본문을 가공 없이(format_description의 2000자 절단 없이) 이어 붙인다."""
    body = "\n\n".join(f"{k}\n{str(v).strip()}" for k, v in (sections or {}).items() if v and str(v).strip())
    return source_fields(title, body, extras=(company, *extras))


@asynccontextmanager
async def browser_page():
    """One shared browser/page setup — used by the category crawl and the
    --dry-run-urls check alike, so none of them can drift
    from another in headers/viewport/stealth behavior."""
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-setuid-sandbox"],
        )
        page = await browser.new_page(
            viewport={"width": 1280, "height": 800},
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            locale="vi-VN",
        )
        await stealth_async(page)
        try:
            yield page
        finally:
            await browser.close()


def _compute_job_recruitment_regions(work_locations: list[dict]) -> list[str]:
    """공고 전체의 모집지역 라벨(local_jobs.recruitment_regions) — 2026-09-04
    사용자 지시: "공고 전체 모집지역은 근무지 행이 0건이어도 보존되어야 함."
    resolve_work_locations()가 걸러낸 이후(resolved_locations, address_
    accuracy=='exact_text'만 남김)가 아니라, split_work_locations()가 반환한
    원본 후보 전체(work_locations — region_only로 걸러지는 candidate나
    geocode 전부 실패하는 candidate도 포함)에서 뽑는다 — job_work_locations
    행이 하나도 안 생기는 경우에도 이 값만은 절대 사라지지 않는다.
    job_work_locations.matched_recruitment_regions(위치별로 실제 매칭된
    부분집합)와는 별개 — resolve_work_locations() 참고."""
    regions: list[str] = []
    for wl in work_locations:
        rp = wl.get("region_prefix")
        if rp and rp not in regions:
            regions.append(rp)
    return regions


# 공고 번호 칸은 화면에 보인 번호만: 버튼을 눌러 보인 번호(revealed) · 고용주가 공고 본문에 적은 번호(description_text).
# 화면에서 숨긴 페이지 자료 번호(#904 page_data)로 만든 상세 결과가 저장돼 가짜 번호 0111111111이 공개된 일(#6255, Lee 2026-11-18) — 출처를 모르면 쓰지 않는다.
SCREEN_PHONE_PROBES = ("revealed", "description_text")


def screen_phone(detail: dict) -> str:
    return (detail.get("detailPhone") or "") if detail.get("phoneProbe") in SCREEN_PHONE_PROBES else ""


def build_job_record(url: str, detail: dict, listing_hint: dict | None = None) -> dict:
    """표준 파이프라인의 단일 처리 함수: 상세페이지 수집 결과(detail) ->
    필수정보·상세주소 추출 -> 주소/좌표 정확도 판정 -> 지원 가능 여부 판정 ->
    공개 게이트까지 한 번에 결정한다. 신규 발견(카테고리 크롤), 이미 아는
    공고의 재방문, --dry-run-urls·--save-details로 지정한 단건 처리
    모두 이 함수 하나만 거친다 — 특정 job id/회사명으로 분기하는 코드는
    어디에도 없다.

    listing_hint: 카테고리 목록 카드에서 얻은 title/company/salary/logoUrl
    (있을 때만) — 상세페이지 자체 추출(detail.detailTitle 등)이 항상 우선이고,
    listing_hint는 그게 비어 있을 때의 보조 값일 뿐이다.

    실패/스킵은 절대 도시 중심 좌표나 데모 데이터로 메우지 않고 명시적으로
    구분해 반환한다:
    - `_pipeline_failed=True`: 상세페이지 자체를 못 읽음(_failure_stage=
      'detail_fetch', _failure_reason=예외 메시지) — 저장 단계에서 기존 데이터를
      덮어쓰지 않기 위한 신호.
    - `_skip=True`: 페이지는 읽었지만 정책상 저장하지 않는 정상적인 필터링
      (마감/블랙리스트/품질검증 실패) — `_skip_reason`/`_skip_detail`.
    - 둘 다 없으면 정상 레코드 — `_work_locations`/`_resolved_locations`/
      `_had_transient_geocode_failure`가 추가로 포함된다.
    """
    listing_hint = listing_hint or {}
    title = normalize_whitespace(detail.get("detailTitle") or listing_hint.get("title") or "")
    company = normalize_whitespace(detail.get("detailCompany") or listing_hint.get("company") or "")

    if not detail.get("fetchOk", True):
        return {
            "source_url": url, "title": title, "company": company,
            "_pipeline_failed": True, "_failure_stage": "detail_fetch",
            "_failure_reason": detail.get("fetchError"),
        }

    deadline = detail.get("deadline")  # 마감 지난 새 공고는 등록 입구가 원문과 함께 보류함에 남기고 등록하지 않는다(#973, ingest_gateway.ingest_job)
    # 2026-09-05 사용자 지시로 제거: 직급(팀장/부장/이사/대표)·고연봉·경력
    # 요건·전문성(IT/법률/의료/교육/부동산 등)만으로 정상 공고를 수집
    # 단계에서 제외하던 is_blacklisted() 체크를 삭제했다(실사례 오제외
    # 3건 — "Kế Toán Trưởng" 2건, "Trưởng Phòng Kinh Doanh..." 1건).
    # classify()는 이 제목들을 여전히 category='other'로 분류한다(7대
    # 카테고리 중 억지로 끼워맞추지 않기 위함일 뿐, 제외가 아님). 소비자
    # 대출 영업/전문 채권추심 제외는 이 체크와 완전히 별개인
    # job_quality.classify_money_job_exclusion()이 그대로 담당한다.

    # 2026-10-06 사용자 지시: 출처 사이트 CDN 로고(listing_hint["logoUrl"])는 저장하지 않는다.
    # 로고가 없는 회사에는 vieclam24h 자체 기본 로고가 들어가 출처 사이트를 노출했다. 화면은 회사명 이니셜.
    desc_text = format_description(detail.get("sections", {}))
    # 2026-10-06 사용자 지시: 본문이 없어도 원문 URL을 넣지 않는다(원본 채용사이트 연결 금지 — CLAUDE.md).
    description = f"[source:vieclam24h] {desc_text}" if desc_text else "[source:vieclam24h]"
    # 'Địa điểm làm việc' 섹션(있을 때만)에서 실제 근무지 주소를 추출한다.
    # 회사 개요/연락처 섹션(예: QTSC 본사 주소)은 이 heading 밑에 오지 않으므로
    # fetch_job_detail의 heading 경계 추출 자체가 혼입을 막는다.
    work_location_section = detail.get("sections", {}).get("Địa điểm làm việc", "")
    work_locations = split_work_locations(work_location_section, with_region=True)
    # 우선순위: 상세페이지 자체의 "Mức lương" 배지(구조화된 값, 가장 신뢰도 높음)
    # -> 목록 카드 salary(listing_hint, 카테고리 크롤에서만 존재) -> 본문 정규식
    # 추출(최후 수단 — 실측 확인: 10건 중 7건에서 배지 값과 다르거나 "Thỏa thuận"
    # 으로 잘못 대체됨, 예: 배지 "9 - 20 triệu" vs 정규식이 본문 중 무관한
    # "13.000.000đ" 한 토큰만 집어낸 경우).
    detail_salary = detail.get("detailSalary")
    listing_salary = listing_hint.get("salary")
    if normalize_whitespace(detail_salary):
        salary = normalize_salary(detail_salary)
    elif normalize_whitespace(listing_salary):
        salary = normalize_salary(listing_salary)
    else:
        salary = extract_salary_from_text(desc_text)

    # 분류: 제목 + 회사 + 본문 첫 300자 활용
    category = classify(title, company, desc_text)
    subcategory = classify_subcategory(category, title, company, desc_text)
    category, subcategory = map_to_new_taxonomy(category, subcategory)

    # 목록 카드 키워드 매칭이 실패했거나(빈 값) 값이 있어도 실제로는 location처럼
    # 보이지 않으면(예: 제목/급여/회사명 전체가 그대로 들어온 경우) 신뢰하지 않고,
    # 상세페이지 자체의 "Khu vực tuyển" 라벨 -> 제목+근무지 섹션 순으로 다시 찾는다.
    location_label = detail.get("detailLocationLabel") or listing_hint.get("location")
    location = normalize_location(
        location_label, detail_text=f"{title} {work_location_section}",
        title=title, company=company, salary=salary,
    )
    # 'Địa điểm làm việc' 섹션에 구조화된 주소가 없어도, 제목/본문에 여러
    # 지역명이 함께 언급되는 공고(예: "Bắc Ninh / Bình Dương / Long An /
    # Đà Nẵng")가 있다 — 이 경우 첫 지역 하나만 쓰면 나머지 근무지 정보가
    # 사라지므로, 발견된 지역 전부를 work_locations 후보로 남겨서 나중에
    # geocode.py가 각각의 근사 위치를 붙일 수 있게 한다(정확한 주소가
    # 아니므로 회사 본사 주소로 대체하지 않고, 지역명 자체를 그대로 저장).
    if not work_locations:
        mentioned_provinces = guess_work_location_provinces(title, desc_text)
        if len(mentioned_provinces) > 1:
            work_locations = [{"text": p, "region_prefix": p} for p in mentioned_provinces]
    # local_jobs.recruitment_regions(공고 전체 모집지역) — work_locations
    # 원본 후보 전체 기준이라 job_work_locations 행이 0건이어도 보존된다.
    job_recruitment_regions = _compute_job_recruitment_regions(work_locations)

    # 표준 파이프라인 4-7단계: 후보 분류 -> geocode/좌표 검증 -> 원문 좌표
    # 검증 -> 지원 경로 확인 -> 공개 게이트. 신규/기존 공고, 특정 id/회사명과
    # 무관하게 항상 동일하게 적용한다(예외 코드 없음).
    employer_coordinate = None
    if detail.get("detailEmployerLat") is not None and detail.get("detailEmployerLng") is not None:
        employer_coordinate = {
            "lat": detail["detailEmployerLat"],
            "lng": detail["detailEmployerLng"],
            "contact_address": detail.get("detailEmployerContactAddress") or "",
        }
    # 2026-08-09 첫 크롤러부터 빈칸 자리였다(전화 읽기를 만든 적 없음). 이제 화면에 보인 번호만(Lee 2026-11-18, screen_phone).
    employer_phone_value = screen_phone(detail)
    src_fields = _source_fields_from_sections(
        title, company, detail.get("sections", {}),
        extras=(listing_hint.get("salary"), detail.get("detailExperience"), detail.get("detailEducation"),
                detail.get("detailWorkType"), detail.get("detailHeadcount")))
    # 핵심 정보 사전 검사(Lee 2026-12-05 「크롤링 공통 규정」): 상세 원문을 받은 직후 마감·연락처를 등록 입구와 같은 공통 기준(job_criteria)으로 먼저 보고,
    # 걸리면 근무지 좌표 조회(외부 지도 API)를 하지 않는다 — 그 공고는 등록 입구가 원문과 함께 보류함에 남긴다(마감=rejected, 연락처 없음=review).
    # 이번 실행에서 위치를 판정하지 않았으므로 기존 공고의 근무지 줄·공개 칸을 이번 결과로 바꾸지 않게 기존 보호(일시 실패 표시)를 그대로 쓴다.
    core_hold = core_hold_reason({"application_deadline": deadline, "employer_phone": employer_phone_value,
                                  "description": description, "source_text": src_fields.get("source_text")}, TODAY)
    if core_hold:
        resolved_locations, had_transient_geocode_failure = [], True
    else:
        resolved_locations, had_transient_geocode_failure = resolve_work_locations(
            work_locations, employer_coordinate=employer_coordinate,
        )
    has_app_path = has_application_path(
        employer_phone_value, "", url,
        source_page_valid=(detail.get("httpStatus") in (200, None) and not detail.get("expiredBanner")),
        has_apply_affordance=bool(detail.get("hasApplyButton")),
        contact_text=description,
    )
    # 2026-09-05 최종 제품 정책(사용자 지시, 2026-09-04 "모든 근무지 C1 검증
    # 필수" 정책을 대체): 공개 가능 = 유효한 지원 경로 + 근무지 또는 모집지역
    # 정보가 하나 이상 존재. 좌표 검증(source_verified)/좌표 정확도
    # (coordinate_accuracy)는 더 이상 공개 여부를 막지 않는다 — 지도 표시
    # 방식과 거리검색 자격만 결정한다(job_work_locations.location_verified/
    # coordinate_accuracy로 프론트가 판단, src/lib/jobCoords.ts 참고).
    # resolved_locations는 이제 'exact'뿐 아니라 'region_only'(구체적 장소
    # 신호는 없지만 실제 지역명은 있는 텍스트)도 포함한다(resolve_work_
    # locations()가 더 이상 region_only를 버리지 않음) — job_recruitment_
    # regions는 근무지 후보가 0건이어도(원문 어딘가 언급된 지역명만으로도)
    # 채워질 수 있다. 이 둘을 OR로 합쳐야 "근무지 텍스트도 없고 모집지역도
    # 전혀 언급 안 된" 진짜 위치 정보 0건 케이스만 no_address_text가 된다.
    has_location_or_region = len(resolved_locations) > 0 or len(job_recruitment_regions) > 0
    should_publish, gate_reason = gate_auto_publish(
        has_location_or_region=has_location_or_region,
        has_application_path_=has_app_path,
    )

    # local_jobs에 실제로 존재하는 컬럼인데도 크롤러가 지금까지 전혀 채우지
    # 않던 6개 필드 — information_schema.columns로 직접 확인한 실제 컬럼명과
    # 프론트(JobDetail.tsx)의 실제 렌더링 라벨을 기준으로 매핑했다(컬럼명만
    # 보고 추측하지 않음 — 예: DB 컬럼명은 "preference"지만 프론트에서는
    # "Kinh nghiệm"(경력) 라벨로 표시되고, "work_period"는 "Thời hạn"이
    # 아니라 "Hình thức làm việc"(근무형태) 라벨로 표시된다):
    #   preference   <- 상세페이지 "Yêu cầu kinh nghiệm" 표 값 (경력)
    #   education    <- 상세페이지 "Trình độ" 배지 값 (학력)
    #   work_period  <- 상세페이지 "Hình thức làm việc" 표 값 (근무형태)
    #   num_hires    <- 상세페이지 "Số lượng tuyển" 표 값 (모집인원)
    #   hours        <- 본문 자유 텍스트 best-effort (근무시간) — 이 사이트는
    #                   "Thông tin chung" 표에 근무시간을 구조화된 필드로 두지
    #                   않는다(실측 확인) — 대부분 원문 자체에 없다.
    #   work_days    <- 본문 자유 텍스트 best-effort (근무일) — 위와 동일한 이유.
    # "근무기간"(계약기간) 개념은 local_jobs에 대응 컬럼이 아예 없다 —
    # 이번 라운드는 migration을 실행하지 않으므로 채우지 않는다(별도 초안만
    # 작성해 보고).
    preference_value = normalize_whitespace(detail.get("detailExperience")) or None
    education_value = normalize_whitespace(detail.get("detailEducation")) or None
    work_period_value = normalize_whitespace(detail.get("detailWorkType")) or None
    num_hires_value = normalize_whitespace(detail.get("detailHeadcount")) or None
    hours_value = normalize_whitespace(detail.get("detailWorkHoursFreeText")) or None
    work_days_value = normalize_whitespace(detail.get("detailWorkDaysFreeText")) or None

    job = {
        "title": title,
        "company": company,
        "location": location,
        "salary": salary,
        "description": description,
        "category": category,
        "subcategory": subcategory,
        "posted_at": TODAY,
        "urgent": detect_explicit_urgent_hiring(title, description),
        "employer_phone": employer_phone_value,
        "application_deadline": deadline,
        "active": should_publish,
        "origin": "crawler",
        "admin_hidden": False,
        "image_url": None,  # 출처 사이트 로고는 저장하지 않음(2026-10-06)
        **src_fields,
        "source_url": url,
        # local_jobs 실제 컬럼(migration 0015로 추가됨) — insert/update 양쪽
        # 경로에서 항상 함께 저장된다(과거엔 insert 경로에서 publish_gate_reason이
        # 저장 안 되던 결함이 있었음 — 이 함수로 통합하며 같이 고쳐짐).
        "publish_gate_reason": gate_reason,
        "crawler_version": CRAWLER_VERSION,
        "preference": preference_value,
        "education": education_value,
        "work_period": work_period_value,
        "num_hires": num_hires_value,
        "hours": hours_value,
        "work_days": work_days_value,
    }
    # local_jobs.recruitment_regions 컬럼은 migration 0018로 2026-09-04
    # 운영 DB에 이미 추가됨 — 이제 실제 컬럼 키로도 채워서 insert_payload/
    # UPDATE_TRACKED_FIELDS(job_quality.py) 양쪽 경로 모두에 실제로
    # 저장되게 한다. "_job_recruitment_regions"(디버깅/JSON 덤프용,
    # "_"로 시작해 insert/update payload에서는 자동 제외됨)는 그대로 유지 —
    # 두 값은 항상 같은 내용이다.
    job["_core_hold"] = core_hold  # 핵심 정보 사전 검사에 걸린 사유(없으면 None) — 위치 조회를 건너뛴 공고 표시(수집 요약의 유효 실적 구분)
    job["_job_recruitment_regions"] = job_recruitment_regions
    # 공식 직업코드(R8)는 받는 곳(api/intake)이 AI로 읽어 채운다(Lee 2026-12-09)
    job["recruitment_regions"] = job_recruitment_regions or None
    quality_errors = validate_job_payload(job, source="vieclam24h", today=TODAY)
    if quality_errors:
        job["_skip"] = True
        job["_skip_reason"] = "quality_invalid"
        job["_skip_detail"] = ", ".join(quality_errors)
        return job

    # local_jobs 컬럼이 아닌 임시 필드 — upsert_job_record()가 job_work_locations
    # 동기화에만 쓰고 local_jobs 페이로드에서는 제거한다.
    job["_work_locations"] = work_locations
    job["_resolved_locations"] = resolved_locations
    job["_had_transient_geocode_failure"] = had_transient_geocode_failure
    # 검증/보고 전용 — DB에는 저장되지 않는다(local_jobs에 필드별 추출 상태를
    # 남길 컬럼이 없음 — 필요하면 별도 migration 승인 후 추가). 'extracted'는
    # 실제 값을 찾음, 'not_found'는 이번 페이지에서 못 찾음(원문에 없는 것인지
    # 파서가 놓친 것인지는 실제 원문을 봐야 구분 가능 — 이 세션의 20건 감사에서
    # 사람이 교차검증).
    job["_field_extraction_status"] = {
        "preference": "extracted" if preference_value else "not_found",
        "education": "extracted" if education_value else "not_found",
        "work_period": "extracted" if work_period_value else "not_found",
        "num_hires": "extracted" if num_hires_value else "not_found",
        "hours": "extracted" if hours_value else "not_found",
        "work_days": "extracted" if work_days_value else "not_found",
    }
    return job


def _cty_kda_parse(raw_text: str) -> dict:
    """Call the authenticated server parser. Never log the token or raw text."""
    import urllib.request
    endpoint = os.getenv("CTY_KDA_PARSER_URL", "")
    token = os.getenv("CTY_KDA_PARSER_TOKEN", "")
    if not endpoint.startswith("https://") or not token:
        raise RuntimeError("CTY_KDA parser endpoint/token not configured")
    payload = json.dumps({"raw_text": raw_text}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        endpoint, data=payload, method="POST",
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
    )
    with urllib.request.urlopen(request, timeout=55) as response:
        output = json.load(response)
    if not isinstance(output, dict) or not isinstance(output.get("violations"), list):
        raise RuntimeError("CTY_KDA parser response invalid")
    return output


# 전체 수집이 받은 상세 결과를 그대로 남기는 곳(--confirm-full-crawl --save-details-to, 2026-11-26 #1071·#701).
# 예전에는 상세 결과를 버려서, 보관 단계가 같은 공고를 사이트에 다시 접속해 받았다(11-26 실행 45811184938에서 그 두 번째 접속이 58분 멈춤).
DETAILS_SINK: list[dict] | None = None


async def process_job_url(page, url: str, listing_hint: dict | None = None) -> dict:
    """디스커버리 방식과 무관한 단일 진입점 — 카테고리 크롤이 새로 찾은 URL,
    재크롤에서 다시 만난 이미 아는 URL, --dry-run-urls로 지정한
    URL 모두 이 함수 하나로 상세 수집 + build_job_record를 거친다."""
    detail = await fetch_job_detail(page, url)
    read_at = datetime.now(timezone.utc).isoformat()  # 원문(상세)을 읽어 낸 시각 — 저장 단계가 나중에 받는 곳으로 넘길 때 그대로
    if DETAILS_SINK is not None:
        # listing_location: 목록 카드 근무지 — 이미 본 공고 상태 파일을 보관 자료(30일)로 다시 만들 수 있게(seen_keys_from_details)
        loc = (listing_hint or {}).get("location")
        DETAILS_SINK.append({"url": url, "detail": detail, "read_at": read_at, **({"listing_location": loc} if loc else {})})
    return {**await job_from_detail(url, detail, listing_hint), "_read_at": read_at}


async def job_from_detail(url: str, detail: dict, listing_hint: dict | None = None) -> dict:
    """상세페이지 수집 결과(detail) → 공고 기록. 사이트 접속 없음 — VPS가 받은 detail을 GitHub 서버가
    검증·저장할 때(Lee 2026-11-17 #884 B안)도 같은 처리(build_job_record)를 거친다."""
    job = build_job_record(url, detail, listing_hint)
    # Opt-in only until the parser output has a reviewed persistence mapping.
    # The parsed object is ephemeral/private and excluded from DB payloads by underscore prefix.
    if os.getenv("CTY_KDA_PARSER_ENABLED") == "true" and not job.get("_pipeline_failed") and not job.get("_skip"):
        raw = job.get("source_text") or job.get("description") or ""
        if not raw.strip():
            job["_pipeline_failed"] = True
            job["_failure_stage"] = "cty_kda_parse"
            job["_failure_reason"] = "source text missing"
        else:
            try:
                job["_cty_kda_parsed"] = await asyncio.to_thread(_cty_kda_parse, raw)
                if job["_cty_kda_parsed"]["violations"]:
                    job["_pipeline_failed"] = True
                    job["_failure_stage"] = "cty_kda_guard"
                    job["_failure_reason"] = "parser violations require review"
            except Exception:
                job["_pipeline_failed"] = True
                job["_failure_stage"] = "cty_kda_parse"
                job["_failure_reason"] = "parser unavailable or invalid"
    return job


def _select_sample_window(unique_raw: list[dict], offset: int, limit: int) -> list[dict]:
    """중복 제거된 후보 목록에서 [offset, offset+limit) 구간만 골라낸다.

    2026-09-08 사용자 지시로 신설 — --sample-limit(최대 10, 기존 안전장치
    그대로 유지)만으로 여러 번 나눠 실행하면, 매번 같은 카테고리 페이지의
    같은 상위 후보만 반복 처리돼(실측 확인: 동일 명령 재실행 시 신규 0건)
    서로 다른 공고 20개를 모을 수 없었다. --sample-offset으로 이미 처리한
    상위 후보를 건너뛰면(예: 1차 offset=0/limit=10, 2차 offset=10/limit=10)
    두 배치가 서로 다른 후보를 처리하게 된다. 순수 슬라이싱이라 독립적으로
    단위 테스트 가능하도록 crawl_vieclam24h() 밖으로 분리했다."""
    return unique_raw[offset:offset + limit]


import seen_state  # noqa: E402
from seen_state import DAILY_CAP, SEEN_DAYS, daily_allowance, load_seen_hrefs, opened_today, remember_seen_hrefs  # noqa: E402,F401 — 수집원 공통(sites_extract와 같은 상태 파일 형식)


def candidate_key(card: dict, seen_file: str = "") -> str:
    """이미 본 공고 열쇠 = 원문 주소 + 목록 카드의 근무지 표시(정규화). 같은 글에 근무지가 새로 붙으면 카드 표시가 바뀌어 다시 수집한다
    (「지점별 독립 공고」 — 원본 식별자+위치). 상태 파일이 없으면 기존처럼 주소만."""
    if not seen_file:
        return card["href"]
    return f"{card['href']}|{location_identity(card.get('location')) or ''}"


def seen_keys_from_details(details: list[dict]) -> list[str]:
    """GitHub 수집 보관 자료(details.json, 30일)에서 이미 본 공고 열쇠를 다시 만든다 — VPS 상태 파일을 잃었을 때 복구·대조용.
    예전 보관분에는 근무지 칸이 없어 주소만 열쇠가 되므로 그 공고는 다시 수집된다(누락 아닌 쪽)."""
    keys = []
    for d in details or []:
        href = canonical_source_url(d.get("url")) or d.get("url")
        if href:
            keys.append(candidate_key({"href": href, "location": d.get("listing_location")}, "on"))
    return keys


def _filter_new_only_candidates(candidates: list[dict], existing_hrefs: set[str], limit: int, key=None) -> list[dict]:
    """--new-only 모드 전용 후보 선별 — candidates를 순서대로 보면서 이미
    DB에 있는 href(existing_hrefs에 있는 것)는 결과에서 완전히 제외한다
    (그 후보는 상세 페이지 수집·주소 처리·업데이트를 아예 하지 않고 즉시
    건너뛴다 — crawl_vieclam24h()가 이 함수가 돌려준 목록에만 상세 수집을
    수행하므로). 새 href만 limit개에 도달할 때까지 모으고, limit개를
    채우는 즉시 멈춘다 — 뒤에 남은 candidates는 더 보지 않는다(배치
    중간이라도 정확히 종료). candidates에 새 href가 limit개보다 적으면
    있는 만큼만 반환한다(예외 없음).

    2026-09-08 사용자 지시로 신설 — 기존 --sample-limit/--sample-offset은
    "이미 처리한 후보"도 그대로 다시 상세 수집·주소 처리했다(실측: 신규
    13건을 모으려고 실행한 배치들에서 업데이트 17건이 함께 발생). 순수
    한 신규 수집만 필요할 때는 이미 있는 공고를 건드리지도, 그 주소 처리
    비용(Geoapify 호출 등)을 치르지도 않아야 한다."""
    selected = []
    for c in candidates:
        if (key(c) if key else c["href"]) in existing_hrefs:
            continue
        selected.append(c)
        if len(selected) >= limit:
            break
    return selected


REGION_WORDS_BY_LIST = {
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=B%E1%BA%AFc+Ninh": ("Bắc Ninh", "Bắc Giang"),
    "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=B%E1%BA%AFc+Giang": ("Bắc Ninh", "Bắc Giang"),
    "https://vieclam24h.vn/viec-lam-bac-ninh.html": ("Bắc Ninh", "Bắc Giang"),
    "https://vieclam24h.vn/viec-lam-bac-giang.html": ("Bắc Ninh", "Bắc Giang"),
}


# 시험 수집(Lee 2026-11-29 "검색어·조건을 바꿔가며"): 같은 사이트 검색 주소(브랜드 검색과 같은 형식)이면 목록에 없는 키워드도 --only-category-url로 받는다.
# 이 시험 검색은 박닌·박장 공고를 찾는 것이라 같은 지역 거르기(기본 지역 단어)를 거친다. CATEGORY_URLS에 이미 있는 검색(브랜드 검색 등)은 그대로.
SEARCH_URL_RE = re.compile(r"^https://vieclam24h\.vn/tim-kiem-viec-lam-nhanh\?q=[A-Za-z0-9%+._-]{1,160}$")
DEFAULT_REGION_WORDS = ("Bắc Ninh", "Bắc Giang")


def region_words_for(url: str) -> tuple[str, ...] | None:
    if url in REGION_WORDS_BY_LIST:
        return REGION_WORDS_BY_LIST[url]
    if url not in CATEGORY_URLS and SEARCH_URL_RE.match(url or ""):
        return DEFAULT_REGION_WORDS
    return None


def region_cards(url: str, raw: list[dict]) -> list[dict]:
    """지역 목록 주소는 카드의 지역(location)이 그 지역인 것만 남긴다 — 목록 화면이 전국 공고를 섞어 돌려주기 때문(2026-11-29).
    지역 단어가 없는 목록은 그대로. 지역이 카드에 안 보이는 글은 지역 확인이 안 되므로 지역 목록에서는 뺀다."""
    words = region_words_for(url)
    if not words:
        return raw
    return [j for j in raw if any(w in (j.get("location") or "") for w in words)]


def location_histogram(raw: list[dict]) -> str:
    """목록 카드의 지역 분포(지역 이름 개수만) — 지역 목록이 실제로 그 지역을 돌려주는지 로그로 보기 위함."""
    counts: dict[str, int] = {}
    for j in raw:
        key = (j.get("location") or "(지역 없음)")[:40]
        counts[key] = counts.get(key, 0) + 1
    return ", ".join(f"{k} {v}" for k, v in sorted(counts.items(), key=lambda kv: -kv[1])[:8])


async def crawl_vieclam24h(target_count: int | None = None, offset: int = 0, new_only: bool = False, category_urls: list[str] | None = None) -> list[dict]:
    """target_count가 주어지면 전역 TARGET_COUNT 대신 그 값으로 이번 실행의
    수집 상한을 대체한다 — 2026-09-06 사용자 지시로 추가(--sample-limit
    CLI 옵션이 이 값을 넘겨준다. 과거 실수로 --confirm-full-crawl 없이
    일반 실행이 곧바로 전체 운영 크롤(200건 이상 수집)을 시작해버린 사고의
    재발 방지 — 실제 크롤 동작을 소규모로 직접 검증할 안전한 경로).

    offset(2026-09-08 사용자 지시로 추가, --sample-offset이 넘겨줌): 중복
    제거된 후보 목록에서 이 개수만큼 건너뛴 뒤부터 target_count개를 고른다
    — _select_sample_window() 참고. 카테고리 페이지 수집 자체도 offset+limit
    개를 채울 때까지 계속해야 하므로(안 그러면 건너뛸 후보조차 못 모음),
    아래 루프의 중단 조건도 offset을 반영한다.

    new_only(2026-09-08 사용자 지시로 추가, --new-only가 넘겨줌, offset과
    동시 사용 불가 — resolve_cli_mode()가 미리 차단): True면 offset/
    _select_sample_window() 대신 _filter_new_only_candidates()로 이미
    DB에 있는 href는 상세 수집 전에 완전히 걸러내고, target_count(=신규
    목표 건수)개의 새 후보만 상세 수집한다. 카테고리 페이지 수집도 "raw
    개수"가 아니라 "이미 걸러낸 신규 개수"가 목표에 도달할 때까지
    계속한다(그래야 이미 아는 후보가 앞쪽에 많아도 목표만큼 신규를 찾을
    때까지 CATEGORY_URLS를 계속 훑는다 — 새 URL을 추가하지 않고 기존
    목록 안에서만 더 훑는다는 점에서 범위 확장이 아니다)."""
    limit = target_count if target_count is not None else TARGET_COUNT
    fetch_ceiling = offset + limit
    existing_hrefs = set(load_existing_lookup_maps()[0].keys()) if new_only else set()
    # DB 없는 정기 수집(VPS, #1173 저장 중단 중)은 '이미 본 공고'를 DB에서 못 읽어 매일 같은 공고를 다시 상세 수집했다
    # (2026-11-28~12-01 슬롯 7회 결과 59건 중 고유 38건, 21건이 두 번 수집). 기존 --new-only 거르기(_filter_new_only_candidates)를
    # 그대로 쓰되, 이미 본 주소는 VPS 상태 파일(CRAWL_SEEN_FILE, Facebook 상태 폴더와 같은 ~/jobi-crawler-state 아래)에서 읽는다(최근 SEEN_DAYS일만).
    seen_file = os.path.expanduser(os.environ.get("CRAWL_SEEN_FILE", "")) if supabase is None and not new_only else ""
    if seen_file:
        existing_hrefs = load_seen_hrefs(seen_file)
        print(f"  이미 본 공고(최근 {SEEN_DAYS}일): {len(existing_hrefs)}건 — 상세 수집에서 뺌")
        # 하루 상세 상한은 수집원 전체 합산(Lee 2026-12-03): 모든 수집원 상태 파일의 오늘 줄 수로 센다(seen_state, 새 수집원 sites_extract와 같은 함수).
        # 이 수집원 몫은 CRAWL_DAILY_SHARE(기본 20 = 지금과 같음 — 배분은 대표 결정, #1173).
        group = os.path.basename(os.path.dirname(seen_file))
        allowed = daily_allowance(group, int(os.environ.get("CRAWL_DAILY_SHARE") or DAILY_CAP))
        print(f"  오늘 연 상세(수집원 전체): {opened_today()}/{DAILY_CAP}{'' if seen_state.CAP_ENABLED else ' (하루 상한 해제 — 시험 기간)'} · 이번 수집 최대 {min(limit, allowed)}건")
        limit = min(limit, allowed)
        if limit <= 0:
            return []
    use_new = new_only or bool(seen_file)
    async with browser_page() as page:
        all_raw = []
        seen_hrefs = set()
        pages_opened = pages_empty = 0

        # category_urls(--only-category-url): 기존 목록 중 한 곳만 훑는다 — 하루 20건 안에서는 앞쪽 목록만 닿아 박닌·박장 목록(CATEGORY_URLS 뒤쪽)은 한 번도 안 읽혔다.
        for cat_url in (category_urls or CATEGORY_URLS):
            if use_new:
                new_so_far = sum(1 for j in all_raw if candidate_key(j, seen_file) not in existing_hrefs)
                if new_so_far >= limit:
                    break
            elif len(all_raw) >= fetch_ceiling:
                break
            raw = await crawl_category(page, cat_url)
            page_empty = not raw  # 지역 거르기 전 기준 — 지역 일치 0건을 목록 접근 실패(listing_failure)로 세지 않는다
            if region_words_for(cat_url):
                before = len(raw)
                print(f"    목록 지역 분포: {location_histogram(raw)}")
                raw = region_cards(cat_url, raw)
                print(f"    지역 목록 일치: {len(raw)}/{before}개")
            pages_opened += 1
            pages_empty += 1 if page_empty else 0
            for j in raw:
                if j["href"] not in seen_hrefs:
                    seen_hrefs.add(j["href"])
                    all_raw.append(j)

        problem = listing_failure(pages_opened, pages_empty)
        if problem:
            raise SystemExit(problem)

        # 중복 제거
        seen_titles = set()
        unique_raw = []
        for j in all_raw:
            key = (*canonical_job_key(j["title"], j.get("company", "")), location_identity(j.get("location")))
            if key not in seen_titles:
                seen_titles.add(key)
                unique_raw.append(j)
        if use_new:
            unique_raw = _filter_new_only_candidates(unique_raw, existing_hrefs, limit, key=(lambda c: candidate_key(c, seen_file)))
        else:
            unique_raw = _select_sample_window(unique_raw, offset, limit)

        # 각 공고: 상세 수집 -> 필수정보/주소 추출 -> 판정까지 build_job_record
        # 하나로 처리(신규 발견 여부와 무관 — 저장 단계에서만 신규/기존을 가른다).
        print(f"\n  📋 상세 페이지 수집 중 ({len(unique_raw)}개)...")
        jobs = []
        skipped = 0
        done_hrefs: set[str] = set()
        for idx, j in enumerate(unique_raw):
            job = await process_job_url(page, j["href"], listing_hint=j)
            if not job.get("_pipeline_failed"):
                done_hrefs.add(j["href"])  # 상세를 받아 판정까지 끝난 공고(품질 스킵 포함)

            if job.get("_skip"):
                skipped += 1
                if job["_skip_reason"] == "quality_invalid":
                    print(f"    ⏩ 품질 스킵: {job.get('title', '')[:70]} ({job.get('_skip_detail')})")
                continue
            if job.get("_pipeline_failed"):
                skipped += 1
                continue
            if not job.get("active"):
                print(f"    🔒 공개 보류({job.get('publish_gate_reason')}): {job.get('title', '')[:70]}")

            jobs.append(job)
            if (idx + 1) % 20 == 0:
                print(f"    {idx + 1}/{len(unique_raw)}개 완료 (제외: {skipped}개)")

        if seen_file:
            # 상세 수집에 성공한 공고만 '본 공고'로 남긴다(수집 실패·중단된 공고는 다음 슬롯에서 다시 시도 — 누락 없음).
            remember_seen_hrefs(seen_file, [candidate_key(c, seen_file) for c in unique_raw if c["href"] in done_hrefs])
        return jobs


# ═══════════════════════════════════════════════════════════════════
# VietnamWorks 크롤러 — 2026-09-08 사용자 지시로 신설.
#
# docs/CRAWLER_BASELINE.md에 기록된 기존 공통 저장·주소 판정 로직
# (resolve_work_locations/upsert_job_record/save_to_supabase/geocode
# 캐스케이드/공개 게이트/품질 검증)을 그대로 재사용하고, VietnamWorks
# 고유의 목록·상세 페이지 추출 부분만 새로 추가한다 — vieclam24h 크롤
# 경로(crawl_vieclam24h/crawl_category/fetch_job_detail/build_job_record)는
# 이 신설 코드로 인해 전혀 바뀌지 않는다.
# ═══════════════════════════════════════════════════════════════════

VIETNAMWORKS_CATEGORY_URLS = [
    "https://www.vietnamworks.com/tim-viec-lam",
]


async def crawl_vietnamworks_category(page, url: str) -> list[dict]:
    """crawl_category()의 VietnamWorks 버전 — 목록 카드(.view_job_item) 구조가
    실측으로 확인됨: 카드 전체 텍스트가 항상 "제목\\n회사\\n급여\\n근무지" 4줄
    (근무지가 여러 곳이면 쉼표로 나열된 한 줄) 순서로 렌더링된다. 이 location
    줄은 목록 카드의 힌트일 뿐 — 실제 저장에 쓰는 근무지는 항상 상세페이지의
    "Địa điểm làm việc" 구조화 섹션(fetch_vietnamworks_job_detail)이다."""
    print(f"  📄 로딩: {url}")
    await page.goto(url, wait_until="domcontentloaded", timeout=30000)
    await page.wait_for_timeout(3000)

    for _ in range(3):
        await page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
        await page.wait_for_timeout(1500)

    raw_jobs = await page.evaluate("""() => {
        const items = []
        const seen = new Set()
        document.querySelectorAll('.view_job_item').forEach(card => {
            const a = card.querySelector('a[href*="-jv"]')
            if (!a) return
            const href = a.getAttribute('href') || ''
            if (!href) return
            const fullHref = href.startsWith('http') ? href : 'https://www.vietnamworks.com' + href
            if (seen.has(fullHref)) return
            seen.add(fullHref)
            const lines = (card.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean)
            if (!lines[0] || lines[0].length < 5) return
            const title = lines[0]
            const company = lines[1] || ''
            const salary = lines[2] || ''
            const location = lines[3] || ''
            items.push({ title, company, salary, location, href: fullHref })
        })
        return items
    }""")

    print(f"    수집: {len(raw_jobs)}개")
    return raw_jobs


def _vietnamworks_location_candidates(location_lines: list[str]) -> list[dict]:
    """VietnamWorks 상세페이지의 "Địa điểm làm việc" 컨테이너에서 얻은 원문
    줄 목록(각 줄이 근무지 하나 — fetch_vietnamworks_job_detail 참고)을
    resolve_work_locations()가 바로 받을 수 있는 candidates_with_region
    형태로 변환한다.

    split_work_locations()의 정제 로직(빈 줄/5자 미만/노이즈/셔틀버스 문구
    제거, 중복 제거, 최대 개수 제한)을 그대로 재사용하기 위해 각 줄을
    "• "로 이어붙여 그 함수에 넘긴다 — vieclam24h처럼 "<지역>:" 접두사가
    원문에 없으므로 with_region=True는 쓰지 않고(전부 region_prefix=None이
    될 뿐이라 무의미), 정제된 텍스트마다 별도로 guess_province_from_text()로
    지역명을 찾는다(2026-09-08 사용자 지시 — job_quality._PROVINCE_ALIASES에
    영어 표기 성·시 별칭을 추가해 "Hanoi" 같은 영어 주소도 인식되게 함).
    지역명을 못 찾으면(원문에 알려진 성·시 이름이 전혀 없음) region_prefix는
    None으로 두고, 이는 아래 build_vietnamworks_job_record()의
    _enforce_region_confirmed_before_success()가 "지역 미확정 시 success
    금지" 기준(CRAWLER_BASELINE.md 기준 4)을 적용하는 신호가 된다."""
    blob = "\n".join(f"• {line}" for line in location_lines if normalize_whitespace(line))
    cleaned_texts = split_work_locations(blob, with_region=False)
    return [
        {"text": text, "region_prefix": guess_province_from_text(text)}
        for text in cleaned_texts
    ]


def _vietnamworks_title_extra_regions(title: str, structured_texts: list[str]) -> list[str]:
    """구조화된 "Địa điểm làm việc" 목록(structured_texts)에 없는, 제목에서만
    언급된 지역을 "별도 근거"로 골라낸다 — 2026-09-08 사용자 지시 3번("제목·
    본문의 추가 지역은 별도 근거로 기록한다. 충돌하거나 행정구역 개편 여부가
    불명확하면 임의로 위치를 추가·삭제·확정하지 않는다").

    guess_all_provinces_from_text()가 이미 알려진 성·시 이름(job_quality.
    LISTING_CITY_KEYWORDS/_PROVINCE_ALIASES)만 인식하므로, 통합·개편 여부가
    불분명한 지명(예: 그 목록에 아예 없는 "Bạc Liêu" — 실측 확인: SPX
    EXPRESS 공고 제목엔 있지만 구조화 필드엔 없었다)은 애초에 인식되지
    않아 이 함수도 반환하지 않는다 — 이것이 정상 동작이다(모르는 지명을
    임의로 추정해 확정하지 않음). 반환값은 DB에 저장되지 않고 크롤 로그에만
    출력된다(job_work_locations/recruitment_regions 어디에도 자동 반영
    안 됨) — 사람이 검토할 근거로만 남긴다."""
    structured_regions = {
        guess_province_from_text(text) for text in structured_texts if guess_province_from_text(text)
    }
    title_regions = guess_work_location_provinces(title, "")
    return [r for r in title_regions if r not in structured_regions]


def _enforce_region_confirmed_before_success(resolved_locations: list[dict]) -> list[dict]:
    """VietnamWorks 전용 안전장치(2026-09-08 사용자 지시 5번, CRAWLER_
    BASELINE.md 기준 3/4) — geocode._region_text_matches()는
    expected_region_text가 None이면 지역 검증 자체를 건너뛰고 무조건
    통과시킨다(geocode.py 기존 동작, 변경하지 않음). vieclam24h는 원문이
    항상 "<지역>:" 접두사를 제공해 이 경로를 사실상 타지 않지만,
    VietnamWorks 주소는 지역명을 하나도 인식 못 할 수 있다(예: 영어 표기
    성·시 별칭에도 없는 지명, 또는 매우 드문 오탈자) — 이 경우
    resolve_work_locations()가 반환한 행의 matched_recruitment_regions가
    비어 있다(그 행을 만든 candidate 전부 region_prefix=None이었다는 뜻,
    resolve_work_locations() 내부 로직 참고).

    지역을 하나도 확정하지 못한 행이 geocode_status='success'로 나왔다면
    — 실제로는 어느 성·시인지도 모르는 좌표를 우연한 수렴만으로 성공
    처리한 것이므로 — lat/lng을 지우고 실패로 되돌린다. resolve_work_
    locations()/geocode.py 자체는 전혀 수정하지 않고, 그 출력만 보고
    판단하는 순수 후처리라 vieclam24h 경로에는 전혀 영향이 없다(vieclam24h는
    이 함수를 호출하지 않음)."""
    result = []
    for row in resolved_locations:
        if row.get("geocode_status") == "success" and not row.get("matched_recruitment_regions"):
            row = {
                **row,
                "lat": None,
                "lng": None,
                "geocode_status": "failed",
                "coordinate_accuracy": "unresolved",
                "source_verified": False,
                "address_evidence": (
                    (row.get("address_evidence") or "")
                    + " — 지역(성·시)을 확인할 수 없어 success로 확정하지 않음(CRAWLER_BASELINE.md 기준 4)"
                ),
            }
        result.append(row)
    return result


async def fetch_vietnamworks_job_detail(page, url: str) -> dict:
    """VietnamWorks 상세페이지 단일 수집 함수 — fetch_job_detail()과 동일한
    역할이지만 이 사이트의 실제 DOM 구조에 맞춰 새로 작성됐다(2026-09-08
    사용자 지시로 신설, VietnamWorks 사전 조사에서 실측 확인된 구조 그대로):
    - 제목: h1
    - 회사명: "/nha-tuyen-dung/" 링크 텍스트(vieclam24h의 "-ntd" 패턴과 같은
      방식 — 첫 후보가 "..."로 잘린 경우 다음 후보를 우선)
    - 마감일: JSON-LD(schema.org JobPosting)의 validThrough — 실측 확인:
      화면에 보이는 "Hết hạn trong N ngày"(상대 표현)과 날짜가 일치했다.
      절대 날짜가 필요한데 화면에는 상대 표현만 있어 이 필드만 JSON-LD를
      쓴다(다른 필드는 전부 화면에 실제로 보이는 DOM 텍스트만 사용).
    - 근무지("Địa điểm làm việc"): 헤딩 바로 다음 컨테이너의 "직계 자식"
      각각이 근무지 하나(실측 확인: 단일 근무지는 자식 1개, 다중 근무지는
      자식 N개 — vieclam24h처럼 <li> 목록이 아니라 <div> 목록). **주의**:
      JSON-LD의 jobLocation.address.streetAddress는 이 화면 텍스트와 실제로
      다른 값을 가진 사례가 실측으로 확인됐다(예: 화면 "No. 2 Nguyen Thi
      Due Street, Yen Hoa Ward" vs JSON-LD "219 Trung Kinh Street, Cau Giay
      District" — 같은 공고인데 서로 다름). 화면에 실제로 보이는 값이
      사용자가 보는 정보이므로 이 함수는 JSON-LD 주소를 절대 쓰지 않고
      DOM 텍스트만 근무지로 채택한다."""
    try:
        response = await page.goto(url, wait_until="domcontentloaded", timeout=20000)
        http_status = response.status if response else None
        # 2026-09-08 실측 발견(canary 실행 중 재현) — 이 사이트는 상세페이지를
        # 여러 단계로 나눠 그린다: domcontentloaded 직후엔 h1/일부 섹션만 있고,
        # "Các phúc lợi dành cho bạn"/"Thông tin việc làm"/"Địa điểm làm việc"는
        # 그 뒤에(실측: navigation 히스토리가 있는 페이지에서 약 3초 후) 별도로
        # 렌더링된다. 고정 2초 대기만으로는 "Địa điểm làm việc" 렌더링 전에
        # 읽어버려 근무지가 통째로 빈 값으로 저장되는 결함이 실제로 재현됐다
        # (job_id=4626 "Senior CAD Engineer" — 실제로는 근무지가 있는데
        # no_address_text로 저장됨). "Thông tin việc làm"이 항상 근무지
        # 섹션 바로 앞에 함께 나타나므로(실측 확인) 이 헤딩이 나타날 때까지
        # 최대 8초 폴링하고, 그래도 없으면(원문 자체에 이 섹션이 없는 드문
        # 경우) 타임아웃만 조용히 넘기고 있는 그대로 계속 진행한다 — 이 대기
        # 실패 자체를 fetchOk=False로 처리하지 않는다(vieclam24h와 동일한
        # 원칙: 못 찾은 섹션은 빈 값일 뿐, 페이지 전체를 실패로 보지 않음).
        try:
            await page.wait_for_function(
                "() => Array.from(document.querySelectorAll('h2,h3,h4'))"
                ".some(h => h.innerText.trim() === 'Thông tin việc làm')",
                timeout=8000,
            )
        except Exception:
            pass
        result = await page.evaluate("""(expiredPatterns) => {
            const h1 = document.querySelector('h1')
            const detailTitle = h1 ? h1.innerText.trim() : ''

            const companyCandidates = Array.from(document.querySelectorAll('a'))
                .filter(a => (a.getAttribute('href') || '').includes('/nha-tuyen-dung/'))
                .map(a => a.textContent.trim())
                .filter(t => t)
            const detailCompany = companyCandidates.find(t => !t.endsWith('...')) || companyCandidates[0] || ''

            const headingEls = Array.from(document.querySelectorAll('h2, h3, h4'))
            function sectionText(headingText) {
                const h = headingEls.find(el => el.innerText.trim() === headingText)
                if (!h) return ''
                const lines = []
                let el = h.nextElementSibling
                while (el && !['H2', 'H3', 'H4'].includes(el.tagName)) {
                    const txt = (el.innerText || '').trim()
                    if (txt) lines.push(txt)
                    el = el.nextElementSibling
                }
                return lines.join('\\n')
            }
            const sections = {}
            const moTa = sectionText('Mô tả công việc')
            const yeuCau = sectionText('Yêu cầu công việc')
            const phucLoi = sectionText('Các phúc lợi dành cho bạn')
            if (moTa) sections['Mô tả công việc'] = moTa
            if (yeuCau) sections['Yêu cầu công việc'] = yeuCau
            if (phucLoi) sections['Các phúc lợi dành cho bạn'] = phucLoi

            // 근무지 — 헤딩 바로 다음 컨테이너의 직계 자식마다 근무지 1개.
            const locHeading = headingEls.find(el => el.innerText.trim() === 'Địa điểm làm việc')
            let locationLines = []
            if (locHeading && locHeading.nextElementSibling) {
                const container = locHeading.nextElementSibling
                if (container.children.length > 0) {
                    locationLines = Array.from(container.children).map(c => (c.innerText || '').trim()).filter(Boolean)
                } else {
                    const txt = (container.innerText || '').trim()
                    if (txt) locationLines = [txt]
                }
            }

            const bodyText = (document.body.innerText || '').toLowerCase()
            const hasApplyButton = Array.from(document.querySelectorAll('button, a'))
                .some(el => (el.innerText || '').includes('Nộp đơn'))
            const expiredBanner = expiredPatterns.some(p => bodyText.includes(p))

            // JSON-LD(schema.org JobPosting) — validThrough(마감일)만 신뢰해서
            // 쓴다(화면의 상대 표현 "Hết hạn trong N ngày"과 실측 대조로 일치
            // 확인됨). jobLocation 주소는 화면 텍스트와 다를 수 있어 절대 쓰지
            // 않는다(위 함수 docstring 참고).
            let validThrough = null
            try {
                const ld = document.querySelector('script[type="application/ld+json"]')
                if (ld) {
                    const data = JSON.parse(ld.textContent)
                    if (data && data.validThrough) validThrough = data.validThrough
                }
            } catch (e) {
                // JSON-LD가 없거나 파싱 실패 — deadline만 못 채움, 나머지는 정상 진행.
            }

            return {
                detailTitle, detailCompany, sections, locationLines,
                hasApplyButton, expiredBanner, validThrough,
            }
        }""", _EXPIRED_PAGE_PATTERNS)
        result = result or {
            "detailTitle": "", "detailCompany": "", "sections": {}, "locationLines": [],
            "hasApplyButton": False, "expiredBanner": False, "validThrough": None,
        }
        deadline = None
        if result.get("validThrough"):
            deadline = str(result["validThrough"])[:10]
        result["deadline"] = deadline
        result["httpStatus"] = http_status
        result["fetchOk"] = True
        result["fetchError"] = None
        return result
    except Exception as exc:
        print(f"    ⚠️  상세 수집 실패: {url} ({exc})")
        return {
            "detailTitle": "", "detailCompany": "", "sections": {}, "locationLines": [],
            "hasApplyButton": False, "expiredBanner": False, "deadline": None,
            "httpStatus": None, "fetchOk": False, "fetchError": str(exc),
        }


def build_vietnamworks_job_record(url: str, detail: dict, listing_hint: dict | None = None) -> dict:
    """build_job_record()의 VietnamWorks 버전 — docs/CRAWLER_BASELINE.md에
    기록된 기존 공통 저장·주소 판정 로직(resolve_work_locations/
    gate_auto_publish/validate_job_payload)을 그대로 재사용하고, 이 사이트의
    실제 DOM에서 얻은 필드만 새로 채운다. vieclam24h build_job_record()는
    이 함수와 완전히 분리돼 있어 전혀 영향받지 않는다."""
    listing_hint = listing_hint or {}
    title = normalize_whitespace(detail.get("detailTitle") or listing_hint.get("title") or "")
    company = normalize_whitespace(detail.get("detailCompany") or listing_hint.get("company") or "")

    if not detail.get("fetchOk", True):
        return {
            "source_url": url, "title": title, "company": company,
            "_pipeline_failed": True, "_failure_stage": "detail_fetch",
            "_failure_reason": detail.get("fetchError"),
        }

    deadline = detail.get("deadline")  # 마감 지난 새 공고는 등록 입구가 원문과 함께 보류함에 남기고 등록하지 않는다(#973, ingest_gateway.ingest_job)

    sections = detail.get("sections", {})
    desc_text = format_description(sections, order=["Mô tả công việc", "Yêu cầu công việc", "Các phúc lợi dành cho bạn"])
    # 2026-10-06 사용자 지시: 본문이 없어도 원문 URL을 넣지 않는다(원본 채용사이트 연결 금지 — CLAUDE.md).
    description = f"[source:vietnamworks] {desc_text}" if desc_text else "[source:vietnamworks]"

    listing_salary = listing_hint.get("salary")
    salary = normalize_salary(listing_salary) if normalize_whitespace(listing_salary) else extract_salary_from_text(desc_text)

    category = classify(title, company, desc_text)
    subcategory = classify_subcategory(category, title, company, desc_text)
    category, subcategory = map_to_new_taxonomy(category, subcategory)

    location_lines = detail.get("locationLines") or []
    work_locations = _vietnamworks_location_candidates(location_lines)
    # 2026-09-08 사용자 지시 3번 — 제목/본문의 추가 지역은 별도 근거로만
    # 기록한다(로그 출력 전용, DB에 저장하지 않음 — job_work_locations/
    # recruitment_regions 어디에도 자동 반영되지 않는다).
    extra_regions = _vietnamworks_title_extra_regions(title, [c["text"] for c in work_locations])
    if extra_regions:
        print(f"    ⚠️  제목/본문에 추가 지역 언급(구조화 근무지 목록에 없음, 확정하지 않음): {extra_regions}")

    location_label = listing_hint.get("location")
    location = normalize_location(
        location_label, detail_text=f"{title} {' '.join(location_lines)}",
        title=title, company=company, salary=salary,
    )
    job_recruitment_regions = _compute_job_recruitment_regions(work_locations)

    src_fields = _source_fields_from_sections(title, company, sections, extras=(listing_hint.get("salary"), *(detail.get("locationLines") or [])))
    # 핵심 정보 사전 검사(Lee 2026-12-05, build_job_record와 같은 공통 순서 job_criteria.core_hold_reason): 걸리면 좌표 조회를 하지 않는다.
    core_hold = core_hold_reason({"application_deadline": deadline, "employer_phone": "", "description": description,
                                  "source_text": src_fields.get("source_text")}, TODAY)
    if core_hold:
        resolved_locations, had_transient_geocode_failure = [], True
    else:
        resolved_locations, had_transient_geocode_failure = resolve_work_locations(work_locations)
        resolved_locations = _enforce_region_confirmed_before_success(resolved_locations)

    has_app_path = has_application_path(
        "", "", url,
        source_page_valid=(detail.get("httpStatus") in (200, None) and not detail.get("expiredBanner")),
        has_apply_affordance=bool(detail.get("hasApplyButton")),
    )
    has_location_or_region = len(resolved_locations) > 0 or len(job_recruitment_regions) > 0
    should_publish, gate_reason = gate_auto_publish(
        has_location_or_region=has_location_or_region,
        has_application_path_=has_app_path,
    )

    job = {
        "title": title,
        "company": company,
        "location": location,
        "salary": salary,
        "description": description,
        "category": category,
        "subcategory": subcategory,
        "posted_at": TODAY,
        "urgent": detect_explicit_urgent_hiring(title, description),
        "employer_phone": "",
        "application_deadline": deadline,
        "active": should_publish,
        "origin": "crawler",
        "admin_hidden": False,
        "image_url": None,
        **src_fields,
        "source_url": url,
        "publish_gate_reason": gate_reason,
        "crawler_version": CRAWLER_VERSION,
        # VietnamWorks 상세페이지는 이 6개 필드에 대응하는 구조화된 값을
        # 제공하지 않는다(실측 확인 — "Thông tin việc làm" 표에는 NGÀY ĐĂNG/
        # CẤP BẬC/NGÀNH NGHỀ만 있고 경력/학력/근무형태/모집인원/근무시간·
        # 근무일 라벨이 없다). 없는 값을 추정해 채우지 않고 그대로 None —
        # vieclam24h build_job_record()와 동일한 원칙("원문에 없으면 파서
        # 실패가 아니라 정상적으로 빈 값").
        "preference": None,
        "education": None,
        "work_period": None,
        "num_hires": None,
        "hours": None,
        "work_days": None,
    }
    job["_core_hold"] = core_hold  # 핵심 정보 사전 검사에 걸린 사유(없으면 None)
    job["_job_recruitment_regions"] = job_recruitment_regions
    # 공식 직업코드(R8)는 받는 곳(api/intake)이 AI로 읽어 채운다(Lee 2026-12-09)
    job["recruitment_regions"] = job_recruitment_regions or None
    quality_errors = validate_job_payload(job, source="vietnamworks", today=TODAY)
    if quality_errors:
        job["_skip"] = True
        job["_skip_reason"] = "quality_invalid"
        job["_skip_detail"] = ", ".join(quality_errors)
        return job

    job["_work_locations"] = work_locations
    job["_resolved_locations"] = resolved_locations
    job["_had_transient_geocode_failure"] = had_transient_geocode_failure
    job["_title_body_extra_regions"] = extra_regions
    return job


async def process_vietnamworks_job_url(page, url: str, listing_hint: dict | None = None) -> dict:
    detail = await fetch_vietnamworks_job_detail(page, url)
    return build_vietnamworks_job_record(url, detail, listing_hint)


async def crawl_vietnamworks(target_count: int | None = None, new_only: bool = False) -> list[dict]:
    """crawl_vieclam24h()의 VietnamWorks 버전 — 동일한 --new-only/--sample-limit
    안전장치(_filter_new_only_candidates(), 최대 10건 상한은 resolve_cli_mode()가
    그대로 적용)를 재사용한다. VietnamWorks는 이번이 첫 크롤이라 기존 공고가
    0건이므로 --sample-offset 개념은 필요 없다(2026-09-08 사용자 지시 —
    vieclam24h의 반복 실행 문제와 달리 처음부터 신규만 모으면 된다)."""
    limit = target_count if target_count is not None else TARGET_COUNT
    existing_hrefs = set(load_existing_lookup_maps(source="vietnamworks")[0].keys())
    async with browser_page() as page:
        all_raw: list[dict] = []
        seen_hrefs: set[str] = set()

        for cat_url in VIETNAMWORKS_CATEGORY_URLS:
            if new_only:
                new_so_far = sum(1 for j in all_raw if j["href"] not in existing_hrefs)
                if new_so_far >= limit:
                    break
            elif len(all_raw) >= limit:
                break
            raw = await crawl_vietnamworks_category(page, cat_url)
            for j in raw:
                if j["href"] not in seen_hrefs:
                    seen_hrefs.add(j["href"])
                    all_raw.append(j)

        seen_titles = set()
        unique_raw = []
        for j in all_raw:
            key = (*canonical_job_key(j["title"], j.get("company", "")), location_identity(j.get("location")))
            if key not in seen_titles:
                seen_titles.add(key)
                unique_raw.append(j)

        if new_only:
            unique_raw = _filter_new_only_candidates(unique_raw, existing_hrefs, limit)
        else:
            unique_raw = unique_raw[:limit]

        print(f"\n  📋 상세 페이지 수집 중 ({len(unique_raw)}개)...")
        jobs = []
        skipped = 0
        for idx, j in enumerate(unique_raw):
            job = await process_vietnamworks_job_url(page, j["href"], listing_hint=j)

            if job.get("_skip"):
                skipped += 1
                if job["_skip_reason"] == "quality_invalid":
                    print(f"    ⏩ 품질 스킵: {job.get('title', '')[:70]} ({job.get('_skip_detail')})")
                continue
            if job.get("_pipeline_failed"):
                skipped += 1
                continue
            if not job.get("active"):
                print(f"    🔒 공개 보류({job.get('publish_gate_reason')}): {job.get('title', '')[:70]}")

            jobs.append(job)
            if (idx + 1) % 20 == 0:
                print(f"    {idx + 1}/{len(unique_raw)}개 완료 (제외: {skipped}개)")

        return jobs


def save_to_json(jobs: list[dict], filename: str = "jobs_output.json"):
    with open(filename, "w", encoding="utf-8") as f:
        json.dump(jobs, f, ensure_ascii=False, indent=2)
    print(f"  💾 JSON 저장: {filename} ({len(jobs)}개)")


def _coordinate_accuracy_for_db(loc: dict) -> tuple[str | None, float | None, float | None, str | None]:
    """(coordinate_accuracy, lat, lng, geocode_status)를 DB에 실제로 쓸 값으로
    변환한다 — internal 파이프라인 어휘(exact_candidate/ward/region/unresolved)를
    그대로 DB 컬럼에 흘려보내지 않는다.

    2026-09-04 사용자 지시로 발견된 호환성 문제: 운영 DB의 job_work_locations.
    coordinate_accuracy CHECK 제약(migration 0015, 이미 실행됨)은
    ('exact','ward','region','unresolved') 네 값만 허용한다 — 'exact_candidate'는
    이 목록에 없어 그대로 쓰면 제약 위반으로 즉시 실패한다(이번 라운드는 DB
    쓰기 자체를 전혀 안 했으므로 아직 실제 오류가 난 적은 없지만, 다음에 실제
    쓰기가 재개되면 첫 exact_candidate 행에서 바로 터진다).

    사용자 지시: "exact_candidate를 DB의 exact로 단순 매핑하지 않음 — 독립
    검증 성공 시에만 exact, 미검증 후보는 unresolved 또는 현재 스키마 의미에
    맞는 안전값." 그래서:
    - source_verified=True(원문 좌표로 실제 확인됨) -> DB 'exact'로 승격,
      좌표는 그대로 유지.
    - exact_candidate인데 source_verified가 아니면(Geoapify 자기수렴만 있고
      독립 검증 없음) -> DB 'unresolved'로 낮추고 좌표도 null로 비운다 —
      'unresolved' 등급의 기존 DB 의미("지도에 마커 안 띄움", migration 0015
      주석 참고)와 정확히 일치시킨다. Geoapify가 실제로 찾아낸 좌표가 있어도
      독립 검증이 안 된 이상 DB/지도에는 절대 노출하지 않는다.
    - ward/region/unresolved는 애초에 CHECK 제약과 호환되므로 그대로 둔다.
    raw_address는 이 함수와 무관하게 호출부에서 항상 그대로 보존된다."""
    tier = loc.get("coordinate_accuracy")
    lat, lng = loc.get("lat"), loc.get("lng")
    geocode_status = loc.get("geocode_status")
    if tier == "exact_candidate":
        if loc.get("source_verified") is True:
            tier = "exact"
        else:
            tier = "unresolved"
            lat, lng = None, None
            geocode_status = "failed"
    elif loc.get("source_verified") is not True:
        # 지도 정상화 W4c(Lee 2026-11-24): 동·구·성 수준(ward/region)의 Geoapify 대략 좌표는 위치 원본에 보내지 않는다.
        # 확정 좌표는 「위치 확인 우선순위」(Google → VietMap → Goong)와 관리자 확정으로만 정하고, 대략 위치는 핀·거리검색에 쓰지 않는다
        # (지도 위치 절대 원칙). 주소 글자와 주소 단계(ward/region)는 그대로 보낸다 — 좌표만 비운다.
        lat, lng = None, None
    return tier, lat, lng, geocode_status


def _work_location_rpc_rows(resolved_locations: list[dict]) -> list[dict]:
    rows = []
    for idx, loc in enumerate(resolved_locations):
        db_tier, db_lat, db_lng, db_geocode_status = _coordinate_accuracy_for_db(loc)
        rows.append({
            "raw_address": loc["raw_address"],
            "normalized_address": loc["normalized_address"],
            "lat": db_lat,
            "lng": db_lng,
            "geocode_status": db_geocode_status,
            "geocode_source": loc["geocode_source"],
            "address_accuracy": loc.get("address_accuracy", "exact_text"),
            "coordinate_accuracy": db_tier,
            "address_evidence": loc.get("address_evidence"),
            # job_work_locations.location_verified 컬럼(migration 0010)은
            # migration 0018(2026-09-05 적용됨)이 RPC의 INSERT 목록에 배선해
            # 실제로 저장된다. source_verified(원문 좌표로 실제 확인됨)를
            # 그대로 전달한다.
            "location_verified": loc.get("source_verified") is True,
            # job_work_locations.matched_recruitment_regions 컬럼도 migration
            # 0018(2026-09-05 적용됨)로 추가+배선돼 실제로 저장된다.
            # 2026-09-04 사용자 지시로 명명 정정: "공고 전체" 모집지역
            # (local_jobs.recruitment_regions, build_job_record의
            # _compute_job_recruitment_regions 참고)과 구분하기 위해, 이
            # 필드는 "이 근무구역 1개에 실제로 매칭된" 모집지역 라벨
            # 부분집합만 담는다 — 좌표는 절대 지역별로 복제하지 않는다.
            "matched_recruitment_regions": loc.get("matched_recruitment_regions") or [],
            "sort_order": idx,
        })
    return rows


def _has_existing_work_locations(job_id: int) -> bool:
    """이 job_id에 이미 job_work_locations 행이 하나라도 있는지 — transient
    실패 가드가 "지킬 기존 데이터"의 실제 기준으로 삼는다.

    2026-09-07 사용자 지시로 실측 확인·수정(job_id=4572 재현): 처음 이
    가드를 고칠 때는 "existing(local_jobs 매칭) is None(브랜드 뉴 잡)"만
    확인했는데, --reprocess-ids로 '이미 local_jobs 행은 있지만 job_work_
    locations는 0건'인 공고를 재처리하면 existing이 항상 non-None이라 그
    수정이 전혀 적용되지 않았다 — job_id=4572를 --reprocess-ids로 다시
    돌렸을 때 또 다른 transient 오류를 만나 여전히 0건으로 남는 것을 직접
    확인했다. "지킬 기존 데이터가 있는가"는 local_jobs 매칭 여부가 아니라
    job_work_locations에 실제 행이 있는가로 판단해야 한다."""
    if not supabase:
        return False
    resp = supabase.table("job_work_locations").select("id").eq("job_id", job_id).limit(1).execute()
    return bool(resp.data)


# 2026-09-29(공고 4682 후속): replace_job_work_locations()는 공고의 근무지 행을 전부 지우고
# 다시 넣는다 — 사람이 직접 확인·입력한 위치(geocode_status='manual'이면서 좌표가 있거나
# location_verified)가 재수집 때 사라지지 않도록, 그 행들은 그대로 다시 넣고 같은 주소의
# 자동 결과는 버린다(수동 결과가 우선). DB 함수는 바꾸지 않는다.
_PROTECTED_COLUMNS = ("raw_address", "normalized_address", "lat", "lng", "geocode_status", "geocode_source",
                      "address_accuracy", "coordinate_accuracy", "address_evidence", "location_verified",
                      "matched_recruitment_regions")


def is_protected_work_location(row: dict) -> bool:
    return row.get("geocode_status") == "manual" and (row.get("location_verified") is True or row.get("lat") is not None)


def _fetch_protected_work_locations(job_id: int) -> list[dict]:
    rows = supabase.table("job_work_locations").select(",".join(_PROTECTED_COLUMNS))         .eq("job_id", job_id).eq("geocode_status", "manual").execute().data or []
    return [r for r in rows if is_protected_work_location(r)]


def merge_protected_work_locations(protected: list[dict], new_rows: list[dict]) -> list[dict]:
    def key(r: dict) -> str:
        return re.sub(r"\s+", " ", (r.get("normalized_address") or r.get("raw_address") or "").strip().lower())
    kept = [{k: r.get(k) for k in _PROTECTED_COLUMNS} for r in protected]
    protected_keys = {key(r) for r in kept}
    merged = kept + [r for r in new_rows if key(r) not in protected_keys]
    for idx, r in enumerate(merged):
        r["sort_order"] = idx
    return merged


def _keep_confirmed_location_text(existing: dict, field_updates: dict, found: list[str] | None = None) -> dict:
    """다시 수집에서 위치 글자(location)를 고칠지 — Facebook 다시 처리와 같은 판정 한 곳(pin_guard.location_text_decision, 지도 정상화 W4·W6).
    같은 지점·표기만 다름(확정 줄)이거나 이 공고가 글의 다른 지점이면 위치 글자는 그대로 둔다(DB가 위치 글자 변경을 이전으로 보고 그 줄 좌표를 지움).
    found = 이번 글의 매장 주소 글자(원문 주소 칸 — 지도 조회 결과가 아님). 근무지 줄 조회 실패는 예외로 올라가 공고별 오류 기록·다음 실행 재시도
    (기존 JOB_ERRORS 구조)로 가며 '줄 없음'으로 보지 않는다 — 조회 실패로 위치 글자를 덮어쓰지 않는다."""
    new_location = field_updates.get("location")
    if not new_location or not existing.get("location"):
        return field_updates
    rows = (supabase.table("job_work_locations").select("raw_address,lat,lng,location_verified,point_authority")
            .eq("job_id", existing["id"]).execute().data or [])
    decision = location_text_decision(existing["location"], new_location, rows, found or [])
    if decision == "update":
        return field_updates
    print(f"    📌 id={existing['id']}: " + ("같은 지점·표기만 다른 주소 — 확정 위치 글자 유지" if decision == "keep_confirmed" else "이 공고는 글의 다른 지점 — 지점 위치 글자 유지"))
    return {k: v for k, v in field_updates.items() if k != "location"}


def _work_locations_changed(job_id: int, rows: list[dict]) -> bool:
    """다시 수집한 근무지 줄이 지금 DB의 줄과 실제로 다른지(지도 정상화 W4a 2차).
    다를 때만 입구(ingest_job)를 부른다 — 입구는 호출마다 원문을 원문 기록에 남기므로, 바뀐 것 없는 다시 수집으로 기록을 늘리지 않는다.
    확정 줄(관리자 확정·재사용·검증 좌표)의 좌표는 DB 쓰기 함수가 그대로 지키므로 좌표 차이를 변화로 세지 않는다(매번 부르게 되지 않게)."""
    current = (supabase.table("job_work_locations")
               .select("raw_address,lat,lng,location_verified,point_authority,address_accuracy,matched_recruitment_regions")
               .eq("job_id", job_id).execute().data or [])
    have = {_address_key(r.get("raw_address")): r for r in current}
    want = {_address_key(r.get("raw_address")): r for r in rows}
    if set(have) != set(want):
        return True

    def num(v):
        return None if v is None else round(float(v), 6)
    for key, new in want.items():
        old = have[key]
        if old.get("location_verified") is True or old.get("point_authority") in ("admin_confirmed", "auto_reuse"):
            continue
        if (num(old.get("lat")), num(old.get("lng"))) != (num(new.get("lat")), num(new.get("lng"))):
            return True
        if (old.get("address_accuracy") or None) != (new.get("address_accuracy") or None):
            return True
        if list(old.get("matched_recruitment_regions") or []) != list(new.get("matched_recruitment_regions") or []):
            return True
    return False


def _recollect_rows_for_entry(job_id: int, resolved: list[dict], had_transient: bool) -> list[dict] | None:
    """기존 공고 다시 수집에서 입구에 실을 근무지 줄(None = 쓸 것 없음). 기존 규칙 그대로:
    geocode 일시 오류가 있었고 지킬 줄이 있으면 쓰지 않고, 이 공고(지점)의 줄만(_own_branch_rows), 사람이 확인한 줄은 그대로 다시 넣는다
    (merge_protected_work_locations). 달라진 것이 없으면 None."""
    had_existing = _has_existing_work_locations(job_id)
    if had_transient and had_existing:
        print(f"    ⚠️  job_id={job_id}: geocode 일시 오류 — 근무지 동기화 보류(기존 데이터 유지)")
        return None
    own_rows = _own_branch_rows(job_id, resolved)
    if not own_rows:
        return None
    if had_transient:
        print(f"    ⚠️  job_id={job_id}: geocode 일시 오류가 있었지만 기존 근무지 행이 0건(지킬 데이터 없음) — 이번 판정 그대로 저장")
    rows = merge_protected_work_locations(_fetch_protected_work_locations(job_id), _work_location_rpc_rows(own_rows))
    return rows if _work_locations_changed(job_id, rows) else None


def _own_branch_rows(job_id: int, resolved: list[dict]) -> list[dict]:
    """다시 수집한 근무지 줄 중 이 공고(지점)의 것만 — 형제 지점 줄을 이 공고에 섞지 않는다. 이번 글에서 이 지점이 안 보이면 빈 목록(기존 줄을 그대로 둔다:
    글에서 빠졌다는 것만으로 줄도 공고도 지우지 않는다). 전환 전 여러 지점 줄을 가진 기존 공고는 자동 작업이 건드리지 않는다."""
    if len(resolved) <= 1:
        return resolved
    own = supabase.table("job_work_locations").select("raw_address").eq("job_id", job_id).execute().data or []
    if len(own) > 1:
        return []
    if not own:
        return resolved[:1]
    return [r for r in resolved if not other_stores(own, [r.get("raw_address")])]


def _unregistered_branch_rows(source_url: str | None, rows: list[dict]) -> list[dict]:
    """같은 원문(source_url)의 어느 공고에도 아직 없는 지점 줄 — 다시 수집에서 새로 나타난 지점만 새 공고로 만든다."""
    if not source_url or len(rows) <= 1:
        return []
    ids = [r["id"] for r in (supabase.table("local_jobs").select("id").eq("source_url", source_url).execute().data or [])]
    have = (supabase.table("job_work_locations").select("raw_address").in_("job_id", ids).execute().data or []) if ids else []
    fresh = other_stores(have, [r["raw_address"] for r in rows])
    return [r for r in rows if r["raw_address"] in fresh]


def load_existing_lookup_maps(source: str = "vieclam24h") -> tuple[dict, dict]:
    """이 크롤러가 쓰는 기존 공고 조회 — 등록 입구의 같은 공고 판정(ingest_gateway.load_existing_lookup_maps) 한 곳을 쓴다(Lee 2026-12-05).
    카테고리 전체 크롤과 --save-details 모두 이 맵으로 대조한다(건별 개별 쿼리 없음). Returns (by_source_url, by_key)."""
    return ingest_gateway.load_existing_lookup_maps(supabase, source)


def upsert_job_record(job: dict, by_source_url: dict, by_key: dict) -> dict:
    """이 크롤러가 local_jobs/job_work_locations에 쓰는 단 하나의 저장 경로.
    카테고리 전체 크롤과 --save-details(받아 둔 상세 결과 처리)가 만난 공고는
    신규든 기존이든 이 함수 하나만 거친다(옛 --process-url/--reprocess-ids 단건 재처리 모드는 지웠다). 특정 job id/회사명으로
    분기하는 코드는 없다.

    실패(_pipeline_failed)는 절대 도시 중심 좌표나 데모 데이터로 메우지 않고,
    기존 행이 있으면 그 데이터를 그대로 둔 채 실패를 반환하며, 신규면 아무것도
    쓰지 않는다.

    enable_writes() 컨텍스트 밖에서 호출되면 WriteNotEnabledError로 즉시
    실패한다 — --dry-run-urls 등 검증 전용 경로가 실수로 이 함수를 호출해도
    조용히 저장되지 않는다.

    새 공고는 저장하지 않는다(#1503 8단계): 받는 곳(api/intake)으로 넘기고, 받기 전용 열쇠가 없는 실행은 처리 완료로 세지 않는다(NotDelivered).
    이 함수가 DB에 쓰는 것은 기존 공고 다시 수집 갱신(등록 입구의 job_id·update_fields)뿐이다."""
    _require_write_enabled()
    existing = match_existing_row(job, by_source_url, by_key)
    if job.get("_pipeline_failed"):
        print(f"    ❌ 파이프라인 실패[{job.get('_failure_stage')}]: {job.get('title', '')[:60]!r} — {job.get('_failure_reason')}")
        keep_source(job, outcome="pipeline_failed", reason=f"{job.get('_failure_stage')}: {job.get('_failure_reason')}")
        if existing:
            print(f"       기존 id={existing['id']} 데이터는 그대로 둠(실패한 결과로 덮어쓰지 않음)")
            return {"action": "failed_existing_untouched", "id": existing["id"]}
        return {"action": "failed_new_skipped", "id": None}

    policy_errors = crawler_policy_errors(job)
    if policy_errors:
        if existing is None and any(e.startswith("posting policy skip: review/") for e in policy_errors):
            # 정책 review(판단 보류)는 부적합 근거가 아니다 — 영구 제외하지 않고 기존 보류함(review, 비공개)에 원문·출처·사유와 보관한다(CLAUDE.md 수집 소스 규칙 1).
            # 보관 실패(HoldStoreError)는 그대로 올려 이 공고를 처리 완료로 세지 않는다(save_to_supabase가 오류로 기록). 명백한 제외(exclude)는 아래처럼 종결.
            reason = policy_errors[0].split("posting policy skip: review/", 1)[-1][:200]
            held_payload = {k: v for k, v in job.items() if not k.startswith("_")}
            held_rows = _work_location_rpc_rows(job.get("_resolved_locations") or []) if job.get("_resolved_locations") else []
            if held_rows:
                held_payload["work_locations"] = held_rows
            hold_job(supabase, held_payload, reason, REVIEW_STATUS)
            print(f"    ⏸️  정책 review → 보류함 보관(비공개): {reason}")
            return {"action": "policy_held", "id": None}
        print(f"    ⛔ 정책 수집 제외: {policy_errors}")
        keep_source(job, outcome="policy_skipped", reason="; ".join(policy_errors))
        return {"action": "policy_skipped", "id": existing.get("id") if existing else None}
    if existing is not None and deadline_passed(job.get("application_deadline"), TODAY):
        # 마감 지난 기존 공고는 다시 수집 갱신하지 않는다(공개 상태를 되살리지 않게, 예전 수집 제외와 같음 — DB 만료 처리가 내린다).
        print(f"    ⏩ 마감 지남({job.get('application_deadline')}): 기존 id={existing['id']} 갱신 안 함(기존 값 유지)")
        keep_source(job, outcome="expired_existing_untouched", job_id=existing["id"])
        return {"action": "expired_existing_untouched", "id": existing["id"]}

    resolved = job.get("_resolved_locations") or []
    had_transient = job.get("_had_transient_geocode_failure", False)

    if existing is None:
        insert_payload = {k: v for k, v in job.items() if not k.startswith("_")}
        insert_payload["last_verified_at"] = datetime.now(timezone.utc).isoformat()
        # 이 수집기의 공고는 수집원 이름 칸이 없고 상세요강 앞 표시("[source:vieclam24h]")로 구분해 왔다 — 받는 곳에는 그 이름을 칸으로 보낸다.
        site = insert_payload.get("source") or (re.match(r"\[source:([a-z0-9_]+)\]", str(insert_payload.get("description") or "")) or [None, None])[1]
        if site and intake_send.enabled(site):
            # 받는 곳으로 전환한 수집원(#1503 7단계): 새 공고는 받는 곳이 판정·보류·등록·공개까지 한다 — 옛 입구로는 보내지 않는다(한쪽만).
            # 수집기가 읽은 근무지 줄은 옛 입구에 넘기던 모양 그대로 함께 보낸다. 못 보낸 글은 서버 보류함(held)에 넣어 받는 곳이 이어받는다(넣지 못하면 처리 완료 아님).
            rows = _work_location_rpc_rows(resolved) if resolved else []
            out = intake_send.send({**insert_payload, "source": site, **({"work_locations": rows} if rows else {})}, read_at=job.get("_read_at"), client=supabase)
            if out["kind"] == intake_send.RETRYABLE:
                raise intake_send.NotDelivered(f"받는 곳에 닿지 못함({out.get('status')}) — 이 공고는 처리 완료가 아님")
            print(f"    📨 받는 곳으로 넘김({out['kind']}/{out.get('status') or ''}): {job.get('title', '')[:60]!r}")
            return {"action": f"handed_{out['kind']}", "id": (out.get("job_ids") or [None])[0]}
        # 새 공고는 받는 곳(api/intake) 한 곳만 처리한다(#1503 8단계) — 받는 곳이 받지 않는 수집원(한국)·수집원 이름을 모르는 글은 저장하지 않는다(처리 완료로 세지 않음).
        raise intake_send.NotDelivered("새 공고는 받는 곳만 처리 — 받는 곳이 받지 않는 수집원(저장 안 함)")
    field_updates = compute_job_updates(existing, job)
    # 매장 목록은 원문 주소 칸(지도 조회 전)과 지도 조회 뒤 줄을 함께 — 지도 조회가 일시 실패해도 지점 판정이 바뀌지 않게.
    field_updates = _keep_confirmed_location_text(existing, field_updates, [w.get("text") for w in (job.get("_work_locations") or []) if w.get("text")] + [r.get("raw_address") for r in resolved if r.get("raw_address")])
    # 공개 게이트/버전 필드는 이 공고가 실제로 크롤러가 만든 것일 때만,
    # 그리고 이번 판정이 geocode API 일시 오류 없이 완전했을 때만 건드린다
    # — 기업이 직접 등록한 공고(origin != 'crawler')는 이 매칭에 걸릴 일이
    # 거의 없지만, 있더라도 이 표준으로 절대 승격/강등하지 않는다.
    # had_transient 체크는 2026-09-04 사용자 지시로 추가: job_work_locations
    # 동기화는 이미 아래에서 not had_transient로 보호되고 있었는데, 이
    # active/publish_gate_reason 갱신은 그 보호가 없어 일시적인 geocode API
    # 오류(예: sb 배치 C 20건 중 job 19 — "86/29 Trần Thái Tông" 질의가
    # 타임아웃) 하나 때문에, 이미 정상 공개 중이던 공고가 그 오류로 인한
    # 불완전한(진짜로는 exact인 근무지가 이번 실행에서만 확인 실패한)
    # 판정으로 잘못 강등(active: true -> false)될 수 있던 결함 —
    # job_work_locations와 동일한 원칙으로 여기도 보호한다.
    #
    # 2026-09-05 사용자 지시로 추가(운영 재개 첫 실행에서 실제 발견된
    # 결함 — 검증용 비공개 공고 4381/4382가 이 정상 재크롤 한 번으로
    # active=false->true로 되살아남): admin_hidden=True인 기존 행은
    # AdminJobs.tsx의 "숨김"("Ẩn tin") 버튼처럼
    # 사람이 의도적으로 비공개 처리한 상태다. 크롤러의 자동
    # 게이트 판정은 그 판단을 알지 못하므로, admin_hidden=True인 행은
    # active/게이트 사유/버전 갱신 자체를 건너뛰어 관리자의 수동 결정이
    # 다음 재크롤로 조용히 뒤집히지 않게 한다(admin_hidden 자체는 이
    # 코드가 절대 자동으로 세우지 않는 값이므로 — build_job_record()는
    # 항상 False로 시작하고, True는 오직 사람의 조작(관리자 UI)으로만
    # 세워진다 — 이 보호가 정상적인
    # 자동 공개/비공개 판정에 개입할 일은 없다).
    if existing.get("admin_hidden") is True:
        print(f"    🔒 id={existing['id']}: admin_hidden=True(관리자 수동 숨김) — active/게이트 사유 갱신 보류(기존 값 유지)")
    elif existing.get("origin") == "crawler" and not had_transient:
        field_updates["active"] = job["active"]
        field_updates["publish_gate_reason"] = job["publish_gate_reason"]
        field_updates["crawler_version"] = job["crawler_version"]
        field_updates["last_verified_at"] = datetime.now(timezone.utc).isoformat()
    elif existing.get("origin") == "crawler" and had_transient:
        print(f"    ⚠️  id={existing['id']}: geocode 일시 오류 — 공개 상태/게이트 사유 갱신 보류(기존 값 유지)")
    # 다시 수집 근무지 줄도 입구로(W4a 2차): 바뀐 칸과 근무지 줄을 입구 한 번(한 트랜잭션)으로 쓴다. 입구는 받은 근무지 줄을 같은 위치 쓰기 함수로 쓴다.
    # 바뀐 칸도 없고 근무지 줄도 그대로면 입구를 부르지 않는다(원문 기록을 늘리지 않음).
    entry_rows = _recollect_rows_for_entry(existing["id"], resolved, had_transient)
    if field_updates or entry_rows is not None:
        try:
            # 다시 수집도 입구로: 크롤러가 계산한 바뀐 칸만 고친다(원문은 입구의 원문 기록에 보존).
            refresh_job(supabase, job, existing["id"], field_updates, entry_rows)  # 공통 입구의 기존 공고 갱신 함수 한 곳(ingest_gateway.refresh_job)
        except Exception as exc:  # noqa: BLE001
            code = rule_code(exc)
            if not code:
                raise
            REJECTIONS.add(code, job.get("title", ""))
            print(f"    🚧 규칙 거부({code}): id={existing['id']} 갱신 안 함(기존 값 유지)")
            return {"action": "rule_rejected", "id": existing["id"], "rule": code}
        action = "updated" if field_updates else "unchanged"
    else:
        action = "unchanged"
    job_id = existing["id"]

    if len(resolved) > 1 and not had_transient:

        # 다시 수집에서 새로 나타난 지점은 지점별 독립 공고로(이미 있는 지점은 건드리지 않음).
        # 같은 원문 글의 형제 지점은 기존 공고에 저장된 원본 식별자로 찾고 같은 식별자로 등록한다
        # (이번 수집 주소의 검색 꼬리표가 달라도 같은 글).
        stored_source_url = existing.get("source_url") or job.get("source_url")
        fresh_rows = _unregistered_branch_rows(stored_source_url, _work_location_rpc_rows(resolved))
        if fresh_rows:
            new_payload = {k: v for k, v in job.items() if not k.startswith("_")}
            new_payload["source_url"] = stored_source_url
            new_payload["last_verified_at"] = datetime.now(timezone.utc).isoformat()
            # 새 지점 공고는 받는 곳이 만든다(#1503 8단계): 같은 글을 넘기면 받는 곳이 이미 있는 지점은 그대로 두고 새 지점만 위치 확인 → 지점별 독립 공고로 등록한다.
            # 닿지 못한 글(받기 전용 열쇠 없음 포함)은 서버 보류함(held)에 넣어 받는 곳이 이어받는다.
            site = new_payload.get("source") or (re.match(r"\[source:([a-z0-9_]+)\]", str(new_payload.get("description") or "")) or [None, None])[1]
            if site and intake_send.enabled(site):
                out = intake_send.send({**new_payload, "source": site}, read_at=job.get("_read_at"), client=supabase)
                print(f"    📨 새 지점 {len(fresh_rows)}곳 → 받는 곳으로 넘김({out['kind']}/{out.get('status') or ''})")
            else:
                print(f"    ℹ️  새 지점 {len(fresh_rows)}곳: 받는 곳이 받지 않는 수집원 — 넘기지 않음")

    return {"action": action, "id": job_id}


def save_to_supabase(jobs: list[dict], source: str = "vieclam24h"):
    if not supabase:
        print("  ⚠️  Supabase 설정 없음 → JSON만 저장")
        return

    by_source_url, by_key = load_existing_lookup_maps(source=source)
    print(f"  📋 기존 {source} 공고: {len(by_key)}개")

    counts = {
        "inserted": 0, "updated": 0, "unchanged": 0,
        "failed_existing_untouched": 0, "failed_new_skipped": 0,
    }
    demoted = 0
    work_location_rows_total = 0
    with enable_writes():
        retry_held_once(supabase)  # 새 공고가 없어도 보류 공고는 다시 확인(Codex #619, 실행마다 한 번)
        if intake_send.enabled(source):
            print(f"  📨 받는 곳 다시 보내기: {intake_send.resend()}")  # 지난 실행에서 못 보낸 글 먼저
        for job in jobs:
            existing = match_existing_row(job, by_source_url, by_key)
            was_active_crawler = bool(
                existing and existing.get("origin") == "crawler" and existing.get("active")
            )
            try:
                result = upsert_job_record(job, by_source_url, by_key)
            except Exception as exc:  # noqa: BLE001 — 이 공고만 실패로 남기고 계속(연속 3건이면 멈춤, #872 ②)
                JOB_ERRORS.add(job.get("title", ""), exc, key=job.get("source_url"))
                counts["error"] = counts.get("error", 0) + 1
                continue
            JOB_ERRORS.ok()
            counts[result["action"]] = counts.get(result["action"], 0) + 1
            if was_active_crawler and job.get("active") is False:
                demoted += 1
            work_location_rows_total += len(job.get("_resolved_locations") or [])

    print(
        f"  ➕ 신규: {counts['inserted']}개 / 🔄 업데이트: {counts['updated']}개 / ⏭️ 변경 없음: {counts['unchanged']}개"
        f" / 🔻 재크롤 후 보류 전환: {demoted}개"
        f" / ❌ 실패: {counts['failed_existing_untouched'] + counts['failed_new_skipped']}개"
        f" / ❌ 오류: {counts.get('error', 0)}개"
        + "".join(f" / 📨 {k}: {v}개" for k, v in counts.items() if k.startswith("handed_"))
    )
    REJECTIONS.report()
    JOB_ERRORS.report()
    if work_location_rows_total:
        print(f"  📍 근무지 주소 저장: {work_location_rows_total}건 (job_work_locations)")
    if not jobs:
        print("  ℹ️  처리할 공고 없음")


async def process_urls_dry_run(urls: list[str], save_details_to: str = "") -> list[dict]:
    """--dry-run-urls: 지정된 URL들을 표준 파이프라인의 처리 단계(상세 수집 ->
    필수정보/주소 추출 -> 주소·좌표 판정 -> 지원 경로 판정 -> 공개 게이트)까지만
    실행하고 upsert_job_record()는 절대 호출하지 않는다 — local_jobs/
    job_work_locations에 아무것도 쓰지 않는다. 카테고리 목록 페이지도 방문하지
    않으므로 신규 공고 수집이 아니다. 여러 건을 같은 함수(process_job_url)로
    검증할 때 쓴다(10건 재현성 검증 등)."""
    reports, details = [], []
    async with browser_page() as page:
        for url in urls:
            detail = await fetch_job_detail(page, url)
            read_at = datetime.now(timezone.utc).isoformat()
            details.append({"url": url, "detail": detail, "read_at": read_at})
            reports.append({**await job_from_detail(url, detail), "_read_at": read_at})
    if save_details_to:
        # B안(#884): 사이트 접속은 VPS에서만, 검증·저장은 GitHub 서버가 이 파일로 한다(DB 열쇠는 VPS로 안 감).
        with open(save_details_to, "w", encoding="utf-8") as f:
            json.dump(details, f, ensure_ascii=False, default=str)
        print(f"  💾 상세 수집 결과 저장: {save_details_to} ({len(details)}건)")
    return reports


def load_details_file(path: str) -> list[dict]:
    """--save-details 입력(--save-details-to가 남긴 파일). 형식이 다르거나 10건을 넘으면 저장 전에 멈춘다(--sample-limit 상한과 같음)."""
    with open(path, encoding="utf-8") as f:
        items = json.load(f)
    if not isinstance(items, list) or not all(isinstance(i, dict) and isinstance(i.get("url"), str) and isinstance(i.get("detail"), dict) for i in items):
        raise SystemExit(f"{path}: 상세 수집 결과 형식이 아님([{{url, detail}}]). 중단합니다.")
    if not 1 <= len(items) <= 10:
        raise SystemExit(f"{path}: 1~10건만 저장할 수 있습니다(입력 {len(items)}건). 중단합니다.")
    return items


def keep_source(job: dict, **event) -> None:
    """등록 입구·보류함에 가지 않고 끝나는 원본(정책 제외·파이프라인 실패·상세 처리 실패·제외)을 기존 수집 원본 보관(ingest_gateway.archive_source,
    비공개 crawl-source)에 남긴다. 저장 연결이 없는 실행(확인만)은 저장하지 않으므로 보관도 없다. 보관 실패는 그대로 올린다(이 공고를 처리 완료로 세지 않음)."""
    if supabase is None or not str(job.get("source_url") or job.get("source_text") or "").strip():
        return
    ingest_gateway.archive_source(supabase, job, {"stage": "collector", **event})


async def save_details(items: list[dict]) -> list[dict]:
    """--save-details: VPS가 받은 상세(#884 B안, 사이트 접속 없음)를 정기 수집과 같은 저장 경로(save_to_supabase)로 저장한다
    (Lee 2026-11-25 vieclam24h 정기 수집 재개). 신규는 등록 입구(ingest_job — 위치 확인·회사 이름·직업분류·중복 판정),
    기존 공고(원본 식별자 대조)는 다시 수집 갱신. 공개 여부는 DB 공개 판정이 정한다(연락처 없으면 원문 보관·비공개).
    한 공고의 처리 오류는 그 공고만 남기고 계속한다(JOB_ERRORS, 연속 3건이면 멈춤)."""
    jobs = []
    for item in items:
        try:
            job = await job_from_detail(item["url"], item["detail"])
            job["_read_at"] = item.get("read_at")  # 상세를 읽은 시각(VPS) — 받는 곳에 그대로
        except Exception as exc:  # noqa: BLE001 — 이 공고만 실패로 남기고 계속
            JOB_ERRORS.add(item["url"], exc, key=item["url"])
            # 처리 전에 실패해도 받은 상세는 원본으로 보관(임시 보관 파일 만료와 분리, Lee 2026-12-05)
            try:
                keep_source({"source": "vieclam24h", "source_url": item["url"], "source_text": json.dumps(item["detail"], ensure_ascii=False, default=str)},
                            outcome="detail_failed", reason=f"{type(exc).__name__}: {exc}")
            except Exception as store_exc:  # noqa: BLE001 — 보관 실패도 이 공고의 오류로 남김(연속 3건이면 멈춤)
                JOB_ERRORS.add(item["url"], store_exc, key=item["url"] + "#source")
            continue
        if job.get("_skip") or job.get("_pipeline_failed"):
            print(f"    ⏩ 제외({job.get('_skip_reason') or job.get('_failure_stage')}): {str(job.get('title') or item['url'])[:70]}")
            try:
                keep_source(job, outcome="skipped", reason=str(job.get("_skip_reason") or job.get("_failure_stage") or ""))
            except Exception as store_exc:  # noqa: BLE001
                JOB_ERRORS.add(item["url"], store_exc, key=item["url"] + "#source")
            continue
        if not job.get("active"):
            print(f"    🔒 공개 보류({job.get('publish_gate_reason')}): {str(job.get('title'))[:70]}")
        jobs.append(job)
    save_to_supabase(jobs)
    return jobs


def collect_tally(jobs: list[dict]) -> str:
    """수집 실적 요약(Lee 2026-12-05): 유효 수집 = 핵심 정보 사전 검사(job_criteria.core_hold_reason)를 통과한 공고만 — 연락처 없는 공고는 실적에 넣지 않는다
    (CLAUDE.md 공고 수집 소스 규칙 1 「수집 목표 건수는 연락처 있는 공고 기준」). 상세를 못 읽은 공고·품질 제외도 따로 보인다."""
    failed = sum(1 for j in jobs if j.get("_pipeline_failed"))
    skipped = sum(1 for j in jobs if not j.get("_pipeline_failed") and j.get("_skip"))
    held = [j.get("_core_hold") for j in jobs if not j.get("_pipeline_failed") and not j.get("_skip") and j.get("_core_hold")]
    no_contact = sum(1 for h in held if h == "no_contact")
    valid = len(jobs) - failed - skipped - len(held)
    return (f"유효 수집(연락처 있음) {valid}개 · 연락처 없음 {no_contact}개(보류함 대상, 실적 제외) · 마감 지남 {len(held) - no_contact}개"
            f" · 품질 제외 {skipped}개 · 상세 실패 {failed}개")


async def main(sample_limit: int | None = None, sample_offset: int = 0, new_only: bool = False, site: str = "vieclam24h", only_category_url: str = ""):
    print(f"🚀 {site} 크롤링 시작")
    print("─" * 50)

    if site == "vietnamworks":
        jobs = await crawl_vietnamworks(target_count=sample_limit, new_only=new_only)
    else:
        jobs = await crawl_vieclam24h(target_count=sample_limit, offset=sample_offset, new_only=new_only, category_urls=[only_category_url] if only_category_url else None)
    print(f"\n📊 수집 완료: {len(jobs)}개 · {collect_tally(jobs)}")
    save_to_json(jobs, filename=f"jobs_output_{site}.json")
    save_to_supabase(jobs, source=site)
    if JOB_ERRORS.failed:  # 오류 공고가 있으면 실행 기록을 실패로 남긴다(다른 공고는 이미 저장됨)
        raise SystemExit(f"오류로 저장 못 한 공고 {len(JOB_ERRORS.failed)}건 — 다음 실행에서 다시 처리")
    print("\n✨ 완료!")


def build_arg_parser() -> argparse.ArgumentParser:
    """CLI 인자 정의를 별도 함수로 분리 — resolve_cli_mode()와 함께 실제
    실행(asyncio.run/네트워크/DB) 없이 인자 파싱·검증만 단위 테스트할 수
    있게 한다(2026-09-06 사용자 지시)."""
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument(
        "--dry-run-urls", type=str, default="",
        help="쉼표구분 URL들을 표준 파이프라인으로 처리하되 DB에 아무것도 쓰지 않는다(검증 전용)",
    )
    parser.add_argument(
        "--save-details-to", type=str, default="",
        help="--dry-run-urls와만: 받은 상세페이지 결과를 이 파일로 남긴다(DB 쓰기 없음). "
             "GitHub 서버가 --save-details로 저장 단계를 돈다(Lee 2026-11-17 #884 B안, VPS에 DB 열쇠 없음).",
    )
    parser.add_argument(
        "--save-details", type=str, default="",
        help="--save-details-to 파일(1~10건)을 사이트 접속 없이 정기 수집과 같은 저장 경로로 처리한다(새 공고는 받는 곳으로 넘김, "
             "기존 공고는 다시 수집 갱신). --confirm-write 필수(crawl.yml 정기 수집 저장 단계, Lee 2026-11-25).",
    )
    parser.add_argument(
        "--confirm-write", action="store_true",
        help="--save-details가 실제로 DB에 쓰도록 명시적으로 "
             "승인한다(2026-09-04 사고 재발 방지 — 이 플래그 없이는 아무것도 하지 않고 중단한다)",
    )
    parser.add_argument(
        "--confirm-full-crawl", action="store_true",
        help="전체 운영 크롤(카테고리 목록 전체 수집 후 실제 DB 저장)을 실제로 실행하도록 명시적으로 "
             "승인한다 — 2026-09-06 사용자 지시(과거 실수로 인자 없는 일반 실행이 곧바로 전체 크롤을 "
             "시작해 200건 넘게 수집된 사고 재발 방지). 다른 실행 모드 플래그(--save-details/"
             "--dry-run-urls)가 하나도 없을 때, 이 플래그 없이는 "
             "아무것도 하지 않고 중단한다.",
    )
    parser.add_argument(
        "--sample-limit", type=int, default=None,
        help="전체 크롤(--confirm-full-crawl)에서 이번 실행 한정으로 수집할 표본 상한(전역 TARGET_COUNT "
             "대신 사용). 사고 재발 방지를 위해 최대 10까지만 허용 — 11 이상이면 실행 전에 오류로 중단한다.",
    )
    parser.add_argument(
        "--sample-offset", type=int, default=0,
        help="전체 크롤(--confirm-full-crawl)에서 중복 제거된 후보 목록 중 이 개수만큼 건너뛴 뒤부터 "
             "--sample-limit개를 처리한다(기본 0) — 2026-09-08 사용자 지시로 추가. --sample-limit(최대 "
             "10)을 여러 번 나눠 실행할 때(예: 1차 --sample-offset 0, 2차 --sample-offset 10) 서로 다른 "
             "공고를 처리하기 위한 용도 — 음수는 허용하지 않는다.",
    )
    parser.add_argument(
        "--only-category-url", type=str, default="",
        help="--confirm-full-crawl(vieclam24h)에서 CATEGORY_URLS에 있는 목록 한 곳만 훑는다(지역 목록 시험용, 새 주소는 못 넣음).",
    )
    parser.add_argument(
        "--new-only", action="store_true",
        help="전체 크롤(--confirm-full-crawl)에서 이미 DB에 있는 source_url은 상세 수집·주소 처리·"
             "업데이트를 전혀 하지 않고 즉시 건너뛰고, --sample-limit(목표 신규 건수)에 도달하는 즉시 "
             "정확히 멈춘다 — 2026-09-08 사용자 지시로 추가. --sample-limit을 함께 지정해야 하며, "
             "이미 있는 후보를 건너뛰는 목적과 겹치므로 --sample-offset(기본값 0 초과)과는 함께 쓸 수 없다.",
    )
    parser.add_argument(
        "--site", choices=["vieclam24h", "vietnamworks"], default="vieclam24h",
        help="전체 크롤(--confirm-full-crawl)이 어느 사이트를 대상으로 할지 선택한다(기본 vieclam24h) — "
             "2026-09-08 사용자 지시로 VietnamWorks 크롤러 추가. --sample-offset은 vietnamworks에서는 "
             "쓰지 않는다(이번이 첫 크롤이라 기존 공고가 0건 — resolve_cli_mode()가 조합을 차단한다).",
    )
    return parser


def resolve_cli_mode(args: argparse.Namespace) -> str:
    """CLI 인자만으로 실행 모드를 결정하는 순수 함수 — 네트워크/DB 작업을
    전혀 수행하지 않는다. 조건에 안 맞으면 SystemExit을 던져, 실제 실행
    (asyncio.run으로 들어가는 비동기 크롤/DB 쓰기)에 도달하기 전에 안전하게
    중단한다. 반환값은 "save_details"/
    "dry_run_urls"/"full_crawl" 중 하나 — 호출부(if __name__ 블록)가 이
    값만으로 실제 실행을 분기한다.

    2026-09-06 사용자 지시로 신설(vieclam24h-blind-final10.zip GPT
    독립검증과 별개로, 과거 실수로 인자 없는 일반 실행이 곧바로 전체 운영
    크롤을 시작해 200건 넘게 수집된 사고의 재발 방지): 다른 명시적 실행
    모드 플래그가 하나도 없으면(=예전엔 곧바로 전체 크롤로 진입했던 경로),
    --confirm-full-crawl이 명시적으로 있을 때만 전체 크롤 모드로 진입한다.
    """
    # --sample-limit 상한 검증은 다른 모든 모드 분기보다 먼저, 무조건
    # 수행한다 — --confirm-full-crawl 여부와 무관하게 11 이상이면 즉시
    # 차단해야 "그 값 자체가 안전한지"만 독립적으로 확인할 수 있다.
    if args.sample_limit is not None and not (1 <= args.sample_limit <= 10):
        raise SystemExit(
            f"--sample-limit은 1~10 사이여야 합니다(입력값: {args.sample_limit}) — "
            "10건을 초과하는 표본 수집은 사고 재발 방지를 위해 차단됩니다. 중단합니다."
        )

    # 2026-09-08 사용자 지시로 추가 — --sample-offset은 순전히 "이미 처리한
    # 상위 후보를 건너뛰는" 용도라 상한을 둘 이유는 없지만(그 자체로는 한
    # 실행에서 처리되는 건수를 늘리지 않는다 — --sample-limit이 여전히
    # 최대 10을 강제한다), 음수는 의미가 없으므로 차단한다.
    if args.sample_offset < 0:
        raise SystemExit(
            f"--sample-offset은 0 이상이어야 합니다(입력값: {args.sample_offset}). 중단합니다."
        )

    # 2026-09-08 사용자 지시로 추가 — --new-only는 --confirm-full-crawl
    # 표본 수집 전용 옵션이라, 목표 신규 건수(=--sample-limit)가 반드시
    # 있어야 하고, "이미 있는 후보를 건너뛴다"는 목적이 --sample-offset
    # (상위 몇 개를 건너뛸지 수동 지정)과 겹쳐 함께 쓰면 혼란만 준다 —
    # 함께 쓰지 못하게 조합 자체를 차단한다. 다른 실행 모드(--dry-run-urls
    # 등)는 URL을 직접 지정해 신규 여부가 이미 정해져 있으므로 이
    # 옵션과 무관하다.
    if args.new_only and args.sample_limit is None:
        raise SystemExit(
            "--new-only는 목표 신규 건수를 --sample-limit으로 함께 지정해야 합니다. 중단합니다."
        )
    if args.new_only and args.sample_offset != 0:
        raise SystemExit(
            "--new-only는 --sample-offset과 함께 쓸 수 없습니다(이미 있는 공고는 --new-only 자체가 "
            "항상 즉시 건너뛰므로 건너뛸 개수를 따로 지정할 필요가 없습니다). 중단합니다."
        )
    if args.new_only and (args.save_details or args.dry_run_urls):
        raise SystemExit(
            "--new-only는 --confirm-full-crawl 표본 수집 전용입니다 — --save-details/"
            "--dry-run-urls와 함께 쓸 수 없습니다. 중단합니다."
        )
    # 2026-09-08 사용자 지시로 추가 — VietnamWorks는 이번이 첫 크롤이라
    # --sample-offset(이미 처리한 상위 후보를 건너뛰는 용도)이 아직 의미가
    # 없다. 나중에 반복 실행 문제가 실제로 생기면 그때 vieclam24h처럼
    # crawl_vietnamworks()에 offset을 추가하면 되고, 지금은 혼란을 피하기
    # 위해 조합 자체를 차단한다.
    if args.site == "vietnamworks" and args.sample_offset != 0:
        raise SystemExit(
            "--site vietnamworks는 --sample-offset을 아직 지원하지 않습니다(이번이 첫 크롤이라 기존 "
            "공고가 0건 — 건너뛸 상위 후보 자체가 없습니다). 중단합니다."
        )

    if args.only_category_url:
        if not args.confirm_full_crawl or args.site != "vieclam24h":
            raise SystemExit("--only-category-url은 --confirm-full-crawl(vieclam24h) 표본 수집에서만 쓸 수 있습니다. 중단합니다.")
        if args.only_category_url not in CATEGORY_URLS and not SEARCH_URL_RE.match(args.only_category_url):
            raise SystemExit("--only-category-url은 CATEGORY_URLS에 이미 있는 목록 주소 또는 vieclam24h 검색 주소(tim-kiem-viec-lam-nhanh?q=…)만 받습니다. 중단합니다.")

    # 전체 수집 확인을 다른 실행 모드에 섞어도 승인으로 취급하지 않는다.
    # 여러 대상 모드를 지정했을 때 기존 우선순위로 하나가 조용히 실행되는 것도 차단한다.
    explicit_modes = [
        args.dry_run_urls, args.save_details,
    ]
    if args.save_details_to and not (args.dry_run_urls or args.confirm_full_crawl):
        raise SystemExit("--save-details-to는 --dry-run-urls 또는 --confirm-full-crawl과만 쓸 수 있습니다. 중단합니다.")
    if sum(bool(value) for value in explicit_modes) > 1:
        raise SystemExit("실행 모드는 하나만 지정하세요. 중단합니다.")
    if args.confirm_full_crawl and any(explicit_modes):
        raise SystemExit("--confirm-full-crawl은 다른 실행 모드와 함께 쓸 수 없습니다. 중단합니다.")

    if args.save_details:
        if not args.confirm_write:
            raise SystemExit("--save-details는 --confirm-write와 함께 지정합니다. 중단합니다.")
        return "save_details"
    elif args.dry_run_urls:
        return "dry_run_urls"
    else:
        if not args.confirm_full_crawl:
            raise SystemExit(
                "인자 없이 실행하면 전체 운영 크롤이 곧바로 시작되지 않습니다 — 실수로 대량 수집되는 "
                "사고를 막기 위한 안전장치입니다. 전체 크롤을 실행하려면 --confirm-full-crawl을 명시적으로 "
                "지정하세요(검증만 하려면 --dry-run-urls를 쓰세요). 중단합니다."
            )
        return "full_crawl"


if __name__ == "__main__":
    args = build_arg_parser().parse_args()
    mode = resolve_cli_mode(args)

    if mode == "save_details":
        jobs = asyncio.run(save_details(load_details_file(args.save_details)))
        print(json.dumps([{"source_url": j.get("source_url"), "active": j.get("active"), "publish_gate_reason": j.get("publish_gate_reason")} for j in jobs],
                         ensure_ascii=False, indent=2, default=str))
    elif mode == "dry_run_urls":
        urls = [u.strip() for u in args.dry_run_urls.split(",") if u.strip()]
        reports = asyncio.run(process_urls_dry_run(urls, save_details_to=args.save_details_to))
        print(json.dumps(reports, ensure_ascii=False, indent=2, default=str))
    elif mode == "full_crawl":
        if args.save_details_to:
            DETAILS_SINK = []
        asyncio.run(main(sample_limit=args.sample_limit, sample_offset=args.sample_offset, new_only=args.new_only, site=args.site, only_category_url=args.only_category_url))
        if args.save_details_to:
            # 같은 실행이 받은 상세 결과 그대로(사이트 다시 접속 없음) — 저장(save)이 읽는 형식과 같다(load_details_file).
            with open(args.save_details_to, "w", encoding="utf-8") as f:
                json.dump(DETAILS_SINK, f, ensure_ascii=False, default=str)
            print(f"  💾 상세 수집 결과 저장: {args.save_details_to} ({len(DETAILS_SINK)}건, 다시 접속 없음)")
