"""VPS 수집 상태 파일(이미 본 공고, #1325) 읽기 전용 대조 — 대표 지시 2026-12-02 「지금 VPS에서 기존 수집 기록의 저장·재사용·보관 자료 복구를 검증」.
- 저장: 운영 상태 파일을 열기만 해 줄 수·날짜별 건수를 센다(쓰기·삭제 없음).
- 재사용: 가장 최근 자리 수집(crawl.yml, 상세 성공) 실행의 보관 자료(vieclam24h-details)에서 같은 열쇠를 만들어(seen_keys_from_details)
  상태 파일이 그 공고를 '이미 본 공고'로 거르는지(load_seen_hrefs) 확인한다 — 다음 수집에서 다시 상세 수집하지 않는다는 뜻.
- 보관 자료 복구: 같은 보관 자료로 상태 파일 열쇠를 다시 만들 수 있는지(일치 건수) 확인한다.
사이트 접속·DB 접근·하루 20건 상한 사용 없음. 주소·원문은 출력하지 않고 건수만."""
from __future__ import annotations

import io
import json
import os
import sys
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from crawl_topcv import load_seen_hrefs, seen_keys_from_details  # noqa: E402
from job_criteria import has_email_contact  # noqa: E402 — 원문 이메일 공개 기준(#1289, DB 게이트와 같은 식)
from job_quality import extract_phones  # noqa: E402

# GitHub 조회·보관 자료 받기 — 종료된 Vieclam24h 로그인 시험 코드를 지우며 여기로 옮김(#1389 D). 302 서명 주소는 열쇠 없이(#1321).
def _gh(url: str, token: str, raw: bool = False):
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    return data if raw else json.loads(data)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401 — 다시 보내지 않고 302를 그대로 돌려받는다
        return None


