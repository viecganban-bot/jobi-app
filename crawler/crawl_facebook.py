"""
Facebook 그룹 채용공고 크롤러 (수집 서버에 로그인 유지 — 로그인 전에는 Secrets 쿠키)
- 생활밀착형 일자리(Việc làm gần bạn) 우선 수집
- 구/군/동 상세 위치 + Zalo/전화번호 필수 추출
"""

import argparse
import asyncio
import hashlib
import json
import os
import random
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

from dotenv import load_dotenv
from playwright.async_api import async_playwright
try:
    from playwright_stealth import stealth_async
except ImportError:
    async def stealth_async(page): pass

load_dotenv(Path(__file__).parent / ".env")

from job_quality import DEADLINE_LABEL, ascii_key, extract_phone, has_excluded_money_terms
from pin_guard import same_location
from job_posting_policy import evaluate_job_posting_policy, crawler_policy_errors
from job_criteria import has_contact, today_vn
from classifier import classify, classify_subcategory, map_to_new_taxonomy
from source_fields import JOB_ERRORS, REJECTIONS, rule_code, source_fields
from browser_memory import MEMORY_FLOOR_MB, free_memory, fresh_page, memory_room_mb
import intake_send  # 받는 곳으로 전환한 수집원의 새 공고 넘기기(#1503 7단계)
import ingest_gateway
from supabase import create_client
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
supabase = create_client(SUPABASE_URL, SUPABASE_KEY) if SUPABASE_URL and SUPABASE_KEY else None
print(f"  Supabase: {'연결됨' if supabase else '없음'}")

FB_C_USER = os.getenv("FB_C_USER", "")
FB_XS     = os.getenv("FB_XS", "")
FB_DATR   = os.getenv("FB_DATR", "")
FB_FR     = os.getenv("FB_FR", "")

BROWSER_ARGS = ["--no-sandbox", "--disable-setuid-sandbox"]

TODAY = today_vn()  # 1-B(F2): 서버 시간대가 아니라 베트남 날짜(화면·DB와 같은 기준)
TARGET_PER_GROUP = 30

# ── 증분 수집 (2026-09-28) ──────────────────────────────────────────
# 기본 정렬은 "활동순"이라 오래된 글이 댓글로 다시 올라오고 새 글이 그 사이에
# 섞인다 — "이미 본 글 N개 연속이면 중단" 규칙은 새 글을 놓칠 수 있어 쓰지
# 않는다. 대신 고정 상한(스크롤/시간/공고 수)까지 훑고, 이미 본 게시물은
# 처리만 건너뛴다. 이전 실행과 겹친 게시물 수(overlap)를 기록해, 0이면
# "그 사이 새 글이 상한보다 많았을 수 있음(누락 가능)"으로 경고한다.
MAX_SCROLL_STEPS = 15
GROUP_TIME_BUDGET_SEC = 240  # 그룹을 읽는 시간만 — 글을 받는 곳에 넘기고 기다린 시간은 빼고 센다
# 옛 글만 이어지면 멈춤(2026-12-26 하노이 그룹 실행 51946196247: 3일 넘은 글만 끝까지 내려 읽다 수집 서버 브라우저가 죽음) — 접속도 줄어든다.
OLD_ONLY_STEPS = 3
SEEN_KEYS_PER_GROUP = 500
GROUP_PAUSE_SEC = (60, 120)
MAX_CONSECUTIVE_ANOMALY_GROUPS = 2

# 수집 상태(계정 잠금·본 글 기록·마지막 실행) 폴더 = 홈의 공용 폴더(~/jobi-crawler-state/facebook). GitHub 실행기는 매 실행 checkout이
# git에 없는 파일(crawler/state/)을 지워 잠금·본 글 기록이 사라졌다(#872 사전점검). 같은 Facebook 계정을 쓰는 모든 실행
# (미리 보기·한국 조사·run_daily)이 워크플로 설정 없이 같은 폴더를 보게 기본값으로 둔다. CRAWLER_STATE_DIR로 바꿀 수 있다(시험용).
STATE_DIR = Path(os.environ["CRAWLER_STATE_DIR"]) if os.environ.get("CRAWLER_STATE_DIR") else Path.home() / "jobi-crawler-state" / "facebook"
SEEN_STATE_PATH = STATE_DIR / "facebook_seen.json"
EVIDENCE_DIR = STATE_DIR / "evidence"
LAST_RUN_PATH = STATE_DIR / "facebook_last_run.json"  # 마지막 실행 요약(운영 점검·알림용)
# 계정 이상(checkpoint/session_expired) 감지 시 자동 생성되는 잠금. 있으면 크롤러가 아예
# 시작하지 않는다(dry-run 포함) — 사람이 일반 브라우저로 계정을 확인하고 쿠키를 갱신한 뒤
# 직접 지워야 풀린다. (2026-09-28 17:15 VPS에서 세션 만료 — 반복 접속으로 계정 위험을
# 키우지 않도록 정기 실행이든 수동 실행이든 여기서 막는다.)
ACCOUNT_LOCK_PATH = STATE_DIR / "FACEBOOK_ACCOUNT_LOCK"
# 로그인 유지(대표 2026-12-22 "클라우드로"): 수집 서버에서 한 번 로그인(--login)한 브라우저 폴더를 실행 사이에 그대로 쓴다.
# SESSION_PATH는 로그인이 실제로 확인된 뒤에만 생긴다 — 있으면 이 폴더만 쓰고 예전 Secrets 쿠키는 넣지 않는다.
PROFILE_DIR = STATE_DIR / "profile"
SESSION_PATH = STATE_DIR / "FACEBOOK_SESSION"


def write_account_lock(state: str, group_url: str, path: Path = ACCOUNT_LOCK_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        f"state={state}\ngroup={group_url}\nat={datetime.now().isoformat(timespec='seconds')}\n"
        "해제: 계정 상태 확인 → 수집 서버 로그인(crawl-facebook-one.yml mode=login, 성공하면 자동 해제)\n",
        encoding="utf-8")


# 예전 상태 폴더(crawler/state/). 공용 폴더로 옮긴 뒤에도 거기 남은 잠금은 그대로 잠금으로 본다(#881 검토관 — 옮기다 잠금을 잃지 않게).
LEGACY_STATE_DIR = Path(__file__).parent / "state"


def account_lock_reason(path: Path = ACCOUNT_LOCK_PATH) -> str | None:
    """잠금 내용(없으면 None). 기본 경로를 볼 때는 예전 폴더의 잠금도 함께 본다 — 어느 쪽이든 있으면 잠김."""
    candidates = [path]
    if path == ACCOUNT_LOCK_PATH and LEGACY_STATE_DIR / path.name != path:
        candidates.append(LEGACY_STATE_DIR / path.name)
    for c in candidates:
        try:
            return c.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            continue
    return None

# daily = 정기 수집이 하나씩 돌아가며 읽는 그룹(--group next, 대표 2026-12-27 "한 번에 하지 말고 하루에 한두 개씩, 리스트 모아 놓고, 사람이 많은 데"). 새 그룹은 여기에 한 줄.
TARGETS = [
    {"url": "https://www.facebook.com/groups/timvieclamthembacninh", "location": "Bắc Ninh", "daily": True},
    {"url": "https://www.facebook.com/groups/2021992521529100",      "location": "Bắc Ninh", "daily": True},  # 회원 30만
    {"url": "https://www.facebook.com/groups/320969827543294",       "location": "Bắc Ninh", "daily": True},  # 27만
    {"url": "https://www.facebook.com/groups/3583992125194231",      "location": "Bắc Ninh", "daily": True},  # 27만
    {"url": "https://www.facebook.com/groups/1010169270766884",      "location": "Bắc Ninh", "daily": True},  # 공단 25만
    {"url": "https://www.facebook.com/groups/372316376179121",       "location": "Bắc Ninh"},  # 수집 계정이 가입한 그룹(Khắc Niệm)
    # 박장·박닌이 섞인 그룹(대표 2026-12-26 "박장으로 넓히자") — 지역은 글에 적혀 있을 때만 붙는다
    {"url": "https://www.facebook.com/groups/vieclam.9899",          "location": "Bắc Giang"},
    {"url": "https://www.facebook.com/groups/270672257647712",       "location": "Bắc Giang"},
    {"url": "https://www.facebook.com/groups/khucongnghiep.vieclam",  "location": "Bắc Giang"},
    {"url": "https://www.facebook.com/groups/vieclamthembinhduong",  "location": "Bình Dương"},
    {"url": "https://www.facebook.com/groups/timvieclamdanang",      "location": "Đà Nẵng"},
    {"url": "https://www.facebook.com/groups/vieclamtaihcm",         "location": "Hồ Chí Minh"},
    {"url": "https://www.facebook.com/groups/vieclamhanoi24h",       "location": "Hà Nội"},
    # 하노이·박장 공개 그룹(대표 2026-12-26, Facebook 그룹 검색에서 고르고 미리 보기로 확인) — 공개 그룹은 가입하지 않아도 읽힌다
    {"url": "https://www.facebook.com/groups/timvieclamhanoi0",      "location": "Hà Nội", "daily": True},
    {"url": "https://www.facebook.com/groups/819330570031447",       "location": "Bắc Giang", "daily": True},  # KCN Đình Trám
    {"url": "https://www.facebook.com/groups/327799749541310",       "location": "Hà Nội"},
    {"url": "https://www.facebook.com/groups/vieclamhaiphong",       "location": "Hải Phòng"},
    {"url": "https://www.facebook.com/groups/tuyendungdongnai",      "location": "Đồng Nai"},
    {"url": "https://www.facebook.com/groups/vieclamcantho",         "location": "Cần Thơ"},
]

# ── 기본 채용공고 감지 키워드 ────────────────────────────────────────
JOB_KEYWORDS = [
    "tuyển", "cần tuyển", "tuyển dụng", "đang tuyển",
    "cần người", "tìm người", "nhân viên", "full time",
    "part time", "ca làm", "tuyển gấp",
]
COMPENSATION_KEYWORDS = ["lương", "thu nhập", "triệu", "tr/tháng", "đ/tháng"]

# ── 생활밀착형 우선 직종 (Priority 1) ───────────────────────────────
LOCAL_JOB_TYPES = [
    # 카페/식음료
    "pha chế", "barista", "bartender", "cà phê", "cafe", "coffee", "trà sữa",
    # 홀서빙/주방
    "phục vụ", "phục vụ bàn", "phụ bếp", "bếp", "đầu bếp", "nhà hàng", "quán ăn",
    # 매장/캐셔
    "bán hàng", "thu ngân", "cửa hàng", "siêu thị", "tạp hóa", "shop",
    # 물류/창고/포장
    "shipper", "giao hàng", "đóng gói", "phụ kho", "kho", "phân loại hàng",
    # 보안/주차
    "bảo vệ", "giữ xe", "trông xe",
    # 생산직/현장
    "công nhân", "sản xuất", "theo ca", "ca làm", "làm ca", "nhà máy",
    # 근무 형태
    "part-time", "part time", "bán thời gian", "thời vụ", "làm thêm",
    "theo giờ", "nhận ca", "ca sáng", "ca chiều", "ca tối", "ca đêm",
]

# 사무/전문직 거름(OFFICE_JOB_PATTERNS·office_job_term)은 지웠다(대표 2026-12-14 A안): 대표 2026-12-22부터 직무 대분류로 가르지 않는다(전 직무 수집)
# (src/lib/intakeEngine.ts outOfScope — 2·3·4 수집 금지, 1 유지). 낱말 규칙이 AI 판정을 앞서 바꾸지 않는다.

# 주소는 수집기가 읽지 않는다 — Lee 2026-11-07 "주소 읽기를 한 곳으로"(급여와 같은 방식). 원문 주소는 등록 전 위치 확인 서버가
# src/lib/addressReader.ts 한 곳에서 읽고, 그 결과(위치 글자)를 공고 위치로 저장한다(받는 곳 api/intake).
# 옛 extract_district 규칙과 시험 사례(#5157·#5599 등)는 그쪽으로 옮겼다.


# 명백한 비구인 근거: 자금 세탁·기부·돈 쓰기 낱말. 이 낱말이 있으면 구인 글이 아니다.
NON_JOB_PATTERNS = re.compile(
    r"rửa tiền|rua tien|công đức|cong duc|tiêu tiền|tieu tien",
    re.IGNORECASE,
)
# 약한 근거: "trả N triệu"(N백만을 준다) 보수 문구는 "Quán trả 8 triệu/tháng"처럼 정상 구인 글에도 흔하다 —
# 직무 낱말이 없을 때만 비구인 근거로 본다(Lee 2026-11-22: 명백한 근거가 있을 때만 종결). 예전에는 이 문구만 있어도 not_job으로 영구 제외됐다.
PAY_PHRASE_PATTERN = re.compile(r"trả\s+\d+.*triệu", re.IGNORECASE)
# 명시적 모집 문구: "cần 2 bạn" 같은 인원 모집은 구인 키워드가 없어도 구인 글이다.
HIRING_COUNT_RE = re.compile(r"\bcan\s+\d+\s+(?:ban|nguoi|nv|nhan vien)\b")


def non_job_evidence(text: str) -> str | None:
    """구인 글이 아니라는 근거(없으면 None = 구인 글). 판정(early_verdict)과 사유 기록이 같은 함수를 쓴다."""
    t = (text or "").lower()
    strong = NON_JOB_PATTERNS.search(t)
    if strong:
        return f"구인 글 아님: '{strong.group(0)}' (자금 세탁·기부 낱말)"
    if PAY_PHRASE_PATTERN.search(t) and not has_role_hint(text):
        return "구인 글 아님: 직무 근거 없이 보수 문구만 있음"
    if not _has_hiring_signal(t):
        return "구인 근거 없음: 구인 키워드·직무 낱말+보수 낱말·모집 인원 문구가 없음"
    return None


def _has_hiring_signal(t: str) -> bool:
    if any(kw in t for kw in JOB_KEYWORDS):
        return True
    if HIRING_COUNT_RE.search(ascii_key(t)):
        return True
    return any(kw in t for kw in LOCAL_JOB_TYPES) and any(kw in t for kw in COMPENSATION_KEYWORDS)


# ── 구직자 자기홍보글 (2026-09-28) ─────────────────────────────────
# "EM NHẬN LAU NHÀ Ạ – AI CẦN THÌ ỦNG HỘ EM!"(청소 일 받습니다) 같은 글이
# "ai đang cần người lau dọn"의 "cần người"로 구인 키워드에 걸려 통과했다.
# 1인칭 + 일을 받는다/일을 찾는다 표현이 있고, 구인 측 신호(tuyển/lương/
# 급여 단위/ứng viên/hồ sơ…)가 전혀 없을 때만 자기홍보로 본다 — "Quán em cần
# người phụ bếp, lương 8tr"처럼 1인칭 구인글을 잘못 거르지 않기 위해.
SELF_PROMO_PATTERNS = [
    re.compile(r"\b(?:em|minh|toi|chau)\s+(?:chuyen\s+)?nhan\s+(?:lam|lau|don|giup viec|trong|cham|nau|sua|ve sinh|day|kem|cho|cat|may|giat|phu)\b"),
    re.compile(r"\bchuyen nhan\s+(?:lau|don|ve sinh|giup viec|trong|cham|nau|sua|day|kem|cho|giat)\b"),
    re.compile(r"\b(?:em|minh|toi|chau)\s+(?:dang\s+|can\s+|muon\s+)*(?:tim|xin)\s+(?:viec|cong viec)\b"),
    re.compile(r"\bung ho em\b|\bgioi thieu giup (?:em|minh)\b"),
]
EMPLOYER_SIGNAL_RE = re.compile(
    r"\btuyen\b|\bluong\b|thu nhap|ung vien|ho so|phong van|dai ngo|trieu|"
    r"\d+\s*k\s*/\s*(?:gio|h|ngay|ca)\b|\d+\s*tr\b|ben (?:minh|em) can|"
    r"\bcan\s+\d+\s+(?:ban|nguoi|nv|nhan vien)\b"
)


