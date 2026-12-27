"""수집기 → 받는 곳(api/intake.js) 넘기기 — 작업 그룹 #1503 7-2(대표 2026-12-11 "3분 이내 앱 공개" 큰 틀 ①).

수집기가 글 하나를 읽자마자 받는 곳으로 보낸다(수집 실행이 끝나기를 기다리지 않는다). 베트남 수집원은 모두 보낸다
(한국 수집원은 보내지 않음 — ingest_gateway.uses_intake, 받는 곳도 같은 판정).

- 열쇠는 받기 전용 열쇠(INTAKE_RECEIVE_KEY, 원문 1건 보내기만 됨 — DB 관리자 열쇠 아님)다. 열쇠·원문·번호는 출력하지 않는다.
- 보내지 못한 글(연결 실패·시간 초과·받는 곳 5xx·받기 전용 열쇠 없음)은 DB 연결이 있는 실행(GitHub 저장 단계 — 실행이 끝나면 파일이 사라짐)이면
  서버 보류함(held, 비공개)에 원문을 읽은 시각과 함께 넣어 받는 곳의 보류함 다시 확인(retryHeld)이 같은 처리로 이어받고,
  DB 연결이 없는 실행(VPS 수집기)은 수집기 상태 폴더에 쌓아 두고(이 PC만 읽는 파일) 다음 실행 첫머리에 다시 보낸다 — 공고를 잃지 않는다.
  받는 곳이 받지 않겠다고 답한 글(요청 모양 오류 400·받지 않는 수집원 409)은 다시 보내도 같으므로 쌓지 않고 사유만 돌려준다.
- 수집원 사이트로 가는 요청은 이 모듈이 만들지 않는다. 받는 곳 응답을 기다리는 동안 수집원 요청 간격은 늘어날 뿐 줄지 않는다(대기·상한·계정 잠금 장치는 그대로).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import ingest_gateway
import seen_state

INTAKE_URL = os.getenv("INTAKE_URL", "https://viecganban.vn/api/intake")
TIMEOUT_SECONDS = 300  # 받는 곳 처리 상한(api/intake.js maxDuration)과 같게 — 그보다 먼저 끊으면 처리 중인 글을 또 보내게 된다
RESEND_PER_RUN = 20    # 실행 한 번에 다시 보내는 상한(수집 하루 상한 20건과 같은 선)
RETRYABLE = "retry"


class NotDelivered(RuntimeError):
    """받는 곳에 닿지 못했고 서버 보류함에도 넣지 못한 글 — 저장 단계 수집기(Vieclam24h·Facebook)가 이 글을 처리 완료로 세지 않게 오류로 올린다(다음 실행에서 다시 만남)."""


def _key() -> str:
    return os.getenv("INTAKE_RECEIVE_KEY", "")


def has_key() -> bool:
    """받기 전용 열쇠가 있는가 — 열쇠를 읽는 곳은 이 모듈 한 곳(값은 돌려주지 않음)."""
    return bool(_key())


def enabled(source: object) -> bool:
    """이 수집원의 글을 받는 곳으로 넘기는가(한국 제외). 받기 전용 열쇠가 없는 실행도 넘기는 경로를 탄다 — send가 보내지 않고 쌓아 두며(retry),
    열쇠가 있는 다음 실행 첫머리(resend)에 다시 보낸다. 추출 시험은 넘기기를 켜지 않는다(호출하는 쪽)."""
    return ingest_gateway.uses_intake(source)


def spool_dir() -> Path:
    return Path(os.path.expanduser(os.getenv("INTAKE_SPOOL_DIR", f"{seen_state.STATE_DIR}/intake-spool")))


def _post(body: dict) -> tuple[int, dict]:
    """(HTTP 상태, 응답 JSON). 연결 실패·시간 초과는 (0, {})."""
    req = urllib.request.Request(INTAKE_URL, data=json.dumps(body, ensure_ascii=False, default=str).encode("utf-8"), method="POST",
                                 headers={"content-type": "application/json", "authorization": f"Bearer {_key()}"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as res:  # noqa: S310 — 고정 주소(INTAKE_URL)
            return res.status, json.loads(res.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read().decode("utf-8") or "{}")
        except Exception:  # noqa: BLE001 — 응답 글이 JSON이 아니어도 상태 코드는 쓴다
            return exc.code, {}
    except Exception:  # noqa: BLE001 — 연결 실패·시간 초과: 다시 보낼 대상
        return 0, {}


_CODE = re.compile(r"[A-Za-z][A-Za-z0-9_.+-]{0,79}(?::[A-Za-z0-9_.+-]{1,40})?")
_ISO = re.compile(r"\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})")


def _code(value: object) -> str:
    """사유·검사 항목 글자에서 앞의 코드 모양(영문·숫자·_ 등)만 — 받는 곳 오류 글 뒤에 원문·번호가 붙어 있어도 실행 기록에 나가지 않게."""
    if isinstance(value, bool):
        return ""
    if isinstance(value, int):
        return str(value)
    m = _CODE.match(str(value or "").strip())
    return m.group(0) if m else ""


def _iso(value: object) -> str:
    return str(value) if isinstance(value, str) and _ISO.fullmatch(value) else ""


def _ids(value: object) -> list[int]:
    return [v for v in (value if isinstance(value, list) else []) if isinstance(v, int) and not isinstance(v, bool)]


def _diag(value: object) -> list[dict]:
    """검사 항목 진단([{key, sub, n}] — 받는 곳 jobInspect.inspectDiagnosis)을 코드만 남겨 그대로."""
    out = []
    for d in value if isinstance(value, list) else []:
        if not isinstance(d, dict) or not _code(d.get("key")):
            continue
        item = {"key": _code(d.get("key"))}
        if _code(d.get("sub")):
            item["sub"] = _code(d.get("sub"))
        if isinstance(d.get("n"), int) and not isinstance(d.get("n"), bool) and d["n"] > 0:
            item["n"] = d["n"]
        out.append(item)
    return out[:30]


def _jobs(value: object) -> list[dict]:
    """공고별 결과(받는 곳 intake-store JobOutcome): 번호·단계·시각·사유·진단 — 코드·번호·시각만."""
    out = []
    for j in value if isinstance(value, list) else []:
        if not isinstance(j, dict) or not _ids([j.get("job_id")]):
            continue
        row: dict = {"job_id": j["job_id"], "stage": _code(j.get("stage"))}
        for k in ("saved_at", "published_at"):
            if _iso(j.get(k)):
                row[k] = j[k]
        for k in ("reason", "gate", "duplicate"):
            if _code(j.get(k)):
                row[k] = _code(j.get(k))
        for k in ("blocking", "reference"):
            if _diag(j.get(k)):
                row[k] = _diag(j.get(k))
        out.append(row)
    return out


def _outcome(status: int, got: dict) -> dict:
    """받는 곳 답을 수집기가 쓸 결과로. kind: done(받는 곳이 처리 끝 — 등록·보류·제외 모두) / refused(다시 보내도 같음) / retry(다시 보낼 것).
    http = 받는 곳 HTTP 상태(0 = 닿지 못함). 진단에 쓸 칸(사유 코드·공고별 결과·시각)은 코드·번호·시각 모양만 남긴다(원문·번호·주소 없음, 대표 2026-12-14)."""
    if status == 200:
        out = {"kind": "done", "status": str(got.get("status") or ""), "job_ids": list(got.get("job_ids") or []), "http": status}
        if _code(got.get("reason")):
            out["reason"] = _code(got.get("reason"))
        if _ids([got.get("job_id")]):
            out["job_id"] = got["job_id"]
        for k in ("published", "existing"):
            if _ids(got.get(k)):
                out[k] = _ids(got.get(k))
        if isinstance(got.get("held_branches"), int) and got["held_branches"] > 0:
            out["held_branches"] = got["held_branches"]
        if _jobs(got.get("jobs")):
            out["jobs"] = _jobs(got.get("jobs"))
        for k in ("read_at", "received_at", "done_at"):
            if _iso(got.get(k)):
                out[k] = got[k]
        return out
    if status in (400, 409):
        return {"kind": "refused", "status": _code(got.get("error")) or f"http_{status}", "http": status}
    return {"kind": RETRYABLE, "status": _code(got.get("error")) or (f"http_{status}" if status else "unreachable"), "http": status}


# ── 공고별 결과 한 줄·실행 요약(대표 2026-12-14: 실패 뒤 1분 안에 어느 단계에서 왜 멈췄는지 — SQL·PR 없이) ──────────────
# 받는 곳 답(_outcome이 코드·번호·시각만 남긴 것)을 그대로 옮긴다 — 다시 판정하지 않는다. 원문·전화번호·글 주소·회사 이름은 넣지 않는다.
STAGE_TEXT = {
    "published": "공개됨", "saved": "저장됨·공개 안 됨", "existing": "이미 있는 공고(새로 저장 안 함)", "held": "보류(비공개 보류함)",
    "rejected": "제외(보류함 줄에 기록)", "refused": "받지 않음", "received": "받았지만 저장 못 함", "undelivered": "받는 곳에 못 닿음",
}
_HOLD_STATUSES = {"held": "held", "review": "held", "unfound": "held", "rejected": "rejected", "refused": "refused", "error": "received"}


def _ts(value: str) -> datetime | None:
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None
    except ValueError:
        return None


def _span(start: str, end: str) -> str:
    a, b = _ts(start), _ts(end)
    return f"{max(0, round((b - a).total_seconds()))}s" if a and b else "-"


def job_results(out: dict, *, source: object = "", read_at: str | None = None) -> list[dict]:
    """send()의 결과 → 공고별 줄 목록. 줄: job_id(없으면 None)·source·stage·http·status·reason·blocking·reference·gate·duplicate·times."""
    http = out.get("http", 0)
    base = {"source": _code(source) or "-", "http": http, "status": _code(out.get("status")) or "-"}
    times = {"read_at": _iso(out.get("read_at")) or _iso(read_at), "received_at": _iso(out.get("received_at")), "done_at": _iso(out.get("done_at"))}
    kind = out.get("kind")
    if kind in (RETRYABLE, KEPT):
        return [{**base, "job_id": None, "stage": "undelivered", "reason": f"{base['status']}{' → 서버 보류함(held)' if kind == KEPT else ' → 다음 실행에 다시 보냄'}", "times": times}]
    if kind == "refused":
        return [{**base, "job_id": None, "stage": "refused", "reason": base["status"], "times": times}]
    status = out.get("status")
    if status == "registered":
        rows, listed = [], {j["job_id"]: j for j in out.get("jobs") or []}
        for jid in out.get("job_ids") or []:
            j = listed.get(jid, {"stage": "saved"})  # 공고별 결과가 없으면(공개 시도 없는 받는 곳) 저장까지만 안다
            rows.append({**base, "job_id": jid, "stage": j.get("stage") or "saved", "reason": j.get("reason", ""),
                         **{k: j[k] for k in ("blocking", "reference", "gate", "duplicate") if j.get(k)},
                         "times": {**times, "saved_at": j.get("saved_at", ""), "published_at": j.get("published_at", "")}})
        rows += [{**base, "job_id": jid, "stage": "existing", "reason": "existing_job", "times": times} for jid in out.get("existing") or []]
        if out.get("held_branches"):
            rows.append({**base, "job_id": None, "stage": "held", "reason": f"branch_held×{out['held_branches']}", "times": times})
        return rows
    if status in ("existing", "refreshed"):
        return [{**base, "job_id": out.get("job_id"), "stage": "existing", "reason": status, "times": times}]
    return [{**base, "job_id": None, "stage": _HOLD_STATUSES.get(str(status), "received"), "reason": out.get("reason") or base["status"], "times": times}]


def _items(items: list[dict] | None) -> str:
    return ", ".join(f"{d['key']}{':' + d['sub'] if d.get('sub') else ''}{'×' + str(d['n']) if d.get('n') else ''}" for d in items or []) or "-"


def result_line(row: dict) -> str:
    """공고 하나 = 한 줄. '결과:'로 시작해 수동 저장 실행(crawl-facebook-one.yml)이 실행 알림(notice)으로 올린다."""
    t = row.get("times") or {}
    mark = "✅" if row["stage"] == "published" else "ℹ️" if row["stage"] == "existing" else "⛔"
    parts = [f"{mark} 결과: 공고 {'#' + str(row['job_id']) if row.get('job_id') else '-'}", f"출처 {row['source']}",
             f"단계 {row['stage']}({STAGE_TEXT.get(row['stage'], '?')})", f"HTTP {row['http'] or '못 닿음'}"]
    if row.get("reason"):
        parts.append(f"사유 {row['reason']}")
    if row.get("gate") or row.get("duplicate"):
        parts.append(f"DB 공개 규정 {row.get('gate') or '-'}{' 중복 #' + row['duplicate'] if row.get('duplicate') else ''}")
    if row.get("blocking") or row.get("reference"):
        parts.append(f"막은 항목 {_items(row.get('blocking'))}")
        parts.append(f"참고 항목(공개 안 막음) {_items(row.get('reference'))}")
    parts.append(f"시간 읽음→받음 {_span(t.get('read_at', ''), t.get('received_at', ''))} / 받음→저장 {_span(t.get('received_at', ''), t.get('saved_at', ''))}"
                 f" / 저장→공개 {_span(t.get('saved_at', ''), t.get('published_at', ''))} / 받음→처리 끝 {_span(t.get('received_at', ''), t.get('done_at', ''))}")
    return " · ".join(parts)


_SUMMARY_HEAD = False


def write_summary(rows: list[dict], path: str | None = None) -> None:
    """GitHub 실행 요약($GITHUB_STEP_SUMMARY)이 있으면 공고별 표를 덧붙인다(없으면 아무것도 안 함). 코드·번호·시각만."""
    global _SUMMARY_HEAD
    path = path or os.getenv("GITHUB_STEP_SUMMARY")
    if not path or not rows:
        return
    lines = []
    if not _SUMMARY_HEAD:
        lines += ["### 받는 곳 처리 결과(공고별)", "",
                  "| 공고 | 출처 | 단계 | HTTP | 사유 | 막은 항목 | 참고 항목(공개 안 막음) | 읽음→받음 | 받음→저장 | 저장→공개 |", "|---|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        t = r.get("times") or {}
        cells = ["#" + str(r["job_id"]) if r.get("job_id") else "-", r["source"], f"{r['stage']} ({STAGE_TEXT.get(r['stage'], '?')})", str(r["http"] or "못 닿음"),
                 (r.get("reason") or "-") + (f" / gate {r['gate']}" if r.get("gate") else ""), _items(r.get("blocking")), _items(r.get("reference")),
                 _span(t.get("read_at", ""), t.get("received_at", "")), _span(t.get("received_at", ""), t.get("saved_at", "")), _span(t.get("saved_at", ""), t.get("published_at", ""))]
        lines.append("| " + " | ".join(c.replace("|", "/") for c in cells) + " |")
    try:
        with open(path, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        _SUMMARY_HEAD = True
    except OSError:
        pass  # 요약을 못 써도 저장 결과는 그대로(실행 기록 줄이 남는다)


def report(out: dict, *, source: object = "", read_at: str | None = None) -> list[dict]:
    """공고별 결과 줄을 찍고 실행 요약에 덧붙인다. 돌려줌: 공고별 줄 목록."""
    rows = job_results(out, source=source, read_at=read_at)
    for r in rows:
        print(f"  {result_line(r)}")
    write_summary(rows)
    return rows


def _spool(body: dict) -> None:
    folder = spool_dir()
    folder.mkdir(parents=True, exist_ok=True)
    os.chmod(folder, 0o700)
    text = json.dumps(body, ensure_ascii=False, sort_keys=True, default=str)
    path = folder / f"{hashlib.sha256(text.encode('utf-8')).hexdigest()[:32]}.json"  # 같은 글은 같은 파일(두 번 쌓지 않음)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)


def _body(job: dict, read_at: str | None) -> dict:
    """받는 곳에 보내는 묶음(수집기·1건 실행 공통). 밑줄 칸은 받는 곳이 정한 것(_company_from_text)만 보낸다."""
    return {"job": {k: v for k, v in job.items() if not k.startswith("_") or k == "_company_from_text"},
            "read_at": read_at or datetime.now(timezone.utc).isoformat()}


def ask(job: dict, *, read_at: str | None = None, dry_run: bool = False, post=None) -> tuple[int, dict]:
    """글 1건을 보내고 받는 곳 답(HTTP 상태, 답 JSON)을 그대로 돌려준다 — 사람이 결과를 바로 보는 1건 실행(intake_manual)용.
    쌓아 두지 않는다(다시 보내기는 사람이 실행을 다시 한다). dry_run=True는 받는 곳의 저장 없는 시험 실행(판정 종류·걸린 시간만 답함)."""
    body = _body(job, read_at)
    if dry_run:
        body["dry_run"] = True
    return (post or _post)(body)


def replay_list(*, source: str = "", job_ids: list[int] | None = None, post=None) -> tuple[int, dict]:
    """보관 원문 다시 판정 대상 목록(저장 없음, 대표 2026-12-17): 수집원 이름 또는 공고 번호로 원문 보관함의 원래 글 줄을 고른다.
    답 {"sources": [{name, text_sha256, job_ids, first_at}]} — 원문 글자는 오가지 않는다."""
    pick: dict = {**({"source": source} if source else {}), **({"job_ids": [int(n) for n in job_ids]} if job_ids else {})}
    return (post or _post)({"dry_run": True, "replay_list": pick})


def replay(name: str, *, post=None) -> tuple[int, dict]:
    """원문 보관 줄 하나(이름)를 받는 곳이 지금 판정 코드로 다시 판정한다(저장 없음). 답: 저장된 공고(수정 전·실제 공개)와 다시 판정한 지점(등록 가능 판정)·실제 호출 수."""
    return (post or _post)({"dry_run": True, "replay_name": str(name)})


def register(name: str, *, read_at: str | None = None, post=None) -> tuple[int, dict]:
    """원문 보관 줄 하나(이름)를 받는 곳이 새 글과 같은 처리로 등록한다(대표 2026-12-23). 이미 이 원문에서 나온 공고가 있으면 existing. 원문 글자는 오가지 않는다."""
    return (post or _post)({"register_name": str(name), "read_at": read_at or datetime.now(timezone.utc).isoformat()})


UNDELIVERED = "intake_undelivered"  # 서버 보류함에 넣을 때의 사유 글자
KEPT = "kept"  # 닿지 못했지만 서버 보류함에 넣었다 — 받는 곳이 이어받으므로 수집기가 다시 보낼 필요 없음


def send(job: dict, *, read_at: str | None = None, new_only: bool = False, post=None, client=None) -> dict:
    """글 1건을 받는 곳으로 보낸다. 밑줄 칸은 받는 곳이 정한 것(_company_from_text)만 보낸다. new_only = 수동 1건 저장(기존 공고·보류함을 건드리지 않음).
    못 보냈으면: client(DB 연결)가 있으면 서버 보류함(held)에 넣고 kept로, 없거나 넣지 못하면 쌓아 두고 retry로 답한다."""
    body = _body(job, read_at)
    if new_only:
        body["new_only"] = True  # 수동 1건 저장: 받는 곳이 그 글만 새 공고로 처리(기존 공고 보완·보류함 다시 확인 없음)
    out = _outcome(*(post or _post)(body)) if _key() else {"kind": RETRYABLE, "status": "no_receive_key"}  # 열쇠 없음 = 닿지 못한 글과 같은 길
    if out["kind"] == RETRYABLE:
        if client is not None:
            try:
                ingest_gateway.hold_job(client, body["job"], UNDELIVERED, "held", read_at=body["read_at"], undelivered=True)  # 보관을 다시 읽어 확인한 뒤에만 kept
                return {"kind": KEPT, "status": out["status"], "http": out.get("http", 0)}
            except ingest_gateway.HoldStoreError:
                pass  # 서버에 못 넣었으면 아래처럼 쌓아 두고 retry(수집기가 처리 완료로 세지 않음)
        _spool(body)
    return out


def resend(limit: int = RESEND_PER_RUN, *, post=None) -> dict:
    """쌓아 둔 글을 오래된 것부터 다시 보낸다(수집 실행 첫머리). 받는 곳이 답하지 않으면 거기서 멈춘다 — 남은 글은 그대로 다음 실행에."""
    counts = {"sent": 0, "refused": 0, "left": 0}
    folder = spool_dir()
    files = sorted(folder.glob("*.json"), key=lambda p: p.stat().st_mtime) if folder.is_dir() and _key() else []  # 열쇠 없으면 보내지 않고 남겨 둔다
    for i, path in enumerate(files):
        if i >= limit:
            break
        try:
            body = json.loads(path.read_text("utf-8"))
        except Exception:  # noqa: BLE001 — 깨진 파일은 다시 보낼 수 없다. 지우지 않고 이름만 바꿔 남긴다
            path.rename(path.with_suffix(".bad"))
            continue
        out = _outcome(*(post or _post)(body))
        if out["kind"] == RETRYABLE:
            break
        path.unlink()
        counts["sent" if out["kind"] == "done" else "refused"] += 1
    counts["left"] = len(list(folder.glob("*.json"))) if folder.is_dir() else 0
    return counts


HELD_RETRY_PER_RUN = 5  # 받는 곳 보류함 다시 확인 요청 상한(실행 한 번) — Python 보류함 다시 확인(한 번에 5건)과 같은 선


def retry_held(limit: int = HELD_RETRY_PER_RUN, *, company: str | None = None, post=None) -> tuple[list[str], str] | None:
    """받는 곳의 보류함 다시 확인(서버 retryHeld)을 부른다 — 묶음 {"retry_held": true}(글 없음), 답 200 {"retried": 처리 결과 또는 null}.
    company(보류함 회사 이름, 정확히 일치 — 수동 실행의 HOLD_ONLY)가 있으면 묶음에 {"company": 그 글자}를 그대로 더해 받는 곳도 그 회사 줄만 본다.
    null(다시 확인할 때가 된 줄 없음)이 나오면 멈추고, 아니면 limit번까지. (처리 결과 목록, 멈춘 사유 — 정상 끝은 '')를 돌려준다.
    받기 전용 열쇠가 없으면 None(부르지 않음). 원문·번호는 오가지 않는다(답의 처리 결과 글자만)."""
    if not _key():
        return None
    body: dict = {"retry_held": True, **({"company": company} if company else {})}
    done: list[str] = []
    for _ in range(limit):
        status, got = (post or _post)(body)
        if status != 200:
            return done, (str(got.get("error") or f"http_{status}") if status else "unreachable")
        retried = got.get("retried")
        if retried is None:
            break
        done.append(str(retried)[:40])
    return done, ""
