"""Muaban·Chợ Tốt 목록·상세 파싱 → 공통 칸 정규화 → 등록 입구 job 변환 → 중복 키 (이슈 #1227).

순수 함수만 있다: 네트워크·DB·로그인 없음. 정기 실행·저장은 하지 않는다(수집 재개는 #1173 Draft 유지).
읽기 시험(muaban_probe.py·chotot_probe.py, 2026-11-27) 기록을 따른다:
  - Muaban: 목록·상세 모두 __NEXT_DATA__ 안의 공고 객체(id·title·address·body·contact).
  - Chợ Tốt: 공개 gateway JSON(list_id·subject·body·company_name·ward/area/region).
  - 두 곳 모두 전화번호는 로그인해야 보인다 → 연락처 칸(phone·contact)은 읽지 않는다. 가려진 번호를 추정해 채우지 않는다.
    연락처는 고용주가 본문에 직접 적은 휴대폰 번호(기존 extract_phones, 화면에 보이는 번호)만 쓴다.
    없으면 '연락처 없음' → 기존 규칙(CLAUDE.md 수집 소스 규칙 1)대로 비공개 보류함(review)으로 보낸다(route_job).
  - 회사 이름은 사이트 회사 칸만 쓴다. 없으면 비워 두고 `_company_from_text`로 서버의 회사 이름 읽기(companyReader 한 곳)에 맡긴다.
  - 급여는 읽지 않는다(salaryReader 한 곳) — 사이트 급여 글자는 원문 근거(source_text)에만 그대로 넣는다.
  - 주소는 사이트 주소 칸만 work_locations.raw_address로 넘긴다. 없으면 비워 두고 서버가 원문에서 읽는다(addressReader 한 곳).
"""
from __future__ import annotations

import html as htmllib
import json
import re

from job_criteria import has_contact
from job_quality import ascii_key, extract_phones, normalize_whitespace
from source_fields import source_fields

MUABAN = "muaban"
CHOTOT = "chotot"
ROUTE_INGEST = "ingest"
ROUTE_HOLD_REVIEW = "hold_review"
HOLD_NO_CONTACT = "no_contact"
HOLD_NO_SOURCE_ID = "no_source_id"

MUABAN_BASE = "https://muaban.net"
CHOTOT_BASE = "https://www.vieclamtot.com"


# ---------- 읽기(파싱) ----------

def next_data(html: str):
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html or "", re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except json.JSONDecodeError:
        return None


def _find_objects(o, match, out: list, depth: int = 0) -> None:
    if depth > 12 or o is None:
        return
    if isinstance(o, dict):
        if match(o):
            out.append(o)
            return
        for v in o.values():
            _find_objects(v, match, out, depth + 1)
    elif isinstance(o, list):
        for v in o:
            _find_objects(v, match, out, depth + 1)


def _is_muaban_ad(o: dict) -> bool:
    return "id" in o and ("title" in o or "subject" in o) and any(k in o for k in ("price", "address", "location", "url"))


def parse_muaban_detail(html: str, ad_id: str) -> dict | None:
    """상세 화면에서 주소 끝 -id 번호와 같은 공고 객체만 쓴다(추천·옆 공고를 이 공고로 오인하지 않음). 못 찾으면 None."""
    nd = next_data(html)
    ads: list[dict] = []
    if nd:
        _find_objects(nd, _is_muaban_ad, ads)
    return next((a for a in ads if str(a.get("id")) == str(ad_id)), None)


def parse_chotot_list(body: str) -> list[dict]:
    """공개 gateway 목록 JSON → ads. JSON이 아니거나 모양이 다르면 빈 목록."""
    try:
        ads = json.loads(body).get("ads")
    except (json.JSONDecodeError, AttributeError):
        return []
    return [a for a in (ads or []) if isinstance(a, dict) and a.get("list_id")]


def parse_chotot_detail(body: str) -> dict | None:
    try:
        d = json.loads(body)
    except json.JSONDecodeError:
        return None
    ad = d.get("ad") if isinstance(d, dict) else None
    ad = ad if isinstance(ad, dict) else d
    return ad if isinstance(ad, dict) and ad.get("list_id") else None


# ---------- 정규화(공통 칸) ----------

