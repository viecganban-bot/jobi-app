"""이미 본 공고 상태 파일(VPS ~/jobi-crawler-state, 한 줄 = 'YYYY-MM-DD\t열쇠') — 수집원 공통.
vieclam24h 정기 수집(crawl_topcv, #1325)에서 쓰던 함수를 그대로 옮겨 새 수집원(sites_extract)도 같은 형식·기간으로 쓴다."""
from __future__ import annotations

import os
from datetime import date

SEEN_DAYS = 14  # 이미 본 공고를 다시 수집하지 않는 기간 — 지나면 다시 상세 수집(마감·내용 갱신 반영)


def load_seen_hrefs(path: str, today: date | None = None) -> set[str]:
    """상태 파일(한 줄 = 'YYYY-MM-DD\t주소')에서 최근 SEEN_DAYS일 안에 본 주소만."""
    today = today or date.today()
    out: set[str] = set()
    try:
        for line in open(path, encoding="utf-8"):
            d, _, href = line.rstrip("\n").partition("\t")
            try:
                if href and (today - date.fromisoformat(d)).days <= SEEN_DAYS:
                    out.add(href)
            except ValueError:
                continue
    except FileNotFoundError:
        pass
    return out


def remember_seen_hrefs(path: str, hrefs: list[str], today: date | None = None) -> None:
    """이번에 상세 수집할 주소를 오늘 날짜로 덧붙이고, 기간 지난 줄은 정리한다."""
    today = today or date.today()
    keep = load_seen_hrefs(path, today)
    try:
        old = [l for l in open(path, encoding="utf-8") if l.rstrip("\n").partition("\t")[2] in keep]
    except FileNotFoundError:
        old = []
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.writelines(old)
        f.writelines(f"{today.isoformat()}\t{h}\n" for h in hrefs if h)


DAILY_CAP = 20  # 하루 상세 열람 상한 — 수집원 전체 합산(Lee 2026-12-03 "수집원 전체 합산 기준")
# 시험 기간 일시 해제(Lee 2026-12-03 "크롤링 테스트 기간이므로 하루 20건 수집 제한과 수집원별 수량 배분 제한을 일시 해제",
# 기능은 지우지 않음 — 정식 운영 전 대표가 한도를 다시 정하면 True로). 이미 본 공고 거르기·요청 간격·실행당 상한은 그대로.
CAP_ENABLED = False
NO_CAP = 10**6  # 해제 중 허용 수(실행당 상한은 각 수집기의 기존 값이 막음)
STATE_DIR = "~/jobi-crawler-state"  # VPS 상태 폴더(수집원마다 <이름>/seen_hrefs.tsv — vieclam24h·sites)


def opened_today(state_dir: str = STATE_DIR, today: date | None = None, only: str = "") -> int:
    """오늘 날짜로 기록된 '본 공고' 줄 수 = 오늘 연 상세 수. 상태 파일 모든 수집원 합(only를 주면 그 폴더만).
    새 장부를 만들지 않고 이미 쓰는 상태 파일을 그대로 센다."""
    import glob
    today = (today or date.today()).isoformat()
    base = os.path.expanduser(state_dir)
    paths = [os.path.join(base, only, "seen_hrefs.tsv")] if only else glob.glob(os.path.join(base, "*", "seen_hrefs.tsv"))
    n = 0
    for path in paths:
        try:
            n += sum(1 for line in open(path, encoding="utf-8") if line.startswith(today + "\t"))
        except FileNotFoundError:
            continue
    return n


def daily_allowance(group: str, share: int, state_dir: str = STATE_DIR, today: date | None = None) -> int:
    """이 수집원 묶음이 오늘 더 열 수 있는 상세 수 = min(묶음 몫 - 묶음이 오늘 연 수, 전체 상한 - 전체가 오늘 연 수).
    한 수집원 묶음이 하루 전체를 다 쓰지 못하게 몫(share)을 둔다."""
    if not CAP_ENABLED:
        return NO_CAP
    mine = opened_today(state_dir, today, only=group)
    total = opened_today(state_dir, today)
    return max(0, min(share - mine, DAILY_CAP - total))
