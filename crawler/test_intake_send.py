"""수집기 → 받는 곳 넘기기(#1503 7-2) 시험. 네트워크·열쇠 없음 — 받는 곳 답은 가짜로 넣는다."""
from __future__ import annotations

import json
import types
import os
import stat
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ingest_gateway as g  # noqa: E402
import intake_send as s  # noqa: E402

JOB = {"source": "muaban", "source_id": "71", "source_url": "https://muaban.net/x-id71", "title": "NV kho", "description": "Tuyển NV kho. LH 0912345678",
       "employer_phone": "0912345678", "_company_from_text": True, "_site_contacts": ["x"]}


def run():
    spool = tempfile.mkdtemp()
    os.environ["INTAKE_SPOOL_DIR"] = spool
    key = os.environ.pop("INTAKE_RECEIVE_KEY", None)
    try:
        # 받기 전용 열쇠가 없어도 넘기는 경로는 같다: 보내지 않고 쌓아 두며(retry), 다시 보내기도 열쇠가 생길 때까지 그대로 둔다
        assert s.enabled("muaban") and not s.enabled("korea_facebook")
        called = []
        assert s.send(JOB, read_at="2026-12-11T00:59:00+00:00", post=lambda b: (called.append(b), (200, {}))[1]) == {"kind": "retry", "status": "no_receive_key"}
        assert called == [] and len(os.listdir(spool)) == 1, "열쇠 없으면 보내지 않고 쌓는다"
        assert s.has_key() is False, "열쇠 유무는 intake_send 한 곳에서 읽는다"
        assert s.resend(post=lambda b: (called.append(b), (200, {}))[1]) == {"sent": 0, "refused": 0, "left": 1} and called == []
        os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40
        assert s.has_key() is True
        assert s.resend(post=lambda b: (called.append(b), (200, {}))[1]) == {"sent": 1, "refused": 0, "left": 0}
        assert called[0]["read_at"] == "2026-12-11T00:59:00+00:00", "쌓아 둔 글은 처음 읽은 시각 그대로"
        assert s.enabled("muaban") and s.enabled("facebook") and not s.enabled("korea_facebook"), "한국 수집원은 보내지 않는다"

        # 보낸 묶음: 안쪽 표시 칸은 빼고(_company_from_text만), 읽은 시각을 함께
        sent = []
        ok = lambda body: (sent.append(body), (200, {"status": "registered", "job_ids": [7]}))[1]  # noqa: E731
        out = s.send(JOB, post=ok)
        assert out == {"kind": "done", "status": "registered", "job_ids": [7], "http": 200}, out
        assert "_site_contacts" not in sent[0]["job"] and sent[0]["job"]["_company_from_text"] is True and sent[0]["read_at"], sent
        assert os.listdir(spool) == [], "보낸 글은 쌓지 않는다"
        assert "new_only" not in sent[0], "정기 수집은 표시 없음(보류함 다시 확인·기존 공고 보완 그대로)"
        s.send(JOB, new_only=True, post=ok)
        assert sent[1]["new_only"] is True, "수동 1건 저장은 new_only 표시"

        # 받는 곳이 받지 않겠다고 한 글(400·409)은 쌓지 않는다 — 다시 보내도 같다
        assert s.send(JOB, post=lambda b: (409, {"error": "source_not_switched"})) == {"kind": "refused", "status": "source_not_switched", "http": 409}
        assert s.send(JOB, post=lambda b: (400, {"error": "invalid_request"}))["kind"] == "refused" and os.listdir(spool) == []

        # 못 보낸 글(연결 실패·5xx)은 이 PC만 읽는 파일로 쌓는다. 같은 글은 한 번만.
        assert s.send(JOB, read_at="2026-12-11T01:00:00+00:00", post=lambda b: (0, {})) == {"kind": "retry", "status": "unreachable", "http": 0}
        assert s.send(JOB, read_at="2026-12-11T01:00:00+00:00", post=lambda b: (503, {"error": "hold_store_failed"}))["status"] == "hold_store_failed"
        files = os.listdir(spool)
        assert len(files) == 1, files
        assert stat.S_IMODE(os.stat(os.path.join(spool, files[0])).st_mode) == 0o600 and stat.S_IMODE(os.stat(spool).st_mode) == 0o700
        other = {**JOB, "source_id": "72", "source_url": "https://muaban.net/x-id72"}
        s.send(other, read_at="2026-12-11T01:01:00+00:00", post=lambda b: (0, {}))
        assert len(os.listdir(spool)) == 2

        # 다시 보내기: 받는 곳이 답하지 않으면 멈추고 그대로 둔다 → 다음에 보내지면 지운다(읽은 시각은 처음 읽은 때 그대로)
        assert s.resend(post=lambda b: (0, {})) == {"sent": 0, "refused": 0, "left": 2}
        again = []
        assert s.resend(post=lambda b: (again.append(b), (200, {"status": "held"}))[1]) == {"sent": 2, "refused": 0, "left": 0}
        assert {b["read_at"] for b in again} == {"2026-12-11T01:00:00+00:00", "2026-12-11T01:01:00+00:00"} and os.listdir(spool) == []
        s.send(JOB, post=lambda b: (0, {}))
        assert s.resend(post=lambda b: (409, {"error": "source_not_switched"})) == {"sent": 0, "refused": 1, "left": 0}
        s.send(JOB, post=lambda b: (0, {})); s.send(other, post=lambda b: (0, {}))
        assert s.resend(limit=1, post=lambda b: (200, {}))["left"] == 1, "실행당 상한"
        for f in os.listdir(spool):
            os.remove(os.path.join(spool, f))

        # DB 연결이 있는 실행(GitHub 저장 단계 — 실행이 끝나면 파일이 사라짐): 닿지 못한 글은 서버 보류함(held)에 원문을 읽은 시각과 함께 —
        # 받는 곳의 보류함 다시 확인(retryHeld)이 이어받는다. 실행기 파일에 쌓지 않는다.
        store: dict = {}  # (kind, name) → 줄 — 가짜 비공개 보류함(on_conflict 무시 = 기존 줄 그대로)

        class _T:
            def __init__(self, keep=True): self.keep, self.f, self.row = keep, {}, None
            def upsert(self, row, **k):
                assert k.get("ignore_duplicates") is True  # 기존 줄을 덮어쓰지 않는다
                self.row = row; return self
            def select(self, *_a): return self
            def eq(self, key, val): self.f[key] = val; return self
            def limit(self, *_a): return self
            def execute(self):
                if self.row is not None:
                    if self.keep:
                        store.setdefault((self.row["kind"], self.row["name"]), self.row)
                    return None
                got = store.get((self.f.get("kind"), self.f.get("name")))
                return types.SimpleNamespace(data=[got] if got else [])

        class _DB:
            def __init__(self, keep=True): self.keep = keep
            def table(self, name): assert name == "research_artifacts"; return _T(self.keep)
        kept = s.send(JOB, read_at="2026-12-11T02:00:00+00:00", post=lambda b: (0, {}), client=_DB())
        assert kept == {"kind": s.KEPT, "status": "unreachable", "http": 0} and os.listdir(spool) == [], kept
        row = list(store.values())[0]
        assert row["kind"] == "location-hold" and row["meta"]["status"] == "held" and row["meta"]["reason"] == s.UNDELIVERED, row["meta"]
        assert row["meta"]["read_at"] == "2026-12-11T02:00:00+00:00" and row["payload"]["source"] == "muaban" and "_site_contacts" not in row["payload"], row
        os.environ.pop("INTAKE_RECEIVE_KEY")
        assert s.send(JOB, read_at="2026-12-11T02:05:00+00:00", post=lambda b: (200, {}), client=_DB())["kind"] == s.KEPT and len(store) == 2, "열쇠 없는 GitHub 실행도 서버 보류함으로"
        os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40

        # 충돌: 같은 공고의 기존 보류 줄(이미 등록됨·관리자 처리 기록)이 있어도 새 원문은 자기 줄에 보존되고(다시 확인 대상 held), 기존 줄은 그대로
        g = s.ingest_gateway
        old = {"kind": "location-hold", "name": g._hold_name(JOB), "payload": {**JOB, "source_text": "cũ"},
               "meta": {"status": "registered", "job_id": 5, "next_at": "2026-12-01T00:00:00+00:00", "admin": "kept"}}
        store.clear(); store[("location-hold", old["name"])] = old
        before = json.dumps(old, sort_keys=True)
        new_text = {**JOB, "source_text": "Tuyển NV kho (mới)"}
        assert s.send(new_text, read_at="2026-12-11T03:00:00+00:00", post=lambda b: (0, {}), client=_DB())["kind"] == s.KEPT
        assert json.dumps(store[("location-hold", old["name"])], sort_keys=True) == before, "기존 줄의 상태·일정·관리자 처리 결과는 그대로"
        fresh = [r for k, r in store.items() if k[1] != old["name"]]
        assert len(fresh) == 1 and fresh[0]["payload"]["source_text"] == "Tuyển NV kho (mới)" and fresh[0]["meta"]["status"] == "held", fresh
        # 같은 읽기의 같은 원문을 다시 넣으면 같은 줄(두 번 쌓지 않음)
        s.send(new_text, read_at="2026-12-11T03:00:00+00:00", post=lambda b: (0, {}), client=_DB())
        assert len(store) == 2
        # 실제 보존을 확인하지 못하면(쓰기가 반영되지 않음) kept가 아니다 — 쌓아 두고 retry
        out = s.send({**JOB, "source_text": "khác"}, read_at="2026-12-11T04:00:00+00:00", post=lambda b: (0, {}), client=_DB(keep=False))
        assert out["kind"] == "retry" and len(os.listdir(spool)) == 1, out
        for f in os.listdir(spool):
            os.remove(os.path.join(spool, f))

        class _Down:
            def table(self, name): raise RuntimeError("db down")
        assert s.send(JOB, post=lambda b: (0, {}), client=_Down())["kind"] == "retry" and len(os.listdir(spool)) == 1, "서버 보류함에 못 넣으면 쌓아 두고 retry(처리 완료 아님)"
        for f in os.listdir(spool):
            os.remove(os.path.join(spool, f))

        # 받는 곳 보류함 다시 확인(--retry-held): 글 없이 {"retry_held": true}만, null이면 멈춤, 최대 5번, 열쇠 없으면 부르지 않음
        asked = []
        answers = iter([(200, {"retried": "registered"}), (200, {"retried": "held"}), (200, {"retried": None}), (200, {"retried": "x"})])
        assert s.retry_held(post=lambda b: (asked.append(b), next(answers))[1]) == (["registered", "held"], "")
        assert asked == [{"retry_held": True}] * 3, asked
        asked.clear()
        assert s.retry_held(post=lambda b: (asked.append(b), (200, {"retried": "rejected"}))[1]) == (["rejected"] * 5, "") and len(asked) == 5, "상한 5번"
        # 회사 한 줄만(수동 실행 HOLD_ONLY): 묶음에 {"company": 정확한 글자}를 그대로 더한다 — 받는 곳도 그 회사 줄만 본다
        asked.clear()
        assert s.retry_held(company="Công ty TNHH ABC", post=lambda b: (asked.append(b), (200, {"retried": None}))[1]) == ([], "")
        assert asked == [{"retry_held": True, "company": "Công ty TNHH ABC"}], asked
        asked.clear()
        s.retry_held(company="", post=lambda b: (asked.append(b), (200, {"retried": None}))[1])
        assert asked == [{"retry_held": True}], "회사가 비면 기존 묶음 그대로"
        assert s.retry_held(post=lambda b: (500, {"error": "boom"})) == ([], "boom") and s.retry_held(post=lambda b: (0, {})) == ([], "unreachable")
        os.environ.pop("INTAKE_RECEIVE_KEY")
        assert s.retry_held(post=lambda b: (_ for _ in ()).throw(AssertionError("열쇠 없으면 부르지 않는다"))) is None
        os.environ["INTAKE_RECEIVE_KEY"] = "k" * 40

    finally:
        os.environ.pop("INTAKE_SPOOL_DIR", None)
        os.environ.pop("INTAKE_RECEIVE_KEY", None)
        if key is not None:
            os.environ["INTAKE_RECEIVE_KEY"] = key
    print("OK intake send")


if __name__ == "__main__":
    run()