def strip_html(s: str) -> str:
    """HTML 글 → 줄 글(줄 나눔 태그는 줄바꿈, 그 밖 태그는 지움, 글자 참조는 풂, 빈 줄 뺌). 글자 내용은 바꾸지 않는다."""
    s = re.sub(r"(?i)<br\s*/?>|</p>|</li>|</div>", "\n", s or "")
    s = re.sub(r"<[^>]+>", " ", s)
    return "\n".join(" ".join(x.split()) for x in htmllib.unescape(s).split("\n") if x.strip())


def _param(ad: dict, label: str) -> str:
    """Muaban 상세 화면 '기본 정보' 칸(parameters: 이름표·값) — 화면에 보이는 사이트 구조 칸."""
    for p in ad.get("parameters") or []:
        if isinstance(p, dict) and normalize_whitespace(p.get("label")).lower() == label.lower():
            return normalize_whitespace(p.get("value"))
    return ""


MUABAN_EMPLOYMENT = {"FULL_TIME": "full_time", "PART_TIME": "part_time"}


def _text(*values: object) -> str:
    for v in values:
        s = normalize_whitespace(v)
        if s:
            return s
    return ""


def normalize_muaban(ad: dict) -> dict:
    """Muaban 공고 → 공통 칸. 사이트 구조 칸(#872 기존 39건 대조, 재추출 47470361730·47470570246에서 확인한 실제 칸):
    - 회사: 화면 '기본 정보'의 'Tên công ty'. 개인이 올린 글은 이 칸에 올린 사람 이름(contact_name과 같음)이 들어가므로 그때는 비워 두고
      서버의 회사 이름 읽기(companyReader)에 맡긴다. 예전에 읽던 company_name·shop_name 칸은 상세 자료에 없다.
    - 급여: price_display('14 - 18 triệu/tháng', 화면 글자). price는 숫자(최댓값)라 급여 글자가 아니다.
    - 고용형태: job_contract_type_name(FULL_TIME·PART_TIME, 화면 'Loại hình công việc') 한 종류일 때만.
    - 본문: HTML(<br />)이라 줄 글로 바꿈 — 태그가 공고 원문(description·source_text)에 들어가지 않게."""
    ad_id = str(ad.get("id") or "").strip()
    url = str(ad.get("url") or "")
    if url.startswith("/"):
        url = MUABAN_BASE + url
    company = _param(ad, "Tên công ty") or _text(ad.get("company_name"), ad.get("shop_name"))
    if company and ascii_key(company) == ascii_key(ad.get("contact_name")):
        company = ""
    rec = {
        "source": MUABAN,
        "source_id": ad_id,
        "source_url": url or None,
        "title": _text(ad.get("title"), ad.get("subject")),
        "company": company,
        "salary_text": _text(ad.get("price_display"), ad.get("price") if isinstance(ad.get("price"), str) else ""),
        "address": _text(ad.get("address"), ad.get("location") if isinstance(ad.get("location"), str) else ""),
        "body": strip_html(str(ad.get("body") or ad.get("description") or "")),
    }
    employment = MUABAN_EMPLOYMENT.get(str(ad.get("job_contract_type_name") or "").strip().upper())
    if employment:
        rec["employment_type"] = employment
    return rec


def normalize_chotot(ad: dict) -> dict:
    list_id = str(ad.get("list_id") or "").strip()
    parts = [ad.get("detail_address") or ad.get("address"), ad.get("ward_name"), ad.get("area_name"), ad.get("region_name")]
    return {
        "source": CHOTOT,
        "source_id": list_id,
        "source_url": f"{CHOTOT_BASE}/{list_id}.htm" if list_id else None,
        "title": _text(ad.get("subject")),
        # 회사 칸은 고용주가 자유롭게 적는 칸이라 둘째 줄부터 본문을 이어 적은 글이 있다('Dragonjet\n- Làm ngồi, …', 재추출 47470361730) — 첫 줄만 회사 칸
        "company": _text(*[x for x in str(ad.get("company_name") or "").split("\n") if x.strip()][:1]),
        "salary_text": _text(ad.get("salary_text"), ad.get("price_string")),
        "address": ", ".join(p for p in (_text(x) for x in parts) if p),
        "body": str(ad.get("body") or "").strip(),
    }


