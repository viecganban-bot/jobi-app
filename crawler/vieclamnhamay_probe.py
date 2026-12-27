"""
Việc Làm Nhà Máy(vieclamnhamay.vn) 현재 모집 공고 읽기 시험 — DB 저장 없음(Lee 2026-12-02 4번 수집원 실증, chotot_probe·muaban_probe 방식 그대로).

확인할 것: VPS(베트남 IP)에서 로그인 없이 현재 모집 중 공고 상세에 전화번호·Zalo가 가림 없이 보이는가.
대상: 보고된 4건(HYC 설비 직원·Johan CNC 작업자·Unilever 기계 조작원·SPANG 금형 작업자) + 박닌·박장 공고.
요청은 최대 10번(첫 화면 1 + 목록 최대 2 + 상세 최대 7), 사이 2~4초. 차단 문구가 보이면 바로 멈춘다(우회 금지).
출력은 요약만 — 번호는 끝 3자리만, 연락처 원문·로그인 정보 없음. 키 없음.
"""

import html as htmllib
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
BASE = "https://vieclamnhamay.vn"
TARGET_WORDS = ("hyc", "johan", "unilever", "spang")
REGION_WORDS = ("bac-ninh", "bac-giang", "bắc ninh", "bắc giang")
WARN = re.compile(r"tạm khóa|bị khóa|vượt quá giới hạn|quá nhiều lượt|captcha|just a moment|access denied|cloudflare", re.I)
from job_criteria import EMAIL_RE  # 이메일 연락처 기준은 공통 한 곳(DB 공개 게이트와 같은 모양)
from job_quality import _PHONE_RE as PHONE, extract_phones  # 전화 읽기는 공통 한 곳(job_quality.extract_phones와 같은 규칙) — 급여 범위(8.000.000-10.000.000)를 번호로 읽던 자체 규칙을 지움
MASKED = re.compile(r"(?<!\d)0\d{2,4}[\s.\-]?(?:[x*•]{2,}|\.{3,})", re.I)
DEADLINE = re.compile(r"(hạn nộp|hết hạn|ngày hết hạn|hạn chót)[^<\n]{0,40}", re.I)
MAX_REQUESTS = 10
_count = 0


def get(url: str) -> tuple[int, str]:
    global _count
    _count += 1
    if _count > MAX_REQUESTS:
        return -1, "request cap"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "vi-VN,vi;q=0.9"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:2000]
    except Exception as e:  # noqa: BLE001 — 시험: 원인만 출력
        return 0, f"{type(e).__name__}: {e}"


# 로봇 확인 화면은 사이트 메뉴(링크)를 그대로 둔 채 본문만 바꿔 앞의 '링크 있으면 정상' 판정을 지난다 — CareerLink가 연속 열람 뒤 200으로
# 'Xác nhận bạn không phải robot'만 보여 준 사례(#872 재추출 47470361730·47470570246). 이 문구는 위치와 링크에 상관없이 차단(그 곳은 멈춤, 우회 안 함).
ROBOT_CHECK = re.compile(r"xác nhận bạn không phải (?:là )?robot|i['’]?m not a robot|verify you are human", re.I)


def blocked(status: int, text: str) -> str:
    if status in (403, 429, 503):
        return str(status)
    r = ROBOT_CHECK.search(text or "")
    if r:
        return r.group(0)
    m = WARN.search(text[:5000])
    return m.group(0) if m and "<a " not in text[:20000] else ""


def visible_text(page: str) -> str:
    page = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", page)
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"(?s)<[^>]+>", " ", page)))


def links(page: str, base: str = BASE) -> list[str]:
    out = []
    host = urllib.parse.urlparse(base).netloc.removeprefix("www.")
    for href in re.findall(r"""href=["']([^"'#]+)["']""", page):
        u = urllib.parse.urljoin(base + "/", htmllib.unescape(href))
        if urllib.parse.urlparse(u).netloc.removeprefix("www.").endswith(host) and u not in out:
            out.append(u)
    return out


def tail3(p: str) -> str:
    d = re.sub(r"\D", "", p)
    return "…" + d[-3:]


def contact_summary(page: str) -> dict:
    text = visible_text(page)
    tel = sorted({tail3(t) for t in re.findall(r'href="tel:([^"]+)"', page)})
    zalo = len(re.findall(r'href="https?://(?:zalo\.me|chat\.zalo\.me)/[^"]+"', page))
    phones = sorted({tail3(p) for p in extract_phones(text)})  # 공통 추출(가린 번호 000000 제외)
    masked = len(MASKED.findall(text))
    dl = DEADLINE.search(text)
    title = re.search(r"(?is)<title>(.*?)</title>", page)
    return {"title": (htmllib.unescape(title.group(1)).strip() if title else "")[:90], "phones": phones, "tel_links": tel,
            "zalo_links": zalo, "masked": masked, "deadline": (dl.group(0)[:60] if dl else "표시 없음"),
            "login_hint": bool(re.search(r"đăng nhập để (xem|liên hệ)|xem số điện thoại", text, re.I))}