def is_self_promotion(text: str) -> bool:
    """구직자가 자기 노동/서비스를 홍보하는 글(구인 공고 아님)."""
    t = ascii_key(text)
    if not any(p.search(t) for p in SELF_PROMO_PATTERNS):
        return False
    return not EMPLOYER_SIGNAL_RE.search(t)


def is_local_priority(text: str) -> bool:
    """생활밀착형 직종이면 True"""
    t = text.lower()
    return any(kw in t for kw in LOCAL_JOB_TYPES)


def extract_zalo(text: str) -> str:
    """Zalo 번호 추출 — 'zalo: 09xx' 또는 'zalo 09xx' 형태"""
    m = re.search(
        r"zalo[:\s]*([0-9][\s\.\-]?[0-9]{3}[\s\.\-]?[0-9]{3}[\s\.\-]?[0-9]{3,4})",
        text, re.IGNORECASE
    )
    if m:
        return re.sub(r"[\s\.\-]", "", m.group(1))
    # Zalo 언급 없지만 전화번호 첫 번째를 Zalo 로도 쓸 수 있음 — phone과 공유
    return ""


# 급여는 수집기가 읽지 않는다 — 2026-11-01 Lee "읽는 규칙을 하나로". 급여 칸은 src/lib/salaryReader.ts 한 곳에서
# 원문·포스터 글자를 본 뒤 채운다(OCR·상세 채우기 단계). 옛 extract_salary 규칙과 시험 사례는 그쪽으로 옮겼다.


# Lee 2026-10-30(#5157 Highlands): 첫 줄이 제목. 칸 이름만 있는 소제목("Vị trí tuyển dụng:")·사람 이름·전화번호 줄은 건너뛴다.
# 예전 규칙("tuyển/nhân viên" 단어가 있는 첫 줄)은 소제목을 제목으로 잡고 "TÌM ĐỒNG ĐỘI" 같은 진짜 제목을 버렸다.
_TITLE_EMOJI = re.compile(r"[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]+")
_HEADING_ONLY = re.compile(r"^(?:vị trí(?: tuyển dụng)?|thông tin(?: tuyển dụng)?|yêu cầu|quyền lợi|mô tả(?: công việc)?|thời gian(?: làm việc)?|địa (?:điểm|chỉ)(?: làm việc)?|khu vực làm việc|cách nộp hồ sơ|liên hệ|mức lương|lương|phúc lợi)\s*[:：]?$", re.IGNORECASE)

def _title_line(line: str) -> str:
    return re.sub(r"\s{2,}", " ", _TITLE_EMOJI.sub(" ", line)).strip(" -•*:\t")


def extract_title(text: str, company: str = "") -> str:
    lines = [_title_line(l) for l in text.split("\n")]
    for line in [l for l in lines if l][:6]:
        if line.endswith(":") or _HEADING_ONLY.match(line) or is_person_name(line):
            continue
        if re.fullmatch(r"[\d\s.+()-]{8,}", line) or len(line) < 6:
            continue
        return line[:120]
    return f"{company} tuyển dụng" if company else "Tuyển dụng"


# 회사 이름은 수집기가 읽지 않는다 — 받는 곳(api/intake)이 원문 전체를 AI로 읽는다(결정 0010, intakeEngine `_company_from_text`).
# 예전에는 넘기기 전에 위치 확인 서버의 규칙 판독을 한 번 더 불렀지만 받는 곳이 그 값을 쓰지 않아 지웠다(#1503 8-2).


# 마감일 = 마감 이름표(job_quality.DEADLINE_LABEL, 사이트 수집기와 같은 한 곳) 바로 뒤의 날짜만. 예전에는 원문의 첫 날짜를 마감으로 써서
# 면접일·근무 시작일·급여일이 먼저 나오면 그 날짜로 '마감 지남' 보류·잘못된 마감 표시가 났다. 이름표 없는 날짜는 원문에만 남는다.
_DEADLINE_DATE = re.compile(rf"(?:{DEADLINE_LABEL})[^\n\d]{{0,25}}(\d{{1,2}})[\/\-](\d{{1,2}})[\/\-](\d{{4}})", re.IGNORECASE)


def extract_deadline(text: str) -> str | None:
    m = _DEADLINE_DATE.search(text or "")
    if m:
        d, mo, y = m.groups()
        try:
            # 지난 날짜도 그대로 돌려준다(#973): 예전엔 빼서 '마감 없음'으로 공개됐다 — 마감 지난 새 공고는 등록 입구가 원문과 함께 보류함에 남긴다.
            return date(int(y), int(mo), int(d)).isoformat()
        except Exception:
            pass
    return None


GENERIC_TITLE_RE = re.compile(
    r"^(?:tuyen(?:\s+dung)?|can\s+tuyen|thong\s+bao\s+tuyen\s+dung|tuyen\s+nhan\s+su|tuyen\s+nhan\s+vien)\b",
    re.IGNORECASE,
)


ROLE_HINTS = [
    *LOCAL_JOB_TYPES,
    "tạp vụ", "tap vu", "phụ bếp", "phu bep", "phục vụ", "phuc vu",
    "bán hàng", "ban hang", "tư vấn", "tu van", "thu ngân", "thu ngan",
    "công nhân", "cong nhan", "kỹ thuật", "ky thuat", "lái xe", "lai xe",
    "giao hàng", "giao hang", "shipper", "bảo vệ", "bao ve", "lễ tân", "le tan",
]


def has_role_hint(text: str) -> bool:
    """직무 낱말(ROLE_HINTS)이 글에 있는가. 짧은 낱말은 낱말 경계로 본다('kho'가 'khoảng'에 걸리지 않게).
    is_ambiguous_job·non_job_evidence가 같은 확인을 쓴다(Lee 2026-11-22: 직무 근거 없는 보수 문구와 직무가 있는 구인 글을 가름)."""
    key = ascii_key(text)

    def matches(hint: str) -> bool:
        normalized = ascii_key(hint)
        if len(normalized) <= 4 and " " not in normalized:
            return bool(re.search(rf"\b{re.escape(normalized)}\b", key))
        return normalized in key

    return any(matches(hint) for hint in ROLE_HINTS)


def is_ambiguous_job(job: dict) -> bool:
    title = job.get("title", "").strip()
    company = job.get("company", "").strip()
    description = job.get("description", "")
    text = ascii_key(f"{title}\n{company}\n{description}")

    if has_excluded_money_terms(title, company, description):
        return True

    has_role = has_role_hint(f"{title}\n{company}\n{description}")
    has_contact = bool(job.get("employer_phone") or re.search(r"zalo|0\d{9}|@[a-z0-9.-]+", text, re.IGNORECASE))
    is_generic_title = bool(GENERIC_TITLE_RE.search(ascii_key(title)))
    fallback_company = company == "Nhà tuyển dụng Facebook"

    if is_generic_title and not has_role:
        return True
    # 2026-09-28: 09-24 이후 category는 새 13분류 id라 "기타"는 "khac" —
    # "other"만 비교하던 이 조건은 그동안 한 번도 성립하지 않았다.
    if fallback_company and job.get("category") in ("other", "khac") and not has_role:
        return True
    if len(description.replace("[source:facebook]", "").strip()) < 80 and not has_role:
        return True
    if not has_contact and fallback_company and not has_role:
        return True

    return False


def guess_category(text: str) -> str:
    return classify("", "", text)


def browser_user_agent(chromium_version: str, machine: str | None = None) -> str:
    """실제 실행 환경(리눅스 VPS·설치된 Chromium 판)에 맞춘 브라우저 정보(2026-11-25 세션 만료 원인 확인 — 예전 고정값
    'Windows … Chrome/124'는 리눅스 VPS의 실제 Chromium 판과 달랐다). 판 번호는 실제 실행한 브라우저에서 받는다."""
    import platform
    arch = machine or platform.machine() or "x86_64"
    return f"Mozilla/5.0 (X11; Linux {arch}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{chromium_version} Safari/537.36"


async def new_facebook_context(browser, locale: str, extra_args: tuple = ()):
    """Facebook 수집·조사가 같이 쓰는 브라우저 문맥 한 곳 — 실제 환경의 브라우저 정보 + 수집 서버에 유지된 로그인.
    서버 로그인이 아직 없을 때만 예전처럼 Secrets 쿠키를 넣는다(값은 출력하지 않는다). 다 쓰면 context.close()로 닫아야 바뀐 세션이 폴더에 남는다."""
    if SESSION_PATH.exists():
        return await open_profile(browser, locale, extra_args)
    context = await browser.new_context(viewport={"width": 1280, "height": 800},
                                        user_agent=browser_user_agent(browser.version), locale=locale)
    await context.add_cookies(build_cookies())
    return context


async def open_profile(browser, locale: str, extra_args: tuple = ()):
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(PROFILE_DIR, 0o700)
    return await browser.browser_type.launch_persistent_context(
        str(PROFILE_DIR), headless=os.getenv("FB_HEADED") != "1", args=[*BROWSER_ARGS, *extra_args], viewport={"width": 1280, "height": 800},
        user_agent=browser_user_agent(browser.version), locale=locale)


LOGIN_FORM = 'input[name="pass"]'


def login_step(url: str, cookie_names: set, has_form: bool) -> str:
    """로그인 진행 상태: done(로그인됨) / approve(휴대폰 승인·보안 확인 화면) / form(로그인 칸이 남아 있음) / wait(넘어가는 중)."""
    from urllib.parse import urlsplit
    path = urlsplit(url or "").path.lower()
    if any(k in path for k in ("/checkpoint", "/two_step", "/two_factor", "/auth_platform")):
        return "approve"
    if has_form:
        return "form"
    if {"c_user", "xs"} <= set(cookie_names) and "/login" not in path:
        return "done"
    return "wait"


async def read_login_step(page) -> str:
    names = {c.get("name") for c in await page.context.cookies("https://www.facebook.com") if c.get("value")}
    return login_step(page.url, names, (await page.locator(LOGIN_FORM).count()) > 0)


async def login_cli(wait_sec: int) -> int:
    """수집 서버에서 한 번 로그인해 브라우저 폴더에 남긴다(수동 실행 전용). 아이디·비밀번호는 Secrets(FB_LOGIN_ID·FB_LOGIN_PW)에서만 받고 찍지 않는다.
    비밀번호는 실행마다 한 번만 넣는다. 보안 확인은 풀거나 우회하지 않고 사람이 휴대폰에서 승인하기를 기다리며, 안 되면 멈춘다.
    FB_HEADED=1(원격 화면)이면 사람이 그 화면에서 직접 마치도록 제한 시간까지 창을 열어 둔다."""
    headed = os.getenv("FB_HEADED") == "1"
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, args=BROWSER_ARGS)  # 판 번호만 쓴다 — 원격 화면에는 로그인 창 하나만
        context = await open_profile(browser, "vi-VN")
        try:
            page = await context.new_page()
            await stealth_async(page)
            await page.goto("https://www.facebook.com/", wait_until="domcontentloaded", timeout=60000)
            await page.wait_for_timeout(5000)
            state = await read_login_step(page)
            if state != "done":
                if state == "form":
                    user, password = os.getenv("FB_LOGIN_ID", ""), os.getenv("FB_LOGIN_PW", "")
                    if (not user or not password) and not headed:
                        print("::error title=Facebook 로그인 정보 없음::GitHub Secrets에 FB_LOGIN_ID·FB_LOGIN_PW가 필요합니다")
                        return 1
                    if user and password:
                        await page.locator('input[name="email"]').first.fill(user)
                        await page.locator(LOGIN_FORM).first.fill(password)
                        await page.locator(LOGIN_FORM).first.press("Enter")
                elif state != "approve" and not headed:
                    print(f"::error title=Facebook 로그인 칸 없음::화면 상태 {state} — 비밀번호를 넣지 않고 멈춤")
                    await save_evidence(page, "login", f"login_{state}")
                    return 2
                started, last, form_since = time.monotonic(), "", None
                while time.monotonic() - started < wait_sec:
                    await page.wait_for_timeout(3000)
                    try:
                        state = await read_login_step(page)
                    except Exception:  # 화면이 넘어가는 순간 — 다음 번에 다시 본다
                        continue
                    if state != last:
                        print(f"{int(time.monotonic() - started)}초: {state}", flush=True)
                        if state == "approve":
                            print("::notice title=휴대폰 승인 필요::휴대폰 Facebook 앱 알림에서 로그인을 승인해 주세요", flush=True)
                        last = state
                    form_since = (form_since or time.monotonic()) if state == "form" else None
                    if state == "done" or (not headed and form_since and time.monotonic() - form_since > 30):
                        break
            if state == "done":  # 첫 화면을 다시 열어 로그인이 실제로 유지되는지 확인한 뒤에만 기록한다
                await page.goto("https://www.facebook.com/", wait_until="domcontentloaded", timeout=60000)
                await page.wait_for_timeout(5000)
                state = await read_login_step(page)
            if state != "done":
                reason = {"form": "아이디·비밀번호가 거절됐거나 보안 확인 필요", "approve": "휴대폰 승인·보안 확인이 끝나지 않음"}.get(state, "로그인 확인 안 됨")
                print(f"::error title=Facebook 로그인 안 됨::{reason} — 다시 시도하지 않고 멈춤")
                await save_evidence(page, "login", f"login_{state}")
                write_account_lock(f"login_{state}", "login")
                return 2
        finally:
            await context.close()
            await browser.close()
    SESSION_PATH.write_text(f"at={datetime.now().isoformat(timespec='seconds')}\n", encoding="utf-8")
    for lock in (ACCOUNT_LOCK_PATH, LEGACY_STATE_DIR / ACCOUNT_LOCK_PATH.name):
        lock.unlink(missing_ok=True)
    print("✅ Facebook 로그인 확인 — 수집 서버에 저장(다음 실행부터 이 로그인을 그대로 씀)")
    return 0


def build_cookies() -> list[dict]:
    if not FB_C_USER or not FB_XS:
        raise RuntimeError("FB_C_USER, FB_XS 쿠키가 .env에 없습니다.")
    cookies = [
        {"name": "c_user", "value": FB_C_USER, "domain": ".facebook.com", "path": "/"},
        {"name": "xs",     "value": FB_XS,     "domain": ".facebook.com", "path": "/"},
    ]
    if FB_DATR:
        cookies.append({"name": "datr", "value": FB_DATR, "domain": ".facebook.com", "path": "/"})
    if FB_FR:
        cookies.append({"name": "fr",   "value": FB_FR,   "domain": ".facebook.com", "path": "/"})
    return cookies


NOISE_PATTERNS = re.compile(
    r"(답글 달기|번역 보기|공유하기|팔로우|더 보기|답글 \d+개 보기|이종민 이름으로|댓글 달기"
    r"|\d+주|\d+일|\d+시간|\d+분 전"
    r"|·\n팔로우|·\n\d+[주일시분]"
    r"|\n\d+\n\d+\n)",
    re.MULTILINE
)

# 펼친 뒤 본문 끝에 붙는 '접기' 버튼 문구(2026-09-28 VPS: "...Tăng Quang)] 적게 보기")
TRAILING_TOGGLE_RE = re.compile(r"\s*(?:적게 보기|Ẩn bớt|See less)\s*$", re.IGNORECASE)