def body_contact(rec: dict) -> str:
    """고용주가 본문에 직접 적은 휴대폰 번호(첫 번째). 로그인 칸(phone·contact)은 읽지 않는다. 없으면 ''.
    수집 사이트 자체 번호(첫 화면 머리·바닥의 대표·상담 번호, rec['_site_contacts'] — vieclamnhamay_probe.site_contacts)는 업체 연락처가 아니라 뺀다
    (CLAUDE.md 원본 채용사이트 연결 금지 — 사이트 번호로 지원자를 보내지 않음). 이 값이 to_ingest_job의 employer_phone과 route_job 연락처 판정에 같이 쓰인다."""
    site = set(rec.get("_site_contacts") or ())
    phones = [p for p in extract_phones(rec.get("body") or "") if p not in site]
    return phones[0] if phones else ""


# ---------- 등록 입구 변환·중복 키 ----------

def dedup_key(rec: dict) -> tuple[str, str]:
    """같은 공고 판정 키 = (원문 식별자, 정규화 주소) 쌍(CLAUDE.md 「지점별 독립 공고」). 식별자만으로 같은 공고로 보지 않는다."""
    return (f"{rec.get('source')}:{rec.get('source_id')}", ascii_key(rec.get("address")))


def to_ingest_job(rec: dict) -> dict:
    """ingest_gateway.ingest_job에 넘길 job. DB 저장은 하지 않는다(호출하는 쪽이 정함)."""
    extras = [rec.get("company"), rec.get("salary_text"), rec.get("address")]
    job = {
        "title": rec["title"],
        "company": rec.get("company") or "",
        "description": rec.get("body") or "",
        "source": rec["source"],
        "source_id": rec["source_id"],
        "source_url": rec.get("source_url"),
        "origin": "crawler",
        "employer_phone": body_contact(rec) or None,
        **source_fields(rec["title"], rec.get("body"), extras),
    }
    if not rec.get("company"):
        job["_company_from_text"] = True
    if rec.get("address"):
        job["location"] = rec["address"]
        job["work_locations"] = [{"raw_address": rec["address"]}]
    # 사이트 구조 칸(공개 JobPosting 등)에서 읽은 값만 — 추정하지 않는다. 고용형태는 사이트 칸이 글 낱말보다 먼저(source_fields 규칙과 같음).
    if rec.get("employment_type"):
        job["employment_type"] = rec["employment_type"]
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(rec.get("application_deadline") or "")):
        job["application_deadline"] = rec["application_deadline"]  # 마감 지난 새 공고는 등록 입구가 보류(#973, ingest_gateway)
    return job


def route_job(rec: dict) -> tuple[str, str]:
    """('ingest', '') 또는 ('hold_review', 사유). 연락처 없음은 부적합이 아니라 공개 불가 사유 → 영구 제외하지 않고 보류함에 비공개 보존.
    제목·식별자가 없으면 같은 공고 판정이 안 되므로 등록하지 않고 보류한다."""
    if not rec.get("source_id") or not rec.get("title"):
        return ROUTE_HOLD_REVIEW, HOLD_NO_SOURCE_ID
    # 연락처 = 본문 휴대폰 또는 본문 이메일 — 다른 수집기(crawl_topcv·crawl_facebook)·DB 공개 게이트와 같은 기준(CLAUDE.md 수집 소스 규칙 1, Lee 2026-11-30).
    # 이메일만 있던 공고가 보류함으로 빠지던 판정 오류(#872 기존 39건 대조, Phú Thái Group 공고)를 같은 공통 함수로 맞춘다.
    if not has_contact({"employer_phone": body_contact(rec), "description": rec.get("body")}):  # to_ingest_job이 입구에 넘기는 연락처 칸과 같은 값
        return ROUTE_HOLD_REVIEW, HOLD_NO_CONTACT
    return ROUTE_INGEST, ""


def dedupe(records: list[dict]) -> list[dict]:
    """같은 (원문 식별자, 정규화 주소) 쌍은 첫 줄만. 같은 글의 다른 지점은 서로 다른 공고로 남긴다."""
    seen: set = set()
    out = []
    for r in records:
        k = dedup_key(r)
        if k not in seen:
            seen.add(k)
            out.append(r)
    return out
