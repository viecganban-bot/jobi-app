"""공고 등록 입구(public.ingest_job) 호출 — 크롤러 전용 얇은 포장.

Lee 2026-10-29: 모든 등록 경로(관리자·고용주·크롤러·SQL)는 DB 입구 하나만 거친다.
local_jobs에 직접 insert하면 DB 트리거(trg_000_ingest_gateway_only)가 거부한다.
처리 순서·기준(원문 보존 → 중복 → 직업분류 → 위치 → 공개)은 DB 입구가 정하며 경로별 분기는 없다.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import urllib.parse
import urllib.error
import urllib.request
from pathlib import Path
from datetime import date, datetime, timedelta, timezone

from job_criteria import has_contact
from job_quality import canonical_job_key, mask_contacts
from pin_guard import location_identity, same_location
from source_fields import rule_code

_CHANNELS = (("topcv", "crawler_topcv"), ("facebook", "crawler_facebook"), ("muaban", "crawler_muaban"), ("chotot", "crawler_chotot"),
             ("chợ tốt", "crawler_chotot"))


def channel_for(source: object) -> str:
    """기록용 경로 이름. 처리 순서는 경로와 무관하다."""
    text = str(source or "").lower()
    for key, channel in _CHANNELS:
        if key in text:
            return channel
    return "crawler_other"


def uses_intake(source: object) -> bool:
    """이 수집원의 새 공고를 받는 곳이 처리하는가 — 베트남 수집원은 모두 받는 곳(#1503 8단계, 전환 스위치 파일은 모두 전환해 지움).
    한국 일자리는 베트남 공고 흐름(local_jobs·받는 곳)에 섞지 않는다(「한국 일자리 모듈 분리 규칙」) — 이름에 facebook이 들어 있어도 받지 않는다."""
    return not str(source or "").lower().startswith("korea")


class SwitchedToIntake(RuntimeError):
    """받는 곳으로 전환한 수집원의 새 공고가 옛 입구로 왔다 — 등록·보류·위치 확인을 하지 않는다(규칙 코드 없음: 수집기가 처리 완료로 세지 않는다)."""


def _json_safe(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    return value


def build_payload(job: dict, *, job_id: int | None = None, update_fields: list[str] | None = None) -> dict:
    """입구에 보낼 원문 묶음. 밑줄(_)로 시작하는 내부 칸은 보내지 않는다.
    job_id를 주면 '다시 수집'(그 공고의 바뀐 칸만 고침), update_fields를 주면 그 칸만 고친다."""
    payload = {k: _json_safe(v) for k, v in job.items() if not k.startswith("_")}
    payload["channel"] = channel_for(payload.get("source"))
    if job_id is not None:
        payload["job_id"] = int(job_id)
        payload["refresh"] = True
    if update_fields is not None:
        payload["update_fields"] = list(update_fields)
    return payload


PRECHECK_URL = os.getenv("LOCATION_PRECHECK_URL", "https://www.viecganban.vn/api/location-hook")


class HoldStoreError(RuntimeError):
    """보류함 저장 실패. 규칙 코드가 없어 수집기가 '거부'로 넘기지 않고 실행을 실패시킨다 → 본 글 기록이 저장되지 않아 다음 실행에 다시 만난다."""


NO_CONTACT_REASON = "no_contact"  # marketplace_parse.HOLD_NO_CONTACT와 같은 사유 글자(보류함에서 같은 사유로 보이게)


# ---------- 기존 공고 대조(같은 공고 판정 한 곳) ----------
# Vieclam24h 수집기에 있던 기존 공고 조회·대조(load_existing_lookup_maps·match_existing_row, #1274 지점 반영)를 등록 입구로 옮겨 모든 수집 경로가 쓴다
# (Lee 2026-12-05). crawl_topcv는 같은 함수를 그대로 불러 쓴다(동작 같음). 조회는 실행 안에서 수집원마다 한 번만(_LOOKUP 캐시) — 공고마다 DB를 다시 묻지 않는다.

SITE_ORIGINS = {"vieclam24h": "https://vieclam24h.vn/", "vietnamworks": "https://www.vietnamworks.com/"}
# 다시 수집 보완(job_quality.compute_job_updates)이 비교하는 칸(UPDATE_TRACKED_FIELDS)은 모두 읽는다 — 안 읽은 칸을 빈 칸으로 보지 않게(받는 곳 LOOKUP_COLUMNS와 같은 칸).
_LOOKUP_COLUMNS = ("id,title,company,salary,application_deadline,description,location,source_url,active,origin,admin_hidden,occupation_code,"
                   "preference,education,work_period,num_hires,hours,work_days,recruitment_regions")
_LOOKUP: dict[tuple, tuple[dict, dict]] = {}  # 속성을 붙일 수 없는 연결용 예비 저장(보통은 연결 객체에 붙인다)


def canonical_source_url(url: str | None) -> str | None:
    """원문 글 식별자(Lee 2026-11-23 지점별 독립 공고의 '원본 식별자') — 목록 화면이 주소 뒤에 붙이는
    검색 꼬리표(?open_from=…&search_id=…)는 볼 때마다 바뀌므로 뺀다. 글 번호가 주소 경로(….html)에
    있을 때만 빼고, 그 밖의 주소는 그대로 둔다. 저장·기존 공고 대조가 모두 이 함수 하나를 거친다."""
    if not url:
        return url
    parts = urllib.parse.urlsplit(url)
    if not parts.path.endswith(".html"):
        return url
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def existing_branch_key(row: dict) -> tuple:
    """제목+회사+위치 식별자 — 같은 제목·회사의 다른 지점은 다른 공고(「지점별 독립 공고」)."""
    return (*canonical_job_key(row.get("title", ""), row.get("company", "")), location_identity(row.get("location")))


LOOKUP_PAGE_ROWS = 1000  # 기존 공고 조회 한 번에 읽는 줄 수(PostgREST 기본 상한과 같다)


def load_existing_lookup_maps(client, source: str = "vieclam24h", origin: str | None = None) -> tuple[dict, dict]:
    """수집원 하나의 기존 공고 조회 — 건별 개별 쿼리 없이 미리 읽은 맵으로 대조한다. Returns (by_source_url, by_key).
    수집원 구분: 상세요강의 "[source:<site>]" 표시 + 그 사이트 주소(source_url, SITE_ORIGINS 또는 원문 주소의 사이트)로 시작하는 행.
    (사이트별로 나누는 이유: 섞으면 제목+회사가 우연히 같은 다른 사이트 공고가 '이미 있음'으로 잘못 맞춰진다. 상세 정리가 설명을 새로 쓰면
    [source:…] 표시가 빠지므로(#6454) 사이트 주소로도 찾는다.)"""
    def every(column: str, pattern: str) -> list[dict]:
        # 줄 번호 순서로 끝까지 나눠 읽는다 — 한 번에 받는 상한(1000줄)에서 잘리면 뒤쪽 공고를 '없음(새 공고)'으로 잘못 본다
        # (받는 곳 api/_lib/intake-runtime.mjs existingRows와 같은 방식). 조회 실패는 그대로 올린다.
        out: list[dict] = []
        start = 0
        while True:
            batch = (client.table("local_jobs").select(_LOOKUP_COLUMNS).like(column, pattern).order("id")
                     .range(start, start + LOOKUP_PAGE_ROWS - 1).execute().data) or []
            out += batch
            if len(batch) < LOOKUP_PAGE_ROWS:
                return out
            start += LOOKUP_PAGE_ROWS

    rows = every("description", f"%[source:{source}]%")
    origin = origin or SITE_ORIGINS.get(source)
    if origin:
        seen = {r["id"] for r in rows}
        rows += [r for r in every("source_url", f"{origin}%") if r["id"] not in seen]
    by_source_url = {canonical_source_url(r["source_url"]): r for r in rows if r.get("source_url")}
    by_key = {existing_branch_key(r): r for r in rows}
    return by_source_url, by_key


def match_existing_row(job: dict, by_source_url: dict, by_key: dict) -> dict | None:
    """이 공고가 이미 local_jobs에 있는지 판단하는 단 하나의 규칙 — source_url이
    있으면 정확히 그 값으로(제목이 원문 사이트에서 수정돼도 안전), 없으면
    canonical_job_key(title, company)로 대조한다(source_url이 아직 없던
    구버전 행 대비 하위호환)."""
    src = canonical_source_url(job.get("source_url"))
    if src:
        # 같은 글에서 나온 지점 공고가 여럿이면(「지점별 독립 공고」) 원문 주소 맵은 마지막 한 줄만 갖는다 — 제목·회사·위치 식별자가 같은 그 지점 줄을 먼저 본다.
        same = by_key.get(existing_branch_key(job))
        if same is not None and canonical_source_url(same.get("source_url")) == src:
            return same
        if src in by_source_url:
            return by_source_url[src]
    # 양쪽 모두 원문 글 주소가 있고 서로 다르면 다른 글이다(2026-12-16 감사 F6, 받는 곳 matchExisting과 같다) — 실제 중복 공개는 DB 중복 판정이 막는다.
    def other_post(row: dict | None) -> bool:
        return bool(src) and bool((row or {}).get("source_url")) and canonical_source_url((row or {}).get("source_url")) != src
    exact = by_key.get(existing_branch_key(job))
    if exact is not None and not other_post(exact):
        return exact
    # 위치를 모르는 쪽(지역만·빈 값)과 예전 2칸 키는 위치가 같은 지점일 수 있을 때만 같은 공고로 본다.
    base = canonical_job_key(job.get("title", ""), job.get("company", ""))
    for key, row in by_key.items():
        if tuple(key[:2]) == base and not other_post(row) and same_location(job.get("location"), (row or {}).get("location")):
            return row
    return None


def refresh_job(client, job: dict, job_id: int, updates: dict, work_locations: list[dict] | None = None) -> int:
    """기존 공고 갱신을 입구에 쓰는 단 하나의 함수 — Vieclam24h 다시 수집이 쓴다.
    바뀐 칸(updates)만 job_id·update_fields로 보내고, 원문은 입구의 원문 기록에 보존된다. 입구가 거절하면 예외가 그대로 올라간다(원문 보관은 ingest_job)."""
    payload = {**updates, "source": job.get("source"), "source_url": job.get("source_url"),
               "source_text": job.get("source_text") or job.get("description") or "",
               **({"work_locations": work_locations} if work_locations is not None else {})}
    return ingest_job(client, payload, job_id=int(job_id), update_fields=sorted(updates))


UNFOUND_RECHECK_DAYS = 7
# 위치가 아니라 회사 이름을 확정하지 못한 보류(company_unconfirmed): 같은 글·같은 판독을 다시 해도 증거가 달라지지 않으므로 '2번 확인 뒤 종결'로 끝내지 않는다 —
# 명백한 부적합만 종결한다(CLAUDE.md 연락처·수집 소스 규칙 1, Lee 2026-11-22)는 규정에 맞춰 UNFOUND_MAX_DAYS까지 7일마다 보류로 두고, 기간이 지나면 expired(줄은 남김).
OPEN_ENDED_UNFOUND_REASONS = {"company_unconfirmed"}
HOLD_KIND = "location-hold"  # 비공개 저장소(research_artifacts, RLS 공개 차단)
HOLD_RETRY_PER_RUN = 5
HOLD_MAX_DAYS = 14  # held(한도 초과)·review(판단 보류)
UNFOUND_MAX_DAYS = 30
# 판단 보류(review, Lee 2026-11-22 크롤링 정상화): 명백한 부적합이 아니라 '지금 근거로 판정 못 한' 공고(공고 정책 review·직무 불분명·제목 읽기 실패).
# 버리지 않고 같은 보류함에 보관하고, 다시 볼 때마다 '지금의 판정 코드'로 다시 판정한다 — 허용이 되면 기존 보류 경로(위치 확인 → 같은 입구)로 이어지고,
# 명백한 부적합으로 판정되면 종결(줄은 남김), 아직 못 정하면 하루 뒤 다시(HOLD_MAX_DAYS까지). 판정 함수는 소스가 REVIEW_RECHECK에 등록한다.
REVIEW_STATUS = "review"
REVIEW_RECHECK_DAYS = 1
# 기술 장애 재시도 상한(Lee 2026-12-06 2단계 B7 — 유형별): ① 한도 초과(google_quota·provider_quota)는 우리 쪽 한도라 시도가 비용을 쓰지 않으므로 기존대로
# 기간 상한(HOLD_MAX_DAYS 14일) ② 그 밖의 위치 확인 장애(지도 공급자 오류·위치 서버에 닿지 못함)는 TECH_FAILURE_LIMIT번(예전엔 기간 상한만)
# ③ 위치·규칙 거부가 아닌 등록 오류(DB·네트워크 등)는 RETRY_ERROR_LIMIT번(예전 5번 → 3번). 넘으면 종결(줄은 남김).
RETRY_ERROR_LIMIT = 3
REVIEW_RECHECK: dict = {}  # 출처 이름("facebook" 등, 공고 글머리 [source:이름]) → 함수(payload) → (payload, 아직 보류 사유 | None, 명백한 부적합 여부)


def _label_merged_row(job: dict, row: dict) -> bool:
    """이 근무지 줄이 '같은 주소가 모집지역 라벨마다 나열된 것을 한 곳으로 합친' 줄인가 — 수집기가 저장한 표시만 본다(주소 글자는 읽지 않음):
    합친 줄에 남는 모집지역 목록(matched_recruitment_regions)이 둘 이상이거나, 근무지 줄이 하나뿐인데 공고 모집지역이 둘 이상이면 그렇다.
    꼬리를 떼는 일은 위치 확인 서버의 주소 읽기 한 곳(addressReader.readSiteAddresses)이 이 표시(label_merged)를 받아 한다(#1389 C)."""
    regions = row.get("matched_recruitment_regions")
    if isinstance(regions, list) and len(regions) > 1:
        return True
    rows = [w for w in (job.get("work_locations") or []) if isinstance(w, dict)]
    job_regions = job.get("recruitment_regions")
    return len(rows) == 1 and isinstance(job_regions, list) and len(job_regions) > 1


def _work_rows(job: dict) -> list[dict]:
    return [w for w in (job.get("work_locations") or []) if isinstance(w, dict) and str(w.get("raw_address") or "").strip()]


def _work_addresses(job: dict) -> list[str]:
    return [str(w.get("raw_address")).strip() for w in _work_rows(job)]


def precheck_input(job: dict) -> dict:
    """지도와 같은 위치 찾기에 보낼 원문: 회사·지역·근무지 주소(사이트 주소 칸)·원문 전체.
    주소 칸이 없으면 서버가 원문(source_text)에서 주소를 읽는다 — 주소 읽기는 src/lib/addressReader.ts 한 곳(Lee 2026-11-07)."""
    company = str(job.get("company") or "")
    if job.get("_company_from_text"):
        company = ""  # 원문에서 읽은 회사 이름은 서버가 다시 읽는다(회사 이름 읽기 한 곳). 사이트 회사 칸만 그대로 보낸다.
    return {"company": company, "location": str(job.get("location") or ""),
            "addresses": _work_addresses(job)[:5], "label_merged": [_label_merged_row(job, w) for w in _work_rows(job)][:5],
            "source_text": str(job.get("source_text") or ""),
            "poster_text": str(job.get("_poster_text") or ""),
            "workplace": str(job.get("_workplace_name") or ""),  # 소개소·위탁 모집 글의 실제 근무지 이름(AI로 읽은 값) — 지도 검색어에만 쓴다
            # 근무지 주소는 AI가 읽은 값(Lee 2026-12-10) — 보냈으면 서버의 규칙 판독기가 고치지 않는다. 아직 안 읽었으면 보내지 않는다(서버가 규칙으로).
            **({"ai_addresses": list(job["_ai_addresses"])} if isinstance(job.get("_ai_addresses"), list) else {}),
            # 보류함 '못 찾음' 7일 뒤 다시 확인: 서버가 저장된 Google 결과를 다시 쓰지 않고 새로 묻는다(Codex #619)
            "recheck": job.get("_recheck") is True}


def _post_hook(body: dict, failed: dict) -> dict:
    """서버(Vercel) 위치 hook 호출. 키·주소·응답 본문은 출력하지 않는다."""
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    if not key:
        return {**failed, "reason": "precheck_not_configured"}
    req = urllib.request.Request(PRECHECK_URL, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"content-type": "application/json", "authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:  # noqa: S310 — 고정된 우리 서버 주소
            return json.loads(res.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError):
        return {**failed, "reason": "precheck_unavailable"}


def trace_line(verdict: dict) -> str:
    """서버가 돌려준 위치 근거(trace)를 실행 로그 한 줄로. 주소·회사·키는 담지 않는다 — 근거 종류와 외부 호출 '시도' 횟수만
    (Lee 2026-11-27, #1086 운영 실증: 우리 사업장 기억을 썼는지·외부(VietMap·Goong·Google)를 불렀는지를 수집 로그로 확인). trace가 없으면 빈 글자."""
    trace = verdict.get("trace") if isinstance(verdict, dict) else None
    if not isinstance(trace, dict) or not trace.get("source"):
        return ""
    a = trace.get("external_attempts") if isinstance(trace.get("external_attempts"), dict) else {}
    n = {k: int(a.get(k) or 0) for k in ("vietmap", "goong", "google")}
    why = [str(r)[:48] for r in (trace.get("reasons") or []) if isinstance(r, str) and re.fullmatch(r"[a-z0-9_]{2,24}:[a-z0-9_]{2,40}", r)][:8]
    tail = f" — 사유 {','.join(why)}" if why else ""
    return f"📍 위치 확인 근거: {str(trace['source'])[:24]} — 외부 호출 시도 VietMap {n['vietmap']}·Goong {n['goong']}·Google {n['google']}{tail}"


def http_precheck(job: dict) -> dict:
    """서버의 위치 확인(Google·지도 조회 포함)."""
    verdict = _post_hook({"precheck": precheck_input(job)}, {"findable": False})
    line = trace_line(verdict)
    if line:
        print("    " + line)
    return verdict


def http_read_location(source_text: str, region: str = "") -> dict:
    """서버의 원문 주소 읽기만(지도·Google 조회 없음). 이미 올라간 공고 다시 수집용."""
    return _post_hook({"read_address": {"source_text": source_text, "location": region}}, {})


def http_read_site_addresses(addresses: list[str]) -> list[str] | None:
    """서버의 근무지 칸 주소 읽기만(지도·Google 조회 없음, addressReader.readSiteAddresses) — 합쳐진 근무구역 줄의 라벨 꼬리 정리.
    받은 순서·개수 그대로 돌려준다(최대 5곳). 서버에 닿지 못하면 None, 열쇠가 없는 실행(미리 보기·시험)은 빈 목록."""
    sent = list(addresses)[:5]
    got = _post_hook({"read_address": {"addresses": sent, "label_merged": [True] * len(sent), "source_text": "", "location": ""}}, {})
    if got.get("reason") == "precheck_not_configured":
        return []
    read = got.get("addresses")
    return [str(x) for x in read] if isinstance(read, list) and len(read) == len(list(addresses)[:5]) else None


# 테스트는 이 값을 바꿔 네트워크 없이 판정을 넣는다.
HOOK_UNAVAILABLE = ("precheck_unavailable", "precheck_not_configured")
PRECHECK = http_precheck
READ_LOCATION = http_read_location
READ_SITE_ADDRESSES = http_read_site_addresses


_WORKPLACE_READ: dict[str, str] = {}  # 같은 원문·회사는 한 실행 안에서 AI를 다시 부르지 않는다


_ADDRESSES_READ: dict[str, list[str]] = {}  # 같은 원문은 한 실행 안에서 AI를 다시 부르지 않는다(보류함 다시 확인·지점 여러 개)


_OCCUPATION_READ: dict[str, dict] = {}  # 같은 원문은 한 실행 안에서 AI를 다시 부르지 않는다(지점 여러 개·보류함 다시 확인)


_WORK_DAYS_READ: dict[str, str] = {}  # 같은 원문은 한 실행 안에서 AI를 다시 부르지 않는다(지점 여러 개)


def _hold_name(job: dict) -> str:
    # 같은 원문의 지점별 공고(branch_location, 「지점별 독립 공고」)는 지점마다 한 줄 — 원문 주소만 쓰면 형제 지점이 첫 지점 줄에 묻힌다.
    #  원문 주소가 없는 글도 지점을 붙인다(2026-12-16 감사 F1, 받는 곳 holdName과 같다). 지점이 없는 줄의 이름은 예전 그대로.
    branch = str(job.get("branch_location") or "")
    tail = f"|{branch}" if branch else ""
    key = (str(job.get("source_url") or "") + tail) if job.get("source_url") else json.dumps([job.get("source"), job.get("source_id"), job.get("title"),
                                                           job.get("company"), job.get("source_text")], ensure_ascii=False, default=str) + tail
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _after(days: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def _reason_of(exc: BaseException) -> str:
    text = str(exc)
    for code in ("location_precheck_held:", "location_precheck_failed:"):
        if code in text:
            return text.split(code, 1)[-1].strip().split(" ", 1)[0][:80]
    return ""



def recheck_review(payload: dict) -> tuple[dict, str | None, bool]:
    """판단 보류 공고를 지금의 판정 코드로 다시 판정한다 → (payload, 아직 보류 사유 | None, 명백한 부적합 여부).
    판정은 보류를 만든 소스의 함수(REVIEW_RECHECK[출처])만 한다 — 그 소스의 판정 기준(직무 낱말·제목 읽기 등)을 다른 기준으로 대신하지 않는다.
    이 실행에 그 소스의 함수가 등록돼 있지 않으면 건드리지 않고 보류를 유지한다(예: vieclam24h 실행이 Facebook 보류 공고를 풀어 주지 않게).
    DB 입구의 공개 규칙(R4·R8·위치 등)은 이 판정으로 완화되지 않는다 — 허용이 돼도 등록은 같은 입구를 거친다."""
    tag = re.match(r"\s*\[source:([A-Za-z0-9_-]+)\]", str(payload.get("description") or ""))
    fn = REVIEW_RECHECK.get(tag.group(1).lower() if tag else str(payload.get("source") or "").lower())
    if fn is None:
        return payload, "checker_unavailable", False
    return fn(payload)


def _undelivered_name(job: dict, read_at: str | None) -> str:
    """받는 곳에 닿지 못한 글의 보류 줄 이름: 같은 공고 줄 열쇠(_hold_name) + 읽은 시각 + 원문 지문.
    같은 공고의 기존 보류 줄(등록·제외·재확인 일정·관리자 처리)과 겹치지 않아 그 줄을 덮지도, 새 원문이 그 줄에 막혀 버려지지도 않는다.
    같은 읽기의 같은 원문을 다시 넣으면 같은 줄(두 번 쌓지 않음)."""
    return hashlib.sha256(f"{_hold_name(job)}|undelivered|{read_at or ''}|{_text_hash(job)}".encode("utf-8")).hexdigest()


def hold_job(client, job: dict, reason: str, status: str = "held", record: dict | None = None, read_at: str | None = None,
             *, undelivered: bool = False) -> None:
    """확인 못 한 공고(판단 보류·받는 곳에 닿지 못한 글)를 보류함에 넣는다(비공개, 지우지 않음, 같은 공고는 한 줄). held=다음 수집 때 바로, unfound=7일 뒤 다시 확인,
    review=하루 뒤 지금의 판정 코드로 다시 판정(판단 보류).
    이미 보류함에 있는 공고는 상태·횟수를 덮어쓰지 않는다(재수집이 재확인 일정을 되돌리지 않게). 저장 실패는 수집을 멈추지 않는다.
    undelivered=True(받는 곳에 닿지 못한 글): 기존 줄과 겹치지 않는 자기 줄(_undelivered_name)에 넣고, 그 줄에 이 원문이 실제로 있는지 다시 읽어
    확인한다 — 확인 못 하면 HoldStoreError(보관됐다고 답하지 않음). 받는 곳의 보류함 다시 확인(retryHeld)이 이 줄을 이어받는다."""
    if job.get("admin_hidden") is True:
        if undelivered:  # 숨김 글은 다시 확인 대상으로 넣지 않는다 — 보관됐다고 답하지 않고 수집기가 처리 완료로 세지 않게
            raise HoldStoreError("hold_store_failed: 숨김 표시 글은 보류함 다시 확인 대상이 아님")
        # 숨김 표시가 있는 글은 보류하지 않는다 — 재시도가 숨김 처리를 건너뛰게 되므로. 원본만 보관(재처리 없음, 유실 방지).
        archive_source(client, job, {"stage": "hold", "outcome": "not_held_hidden", "status": status, "reason": reason})
        return
    # '_company_from_text'는 남긴다: 빠지면 다시 확인할 때 원문에서 읽은 이름이 사이트 회사 칸처럼 서버에 가서 서버의 회사 이름 읽기를 건너뛴다(#872, #892 대조).
    payload = {k: _json_safe(v) for k, v in job.items() if not k.startswith("_") or k == "_company_from_text"}
    meta = {"status": status, "reason": reason, "held_at": _now(), "attempts": 0,
            "next_at": _now() if status == "held" else _after(REVIEW_RECHECK_DAYS if status == REVIEW_STATUS else UNFOUND_RECHECK_DAYS)}
    if record:
        meta["location_check"] = record  # 위치 제외 기록(location_record)
    if read_at:
        meta["read_at"] = read_at  # 원문을 읽은 시각 — 받는 곳 다시 확인(retryHeld)이 그대로 쓴다
    name = _undelivered_name(job, read_at) if undelivered else _hold_name(job)
    try:
        client.table("research_artifacts").upsert(
            {"kind": HOLD_KIND, "name": name, "payload": payload, "meta": meta},
            on_conflict="kind,name", ignore_duplicates=True).execute()
        if undelivered:
            got = client.table("research_artifacts").select("payload").eq("kind", HOLD_KIND).eq("name", name).limit(1).execute().data or []
            if not got or _text_hash(got[0].get("payload") or {}) != _text_hash(payload):
                raise HoldStoreError("hold_store_failed: 보류함에 이 원문이 확인되지 않음")
        print(f"  ⏸️  보류함 보관(비공개): {status} · {reason or '-'} — {mask_contacts(job.get('title'))[:60]}")  # 제목의 번호·이메일은 가림(공개 저장소 실행 기록)
    except HoldStoreError:
        raise
    except Exception as exc:  # noqa: BLE001
        # 보관 못 하면 '거부'로 넘기지 않는다 — 수집기가 본 글로 표시해 공고를 잃지 않게 실행을 실패시킨다(Codex #619 P1).
        raise HoldStoreError("hold_store_failed: 보류함 저장 실패 — 이 글은 본 글로 표시하지 않음") from exc


# 수집 원본 보관(Lee 2026-12-05 「수집 원본 보존」): 수집기가 읽은 원문을 등록·보류·저장 안 함과 관계없이 같은 비공개 표(research_artifacts)에 한 줄로 둔다.
# 보류함(location-hold)과 다른 종류라 재확인 대기열(retry_held)이 읽지 않는다 — 보관만, 다시 판정·등록하지 않음. 지우지 않음.
# 줄 이름은 보류함과 같은 열쇠(_hold_name: 원문 주소+지점) — 같은 원문·같은 지점은 한 줄, 다른 지점은 다른 줄(「지점별 독립 공고」).
SOURCE_KIND = "crawl-source"
# 처리 이력은 같은 사건이 이어지면 한 줄(횟수·마지막 시각)로 접는다. 원문 글자는 이력이 아니라 versions에 있어 이력 한도와 무관하게 지워지지 않는다.
SOURCE_HISTORY_LIMIT = 50
_EVENT_KEYS = ("stage", "route", "outcome", "reason", "job_id", "hidden", "text_sha256")


class SourceStoreError(RuntimeError):
    """원본 보관 실패 — 실행을 실패로 끝내 원본이 서버에 없다는 것을 숨기지 않는다."""


def _text_hash(job: dict) -> str:
    return hashlib.sha256(str(job.get("source_text") or "").encode("utf-8")).hexdigest()


def _versions(meta: dict) -> list[dict]:
    """원문 판(최초 + 바뀐 원문). 최초 원문 글자는 payload에 있으므로 첫 판은 해시만, 바뀐 판은 글자까지 한 번씩.
    versions가 없던 예전 줄(#1416 첫 판)은 처음 해시와 이력 속 바뀐 글자에서 만든다."""
    if isinstance(meta.get("versions"), list):
        return list(meta["versions"])
    out = [{"sha256": meta.get("text_sha256"), "at": meta.get("first_at")}] if meta.get("text_sha256") else []
    for e in meta.get("history") or []:
        if e.get("source_text") and all(v["sha256"] != e.get("text_sha256") for v in out):
            out.append({"sha256": e.get("text_sha256"), "at": e.get("at"), "source_text": e["source_text"]})
    return out


def _fold_event(history: list, entry: dict) -> list:
    """같은 사건(_EVENT_KEYS가 모두 같음)이 바로 앞 줄과 이어지면 그 줄의 횟수·마지막 시각만 갱신. 첫 줄은 한도와 무관하게 남긴다."""
    history = [{k: v for k, v in e.items() if k != "source_text"} for e in history]  # 글자는 versions에만
    last = history[-1] if history else None
    if last and all(last.get(k) == entry.get(k) for k in _EVENT_KEYS):
        last["count"] = int(last.get("count") or 1) + 1
        last["last_at"] = entry["at"]
        return history
    history.append(entry)
    return history if len(history) <= SOURCE_HISTORY_LIMIT else history[:1] + history[-(SOURCE_HISTORY_LIMIT - 1):]


def archive_source(client, job: dict, event: dict) -> str:
    """원본 1건을 보관하고 처리 이력 한 줄(event: stage·route·outcome·reason·run_id·job_id 등)을 더한다. 줄 이름을 돌려준다.
    처음 본 원본은 payload에 그대로(원문 칸 그대로, 판정 칸은 넣지 않음, 덮어쓰지 않음). 다시 수집한 원문 글자가 지금까지의 어느 판과도
    다르면 그 글자를 versions에 한 번만 더한다(같은 글자는 다시 저장하지 않음). 같은 사건 반복은 이력 한 줄로 접는다."""
    name = _hold_name(job)
    digest = _text_hash(job)
    entry = {"at": _now(), "text_sha256": digest, **{k: _json_safe(v) for k, v in event.items() if v not in (None, "")}}
    try:
        table = client.table("research_artifacts")
        rows = table.select("payload,meta").eq("kind", SOURCE_KIND).eq("name", name).limit(1).execute().data or []
        if rows:
            meta = dict(rows[0].get("meta") or {})
            versions = _versions(meta)
            if all(v.get("sha256") != digest for v in versions):
                versions.append({"sha256": digest, "at": entry["at"], "source_text": job.get("source_text")})
            meta["versions"] = versions
            meta["history"] = _fold_event(list(meta.get("history") or []), entry)
            meta["last_at"] = entry["at"]
            table.update({"meta": meta}).eq("kind", SOURCE_KIND).eq("name", name).execute()
        else:
            payload = {k: _json_safe(v) for k, v in job.items() if not k.startswith("_") or k == "_company_from_text"}
            meta = {"first_at": entry["at"], "last_at": entry["at"], "text_sha256": digest,
                    "versions": [{"sha256": digest, "at": entry["at"]}], "history": [entry]}
            table.upsert({"kind": SOURCE_KIND, "name": name, "payload": payload, "meta": meta},
                         on_conflict="kind,name", ignore_duplicates=True).execute()
    except Exception as exc:  # noqa: BLE001
        raise SourceStoreError("source_store_failed: 원본 보관 실패") from exc
    return name


def source_stored(client, job: dict) -> bool:
    """보관 확인(다시 읽기): 그 줄이 있고, 지금 원문 글자(해시)가 원문 판(versions) 중 하나이며, 바뀐 판이면 글자도 들어 있는지."""
    rows = (client.table("research_artifacts").select("payload,meta").eq("kind", SOURCE_KIND).eq("name", _hold_name(job))
            .limit(1).execute().data or [])
    if not rows:
        return False
    digest, payload, meta = _text_hash(job), rows[0].get("payload") or {}, rows[0].get("meta") or {}
    for i, v in enumerate(_versions(meta)):
        if v.get("sha256") == digest:
            text = payload.get("source_text") if i == 0 else v.get("source_text")
            return hashlib.sha256(str(text or "").encode("utf-8")).hexdigest() == digest
    return False


HOLD_HISTORY_LIMIT = 10


def _note_history(meta: dict, before: tuple) -> None:
    """오류 기록 축적(Lee 2026-11-25): 같은 보류 줄(원문 payload) 안에 판정이 바뀐 때만 이전 상태·사유를 남긴다 —
    원문·처음 사유·다시 판정 결과(등록이면 job_id)·같은 사유 반복이 한 줄에 이어진다. 바뀌지 않은 재확인은 남기지 않고(중복 방지) 최근 HOLD_HISTORY_LIMIT개만."""
    if (meta.get("status"), meta.get("reason")) == before:
        return
    history = list(meta.get("history") or [])
    history.append({"at": meta.get("retried_at") or _now(), "status": before[0], "reason": before[1]})
    meta["history"] = history[-HOLD_HISTORY_LIMIT:]


def _fold_key(text) -> str:
    """보류 줄 찾기용 비교 글자 — 대소문자·성조(đ 포함)·띄어쓰기만 무시한다."""
    import unicodedata
    t = unicodedata.normalize("NFD", str(text or "").replace("đ", "d").replace("Đ", "D"))
    return " ".join("".join(ch for ch in t if not unicodedata.combining(ch)).lower().split())


def _select_hold_only(rows: list, only: str) -> list:
    """회사 이름 지정(only) 단건 실행의 대상 줄 고르기. 보류 줄의 회사 칸은 그때 읽은 이름(옛 규칙이 잘못 읽은 이름·사이트 칸)이라, 로그·원문에서 본 실제 회사 이름과
    글자가 다를 수 있다(2026-12-07 Haidilao·Cơm Thố·JANGWON — 회사 칸이 달라 0줄로 잡힘). 같은 비교 글자(_fold_key)로 ① 회사 칸이 같은 줄 ② 없으면 제목이 같은 줄
    ③ 없으면 원문에 그 이름이 글자 그대로 들어 있는 줄 순서로 찾고, 먼저 찾은 단계의 줄을 돌려준다. 호출쪽이 정확히 1줄일 때만 처리하는 규칙은 그대로다(여러 줄이면 아무것도 안 함)."""
    key = _fold_key(only)
    if not key:
        return []
    for pick in (lambda p: _fold_key(p.get("company")) == key, lambda p: _fold_key(p.get("title")) == key,
                 lambda p: key in _fold_key(p.get("source_text"))):
        found = [r for r in rows if pick(r.get("payload") or {})]
        if found:
            return found
    return []


_HOLDS_RETRIED = False
HANDED_FIRST = "1970-01-01T00:00:00+00:00"  # 지정한 한 줄을 받는 곳의 다시 확인 맨 앞에(다시 볼 때가 가장 오래된 줄부터 집는다)


def retry_held(client, limit: int = HOLD_RETRY_PER_RUN, only: str = "") -> dict:
    """보류함의 판단 보류(review) 줄을 지금의 판정 코드로 다시 판정한다(수집 실행마다 한 번, 다시 볼 때가 된 것 최대 limit건). 줄은 지우지 않고 상태만 바꾼다.
    위치 확인·등록은 여기서 하지 않는다 — 받는 곳(api/_lib/intake-store.ts retryHeld)이 다음 글을 받을 때 같은 받기 경로로 한다(#1503 8단계, 한 곳).
    판정 결과: rejected(명백한 부적합) / review(아직 못 정함·연락처 없음 — 하루 뒤 다시) / held(판정이 풀림 → 받는 곳 차례) / expired(기간 지남).
    only(Lee 2026-11-29 단건 승인, 11-30 다음 확인 날짜 무관): 회사 이름이 정확히 같은(대소문자·앞뒤 공백만 무시) 보류 줄이 딱 하나일 때만(다시 볼 때가 안 됐어도) 그 한 줄을
    받는 곳의 다시 확인 맨 앞에 세운다 — 0개거나 2개 이상이면 아무것도 하지 않고, 다른 줄의 상태·확인 횟수는 바뀌지 않는다."""
    counts = {"rejected": 0, "held": 0, "expired": 0, "review": 0, "unfound": 0}
    try:
        # 자동 재확인은 다시 볼 때가 된 판단 보류 줄만(next_at < 지금). 회사를 지정한 단건 실행은 대표가 그 줄을 직접 지정한 것이라 다음 확인 날짜와 무관하다(Lee 2026-11-30 Foster 단건 승인).
        due_before = "9999-12-31T00:00:00+00:00" if only else _now()
        statuses = ["held", "unfound", "rejected", "expired", REVIEW_STATUS] if only else ([REVIEW_STATUS] if REVIEW_RECHECK else [])
        if not statuses:
            return counts
        rows = (client.table("research_artifacts").select("name,payload,meta").eq("kind", HOLD_KIND)
                .in_("meta->>status", statuses).lt("meta->>next_at", due_before)
                .order("meta->>next_at").limit(200 if only else max(limit * 10, 50)).execute().data) or []  # 다시 볼 때가 오래된 것부터 — 방금 미룬 공고는 뒤로
    except Exception:  # noqa: BLE001
        return counts
    # 종결(rejected)·만료(expired)된 company_unconfirmed 줄의 복구는 회사 이름을 지정한 한 줄 실행(only)에서만 한다(Lee 2026-11-30 #1271 — 다른 줄·일반 실행에는 영향 없음).
    # 옛 규칙이 영구 종결한 줄이며 아직 공고가 없고 복구는 최대 2번까지만 시도한다.
    rows = [r for r in rows if (r.get("meta") or {}).get("status") not in ("rejected", "expired")
            or (only and str((r.get("meta") or {}).get("reason") or "").startswith(tuple(OPEN_ENDED_UNFOUND_REASONS))
                and not (r.get("meta") or {}).get("job_id") and int((r.get("meta") or {}).get("recoveries") or 0) < 2)]
    # 연락처 없는 판단 보류 줄은 받는 곳이 다시 확인한다(수집기의 판정 코드가 필요 없다) — 여기서는 수집기의 판정 코드가 있어야 하는 판단 보류만 본다.
    if not only:
        rows = [r for r in rows if (r.get("meta") or {}).get("reason") != NO_CONTACT_REASON][:limit]
    if only:
        rows = _select_hold_only(rows, only)
        if len(rows) != 1:
            print(f"  ℹ️  지정한 회사의 보류 줄이 정확히 1개가 아님({len(rows)}개) — 아무것도 처리하지 않음")
            return counts
    for row in rows:
        meta = dict(row.get("meta") or {})
        before = (meta.get("status"), meta.get("reason"))
        meta["attempts"] = int(meta.get("attempts") or 0) + 1
        meta["retried_at"] = _now()
        held_at = str(meta.get("held_at") or "")
        max_days = UNFOUND_MAX_DAYS if meta.get("status") in ("unfound", "rejected", "expired") else HOLD_MAX_DAYS  # 종결 줄 복구는 위치 못 찾음과 같은 30일 기준
        try:
            old = (datetime.now(timezone.utc) - datetime.fromisoformat(held_at)).days >= max_days if held_at else False
        except ValueError:
            old = False
        stop = False
        new_payload = None
        recovering = meta.get("status") in ("rejected", "expired")  # 옛 규칙의 영구 종결 줄 복구: 재평가하되 등록돼도 자동 공개하지 않는다(숨김 등록 — 받는 곳이 meta.recovering을 보고 한다)
        review = meta.get("status") == REVIEW_STATUS
        if old:
            meta["status"] = "expired"
        else:
            try:
                payload = dict(row.get("payload") or {})
                hand = True
                if review:
                    # 판단 보류: 지금의 판정 코드로 다시 판정. 허용이면 받는 곳 차례(held)로 넘긴다.
                    payload, why, excluded = recheck_review(payload)
                    if excluded:
                        meta["status"], meta["reason"], hand = "rejected", str(why or "excluded")[:80], False  # 명백한 부적합 → 종결(줄은 남김)
                    elif why:
                        meta["reason"], meta["next_at"], hand = str(why)[:80], _after(REVIEW_RECHECK_DAYS), False  # 아직 못 정함 → 보류 유지
                    else:
                        meta["status"], meta["reason"] = "held", "review_cleared"
                        if payload != (row.get("payload") or {}):
                            new_payload = dict(payload)  # 다시 판정이 고친 칸은 보류함 원본에도 반영(다음 확인이 낡은 읽기로 돌지 않게)
                if hand and not has_contact(payload):
                    # 핵심 정보 사전 검사(Lee 2026-12-05): 연락처 없는 줄은 위치 확인·등록으로 넘기지 않는다(새 공고와 같은 기준).
                    # 부적합이 아니므로 종결하지 않고 판단 보류로 둔다(원문·사유 그대로, HOLD_MAX_DAYS 뒤 만료 — 줄은 남김).
                    meta["status"], meta["reason"], meta["next_at"], hand = REVIEW_STATUS, NO_CONTACT_REASON, _after(REVIEW_RECHECK_DAYS), False
                if hand:
                    # 위치 확인·등록은 받는 곳이 다음 글을 받을 때 한다. 지정한 한 줄(only)은 맨 앞에 세운다.
                    meta["next_at"] = HANDED_FIRST if only else _now()
                    if recovering:
                        # 받는 곳은 unfound 줄을 지도에 새로 묻고(30일 기준), recovering 표시가 있으면 등록돼도 공개하지 않고 관리자 숨김으로 둔다.
                        meta["status"], meta["recovering"] = "unfound", True
                        meta["recovered_at"] = _now()
                        meta["recoveries"] = int(meta.get("recoveries") or 0) + 1
            except Exception:  # noqa: BLE001 — 판정 코드 오류: 하루 뒤로 미루고, 같은 줄이 RETRY_ERROR_LIMIT번 오류면 종결한다(줄은 남김 — 보관 내용은 지우지 않음)
                meta["reason"] = "retry_error"
                errors = int(meta.get("errors") or 0) + 1
                meta["errors"] = errors
                if errors >= RETRY_ERROR_LIMIT:
                    meta["status"], meta["reason"] = "rejected", "retry_error_limit"
                else:
                    meta["next_at"] = _after(1)
                stop = True
        counts[meta.get("status", "held")] = counts.get(meta.get("status", "held"), 0) + 1
        _note_history(meta, before)
        try:
            update = {"meta": meta}
            if new_payload is not None:
                update["payload"] = new_payload
            client.table("research_artifacts").update(update).eq("kind", HOLD_KIND).eq("name", row["name"]).execute()
        except Exception:  # noqa: BLE001
            pass
        if stop:
            break
    if any(counts.values()):
        print("  ⏸️  보류 공고 다시 판정(held = 받는 곳이 다음 글을 받을 때 위치 확인·등록): " + " · ".join(f"{k} {v}" for k, v in counts.items()))
    return counts


def retry_held_once(client) -> dict | None:
    """보류 공고 다시 확인을 수집 실행마다 한 번만(이미 했거나 선택 저장·보류함 다시 확인 실행이 막았으면 건너뜀).
    수집 입구(Facebook·TopCV 저장)가 새 공고가 없어도 부른다(Codex #619). 새 공고 등록은 받는 곳(api/intake) 한 곳이라 여기서 부르지 않는다(#1503 8단계에서 옛 등록 경로 삭제)."""
    global _HOLDS_RETRIED
    if _HOLDS_RETRIED:
        return None
    _HOLDS_RETRIED = True
    return retry_held(client)


def _call_gateway(client, job: dict, *, job_id: int | None = None, update_fields: list[str] | None = None) -> int:
    result = client.rpc("ingest_job", {"p": build_payload(job, job_id=job_id, update_fields=update_fields)}).execute()
    if not isinstance(result.data, int) or result.data <= 0:
        raise RuntimeError(f"ingest_job이 공고 번호를 돌려주지 않음: {result.data!r}")
    return result.data


def _archive_lost(client, job: dict, exc: BaseException, *, existing: bool = False) -> None:
    """등록 입구가 예외로 끝났는데 보류함에도 남지 않는 원본(DB가 job_ingest_raw까지 되돌림)을 crawl-source에 보관한다.
    보관까지 실패하면 SourceStoreError(규칙 코드 없음)로 바꿔 올린다 — 수집기가 그 글을 '처리 완료'로 표시하지 않아 다음 수집에서 다시 만난다."""
    code = rule_code(exc) or _reason_of(exc)
    try:
        archive_source(client, job, {"stage": "ingest", "outcome": "refresh_failed" if existing else ("rejected" if code else "error"),
                                     "reason": (code or f"{type(exc).__name__}: {exc}")[:300]})
    except SourceStoreError as store_exc:
        raise store_exc from exc


def ingest_job(client, job: dict, *, job_id: int | None = None, update_fields: list[str] | None = None) -> int:
    """이미 있는 공고를 입구로 고친다(다시 수집·보완 — job_id 또는 update_fields가 있어야 한다). 공고 번호를 돌려준다.
    새 공고는 이 포장이 처리하지 않는다 — 받는 곳(api/intake) 한 곳이 판정·보류·등록·공개까지 한다(#1503 8단계). 새 공고를 넘기면 SwitchedToIntake."""
    existing = job_id is not None or update_fields is not None or job.get("job_id") is not None or job.get("refresh")
    if not existing:
        raise SwitchedToIntake(f"{channel_for(job.get('source'))}: 새 공고는 받는 곳(api/intake)이 처리한다 — 이 포장은 기존 공고 고치기만")
    try:
        return _call_gateway(client, job, job_id=job_id, update_fields=update_fields)
    except Exception as exc:  # noqa: BLE001 — 실패하면 DB가 이번 원문 기록(job_ingest_raw)까지 되돌린다 → 원본만 보관하고 그대로 다시 올린다
        _archive_lost(client, job, exc, existing=True)
        raise
