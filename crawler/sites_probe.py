"""
수집원 후보 읽기 점검 — 대표 지정 20개 목록(#872 댓글 7361941744) 중 전용 시험이 없는 곳. DB 저장 없음(Lee 2026-12-03).
기본은 8·10·14·16·17·18·19·20번, PROBE_URLS에 번호를 쉼표로 주면 그 번호만(예: "2,6,7,11,12,15") — 워크플로 입력 칸을 새로 만들지 않고 기존 urls 칸을 씀.
PROBE_URLS가 "extract"로 시작하면 실제 공고 추출 시험(sites_extract.py)을 돈다(예: "extract" = 기본 10곳, "extract 17,4").
Việc Làm Nhà Máy 시험(vieclamnhamay_probe, #1345·#1348)과 같은 방식·같은 판정 함수를 그대로 쓴다: 로그인·키 없음, 곳마다 요청 최대 6번(첫 화면 1 +
박닌·박장 목록 1 + 상세 4), 2~4초 간격, 차단 문구·403·429면 그 곳만 멈추고 다음 곳으로. 출력은 요약만(번호 끝 3자리, 사이트 첫 화면 번호=대표 번호로 제외).
"""
import os
import random
import re
import sys
import time

import vieclamnhamay_probe as v

SITES = [  # (번호, 이름, 첫 화면) — #872 원본 번호·이름 그대로
    (2, "Vieclam.net", "https://vieclam.net"),
    (6, "Hoteljob", "https://hoteljob.vn"),
    (7, "123job", "https://123job.vn"),
    (8, "Timviec365", "https://timviec365.vn"),
    (10, "JobsGO", "https://jobsgo.vn"),
    (11, "TopCV", "https://www.topcv.vn"),
    (12, "CareerViet", "https://careerviet.vn"),
    (14, "JobStreet", "https://www.jobstreet.vn"),
    (15, "Indeed Vietnam", "https://vn.indeed.com"),
    (16, "Glints", "https://glints.com/vn"),
    (17, "CareerLink", "https://www.careerlink.vn"),
    (18, "Ybox", "https://ybox.vn"),
    (19, "TopDev", "https://topdev.vn"),
    (20, "ITviec", "https://itviec.com"),
    # 업체 공식 사이트(대표 2026-12-27 "업체의 메인 홈페이지 들어가서 보는 게 제일 좋아") — 주소는 후보, 안 열리면 결과에 그대로 남는다
    (31, "Ban quản lý KCN Bắc Ninh", "https://izabacninh.gov.vn"),
    (32, "Amkor", "https://amkor.com"),
    (33, "Canon Việt Nam", "https://www.canon-vn.com.vn"),
    (34, "Foxconn", "https://www.foxconn.com"),
    (35, "Thế Giới Di Động", "https://vieclam.thegioididong.com"),
    (36, "WinMart", "https://winmart.vn"),
    (37, "Golden Gate", "https://ggg.com.vn"),
    (38, "Jollibee", "https://jollibee.com.vn"),
    (39, "Lotteria", "https://www.lotteria.vn"),
    (40, "Highlands Coffee", "https://www.highlandscoffee.com.vn"),
    (41, "KFC", "https://kfcvietnam.com.vn"),
]
DEFAULT = (8, 10, 14, 16, 17, 18, 19, 20)
PER_SITE = 6
DETAIL = re.compile(r"/[a-z0-9\-]*[a-z][a-z0-9\-]*-?(?:[a-z]?\d{4,})(?:[./?-]|$)|/[a-z][a-z0-9\-]*/[a-z0-9\-]*/?\d{5,}(?:[/?.]|$)|/(?:job|jobs|viec-lam|tuyen-dung|tin-tuyen-dung)/[^/?#]*\d{4,}", re.I)
HIRING = re.compile(r"tuyen-?dung|viec-?lam|viec-tim-nguoi|career|recruit|/jobs?\b", re.I)  # 박닌 목록이 없는 업체 사이트의 채용 메뉴
LIST_WORDS = ("bac-ninh", "bac-giang", "bắc ninh")
ASSET = re.compile(r"\.(?:css|js|png|jpe?g|svg|gif|webp|ico|woff2?)(?:[?#]|$)|//(?:static|cdn|blob-[^./]+)\.|/_next/|/vendor/", re.I)
JOB_PATH = re.compile(r"""["'](/[a-z0-9\-/]*(?:viec-lam|tuyen-dung|job|tin-tuyen-dung)[a-z0-9\-/._]{0,80})["']""", re.I)


def job_paths(page: str) -> list[str]:
    """화면 링크(href)에 없어도 페이지 자료(JSON 등)에 든 공고 주소 모양 — 상세 링크 구조 진단용, 앞 5개."""
    out = []
    for m in JOB_PATH.findall(page):
        if m not in out and not ASSET.search(m):
            out.append(m)
    return out[:5]


def selected(raw: str) -> list[tuple[int, str, str]]:
    nums = {int(x) for x in re.findall(r"\d+", raw or "")} or set(DEFAULT)
    return [x for x in SITES if x[0] in nums]