def clean_text(text: str) -> str:
    text = NOISE_PATTERNS.sub("", text)
    text = TRAILING_TOGGLE_RE.sub("", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()

def is_person_name(line: str) -> bool:
    words = line.strip().split()
    if 1 <= len(words) <= 3 and all(w[0].isupper() for w in words if w):
        if not any(kw in line.lower() for kw in JOB_KEYWORDS):
            return True
    return False


# ── 페이지 상태 판정 (2026-09-28) ───────────────────────────────────
# 옛 is_login_wall()은 "로그인 단어 있음 + 베트남어/영어 피드 단어 없음"으로
# 판정해, 계정 UI가 한국어일 때(댓글 달기/좋아요) 정상 피드도 로그인 벽으로
# 오탐할 수 있었다(2026-09-28 정렬 파라미터 URL에서 실제로 걸림, 원인 미확정).
# 이제는 URL/쿠키/피드 존재 같은 객관 신호를 먼저 보고, 문구 검사는 피드가
# 없을 때만 쓴다.
CHECKPOINT_MARKERS = [
    "xác minh danh tính", "xác nhận danh tính", "tài khoản của bạn đã bị khóa",
    "tạm thời bị khóa", "confirm your identity", "security check",
    "your account has been locked", "account is temporarily locked",
    "본인 확인", "보안 확인", "계정이 일시적으로 잠", "계정이 잠겼",
]


class AccountStop(Exception):
    """계정 위험/세션 만료 — 전체 수집 즉시 중단, 사람 확인 전 재실행 금지."""

    def __init__(self, state: str, group_url: str):
        super().__init__(f"{state} at {group_url}")
        self.state = state
        self.group_url = group_url


def classify_page_signals(url: str, has_c_user: bool, has_feed: bool, body_head: str) -> str:
    """ok / checkpoint / session_expired / anomaly 중 하나."""
    u = (url or "").lower()
    b = (body_head or "").lower()
    if "/checkpoint" in u:
        return "checkpoint"
    if not has_feed and any(m in b for m in CHECKPOINT_MARKERS):
        return "checkpoint"
    if "/login" in u or "login.php" in u or not has_c_user:
        return "session_expired"
    if not has_feed:
        return "anomaly"
    return "ok"


async def inspect_page_state(page) -> str:
    try:
        body = await page.locator("body").inner_text(timeout=5000)
    except Exception:
        body = ""
    cookies = await page.context.cookies("https://www.facebook.com")
    has_c_user = any(c.get("name") == "c_user" and c.get("value") for c in cookies)
    has_feed = (await page.locator('[role="feed"]').count()) > 0 or (await article_count(page)) > 0
    return classify_page_signals(page.url, has_c_user, has_feed, body[:3000])


def page_signal_summary(url: str, title: str, cookie_names: list[str], has_feed: bool, login_form: bool, body_head: str) -> dict:
    """정상이 아닌 화면의 판정 근거만(2026-11-25 세션 만료 원인 확인) — GitHub 실행 기록에 남겨도 되는 값만 모은다.
    쿠키는 이름만(값 없음), 주소는 호스트·경로만(검색어·조각 없음, 숫자 묶음은 #), 본문은 넣지 않고 어떤 보안 확인 낱말이 보였는지만."""
    from urllib.parse import urlsplit
    parts = urlsplit(url or "")
    path = re.sub(r"\d{4,}", "#", parts.path or "")[:80]
    b = (body_head or "").lower()
    return {
        "url": f"{parts.netloc}{path}",
        "title": re.sub(r"\d{4,}", "#", (title or "").strip())[:80],
        "cookie_names": sorted({str(n) for n in cookie_names if n})[:20],
        "has_c_user": "c_user" in set(cookie_names),
        "has_feed": bool(has_feed),
        "login_form": bool(login_form),
        "checkpoint_markers": [m for m in CHECKPOINT_MARKERS if m in b],
    }


async def save_evidence(page, group_url: str, state: str) -> None:
    """정상이 아닌 페이지는 스크린샷+본문 앞부분을 남겨 사람이 원인을 판단하게 한다
    (state/ 는 gitignore — 그룹 게시자 이름 등이 포함될 수 있어 커밋 금지)."""
    try:
        EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
        slug = re.sub(r"[^\w]+", "_", group_url.rstrip("/").split("/")[-1])[:40]
        stem = EVIDENCE_DIR / f"{datetime.now():%Y%m%d_%H%M%S}_{slug}_{state}"
        await page.screenshot(path=f"{stem}.png")
        try:
            body = await page.locator("body").inner_text(timeout=5000)
        except Exception:
            body = ""
        stem.with_suffix(".txt").write_text(f"url: {page.url}\n\n{body[:2000]}", encoding="utf-8")
        print(f"    🧾 증거 저장: {stem.name}.png/.txt")
        # 판정 근거 요약은 실행 기록에도 남긴다(화면 사진·본문은 VPS에만 — 게시자 이름 등이 있을 수 있어서). 쿠키 값·본문·검색어는 넣지 않는다.
        cookie_names = [c.get("name") for c in await page.context.cookies("https://www.facebook.com")]
        has_feed = (await page.locator('[role="feed"]').count()) > 0
        login_form = (await page.locator('input[name="pass"], input[name="email"]').count()) > 0
        summary = page_signal_summary(page.url, await page.title(), cookie_names, has_feed, login_form, body[:3000])
        print(f"::warning title=Facebook 화면 상태 {state}::{json.dumps(summary, ensure_ascii=False)}")
    except Exception as e:
        print(f"    ⚠️ 증거 저장 실패: {e}")


def mobile_group_url(url: str) -> str:
    return url.replace("https://www.facebook.com/", "https://m.facebook.com/")


# ── 게시물 식별 / 작성 시각 ───────────────────────────────────────────
POST_ID_PATTERNS = [
    re.compile(r"/posts/([A-Za-z0-9]+)"),
    re.compile(r"/permalink/(\d+)"),
    re.compile(r"[?&]story_fbid=([A-Za-z0-9]+)"),
    re.compile(r"[?&]multi_permalinks=(\d+)"),
]


def extract_post_id(url: str) -> str:
    for pattern in POST_ID_PATTERNS:
        m = pattern.search(url or "")
        if m:
            return m.group(1)
    return ""


def post_key(post: dict) -> str:
    """퍼머링크 ID가 있으면 그것, 없으면 정규화한 본문 앞부분의 해시."""
    post_id = extract_post_id(post.get("postUrl", ""))
    if post_id:
        return f"id:{post_id}"
    normalized = re.sub(r"\s+", " ", (post.get("text") or "").lower()).strip()[:200]
    return "h:" + hashlib.sha1(normalized.encode("utf-8")).hexdigest()[:16]


EN_MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}


def _date_or_none(year: int, month: int, day: int, now: datetime, year_given: bool):
    try:
        dt = datetime(year, month, day)
    except ValueError:
        return None
    if not year_given and dt.date() > now.date():
        try:
            dt = datetime(year - 1, month, day)
        except ValueError:
            return None
    return dt


