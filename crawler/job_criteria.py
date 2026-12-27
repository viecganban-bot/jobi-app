"""공고 기준(마감·연락처)의 작은 공유 도우미 — 값은 policy/job-criteria.json 한 곳(화면 src/lib/jobCriteria.mjs와 같은 파일).

1-B(2026-11-22, Lee 승인): 수집기마다 따로 정하던 '마감 당일 처리·오늘의 시간대·연락처 있음'을 한 곳으로 모은다.
정책 판정(job_posting_policy.py)과 별개이고, 새 제외 규칙은 아니다 — 같은 기준을 DB·화면이 이미 쓰고 있어 수집기를 맞출 뿐이다.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

CRITERIA = json.loads((Path(__file__).resolve().parents[1] / "policy/job-criteria.json").read_text("utf-8"))
MIN_CONTACT_DIGITS = int(CRITERIA["contact"]["min_digits"])
EMAIL_RE = re.compile(CRITERIA["contact"]["email_regex"], re.IGNORECASE)
# 베트남은 일광절약이 없어 고정 오프셋이면 충분하다(tzdata 의존 없음).
_VN = timezone(timedelta(hours=int(CRITERIA["deadline"]["utc_offset_hours"])))
_ISO_DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def today_vn(now: datetime | None = None) -> str:
    """오늘 날짜(YYYY-MM-DD) — 서버 시간대와 상관없이 베트남 날짜."""
    return (now or datetime.now(timezone.utc)).astimezone(_VN).date().isoformat()


def deadline_passed(deadline: object, today: str | None = None) -> bool:
    """마감일이 오늘보다 앞이면 True. 마감 당일은 열림(False). 날짜 모양이 아니거나 없으면 False."""
    text = str(deadline or "").strip()[:10]
    return bool(_ISO_DAY.fullmatch(text)) and text < (today or today_vn())


def contact_digits(value: object) -> str:
    return re.sub(r"\D", "", str(value or ""))


def has_enough_contact(*values: object) -> bool:
    """전화·Zalo 중 하나라도 숫자가 MIN_CONTACT_DIGITS(8)자리 이상이면 True — DB 공개 게이트와 같은 기준."""
    return any(len(contact_digits(v)) >= MIN_CONTACT_DIGITS for v in values)


def has_email_contact(*texts: object) -> bool:
    """원문(description·source_text)에 이메일 주소가 적혀 있으면 True — 전체 채용공고 연락처 인정 기준(DB 공개 게이트 job_publish_gate_reason과 같은 값).
    연락처 확보 시험(전화·Zalo 8자리)의 판정에는 쓰지 않는다 — has_enough_contact는 그대로 전화·Zalo만 본다."""
    return any(EMAIL_RE.search(str(t or "")) for t in texts)


def has_contact(job: dict) -> bool:
    """공고 한 건의 공개 기준 연락처(전화·Zalo 숫자 8자리 이상 또는 원문 이메일) — DB 공개 게이트(job_publish_gate_reason)와 같은 기준 한 곳.
    수집기마다 따로 적던 같은 식(crawl_topcv·crawl_facebook·marketplace_parse·payload_save)을 이 함수로 모은다. Zalo 칸 이름은 수집기마다 다르다(contact_zalo·zalo)."""
    return (has_enough_contact(job.get("employer_phone"), job.get("contact_zalo"), job.get("zalo"))
            or has_email_contact(job.get("description"), job.get("source_text")))


def core_hold_reason(job: dict, today: str | None = None) -> str | None:
    """핵심 정보 사전 검사(Lee 2026-12-05 「크롤링 공통 규정」) — 상세 원문을 받은 직후, 위치 확인(외부 지도·Google)·AI 판정·등록 준비 전에 보는 공통 순서 한 곳.
    마감이 분명히 지남 → 'deadline_expired: 날짜'(#973), 공개 기준 연락처 없음 → 'no_contact'(CLAUDE.md 공고 수집 소스 규칙 1), 통과면 None.
    회사 이름·근무지 글자는 위치 확인 서버가 외부 조회 전에 먼저 판정한다(no_company_text·no_location_text — 이 함수가 따로 읽지 않는다).
    원문에 없는 선택 항목(급여·인원 등)은 여기서 필수로 만들지 않는다."""
    deadline = str(job.get("application_deadline") or "")[:10]
    if deadline_passed(deadline, today):
        return f"deadline_expired: {deadline}"
    if not has_contact(job):
        return "no_contact"
    return None
