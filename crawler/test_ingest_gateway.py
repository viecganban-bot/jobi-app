"""크롤러 쪽에 남은 등록 입구 포장 시험(#1503 8단계 뒤): 새 공고는 받는 곳(api/intake) 한 곳이 처리하고, 이 포장은
기존 공고 고치기·보류함 보관·판단 보류 다시 판정·지정한 한 줄을 받는 곳 차례 맨 앞에 세우기·원본 보관·전환 스위치만 한다. 네트워크 없이 판정을 넣는다.
새 공고의 위치 확인·AI 판독·지점 나누기·보류 재확인 등록 시험은 받는 곳 시험(api/_intake-store.test.ts·src/lib/intakeEngine.test.ts·scripts/ops/intake-flow-e2e.mjs)에 있다."""
from __future__ import annotations

import copy
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ingest_gateway as g  # noqa: E402
from source_fields import rule_code  # noqa: E402

TEST_PHONE = "0912345678"  # 시험용 가짜 연락처
OLD = "2000-01-01T00:00:00+00:00"
NO_REGISTER = lambda c: [n for n, _ in c.calls] == []  # noqa: E731 — 이 포장은 보류 줄을 등록하지 않는다(입구를 부르지 않음)


class HoldClient:
    """보류함(research_artifacts)을 흉내 내는 가짜 저장소 — 지우기 기능이 없다(지우면 시험이 실패하도록)."""

    def __init__(self):
        self.rows = {}
        self.sources = {}  # 수집 원본 보관(crawl-source) 줄 — 보류함과 같은 표, 다른 종류(같은 이름이어도 다른 줄)
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        return type("Q", (), {"execute": lambda _s: type("R", (), {"data": 90 + len(self.calls)})()})()

    def table(self, name):
        assert name == "research_artifacts", name
        outer = self

        class T:
            def __init__(self):
                self.op, self.filters, self.data = None, {}, None

            def upsert(self, row, on_conflict=None, ignore_duplicates=False):
                assert on_conflict == "kind,name" and ignore_duplicates is True, "이미 있는 보류 줄은 덮어쓰지 않는다"
                self.op, self.data = "upsert", row
                return self

            def in_(self, k, v):
                self.filters[k] = list(v)
                return self

            def lt(self, k, v):
                self.filters[k + "<"] = v
                return self

            def update(self, data):
                self.op, self.data = "update", data
                return self

            def select(self, _cols):
                self.op = "select"
                return self

            def eq(self, k, v):
                self.filters[k] = v
                return self

            def order(self, c):
                self.filters["order"] = c
                return self

            def limit(self, _n):
                return self

            def execute(self):
                if (self.data or {}).get("kind") == g.SOURCE_KIND or self.filters.get("kind") == g.SOURCE_KIND:
                    if self.op == "upsert":
                        outer.sources.setdefault(self.data["name"], dict(self.data))
                    elif self.op == "update":
                        outer.sources[self.filters["name"]]["meta"] = self.data["meta"]
                    else:
                        return type("R", (), {"data": [r for n, r in outer.sources.items() if n == self.filters["name"]]})()
                    return type("R", (), {"data": []})()
                if self.op == "upsert":
                    outer.rows.setdefault(self.data["name"], dict(self.data))
                    return type("R", (), {"data": [self.data]})()
                if self.op == "update":
                    outer.rows[self.filters["name"]]["meta"] = self.data["meta"]
                    if "payload" in self.data:
                        outer.rows[self.filters["name"]]["payload"] = self.data["payload"]
                    return type("R", (), {"data": []})()
                held = [r for r in outer.rows.values() if r["meta"].get("status") in self.filters["meta->>status"]
                        and r["meta"].get("next_at", "") < self.filters["meta->>next_at<"]]
                if self.filters.get("order") == "meta->>next_at":
                    held.sort(key=lambda r: r["meta"].get("next_at", ""))
                return type("R", (), {"data": held})()

        return T()