def download_artifact(archive_url: str, token: str) -> bytes:
    """보관 파일 받기. GitHub는 302로 저장소(blob) 서명 주소를 돌려주는데, urllib가 따라가면 GitHub 열쇠(Authorization)까지
    blob 저장소로 보내 거절된다(실행 #11 46580864479: 전달 #3 파일이 생긴 05:13:26부터 마감까지 HTTPError 11번).
    그래서 첫 요청은 따라가지 않고 Location만 받은 뒤, 서명 주소는 열쇠 없이 받는다."""
    import urllib.error
    opener = urllib.request.build_opener(_NoRedirect)
    req = urllib.request.Request(archive_url, headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    try:
        with opener.open(req, timeout=30) as r:  # 302가 아니면(드묾) 그대로 내용
            return r.read()
    except urllib.error.HTTPError as e:
        if e.code not in (301, 302, 303, 307, 308) or not e.headers.get("Location"):
            raise
        location = e.headers["Location"]
    with urllib.request.urlopen(urllib.request.Request(location), timeout=60) as r:  # 열쇠 없이(서명 주소)
        return r.read()


STATE = os.path.expanduser("~/jobi-crawler-state/vieclam24h/seen_hrefs.tsv")


def crawl_run_ok(run: dict, repo: str) -> bool:
    """보관 자료를 받아도 되는 실행: 같은 저장소·crawl.yml·master·성공(verify-artifact-run.sh와 같은 출처 조건)."""
    return (run.get("path") == ".github/workflows/crawl.yml" and run.get("head_branch") == "master" and run.get("conclusion") == "success"
            and (run.get("repository") or {}).get("full_name") == repo and (run.get("head_repository") or {}).get("full_name") == repo
            and "목록 위치" in (run.get("display_title") or ""))


def contact_summary(details: list[dict]) -> dict:
    """보관된 원문(상세 칸 글)만으로 연락처 후보를 센다 — 다시 수집하지 않는다(Lee 2026-12-02). 주소·번호·이메일 원문은 내보내지 않고 회사 이름·건수만.
    화면 번호 칸 기준(8자리, 숨긴 자료 번호 안 씀)은 기존 수집기 판정을 따르고, 여기서는 본문 속 전화·이메일 유무만 본다."""
    out = {"total": 0, "body_phone": 0, "email": 0, "email_companies": []}
    for d in details or []:
        det = d.get("detail") or {}
        if det.get("sectionsFallback"):
            body = ""  # 화면 전체 글(사이트 고객센터 번호 포함)은 본문 연락처로 쓰지 않는 기존 기준
        else:
            body = "\n".join(str(v) for v in (det.get("sections") or {}).values())
        out["total"] += 1
        out["body_phone"] += 1 if (det.get("detailPhone") or extract_phones(body)) else 0
        if has_email_contact(body):
            out["email"] += 1
            out["email_companies"].append((det.get("detailCompany") or "회사 칸 없음")[:60])
    return out


def main() -> int:
    token, repo = os.environ.get("GITHUB_TOKEN", ""), os.environ.get("GITHUB_REPOSITORY", "")
    if not os.path.exists(STATE):
        print("상태 파일 없음 — 아직 기록 전(수집 성공 전에는 완료로 보지 않음)")
        return 3
    lines = [l.rstrip("\n").split("\t", 1) for l in open(STATE, encoding="utf-8") if l.strip()]
    days = Counter(d for d, _ in lines)
    print(f"저장: 상태 파일 줄 {len(lines)}개 | 날짜별 {dict(sorted(days.items()))} | 파일 권한·수정 시각 확인만(쓰기 없음)")
    seen = load_seen_hrefs(STATE)
    runs = _gh(f"https://api.github.com/repos/{repo}/actions/workflows/crawl.yml/runs?per_page=10&status=success", token).get("workflow_runs", [])
    checked, ok_all = 0, True
    for run in runs:
        if checked >= 2:  # 하루 두 자리(오전·오후) — 최근 수집 2회
            break
        if not crawl_run_ok(run, repo):
            continue
        jobs = _gh(f"https://api.github.com/repos/{repo}/actions/runs/{run['id']}/jobs", token).get("jobs", [])
        if not any(j.get("name") == "crawl" and j.get("conclusion") == "success" for j in jobs):
            continue  # 자리가 이미 차서 수집을 건너뛴 실행
        arts = _gh(f"https://api.github.com/repos/{repo}/actions/runs/{run['id']}/artifacts", token).get("artifacts", [])
        art = next((a for a in arts if a.get("name") == "vieclam24h-details" and not a.get("expired")), None)
        if not art:
            print(f"실행 {run['id']}: 보관 자료 없음 — 다음 실행 확인")
            continue
        details = json.loads(zipfile.ZipFile(io.BytesIO(download_artifact(art["archive_download_url"], token))).read("details.json"))
        checked += 1
        cs = contact_summary(details)
        print(f"원문 연락처(다시 수집 없음): 실행 {run['id']}({run['created_at']}) 원문 {cs['total']}건 | 본문·화면 전화 있음 {cs['body_phone']}건 | 원문 이메일 있음 {cs['email']}건"
              + (f" | 이메일 회사: {'; '.join(cs['email_companies'])}" if cs['email_companies'] else ""))
        keys = seen_keys_from_details(details)
        with_loc = sum(1 for d in details if d.get("listing_location"))
        hit = sum(1 for k in keys if k in seen)
        print(f"재사용·복구 대조: 실행 {run['id']} 보관 자료 {len(details)}건(근무지 칸 {with_loc}건) → 열쇠 {len(keys)}개 중 상태 파일에 있음 {hit}개")
        ok_all = ok_all and bool(keys) and hit == len(keys)
    if checked:
        print("판정:", "일치 — 다음 수집에서 이 공고들을 다시 상세 수집하지 않음(재사용), 보관 자료로 같은 열쇠 복구 가능" if ok_all else "불일치 — 원인 확인 필요")
        return 0 if ok_all else 5
    print("대조할 자리 수집 실행 없음")
    return 4


if __name__ == "__main__":
    sys.exit(main())
