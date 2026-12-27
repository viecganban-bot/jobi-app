#!/usr/bin/env python3
"""Refresh one existing Facebook job through the approved ingest_job gateway.
This never inserts another post or changes manual approval fields. Run on trusted
GitHub Actions with server-side Supabase credentials, never on a user's PC.
"""
import argparse
import json
import re
import unicodedata
from crawl_facebook import is_facebook_row, parse_post, supabase
import ingest_gateway
from pin_guard import location_text_decision, merge_store_rows
from ingest_gateway import ingest_job

# 급여는 다시 수집이 쓰지 않는다(2026-11-01 Lee "읽는 규칙을 하나로" — src/lib/salaryReader.ts 한 곳).
FIELDS = ["title", "company", "location"]

def title_from_evidence(source_text: str, ocr_text: str, company: str) -> str:
    """Pick an evidenced recruitment headline, never a section heading or fabricated job name."""
    heading = re.compile(r"^(?:vị trí(?: tuyển dụng)?|cách nộp hồ sơ|địa (?:chỉ|điểm)(?: làm việc)?|thời gian(?: làm việc)?|lương|quyền lợi)\\s*[:：]?$", re.I)
    recruitment = re.compile(r"\\b(?:tìm đồng đội|tuyển dụng|cần tuyển|tuyển nhân viên|tuyển gấp)\\b", re.I)
    for evidence in (source_text, ocr_text):
        lines = [re.sub(r"^[^\\wÀ-ỹ]+|[^\\wÀ-ỹ]+$", "", line.strip()) for line in evidence.splitlines()]
        for line in lines:
            if 8 <= len(line) <= 120 and recruitment.search(line) and not heading.fullmatch(line):
                return line
    return ""




def refresh_fields(parsed: dict) -> list:
    """고칠 칸: 원문에서 읽은 값이 있는 칸만. 위치를 못 읽었으면 위치 칸은 빼서 기존 값을 지킨다."""
    return [k for k in FIELDS if k != "location" or str(parsed.get("location") or "").strip()]