def run_trace_line():
    """위치 근거 한 줄(#1086 운영 실증, Lee 2026-11-27): 근거 종류와 외부 호출 시도 횟수만 — 주소·회사·키는 담지 않는다."""
    v = {"findable": True, "location": "Số 1 Lô A, KCN X", "company": "Công ty ABC",
         "trace": {"source": "site_memory", "external_attempts": {"vietmap": 0, "goong": 0, "google": 0}}}
    line = g.trace_line(v)
    assert line == "📍 위치 확인 근거: site_memory — 외부 호출 시도 VietMap 0·Goong 0·Google 0", line
    assert "KCN" not in line and "ABC" not in line, "주소·회사는 로그에 남기지 않는다"
    assert "Google 2" in g.trace_line({"trace": {"source": "google", "external_attempts": {"google": 2}}})
    assert g.trace_line({"findable": True}) == "" and g.trace_line({"trace": {"source": ""}}) == "" and g.trace_line({"trace": "x"}) == "", "trace 없으면 빈 글자(옛 서버 응답 호환)"
    # 못 찾은 이유 코드(단계:이유 꼴만) — 주소·회사 같은 글자는 출력하지 않는다
    why = g.trace_line({"trace": {"source": "none", "external_attempts": {}, "reasons": ["google:not_configured", "Số 1 KCN X", "vietmap:no_verified_match"]}})
    assert why == "📍 위치 확인 근거: none — 외부 호출 시도 VietMap 0·Goong 0·Google 0 — 사유 google:not_configured,vietmap:no_verified_match", why
    assert g.trace_line(None) == ""  # type: ignore[arg-type]
    print("trace line: 근거·외부 호출 시도만, 주소·회사 없음, 옛 응답 호환 통과")


def run_new_job_goes_to_intake():
    """새 공고는 어떤 수집원이든 이 포장이 처리하지 않는다(등록·보류·조회 0번) — 받는 곳 한 곳. 기존 공고 고치기는 입구로 간다."""
    for source in ("muaban", "facebook", "topcv", "chotot", "vieclam24h", "site3", "korea_facebook", None):
        client = HoldClient()
        try:
            g.ingest_job(client, {"source": source, "source_url": "https://example.invalid/x-id9.html", "title": "t", "company": "C", "employer_phone": TEST_PHONE, "source_text": "x"})
            raise AssertionError(f"새 공고를 옛 포장이 처리함: {source}")
        except g.SwitchedToIntake as exc:
            assert rule_code(exc) is None, "규칙 거부로 세면 수집기가 그 글을 처리 완료로 표시한다"
        assert client.calls == [] and not client.rows and not client.sources, f"DB 호출·보관 0번이어야 함: {source}"
    # 기존 공고 고치기: 입구에 공고 번호·고칠 칸과 함께
    client = HoldClient()
    got = g.ingest_job(client, {"title": "새 제목", "source": "facebook", "source_text": "x"}, job_id=7, update_fields=["title"])
    (name, params), = client.calls
    assert got > 0 and name == "ingest_job" and params["p"]["job_id"] == 7 and params["p"]["update_fields"] == ["title"] and params["p"]["refresh"] is True, client.calls
    assert g.refresh_job(HoldClient(), {"source": "vieclam24h", "source_url": "u", "source_text": "t"}, 9, {"salary": "1"}) > 0
    print("새 공고는 받는 곳만, 기존 공고 고치기는 입구로 통과")


def run_refresh_failure_keeps_source():
    """다시 수집이 예외로 끝나면 DB가 이번 원문 기록까지 되돌린다 → 원본을 crawl-source에 보관하고 그대로 다시 올린다. 보관까지 실패하면 규칙 코드 없는 SourceStoreError."""
    class Gate(HoldClient):
        def rpc(self, name, params):
            self.calls.append((name, params))
            raise RuntimeError("ingest: 다시 수집 대상 공고 7 없음")

    base = {"title": "Công nhân", "company": "CTY B", "source": "facebook", "source_url": "https://example.invalid/p/31", "source_text": "ORIGINAL 31"}
    c = Gate()
    try:
        g.ingest_job(c, dict(base), job_id=7, update_fields=["title"])
        raise AssertionError("예외가 올라와야 함")
    except RuntimeError:
        pass
    (row,) = c.sources.values()
    assert row["payload"]["source_text"] == "ORIGINAL 31" and row["meta"]["history"][-1]["outcome"] == "refresh_failed", row

    class NoStore(Gate):
        def table(self, name):
            raise RuntimeError("db down")
    try:
        g.ingest_job(NoStore(), dict(base), job_id=7, update_fields=["title"])
        raise AssertionError("예외가 올라와야 함")
    except g.SourceStoreError as exc:
        assert rule_code(exc) is None
    print("다시 수집 실패: 원본 보관, 보관 실패는 처리 완료로 세지 않음 통과")