def parse_time_label(label: str, now: datetime | None = None) -> dict | None:
    """게시물 시간 링크 문구("방금", "3시간", "hôm qua", "20 tháng 9"...)를 추정 시각으로.

    결과는 {"estimate": ISO, "precision": minute|hour|day|week} — 상대시간은
    본질적으로 근사값이라 DB의 posted_at(수집일, 사이트 정렬 기준)에는 쓰지
    않고 로그/결과 파일에만 남긴다. 해석 못 하면 None(추측하지 않음).
    "day"(YYYY-MM-DD)는 표시가 가리킬 수 있는 시각 범위 전체가 한 달력 날짜 안일 때만 붙는다 — 날짜 표시·"hôm qua"·
    "vừa xong"은 그 날짜, "N phút/giờ"는 [now-(N+1)단위, now-N단위]가 같은 날일 때만, "N ngày/tuần"은 날짜가 둘 이상 가능해 붙지 않는다
    (원문 게시일 source_posted_on — 중복 판정의 최신 판단에만, 대표 2026-12-18. 날짜를 지어내지 않는다).
    """
    if not label:
        return None
    now = now or datetime.now()
    s = label.strip().lower()

    def out(dt: datetime, precision: str, span: timedelta = timedelta(0)) -> dict:
        res = {"estimate": dt.isoformat(timespec="minutes"), "precision": precision}
        if (dt - span).date() == dt.date():   # 가능한 시각 범위 [dt-span, dt]가 한 날짜 안일 때만 그 날짜
            res["day"] = dt.date().isoformat()
        return res

    # 절대 날짜 먼저("9월 20일"의 "20일"이 상대 N일로 잡히지 않도록)
    m = re.search(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일", s)
    if m:
        dt = _date_or_none(int(m.group(1)), int(m.group(2)), int(m.group(3)), now, True)
        return out(dt, "day") if dt else None
    m = re.search(r"(\d{1,2})월\s*(\d{1,2})일", s)
    if m:
        dt = _date_or_none(now.year, int(m.group(1)), int(m.group(2)), now, False)
        return out(dt, "day") if dt else None
    m = re.search(r"(\d{1,2})\s*tháng\s*(\d{1,2})(?:,?\s*(\d{4}))?", s)
    if m:
        year = int(m.group(3)) if m.group(3) else now.year
        dt = _date_or_none(year, int(m.group(2)), int(m.group(1)), now, bool(m.group(3)))
        return out(dt, "day") if dt else None
    m = re.search(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?", s)
    if m:
        year = int(m.group(3)) if m.group(3) else now.year
        dt = _date_or_none(year, EN_MONTHS[m.group(1)], int(m.group(2)), now, bool(m.group(3)))
        return out(dt, "day") if dt else None

    if s.startswith(("방금", "vừa xong", "just now")):
        return out(now, "minute")
    if re.search(r"어제|hôm qua|yesterday", s):
        return out(now - timedelta(days=1), "day")
    m = re.search(r"(\d+)\s*(분|phút|mins?\b|minutes?\b|m\b)", s)
    if m:
        return out(now - timedelta(minutes=int(m.group(1))), "minute", timedelta(minutes=1))
    m = re.search(r"(\d+)\s*(시간|giờ|hrs?\b|hours?\b|h\b)", s)
    if m:
        return out(now - timedelta(hours=int(m.group(1))), "hour", timedelta(hours=1))
    m = re.search(r"(\d+)\s*(일|ngày|days?\b|d\b)", s)
    if m:
        return out(now - timedelta(days=int(m.group(1))), "day", timedelta(days=1))
    m = re.search(r"(\d+)\s*(주|tuần|weeks?\b|w\b)", s)
    if m:
        return out(now - timedelta(weeks=int(m.group(1))), "week", timedelta(weeks=1))
    return None


def posted_day(label: str, now_vn: datetime | None = None) -> str | None:
    """Facebook 글 시각 표시 → 원문 게시일(베트남 날짜, 'YYYY-MM-DD') 또는 None. 한 날짜로 정해질 때만(parse_time_label "day")."""
    now_vn = now_vn or datetime.now(timezone(timedelta(hours=7))).replace(tzinfo=None)
    return (parse_time_label(label, now_vn) or {}).get("day")


# ── 이전 실행 상태 (그룹별 이미 처리한 게시물 키) ──────────────────────
def load_seen_state(path: Path = SEEN_STATE_PATH) -> dict:
    """상태 파일 → 없거나 깨졌으면 .bak → 그것도 없으면 빈 상태. 빈 상태여도 DB 중복
    방지(본문 지문·제목+회사)가 재저장을 막는다(처리 시간만 늘어남)."""
    tries = [path, path.with_suffix(path.suffix + ".bak")]
    if path == SEEN_STATE_PATH and LEGACY_STATE_DIR / path.name != path:
        tries.append(LEGACY_STATE_DIR / path.name)  # 공용 폴더로 처음 옮길 때 예전 본 글 기록을 이어받는다(#881)
    for candidate in tries:
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
            if candidate != path:
                print(f"  ⚠️ 상태 파일 대신 백업 사용: {candidate.name}")
            return data
        except FileNotFoundError:
            continue
        except Exception as e:
            print(f"  ⚠️ 상태 파일 읽기 실패({candidate.name}): {e}")
    return {}


def merge_seen_keys(old_keys: list[str], new_keys: list[str], limit: int = SEEN_KEYS_PER_GROUP) -> list[str]:
    merged: list[str] = []
    for key in [*new_keys, *old_keys]:
        if key not in merged:
            merged.append(key)
    return merged[:limit]


def drop_from_seen(group_stats: list[dict], keys: set[str]) -> None:
    """저장하지 못한 글은 '본 글'로 기록하지 않는다 → 다음 실행에서 다시 처리."""
    for g in group_stats:
        g["final_keys"] = [k for k in g.get("final_keys", []) if k not in keys]


def drop_failed_from_seen(group_stats: list[dict]) -> None:
    drop_from_seen(group_stats, JOB_ERRORS.failed_keys())


def next_group(state: dict) -> str:
    """정기 수집 목록(daily)에서 읽은 지 가장 오래된 그룹의 주소. 직전에 박닌이 아닌 곳을 읽었으면 박닌에서 고른다 — 박닌이 빠지는 날이 없게(대표 2026-12-27)."""
    daily = [t for t in TARGETS if t.get("daily")]
    read_at = lambda t: state.get(t["url"], {}).get("updated_at", "")
    last = max(daily, key=read_at)
    if read_at(last) and last["location"] != "Bắc Ninh":
        daily = [t for t in daily if t["location"] == "Bắc Ninh"]
    return min(daily, key=read_at)["url"]


SCHEDULE_GAP_HOURS = 8
SCHEDULE_DAY_HOURS = range(7, 23)  # 베트남 시각 — 밤에는 읽지 않는다


def should_rest(state: dict, now: datetime | None = None) -> str:
    """자동 실행(GitHub 예약·Zalo 정기 수집 뒤)이 이번에 쉴 이유, 없으면 "". 예약이 자주 빠져 자리를 여러 개 두므로, 밤이거나 정기 수집 목록(daily)을 SCHEDULE_GAP_HOURS 안에 읽었으면 쉰다(하루 두 번까지)."""
    now = now or datetime.now().astimezone()
    if now.astimezone(timezone(timedelta(hours=7))).hour not in SCHEDULE_DAY_HOURS:
        return "밤 시간"
    last = max(state.get(t["url"], {}).get("updated_at", "") for t in TARGETS if t.get("daily"))
    if last and now - datetime.fromisoformat(last).astimezone() < timedelta(hours=SCHEDULE_GAP_HOURS):
        return f"{SCHEDULE_GAP_HOURS}시간 안에 이미 읽음"
    return ""


def save_and_mark_seen(to_save: list[dict], seen_state: dict, group_stats: list[dict]) -> list[dict]:
    """저장 → 오류 공고를 '본 글'에서 뺌 → '본 글' 기록. 정기 수집은 새 글을 판정 직후 이미 넘겼으므로(hand_off) 빈 목록으로 불러 마무리만 한다.
    저장 중 예외(연속 3건 오류·중간 종료)가 나면 '본 글'을 아예 기록하지 않아 이번 실행의 글 전부가 다음 실행에서 다시 처리된다
    (이미 넘긴 글은 받는 곳이 같은 공고로 판정)."""
    saved = save_to_supabase(to_save)
    hold_review_posts(group_stats)  # 판단 보류 글은 보류함에 보관 — 보관한 글만 '본 글'로 기록
    drop_failed_from_seen(group_stats)  # 오류로 저장 못 한 글은 다음 실행에서 다시(#872 ②)
    save_seen_state(seen_state, group_stats)  # DB 저장이 끝난 뒤에만 "처리함"으로 기록
    return saved


def save_seen_state(state: dict, group_stats: list[dict], path: Path = SEEN_STATE_PATH) -> None:
    for stats in group_stats:
        entry = state.get(stats["group"], {})
        if stats.get("state") != "ok":  # 안 열린 그룹도 연 시각은 남긴다 — 그 그룹만 계속 이번 차례가 되지 않게(next_group)
            state[stats["group"]] = {**entry, "updated_at": datetime.now().isoformat(timespec="seconds")}
            continue
        state[stats["group"]] = {
            # 최종 판정된 글만 '본 글'로 기록(잘림·시각 미확인은 다음 실행에서 재시도)
            "keys": merge_seen_keys(entry.get("keys", []), stats["final_keys"]),
            "updated_at": datetime.now().isoformat(timespec="seconds"),
        }
    write_json_atomic(path, state, keep_backup=True)
    print(f"  💾 수집 상태 저장: {path.name}")


def write_json_atomic(path: Path, data, keep_backup: bool = False) -> None:
    """임시 파일에 쓴 뒤 교체 — 쓰는 도중 중단돼도 기존 파일이 깨지지 않는다.
    keep_backup이면 직전 파일을 .bak으로 한 부 보존(상태 파일 소실·손상 대비)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    if keep_backup and path.exists():
        os.replace(path, path.with_suffix(path.suffix + ".bak"))
    os.replace(tmp, path)


def page_navigated(exc: BaseException) -> bool:
    """playwright가 '페이지가 바뀌어 실행 문맥이 없어짐'으로 실패했는가(스크롤 중 Facebook 쪽 이동). 다른 오류와 구분한다."""
    msg = str(exc)
    return "Execution context was destroyed" in msg or "because of a navigation" in msg


async def expand_visible_posts(page) -> None:
    """최상위 게시물 본문의 '더 보기' 버튼만 누른다(2026-09-28: 예전엔 페이지 전체의
    링크까지 '더 보기'를 포함하면 눌러 엉뚱한 곳을 누를 수 있었다)."""
    await page.evaluate("() => {" + TOP_LEVEL_POSTS_JS + """
        for (const el of tops) {
            const btn = seeMoreBtn(el)
            if (btn) { try { btn.click() } catch {} }
        }
    }""")


async def article_count(page) -> int:
    return await page.evaluate("""() => {
        const selectors = [
            '[role="article"]',
            'div[data-ad-preview="message"]',
            'div[aria-posinset]',
            'div[data-ft]'
        ]
        return Math.max(...selectors.map(sel => document.querySelectorAll(sel).length), 0)
    }""")


# 최상위 게시물 요소만(댓글은 게시물 안에 중첩된 role=article이라 제외).
TOP_LEVEL_POSTS_JS = """
    const CAND = '[role="article"], div[aria-posinset], div[data-ft]'
    const tops = [...document.querySelectorAll(CAND)]
        .filter(el => !(el.parentElement && el.parentElement.closest(CAND)))
    const LINK = 'a[href*="/posts/"], a[href*="story_fbid"], a[href*="/permalink/"], a[href*="multi_permalinks"]'
    const SEE_MORE_RE = /^(더 보기|Xem thêm|See more)(\\.\\.\\.|…)?$/
    // 이 게시물 본문 소속(댓글 등 중첩 후보·링크 아님)의 '더 보기' — 글자가 정확히 일치하는
    // 가장 안쪽 요소를 찾고, 클릭은 가장 가까운 role=button(없으면 그 요소)에 한다.
    // (2026-09-28 VPS: role=button만 찾던 방식은 실제 페이스북에서 펼치기 실패)
    const seeMoreBtn = el => {
        const hits = [...el.querySelectorAll('div, span, [role="button"]')]
            .filter(n => SEE_MORE_RE.test((n.innerText || '').trim()))
        const deepest = hits.filter(n => !hits.some(m => m !== n && n.contains(m)))
        for (const n of deepest) {
            if (n.closest('a[href]')) continue
            if (n.closest(CAND) !== el) continue
            return n.closest('[role="button"]') || n
        }
        return null
    }
    // 펼치기 실패 진단용: 후보 요소 구조만(본문 값 없음)
    const seeMoreDebug = el => [...el.querySelectorAll('div, span, [role="button"], a')]
        .filter(n => /더 보기|Xem thêm|See more/.test((n.innerText || '').trim()) && (n.innerText || '').trim().length < 20)
        .slice(0, 8)
        .map(n => ({ tag: n.tagName, role: n.getAttribute('role'), text: (n.innerText || '').trim(),
                     inLink: !!n.closest('a[href]'), ownPost: n.closest(CAND) === el,
                     children: n.children.length }))
    // 이 게시물에 붙인 사진만(받는 곳의 포스터 대조·대표 사진에 쓰임): 댓글(중첩 후보) 안의 사진과 링크 미리 보기(다른 사이트·l.facebook.com으로 가는
    // 링크 안 그림)는 뺀다 — 소속 판정은 '더 보기'와 같은 기준(가장 가까운 후보가 이 게시물). 링크 안 그림은 Facebook 사진·동영상 링크일 때만.
    const FB_HOSTS = ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com']
    const isMediaLink = href => {
        try {
            const u = new URL(href, location.href)
            return FB_HOSTS.includes(u.hostname) && /\\/(photo|photos|videos|reel|watch)(\\/|\\.php|$)/.test(u.pathname)
        } catch { return false }
    }
    const mediaOf = el => [...el.querySelectorAll('img[src]')].filter(img => {
        if (img.closest(CAND) !== el) return false
        const link = img.closest('a[href]')
        if (link && !isMediaLink(link.href)) return false
        const src = img.src || ''
        const width = img.naturalWidth || img.width || 0
        return (src.includes('scontent') || src.includes('fbcdn')) && !src.includes('emoji') && width > 80
    }).map(img => img.src)
    const textOf = el => {
        const preview = el.querySelector('[data-ad-preview="message"]')
        const nodes = preview ? [preview] : [...el.querySelectorAll('[dir="auto"]')]
        const lines = []
        for (const n of nodes) {
            const t = (n.innerText || n.textContent || '').trim()
            if (t && t.length > 2) lines.push(t)
        }
        return [...new Set(lines)].join('\\n').trim()
    }
"""


async def extract_visible_posts(page) -> dict:
    """{posts, placeholders, total} — 텍스트도 퍼머링크도 없는 요소는 아직 안 채워진
    자리 표시자로 따로 센다(이미 본 글/끝으로 판단하지 않음)."""
    return await page.evaluate("() => {" + TOP_LEVEL_POSTS_JS + """
        const posts = []
        let placeholders = 0
        const emptyIdx = []
        let lastFilled = -1

        for (const [idx, el] of tops.entries()) {
            el.setAttribute('data-jobi-idx', String(idx))
            const text = textOf(el)
            const linkEl = el.querySelector(LINK)
            const postUrl = linkEl ? linkEl.href : ''
            if (!text && !postUrl) { placeholders++; emptyIdx.push(idx); continue }
            lastFilled = idx
            if (!text || text.length < 30) continue
            // 본문 앞부분이 같다고 거르지 않는다 — 다른 게시물이 같은 첫 줄로 시작할 수 있다. 같은 글 판정은 게시물 키(post_key) 한 곳,
            // 내용이 같은 다른 글(중복 공고)은 받는 곳이 판정한다.

            const imgs = mediaOf(el)

            const timeLabel = linkEl
                ? ((linkEl.innerText || '').trim() || linkEl.getAttribute('aria-label') || '')
                : ''
            posts.push({ text, images: imgs, postUrl, timeLabel, idx,
                         posinset: el.getAttribute('aria-posinset'),
                         hasSeeMore: !!seeMoreBtn(el) })
        }
        // 마지막으로 채워진 글보다 위의 빈 칸 = 화면 밖으로 밀려 비워진(이미 읽은) 글,
        // 아래의 빈 칸 = 아직 채워지는 중인 글
        const above = emptyIdx.filter(i => i < lastFilled).length
        return { posts, placeholders, above, pending: placeholders - above, total: tops.length }
    }""")


SEE_MORE_LABELS = ("더 보기", "Xem thêm", "See more")


def is_truncated_post(raw_text: str, has_see_more: bool = False) -> bool:
    """'더 보기'를 못 펼친 미리보기 본문인지. 버튼이 남아 있거나, 본문이 말줄임표/
    '더 보기' 문구로 끝나면 잘린 것으로 본다(2026-09-28 보조강사 공고: 제목 + '…'만 수집)."""
    if has_see_more:
        return True
    t = (raw_text or "").rstrip()
    return t.endswith(("…", "...")) or t.endswith(SEE_MORE_LABELS)


async def expand_and_reread(page, idx: int) -> dict:
    """잘린 게시물 하나만 실제 마우스 클릭으로 펼친 뒤 다시 읽는다.
    실패 시 {"text": None, "debug": {...}} — 후보 요소 구조를 남겨 원인 판단에 쓴다."""
    READ = "(idx) => {" + TOP_LEVEL_POSTS_JS + """
        const el = document.querySelector(`[data-jobi-idx="${idx}"]`)
        if (!el) return null
        const btn = seeMoreBtn(el)
        if (btn) btn.setAttribute('data-jobi-more', String(idx))
        return { text: textOf(el), hasSeeMore: !!btn, candidates: seeMoreDebug(el),
                 tail: textOf(el).slice(-12) }
    }"""
    before = await page.evaluate(READ, idx)
    if not before:
        return {"text": None, "debug": {"reason": "element_gone"}}
    if not before["hasSeeMore"]:
        return {"text": None, "debug": {"reason": "no_button", "candidates": before["candidates"],
                                        "tail": before["tail"]}}
    try:
        btn = page.locator(f'[data-jobi-more="{idx}"]').first
        await btn.scroll_into_view_if_needed(timeout=3000)
        await btn.click(timeout=3000)
    except Exception as e:
        return {"text": None, "debug": {"reason": f"click_failed: {type(e).__name__}",
                                        "candidates": before["candidates"]}}
    after = None
    for _ in range(6):  # 최대 3초 동안 펼쳐지기를 기다림
        await page.wait_for_timeout(500)
        after = await page.evaluate(READ, idx)
        if after and not is_truncated_post(after["text"], after["hasSeeMore"]):
            return {"text": after["text"], "hasSeeMore": False}
    return {"text": None, "debug": {"reason": "still_truncated_after_click",
                                    "candidates": (after or before)["candidates"],
                                    "tail": (after or before)["tail"]}}


async def goto_with_retry(page, url: str) -> bool:
    """네트워크성 로딩 실패만 60초 뒤 1회 재시도."""
    for attempt in (1, 2):
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=30000)
            await page.wait_for_timeout(3000)
            return True
        except Exception as e:
            print(f"  ⛔ 로딩 실패({attempt}/2): {e}")
            if attempt == 1:
                await page.wait_for_timeout(60000)
    return False


# ── 저장 전 검사 흐름 (2026-09-28) ─────────────────────────────────────
# 순서: 구인 여부 → 본문 전문 여부 → 게시 시각 신뢰도·최신성 → 필수 정보 → (중복은
# 같은 실행 안 본문 중복 + 저장 직전 DB 중복). 모든 판정은 코드+사유로 결과에 남긴다.
#
# 최신성 기준 FB_MAX_POST_AGE_DAYS(기본 3일)의 근거:
#  - local_jobs.posted_at에는 수집일이 들어가므로, 오래된 글을 저장하면 사이트에 "오늘
#    올라온 공고"처럼 보인다(2026-09-28 HCM DRY-RUN에서 2019~2021년 글 2건이 구인 후보로
#    통과 — 이 기준이 없으면 그대로 저장될 뻔함).
#  - 그룹 구인글은 급구·단기가 많아 며칠 지나면 마감된 경우가 많다.
#  - 하루 1회 실행이면 1일치로 충분하지만, 실행 실패·지연을 2일 여유로 흡수한다.
#  근거가 바뀌면 환경변수/--max-age-days로 조정한다.
MAX_POST_AGE_DAYS = float(os.getenv("FB_MAX_POST_AGE_DAYS", "3"))
FEED_STALL_STEPS = 3  # 새 ID·새 요소·문서 높이 증가가 모두 없는 스텝이 이만큼 연속이면 종료

# 판정은 네 갈래다(Lee 2026-11-22 크롤링 정상화 — 예전에는 '명백한 부적합'과 '지금 근거로 판정 못 함'이 ambiguous·missing_required로
# 섞여 '본 글' 기록이 돼 다시 판정할 기회 없이 영구 제외됐다):
# ① 정상: accepted — 기존 저장 단계(등록 입구)로.
# ② 명백한 제외(근거를 사유에 기록하고 종결 = 수집 상태에 '본 글'로 기록):
#    not_job(구인 글 아님 근거) · self_promo(구직자 홍보) · too_old · money(전담 채권) ·  (사무/전문직도 수집, 12-22)
#    policy_excluded(공고 정책이 정한 제외, 예: 기업 간 계약 영업) · dup_in_run(같은 게시물 키가 다른 그룹에도 보임 — 한 번만 넘김, merge_group_jobs)
FINAL_DECISIONS = {"accepted", "not_job", "self_promo", "money", "policy_excluded", "too_old", "dup_in_run"}
# ③ 본문·시각을 못 읽음: 다음 실행에서 같은 글을 다시 읽는다(기록하지 않음)
RETRY_DECISIONS = {"truncated", "time_unknown"}
# ④ 인식 실패(원문 정보 부족·모호 — 정책 review·직무 불분명·제목 읽기 실패·연락처 미기재): 부적합이라는 근거가 아니다. 원문·출처·사유를 남겨
#    기존 보류함(review, research_artifacts)에 보관한다. 보관이 성공한 글만 '본 글'로 기록한다(보관 실패는 다음 실행에서 다시 만남).
#    연락처 미기재는 공개 불가 사유일 뿐 영구 제외가 아니다 — 보류함은 비공개이고 공개는 DB 입구의 기존 공개 판정이 그대로 막는다.
HOLD_DECISIONS = {"review"}
# ⑤ 파서·수집기 오류(예외·화면 구조 추출 실패): 판정이 아니다. 보류함에 숨기지 않고 공통 장애 기록(JOB_ERRORS)으로 분리한다.
#    '본 글'로 기록하지 않아 다음 실행에서 다시 읽고, 실행 결과는 실패로 남는다.
ERROR_DECISIONS = {"parser_error"}


def post_age_hours(time_info: dict | None, now: datetime) -> float | None:
    if not time_info or not time_info.get("estimate"):
        return None
    try:
        est = datetime.fromisoformat(time_info["estimate"])
    except ValueError:
        return None
    return max(0.0, (now - est).total_seconds() / 3600)


def early_verdict(text: str, full_text_ok: bool) -> tuple[str, list[str]] | None:
    """원문 글자만으로 정해지는 앞 단계 판정(없으면 None). 일반 수집(evaluate_post)과 미리 보기 뒤 선택 저장(judge_text)이 같은 함수를 쓴다.
    명백한 제외는 근거를 사유에 남긴다."""
    if not text:
        return "not_job", ["구인 근거 없음: 본문 없음"]
    evidence = non_job_evidence(text)
    if evidence:
        return "not_job", [evidence]
    if is_self_promotion(text):
        return "self_promo", ["구직자 자기홍보"]
    if not full_text_ok:
        return "truncated", ["본문 전문 미확보('더 보기' 펼치기 실패)"]
    return None


def judge_read(text: str, location: str, images: list | None) -> tuple[str, list[str], dict | None]:
    """원문을 읽고(parse_post) 판정한다(judge_parsed_job). 보류(review)는 보관할 수 있게 읽은 공고를 함께 돌려준다 — 저장 후보가 아니다."""
    job = parse_post({"text": text, "location": location, "images": images or []})
    code, reasons = judge_parsed_job(job)
    if code == "accepted":
        return "accepted", [], job
    return code, reasons, (job if code in HOLD_DECISIONS else None)


def evaluate_post(text: str, time_info: dict | None, full_text_ok: bool, location: str,
                  images: list | None = None, now: datetime | None = None,
                  max_age_days: float | None = None) -> tuple[str, list[str], dict | None]:
    """일반 수집의 글 한 건 판정 → (판정 코드, 사유, 저장 후보 또는 보관할 job 또는 None)."""
    now = now or datetime.now()
    max_age = MAX_POST_AGE_DAYS if max_age_days is None else max_age_days
    early = early_verdict(text, full_text_ok)
    if early:
        return early[0], early[1], None
    age_h = post_age_hours(time_info, now)
    if age_h is None:
        return "time_unknown", ["게시 시각 해석 불가"], None
    if age_h > max_age * 24:
        return "too_old", [f"게시 {age_h / 24:.1f}일 전 > 기준 {max_age:g}일"], None
    return judge_read(text, location, images)


def judge_text(text: str, full_text_ok: bool, location: str, images: list | None = None) -> tuple[str, list[str], dict | None]:
    """미리 보기 결과를 다시 읽는 선택 저장의 판정 — 시각·최신성(수집 때 이미 거른 것)만 빼고 evaluate_post와 같은 함수(early_verdict·judge_read)를 쓴다."""
    early = early_verdict(text, full_text_ok)
    if early:
        return early[0], early[1], None
    return judge_read(text, location, images)


def evaluate_post_isolated(key: str, text: str, time_info: dict | None, full_text_ok: bool, location: str,
                           images: list | None, now: datetime, max_age_days: float | None) -> tuple[str, list[str], dict | None]:
    """evaluate_post의 예외를 글 한 건에 가둔다. 파서·수집기 오류(예외)는 판정이 아니다 — 보류함·'본 글' 기록에 넣지 않고 공통 장애 기록
    (JOB_ERRORS)으로 분리한다. 다음 실행에서 다시 읽고, 정상 판정이 나오면 연속 오류가 끊기며, 연속 3건이면 파서·서버 문제로 보고 멈춘다."""
    try:
        result = evaluate_post(text, time_info, full_text_ok, location, images, now, max_age_days)
    except Exception as exc:  # noqa: BLE001
        JOB_ERRORS.add(key, exc, key=key)  # 기록에는 게시물 키만(공개 저장소 실행 기록 — 본문·제목·번호를 찍지 않음)
        return "parser_error", [f"{type(exc).__name__}: {str(exc)[:100]}"], None
    JOB_ERRORS.ok()
    return result


def judge_parsed_job(job: dict, full_text_confirmed: bool = True) -> tuple[str, list[str]]:
    """읽어 낸 공고 한 건의 판정(순수) → (코드, 사유). 수집 직후(evaluate_post)와 보류함 다시 판정(review_recheck)이 같은 함수를 쓴다.
    명백한 부적합 = 정책 exclude·구직자 홍보. 본문을 못 읽음 = truncated(다시 읽기). 그 밖에 정보가 모자란 것(연락처·제목 미기재 포함) = review(보류)."""
    decision = evaluate_job_posting_policy(job)
    if decision["decision"] == "exclude":
        return ("money" if decision["reason"].startswith("dedicated_") else "policy_excluded"), [decision["reason"]]
    if decision["decision"] == "review":
        return "review", [decision["reason"]]
    job["fb_full_text_confirmed"] = bool(full_text_confirmed)
    problems = missing_required(job, decision)  # 위에서 판정한 공고 정책 결과를 그대로(정책을 두 번 판정하지 않음)
    if "구직자 홍보글" in problems:
        return "self_promo", ["구직자 자기홍보"]
    if "본문 잘림" in problems:
        return "truncated", ["본문 전문 미확보(글 끝이 '더 보기'로 끝남)"]
    if problems:  # 연락처 없음·제목 없음 등 — 부적합 근거가 아니라 원문 정보 부족(인식 실패). 보류함(비공개), 공개는 DB 입구가 판단
        return "review", problems
    if is_ambiguous_job(job):
        return "review", ["직무/연락처가 불분명한 일반 모집글"]
    return "accepted", []


def stall_decision(progress: bool, stall: int, limit: int = FEED_STALL_STEPS) -> tuple[int, bool]:
    """스크롤 뒤 (새 stall 수, 종료 여부). 진전 = 새 게시물 ID·새 요소·문서 높이 증가 중 하나."""
    if progress:
        return 0, False
    stall += 1
    return stall, stall >= limit


def old_only_decision(step_decisions: list[str], old_steps: int, limit: int = OLD_ONLY_STEPS) -> tuple[int, bool]:
    """(다음 연속 횟수, 종료 여부) — 이번 스텝에 새로 만난 글이 모두 오래된 글이면 1 증가, 최근 글이 하나라도 있으면 0, 새 글이 없으면 그대로.
    활동순이라 옛 글이 중간에 섞이므로 한 번이 아니라 limit번 이어질 때만 멈춘다."""
    if not step_decisions:
        return old_steps, False
    old_steps = old_steps + 1 if all(d == "too_old" for d in step_decisions) else 0
    return old_steps, old_steps >= limit


def order_consistency(ages_in_reading_order: list[float]) -> float | None:
    """읽은 순서대로 게시 시각이 오래돼 가는 비율(1.0 = 최신순, 낮을수록 활동순/섞임)."""
    pairs = list(zip(ages_in_reading_order, ages_in_reading_order[1:]))
    if not pairs:
        return None
    return round(sum(1 for a, b in pairs if b >= a - 1) / len(pairs), 2)


def miss_risk(prev_seen: bool, overlap: int, oldest_age_h: float | None, interval_h: float = 24) -> str:
    """놓친 글 가능성 추정.
    - 이전 실행 기록이 있으면: 겹친 글이 있으면 그 사이 구간을 끝까지 읽었다는 뜻 → low.
    - 없으면: 읽은 가장 오래된 글이 실행 간격+여유(6h)보다 오래됐는지로 판단."""
    if prev_seen:
        return "low" if overlap > 0 else "high(이전 실행과 겹침 0)"
    if oldest_age_h is None:
        return "unknown(시각 없음)"
    return "low" if oldest_age_h >= interval_h + 6 else f"high(읽은 범위 {oldest_age_h:.0f}h < {interval_h + 6:.0f}h)"


async def feed_metrics(page) -> dict:
    return await page.evaluate("() => {" + TOP_LEVEL_POSTS_JS + """
        return { total: tops.length, scrollY: Math.round(window.scrollY),
                 docHeight: document.documentElement.scrollHeight }
    }""")


async def advance_feed(page) -> None:
    """앞으로만 스크롤: 마우스 휠 몇 번 + 문서 맨 아래로. (2026-09-28 이전 방식 —
    마지막 후보 요소 scrollIntoView + 방향키, 그리고 '첫 빈 칸으로 스크롤' — 은 화면 밖으로
    비워진 위쪽 글로 되돌아가 스크롤이 위아래로 진동했다: HCM 요소 합계 15 고정, 채움 4↔6.)"""
    await page.mouse.move(640, 450)
    for _ in range(3):
        await page.mouse.wheel(0, random.randint(900, 1300))
        await page.wait_for_timeout(random.randint(500, 900))
    await page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    await page.wait_for_timeout(random.randint(2500, 4000))


async def crawl_group(page, target: dict, prev_seen: set[str], max_age_days: float | None = None, on_job=None, want: int = TARGET_PER_GROUP) -> tuple[list[dict], dict]:
    """그룹 하나를 읽는다. on_job(job, stats)이 있으면 저장 후보 1건마다 판정 직후(다음 글을 읽기 전에) 부르고,
    그 글은 on_job이 참을 돌려줄 때만(넘기기 성공) '본 글'(final_keys)로 기록한다 — 정기 수집의 한 건씩 넘기기(hand_off).
    저장 후보가 want건이 되거나 서버 메모리가 모자라면(MEMORY_FLOOR_MB) 거기서 멈춘다."""
    url = target["url"]
    location = target["location"]
    now = datetime.now()
    print(f"\n  📄 그룹: {url}")
    stats = {
        "group": url, "state": "ok", "steps": 0, "stop_reason": None, "had_previous_state": bool(prev_seen),
        "overlap": 0, "final_keys": [], "retry_keys": [], "hold_keys": [], "held_jobs": [], "error_keys": [], "counts": {}, "decisions": [], "trace": [],
        "expanded": 0, "author_ellipsis": 0, "truncated_debug": [], "id_missing": 0, "jobs": 0,
        "max_age_days": MAX_POST_AGE_DAYS if max_age_days is None else max_age_days,
    }

    if not await goto_with_retry(page, url):
        stats["state"] = "load_failed"
        return [], stats

    state = await inspect_page_state(page)
    if state == "ok" and await article_count(page) == 0:
        # 피드는 있는데 게시물이 0개인 경우만 기존 mobile fallback 유지
        fallback_url = mobile_group_url(url)
        print(f"    ↪ article 0개 — mobile fallback 재시도: {fallback_url}")
        if await goto_with_retry(page, fallback_url):
            state = await inspect_page_state(page)
    if state != "ok":
        stats["state"] = state
        print(f"  ⛔ 페이지 상태: {state}")
        await save_evidence(page, url, state)
        if state in ("checkpoint", "session_expired"):
            raise AccountStop(state, url)
        return [], stats

    print(f"  ✅ 로그인 확인: {(await page.title())[:50]}")

    jobs: list[dict] = []
    processed: set[str] = set()
    step = 0
    stall = 0
    old_steps = 0
    started = time.monotonic()

    try:
        while True:
            if len(jobs) >= want:
                stats["stop_reason"] = "target_jobs"
                break
            room = memory_room_mb()
            if step and room is not None and room < MEMORY_FLOOR_MB:
                stats["stop_reason"] = f"low_memory({room}MB)"
                break
            if step >= MAX_SCROLL_STEPS:
                stats["stop_reason"] = "max_steps"
                break
            if time.monotonic() - started > GROUP_TIME_BUDGET_SEC:
                stats["stop_reason"] = "time_budget"
                break
            step += 1

            await expand_visible_posts(page)
            await page.wait_for_timeout(random.randint(800, 1500))
            data = await extract_visible_posts(page)
            if data["pending"] > 0:
                # 마지막 글 아래의 빈 칸 = 아직 채워지는 중일 수 있음 → 스크롤 없이 한 번만 더 기다림
                await page.wait_for_timeout(2000)
                await expand_visible_posts(page)
                data = await extract_visible_posts(page)

            new_ids: list[str] = []
            for r in data["posts"]:
                key = post_key(r)
                if key in processed:
                    continue
                processed.add(key)
                new_ids.append(key)
                if not r.get("postUrl"):
                    stats["id_missing"] += 1
                if key in prev_seen:
                    stats["overlap"] += 1
                    stats["decisions"].append({"key": key, "step": step, "decision": "seen_before"})
                    continue

                full_text_ok = True
                if is_truncated_post(r.get("text", ""), r.get("hasSeeMore", False)):
                    again = await expand_and_reread(page, r["idx"])
                    dbg = again.get("debug") or {}
                    if again.get("text"):
                        r = {**r, "text": again["text"], "hasSeeMore": False}
                        stats["expanded"] += 1
                    elif dbg.get("reason") == "no_button" and not dbg.get("candidates"):
                        # '…'로 끝나지만 '더 보기' 요소가 전혀 없음 = 작성자 말줄임표(전문)
                        stats["author_ellipsis"] += 1
                    else:
                        full_text_ok = False
                        stats["truncated_debug"].append({"key": key, **dbg})

                text = clean_text(r.get("text", ""))
                label = r.get("timeLabel", "")
                time_info = parse_time_label(label)
                decision, reasons, job = evaluate_post_isolated(key, text, time_info, full_text_ok, location,
                                                                r.get("images"), now, stats["max_age_days"])
                age_h = post_age_hours(time_info, now)
                first_line = next((l.strip() for l in text.split("\n") if l.strip()), "")[:70]
                stats["decisions"].append({
                    "key": key, "step": step, "time_label": label,
                    "age_h": None if age_h is None else round(age_h, 1),
                    "time_precision": (time_info or {}).get("precision"),
                    "decision": decision, "reasons": reasons, "first_line": first_line,
                    # 놓친 구인글(오판) 측정용 본문 앞부분 — 결과 파일은 서버 state/(gitignore)에만 남는다
                    "text_head": text[:300],
                })
                stats["counts"][decision] = stats["counts"].get(decision, 0) + 1
                if decision in HOLD_DECISIONS:
                    stats["hold_keys"].append(key)  # 보류함 보관이 성공한 뒤에만 '본 글'로 기록(hold_review_posts)
                elif decision in ERROR_DECISIONS:
                    stats["error_keys"].append(key)  # 파서·수집기 오류 — 보류함도 '본 글'도 아님(JOB_ERRORS에 기록됨), 다음 실행에서 다시 읽음
                elif not (on_job and decision == "accepted" and job):  # 넘기는 글은 넘기기가 성공한 뒤에만 '본 글'(아래 on_job)
                    (stats["final_keys"] if decision in FINAL_DECISIONS else stats["retry_keys"]).append(key)
                if decision in ("self_promo", "truncated", "too_old", "time_unknown", "accepted", "review", "policy_excluded", "parser_error", "not_job"):
                    print(f"    [{decision}] {key} {label!r}")  # 게시물 키·판정·시각 표시만(공개 저장소 실행 기록 — 본문 첫 줄은 결과 파일에만)
                if job:
                    job.update({"fb_post_key": key, "fb_time": time_info,
                                "fb_age_hours": None if age_h is None else round(age_h, 1),
                                "_read_at": datetime.now(timezone.utc).isoformat()})  # 원문을 읽어 낸 시각(받는 곳에 넘길 때 그대로)
                    day = posted_day(label)  # 원문 게시일 — 글 시각 표시가 한 날짜로 정해질 때만(대표 2026-12-18, 중복 판정의 최신 판단)
                    if day:
                        job["source_posted_on"] = day
                    if decision in HOLD_DECISIONS:
                        job["_hold_reason"] = "; ".join(reasons)[:80]
                        job["_hold_reasons"] = list(reasons)
                        stats["held_jobs"].append(job)  # 저장 후보가 아니다 — 보류함에 보관할 글
                        continue
                    jobs.append(job)
                    handing = time.monotonic()
                    if on_job and on_job(job, stats):
                        stats["final_keys"].append(key)
                    started += time.monotonic() - handing  # 판정 기다린 시간(글마다 약 1분)이 읽는 시간을 다 써서 글 11개에서 끝나던 것(실행 52042417477)
                    if len(jobs) >= want:
                        break
            if len(jobs) >= want:
                continue  # 다 모았으면 더 내리지 않는다(위에서 멈춤)

            await free_memory(page)  # 지나간 글의 그림이 서버 메모리(1GB)를 채워 실행이 통째로 꺼졌다(2026-12-26 두 번)
            before = await feed_metrics(page)
            await advance_feed(page)
            after = await feed_metrics(page)
            # 문서 높이는 새 글 없이도 수십 px씩 늘 수 있어(2026-09-28 Bắc Ninh: 스텝마다 +16px)
            # 200px 이상 늘었을 때만 진전으로 본다.
            progress = (bool(new_ids) or after["total"] > data["total"]
                        or after["docHeight"] - before["docHeight"] >= 200)
            stats["trace"].append({
                "step": step, "total": data["total"], "filled": len(data["posts"]),
                "empty_above": data["above"], "empty_pending": data["pending"],
                "new_ids": new_ids, "total_after_scroll": after["total"],
                "doc_height": [before["docHeight"], after["docHeight"]], "scroll_y": [before["scrollY"], after["scrollY"]],
            })
            print(f"    스텝 {step}: 요소 {data['total']}(채움 {len(data['posts'])}·위 빈칸 {data['above']}·아래 빈칸 {data['pending']}) "
                  f"새 ID {len(new_ids)} → 스크롤 후 요소 {after['total']}, 문서 높이 {before['docHeight']}→{after['docHeight']}")
            old_steps, old_only = old_only_decision([d["decision"] for d in stats["decisions"] if d["step"] == step], old_steps)
            if old_only:
                stats["stop_reason"] = "old_only"
                break
            stall, ended = stall_decision(progress, stall)
            if ended:
                stats["stop_reason"] = "feed_end" if data["pending"] == 0 else "feed_stalled"
                break
    except Exception as exc:  # noqa: BLE001 — 페이지 이동만 여기서 다룬다(그 밖의 오류는 그대로 올린다)
        if not page_navigated(exc):
            raise
        # 스크롤 중 페이지가 다른 곳으로 바뀜(2026-11-25 run 45530723068: Execution context was destroyed) — 그때까지 읽은 후보는 지키고
        # 기존 페이지 상태 판정으로 다시 본다: 로그인·확인 요청이면 기존 계정 정지(AccountStop), 아니면 이 그룹만 멈춘다(다음 실행에서 다시).
        print(f"    ↪ 페이지 이동으로 스크롤 중단(스텝 {step}): {str(exc)[:120]}")
        stats["stop_reason"] = "page_navigated"
        try:
            await page.wait_for_load_state("domcontentloaded")
        except Exception:  # noqa: BLE001 — 상태 판정은 아래에서 다시 한다
            pass
        state = await inspect_page_state(page)
        if state != "ok":
            stats["state"] = state
            await save_evidence(page, url, state)
            if state in ("checkpoint", "session_expired"):
                raise AccountStop(state, url)

    stats["steps"] = step
    stats["jobs"] = len(jobs)
    filled_total = len(processed)
    ages = [d["age_h"] for d in stats["decisions"] if d.get("age_h") is not None]
    stats["posts_seen"] = filled_total
    stats["newest_age_h"] = min(ages) if ages else None
    stats["oldest_age_h"] = max(ages) if ages else None
    stats["order_consistency"] = order_consistency(ages)
    stats["miss_risk"] = miss_risk(bool(prev_seen), stats["overlap"], stats["oldest_age_h"])
    if filled_total == 0 and stats["stop_reason"] != "page_navigated":
        # 로그인·피드는 정상인데 게시물을 하나도 못 읽음 = 화면 구조 변경 의심(페이지 이동으로 멈춘 경우는 구조 변경이 아니다)
        stats["state"] = "no_posts"
        await save_evidence(page, url, "no_posts")
    elif stats["id_missing"] * 2 > filled_total:
        stats["structure_warning"] = f"게시물 ID 미확보 {stats['id_missing']}/{filled_total}"
        await save_evidence(page, url, "structure_warning")
    print(f"    종료: {stats['stop_reason']} (스텝 {step}, 읽은 글 {filled_total}, 이전 실행과 겹침 {stats['overlap']}, "
          f"판정 {stats['counts']}, 놓친 글 위험 {stats['miss_risk']})")
    return jobs, stats


def _place_key(value: str) -> str:
    """악센트·đ·문장부호를 뺀 소문자(지역 이름이 글에 있는지 비교용)."""
    import unicodedata
    plain = unicodedata.normalize("NFD", (value or "").replace("đ", "d").replace("Đ", "D"))
    plain = "".join(ch for ch in plain if unicodedata.category(ch) != "Mn").lower()
    return " " + " ".join(re.sub(r"[^0-9a-z]+", " ", plain).split()) + " "


def parse_post(post: dict, *, source: str = "facebook") -> dict:
    text = post["text"]
    images = post.get("images", [])
    location = post["location"]

    phone = extract_phone(text)
    explicit_zalo = extract_zalo(text)  # 글에 적힌 Zalo만 contact_zalo로 저장(전화번호로 채우지 않음)
    zalo = explicit_zalo or phone  # Zalo 미표기 시 전화번호 공유
    # Lee 2026-10-29(#5063 원인): 그룹 지역은 글에 그 이름이 있을 때만 쓴다. 그룹 이름만으로
    # 지역을 채우면 지도가 원문에 없는 성 중심에 핀을 찍는다. 글에 위치가 없으면 빈칸(관리자 위치 확정).
    # 원문 주소는 여기서 읽지 않는다(Lee 2026-11-07): 위치 확인 서버가 원문(source_text)에서 읽어 "주소, 지역"으로 돌려준다.
    region = location if location and _place_key(location) in _place_key(text) else ""

    company = ""
    title = extract_title(text, company)
    category = classify(title, company, text)
    subcategory = classify_subcategory(category, title, company, text)
    category, subcategory = map_to_new_taxonomy(category, subcategory)

    job = {
        "title": title,
        "company": company or ("Nhà tuyển dụng Facebook" if source == "facebook" else ""),
        "_company_from_text": True,
        "location": region,
        "employer_phone": phone,
        "zalo": zalo,
        "contact_zalo": explicit_zalo,  # DB 입구 칸(local_jobs.contact_zalo) — 전화 없이 Zalo만 있는 글의 연락처가 사라지지 않게(연락처 정책: 공개 기준 8자리)
        "description": f"[source:{source}] {text}",
        **source_fields("", text),  # 원문 근거 칸: 게시글 전문 그대로(요약·가공 없음)
        "category": category,
        "subcategory": subcategory,
        "posted_at": TODAY,
        "urgent": "tuyển gấp" in text.lower() or "gấp" in text.lower(),
        "application_deadline": extract_deadline(text),
        "active": True,
        "origin": "crawler",
        "admin_hidden": False,
        "image_url": images[0] if images else None,
        "images": images if images else None,
        "is_local_priority": is_local_priority(text),
    }
    # 공식 직업코드(R8)는 받는 곳(api/intake)이 AI로 읽어 채운다(Lee 2026-12-09) — 수집기가 키워드로 정하지 않는다
    return job


# ── DB 재저장 방지 (2026-09-28) ─────────────────────────────────────
# 게시물 ID 중복 판별(state/facebook_seen.json)과 원문 링크의 사용자 노출
# (source_url — 지원 버튼 이동처)은 분리한다. source_url을 비워둔 채로 DB
# 재저장을 막는 건 아래 두 키: ① 기존 title+company, ② 본문 지문(저장된
# description 본문을 정규화한 해시). ②는 추출 로직(제목/회사)이 바뀌어도
# 같은 글이면 같은 값이라, 상태 파일이 없어져도 같은 글이 다시 들어가지 않는다.
FACEBOOK_DESCRIPTION_PREFIX = "[source:facebook] "
FACEBOOK_SOURCE = "facebook"  # 받는 곳에 넘길 때의 수집원 이름(전환 스위치의 crawler_facebook)


def facebook_source_url(post_key: object) -> str | None:
    """게시물 키 id:<숫자>에서 원문 주소를 만든다(내부 출처·중복 판정 전용, 사용자 화면에 노출 금지)."""
    m = re.fullmatch(r"id:(\d+)", str(post_key or ""))
    return f"https://www.facebook.com/{m.group(1)}" if m else None


def title_company_key(job: dict) -> tuple[str, str]:
    return ((job.get("title") or "").strip().lower()[:60], (job.get("company") or "").strip().lower()[:40])


def text_fingerprint(description: str) -> str:
    body = (description or "").replace("[source:facebook]", "", 1)
    normalized = ascii_key(body)[:300]
    return hashlib.sha1(normalized.encode("utf-8")).hexdigest()


def body_tail_fingerprint(description: str) -> str | None:
    """첫 줄(제목)을 뺀 본문 지문 — 상태 파일이 없을 때 작성자가 제목만 고친 글이 다시
    저장되는 것을 막는다. 남은 본문이 너무 짧으면(60자 미만) 오탐 방지를 위해 쓰지 않는다."""
    body = (description or "").replace("[source:facebook]", "", 1).strip()
    lines = [l for l in body.split("\n") if l.strip()]
    tail = ascii_key("\n".join(lines[1:]))
    if len(tail) < 60:
        return None
    return hashlib.sha1(tail[:300].encode("utf-8")).hexdigest()


def filter_new_jobs(jobs: list[dict], existing_rows: list[dict]) -> list[dict]:
    """기존 facebook 행(title/company/description)과 겹치지 않는 공고만. 같은 실행 안의
    중복도 걸러낸다. 키: ① 제목+회사 ② 본문 지문 ③ 제목 뺀 본문 지문."""
    # 「지점별 독립 공고」: 키가 같아도 위치가 서로 다른 지점이면 같은 공고로 보지 않는다(pin_guard.same_location —
    # 위치를 모르거나 지역만/상세 주소처럼 포함 관계면 예전처럼 같은 공고). 키마다 본 위치 목록을 쌓는다.
    seen_tc: dict = {}
    seen_fp: dict = {}
    seen_tail: dict = {}

    def seen(table: dict, key, location) -> bool:
        return any(same_location(location, other) for other in table.get(key, ()))

    for r in existing_rows:
        loc = r.get("location")
        seen_tc.setdefault(title_company_key(r), []).append(loc)
        # 상세요강(description)은 등록 뒤 원문에서 다시 만들어지므로, 원문(source_text)이 있으면 그것으로도 지문을 만든다(#633).
        for b in (r.get("description"), r.get("source_text")):
            if b:
                seen_fp.setdefault(text_fingerprint(b), []).append(loc)
                t = body_tail_fingerprint(b)
                if t:
                    seen_tail.setdefault(t, []).append(loc)
    fresh = []
    for job in jobs:
        desc = job.get("description", "")
        loc = job.get("branch_location") or job.get("location")
        tc, fp, tail = title_company_key(job), text_fingerprint(desc), body_tail_fingerprint(desc)
        if seen(seen_tc, tc, loc) or seen(seen_fp, fp, loc) or (tail and seen(seen_tail, tail, loc)):
            continue
        seen_tc.setdefault(tc, []).append(loc)
        seen_fp.setdefault(fp, []).append(loc)
        if tail:
            seen_tail.setdefault(tail, []).append(loc)
        fresh.append(job)
    return fresh


def is_facebook_row(row: dict) -> bool:
    """DB 공고 행이 Facebook 원문 공고인지. 상세요강은 등록 뒤 원문에서 다시 만들어져 "[source:facebook]" 표시가
    사라지므로(2026-11-01) 원문 주소(source_url, DB 전용)로도 본다. 판단은 이 함수 한 곳에서 한다(#633)."""
    return "[source:facebook]" in (row.get("description") or "") or "facebook.com/" in (row.get("source_url") or "")


def fetch_existing_facebook_rows(page_size: int = 1000) -> list[dict]:
    """수집기 공고 중 Facebook 원문 공고 전부. PostgREST 기본 행 제한(1000)에 잘리지 않도록 페이지 단위로 읽는다."""
    rows: list[dict] = []
    start = 0
    while True:
        res = supabase.table("local_jobs") \
            .select("id,title,company,location,description,source_text,source_url") \
            .eq("origin", "crawler") \
            .order("id") \
            .range(start, start + page_size - 1) \
            .execute()
        batch = res.data or []
        rows.extend(r for r in batch if is_facebook_row(r))
        if len(batch) < page_size:
            return rows
        start += page_size


def missing_required(job: dict, policy: dict | None = None) -> list[str]:
    """DB 저장 전 필수 조건. 비어 있지 않으면 저장하지 않는다. 공고 정책을 이미 판정했으면(policy) 그 결과를 쓴다(다시 판정하지 않음)."""
    body = (job.get("description") or "").replace("[source:facebook]", "", 1)
    problems = crawler_policy_errors(job, policy)
    tail = body.rstrip()
    if tail.endswith(SEE_MORE_LABELS) or (tail.endswith(("…", "...")) and not job.get("fb_full_text_confirmed")):
        # 말줄임표로 끝나는 글은 크롤링 중 '더 보기' 요소가 없음을 화면에서 확인한 경우만 허용
        problems.append("본문 잘림")
    if not (job.get("title") or "").strip():
        problems.append("제목 없음")
    if not has_contact(job):  # 전화·Zalo 숫자 8자리 이상 또는 원문 이메일(DB 공개 게이트와 같은 기준 한 곳, job_criteria)
        problems.append("연락처 없음")
    # 지역 없음은 거르지 않는다(Lee 2026-10-29): 글에 위치가 없으면 핀 없이 관리자 위치 확정으로 넘긴다.
    if is_self_promotion(body):
        problems.append("구직자 홍보글")
    return problems


# DB 입구(ingest_job)에 보낼 칸 — 새 공고 저장(save_to_supabase)과 보류함 보관(hold_review_posts)이 같은 모양을 쓴다.
FB_DB_COLUMNS = {
    "active",
    "admin_hidden",
    "age_max",
    "age_min",
    "application_deadline",
    "category",
    "company",
    "company_founded_year",
    "company_verified",
    "contact_name",
    "contact_zalo",
    "description",
    "education",
    "employer_id",
    "employer_phone",
    "employment_type",
    "employment_type_extra",
    "hire_count",
    "hours",
    "image_url",
    "images",
    "lat",
    "lng",
    "location",
    "num_hires",
    "occupation_code",
    "occupation_evidence",
    "origin",
    "posted_at",
    "preference",
    "source",
    "source_posted_on",
    "source_text",
    "title",
    "urgent",
    "work_days",
    "work_period",
}


def to_db_payload(job: dict) -> dict:
    payload = {k: v for k, v in job.items() if k in FB_DB_COLUMNS}
    # 원문 출처(R3): 게시물 번호가 있으면 원문 주소를 DB에만 저장한다(브라우저는 source_url 열을 읽지 못함 —
    # 20261014100000 열 권한). 중복 판정에도 쓰인다. 번호가 없는 글은 출처가 없으므로 R3가 막는다.
    url = facebook_source_url(job.get("fb_post_key"))
    if url:
        payload["source_url"] = url
    return payload


def intake_payload(job: dict) -> dict:
    """받는 곳에 넘기는 모양 한 곳 — 새 공고 넘기기(save_to_supabase)와 미리 보기 원본 보관(payload_save --archive-only)이 같이 쓴다.
    DB 입구 칸(to_db_payload) + 수집원 이름(받는 곳은 수집원 이름이 있어야 받는다) + 회사 이름을 원문에서 읽으라는 표시."""
    return {**to_db_payload(job), "source": FACEBOOK_SOURCE, **({"_company_from_text": True} if job.get("_company_from_text") else {})}


def hold_review_posts(group_stats: list[dict]) -> int:
    """판단 보류 글(HOLD_DECISIONS)을 보류함(review)에 보관한다(Lee 2026-11-22). 예전에는 이런 글이 ambiguous·missing_required로 '본 글' 기록만 남고
    다시 판정되지 않았다. 보관이 성공한 글만 '본 글'로 기록하고, 실패한 글은 기록하지 않아 다음 실행에서 다시 만난다(오류는 JOB_ERRORS로 실행을 실패로 남김)."""
    if supabase is None:
        return 0
    held = 0
    for stats in group_stats:
        for job in stats.get("held_jobs", []):
            key = job.get("fb_post_key")
            try:
                ingest_gateway.hold_job(supabase, to_db_payload(job), str(job.get("_hold_reason") or ""), ingest_gateway.REVIEW_STATUS)
            except Exception as exc:  # noqa: BLE001 — 보관 못 한 글은 본 글로 기록하지 않는다(다음 실행에서 다시)
                JOB_ERRORS.add(str(key), exc, key=key)
                continue
            JOB_ERRORS.ok()
            stats["final_keys"].append(key)
            held += 1
    if held:
        print(f"  ⏸️  판단 보류 {held}건 보류함 보관(비공개 — 지금의 판정 코드로 다시 판정)")
    return held


# 보류함에서 다시 판정할 때 '명백한 부적합'으로 보는 판정(나머지 보류 사유는 아직 못 정함으로 둔다)
_REVIEW_EXCLUDED = {"money", "policy_excluded", "self_promo"}


def review_recheck(payload: dict) -> tuple[dict, str | None, bool]:
    """보류함(review) 공고를 지금의 읽기·판정 코드로 다시 판정한다(ingest_gateway.REVIEW_RECHECK에 등록). 원문(source_text)을 다시 읽어
    수집 직후와 같은 judge_parsed_job으로 판정한다. 허용이면 다시 읽은 칸을 반영한 payload를 돌려준다 — 공개 여부는 DB 입구의 기존 공개 판정이 정한다."""
    text = str(payload.get("source_text") or "").strip()
    if not text:
        text = str(payload.get("description") or "").replace("[source:facebook]", "", 1).strip()
    if not text:
        return payload, "no_source_text", False
    group_location = str(payload.get("location") or "").split(", ")[-1]
    job = parse_post({"text": text, "location": group_location, "images": payload.get("images") or []})
    code, reasons = judge_parsed_job(job)
    if code == "accepted":
        return {**payload, **to_db_payload(job)}, None, False
    return payload, ("; ".join(reasons) or code)[:80], code in _REVIEW_EXCLUDED


ingest_gateway.REVIEW_RECHECK["facebook"] = review_recheck


def retry_holds(only: str = "") -> bool:
    """보류함 다시 확인 한 곳 — ① 받는 곳(api/intake)의 보류함 다시 확인(받기 전용 열쇠로 intake_send.retry_held, 최대 5번)
    ② 기존 Python 판단 보류 다시 판정(ingest_gateway.retry_held, 한 번에 HOLD_RETRY_PER_RUN건). 정기 수집은 새 글이 0건이어도 실행 끝에 부르고,
    수동 입구(--retry-held)도 같은 함수를 쓴다. only(HOLD_ONLY, 회사 이름 정확히 일치)가 있으면 ①·② 모두 그 회사 1줄만(Lee 2026-11-29).
    기록에는 처리 결과 종류·건수만 찍는다. 돌려주는 값 = ②를 확인했는가(DB 연결 없으면 False)."""
    held = intake_send.retry_held(company=only or None)
    if held is None:
        print("  ℹ️  받기 전용 열쇠(INTAKE_RECEIVE_KEY) 없음 — 받는 곳 보류함 다시 확인은 건너뜀")
    else:
        statuses, stopped = held
        print(f"  ⏸️  받는 곳 보류함 다시 확인 {len(statuses)}건: {', '.join(statuses) or '없음'}"
              + (f" — 멈춤({stopped})" if stopped else ""))
    if supabase is None:
        print("  ⚠️  Supabase 서버 설정 없음 — 보류함(판단 보류)을 확인하지 않음")
        return False
    ingest_gateway._HOLDS_RETRIED = True  # 실행마다 한 번 — 뒤의 retry_held_once(save_to_supabase)는 다시 하지 않는다
    counts = ingest_gateway.retry_held(supabase, only=only) if only else ingest_gateway.retry_held(supabase)
    if not any(counts.values()):
        print("  ℹ️  다시 확인할 때가 된 보류 공고 없음")
    return True


def retry_held_cli() -> int:
    """보류함 다시 확인만(Facebook 접속·쿠키 없음). 정기 수집이 멈춰 있어도 보류 공고(위치 미확인·회사 이름 판독 실패·판단 보류)가 끊기지 않게 하는 수동 입구."""
    return 0 if retry_holds(os.getenv("HOLD_ONLY", "").strip()) else 1


def send_one(job: dict, handed: dict[str, int], new_only: bool = False) -> list[dict] | None:
    """새 공고 1건을 받는 곳(api/intake)으로 넘긴다 — 판정·보류·등록·공개는 받는 곳이 한다(#1503, 옛 입구 저장 없음). 정기 수집은 판정 직후 바로(hand_off),
    선택 저장은 save_to_supabase가 차례로 부른다. 받는 곳은 수집원 이름이 있어야 받는다(intake_payload). handed에 결과 종류를 센다.
    돌려주는 값: 받는 곳이 등록한 공고([{id, title}], 보류·제외는 빈 목록) / 닿지 못했고 서버 보류함에도 못 넣은 글은 None —
    오류로 남아 '본 글'로 기록하지 않는다(다음 실행에서 다시 읽음, 연속 3건이면 멈춤)."""
    payload = intake_payload(job)
    out = intake_send.send(payload, read_at=job.get("_read_at"), client=supabase, **({"new_only": True} if new_only else {}))  # 닿지 못하면 서버 보류함(held)에 — DB 연결이 없으면 쌓아 두고 다음 실행에 다시
    handed[out["kind"]] = handed.get(out["kind"], 0) + 1
    # 공고별 결과 한 줄(단계·HTTP·사유·막은 검사 항목·참고 항목·걸린 시간 — 코드·번호만)과 실행 요약 표(대표 2026-12-14: 실패 원인을 SQL 없이 1분 안에)
    stages = {r["job_id"]: r["stage"] for r in intake_send.report(out, source=payload.get("source"), read_at=job.get("_read_at")) if r.get("job_id")}
    if out["kind"] == intake_send.RETRYABLE:
        JOB_ERRORS.add(str(job.get("fb_post_key")), intake_send.NotDelivered(str(out.get("status"))), key=job.get("fb_post_key"))
        return None
    JOB_ERRORS.ok()
    return [{"id": jid, "title": payload.get("title", ""), "stage": stages.get(jid, "saved")} for jid in out.get("job_ids") or []]


def save_to_supabase(jobs: list[dict], new_only: bool = False) -> list[dict]:
    """새 공고를 차례로 받는 곳으로 넘기고, 받는 곳이 등록한 공고([{id, title}])를 돌려준다(보류·제외·닿지 못함은 넣지 않음).
    정기 수집은 이 함수를 거치지 않고 글마다 판정 직후 바로 넘긴다(hand_off) — 여기서는 선택 저장의 고른 글과 실행 끝 마무리(빈 목록)만."""
    # 생활밀착형 우선 정렬. 판정(연락처·잘림·구직자 홍보 등 필수 조건)은 읽을 때 judge_parsed_job이 이미 했고,
    # 기존 공고 조회·같은 공고 판정·기존 공고 보완(known_job → refreshKnown)은 받는 곳이 한다 — 여기서 DB를 다시 읽거나 거르지 않는다.
    new_jobs = [j for j in jobs if j.get("is_local_priority")] + [j for j in jobs if not j.get("is_local_priority")]

    # 새 공고가 없어도 판단 보류 공고는 다시 판정한다(Codex #619). 선택 저장은 미리 막아 둠(save_selected_from_dryrun).
    if supabase is not None:
        ingest_gateway.retry_held_once(supabase)
    handed: dict[str, int] = {}
    saved: list[dict] = []
    if new_jobs and not new_only:  # 선택 저장(new_only)은 고른 글만 — 지난 실행의 글을 같이 보내지 않는다
        print(f"  📨 받는 곳 다시 보내기: {intake_send.resend()}")  # 지난 실행에서 못 보낸 글 먼저
    for job in new_jobs:
        saved += send_one(job, handed, new_only) or []
    if handed:
        print(f"  📨 받는 곳으로 넘김: {handed}")
    REJECTIONS.report()
    JOB_ERRORS.report()
    return saved


def review_candidates(group_stats: list[dict]) -> list[dict]:
    """미리 보기(dryrun) 비공개 아티팩트에 담을 인식 실패(review) 후보. 전체 원문·출처·사유·다음 처리 조건을 그대로 보존한다 —
    선택 저장(save)이 이 항목에서 그 글만 골라 기존 보류함(review)에 보관한다. DB 키·운영 DB 쓰기 없음(미리 보기 보안 원칙 그대로)."""
    out = []
    for stats in group_stats:
        for job in stats.get("held_jobs", []):
            key = job.get("fb_post_key")
            reasons = list(job.get("_hold_reasons") or [x for x in str(job.get("_hold_reason") or "").split("; ") if x])
            out.append({
                **job,
                "fb_post_key": key, "fb_full_text_confirmed": True,
                "decision": "review", "hold_reasons": reasons,
                "source_url": facebook_source_url(key), "group": stats.get("group"),
                "next_step": "선택 저장(save)에서 이 게시물 키를 고르면 보류함(review, 비공개)에 보관한다 — 공개·등록은 DB 입구의 기존 판정이 정한다",
            })
    return out


def save_selected_from_dryrun(path: str, post_keys: list[str], max_save: int) -> int:
    """미리 보기(DRY-RUN) 결과 파일에서 사람이 고른 게시물만 처리한다(페이스북 재접속 없음). 일반 수집과 같은 판정 함수(judge_text)로 다시 판정한다:
      정상 → 기존 저장 단계(등록 입구) / 인식 실패(review) → 기존 보류함(research_artifacts, 비공개)에 review로 보관 / 명백한 제외 → 사유를 남기고 종결 /
      파서·수집기 오류 → 공통 장애 기록(JOB_ERRORS), 보류함 아님.
    '처리 완료'는 DB·보류함 저장 성공을 확인한 뒤에만 말한다. 파일 없음·만료·고른 글 없음·본문 미확보·오류·보관 실패는 완료가 아니다 —
    종료 코드 1로 남고 수동 선택 저장은 '본 글' 기록을 만들지 않으므로 같은 글을 다시 수집·선택할 수 있다. 고르지 않은 글은 저장·보관하지 않는다."""
    ingest_gateway._HOLDS_RETRIED = True  # 선택 저장은 그 글만 — 다른 보류 공고를 같이 처리하지 않는다
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"  ⛔ 미리 보기 결과 파일을 읽지 못함({type(exc).__name__}) — 아티팩트 없음·만료(1일)·손상일 수 있음. "
              "완료 처리 안 함: 미리 보기를 다시 실행해 새 결과에서 고르세요.")
        return 1
    by_key: dict = {}
    for entry in [*data.get("jobs", []), *data.get("review_jobs", [])]:
        by_key.setdefault(entry.get("fb_post_key"), entry)
    accepted: list[dict] = []
    reviews: list[tuple[dict, list[str]]] = []
    closed = unfinished = 0
    for key in post_keys:
        old = by_key.get(key)
        if not old:
            print(f"  ⛔ 결과 파일에 없는 게시물: {key} — 완료 처리 안 함(미리 보기를 다시 실행)")
            unfinished += 1
            continue
        # 결과 파일의 옛 추출값 대신 원문에서 현재 로직으로 다시 판정(수집 직후와 같은 judge_text)
        text = (old.get("source_text") or "").strip() or (old.get("description") or "").replace("[source:facebook]", "", 1).strip()
        group_location = (old.get("location") or "").split(", ")[-1]
        try:
            code, reasons, job = judge_text(text, bool(old.get("fb_full_text_confirmed")), group_location, old.get("images") or [])
        except Exception as exc:  # noqa: BLE001 — 파서·수집기 오류는 판정이 아니다(보류함에 넣지 않음)
            JOB_ERRORS.add(str(key), exc, key=key)
            print(f"  ⛔ 다시 읽기 오류 — 파서·수집기 오류로 기록, 보관·등록 안 함: {key}")
            unfinished += 1
            continue
        if code == "accepted" or code in HOLD_DECISIONS:
            job["fb_post_key"] = key
            job["fb_full_text_confirmed"] = True
            job["_read_at"] = old.get("_read_at")  # 미리 보기 때 원문을 읽은 시각
            if old.get("source_posted_on"):  # 원문 게시일 — 글자가 아니라 글 시각 표시에서 읽은 값이라 다시 읽어도 나오지 않는다(2026-12-25: 여기서 빠져 저장된 공고에 게시일이 비었음)
                job["source_posted_on"] = old["source_posted_on"]
            (accepted.append(job) if code == "accepted" else reviews.append((job, reasons)))
        elif code in RETRY_DECISIONS:
            print(f"  ⛔ {key}: 본문·시각 미확보({'; '.join(reasons)}) — 완료 처리 안 함, 다음 미리 보기에서 다시 읽음")
            unfinished += 1
        else:
            closed += 1
            print(f"  ⛔ {key}: 명백한 제외({code}) — 종결: {'; '.join(reasons)}")
    if len(accepted) + len(reviews) > max_save:
        print(f"  ⛔ 선택 {len(accepted) + len(reviews)}건 > 최대 {max_save}건 — 저장 안 함")
        return 1
    # 보류함 보관(review)만 이미 등록된 글인지 본다 — 등록 후보(accepted)의 같은 공고 판정은 받는 곳이 한다.
    fresh_keys = {j.get("fb_post_key") for j in filter_new_jobs([j for j, _ in reviews], fetch_existing_facebook_rows())} if reviews else set()
    saved = save_to_supabase(accepted, new_only=True) if accepted else []  # 고른 글만 새 공고로 — 기존 공고 보완·보류함 다시 확인 없음(대표 2026-12-14)
    for row in saved:
        print(f"  💾 저장 ID {row['id']} — 단계 {row.get('stage', 'saved')}({intake_send.STAGE_TEXT.get(row.get('stage', 'saved'), '?')})")  # 공고 번호·단계만(제목은 공개 저장소 실행 기록에 찍지 않음)
    held = 0
    for job, reasons in reviews:
        key = job.get("fb_post_key")
        if key not in fresh_keys:
            print(f"  ℹ️  {key}: DB 중복 — 이미 등록된 글이라 보관하지 않음(처리 완료)")
            continue
        try:
            ingest_gateway.hold_job(supabase, to_db_payload(job), "; ".join(reasons)[:80], ingest_gateway.REVIEW_STATUS)
        except Exception as exc:  # noqa: BLE001 — 보관 성공을 확인하지 못했으므로 완료가 아니다(재수집·재선택 가능)
            JOB_ERRORS.add(str(key), exc, key=key)
            print(f"  ⛔ {key}: 보류함 보관 실패 — 완료 처리 안 함(다시 선택 가능)")
            unfinished += 1
            continue
        held += 1
        print(f"  ⏸️  {key}: 보류함(review) 보관 완료 — 비공개, 사유: {'; '.join(reasons)}")
    published = sum(1 for row in saved if row.get("stage") == "published")
    print(f"  결과: 선택 {len(post_keys)} / 저장 {len(saved)} (그중 공개 {published}) / 보류함(review) 보관 완료 {held} / 명백한 제외 종결 {closed} / 미완료 {unfinished}")
    return 1 if (JOB_ERRORS.failed or unfinished) else 0


