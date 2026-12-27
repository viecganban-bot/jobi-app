"""
수집원별 실제 공고 추출 시험 — 대표 지정 20개 목록(#872 댓글 7361941744) 번호 그대로(Lee 2026-12-03 "실제 크롤링 및 공고 추출 단계로 전환").
DB 저장·공개 없음. 로그인·키·우회 없음(403·로봇 확인이면 그 곳만 멈추고 다음 곳). 한 번 실행 상세 최대 20건(하루 수집 제한 20건과 같은 선).

추출 방법(곳마다, 기존 함수 재사용):
- HTML 공고 사이트(17 CareerLink·4 Việc Làm Nhà Máy·8 Timviec365·2 Vieclam.net·6 Hoteljob·18 Ybox):
  상세 페이지의 공개 구조 자료 schema.org JobPosting(JSON-LD) → 없으면 화면 글. 요청·차단 판정·링크·사이트 대표 번호는
  vieclamnhamay_probe·sites_probe 그대로.
- 3 Muaban·1 Chợ Tốt: 기존 marketplace_parse(목록·상세 파싱·normalize_*) 그대로. 로그인 칸(phone·contact)은 읽지 않는다.
- 12 CareerViet·16 Glints(스크립트로 그리는 화면): 브라우저로 공개 화면을 그린 뒤 같은 방식. 브라우저 도구가 없으면 그 곳만 '렌더링 도구 없음'.
공통 출력 = marketplace_parse 기록 모양(source·source_id·title·company·salary_text·address·body) → to_ingest_job·route_job(등록 입구 변환·보류 판정)
그대로 + 필수 9칸 중 원문에서 못 찾은 칸. 번호는 끝 3자리만 출력.
"""
import datetime
import html as htmllib
import json
import os
import random
import re
import sys
import time
import urllib.parse

import intake_send
import marketplace_parse as mp
import payload_save
import sites_probe as sp
import source_fields as sf
import vieclamnhamay_probe as v
from job_criteria import EMAIL_RE
from job_quality import DEADLINE_LABEL, MARK_CONTACT_BOX, ascii_key, extract_phones, guess_province_from_text

TOTAL_DETAILS = 20

HTML_SITES = {  # 번호: (이름, 첫 화면, 박닌·박장 목록(없으면 첫 화면에서 고름))
    17: ("CareerLink", "https://www.careerlink.vn", "https://www.careerlink.vn/tim-viec-lam-tai/bac-ninh/BN"),
    4: ("Việc Làm Nhà Máy", "https://vieclamnhamay.vn", "https://vieclamnhamay.vn/tim-viec-tai-bac-ninh-k20"),
    8: ("Timviec365", "https://timviec365.vn", ""),
    2: ("Vieclam.net", "https://vieclam.net", "https://vieclam.net/tuyen-dung-tai-bac-ninh"),  # 박닌 목록(대표 2026-12-07 박닌·박장 신규 공고 — Muaban 채용이 옮겨 간 곳)
    6: ("Hoteljob", "https://hoteljob.vn", "https://hoteljob.vn/tim-viec-tai-bac-giang-k19"),
    18: ("Ybox", "https://ybox.vn", ""),
}
RENDER_SITES = {  # 번호: (이름, 첫 화면, 박닌 목록, 상세 주소 모양)
    12: ("CareerViet", "https://careerviet.vn", "https://careerviet.vn/viec-lam/bac-ninh-l4-vi.html", r"/tim-viec-lam/[^/?#]+\.[0-9A-Fa-f]{6,}\.html"),
    16: ("Glints", "https://glints.com/vn", "https://glints.com/vn/opportunities/jobs/explore?country=VN&locationName=B%E1%BA%AFc+Ninh",
         r"/opportunities/jobs/[^/?#]+/[0-9a-f\-]{20,}"),
}
BUDGET = {17: 6, 4: 2, 8: 2, 2: 1, 6: 1, 18: 1, 3: 2, 1: 2, 12: 2, 16: 1}  # 합 20
DEFAULT_ORDER = (17, 4, 8, 2, 6, 18, 3, 1, 12, 16)

# 필수 칸 이름표가 원문에 있는지 — 있으면 '추출 누락'(우리 읽기 문제), 없으면 '원문 없음'(고용주가 안 적음)
LABELS = {
    "급여": r"lương|thu nhập|salary",
    "근무시간": r"thời gian làm việc|giờ làm|ca làm|giờ hành chính|\d{1,2}\s*h\d{0,2}\s*[-–đến]+\s*\d{1,2}\s*h|\d{1,2}:\d{2}",
    "고용형태": r"toàn thời gian|bán thời gian|full[\s-]?time|part[\s-]?time|thời vụ|chính thức",
    "모집마감": r"hạn nộp|hết hạn|hạn chót|deadline",
    "모집인원": r"số lượng|cần tuyển \d|tuyển \d+|\d+\s*(?:nam|nữ|người|bạn|vị trí)\b",
    "주소": r"địa chỉ|kcn|khu công nghiệp|cụm công nghiệp|phường|xã|đường|huyện",
    "연락처": r"liên hệ|zalo|hotline|sđt|điện thoại|số đt",
}
HOURS = re.compile(r"(?:thời gian làm việc|giờ làm việc|ca làm việc)\s*[:\-]?\s*([^\n]{3,80})", re.I)
QUANTITY = re.compile(r"(?:số lượng(?: tuyển)?|cần tuyển)\s*[:\-]?\s*(\d{1,4})", re.I)
DEADLINE = re.compile(rf"(?:{DEADLINE_LABEL})\s*[:\-]?\s*([^\n]{{3,40}})", re.I)  # 마감 이름표는 job_quality 한 곳
# 연락 줄 = 이름표가 붙은 연락 묶음만(정보·이름·담당자 칸, 'Liên hệ:' 또는 'Liên hệ' 바로 뒤 번호·Zalo). 맨 'Liên hệ' 낱말은 사이트 메뉴·바닥글
# ('Liên hệ Hỏi đáp Rao vặt…' Hoteljob·'Liên hệ Đăng bài' Ybox·'Liên Hệ VIỆC LÀM THEO VỊ TRÍ' CareerViet)이나 문장('sẽ liên hệ lại bạn' Việc Làm Nhà Máy)이라
# 본문에 붙이면 사이트 글이 공고 원문으로 들어간다(#872 기존 39건 대조, 재추출 47470361730·47470570246).
CONTACT_BLOCK = re.compile(r"(?:thông tin liên hệ|tên liên hệ|người liên hệ)\s*[:\-]?|liên hệ\s*:|liên hệ(?=\s*(?:qua\s+)?(?:sđt|sdt|zalo|hotline|điện thoại|\+?\d))", re.I)


strip_html = mp.strip_html  # HTML 글 → 줄 글(Muaban 본문과 같은 함수)


def job_posting(page: str) -> dict:
    """공개 구조 자료 schema.org JobPosting(JSON-LD). 없으면 {}."""
    for raw in re.findall(r'(?is)<script[^>]+application/ld\+json[^>]*>(.*?)</script>', page):
        try:
            data = json.loads(raw.strip())
        except json.JSONDecodeError:
            continue
        stack = [data]
        while stack:
            o = stack.pop()
            if isinstance(o, list):
                stack.extend(o)
            elif isinstance(o, dict):
                t = o.get("@type")
                if t == "JobPosting" or (isinstance(t, list) and "JobPosting" in t):
                    return o
                stack.extend(x for x in o.values() if isinstance(x, (dict, list)))
    return {}