def run_hold_job_stored():
    """보류함 보관: 원문·출처·사유가 비공개로 남고 같은 글은 한 줄(덮어쓰지 않음). 판단 보류는 하루 뒤, 회사 이름 미확정은 7일 뒤, 그 밖은 바로 다시 볼 차례.
    관리자 숨김 표시가 있는 글은 보류하지 않고 원본만 보관한다. 보관 실패는 HoldStoreError(수집기가 그 글을 본 글로 표시하지 않음)."""
    c = HoldClient()
    job = {"employer_phone": TEST_PHONE, "title": "Tuyển gấp", "company": "Cty A", "location": "Bắc Ninh", "source_url": "https://example.invalid/r",
           "source_text": "Tuyển gấp 5 bạn. Không có số", "description": "[source:facebook] Tuyển gấp 5 bạn", "_company_from_text": True, "_poster_text": "x"}
    g.hold_job(c, job, "연락처 없음", g.REVIEW_STATUS)
    (row,) = c.rows.values()
    assert row["meta"]["status"] == g.REVIEW_STATUS == "review" and row["meta"]["reason"] == "연락처 없음" and row["meta"]["next_at"] > g._now(), row["meta"]
    assert row["payload"]["source_text"] == job["source_text"] and row["payload"]["source_url"] == job["source_url"], "원문·출처 보존"
    assert row["payload"].get("_company_from_text") is True and "_poster_text" not in row["payload"], "회사 이름을 원문에서 읽으라는 표시만 남기고 내부 칸은 뺀다"
    assert c.calls == [], "보존만 한다 — 입구(공고 목록)를 부르지 않는다"
    g.hold_job(c, job, "다른 사유", g.REVIEW_STATUS)
    assert len(c.rows) == 1 and next(iter(c.rows.values()))["meta"]["reason"] == "연락처 없음", "같은 글은 한 줄(덮어쓰지 않음)"
    c = HoldClient()
    g.hold_job(c, {**job, "source_url": "https://example.invalid/h"}, "google_quota")
    g.hold_job(c, {**job, "source_url": "https://example.invalid/u"}, "company_unconfirmed", "unfound")
    by = {r["meta"]["reason"]: r["meta"] for r in c.rows.values()}
    assert by["google_quota"]["status"] == "held" and by["google_quota"]["next_at"] <= g._now() and by["company_unconfirmed"]["next_at"] > g._after(6), by
    # 지점별 독립 공고: 같은 원문의 지점은 지점마다 한 줄
    assert g._hold_name({**job, "branch_location": "A"}) != g._hold_name({**job, "branch_location": "B"}) != g._hold_name(job)
    # 원문 주소가 없는 글도 지점마다 한 줄(2026-12-16 감사 F1) — 지점이 없는 줄의 이름은 예전 그대로
    bare = {k: v for k, v in job.items() if k != "source_url"}
    assert len({g._hold_name({**bare, "branch_location": "A"}), g._hold_name({**bare, "branch_location": "B"}), g._hold_name(bare)}) == 3
    assert g._hold_name(bare) == hashlib.sha256(json.dumps([bare.get("source"), bare.get("source_id"), bare.get("title"), bare.get("company"), bare.get("source_text")],
                                                           ensure_ascii=False, default=str).encode("utf-8")).hexdigest()
    # 숨김 표시: 보류하지 않고 원본만
    c = HoldClient()
    g.hold_job(c, {**job, "admin_hidden": True}, "x")
    assert not c.rows and list(c.sources.values())[0]["meta"]["history"][-1]["outcome"] == "not_held_hidden"

    class Down(HoldClient):
        def table(self, name):
            raise RuntimeError("db down")
    try:
        g.hold_job(Down(), job, "x")
        raise AssertionError("보관 실패는 예외")
    except g.HoldStoreError as exc:
        assert rule_code(exc) is None
    print("보류함 보관: 상태·다음 확인 시각·한 줄·숨김 제외·보관 실패 통과")