def refresh_existing(job_id: int):
    if supabase is None:
        raise RuntimeError("Supabase server configuration unavailable")
    response = (supabase.table("local_jobs")
                .select("id,origin,admin_hidden,source_text,ocr_text,source_url,description,images,location")
                .eq("id", job_id).single().execute())
    old = response.data or {}
    if old.get("origin") != "crawler" or old.get("admin_hidden"):
        raise RuntimeError("Cannot refresh a non-crawler or admin-hidden job")
    text = old.get("source_text") or ""
    from_facebook = is_facebook_row(old)
    if not text or not from_facebook:
        raise RuntimeError("Not a preserved Facebook source post")
    group_location = ""
    parsed = parse_post({"text": text, "location": group_location, "images": old.get("images") or []})
    backed_title = title_from_evidence(text, old.get("ocr_text") or "", parsed.get("company") or "")
    if backed_title:
        parsed["title"] = backed_title
    if not parsed["title"] or not parsed["company"] or parsed["title"].endswith(":"):
        raise RuntimeError("Parsed title or company is missing or is only a heading")
    # 원문 주소는 위치 확인 서버의 주소 읽기 한 곳(src/lib/addressReader.ts)으로 읽는다(Lee 2026-11-07, 지도 조회 없음).
    # 원문에서 주소를 못 읽으면(예: sb-5942 HAIDILAO — 원문에 번지 없이 '[ HAIDILAO VINCOM BẮC NINH ]'만, 위치는 관리자 확정)
    # 위치 칸은 고치지 않고 기존 값을 그대로 둔다. 원문 근거 없는 위치를 쓰지 않는 원칙은 같고, 공고 하나 때문에 대기열 전체가 실패하지 않게 한다.
    read = ingest_gateway.READ_LOCATION(text, parsed.get("location") or "") or {}
    # 주소 읽기 서버에 닿지 못한 것은 '원문에 주소 없음'이 아니다 — 위치를 판정하지 않고 이 공고 다시 처리를 실패로 남긴다
    # (대기열이 오류를 기록하고 다음에 다시, 기존 재처리 구조). 기존 위치 글자·확정 좌표는 그대로.
    if read.get("reason") in ingest_gateway.HOOK_UNAVAILABLE:
        raise RuntimeError(f"location read unavailable ({read.get('reason')}): existing location kept, retry next run")
    parsed["location"] = str(read.get("location") or "").strip()
    # 이 공고의 지금 근무지 줄 — 조회 실패는 예외로 올라가 대기열이 기록한다('줄 없음'과 섞지 않음). 아래 지점 확인에도 같은 줄을 쓴다.
    current = (supabase.table("job_work_locations").select("raw_address,lat,lng,location_verified,point_authority")
               .eq("job_id", job_id).order("sort_order").execute()).data or []
    # 위치 글자를 바꿀지는 한 곳(pin_guard.location_text_decision) — 같은 지점·표기만 다름(W4b), 글의 다른 지점(지점별 독립 공고)이면 그대로.
    # 매장 목록은 원문에서 읽은 것(지도 조회 없음)이라 아래 지도 확인(PRECHECK)이 실패해도 판정이 바뀌지 않는다.
    source_stores = [str(x).strip() for x in (read.get("locations") or []) if str(x).strip()] or [parsed["location"]]
    decision = location_text_decision(old.get("location"), parsed["location"], current, source_stores)
    kept_confirmed, kept_branch = decision == "keep_confirmed", decision == "keep_branch"
    if decision != "update":
        parsed["location"] = ""
    # 매장이 여러 곳이면(Lee 2026-11-11 KRIK·MediaMart) 새 공고와 같은 위치 확인으로 '찾은 매장'을 더한다(못 찾은 매장은 안 넣음, 절대 원칙).
    # 기존 근무지 줄은 그대로 둔다(Codex #705): DB 입구는 받은 목록으로 근무지를 바꾸고 빠진 줄은 지우므로, 기존 줄을 앞에 넣고
    # 새로 찾은 매장만 뒤에 붙인다. 확인 실패면 예전 동작(위치 글자만).
    rows = []
    try:
        verdict = ingest_gateway.PRECHECK({"company": parsed.get("company") or "", "location": "", "source_text": text}) or {}
        found = [str(x).strip() for x in (verdict.get("stores") or []) if str(x).strip()][:5]
        if verdict.get("findable") is True and found:
            existing = current
            if len(existing) > 1:
                rows = merge_store_rows(existing, found)  # 전환 전 여러 지점 줄을 가진 기존 공고만 예전 방식 그대로
            else:
                # 지점별 독립 공고(Lee 2026-11-23): 이 공고는 지점 하나만 가진다. 같은 글의 다른 지점 공고는 받는 곳(api/intake)이
                # 같은 글을 다시 받을 때 새 지점으로 등록한다(intake-store discoverNewBranches — 새 공고 등록 입구는 받는 곳 하나, #1503).
                if not existing:
                    rows = [{"raw_address": found[0]}]
                    parsed["location"] = found[0]
    except Exception as exc:  # 위치 확인 서버 오류로 다시 처리를 막지 않는다(예전 동작 그대로)
        print(f"store precheck skipped: {type(exc).__name__}")
    fields = refresh_fields(parsed)
    if "location" not in fields:
        print("same branch, address notation differs: confirmed location kept" if kept_confirmed
              else "this job is another branch of the post: branch location kept" if kept_branch
              else "source has no readable address: existing location kept")
    # Source text is preserved. No user-written field value is applied.
    payload = {
        "channel": "crawler_facebook",
        "job_id": job_id,
        "refresh": True,
        "update_fields": fields,
        "source": "facebook",
        "source_url": old.get("source_url"),
        "source_text": text,
        "images": old.get("images") or [],
        **{k: parsed[k] for k in fields},
        **({"work_locations": rows} if rows else {}),
    }
    result = ingest_job(supabase, payload)
    if int(result) != job_id:
        raise RuntimeError(f"Unexpected job number returned: {result}")
    after = (supabase.table("local_jobs")
             .select("id,title,company,salary,location,active,admin_hidden")
             .eq("id", job_id).single().execute()).data
    if not after or after["id"] != job_id or after.get("admin_hidden"):
        raise RuntimeError("Refresh did not preserve existing job identity or admin protection")
    for key in fields:
        if after.get(key) != parsed[key]:
            raise RuntimeError(f"Refresh not persisted for {key}: expected source-backed field")
    print("ingest_job persisted all source-backed fields for existing job", job_id)
    print(json.dumps({"job_id": job_id, "updated": {k: after[k] for k in fields},
                      "active": after["active"]}, ensure_ascii=False))

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--job-id", type=int, required=True)
    args = p.parse_args()
    refresh_existing(args.job_id)