ADMIN_WORD = re.compile(r"^(?:quan|huyen|phuong|xa|thi xa|thi tran|tp|thanh pho|tinh)\s+")


def _addr(jp: dict) -> str:
    """사이트 근무지 칸(JobLocation.address). 번지 칸(streetAddress) 뒤에 지역 칸(동·구 → 성)을 순서대로 붙이되 이미 있는 이름은 뺀다
    (행정 단위 낱말 Quận·Huyện·Phường… 차이만 있는 이름도 같은 이름 — '…Hoàng Mai, Hà Nội' 뒤 'Quận Hoàng Mai'·'Hà Nội'는 겹침, CareerViet·Vieclam.net).
    번지 칸에 이미 성 이름이 있으면 성 이름인 지역 칸만 붙이지 않는다 — 사이트 지역 칸의 다른 성이 섞이므로
    ('…Huyện Mê Linh, Thành phố Hà Nội' 뒤 'Bắc Ninh' Việc Làm Nhà Máy). 동·구 같은 다른 지역 칸은 그대로 붙인다('KCN Quế Võ, Bắc Ninh' 뒤 'Phương Liễu').
    (#872 기존 39건 대조) 줄바꿈은 한 칸 띄움으로. 값은 사이트 칸 글자 그대로 — 고치거나 추정하지 않는다."""
    def key(x: str) -> str:
        return ADMIN_WORD.sub("", ascii_key(x).strip())

    locs = jp.get("jobLocation") or []
    locs = locs if isinstance(locs, list) else [locs]
    out = []
    for loc in locs:
        a = (loc or {}).get("address") if isinstance(loc, dict) else None
        if isinstance(a, dict):
            street = mp.normalize_whitespace(a.get("streetAddress"))
            parts = [street] if street else []
            has_province = bool(street and guess_province_from_text(street))
            for k in ("addressLocality", "addressRegion"):
                val = mp.normalize_whitespace(a.get(k))
                if not val or (has_province and guess_province_from_text(val)):
                    continue
                if key(val) not in {key(x) for x in ", ".join(parts).split(",")}:  # 같은 칸 이름만 뺌('KCN Quế Võ' 뒤 'Quế Võ'는 둠)
                    parts.append(val)
            s = ", ".join(parts)
        else:
            s = mp.normalize_whitespace(a)
        if s and s not in out:
            out.append(s)
    return " | ".join(out)


def _salary(jp: dict) -> str:
    b = jp.get("baseSalary")
    if not isinstance(b, dict):
        return str(b or "").strip()
    val = b.get("value") if isinstance(b.get("value"), dict) else {"value": b.get("value")}
    lo, hi, one = val.get("minValue"), val.get("maxValue"), val.get("value")
    amount = f"{lo}-{hi}" if lo and hi else str(one or lo or hi or "")
    return " ".join(x for x in (amount, str(b.get("currency") or ""), str(val.get("unitText") or "")) if x and x != "None").strip()


def contact_text(text: str, site: set[str] | frozenset = frozenset()) -> str:
    """화면 글에서 연락 줄 묶음(‘Liên hệ’ 뒤 200자). 본문(description)에 연락처가 따로 빠진 사이트용 — 등록 입구가 본문 번호를 읽게.
    사이트 자체 연락처(site = vieclamnhamay_probe.site_contacts(첫 화면))만 든 묶음(머리·바닥 'Liên hệ: 사이트 번호')은 업체 연락처가 아니라 붙이지 않는다."""
    for m in CONTACT_BLOCK.finditer(text):
        block = text[m.start():m.start() + 200]
        own = {p for p in extract_phones(block)} | {e.lower() for e in EMAIL_RE.findall(block)}
        if not site or not own or own - set(site):
            return block
    return ""


_HOME_CONTACTS: dict[str, set[str]] = {}


def home_contacts(base: str, fetch) -> set[str]:
    """수집 사이트 첫 화면의 자체 연락처(site_contacts) — 정기 추출(run_html)·브라우저 추출·단건 payload·원문 대조가 같은 값으로 빼게 한 곳.
    실행 안에서 사이트마다 한 번만 연다. 첫 화면을 못 열면 빈 값(빼지 않음 — 막지 않고 판정은 공통 기준 그대로)."""
    if base not in _HOME_CONTACTS:
        try:
            st, home = fetch(base + "/")
        except Exception:  # noqa: BLE001 — 첫 화면 실패가 상세 읽기를 막지 않음
            st, home = 0, ""
        _HOME_CONTACTS[base] = v.site_contacts(home) if st == 200 and not v.blocked(st, home) else set()
    return _HOME_CONTACTS[base]


def html_record(num: int, name: str, url: str, page: str, site: set[str] | frozenset = frozenset()) -> dict | None:
    """공고 페이지 = 공개 구조 자료 JobPosting이 있는 페이지. 이 사이트들의 실제 공고는 모두 JobPosting을 싣고(#1358 실행: 17건 중 공고 14건 전부),
    없던 페이지는 회사 소개·기사(Việc Làm Nhà Máy 회사 페이지, Timviec365 회사 페이지, CareerViet 기사)였다 → 공고로 세지 않음(None)."""
    jp = job_posting(page)
    if not jp:
        return None
    text = v.visible_text(page)
    org = jp.get("hiringOrganization")
    company = htmllib.unescape(str((org.get("name") if isinstance(org, dict) else str(org or "")) or "")).strip()
    desc = strip_html(str(jp.get("description") or "")) or text[:4000]
    contact = contact_text(text, site)
    body = desc + ("\n" + contact if contact and contact not in desc else "")
    title = str(jp.get("title") or "") or v.contact_summary(page)["title"]
    return {
        "source": f"site{num}", "source_id": re.sub(r"\W+", "-", urllib.parse.urlparse(url).path).strip("-")[-60:], "source_url": url,
        "title": htmllib.unescape(title).strip(), "company": company,
        "salary_text": _salary(jp), "address": _addr(jp), "body": body,
        "employment_type": site_employment(jp.get("employmentType")), "application_deadline": site_date(jp.get("validThrough")),
        "_hours": str(jp.get("workHours") or "") or label_value(HOURS, desc, text),
        "_deadline": site_date(jp.get("validThrough")) or label_value(DEADLINE, desc, text),
        "_employment": str(jp.get("employmentType") or ""), "_quantity": label_value(QUANTITY, desc, text),
        "_jsonld": bool(jp), "_text": text, "_site_contacts": sorted(site),
    }


def label_value(rx: re.Pattern, desc: str, text: str) -> str:
    """이름표 뒤 값. 줄이 나뉜 본문(공개 구조 자료 설명)을 먼저 보고, 없을 때만 화면 글 — 화면 글은 줄 구분이 없어
    다음 소제목까지 붙어 나오므로(#1361 실행: '…Thứ Bảy TRÁCH NHIỆM CHÍNH: …') 글머리표·대문자 소제목 앞에서 자른다."""
    m = rx.search(desc or "")
    if m:
        return m.group(1).strip()
    m = rx.search(text or "")
    return re.split(r"\s+[*•|]\s|\s+[A-ZÀ-Ỹ]{2,}(?:\s+[A-ZÀ-Ỹ]{2,})+\s*:", m.group(1))[0].strip() if m else ""