# 글을 읽지 않고 그룹 목록만 보는 --group 값(미리 보기 전용): joined = 이 계정이 가입한 그룹 / find.* = Facebook 그룹 검색 한 번(공개 여부·회원 수·하루 글 수 줄도)
LISTS = {
    "joined": "https://www.facebook.com/groups/joins/?nav_source=tab",
    "find.ha-noi": "https://www.facebook.com/search/groups/?q=" + quote("việc làm Hà Nội"),
    "find.bac-ninh": "https://www.facebook.com/search/groups/?q=" + quote("việc làm Bắc Ninh"),
    "find.kcn-bac-ninh": "https://www.facebook.com/search/groups/?q=" + quote("tuyển dụng KCN Bắc Ninh"),
    "find.bac-giang": "https://www.facebook.com/search/groups/?q=" + quote("việc làm Bắc Giang"),
}
def candidate_url(name: str) -> str:
    """미리 보기로 열어 볼 새 후보의 주소: 그룹 이름 그대로 / page.<이름> = 업체 채용 페이지(대표 2026-12-27 "전국에 유명한 업체 페이스북")."""
    return "https://www.facebook.com/" + (name[5:] if name.startswith("page.") and len(name) > 5 else f"groups/{name}")


JOINED_AREAS = ("ha noi", "bac ninh", "bac giang")
JOINED_JOBS = ("viec lam", "tuyen dung", "tim viec", "lao dong", "kcn", "khu cong nghiep")