def number_context(page: str, own: list[str]) -> list[str]:
    """업체 번호로 본 번호 앞 글 40자(숫자는 #로 가림) — 고용주 연락 줄('Liên hệ'·담당자)인지 사이트 안내인지 가리는 근거."""
    text = v.visible_text(page)
    out = []
    for m in v.PHONE.finditer(text):
        if v.tail3(m.group(0)) in own:
            out.append(re.sub(r"\d", "#", " ".join(text[max(0, m.start() - 40):m.start()].split())) + " ➜" + v.tail3(m.group(0)))
    return out[:3]


def zalo_targets(page: str) -> list[str]:
    """Zalo 링크 대상 끝 3자리 — 모든 공고에 같으면 사이트 공통 Zalo."""
    return sorted({"…" + t[-3:] for t in re.findall(r'href="https?://(?:zalo\.me|chat\.zalo\.me)/([^"/?]+)', page)})


def detail_links(urls: list[str]) -> list[str]:
    out = [u for u in urls if DETAIL.search(u) and not ASSET.search(u) and not re.search(r"/(blog|cam-nang|news|tin-tuc|company|cong-ty|nha-tuyen-dung|employer)/", u, re.I)]
    return sorted(out, key=lambda u: 0 if any(w in u.lower() for w in LIST_WORDS) else 1)


def check(num: int, name: str, base: str) -> dict:
    v._count = 0
    v.MAX_REQUESTS = PER_SITE
    res = {"num": num, "name": name, "home": "", "details": 0, "own": 0, "site_numbers": [], "spa": False, "stopped": ""}
    s, home = v.get(base + "/")
    res["home"] = f"HTTP {s}, {len(home)}자"
    why = v.blocked(s, home)
    if why or s != 200:
        res["stopped"] = f"첫 화면 접근 제한·실패({why or s})"
        return res
    site = v.site_numbers(home)
    res["site_numbers"] = sorted(site)
    urls = v.links(home, base)
    res["spa"] = len(urls) < 15 and len(v.visible_text(home)) < 1500
    lst = next((u for u in urls if any(w in u.lower() for w in LIST_WORDS)), "") or (next((u for u in urls if HIRING.search(u) and not ASSET.search(u)), "") if num > 30 else "")
    pages = [home]
    if lst:
        time.sleep(random.uniform(2, 4))
        s2, pg = v.get(lst)
        res["list"] = f"{lst} → HTTP {s2}"
        if v.blocked(s2, pg):
            res["stopped"] = f"목록 접근 제한({s2})"
            return res
        pages.append(pg)
        urls += [u for u in v.links(pg, base) if u not in urls]
    det = detail_links(urls)
    res["candidates"] = len(det)
    if not det:  # 상세 링크 모양을 못 맞힐 때 고칠 근거: 같은 곳 링크 앞 5개(주소만)
        plain = sorted((u for u in urls if not ASSET.search(u)), key=lambda u: 0 if re.search(r"\d{4,}", u) else 1)  # 번호 붙은 주소 먼저
        res["lines"] = [f"      · 화면 링크 {len(plain)}개(그림·스크립트 뺌), 예: {u.split('//', 1)[-1][:90]}" for u in plain[:5]]
        res["lines"] += [f"      · 페이지 자료 속 공고 주소 모양: {p[:90]}" for p in job_paths(pages[-1])]
        return res
    lines = []
    for u in det:
        if v._count >= PER_SITE:
            break
        time.sleep(random.uniform(2, 4))
        s3, pg = v.get(u)
        if v.blocked(s3, pg):
            res["stopped"] = f"상세 접근 제한({s3})"
            break
        if s3 != 200:
            continue
        c = v.contact_summary(pg)
        own = sorted((set(c["phones"]) | set(c["tel_links"])) - site)
        res["details"] += 1
        res["own"] += 1 if (own or c["zalo_links"]) and not c["masked"] else 0
        lines.append(f"      - {u.split('//', 1)[-1][:90]} | {c['title'][:70]} | 마감 {c['deadline'][:30]} | 업체 번호 {own} | Zalo {c['zalo_links']} {zalo_targets(pg)} | 가린 번호 {c['masked']} | 로그인 유도 {c['login_hint']}")
        lines += [f"        앞 글: {x}" for x in number_context(pg, own)]
    res["lines"] = lines
    return res


def main() -> int:
    raw = os.environ.get("PROBE_URLS", "")
    if raw.strip().lower().startswith("extract"):  # 실제 공고 추출 시험(sites_extract) — 워크플로 입력 칸을 새로 만들지 않고 같은 칸에 "extract 17,4"
        import sites_extract
        return sites_extract.main(raw.strip()[7:])
    for num, name, base in selected(raw):
        try:
            r = check(num, name, base)
        except Exception as exc:  # noqa: BLE001 — 한 곳이 실패해도 다음 곳 계속
            r = {"num": num, "name": name, "stopped": f"오류 {type(exc).__name__}"}
        print(f"== {r['num']}. {r['name']} | 첫 화면 {r.get('home', '-')} | 대표 번호 {r.get('site_numbers', [])} | 스크립트 화면 의심 {r.get('spa')} | "
              f"목록 {r.get('list', '박닌·박장 목록 링크 없음')} | 상세 후보 {r.get('candidates', 0)} | 확인 {r.get('details', 0)} | 업체 연락처 노출 {r.get('own', 0)}"
              + (f" | 멈춤: {r['stopped']}" if r.get("stopped") else ""))
        for line in r.get("lines", []):
            print(line)
        time.sleep(random.uniform(2, 4))
    return 0


if __name__ == "__main__":
    sys.exit(main())