def run_review_recheck():
    """판단 보류(Lee 2026-11-22): 다시 볼 때마다 지금의 판정 코드로 다시 판정한다 — 명백한 부적합이면 종결(줄은 남김), 아직 못 정하면 하루 뒤 다시,
    허용이면 받는 곳 차례(held, 지금 다시 볼 것)로 넘긴다. 이 포장은 위치를 묻지도 등록하지도 않는다(받는 곳 한 곳, #1503 8단계)."""
    saved_checkers, pre = dict(g.REVIEW_RECHECK), g.PRECHECK
    g.REVIEW_RECHECK.clear()
    asked = []
    g.PRECHECK = lambda j: asked.append(j) or {"findable": True, "location": "KCN"}
    try:
        def tagged(name, **extra):
            return {"employer_phone": TEST_PHONE, "title": name, "company": f"Cty {name}", "location": "Bắc Ninh", "description": "[source:facebook] Tuyển " + name,
                    "source_text": f"Cty {name} tuyển {name}", "source_url": f"https://example.invalid/{name}", **extra}

        def held(c, job, reason="incomplete_role_evidence", status=None):
            g.hold_job(c, job, reason, status or g.REVIEW_STATUS)
            row = c.rows[g._hold_name(job)]
            row["meta"]["next_at"] = OLD
            return row

        # ① 아직 못 정함: 보류 유지, 하루 뒤로
        c = HoldClient()
        row = held(c, tagged("a"))
        g.REVIEW_RECHECK["facebook"] = lambda payload: (payload, "still_vague", False)
        out = g.retry_held(c)
        assert out["review"] == 1 and NO_REGISTER(c) and asked == [], (out, c.calls, asked)
        assert row["meta"]["status"] == "review" and row["meta"]["reason"] == "still_vague" and row["meta"]["next_at"] > g._now() and row["meta"]["attempts"] == 1, row["meta"]
        # ② 명백한 부적합: 종결(rejected), 줄은 남음, 끝난 줄은 다시 보지 않음
        row["meta"]["next_at"] = OLD
        g.REVIEW_RECHECK["facebook"] = lambda payload: (payload, "dedicated_debt_collection", True)
        out = g.retry_held(c)
        assert out["rejected"] == 1 and row["meta"]["status"] == "rejected" and row["meta"]["reason"] == "dedicated_debt_collection" and len(c.rows) == 1, (out, row["meta"])
        assert row["meta"]["history"][-1]["status"] == "review", "이전 상태는 이력에"
        assert not any(g.retry_held(c).values()), "끝난 줄은 다시 보지 않는다"
        # ③ 허용으로 풀림: 받는 곳 차례(held·review_cleared·지금 다시 볼 것), 다시 읽은 칸은 보류함 원본에 반영, 등록·위치 확인 없음
        c = HoldClient()
        rowb = held(c, tagged("b"), "professional_incentive_sales")
        g.REVIEW_RECHECK["facebook"] = lambda payload: ({**payload, "title": "Tuyển b (다시 읽음)"}, None, False)
        out = g.retry_held(c)
        assert out["held"] == 1 and NO_REGISTER(c) and asked == [], (out, c.calls)
        assert (rowb["meta"]["status"], rowb["meta"]["reason"], "job_id" in rowb["meta"]) == ("held", "review_cleared", False) and rowb["meta"]["next_at"] <= g._now(), rowb["meta"]
        assert rowb["payload"]["title"] == "Tuyển b (다시 읽음)", "다시 읽은 칸이 보류함 원본에 남는다"
        assert not any(g.retry_held(c).values()), "풀린 줄(held)은 받는 곳 몫 — 이 포장은 다시 건드리지 않는다"
        # ④ 판정이 풀려도 연락처가 없으면 넘기지 않고 판단 보류(no_contact)로 — 그 뒤로는 받는 곳이 다시 확인한다(수집기 판정 코드가 필요 없다)
        c = HoldClient()
        rown = held(c, tagged("n", employer_phone=""))
        g.REVIEW_RECHECK["facebook"] = lambda payload: (payload, None, False)
        out = g.retry_held(c)
        assert out["review"] == 1 and rown["meta"]["reason"] == g.NO_CONTACT_REASON and rown["meta"]["next_at"] > g._now(), rown["meta"]
        rown["meta"]["next_at"] = OLD
        assert not any(g.retry_held(c).values()) and rown["meta"]["attempts"] == 1, "연락처 없는 판단 보류 줄은 대상이 아니다"
        # ⑤ 판정은 보류를 만든 소스의 함수만 한다 — 함수가 하나도 없으면 아무 줄도 건드리지 않고, 다른 소스 함수만 있으면 보류 유지(checker_unavailable)
        g.REVIEW_RECHECK.clear()
        c = HoldClient()
        rowe = held(c, tagged("e"), "직무 불분명")
        rowf = held(c, {**tagged("f"), "description": "Tuyển f"}, "google_quota", "held")
        assert not any(g.retry_held(c, limit=10).values()) and rowe["meta"]["attempts"] == 0 and rowf["meta"]["attempts"] == 0, "건드리지 않음(위치 보류 줄은 받는 곳 몫)"
        g.REVIEW_RECHECK["other"] = lambda payload: (payload, None, False)
        g.retry_held(c, limit=10)
        assert (rowe["meta"]["status"], rowe["meta"]["reason"]) == ("review", "checker_unavailable") and rowf["meta"]["attempts"] == 0 and NO_REGISTER(c), rowe["meta"]
        # ⑥ 기간이 지난 보류(14일)는 종결(expired), 줄은 남음
        c = HoldClient()
        rowd = held(c, tagged("d"))
        rowd["meta"]["held_at"] = OLD
        g.REVIEW_RECHECK["facebook"] = lambda payload: (payload, None, False)
        out = g.retry_held(c)
        assert out["expired"] == 1 and rowd["meta"]["status"] == "expired" and NO_REGISTER(c), (out, rowd["meta"])
        # ⑦ 판정 코드 오류: 하루 뒤로 미루고 이번 실행은 멈춤, 같은 줄이 상한만큼 오류면 종결(줄은 남김)
        c = HoldClient()
        rowx = held(c, tagged("x"))
        rowy = held(c, tagged("y"))
        rowy["meta"]["next_at"] = "2000-01-02T00:00:00+00:00"
        def boom(payload):
            raise RuntimeError("checker crashed")
        g.REVIEW_RECHECK["facebook"] = boom
        g.retry_held(c, limit=10)
        assert rowx["meta"]["reason"] == "retry_error" and rowx["meta"]["errors"] == 1 and rowx["meta"]["next_at"] > g._now() and rowy["meta"]["attempts"] == 0, (rowx["meta"], rowy["meta"])
        for _ in range(g.RETRY_ERROR_LIMIT - 1):
            rowx["meta"]["next_at"] = OLD
            rowy["meta"]["next_at"] = "2999-01-01T00:00:00+00:00"
            g.retry_held(c, limit=10)
        assert (rowx["meta"]["status"], rowx["meta"]["reason"]) == ("rejected", "retry_error_limit") and len(c.rows) == 2, rowx["meta"]
        # 수집 실행마다 한 번만
        g._HOLDS_RETRIED = False
        assert g.retry_held_once(HoldClient()) is not None and g.retry_held_once(HoldClient()) is None
    finally:
        g.PRECHECK = pre
        g.REVIEW_RECHECK.clear()
        g.REVIEW_RECHECK.update(saved_checkers)
        g._HOLDS_RETRIED = True
    print("판단 보류 다시 판정: 유지·종결·받는 곳으로 넘김·연락처 없음·판정 함수 없음·만료·오류 상한 통과")