def site_date(value) -> str:
    """사이트 구조 칸 마감일 → YYYY-MM-DD. ISO(2026-12-10…)는 그대로, 베트남 표기 일-월-연(15-12-2026·02/01/2027 — #872 실행 47058786103의
    Hoteljob·Việc Làm Nhà Máy)은 순서만 바꿈. 그 밖 모양·없는 날짜는 '' — 추정하지 않는다."""
    v = str(value or "").strip()
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", v) or re.fullmatch(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})", v)
    if not m:
        return ""
    y, mo, d = (m.group(1), m.group(2), m.group(3)) if len(m.group(1)) == 4 else (m.group(3), m.group(2), m.group(1))
    try:
        return datetime.date(int(y), int(mo), int(d)).isoformat()
    except ValueError:
        return ""


SITE_EMPLOYMENT = {"FULL_TIME": "full_time", "PART_TIME": "part_time"}


def site_employment(value) -> str | None:
    """사이트 구조 칸 employmentType이 한 종류(정규직·시간제)일 때만 DB 값으로. 여러 종류·그 밖(계약·인턴 등)은 None — 고르지 않는다."""
    vals = value if isinstance(value, list) else [value]
    kinds = {SITE_EMPLOYMENT.get(str(x or "").strip().strip('"\'').upper()) for x in vals if x}  # CareerViet은 값에 따옴표를 붙여 실음('"FULL_TIME"')
    return next(iter(kinds)) if len(kinds) == 1 and None not in kinds else None


def missing_kind(rec: dict, missing: list[str]) -> tuple[list[str], list[str]]:
    """못 찾은 칸을 '원문 없음'과 '추출 누락'으로 나눔(본문·연락 줄에 그 칸 이름표가 있으면 추출 누락)."""
    text = (rec.get("body") or "").lower()
    lost = [m for m in missing if re.search(LABELS[m], text, re.I)]
    return [m for m in missing if m not in lost], lost


def gateway_risk(rec: dict) -> list[str]:
    """받는 곳(api/intake — 새 공고 판정·등록 한 곳)에서 막힐 수 있는 사유 — 입구 판정 ingest는 연락처·식별자만 본 1차 판정이라 회사·위치는 여기서 표시."""
    out = []
    if not rec.get("company"):
        out.append("회사 이름 원문 읽기 필요(못 읽으면 no_company)")
    if not rec.get("address"):
        out.append("주소 없음 → 위치 확인 실패 시 보류(location-hold)")
    return out


def market_record(rec: dict) -> dict:
    text = rec.get("body") or ""
    rec.update({"_hours": HOURS.search(text).group(1) if HOURS.search(text) else "", "_deadline": "", "_employment": "",
                "_quantity": QUANTITY.search(text).group(1) if QUANTITY.search(text) else "", "_jsonld": False, "_text": text})
    return rec


def report(num: int, rec: dict, site: set[str]) -> tuple[str, bool]:
    """한 줄 요약 + 업체 연락처 여부. 연락처 = 본문·연락 줄의 번호에서 사이트 자체 연락처(site_contacts)를 뺀 것 — 등록 판정(body_contact)과 같은 값."""
    rec = {**rec, "_site_contacts": sorted(set(rec.get("_site_contacts") or ()) | set(site))}
    read_at = datetime.datetime.now(datetime.timezone.utc).isoformat()  # 원문을 읽어 낸 시각(받는 곳 응답 대기·다시 보내기와 무관)
    job = mp.to_ingest_job(rec)
    route, why = mp.route_job(rec)
    if HAND_OFF and intake_send.enabled(job.get("source")):
        # 받는 곳으로 전환한 수집원(#1503 7-2): 읽자마자 넘기고 옛 저장 준비 목록에는 넣지 않는다(한쪽만). 판정·보류·등록은 받는 곳이 한다. 못 보낸 글은 쌓아 두고 다음 실행에 다시.
        # 업종 분류(classifier)는 payload_save.prepare로 보내기 전에 붙인다 — 연락처·공고 정책·위치·공개 판정은 받는 곳과 DB가 한다.
        # 회사 칸이 비었으면 '원문에서 읽으라'는 표시(_company_from_text)는 그대로 넘긴다(prepare는 밑줄 칸을 뺀다) — 받는 곳의 AI 판독이 읽는다.
        ready = {**payload_save.prepare(job), **({"_company_from_text": True} if job.get("_company_from_text") else {})}
        began = time.monotonic()
        out = intake_send.send(ready, read_at=read_at)
        HANDED.append(out["kind"])
        HANDED_DETAIL.append((str(out.get("status") or out["kind"]), round(time.monotonic() - began)))  # 받는 곳 판정 종류·걸린 초(원문·번호 없음)
    else:
        COLLECTED.append({"route": route, "reason": why, "job": job})  # 여러 건 저장(PAYLOAD_OUT) — 등록 입구 값 그대로(원본 주소는 DB 중복 판정용)
    phones = sorted({v.tail3(p) for p in extract_phones(rec.get("body") or "") if p not in rec["_site_contacts"]})  # 공통 추출(가린 번호 000000 제외, 등록 판정과 같은 값)
    employment = job.get("employment_type") or ""  # 사이트 칸이 직종(예: 'Bếp')이면 고용형태가 아님 — 등록 입구에 넘어가는 값만 표시
    missing = [label for label, val in (("급여", rec.get("salary_text")), ("근무시간", rec["_hours"]), ("고용형태", employment),
                                        ("모집마감", rec["_deadline"]), ("모집인원", rec["_quantity"]), ("주소", rec.get("address")),
                                        ("연락처", phones)) if not val]
    absent, lost = missing_kind(rec, missing)
    risk = gateway_risk(rec) if route == mp.ROUTE_INGEST else []
    line = (f"   · [{num}] {rec['title'][:60]} | 회사 {rec.get('company')[:40] or '없음'} | 연락처 {phones or '없음'}"
            f"{' (' + job['contact_name'][:20] + ')' if job.get('contact_name') else ''} | 주소 {(rec.get('address') or '없음')[:60]}"
            f" | 급여 {(rec.get('salary_text') or '없음')[:30]} | 시간 {rec['_hours'][:30] or '없음'} | 형태 {employment or '없음'}"
            f" | 마감 {rec['_deadline'][:20] or '없음'} | 인원 {rec['_quantity'] or '없음'} | 구조자료 {'JSON-LD' if rec['_jsonld'] else '화면 글'}"
            f" | 입구 판정 {route}{'(' + why + ')' if why else ''}{' — 입구 뒤 확인: ' + '; '.join(risk) if risk else ''}"
            f" | 원문 없음 {absent or '-'} | 추출 누락 {lost or '-'}")
    return line, bool(phones)


