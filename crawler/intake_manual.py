"""대표 제공 글 1건 → 받는 곳(api/intake.js) — 대표 2026-12-12 "입구는 api/intake 하나 … 수집기가 보내는 것과 같은 형식으로".

대표가 직접 준 글(본문·원문 글 주소·사진 주소)을 Facebook 수집기가 새 공고를 넘길 때와 같은 변환(parse_post → to_db_payload)·같은 보내기(intake_send)로
받는 곳에 보낸다. 새 입구가 아니다 — 판정(회사 이름·주소·위치·직업분류·연락처·중복·공개)은 전부 받는 곳이 하고, 받는 곳이 거절·보류하면 그 답을 그대로 찍는다.
- 열쇠는 받기 전용 열쇠 하나뿐이다(intake_send가 읽는다 — DB 열쇠 없음). 그래서 수집기의 '회사 이름 미리 읽기'(DB 열쇠로만 되는 서버 읽기)는
  열쇠 없는 미리 보기와 같게 건너뛴다. 회사 이름은 받는 곳이 원문에서 AI로 읽는다(_company_from_text).
- 입력은 실행 이벤트 파일(GITHUB_EVENT_PATH의 inputs)에서 읽는다 — 실행 설정의 환경 값·명령 줄로 받지 않는다(실행 기록에 찍히지 않게).
- 공개 저장소다: 본문·회사 이름·전화번호·글 주소·사진 주소는 어디에도 출력하지 않는다. 내는 것은 처리 결과·공고 번호·사유 종류·시각뿐이고,
  답 글자 안의 8자리 이상 숫자·주소는 한 번 더 가린다. 오류는 종류 이름만 낸다.
수동 실행(.github/workflows/intake-manual.yml)만 부른다.
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))

import crawl_facebook  # noqa: E402 — 글 → 공고 묶음 변환은 Facebook 수집기 것 그대로(parse_post·to_db_payload)
import ingest_gateway  # noqa: E402
import intake_send  # noqa: E402

DEFAULT_SOURCE = "대표 제공(원문 Facebook 등)"
FACEBOOK_HOSTS = ("facebook.com", "fb.com", "fb.watch")
KEPT_QUERY = ("story_fbid", "id", "fbid", "v", "multi_permalinks")  # 글을 가리키는 칸만 남긴다(나머지는 추적 값)
ANSWER_KEYS = ("status", "kind", "reason", "error", "job_ids", "job_id", "held_branches", "published", "unpublished",
               "branches", "unfound", "deferred", "occupation", "work_days", "ms", "received_at", "done_at")
ARCHIVE_LINK = "archive:"  # link 칸이 이 글자로 시작하면 원문 보관함의 글 하나를 가리킨다(예: archive:zalo@1)
REPLAY_LIMIT = 20  # 보관 원문 다시 판정 한 번에 받는 공고 번호 수 상한


class BadInput(ValueError):
    """입력 모양 오류 — 받는 곳에 보내지 않는다. 글자는 사유 종류만 담는다(입력 값 없음)."""


def source_url(link: str) -> str | None:
    """대표가 준 글 주소 → 원문 주소(DB 전용, 화면에 나가지 않음). Facebook 글 번호가 읽히면 수집기와 같은 모양
    (facebook_source_url — 수집기가 모은 같은 글과 같은 공고로 판정되게), 아니면 추적 값만 떼고 그대로."""
    link = (link or "").strip()
    if not link:
        return None
    parts = urlsplit(link)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise BadInput("link_not_url")
    host = parts.netloc.lower().removeprefix("www.").removeprefix("m.").removeprefix("web.")
    if not any(host == h or host.endswith("." + h) for h in FACEBOOK_HOSTS):
        return urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ""))
    same = crawl_facebook.facebook_source_url(f"id:{crawl_facebook.extract_post_id(link)}")
    if same:
        return same
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if k in KEPT_QUERY])
    return urlunsplit(("https", "www.facebook.com", parts.path, query, ""))


def image_urls(raw: str | list) -> list[str]:
    """사진 주소 여러 개(줄바꿈·공백·쉼표로 나눔). 주소 모양이 아니면 입력 오류.
    목록으로 주면 수집기가 화면에서 뜬 사진(data:image/jpeg;base64 — 주소가 없는 Zalo 포스터)도 받는다."""
    inline = isinstance(raw, list)
    urls = [u for u in raw if u] if inline else [u for u in re.split(r"[\s,]+", raw or "") if u]
    for u in urls:
        if inline and u.startswith("data:image/jpeg;base64,"):
            continue
        p = urlsplit(u)
        if p.scheme not in ("http", "https") or not p.netloc:
            raise BadInput("image_not_url")
    return urls


def posted_on(raw: str) -> str | None:
    """원문 게시일(원문에서 날짜로 확인한 것만, 'YYYY-MM-DD'). 비면 없음. 상대시간('3 ngày trước')·다른 모양은 입력 오류 —
    중복 판정의 최신 판단에만 쓰이고 화면에 나가지 않는다(대표 2026-12-18, 2026-10-28 게시 시각 결정 그대로). 범위는 받는 곳·DB가 다시 본다."""
    raw = (raw or "").strip()
    if not raw:
        return None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        raise BadInput("posted_on_not_date")
    return raw


def build_job(text: str, link: str = "", images: str | list = "", source: str = DEFAULT_SOURCE, posted: str = "") -> dict:
    """수집기가 받는 곳에 넘기는 것과 같은 묶음(save_to_supabase의 넘기기 줄과 같은 조립). 회사 이름은 받는 곳이 원문에서 읽는다."""
    text, source = (text or "").strip(), (source or "").strip() or DEFAULT_SOURCE
    photos = image_urls(images)
    if not text and not photos:  # 사진만 있는 글은 받는 곳이 사진 글자를 원문으로 읽는다(대표 2026-12-23)
        raise BadInput("text_empty")
    day = posted_on(posted)
    job = crawl_facebook.parse_post({"text": text, "images": photos, "location": ""},
                                    source="zalo" if source == "zalo" else "facebook")
    payload = crawl_facebook.to_db_payload(job)
    url = source_url(link)
    if url:
        payload["source_url"] = url
    if day:
        payload["source_posted_on"] = day
    return {**payload, "source": source, "_company_from_text": True}


def safe(value):
    """답에서 로그에 내도 되는 모양만: 숫자·참거짓은 그대로, 글자는 8자리 이상 숫자와 주소를 가린다."""
    if isinstance(value, bool) or isinstance(value, (int, float)) or value is None:
        return value
    if isinstance(value, list):
        return [safe(v) for v in value[:20]]
    if isinstance(value, dict):
        return {str(k)[:40]: safe(v) for k, v in list(value.items())[:20]}
    text = re.sub(r"https?://\S+", "(주소 가림)", str(value)[:200])
    return text if re.fullmatch(r"\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})", text) else re.sub(r"\d[\d .\-]{6,}\d", "(숫자 가림)", text)


def report(status: int, got: dict, *, dry_run: bool, read_at: str) -> list[str]:
    """실행 기록·요약에 낼 줄(처리 결과와 시각뿐)."""
    answer = {k: safe(got[k]) for k in ANSWER_KEYS if k in (got or {})}
    lines = [f"- 받는 곳 답: HTTP {status or '연결 실패·시간 초과'}{' (저장 없는 시험 실행)' if dry_run else ''}",
             f"- 처리 결과: {json.dumps(answer, ensure_ascii=False)}",
             f"- 보낸 시각: {read_at} · 받은 시각: {answer.get('received_at', '-')} · 처리 끝: {answer.get('done_at', '-')}"]
    return lines


def inputs(path: str | None = None) -> dict:
    data = json.loads(Path(path or os.environ["GITHUB_EVENT_PATH"]).read_text("utf-8"))
    return {k: ("" if v is None else str(v)) for k, v in (data.get("inputs") or {}).items()}


def replay_ids(raw: str) -> list[int]:
    """보관 원문 다시 판정할 공고 번호(쉼표·공백 구분). 숫자가 아니거나 너무 많으면 입력 오류."""
    parts = [p for p in re.split(r"[\s,]+", raw or "") if p]
    if not all(p.isdigit() and 0 < int(p) < 10**9 for p in parts):
        raise BadInput("replay_not_number")
    if len(parts) > REPLAY_LIMIT:
        raise BadInput("replay_too_many")
    return list(dict.fromkeys(int(p) for p in parts))


def replay_source(raw: str) -> str:
    """보관 원문 다시 판정할 수집원 이름(예: facebook) — 영문 소문자·숫자·밑줄만. 'facebook:2' = 이름 순 둘째 묶음(21~40번째).
    'chotot@3,5,7-15' = 그 묶음 안에서 고른 원문 번호만(이전 실행 보고의 '원문 N' 번호, 대표 2026-12-21 #1681 — 미확인 원문만 다시)."""
    raw = (raw or "").strip()
    if raw and not re.fullmatch(r"[a-z0-9_]{1,40}(:[1-9])?(@[0-9]{1,2}(-[0-9]{1,2})?(,[0-9]{1,2}(-[0-9]{1,2})?)*)?", raw):
        raise BadInput("replay_source_bad")
    replay_picks(raw)
    return raw


def replay_picks(source: str) -> tuple[str, set[int]]:
    """'chotot:1@3,5,7-9' → ('chotot:1', {3,5,7,8,9}). 고른 번호가 없으면 빈 집합(묶음 전부)."""
    name, _, spec = (source or "").partition("@")
    picks: set[int] = set()
    for part in filter(None, spec.split(",")):
        a, _, b = part.partition("-")
        lo, hi = int(a), int(b or a)
        if not 1 <= lo <= hi <= REPLAY_LIMIT:
            raise BadInput("replay_source_bad")
        picks.update(range(lo, hi + 1))
    return name, picks


QUOTA_REASONS = ("google_quota", "provider_quota")
CALL_KINDS = (("anthropic", "AI"), ("google", "Google"), ("vietmap", "VietMap"), ("goong", "Goong"))


def replay_lines(n: int, entry: dict, status: int, got: dict) -> tuple[list[str], dict]:
    """원문 하나의 다시 판정 답 → 비교 줄. 등록 가능(판정)과 실제 공개(저장된 공고)를 따로 적는다. 숫자·주소는 safe로 가린다.
    돌려줌: (줄, 집계용 값)."""
    got = got if isinstance(got, dict) else {}
    kind = str(got.get("kind") or got.get("error") or "-")
    before = [r for r in (got.get("before") or []) if isinstance(r, dict)]
    after = [r for r in (got.get("after") or []) if isinstance(r, dict)]
    calls = {k: int((got.get("calls") or {}).get(k) or 0) for k, _ in CALL_KINDS}
    ids = ", ".join(str(i) for i in entry.get("job_ids") or []) or "없음(미등록 원문)"
    lines = [f"### 원문 {n} — 이 글의 공고 번호 {ids} · HTTP {status or '연결 실패·시간 초과'} · {safe(got.get('ms', '-'))}ms"]
    lines.append(f"- 수정 전(실제, 저장된 공고): {len(before)}건 · 실제 공개 {sum(1 for r in before if r.get('public') is True)}건")
    for r in before[:REPLAY_LIMIT]:
        lines.append("  - " + " · ".join(f"{k} {json.dumps(safe(r.get(k)), ensure_ascii=False)}" for k in ("id", "title", "company", "location", "occupation_code", "pin", "public")))
    verdict = {"register": "등록 가능", "held": "보류", "review": "검토 보류", "rejected": "제외", "refused": "수집 안 함"}.get(kind, kind)
    lines.append(f"- 수정 뒤(판정, 저장·공개 안 함): {verdict}" + (f" · 사유 {safe(got.get('reason'))}" if got.get("reason") else "")
                 + (f" · 지점 {len(after)}곳 (핀 근거 있음 {sum(1 for r in after if r.get('pin') is True)}, 직업코드 있음 {sum(1 for r in after if r.get('occupation_code'))})" if kind == "register" else ""))
    for r in after[:REPLAY_LIMIT]:
        w = r.get("workplace") if isinstance(r.get("workplace"), dict) else {}
        lines.append("  - " + " · ".join(f"{k} {json.dumps(safe(r.get(k)), ensure_ascii=False)}" for k in ("title", "company", "location", "occupation_code", "pin"))
                     + f" · 근무지 {safe(w.get('id'))} 좌표 {safe(w.get('status'))} 종류 {safe(w.get('kind'))} 출처 {safe(w.get('source'))}")
    # 단계별 결과(대표 2026-12-22 #1681 2단계): 받는 곳과 같은 차례 — 기존 공고 → 연락처 사전 검사 → 지점별 기존 공고 → 공개 판정(쓰기 경로라 운영에서는 안 부름)
    gates = got.get("gates") if isinstance(got.get("gates"), dict) else None
    if gates:
        g = lambda k: gates.get(k) if isinstance(gates.get(k), dict) else {}
        branches = [b for b in (gates.get("branches") or []) if isinstance(b, dict)]
        lines.append(f"- 단계: 기존 공고 {safe(g('existing').get('status'))}" + (f"(#{safe(g('existing').get('job_id'))})" if g("existing").get("job_id") else "")
                     + f" → 연락처 {safe(g('contact').get('reason'))}"
                     + (" → 지점별 기존 공고 " + json.dumps([[safe(b.get('workplace')), safe((b.get('existing') or {}).get('status')), safe((b.get('existing') or {}).get('job_id'))] for b in branches], ensure_ascii=False) if branches else "")
                     + f" → 공개 판정 {safe(g('publish').get('status'))}({safe(g('publish').get('reason'))})")
    check = got.get("check") if isinstance(got.get("check"), dict) else None
    if check:
        lines.append(f"- 판정 근거: 단계 {safe(check.get('stage'))} · 제외 {safe(check.get('exclusion'))} · 코드 {json.dumps(safe(check.get('codes') or []), ensure_ascii=False)}"
                     + f" · 읽은 회사 {json.dumps(safe(check.get('company') or ''), ensure_ascii=False)} · 읽은 주소 {json.dumps(safe(check.get('addresses') or []), ensure_ascii=False)}"
                     + f" · 근무지 이름 {json.dumps(safe(check.get('workplace') or ''), ensure_ascii=False)} · 따르지 않은 후보 {json.dumps(safe(check.get('candidates') or []), ensure_ascii=False)}")
        # 원인 확인용(대표 2026-12-21 #1681 3단계): 따르지 않은 Google 장소(이름·주소·좌표)와 AI 직업분류 답(코드·근거 구절·직무) — 숫자는 safe로 가린다(좌표는 숫자 값 그대로)
        # 좌표는 원래 성 밖이라 거절한 장소에만 붙는다 — 좌표가 없으면 판정 기록의 Google 장소일 뿐 채택·거절을 말하지 않는다
        place = check.get("google_place")
        if isinstance(place, dict):
            label = "원래 성 밖이라 따르지 않은 Google 장소" if "lat" in place else "판정 기록의 Google 장소"
            lines.append(f"- {label}: {json.dumps(safe(place), ensure_ascii=False)}")
        if isinstance(check.get("occupation"), dict):
            lines.append(f"- AI 직업분류 답: {json.dumps(safe(check['occupation']), ensure_ascii=False)}")
    if isinstance(got.get("occupation_mismatch"), dict):
        mm = got["occupation_mismatch"]
        lines.append(f"- 직업분류 판정 불일치: 저장된 공고 {json.dumps(safe(mm.get('before') or []), ensure_ascii=False)} → 이번 판정 {json.dumps(safe(mm.get('after') or []), ensure_ascii=False)}")
    if got.get("parts"):
        lines.append(f"- 업체별(한 글에 고용주 여럿): {json.dumps(safe(got.get('parts')), ensure_ascii=False)}")
    if isinstance(got.get("blocked"), dict):
        b = got["blocked"]
        lines.append(f"- 막은 쓰기: DB 쓰기 {safe(b.get('writes'))} · 월 한도 기록 {safe(b.get('reserve'))}" + (f" · 막은 함수 {safe(b.get('rpc'))}" if b.get("rpc") else ""))
    for key, label in (("unfound", "못 찾은 지점"), ("deferred", "보류한 지점(사유 · 주소)")):
        if got.get(key):
            lines.append(f"- {label}: {json.dumps(safe(got.get(key)), ensure_ascii=False)}")
    lines.append("- 실제 호출: " + " · ".join(f"{label} {calls[k]}" for k, label in CALL_KINDS))
    # 근무지 번호별 대조(처음 확정 좌표 → 저장 전달) — 공고 줄에 안 잡힌 번호(유실)까지 받는 곳이 센 값 그대로
    wp = got.get("workplaces") if isinstance(got.get("workplaces"), dict) else {}
    statuses = {str(k): int(v) for k, v in (wp.get("statuses") or {}).items() if isinstance(v, int)}
    if kind == "register" or wp:
        lines.append(f"- 근무지 좌표: 처음 확정 {int(wp.get('confirmed') or 0)} · 저장 전달 {int(wp.get('delivered') or 0)} · 번호별 {json.dumps(statuses, ensure_ascii=False)}")
    return lines, {"ok": status == 200, "kind": kind, "branches": len(after) if kind == "register" else 0, "before_public": sum(1 for r in before if r.get("public") is True), "calls": calls,
                   "statuses": statuses, "confirmed": int(wp.get("confirmed") or 0), "delivered": int(wp.get("delivered") or 0), "reason": str(got.get("reason") or ""),
                   "existing": str(((gates or {}).get("existing") or {}).get("status") or ""), "contact": str(((gates or {}).get("contact") or {}).get("reason") or "")}


def archived_entries(source: str, ids: list[int], *, post=None, out=print) -> list[dict] | None:
    """보관 원문 대상 목록(같은 원문은 한 번만). 이 차례가 실행 기록의 '원문 N' 번호다. 못 받으면 None."""
    status, got = intake_send.replay_list(source=source, job_ids=ids, post=post)
    if status != 200:
        out(f"- 대상 목록 못 받음: HTTP {status or '연결 실패·시간 초과'} {safe((got or {}).get('error', ''))}")
        return None
    entries, seen = [], set()
    for e in (got or {}).get("sources") or []:
        if not isinstance(e, dict) or not re.fullmatch(r"[0-9a-f]{64}", str(e.get("name") or "")):
            continue
        key = e.get("text_sha256") or e["name"]
        if key in seen:
            continue
        seen.add(key)
        entries.append(e)
    return entries


def run_register(ref: str, *, dry_run: bool, post=None, out=print) -> int:
    """보관 원문 하나 등록(대표 2026-12-23): link 칸의 'archive:zalo@1' = 다시 판정 실행 기록의 그 '원문 1'. dry_run이면 다시 판정만(저장 없음)."""
    source = replay_source(ref.removeprefix(ARCHIVE_LINK))
    name, picks = replay_picks(source)
    if len(picks) != 1:
        raise BadInput("archive_pick_one")
    if dry_run:
        return run_replay(source, [], post=post, out=out)
    entries, n = archived_entries(name, [], post=post, out=out), next(iter(picks))
    if entries is None:
        return 1
    if n > len(entries):
        raise BadInput("archive_not_found")
    read_at = datetime.now(timezone.utc).isoformat()
    status, got = intake_send.register(entries[n - 1]["name"], read_at=read_at, post=post)
    lines = [f"- 보관 원문 등록: {name} 원문 {n}", *report(status, got if isinstance(got, dict) else {}, dry_run=False, read_at=read_at)]
    for line in lines:
        out(line)
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("## 보관 원문 → 받는 곳 등록\n\n" + "\n".join(lines) + "\n")
    return 0 if status == 200 else 1


def run_replay(source: str, ids: list[int], *, post=None, out=print) -> int:
    """대상 목록을 받아(수집원·공고 번호) 같은 원문(지문)은 한 번만 다시 판정한다."""
    source, picks = replay_picks(source)
    entries = archived_entries(source, ids, post=post, out=out)
    if entries is None:
        return 1
    lines = [f"- 대상 원문: {len(entries)}건(같은 원문은 한 번만) · 수집원 {source or '-'} · 공고 번호 {len(ids)}개"
             + (f" · 고른 원문 {len([n for n in range(1, len(entries) + 1) if n in picks])}건 {sorted(picks)}" if picks else "")]
    totals = {k: 0 for k, _ in CALL_KINDS}
    kinds: dict[str, int] = {}
    ok, branches, before_public = True, 0, 0
    statuses: dict[str, int] = {}
    reasons: dict[str, int] = {}
    confirmed = delivered = 0
    for n, e in enumerate(entries, 1):
        if picks and n not in picks:
            continue
        try:
            st, answer = intake_send.replay(e["name"], post=post)
        except Exception as exc:  # noqa: BLE001
            st, answer = 0, {"error": type(exc).__name__}
        part, row = replay_lines(n, e, st, answer)
        lines += part
        ok = ok and row["ok"]
        kinds[row["kind"]] = kinds.get(row["kind"], 0) + 1
        branches += row["branches"]
        confirmed += row["confirmed"]
        delivered += row["delivered"]
        for k, v in row["statuses"].items():
            statuses[k] = statuses.get(k, 0) + v
        if row["reason"]:
            reasons[row["reason"]] = reasons.get(row["reason"], 0) + 1
        before_public += row["before_public"]
        for k in totals:
            totals[k] += row["calls"][k]
        # 고른 원문만 다시 판정할 때 지도 한도가 아직 안 풀렸으면 나머지는 부르지 않는다(대표 2026-12-21 — 한도 회복 전 추가 호출 금지)
        if picks and row["reason"] in QUOTA_REASONS:
            rest = [k for k in sorted(picks) if n < k <= len(entries)]
            lines.append(f"- 지도 한도 아직 안 풀림: 원문 {n}이 {row['reason']} — 나머지 {len(rest)}건 {rest}은 부르지 않음")
            break
    lines += ["## 합계",
              f"- 판정: {json.dumps(kinds, ensure_ascii=False)} · 등록 가능 지점 {branches}곳 (판정일 뿐 공개 아님)",
              f"- 실제 공개(지금 저장된 공고): {before_public}건",
              f"- 근무지 좌표: 처음 확정 {confirmed} · 저장 전달 {delivered} · 번호별(match 일치·lost 유실·other_branch 다른 지점·address_mismatch 주소 글자 다름·none 확정 좌표 없음·unexpected) {json.dumps(statuses, ensure_ascii=False)}",
              f"- 등록 못 한 사유: {json.dumps(safe(reasons), ensure_ascii=False)}",
              "- 실제 호출 합계: " + " · ".join(f"{label} {totals[k]}" for k, label in CALL_KINDS)]
    for line in lines:
        out(line)
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("## 보관 원문 다시 판정(저장 없음)\n\n" + "\n".join(lines) + "\n")
    return 0 if ok else 1


def main(event_path: str | None = None, *, post=None, out=print) -> int:
    try:
        got_in = inputs(event_path)
        ids = replay_ids(got_in.get("replay_job_ids", ""))
        source = replay_source(got_in.get("replay_source", ""))
    except BadInput as exc:
        out(f"- 보내지 않음(입력 오류): {exc}")
        return 2
    if ids or source:
        if not intake_send.has_key() and post is None:
            out("- 보내지 않음: 받기 전용 열쇠 없음")
            return 2
        return run_replay(source, ids, post=post, out=out)
    if got_in.get("link", "").strip().startswith(ARCHIVE_LINK):
        if not intake_send.has_key() and post is None:
            out("- 보내지 않음: 받기 전용 열쇠 없음")
            return 2
        try:
            if any(got_in.get(k, "").strip() for k in ("text", "images")):
                raise BadInput("archive_with_text")
            return run_register(got_in["link"].strip(), dry_run=got_in.get("dry_run", "").lower() == "true", post=post, out=out)
        except BadInput as exc:
            out(f"- 보내지 않음(입력 오류): {exc}")
            return 2
        except Exception as exc:  # noqa: BLE001
            out(f"- 보내기 오류: {type(exc).__name__}")
            return 1
    try:
        dry_run = got_in.get("dry_run", "").lower() == "true"
        job = build_job(got_in.get("text", ""), got_in.get("link", ""), got_in.get("images", ""), got_in.get("source", ""), got_in.get("posted_on", ""))
    except BadInput as exc:
        out(f"- 보내지 않음(입력 오류): {exc}")
        return 2
    except Exception as exc:  # noqa: BLE001 — 입력 글이 오류 글자에 섞여 나가지 않게 종류만
        out(f"- 보내지 않음(준비 오류): {type(exc).__name__}")
        return 2
    if not intake_send.has_key() and post is None:
        out("- 보내지 않음: 받기 전용 열쇠 없음")
        return 2
    lines = [f"- 받는 곳이 받는 수집원인가: {'예' if ingest_gateway.uses_intake(job['source']) else '아니오 — 한국 수집원은 받는 곳이 거절'} ({ingest_gateway.channel_for(job['source'])})",
             f"- 보낸 칸: 본문 {len(job.get('source_text') or '')}자 · 글 주소 {'있음' if job.get('source_url') else '없음'} · 사진 {len(job.get('images') or [])}장 · 전화 {'있음' if job.get('employer_phone') else '없음'} · Zalo {'있음' if job.get('contact_zalo') else '없음'}"]
    read_at = datetime.now(timezone.utc).isoformat()
    try:
        status, got = intake_send.ask(job, read_at=read_at, dry_run=dry_run, post=post)
    except Exception as exc:  # noqa: BLE001
        out(f"- 보내기 오류: {type(exc).__name__}")
        return 1
    lines += report(status, got if isinstance(got, dict) else {}, dry_run=dry_run, read_at=read_at)
    for line in lines:
        out(line)
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("## 대표 제공 글 → 받는 곳\n\n" + "\n".join(lines) + "\n")
    return 0 if status == 200 else 1


if __name__ == "__main__":
    sys.exit(main())