def run_retry_only():
    """Lee 2026-11-29·11-30 단건 승인: only(회사 이름 정확히 일치)면 다음 확인 날짜와 무관하게 그 한 줄만 받는 곳의 다시 확인 맨 앞에 세운다 — 다른 줄은 그대로(상태·확인 횟수 불변),
    0개거나 2개 이상이면 아무것도 하지 않는다. 등록은 받는 곳이 다음 글을 받을 때 한다(이 포장은 입구를 부르지 않는다)."""
    c = HoldClient()
    def seed(name, company, url, title="t", text="Tuyển", **meta):
        c.rows[name] = {"name": name, "payload": {"employer_phone": TEST_PHONE, "title": title, "company": company, "location": "Bắc Ninh", "source": "facebook", "source_url": url, "source_text": text},
                        "meta": {"status": "unfound", "reason": "company_unconfirmed", "attempts": 1, "checks": 1, "held_at": g._now(), "next_at": "2999-01-01T00:00:00+00:00", **meta}}
    seed("a", "SIÊU THỊ ĐIỆN MÁY MEDIAMART", "https://example.invalid/a")
    seed("b", "Cty B", "https://example.invalid/b")
    seed("c", "Cty C", "https://example.invalid/c", next_at=OLD)
    other_before = copy.deepcopy({k: c.rows[k] for k in ("b", "c")})
    assert not any(g.retry_held(c).values()) and c.rows["a"]["meta"]["attempts"] == 1, "자동 실행은 위치 보류·못 찾음 줄을 건드리지 않는다(받는 곳 몫)"
    out = g.retry_held(c, only="  siêu thị điện máy mediamart ")
    a = c.rows["a"]["meta"]
    assert out["unfound"] == 1 and (a["status"], a["next_at"], a["attempts"]) == ("unfound", g.HANDED_FIRST, 2) and "recovering" not in a and NO_REGISTER(c), (out, a)
    assert {k: c.rows[k] for k in ("b", "c")} == other_before, "다른 줄은 바뀌지 않음"
    seed("d", "Cty B", "https://example.invalid/d")
    for who in ("cty b", "없는 회사"):
        assert not any(g.retry_held(c, only=who).values()) and NO_REGISTER(c), who
    # 회사 칸이 옛 규칙이 잘못 읽은 이름이어도 제목·원문의 실제 회사 이름(성조·대소문자·띄어쓰기만 다름)으로 한 줄을 찾는다(Lee 2026-12-09). 여러 줄이면 모호 → 처리 안 함
    c = HoldClient()
    seed("h", "Tuyển nhân viên phục vụ", "https://example.invalid/h", "Tuyển dụng nhân viên", "Nhà hàng HAIDILAO tuyển phục vụ tại Hà Nội")
    seed("j", "Cty khác", "https://example.invalid/j", "Tuyển bốc xếp", "Công ty JANGWON VINA tuyển công nhân")
    assert g.retry_held(c, only="Haidilao")["unfound"] == 1 and c.rows["h"]["meta"]["next_at"] == g.HANDED_FIRST and c.rows["j"]["meta"]["attempts"] == 1
    seed("k", "Cty khác 2", "https://example.invalid/k", "Tuyển phục vụ", "Haidilao Hà Đông tuyển")
    seed("m", "Cty khác 3", "https://example.invalid/m", "Tuyển phục vụ 2", "HAIDILAO Cầu Giấy tuyển")
    c.rows["h"]["meta"]["next_at"] = "2999-01-01T00:00:00+00:00"
    assert not any(g.retry_held(c, only="haidilao").values())
    assert [r["name"] for r in g._select_hold_only([c.rows["j"]], "JANGWON vina")] == ["j"]
    assert [r["name"] for r in g._select_hold_only([{"name": "x", "payload": {"company": "Cơm Thố Hà Nội"}}], "com tho ha noi")] == ["x"]
    # 종결 줄 복구(Lee 2026-11-30 #1271): 옛 규칙이 영구 종결한 회사 이름 미확정 줄만, 공고가 아직 없고 복구 2번까지 — 받는 곳이 숨김으로 등록하게 표시(recovering)하고 못 찾음(지도에 새로 묻는 줄)으로 세운다
    c = HoldClient()
    seed("r", "Cty R", "https://example.invalid/r", status="rejected")
    seed("e", "Cty E", "https://example.invalid/e", status="expired", recoveries=2)
    seed("n", "Cty N", "https://example.invalid/n", status="rejected", reason="not_found")
    seed("g", "Cty G", "https://example.invalid/g", status="rejected", job_id=5)
    out = g.retry_held(c, only="cty r")
    r = c.rows["r"]["meta"]
    assert (r["status"], r["recovering"], r["recoveries"], r["next_at"]) == ("unfound", True, 1, g.HANDED_FIRST) and r.get("recovered_at") and NO_REGISTER(c), r
    for who in ("cty e", "cty n", "cty g"):
        assert not any(g.retry_held(c, only=who).values()), f"복구 대상 아님: {who}"
    # 기간(30일)이 지난 줄은 지정해도 만료
    seed("o", "Cty O", "https://example.invalid/o", held_at=OLD)
    assert g.retry_held(c, only="cty o")["expired"] == 1 and c.rows["o"]["meta"]["status"] == "expired"
    print("retry_held only: 지정한 한 줄만 받는 곳 차례 맨 앞에, 모호한 지정·다른 줄은 그대로, 종결 줄 복구 표시 통과")