def pick_details(urls: list[str]) -> list[str]:
    def score(u: str) -> int:
        lu = u.lower()
        return (2 if any(w in lu for w in TARGET_WORDS) else 0) + (1 if any(w in lu for w in REGION_WORDS) else 0)
    detailish = [u for u in urls if re.search(r"/(viec-lam|tuyen-dung|job|tin)[^?]*[-/]\w*\d", u.lower())]
    return sorted(detailish, key=score, reverse=True)


def site_contacts(home: str) -> set[str]:
    """사이트 첫 화면에 이미 있는 연락처(머리·바닥의 대표·상담 번호와 이메일) = 업체 연락처가 아님. 번호는 공통 추출(extract_phones)과 같은 숫자 모양,
    이메일은 소문자. 표시(끝 3자리)만이 아니라 등록 판정(marketplace_parse.body_contact·sites_extract.html_record 연락 줄)도 이 값을 뺀다
    (#872 PR #1418 후속: 표시만 빼고 판정은 안 빼던 것)."""
    tel = [re.sub(r"^84(?=\d{9,10}$)", "0", re.sub(r"\D", "", htmllib.unescape(t))) for t in re.findall(r'href="tel:([^"]+)"', home)]  # +84 → 0(본문 번호와 같은 모양)
    text = visible_text(home)
    return set(extract_phones(text)) | {t for t in tel if t} | {e.lower() for e in EMAIL_RE.findall(text)}


def site_numbers(home: str) -> set[str]:
    """site_contacts 번호의 끝 3자리 표시(진단 출력용)."""
    return {tail3(p) for p in site_contacts(home) if "@" not in p}


def target_urls() -> list[str]:
    """PROBE_URLS(쉼표·공백 구분)에 준 이 사이트 상세 주소만 — 대표가 지정한 공고를 직접 확인할 때."""
    import os
    raw = re.split(r"[\s,]+", os.environ.get("PROBE_URLS", "").strip())
    return [u for u in raw if re.fullmatch(r"https://vieclamnhamay\.vn/viec-lam/[A-Za-z0-9\-]+", u)]


def main() -> int:
    status, home = get(BASE + "/")
    print(f"== 첫 화면 {BASE}/ → HTTP {status}, {len(home)}자")
    why = blocked(status, home)
    if why or status != 200:
        print(f"!! 접근 제한·실패({why or status}) — 우회하지 않고 멈춤")
        return 2
    site = site_numbers(home)
    print(f"== 사이트 대표 번호(첫 화면에 있는 번호, 업체 연락처에서 뺌): {sorted(site) or '없음'}")
    targets = target_urls()
    urls = links(home)
    for lst in [] if targets else [u for u in urls if any(w in u.lower() for w in ("bac-ninh", "bac-giang"))][:2]:
        time.sleep(random.uniform(2, 4))
        s, pg = get(lst)
        print(f"== 목록 {lst} → HTTP {s}")
        if blocked(s, pg):
            print("!! 목록 접근 제한 — 멈춤")
            return 2
        urls += [u for u in links(pg) if u not in urls]
    details = targets or pick_details(urls)
    print(f"== 상세 후보 {len(details)}개(대상 4건 이름·박닌·박장 우선)")
    checked = exposed = 0
    for u in details:
        if _count >= MAX_REQUESTS:
            break
        time.sleep(random.uniform(2, 4))
        s, pg = get(u)
        if blocked(s, pg):
            print(f"!! 상세 접근 제한({s}) — 멈춤")
            break
        if s != 200:
            print(f"   {u} → HTTP {s}")
            continue
        c = contact_summary(pg)
        checked += 1
        own_phones = sorted((set(c["phones"]) | set(c["tel_links"])) - site)
        open_contact = bool(own_phones or c["zalo_links"]) and not c["masked"]
        exposed += 1 if open_contact else 0
        print(f"   [{checked}] {c['title']} | {u}\n       마감 {c['deadline']} | 본문 번호 {len(c['phones'])}개 {c['phones']} | tel 링크 {c['tel_links']} | "
              f"Zalo 링크 {c['zalo_links']}개 | 가린 번호 {c['masked']}개 | 로그인 유도 {c['login_hint']} | 사이트 대표 번호 뺀 업체 번호 {own_phones} → {'업체 연락처 가림 없이 노출' if open_contact else '업체 연락처 없음/가림'}")
    print(f"== 요약: 상세 {checked}건 확인 | 업체 연락처(사이트 대표 번호 제외) 노출 {exposed}건 | 요청 {_count}회")
    return 0


if __name__ == "__main__":
    sys.exit(main())