def pick_joined(rows: list[dict]) -> tuple[list[dict], int]:
    """그룹 목록에서 채용 그룹이거나 하노이·박닌·박장 이름인 그룹만 고른다. (고른 그룹, 전체 그룹 수)
    공개 저장소 실행 기록이라 나머지 그룹은 이름 없이 수만 센다."""
    groups: dict[str, str] = {}
    metas: dict[str, str] = {}
    for r in rows:
        m = re.search(r"/groups/([A-Za-z0-9._-]+)/?(?:[?#].*)?$", r.get("href") or "")
        name = re.sub(r"\s+", " ", r.get("name") or "").strip()
        if m and name and m.group(1) not in ("joins", "feed", "discover", "create", "notifications", "search", "requests"):
            groups[m.group(1)] = max(groups.get(m.group(1), ""), name[:90], key=len)
            metas[m.group(1)] = metas.get(m.group(1)) or (r.get("meta") or "").strip()[:120]
    picked = [{"id": i, "name": n, **({"meta": metas[i]} if metas[i] else {})} for i, n in groups.items() if any(w in ascii_key(n) for w in JOINED_AREAS + JOINED_JOBS)]
    return picked, len(groups)


async def list_groups(page, kind: str) -> dict:
    """그룹 목록 화면(LISTS)을 한 번 열어 이름·주소·안내 줄만 읽는다(그룹을 열지 않음). 로그인·확인 요청 화면이면 기존과 같이 계정 정지."""
    url = LISTS[kind]
    if not await goto_with_retry(page, url):
        return {"group": url, "state": "load_failed", "stop_reason": "load_failed"}
    await page.wait_for_timeout(random.randint(3000, 5000))
    state = await inspect_page_state(page)
    if state in ("checkpoint", "session_expired"):
        await save_evidence(page, url, state)
        raise AccountStop(state, url)
    rows, still = {}, 0
    for _ in range(12):
        before = len(rows)
        for r in await page.evaluate("""() => [...document.querySelectorAll('a[href*="/groups/"]')]
            .map(a => {
              const member = /멤버|thành viên|members/
              let box = a
              for (let i = 0; i < 8 && box && !member.test(box.innerText || ''); i++) box = box.parentElement
              const meta = ((box && box.innerText) || '').split('\\n').filter(l => member.test(l))
              return { href: a.href, name: (a.innerText || a.getAttribute('aria-label') || '').split('\\n')[0], meta: meta.length === 1 ? meta[0] : '' }
            })"""):
            rows[(r["href"], r["name"])] = r
        still = still + 1 if len(rows) == before else 0
        if still >= 2:
            break
        await page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
        await page.wait_for_timeout(random.randint(2000, 3500))
    picked, total = pick_joined(list(rows.values()))
    print(f"  📋 {kind} 그룹 {total}개 중 채용·하노이·박닌·박장 이름 {len(picked)}개")
    for g in picked:
        print(f"    그룹: {g['id']} | {g['name']} | {g.get('meta', '')}")
    if not total:
        await save_evidence(page, url, "no_groups")
    return {"group": url, "state": "ok" if total else "no_groups", "stop_reason": "group_list", "found": picked}