def run_match_other_post():
    """같은 공고 판정(2026-12-16 감사 F6): 양쪽 원문 글 주소가 있고 서로 다르면 제목·회사·위치가 같아도 다른 글(새 공고). 한쪽 주소가 없으면 예전대로 대조."""
    row = {"id": 5, "title": "Thợ hàn", "company": "Hàn Việt", "location": "KCN Yên Phong, Bắc Ninh", "source_url": "https://muaban.net/d-id5.html"}
    old = {"id": 6, "title": "Bảo vệ", "company": "An Ninh", "location": "KCN Quế Võ, Bắc Ninh", "source_url": None}
    by_url = {g.canonical_source_url(r["source_url"]): r for r in (row, old) if r["source_url"]}
    by_key = {g.existing_branch_key(r): r for r in (row, old)}
    probe = {k: row[k] for k in ("title", "company", "location")}
    assert g.match_existing_row({**probe, "source_url": "https://muaban.net/e-id6.html"}, by_url, by_key) is None, "다른 글 주소 → 다른 공고"
    assert g.match_existing_row({**probe, "location": "Bắc Ninh", "source_url": "https://muaban.net/e-id6.html"}, by_url, by_key) is None, "지역만 같아도 다른 글"
    assert g.match_existing_row({**probe, "source_url": "https://muaban.net/d-id5.html?x=1"}, by_url, by_key) is row, "같은 글 주소 → 같은 공고"
    assert g.match_existing_row({**probe, "source_url": None}, by_url, by_key) is row, "새 글에 주소 없음 → 예전대로 대조"
    assert g.match_existing_row({"title": "Bảo vệ", "company": "An Ninh", "location": "KCN Quế Võ, Bắc Ninh", "source_url": "https://muaban.net/f-id7.html"}, by_url, by_key) is old, "기존 줄에 주소 없음 → 예전대로 대조"
    print("같은 공고 판정: 다른 글 주소는 다른 공고 통과")


def run_intake_switch():
    """받는 곳 판정(api/_lib/intake-store.ts usesIntake와 같다): 베트남 수집원은 모두 받는 곳, 한국 수집원은 아니다."""
    for source in ("muaban", "facebook", "topcv", "chotot", "vieclam24h", "site3", None):
        assert g.uses_intake(source), f"베트남 수집원은 모두 받는 곳: {source}"
    assert not g.uses_intake("korea_facebook") and not g.uses_intake("Korea-FB"), "한국 일자리는 베트남 받는 곳이 받지 않는다(한국 모듈 분리)"
    assert [g.channel_for(s) for s in ("muaban", "Facebook", "topcv", "Chợ Tốt", "chotot", "vieclam24h", None)] == [
        "crawler_muaban", "crawler_facebook", "crawler_topcv", "crawler_chotot", "crawler_chotot", "crawler_other", "crawler_other"]
    print("OK intake switch")


if __name__ == "__main__":
    run_new_job_goes_to_intake()
    run_refresh_failure_keeps_source()
    run_hold_job_stored()
    run_review_recheck()
    run_retry_only()
    run_match_other_post()
    run_trace_line()
    run_intake_switch()
