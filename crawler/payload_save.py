"""수집 결과의 원본 보관과 받는 곳 넘기기 전 준비(#1503 8단계 — 예전 '수집원 공통 단건 등록'의 저장·확인 모드는 없앴다).

새 공고의 판정·보류·등록·공개는 받는 곳(api/intake) 한 곳이 한다. 이 파일에 남은 것:
  · prepare — 받는 곳으로 넘기기 전 준비(연락처가 있을 때만 업종 분류). 사이트 수집기(sites_extract.report)가 쓴다.
    연락처·공고 정책·필수 칸 판정은 받는 곳과 DB가 한다(여기서 따로 판정하지 않는다).
  · --archive-only — 판정·등록 없이 읽은 원본만 보관(ingest_gateway.archive_source, 비공개 research_artifacts 종류 crawl-source). 보관 실패는 실행 실패.
    Facebook 미리 보기(crawl-facebook-one dryrun)는 보관 전에 후보마다 지금 상태(새 글·등록된 공고·보류함·앞선 실행에서 수집·이번 실행에서 처음·조회 실패)를
    실행 요약에 표로 남긴다(preview_status — 참고용, 등록 판정·중복 방지는 받는 곳 그대로).

사용: python payload_save.py <payload.json> --archive-only
  payload.json = 공고 1건(객체)·{"items": [{route, reason, job}, …]}(sites_extract 추출 결과)·[{url, detail}]·{jobs}. 실행 번호는 SOURCE_RUN_ID.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

from classifier import classify, classify_subcategory, map_to_new_taxonomy
from job_criteria import has_contact


def prepare(payload: dict) -> dict:
    """받는 곳에 보낼 공고. 원문 칸은 바꾸지 않고 업종 칸만 더한다(연락처가 없으면 분류하지 않음 — 받는 곳이 보류함에 원문 보관)."""
    job = {k: v for k, v in payload.items() if not k.startswith("_")}
    job.setdefault("origin", "crawler")
    job["active"] = True
    job["admin_hidden"] = False
    if not has_contact(job):
        return job
    text = job.get("source_text") or job.get("description") or ""
    category = classify(job.get("title") or "", job.get("company") or "", text)
    sub = classify_subcategory(category, job.get("title") or "", job.get("company") or "", text)
    job["category"], job["subcategory"] = map_to_new_taxonomy(category, sub)
    return job


def _items_of(payload) -> list | None:
    """{items:[…]}이면 그 목록, 공고 1건(객체)이면 1건 목록, 그 밖은 None."""
    if isinstance(payload, dict) and isinstance(payload.get("items"), list):
        return payload["items"]
    return [{"route": "ingest", "reason": "", "job": payload}] if isinstance(payload, dict) else None


def _archive_items_of(payload) -> list | None:
    """원본 보관(--archive-only)이 받는 수집 결과 세 가지를 같은 목록 모양으로 — 수집기마다 따로 보관하는 코드를 두지 않는다.
      ① sites_extract 결과({items}·공고 1건) ② vieclam24h 상세 결과([{url, detail}], crawl.yml) — 정기 저장과 같은 build_job_record로 원문 칸을 만든다
      (처리 실패면 받은 상세 그대로) ③ Facebook 미리 보기({jobs}, crawl-facebook-one) — 받는 곳에 넘길 때와 같은 intake_payload(원문 주소·수집원 이름 포함)."""
    if isinstance(payload, list) and payload and all(isinstance(i, dict) and "url" in i and "detail" in i for i in payload):
        import crawl_topcv
        out = []
        for i in payload:
            try:
                job = crawl_topcv.build_job_record(i["url"], i["detail"], None)
                job = {k: v for k, v in job.items() if not k.startswith("_")}
            except Exception as exc:  # noqa: BLE001 — 처리 실패도 받은 상세는 원본으로
                job = {"source": "vieclam24h", "source_url": i["url"], "source_text": json.dumps(i["detail"], ensure_ascii=False, default=str)}
                print(f"  ::warning::상세 처리 실패 — 받은 상세 그대로 보관: {type(exc).__name__}")
            out.append({"route": "vieclam24h_detail", "reason": "", "job": job})
        return out
    if isinstance(payload, dict) and isinstance(payload.get("jobs"), list) and "items" not in payload:
        import crawl_facebook
        return [{"route": "facebook_dryrun", "reason": "", "post_key": j.get("fb_post_key"), "job": crawl_facebook.intake_payload(j)}
                for j in payload["jobs"] if isinstance(j, dict)]
    return _items_of(payload)


def _archive(client, job: dict, failures: list, **event) -> None:
    """원본 보관 + 처리 이력 1줄. 실패는 failures에 세고 계속(실행은 실패로 끝남)."""
    import ingest_gateway
    try:
        ingest_gateway.archive_source(client, job, {"run_id": os.getenv("SOURCE_RUN_ID", ""), **event})
    except Exception as exc:  # noqa: BLE001
        print(f"  ::error::원본 보관 실패: {str(exc)[:200]}")
        failures.append(job.get("source_id"))


# ── 미리 보기 후보 상태(대표 2026-12-14) ─────────────────────────────────────────────────────────────
# 대표가 Facebook 미리 보기를 돌렸을 때 후보마다 '새 글인지·이미 등록된 공고인지·보류함에 있는지·전에 수집만 했는지'를 SQL 없이 보게 한다.
# 새 조회 규칙을 만들지 않는다: 등록된 공고 = 받는 곳의 같은 공고 판정(api/_lib/intake-store.ts findKnown)과 같은 파이썬 한 곳
# (ingest_gateway.load_existing_lookup_maps·match_existing_row + 같은 원문의 다른 지점은 다른 공고 — pin_guard.same_location).
# 보류함(location-hold)·원본 보관(crawl-source)은 원문 주소(payload.source_url)로, 주소가 없으면 같은 줄 이름(_hold_name)으로 찾는다.
# 이번 실행의 보관 줄을 '앞선 수집'으로 착각하지 않게 보관 전에 묻고, 보관 이력의 실행 번호(SOURCE_RUN_ID)로 한 번 더 가른다(같은 실행 다시 돌리기).
# 조회 실패는 '새 글'이 아니라 unknown. 참고용이며 실제 등록의 중복 판정·보류·공개는 받는 곳·DB가 그대로 한다.
PREVIEW_STATUS = {
    "new": "새 글(등록·보류·수집 기록 없음)",
    "known_job": "이미 등록된 공고",
    "hold": "보류함에 있음",
    "collected_earlier": "앞선 실행에서 수집만 함(미등록)",
    "this_run": "이번 미리 보기 실행에서 처음 수집",
    "unknown": "조회 실패(판정 못 함)",
}
_POST_KEY = re.compile(r"[a-z]+:[A-Za-z0-9_-]{1,40}")


def _site_origin(url: str) -> str | None:
    """원문 주소의 사이트 앞부분(받는 곳 sourceOrigin과 같은 모양: 프로토콜과 사이트 이름까지)."""
    import urllib.parse
    parts = urllib.parse.urlsplit(url or "")
    return f"{parts.scheme.lower()}://{parts.netloc}/" if parts.scheme and parts.netloc else None


def _artifact_rows(client, kind: str, job: dict) -> list:
    import ingest_gateway as ig
    q = client.table("research_artifacts").select("meta").eq("kind", kind)
    q = q.eq("payload->>source_url", job["source_url"]) if job.get("source_url") else q.eq("name", ig._hold_name(job))
    return q.execute().data or []


def _earlier_run(meta: dict, run_id: str) -> bool:
    """보관 줄이 앞선 실행의 것인가 — 이력의 실행 번호가 이번 실행과 다른 줄이 하나라도 있으면(번호 없는 예전 이력도 앞선 것)."""
    history = (meta or {}).get("history") or []
    return not run_id or not history or any(str(e.get("run_id") or "") != run_id for e in history)


def preview_status(items: list, *, client, run_id: str = "") -> list[dict]:
    """후보마다 {post_key, status, job_id, hold}. 원문·연락처·주소·회사 이름은 돌려주지 않는다(공개 로그)."""
    import ingest_gateway as ig
    from pin_guard import same_location
    jobs = [(it or {}).get("job") or {} for it in items]
    origin = next((o for o in (_site_origin(j.get("source_url")) for j in jobs) if o), None)
    try:
        maps = ig.load_existing_lookup_maps(client, str(jobs[0].get("source") or "facebook") if jobs else "facebook", origin=origin)
    except Exception as exc:  # noqa: BLE001 — 기존 공고를 못 읽으면 누구도 '새 글'이라 할 수 없다
        print(f"  ::warning::미리 보기 상태 — 기존 공고 조회 실패({type(exc).__name__}): 모든 후보 unknown")
        maps = None
    out = []
    for it, job in zip(items, jobs):
        key = str((it or {}).get("post_key") or "")
        row = {"post_key": key if _POST_KEY.fullmatch(key) else "(키 없음)", "status": "unknown", "job_id": None, "hold": None}
        out.append(row)
        if maps is None:
            continue
        known = ig.match_existing_row(job, *maps)
        src = ig.canonical_source_url(job.get("source_url"))
        if known and src and ig.canonical_source_url(known.get("source_url")) == src and not same_location(job.get("location"), known.get("location")):
            known = None  # 같은 원문의 다른 지점은 다른 공고(「지점별 독립 공고」, 받는 곳 findKnown과 같음)
        if known:
            row["job_id"] = known.get("id")
        try:
            holds = _artifact_rows(client, ig.HOLD_KIND, job)
            sources = _artifact_rows(client, ig.SOURCE_KIND, job)
        except Exception as exc:  # noqa: BLE001
            print(f"  ::warning::미리 보기 상태 — 보류함·보관 조회 실패({type(exc).__name__}): {row['post_key']}")
            row["status"] = "known_job" if known else "unknown"
            row["hold"] = "?"
            continue
        row["hold"] = ",".join(sorted({str((h.get("meta") or {}).get("status") or "?") for h in holds})) or None
        row["status"] = ("known_job" if known else "hold" if holds else
                         "collected_earlier" if any(_earlier_run(s.get("meta"), run_id) for s in sources) else
                         "this_run" if sources else "new")
    return out


def report_preview_status(rows: list[dict]) -> None:
    """후보마다 로그 한 줄 + 실행 요약 표(GITHUB_STEP_SUMMARY가 있을 때). 게시물 키·상태·공고 번호·보류 상태만."""
    lines = [f"## 미리 보기 후보 상태: {len(rows)}건 (참고용 — 실제 중복·보류 판정은 받는 곳)", "",
             "| 게시물 키 | 상태 | 공고 번호 | 보류함 상태 |", "|---|---|---|---|"]
    for r in rows:
        job_id, hold = r.get("job_id") or "-", r.get("hold") or "-"
        print(f"  후보 상태: {r['post_key']} · {r['status']} · 공고 {job_id} · 보류함 {hold}")
        lines.append(f"| {r['post_key']} | {r['status']} ({PREVIEW_STATUS[r['status']]}) | {job_id} | {hold} |")
    counts = {s: sum(r["status"] == s for r in rows) for s in PREVIEW_STATUS}
    lines += ["", " · ".join(f"{s} {n}" for s, n in counts.items() if n) or "후보 없음"]
    print("후보 상태 합계: " + lines[-1])
    path = os.getenv("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")


def archive_only(items: list, *, client) -> int:
    """판정·등록 없이 읽은 원본 전부를 보관한다(수집 직후·지난 실행 보관). 로그에는 원문·원본 주소를 찍지 않는다(공개 저장소).
    Facebook 미리 보기 후보는 보관 전에 지금 상태를 먼저 남긴다(preview_status — 이번 보관 줄이 섞이지 않게)."""
    if any((it or {}).get("route") == "facebook_dryrun" for it in items):
        report_preview_status(preview_status(items, client=client, run_id=os.getenv("SOURCE_RUN_ID", "")))
    failures: list = []
    for it in items:
        job = (it or {}).get("job") or {}
        if not str(job.get("source_text") or "").strip():
            print(f"  ::warning::원문 없음 — 보관 안 함: {str(job.get('source_id') or '')[:40]}")
            failures.append(job.get("source_id"))
            continue
        before = len(failures)
        _archive(client, job, failures, stage="collected", route=(it or {}).get("route"), reason=(it or {}).get("reason"))
        if len(failures) == before:
            import hashlib
            import ingest_gateway
            ok = ingest_gateway.source_stored(client, job)
            # 대조용 줄(공개 로그): 수집원·원본 번호·글자 수·원문 해시 앞 12자만 — 원문·원본 주소는 찍지 않는다.
            print(f"  보관 {'확인' if ok else '확인 실패'}: {job.get('source')}:{str(job.get('source_id') or '')[:40]}"
                  f" · {len(str(job.get('source_text')))}자 · sha256 {hashlib.sha256(str(job.get('source_text')).encode('utf-8')).hexdigest()[:12]}")
            if not ok:
                failures.append(job.get("source_id"))
    print(f"원본 보관: {len(items) - len(failures)}/{len(items)}건" + (f" · 실패 {len(failures)}" if failures else ""))
    return 0 if not failures else 3


def _client():
    """원본 보관 연결(열쇠가 있을 때만 — 확인 모드·시험은 불필요). 없으면 오류를 찍고 None."""
    url, key = os.getenv("SUPABASE_URL", ""), os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    if not (url and key):
        print("::error::저장 열쇠 없음(SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY)")
        return None
    from supabase import create_client
    return create_client(url, key)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("payload")
    ap.add_argument("--archive-only", action="store_true", required=True)  # 보관만 한다(예전 확인 모드는 없앰) — 부르는 워크플로의 인자 그대로
    a = ap.parse_args(argv)
    with open(a.payload, encoding="utf-8") as f:
        payload = json.load(f)
    archive_items = _archive_items_of(payload)
    if archive_items is None:
        print("::error::보관할 수집 결과 형식이 아님({items}·공고 1건·[{url, detail}]·{jobs})")
        return 1
    client = _client()
    return archive_only(archive_items, client=client) if client else 1


if __name__ == "__main__":
    sys.exit(main())