def summarize_group(g: dict) -> dict:
    keep = ("group", "state", "stop_reason", "steps", "posts_seen", "overlap", "counts", "newest_age_h",
            "oldest_age_h", "order_consistency", "miss_risk", "expanded", "author_ellipsis", "jobs",
            "had_previous_state", "max_age_days", "structure_warning", "id_missing")
    out = {k: g.get(k) for k in keep}
    out["group_slug"] = g["group"].rstrip("/").split("/")[-1]
    out["truncated"] = len(g.get("truncated_debug") or [])
    out["posts_seen"] = g.get("posts_seen", 0)
    return out


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Facebook 그룹 채용공고 크롤러")
    parser.add_argument("--dry-run", action="store_true",
                        help="DB 저장·수집 상태 갱신 없이 결과만 state/에 파일로 남김")
    parser.add_argument("--group", default="",
                        help="URL에 이 문자열이 들어간 그룹만 수집(쉼표로 여러 개, 예: timvieclamthembacninh). next = 정기 수집 목록에서 이번 차례 1곳. 미리 보기에서는 page.<이름> = 업체 채용 페이지")
    parser.add_argument("--max-age-days", type=float, default=None,
                        help=f"이보다 오래된 글은 저장 안 함(기본 FB_MAX_POST_AGE_DAYS={MAX_POST_AGE_DAYS:g})")
    parser.add_argument("--save-from", default="",
                        help="DRY-RUN 결과 JSON에서 --post-keys 게시물만 저장(브라우저·페이스북 접속 없음)")
    parser.add_argument("--post-keys", default="", help="쉼표 구분 게시물 키(예: id:123,id:456)")
    parser.add_argument("--retry-held", action="store_true",
                        help="보류함 공고만 다시 확인(Facebook 접속·쿠키 없음, 한 번에 5건) — 정기 수집 없이도 보류 공고가 끊기지 않게")
    parser.add_argument("--login", type=int, default=0, metavar="초",
                        help="수집 서버에서 한 번 로그인해 브라우저 폴더에 남긴다 — 휴대폰 승인을 이 시간까지 기다림(수집·저장 없음)")
    parser.add_argument("--max-save", type=int, default=None,
                        help="저장 상한(정기 실행은 그룹마다, --save-from 기본 2, 정기 실행 기본 무제한)")
    return parser.parse_args(argv)