def run_html(num: int, budget: int) -> list[tuple[str, bool]]:
    """상세는 budget번까지만 연다(공고 아님으로 뺀 페이지도 연 횟수에 셈 — 하루 상한은 실제로 연 상세 수 기준)."""
    global FETCHED
    name, base, lst = HTML_SITES[num]
    v._count, v.MAX_REQUESTS = 0, budget + 2
    s, home = v.get(base + "/")
    if v.blocked(s, home) or s != 200:
        raise RuntimeError(f"첫 화면 접근 제한·실패({v.blocked(s, home) or s})")
    site = _HOME_CONTACTS.setdefault(base, v.site_contacts(home))
    urls = v.links(home, base)
    if lst:
        time.sleep(random.uniform(2, 4))
        s2, pg = v.get(lst)
        if v.blocked(s2, pg):
            raise RuntimeError(f"목록 접근 제한({s2})")
        listed = v.links(pg, base)
        # 목록 화면에만 있는 공고(지역 목록 본문)를 먼저 — 첫 화면에도 있는 링크(머리·옆줄의 전국 추천 공고)는 뒤로(2026-12-07 실행 47763670553: Vieclam.net 박닌 목록인데 호찌민 공고 12건을 엶)
        urls = [u for u in listed if u not in urls] + [u for u in listed if u in urls] + [u for u in urls if u not in listed]
    det = detail_urls(sp.detail_links(urls))
    if num == 18:
        det = [u for u in det if "/tuyen-dung/" in u]
    return read_details(num, name, fresh(det)[:budget], site, lambda u: v.get(u))


def detail_urls(urls: list[str]) -> list[str]:
    """상세 주소에서 추적용 물음표 뒤(?utm…·traceInfo=…)와 # 뒤를 뗀다 — 이 사이트들의 공고 번호는 경로에 있어, 떼지 않으면 같은 공고가 열 때마다 다른
    주소가 되어 '이미 본 공고'(상태 파일)를 지나 다시 새 공고로 잡힌다(Glints 같은 공고가 실행 47109906414·47111570996에 두 번, #872 39건 대조)."""
    out = []
    for u in urls:
        p = urllib.parse.urlparse(u)
        clean = urllib.parse.urlunparse(p._replace(query="", fragment=""))
        if clean not in out:
            out.append(clean)
    return out


def read_details(num: int, name: str, det: list[str], site: set[str], fetch) -> list[tuple[str, bool]]:
    global FETCHED
    out, skipped, opened = [], [], []
    try:
        for u in det:
            time.sleep(random.uniform(2, 4))
            st, pg = fetch(u)
            FETCHED += 1
            if v.blocked(st, pg):
                out.append((f"   · [{num}] 상세 접근 제한({st}) — 멈춤", False))
                break
            if st != 200:
                continue  # 원문을 못 읽은 상세(HTTP 오류)는 '본 공고'로 기록하지 않는다 — 다음 실행에서 다시(Muaban·Chợ Tốt과 같은 기준)
            rec = html_record(num, name, u, pg, site)
            if rec:
                out.append(report(num, rec, site))  # 받는 곳으로 넘기거나(못 보내면 쌓아 둠) 저장 준비 목록에 넣은 뒤에만 '본 공고'로
            else:
                skipped.append(u)  # 공고 아님(회사·기사 페이지) — 읽은 페이지라 '본 공고'로 기록해 다시 열지 않는다(기존 제외 그대로)
            opened.append(u)
    finally:
        remember(opened)  # 원문을 실제로 읽은 상세만(차단·HTTP 오류·처리 중 오류가 난 공고는 다음 실행에서 다시)
    if skipped:
        out.append((f"   · [{num}] 공고 아님(JobPosting 없음 — 회사·기사 페이지) {len(skipped)}건 제외: "
                    + ", ".join(x.split('//', 1)[-1][:60] for x in skipped[:3]), False))
    return out


def run_muaban(budget: int) -> list[tuple[str, bool]]:
    init = session_init_script(os.environ.get("MUABAN_SESSION", ""))
    if init:  # 저장한 로그인 세션이 있으면 번호를 풀어 읽는다(없으면 아래 로그인 없는 읽기 그대로)
        return run_muaban_session(budget, init)
    import muaban_probe as mb
    s, page = mb.get(mb.LIST_URL)
    if mb.is_blocked(s, page):
        raise RuntimeError(f"목록 차단({s})")
    out, opened = [], []
    urls = fresh(mb.detail_links(page))[:budget]
    try:
        for url in urls:
            time.sleep(random.uniform(2, 4))
            s2, pg = mb.get(url)
            global FETCHED
            FETCHED += 1
            if mb.is_blocked(s2, pg):
                out.append(("   · [3] 상세 차단 — 멈춤", False))
                break
            if s2 != 200:
                continue  # 원문을 못 읽은 공고(HTTP 오류)는 '본 공고'로 기록하지 않는다 — 다음 실행에서 다시
            ad = mp.parse_muaban_detail(pg, mb.url_ad_id(url))
            if not ad:
                continue  # 공고 객체를 못 꺼낸 상세(읽기 실패)는 '본 공고'가 아니다 — 다음 실행에서 다시
            out.append(report(3, market_record(mp.normalize_muaban(ad)), set()))
            opened.append(url)  # 받는 곳으로 넘기거나 쌓아 둔 뒤에만
    finally:
        remember(opened)  # 공고를 꺼내 넘긴 것만 '본 공고'로(차단·HTTP 오류·읽기 실패·처리 중 오류는 다음 실행에서 다시)
    return out


def chotot_local(body: str) -> list[dict]:
    return [a for a in mp.parse_chotot_list(body) if re.search(r"Bắc Ninh|Bắc Giang", f"{a.get('region_name', '')} {a.get('area_name', '')}")]


def first_chotot_url() -> str:
    """번호 보기 진단용 박닌·박장 공고 1건 주소(목록 1번만 읽음)."""
    import chotot_probe as ct
    s, body = ct.get(f"{ct.GATEWAY}?limit=30&o=0&cg=13000&q={urllib.parse.quote(ct.CONTACT_QUERIES[0])}")
    ads = chotot_local(body) if s == 200 and not ct.WARN.search(body[:3000]) else []
    return f"{mp.CHOTOT_BASE}/{ads[0]['list_id']}.htm" if ads else ""


def run_chotot(budget: int) -> list[tuple[str, bool]]:
    import chotot_probe as ct
    out = []
    s, body = ct.get(f"{ct.GATEWAY}?limit=30&o=0&cg=13000&q={urllib.parse.quote(ct.CONTACT_QUERIES[0])}")
    if s == 403 or ct.WARN.search(body[:3000]):
        raise RuntimeError(f"gateway 차단({s})")
    local = chotot_local(body)
    keys = {f"{ct.GATEWAY}/{a['list_id']}": a for a in local}
    local = [keys[k] for k in fresh(list(keys))[:budget]]
    opened = []
    try:
        for a in local:
            time.sleep(random.uniform(2, 4))
            s2, b2 = ct.get(f"{ct.GATEWAY}/{a['list_id']}")
            global FETCHED
            FETCHED += 1
            if s2 != 200 or ct.WARN.search(b2[:3000]):
                continue  # 원문을 못 읽은 공고(차단·HTTP 오류)는 '본 공고'로 기록하지 않는다 — 다음 실행에서 다시
            ad = mp.parse_chotot_detail(b2)
            if not ad:
                continue  # 공고 객체를 못 꺼낸 상세(읽기 실패)는 '본 공고'가 아니다 — 다음 실행에서 다시
            out.append(report(1, market_record(mp.normalize_chotot(ad)), set()))
            opened.append(f"{ct.GATEWAY}/{a['list_id']}")  # 받는 곳으로 넘기거나 쌓아 둔 뒤에만
    finally:
        remember(opened)  # 공고를 꺼내 넘긴 것만 '본 공고'로
    return out