def merge_group_jobs(all_jobs: list[dict], jobs: list[dict], seen_post_keys: set[str], stats: dict) -> None:
    """그룹에서 받은 저장 후보를 실행 전체 목록에 더한다. 같은 게시물(같은 게시물 키 post_key)이 여러 그룹에 보이면 한 번만 넘긴다.
    제목·본문 앞부분이 같다고 다른 게시물을 거르지 않는다 — 예전 제목 앞 50자 비교는 같은 제목의 다른 글(다른 지점·다른 회사)을 버리고
    '본 글'로 기록해 다시 볼 기회도 없앴다. 내용이 같은 다른 글(중복 공고)은 받는 곳이 판정한다."""
    for job in jobs:
        key = job.get("fb_post_key")
        if key in seen_post_keys:
            stats["counts"]["dup_in_run"] = stats["counts"].get("dup_in_run", 0) + 1
            continue
        seen_post_keys.add(key)
        all_jobs.append(job)


def hand_off(job: dict, stats: dict, run: dict) -> bool:
    """판정이 끝난 저장 후보 1건 — 실행 전체 목록에 더하고(같은 게시물 키는 실행 안에서 한 번, merge_group_jobs) 다음 글을 읽기 전에 바로 받는 곳으로 넘긴다.
    run = {all_jobs, seen_keys, delivered, sent, saved, handed, dry_run, max_save}. 미리 보기(dry_run)는 넘기지 않고 모으기만 한다.
    돌려주는 값 = 이 글을 '본 글'로 기록해도 되는가: 넘기기가 성공했거나(받는 곳이 답함 또는 서버 보류함에 넣음) 같은 실행에서 이미 넘긴 같은 게시물.
    닿지 못한 글·그룹마다의 저장 상한(max_save)을 넘은 글은 기록하지 않는다(다음 실행에서 다시)."""
    key = job.get("fb_post_key")
    before = len(run["all_jobs"])
    merge_group_jobs(run["all_jobs"], [job], run["seen_keys"], stats)
    if len(run["all_jobs"]) == before:  # 다른 그룹에서 이미 만난 같은 게시물
        return key in run["delivered"]
    if run["dry_run"] or (run["max_save"] is not None and stats.get("sent", 0) >= run["max_save"]):
        return False
    run["sent"].append(job)
    stats["sent"] = stats.get("sent", 0) + 1
    rows = send_one(job, run["handed"])
    if rows is None:
        return False
    run["saved"] += rows
    run["delivered"].add(key)
    return True


async def main(argv=None) -> int:
    args = parse_args(argv)
    if args.login:
        return await login_cli(args.login)
    if args.retry_held:
        return retry_held_cli()
    if args.save_from:
        keys = [k.strip() for k in args.post_keys.split(",") if k.strip()]
        if not keys:
            print("  ⚠️  --post-keys가 필요합니다.")
            return 1
        return save_selected_from_dryrun(args.save_from, keys, args.max_save or 2)
    print("🚀 Facebook 그룹 크롤링 시작 (생활밀착형 우선)" + (" [DRY-RUN: DB 저장 안 함]" if args.dry_run else ""))
    print("─" * 50)

    if not SESSION_PATH.exists() and (not FB_C_USER or not FB_XS):
        print("  ⚠️  수집 서버 로그인도, FB_C_USER·FB_XS 쿠키도 없습니다.")
        return 1

    lock = account_lock_reason()
    if lock:
        print(f"  🛑 계정 잠금 파일이 있어 실행하지 않습니다({ACCOUNT_LOCK_PATH.name}):\n{lock}")
        return 3

    wanted = [g.strip() for g in args.group.split(",") if g.strip()]
    if wanted == ["next"]:
        state = load_seen_state()
        rest = should_rest(state) if os.environ.get("GITHUB_EVENT_NAME") in ("schedule", "workflow_run") else ""
        if rest:
            print(f"  · 이번 예약은 쉼: {rest}")
            return 0
        wanted = [next_group(state)]
        print(f"  ▶ 이번 차례: {wanted[0]}")
    listing = wanted[0] if len(wanted) == 1 and wanted[0] in LISTS else None
    if listing and not args.dry_run:
        print("  ⚠️  그룹 목록은 미리 보기(--dry-run)에서만 봅니다")
        return 1
    targets = [] if listing else [t for t in TARGETS if not wanted or any(g in t["url"] for g in wanted)]
    if not targets and args.dry_run and len(wanted) == 1 and not listing and re.fullmatch(r"[A-Za-z0-9._-]+", wanted[0]):
        targets = [{"url": candidate_url(wanted[0]), "location": ""}]  # 새 후보 그룹·업체 페이지는 미리 보기로만 먼저 열어 본다(저장은 TARGETS에 넣은 그룹만)
    if not targets and not listing:
        print(f"  ⚠️  '{args.group}'에 해당하는 그룹 없음")
        return 1

    seen_state = load_seen_state()
    group_stats: list[dict] = []
    stop_state = None  # 사람 확인이 필요한 중단 사유
    # 한 건씩 넘기기(#1503 "3분 이내 앱 공개" ①): 저장 후보는 판정 직후 바로 받는 곳으로(hand_off) — 실행이 끝나기를 기다리지 않는다.
    run = {"all_jobs": [], "seen_keys": set(), "delivered": set(), "sent": [], "saved": [], "handed": {},
           "dry_run": args.dry_run, "max_save": args.max_save}
    if not args.dry_run:
        print(f"  📨 받는 곳 다시 보내기: {intake_send.resend()}")  # 지난 실행에서 못 보낸 글 먼저(수집원 사이트 요청 아님)

    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=BROWSER_ARGS,
        )
        context = await new_facebook_context(browser, "vi-VN")
        page = await context.new_page()
        await stealth_async(page)

        all_jobs = run["all_jobs"]
        consecutive_anomaly = 0
        list_stats = None
        if listing:
            try:
                list_stats = await list_groups(page, listing)
            except AccountStop as e:
                stop_state = e.state
                write_account_lock(e.state, e.group_url)
                print(f"\n  🛑 {e.state} — 중단, {ACCOUNT_LOCK_PATH.name} 생성")

        for i, target in enumerate(targets):
            prev_seen = set(seen_state.get(target["url"], {}).get("keys", []))
            try:
                jobs, stats = await crawl_group(page, target, prev_seen, args.max_age_days,
                                                on_job=lambda job, st: hand_off(job, st, run),
                                                want=min(TARGET_PER_GROUP, args.max_save or TARGET_PER_GROUP))
            except AccountStop as e:
                print(f"\n  🛑 {e.state} — 전체 중단. 사람이 일반 브라우저로 계정 상태를 확인하기 전까지 재실행 금지")
                stop_state = e.state
                write_account_lock(e.state, e.group_url)
                print(f"  🔒 {ACCOUNT_LOCK_PATH.name} 생성 — 삭제 전까지 크롤러가 시작되지 않음")
                break
            group_stats.append(stats)

            if stats["state"] in ("anomaly", "no_posts"):
                consecutive_anomaly += 1
                if consecutive_anomaly >= MAX_CONSECUTIVE_ANOMALY_GROUPS:
                    print(f"\n  🛑 {consecutive_anomaly}개 그룹 연속 페이지 이상 — 전체 중단, 사람 확인 필요(state/evidence 참고)")
                    stop_state = "anomaly_repeated"
                    break
            else:
                consecutive_anomaly = 0

            if i < len(targets) - 1:
                pause = random.randint(*GROUP_PAUSE_SEC)
                print(f"    … 다음 그룹까지 {pause}초 대기")
                await page.wait_for_timeout(pause * 1000)
                page = await fresh_page(context, page)  # 길어진 그룹 화면을 닫아 메모리를 비운다

        await context.close()  # 바뀐 세션을 브라우저 폴더에 남긴다
        await browser.close()

    print(f"\n📊 저장 후보: {len(all_jobs)}개")
    summary = [summarize_group(s) for s in group_stats]
    for s in summary:
        print(f"  [{s['group_slug']}] 상태 {s['state']} / 종료 {s['stop_reason']} / 스텝 {s['steps']} / 읽은 글 {s['posts_seen']} "
              f"(이전과 겹침 {s['overlap']}) / 판정 {s['counts']} / 최신·최고령 {s['newest_age_h']}h·{s['oldest_age_h']}h / "
              f"순서 일관성 {s['order_consistency']} / 놓친 글 위험 {s['miss_risk']} / 펼침 {s['expanded']}·잘림 {s['truncated']}")

    saved: list[dict] = run["saved"]
    db_dup = None
    if args.dry_run:
        # DB와의 중복은 읽기 전용으로만 센다(쓰기 없음)
        if supabase and all_jobs:
            db_dup = len(all_jobs) - len(filter_new_jobs(all_jobs, fetch_existing_facebook_rows()))
            print(f"  📋 DB 기존 facebook 공고와 중복(읽기 전용 확인): {db_dup}개")
        out = STATE_DIR / f"facebook_dryrun_{datetime.now():%Y%m%d_%H%M%S}.json"
        write_json_atomic(out, {"stop_state": stop_state, "db_duplicates": db_dup,
                                "groups": [{**s, **{k: g[k] for k in ("decisions", "trace", "truncated_debug")}}
                                           for s, g in zip(summary, group_stats)] + ([list_stats] if list_stats else []),
                                "jobs": all_jobs, "review_jobs": review_candidates(group_stats)})
        print(f"  💾 DRY-RUN 결과: {out} (DB·수집 상태 변경 없음)")
    else:
        # 새 글은 판정 직후 이미 넘겼다(hand_off — 상한 max_save를 넘은 글·닿지 못한 글은 '본 글'로 기록하지 않아 다음 실행에서 다시).
        print(f"  📨 받는 곳으로 넘김: {run['handed']}" if run["handed"] else "  ℹ️  새로 넘긴 공고 없음 — 기존 데이터 유지")
        with open("facebook_jobs.json", "w", encoding="utf-8") as f:
            json.dump(run["sent"], f, ensure_ascii=False, indent=2)
        retry_holds()  # 새 글이 0건이어도 보류함 다시 확인(받는 곳 + 판단 보류)은 실행마다 한 번
        saved += save_and_mark_seen([], seen_state, group_stats)

    write_json_atomic(LAST_RUN_PATH, {
        "finished_at": datetime.now().isoformat(timespec="seconds"), "dry_run": args.dry_run,
        "stop_state": stop_state, "candidates": len(all_jobs), "db_duplicates": db_dup,
        "saved_ids": [r["id"] for r in saved], "groups": summary,
    })

    print("\n✨ 완료!" if not stop_state else f"\n🛑 중단: {stop_state}")
    if stop_state:
        return 2
    return 1 if JOB_ERRORS.failed else 0  # 오류 공고가 있으면 실행 기록을 실패로 남긴다


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