def installed_chromium() -> str:
    """실행기에 이미 받아 둔 크로미움 실행 파일(정기 수집이 받아 둔 것). 없으면 ''."""
    import glob
    import os
    found = sorted(glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium*/chrome-*/chrome*")), reverse=True)
    return next((f for f in found if os.path.isfile(f) and os.access(f, os.X_OK) and os.path.basename(f) in ("chrome", "headless_shell", "chrome-headless-shell")), "")


def launch_browser(p):
    """이 실행 환경의 playwright 판과 받아 둔 브라우저 판이 다를 때: 이미 받아 둔 크로미움을 그대로 씀(새로 받지 않음)."""
    try:
        return p.chromium.launch()
    except Exception:  # noqa: BLE001
        exe = installed_chromium()
        if not exe:
            raise
        return p.chromium.launch(executable_path=exe)


def run_render(num: int, budget: int) -> list[tuple[str, bool]]:
    """스크립트로 그리는 공개 화면을 브라우저로 그린 뒤 같은 방식으로 읽는다(로그인·우회 없음)."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise RuntimeError("렌더링 도구 없음(이 실행 환경에 playwright 미설치) — 추출 기술 문제")
    name, base, lst, pattern = RENDER_SITES[num]
    with sync_playwright() as p:
        b = launch_browser(p)
        try:
            pg = b.new_page(user_agent=v.UA, locale="vi-VN")

            def fetch(u: str) -> tuple[int, str]:
                r = pg.goto(u, wait_until="networkidle", timeout=45000)
                return (r.status if r else 0), pg.content()

            site = home_contacts(base, fetch)
            st, page = fetch(lst)
            if v.blocked(st, page) or st != 200:
                raise RuntimeError(f"목록 접근 제한·실패({v.blocked(st, page) or st})")
            det = detail_urls([u for u in v.links(page, base) if re.search(pattern, u)])
            if not det:
                return [(f"   · [{num}] 그린 목록 화면에서도 공고 링크 0 (화면 링크 {len(v.links(page, base))}개)", False)]
            return read_details(num, name, fresh(det)[:budget], site, fetch)
        finally:
            b.close()


NAMES = {**{k: x[0] for k, x in HTML_SITES.items()}, **{k: x[0] for k, x in RENDER_SITES.items()}, 3: "Muaban", 1: "Việc Làm Tốt (Chợ Tốt)"}


def selected(raw: str) -> list[int]:
    nums = [int(x) for x in re.findall(r"\d+", raw or "")]
    return [n for n in (nums or DEFAULT_ORDER) if n in BUDGET]


FETCHED = 0
COLLECTED: list[dict] = []
HAND_OFF = False  # 정기 운영 모드(seen)에서만 켠다 — 추출 시험·단건 payload·원문 대조 실행은 받는 곳으로 보내지 않는다
HANDED: list[str] = []  # 받는 곳으로 넘긴 글의 결과 종류(done·refused·retry)
HANDED_DETAIL: list[tuple[str, int]] = []  # (받는 곳 판정 종류, 걸린 초) — 전환 실증에서 건별 결과·3분 기준을 로그로 보게


def fresh(urls: list[str]) -> list[str]:
    """이미 본 공고(VPS 상태 파일 CRAWL_SEEN_FILE, 최근 14일 — vieclam24h 정기 수집과 같은 seen_state)는 상세를 다시 열지 않는다.
    상태 파일을 안 주면(읽기 시험) 그대로."""
    path = os.path.expanduser(os.environ.get("CRAWL_SEEN_FILE", ""))
    if not path:
        return urls
    import seen_state
    seen = seen_state.load_seen_hrefs(path)
    out = [u for u in urls if u not in seen]
    if len(out) < len(urls):
        print(f"   · 이미 본 공고 {len(urls) - len(out)}건 거름(최근 {seen_state.SEEN_DAYS}일 상태 파일)")
    return out


def remember(urls: list[str]) -> None:
    path = os.path.expanduser(os.environ.get("CRAWL_SEEN_FILE", ""))
    if path and urls:
        import seen_state
        seen_state.remember_seen_hrefs(path, urls)


def payload(url: str) -> int:
    """단건 등록 실증 준비(체크리스트 19): 지정한 공고 1건의 등록 입구 payload(to_ingest_job 결과)를 그대로 출력. 저장하지 않는다.
    알려진 HTML 수집원과 Muaban 주소를 받는다(상세 1건 — 하루 상한에 셈). Muaban은 정기 추출과 같은 세션 읽기(run_muaban_session, 번호 풀기)를 그 1건에만 쓴다
    (2026-12-10 Muaban 단일 수집원 시험: 목록 5건 중 1건만 저장하려면 그 공고 1건의 입구 값이 필요하다 — 저장 잡은 받은 결과 전부를 저장한다)."""
    host = urllib.parse.urlparse(url).netloc.removeprefix("www.")
    if host == "muaban.net":
        import muaban_probe as mb
        init = session_init_script(os.environ.get("MUABAN_SESSION", ""))
        if not init or not mb.url_ad_id(url):
            print(f"::error::{'Muaban 공고 주소(-id숫자)가 아님' if init else '저장한 세션 없음(번호를 못 풀어 연락처 없음)'}")
            return 1
        rows = run_muaban_session(1, init, [url])
        for line, _ in rows:
            print(line)
        if not COLLECTED:
            print("::error::Muaban 공고를 읽지 못함(차단·공고 아님)")
            return 1
        job, rec = COLLECTED[-1]["job"], {}
    else:
        num = next((n for n, (_, base, _l) in HTML_SITES.items() if urllib.parse.urlparse(base).netloc.removeprefix("www.") == host), None)
        if num is None:
            print(f"::error::알려진 수집원 주소가 아님: {host}")
            return 1
        site = home_contacts(HTML_SITES[num][1], v.get)
        st, pg = v.get(url)
        if v.blocked(st, pg) or st != 200:
            print(f"::error::상세 접근 실패·제한({v.blocked(st, pg) or st})")
            return 1
        rec = html_record(num, HTML_SITES[num][0], url, pg, site)
        if not rec:
            print("::error::공고 아님(JobPosting 없음)")
            return 1
        line, _ = report(num, rec, site)
        print(line)
        job = mp.to_ingest_job(rec)
    out = os.environ.get("PAYLOAD_OUT", "")
    if out:  # A안(Lee 2026-12-03): 등록 입구 값 1건을 실행 보관 결과로 — 저장은 GitHub 서버의 payload_save.py가(VPS에는 열쇠 없음)
        with open(out, "w", encoding="utf-8") as f:
            json.dump(job, f, ensure_ascii=False)  # source_url은 DB 중복 판정용으로만 남김(화면·공개 자료에 안 씀)
    shown = {k: val for k, val in job.items() if k not in ("source_url", "source_text", "description")}  # 원본 주소는 로그에도 찍지 않음(CLAUDE.md), 원문(번호 포함)은 보관 결과에만
    if shown.get("employer_phone"):
        shown["employer_phone"] = "…" + v.tail3(str(shown["employer_phone"]))  # 번호는 끝 3자리만(공개 저장소 로그)
    print("== payload(등록 입구에 넘길 값, 여기서는 저장 안 함)")
    print(json.dumps({**shown, **{k: rec[k] for k in ("_hours", "_deadline", "_quantity") if k in rec}}, ensure_ascii=False, indent=1))
    return 0


AUDIT_MAX = TOTAL_DETAILS  # 한 실행 상세 최대 20건(하루 상한과 같은 선)


def audit_one(url: str, render_fetch=None) -> dict:
    """원문 대조(#872 기존 39건, Lee 2026-12-05): 지정한 기존 공고 1건을 다시 읽어 원문(화면 글)·사이트 구조 자료·추출값을 그대로 남긴다.
    새 공고 찾기·상태 파일 기록·저장 없음. 읽기 방법은 정기 추출과 같은 함수(html_record·marketplace_parse)."""
    host = urllib.parse.urlparse(url).netloc.removeprefix("www.")
    num = next((n for n, x in {**HTML_SITES, **RENDER_SITES}.items() if urllib.parse.urlparse(x[1]).netloc.removeprefix("www.") == host), None)
    out: dict = {"url": url, "site": num}
    if host == "muaban.net":
        import muaban_probe as mb
        st, pg = mb.get(url)
        ad = mp.parse_muaban_detail(pg, mb.url_ad_id(url)) if st == 200 and not mb.is_blocked(st, pg) else None
        rec = market_record(mp.normalize_muaban(ad)) if ad else None
        out.update(status=st, raw=ad, text=v.visible_text(pg)[:20000] if st == 200 else "")
    elif host == "vieclamtot.com":
        import chotot_probe as ct
        list_id = re.sub(r"\D", "", url.rsplit("/", 1)[-1])
        st, body = ct.get(f"{ct.GATEWAY}/{list_id}")
        ad = mp.parse_chotot_detail(body) if st == 200 else None
        rec = market_record(mp.normalize_chotot(ad)) if ad else None
        out.update(status=st, raw=ad)
    elif num in RENDER_SITES or num in HTML_SITES:
        st, pg = (render_fetch or (lambda u: v.get(u)))(url) if num in RENDER_SITES else v.get(url)
        out.update(status=st, blocked=v.blocked(st, pg), raw=job_posting(pg) if st == 200 else {}, text=v.visible_text(pg)[:20000] if st == 200 else "")
        base = {**HTML_SITES, **RENDER_SITES}[num][1]
        site = home_contacts(base, render_fetch or (lambda u: v.get(u))) if num in RENDER_SITES else home_contacts(base, v.get)
        rec = html_record(num, NAMES[num], url, pg, site) if st == 200 and not v.blocked(st, pg) else None
    else:
        return {**out, "error": "알려진 수집원 주소가 아님"}
    if rec:
        out["record"] = {k: val for k, val in rec.items() if k != "_text"}
        out["job"] = mp.to_ingest_job(rec)
        out["route"] = list(mp.route_job(rec))
    return out


def audit(urls: list[str]) -> int:
    urls = urls[:AUDIT_MAX]
    v._count, v.MAX_REQUESTS = 0, AUDIT_MAX + 2 + len(HTML_SITES) + len(RENDER_SITES)  # 사이트마다 첫 화면 1번(자체 연락처 빼기, home_contacts)
    rows, render = [], [u for u in urls if urllib.parse.urlparse(u).netloc.removeprefix("www.") in {"careerviet.vn", "glints.com"}]
    fetch = None
    if render:
        from playwright.sync_api import sync_playwright
        p = sync_playwright().start()
        try:
            b = p.chromium.launch()
        except Exception:  # noqa: BLE001 — run_render과 같이 받아 둔 크로미움 사용
            b = p.chromium.launch(executable_path=installed_chromium())
        page = b.new_page(user_agent=v.UA, locale="vi-VN")

        def fetch(u: str) -> tuple[int, str]:
            r = page.goto(u, wait_until="networkidle", timeout=45000)
            return (r.status if r else 0), page.content()
    try:
        stopped: set[str] = set()  # 차단(403·429·로봇 확인)된 사이트는 남은 주소를 읽지 않는다(read_details와 같이 멈춤, 우회 안 함)
        for u in urls:
            host = urllib.parse.urlparse(u).netloc.removeprefix("www.")
            if host in stopped:
                rows.append({"url": u, "error": "같은 사이트 차단으로 읽지 않음"})
                continue
            time.sleep(random.uniform(2, 4))
            try:
                row = audit_one(u, fetch)
                if row.get("blocked"):
                    stopped.add(host)
            except Exception as exc:  # noqa: BLE001 — 한 건 실패가 나머지를 막지 않음
                row = {"url": u, "error": str(exc)[:200]}
            rows.append(row)
            print(f"   · [{row.get('site') or '-'}] 상태 {row.get('status')} | 추출 {'있음' if row.get('record') else '없음'} | {(row.get('record') or {}).get('title', row.get('error', ''))[:60]}")
    finally:
        if render:
            b.close()
            p.stop()
    out = os.environ.get("PAYLOAD_OUT", "")
    if out:  # 원문 대조 자료(공고 모양이 아니라 원본 보관 대상이 아님)
        with open(out, "w", encoding="utf-8") as f:
            json.dump({"audit": rows}, f, ensure_ascii=False)
    print(f"== 원문 대조 재추출 {len(rows)}건(추출 {sum(1 for r in rows if r.get('record'))}) — 저장·상태 기록 없음")
    return 0


SITES_SHARE = 10  # 정기 운영 때 새 수집원 묶음의 하루 몫(전체 20건 중) — vieclam24h가 나머지. 대표 결정으로 바꿈(#1173)

REVEAL_BUTTON = re.compile(r"hiện số|hiện sđt|bấm để hiện", re.I)


def session_init_script(secret: str) -> str:
    """대표(Lee)가 자기 브라우저에서 로그인해 저장한 세션(MUABAN_SESSION = {"tokens": 글자, "token": 글자} JSON)을 페이지 스크립트가 돌기 전에
    localStorage에 넣는 스크립트. 로그인·캡차는 사람이 한 것이고 코드는 그 세션을 읽기만 한다. 값은 출력하지 않는다. 형식이 틀리면 ''."""
    try:
        d = json.loads(secret)
    except (TypeError, ValueError):
        return ""
    items = {k: d[k] for k in ("tokens", "token") if isinstance(d, dict) and isinstance(d.get(k), str) and d[k]}
    if not items:
        return ""
    return "".join(f"try{{localStorage.setItem({json.dumps(k)},{json.dumps(v)})}}catch(e){{}};" for k, v in items.items())


MASKED_PHONE = re.compile(r"0\d[\d. ]*\*{2,}")


def new_numbers(before: str, after: str) -> list[str]:
    """연락 칸 글에서 버튼을 누른 뒤 새로 나타난 번호(누르기 전에 있던 번호·같은 번호 반복은 뺌). 번호 읽기는 공통 extract_phones 한 곳
    (10자리 휴대폰·11자리 유선, 띄어쓰기·점 무시 — 예전 자체 정규식은 띄어쓰기 없는 10자리 휴대폰을 놓쳤다)."""
    old = set(extract_phones(before))
    out: list[str] = []
    for p in extract_phones(after):
        if p not in old and p not in out:
            out.append(p)
    return out


def reveal_on_page(pg) -> list[str]:
    """열려 있는 Muaban 상세에서 사이트의 '번호 보기' 버튼을 사람처럼 1번 눌러, 그 버튼이 든 연락 칸(MARK_CONTACT_BOX — vieclam24h 번호 보기와 같은 칸 찾기)에
    새로 나타난 번호를 돌려준다. 화면 다른 곳(사이트 대표번호·옆 공고·광고)의 번호는 보지 않는다. 연락 칸을 못 읽으면 빈 목록(번호를 고르지 않음)."""
    btn = pg.get_by_role("button", name=REVEAL_BUTTON)
    if not btn.count():
        return []
    btn.first.evaluate(MARK_CONTACT_BOX)
    box = pg.locator("[data-jobi-contact]").first
    before = box.inner_text(timeout=3000)
    try:
        btn.first.click(timeout=10000)
    except Exception as exc:  # noqa: BLE001 — 안내 창(Chợ Tốt 'Ứng tuyển ngay!')이 덮어 마우스가 안 닿으면 같은 버튼을 키보드로 누른다
        if type(exc).__name__ != "TimeoutError":
            raise
        btn.first.focus()
        pg.keyboard.press("Enter")
    pg.wait_for_timeout(3000)
    if not box.count():  # 칸이 새로 그려져 사라짐: 어느 번호인지 모르면 고르지 않는다
        return []
    return new_numbers(before, box.inner_text(timeout=3000))


def fill_revealed(body: str, phone: str) -> str:
    """본문에서 가려진 번호('084 881 ****')를 풀린 번호로 바꾼다 — 화면이 번호를 푼 뒤 보여 주는 글과 같다. 가려진 번호가 없으면 본문은 그대로."""
    return MASKED_PHONE.sub(phone, body or "", count=1)


def apply_revealed(body: str, phone: str) -> str:
    """풀린 번호를 본문에 반영: 가려진 번호가 본문에 있으면 그 자리에 넣고(fill_revealed), 없으면 — Muaban 상세 본문(description)은 번호 칸이 따로라 가려진 번호가 안 들어 있다
    (실행 48009778104에서 확인) — 화면의 연락 칸처럼 '연락처' 줄로 덧붙인다. 기존 등록 판정(body_contact)이 그대로 읽는다."""
    filled = fill_revealed(body, phone)
    if filled != (body or "") or not phone:
        return filled
    return f"{(body or '').rstrip()}\nLiên hệ: {phone}"


def run_muaban_session(budget: int, init: str, urls: list[str] | None = None) -> list[tuple[str, bool]]:
    """대표가 자기 브라우저에서 로그인해 저장한 세션(MUABAN_SESSION)이 있을 때의 Muaban 수집: 목록은 기존대로 읽고, 상세는 브라우저로 열어 번호를 풀어 본문에 반영한 뒤
    기존 파싱·정규화·판정(report)을 그대로 쓴다. 번호가 안 풀리면 본문 그대로(연락처 없음 → 기존 보류 규칙). urls를 주면 목록 대신 그 상세만(단건 payload)."""
    import muaban_probe as mb
    from playwright.sync_api import sync_playwright
    if urls is None:
        s, page = mb.get(mb.LIST_URL)
        if mb.is_blocked(s, page):
            raise RuntimeError(f"목록 차단({s})")
        urls = fresh(mb.detail_links(page))
    urls = urls[:budget]
    out, opened = [], []
    global FETCHED
    with sync_playwright() as p:
        b = launch_browser(p)
        try:
            ctx = b.new_context(user_agent=v.UA, locale="vi-VN")
            ctx.add_init_script(init)
            pg = ctx.new_page()
            for url in urls:
                time.sleep(random.uniform(2, 4))
                r = pg.goto(url, wait_until="domcontentloaded", timeout=45000)  # 광고 요청 때문에 networkidle은 시간 초과
                pg.wait_for_timeout(5000)
                FETCHED += 1
                html = pg.content()
                if (r.status if r else 0) != 200 or mb.is_blocked(r.status if r else 0, html):
                    out.append(("   · [3] 상세 차단 — 멈춤", False))
                    break
                ad = mp.parse_muaban_detail(html, mb.url_ad_id(url))
                if not ad:
                    continue  # 공고 객체를 못 꺼낸 상세(읽기 실패)는 '본 공고'가 아니다 — 다음 실행에서 다시
                phones = reveal_on_page(pg)
                if len(phones) == 1:  # 연락 칸에 새 번호가 둘 이상이면 아무거나 고르지 않는다(가려진 번호 그대로 → 기존 연락처 없음 규칙)
                    ad["body"] = apply_revealed(str(ad.get("body") or ad.get("description") or ""), phones[0])
                out.append(report(3, market_record(mp.normalize_muaban(ad)), set()))
                opened.append(url)  # 공고를 꺼내 넘긴(못 보내면 쌓아 둔) 것만 '본 공고'로(차단·HTTP 오류·읽기 실패·처리 중 오류는 다음 실행에서 다시)
        finally:
            b.close()
            remember(opened)
    return out


def layer_text(pg) -> str:
    """화면 위에 떠 있는 창(공지·로그인 요구)의 글 — 번호는 가린다. 없으면 ''."""
    box = pg.locator("#layers, .aw-root, [role=dialog]")
    text = " / ".join(" ".join(box.nth(i).inner_text(timeout=3000).split()) for i in range(min(box.count(), 4)))
    return re.sub(r"\d(?=[\d. ]*\d{3})", "#", text)[:1500]


def reveal_probe(url: str) -> int:
    """Muaban 연락처 자동 확보 가능 여부 1건 진단(저장 없음): 저장해 둔 세션으로 공고 상세를 브라우저로 열어 사이트의 '번호 보기' 버튼을 사람처럼 1번 누르고,
    번호가 풀리는지(끝 3자리만)·그 요청 결과 상태를 출력한다. 요청 형식(암호화 칸 등)은 사이트 화면 스크립트가 만든다 — 직접 만들지 않는다."""
    if url == "chotot":
        url = first_chotot_url()
    host = urllib.parse.urlparse(url).netloc.removeprefix("www.")
    if host not in ("muaban.net", "vieclamtot.com"):
        print("::error::muaban.net·vieclamtot.com 공고 주소만(또는 chotot — 목록 첫 공고)")
        return 1
    init = session_init_script(os.environ.get("MUABAN_SESSION", "")) if host == "muaban.net" else ""  # Muaban 세션은 다른 사이트에 넣지 않는다
    print(f"== 세션 값: {'있음' if init else '없음(비로그인으로 시험)'}")
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("::error::playwright 없음")
        return 1
    seen: list[str] = []
    with sync_playwright() as p:
        b = launch_browser(p)
        try:
            ctx = b.new_context(user_agent=v.UA, locale="vi-VN")
            if init:
                ctx.add_init_script(init)
            pg = ctx.new_page()
            pg.on("response", lambda r: seen.append(f"{r.request.method} {urllib.parse.urlsplit(r.url).path} {r.status}")
                  if re.search(r"/phone\b|contact-views|check-recruiter", r.url) else None)
            r = pg.goto(url, wait_until="domcontentloaded", timeout=45000)  # 광고 요청이 끝나지 않아 networkidle은 45초 시간 초과(실행 48004725037)
            pg.wait_for_timeout(5000)
            print(f"== 상세 상태 {r.status if r else 0}")
            blocked = v.blocked(r.status if r else 0, pg.content())
            if blocked:  # 로봇 확인·차단이면 누르지 않고 멈춘다(우회 안 함)
                print("== 판정: 차단됨(" + str(blocked) + ")")
                return 0
            print("== 번호 보기: 버튼", pg.get_by_role("button", name=REVEAL_BUTTON).count(), "· 글자", pg.get_by_text(REVEAL_BUTTON).count())
            print("== 떠 있는 창(누르기 전):", layer_text(pg) or "없음")
            pg.keyboard.press("Escape")  # 공지는 닫기만 한다 — 동의·수락 단추는 누르지 않는다
            pg.wait_for_timeout(1500)
            try:
                shown = reveal_on_page(pg)
            except Exception as exc:  # noqa: BLE001 — 진단: 못 누른 것도 결과다
                shown = []
                print("== 누르기 실패:", type(exc).__name__)
            print("== 누른 뒤 주소:", urllib.parse.urlsplit(pg.url).netloc + urllib.parse.urlsplit(pg.url).path)
            print("== 떠 있는 창(누른 뒤):", layer_text(pg) or "없음")
            print("== 클릭 후 새로 나타난 번호(끝 3자리):", ["…" + re.sub(r"\D", "", x)[-3:] for x in shown][:3] or "없음")
            print("== 번호 요청:", seen[:6] or "없음")
            blocked = v.blocked(r.status if r else 0, pg.content())
            print("== 판정:", "차단됨(" + str(blocked) + ")" if blocked else ("번호 풀림" if shown else "번호 안 풀림"))
        finally:
            b.close()
    return 0


def recover_undelivered() -> None:
    """정기 운영 모드 첫머리(새 글을 읽기 전 — 새 글이 0건인 실행도): ① 지난 실행에서 받는 곳으로 못 보낸 글 다시 보내기(intake_send.resend)
    ② 받는 곳의 보류함 다시 확인(intake_send.retry_held, 최대 5번). 둘 다 받기 전용 열쇠가 있을 때만이며 수집원 사이트 요청이 아니다.
    기록에는 건수·처리 결과 종류만(원문·번호 없음). 이 실행(VPS)은 DB 열쇠가 없어 Python 판단 보류 다시 판정은 하지 않는다."""
    if not intake_send.has_key():
        return
    again = intake_send.resend()
    if again["sent"] or again["refused"] or again["left"]:
        print(f"== 받는 곳 다시 보내기: 보냄 {again['sent']} · 받지 않음 {again['refused']} · 남음 {again['left']}")
    held = intake_send.retry_held()
    if held is not None and (held[0] or held[1]):
        print(f"== 받는 곳 보류함 다시 확인 {len(held[0])}건: {', '.join(held[0]) or '없음'}" + (f" — 멈춤({held[1]})" if held[1] else ""))


def main(raw: str = "") -> int:
    if raw.strip().startswith("reveal"):
        return reveal_probe(raw.strip()[6:].strip())
    if raw.strip().startswith("payload"):
        return payload(raw.strip()[7:].strip())
    if raw.strip().startswith("audit"):  # 기존 공고 원문 대조(지정 주소만, 쉼표·공백 구분)
        return audit([u for u in re.split(r"[\s,]+", raw.strip()[5:]) if u.startswith("http")])
    limit = TOTAL_DETAILS
    if raw.strip().startswith("seen"):  # 정기 운영 모드: 이미 본 공고 거르기 + 수집원 전체 합산 하루 상한(상태 파일)
        import seen_state
        os.environ.setdefault("CRAWL_SEEN_FILE", f"{seen_state.STATE_DIR}/sites/seen_hrefs.tsv")
        global HAND_OFF
        HAND_OFF = True
        recover_undelivered()
        raw = raw.strip()[4:]
        m = re.search(r"share=(\d+)", raw)  # 몫을 그 실행만 바꿈(시험용, 전체 상한 20은 그대로)
        share = int(m.group(1)) if m else SITES_SHARE
        raw = re.sub(r"share=\d+", "", raw)
        limit = min(TOTAL_DETAILS, seen_state.daily_allowance("sites", share))  # 하루 상한 해제 중(시험 기간)에도 실행당 20건
        print(f"== 하루 상한 {'적용' if seen_state.CAP_ENABLED else '해제(시험 기간)'} · 오늘 연 상세: 전체 {seen_state.opened_today()}/{seen_state.DAILY_CAP} · 새 수집원 {seen_state.opened_today(only='sites')}/{share} → 이번 실행 최대 {limit}건")
    m = re.search(r"budget=(\d+)", raw)  # 한 수집원만 돌릴 때 그 수집원 상세 상한을 그 실행만 바꿈(전체 상한 20 그대로) — 연락처 있는 공고를 찾을 만큼 열기
    raw = re.sub(r"budget=\d+", "", raw)
    order = selected(raw)
    if m and len(order) == 1:
        BUDGET[order[0]] = min(int(m.group(1)), limit)
    if os.environ.get("CRAWL_SEEN_FILE") and len(order) > 1:  # 정기 운영: 날마다 시작 수집원을 돌려 앞 수집원이 몫을 독점하지 않게
        k = datetime.date.today().toordinal() % len(order)
        order = order[k:] + order[:k]
    for num in order:
        budget = min(BUDGET[num], limit - FETCHED)
        if budget <= 0:
            print(f"== {num}. {NAMES[num]} | 건너뜀: 상세 상한 {limit}건 도달")
            continue
        try:
            if num in HTML_SITES:
                rows = run_html(num, budget)
            elif num in RENDER_SITES:
                rows = run_render(num, budget)
            else:
                rows = run_muaban(budget) if num == 3 else run_chotot(budget)
            got = sum(1 for line, _ in rows if " | 회사 " in line)
            print(f"== {num}. {NAMES[num]} | 추출 공고 {got}건 | 업체 연락처 있음 {sum(1 for _, c in rows if c)}건 | 이번 실행 연 상세 누계 {FETCHED}/{limit}")
            for line, _ in rows:
                print(line)
        except Exception as exc:  # noqa: BLE001 — 한 곳이 실패해도 다음 곳 계속
            print(f"== {num}. {NAMES[num]} | 멈춤: {str(exc)[:160] or type(exc).__name__}")
        time.sleep(random.uniform(2, 4))
    if HANDED:
        print(f"== 받는 곳으로 넘김 {len(HANDED)}건(처리 끝 {HANDED.count('done')} · 받지 않음 {HANDED.count('refused')} · 못 보내 쌓아 둠 {HANDED.count('retry')})")
        print("   · 건별(판정/걸린 초): " + ", ".join(f"{status}/{sec}s" for status, sec in HANDED_DETAIL))
    out = os.environ.get("PAYLOAD_OUT", "")
    if out and COLLECTED:  # 여러 건 저장 준비(A안 save 잡이 받음): 등록 입구 값 + 1차 판정(ingest / hold_review 사유)
        with open(out, "w", encoding="utf-8") as f:
            json.dump({"items": COLLECTED}, f, ensure_ascii=False)
        print(f"== 저장 준비 {len(COLLECTED)}건(등록 {sum(1 for c in COLLECTED if c['route'] == mp.ROUTE_INGEST)}·보류 {sum(1 for c in COLLECTED if c['route'] != mp.ROUTE_INGEST)}) — 저장은 대표 승인 실행(save_run_id)")
    return 0


if __name__ == "__main__":
    sys.exit(main(" ".join(sys.argv[1:])))
