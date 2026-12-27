"""공고 하나의 오류가 전체 수집을 멈추지 않는지(#872 ②) — 외부 접속 없는 단위 시험.

규칙 거부가 아닌 예상 못 한 오류(DB 5xx·연결 끊김 등)가 공고 1건에서 나도
- 같은 실행의 다른 정상 공고는 계속 저장되고
- 실패한 공고는 '본 글'로 기록되지 않아 다음 실행에서 다시 처리되며(Facebook)
- 실행 결과는 실패(0이 아닌 종료)로 남고
- 연속 3건이면 DB·서버 문제로 보고 그 자리에서 멈춘다(예전처럼 예외).

playwright·supabase·dotenv·httpx·vietnam_provinces는 가짜 모듈로 바꿔 넣어 실제 브라우저·DB·네트워크를 쓰지 않는다.
실행: python -I crawler/test_job_error_isolation.py
"""
from __future__ import annotations

import asyncio
import contextlib
import io
import sys
import tempfile
import types
import json
import os
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def _stub(name: str, **attrs) -> None:
    mod = types.ModuleType(name)
    for k, v in attrs.items():
        setattr(mod, k, v)
    sys.modules.setdefault(name, mod)


_stub("dotenv", load_dotenv=lambda *a, **k: None)
_stub("playwright")
_stub("playwright.async_api", async_playwright=None)
_stub("playwright_stealth", stealth_async=None)
_stub("supabase", create_client=lambda *a, **k: None)
_stub("httpx", Client=object, HTTPError=Exception, TimeoutException=Exception, get=None, post=None)


class _Prov:
    def __getattr__(self, _):
        return lambda *a, **k: []


_stub("vietnam_provinces", Province=_Prov(), Ward=_Prov(), ProvinceCode=_Prov(), WardCode=_Prov())

import crawl_facebook as fb  # noqa: E402
_REAL_SEND = fb.intake_send.send  # 받기 전용 열쇠가 없을 때의 실제 동작(쌓아 두기)을 보는 시험용
import crawl_topcv as topcv  # noqa: E402
import source_fields  # noqa: E402



def _job(key: str) -> dict:
    return {"title": f"Tuyển {key}", "fb_post_key": key, "company": "CTY A", "description": "x"}


class FacebookSaveIsolation(unittest.TestCase):
    """새 공고는 한 건씩 받는 곳(api/intake)으로 넘긴다(#1503 8단계 — 옛 입구로 저장하지 않는다). 닿지 못한 글만 오류로 남고 다른 글은 계속 넘긴다."""

    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        self.calls: list[str] = []
        self.unreachable: set[str] = set()
        self.refused: set[str] = set()

        def send(job, **_k):
            self.calls.append(job["title"])
            if job["title"] in self.unreachable:
                return {"kind": "retry", "status": "http_503"}
            if job["title"] in self.refused:
                return {"kind": "refused", "status": "bad_job"}
            return {"kind": "done", "status": "registered", "job_ids": [len(self.calls)]}
        self.patches = [
            mock.patch.object(fb, "supabase", object()),
            mock.patch.object(fb, "missing_required", lambda job: []),
            mock.patch.object(fb, "fetch_existing_facebook_rows", lambda: []),
            mock.patch.object(fb, "filter_new_jobs", lambda jobs, rows: list(jobs)),
            mock.patch.object(fb, "facebook_source_url", lambda key: None),
            mock.patch.object(fb.ingest_gateway, "retry_held_once", lambda sb: None),
            mock.patch.object(fb.intake_send, "send", send),
            mock.patch.object(fb.intake_send, "resend", lambda *a, **k: {"sent": 0, "refused": 0, "left": 0}),
            mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "k" * 40}),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(source_fields.JOB_ERRORS.reset)

    def test_one_error_does_not_stop_other_jobs(self):
        self.unreachable = {"Tuyển id:2"}
        fb.save_to_supabase([_job("id:1"), _job("id:2"), _job("id:3")])
        self.assertEqual(self.calls, ["Tuyển id:1", "Tuyển id:2", "Tuyển id:3"])
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:2"})

    def test_answer_from_intake_is_done_not_error(self):
        # 받는 곳이 답한 글(등록·보류·제외·거절)은 처리 끝 — 수집기 오류가 아니다
        self.refused = {"Tuyển id:1"}
        fb.save_to_supabase([_job("id:1"), _job("id:2")])
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), set())

    def test_three_consecutive_errors_stop_run(self):
        self.unreachable = {"Tuyển id:1", "Tuyển id:2", "Tuyển id:3"}
        with self.assertRaises(RuntimeError):
            fb.save_to_supabase([_job(f"id:{i}") for i in range(1, 6)])
        self.assertEqual(len(self.calls), 3)  # 4·5번째는 보내지 않는다(받는 곳이 죽었으면 헛호출 안 함)

    def test_success_between_errors_resets_streak(self):
        self.unreachable = {"Tuyển id:1", "Tuyển id:2", "Tuyển id:4", "Tuyển id:5"}
        fb.save_to_supabase([_job(f"id:{i}") for i in range(1, 6)])
        self.assertEqual(len(self.calls), 5)
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:1", "id:2", "id:4", "id:5"})

    def test_without_receive_key_nothing_is_saved_or_marked_done(self):
        # 받기 전용 열쇠가 없는 실행: 닿지 못한 글과 같은 길 — 저장하지 않고 쌓아 두며(다음 실행 첫머리에 다시 보냄), 오류로 남겨 '본 글'로 기록하지 않는다
        import tempfile, os
        spool = tempfile.mkdtemp()
        with mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "", "INTAKE_SPOOL_DIR": spool}), mock.patch.object(fb.intake_send, "send", _REAL_SEND):
            saved = fb.save_to_supabase([_job("id:1"), _job("id:2")])
        self.assertEqual((self.calls, saved, len(os.listdir(spool))), ([], [], 2))
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:1", "id:2"})
        self.assertFalse(hasattr(fb, "ingest_job"), "수집기는 옛 등록 입구 함수를 갖지 않는다")

    def test_failed_post_not_recorded_as_seen(self):
        source_fields.JOB_ERRORS.add("t", RuntimeError("x"), key="id:2")
        stats = [{"group": "g", "state": "ok", "final_keys": ["id:1", "id:2", "id:3"]}]
        fb.drop_failed_from_seen(stats)
        self.assertEqual(stats[0]["final_keys"], ["id:1", "id:3"])


class FacebookScrollNavigation(unittest.TestCase):
    """스크롤 중 페이지가 바뀌어(run 45530723068: 'Execution context was destroyed') 실행 전체가 실패하지 않는다 —
    그때까지 읽은 후보는 지키고 기존 페이지 상태 판정으로 다시 본다(로그인·확인 요청이면 기존 계정 정지, 아니면 이 그룹만 멈춤)."""

    def _run(self, state_after, *, other_error=False):
        import asyncio
        calls = {"expand": 0, "evidence": []}
        nav = RuntimeError("Page.evaluate: Execution context was destroyed, most likely because of a navigation")

        async def expand(page):
            calls["expand"] += 1
            if calls["expand"] == 2:
                raise (ValueError("boom") if other_error else nav)

        async def extract(page):
            return {"posts": [], "pending": 0, "above": 0, "total": 3}

        async def metrics(page):
            return {"total": 3 + calls["expand"], "docHeight": 1000 * calls["expand"], "scrollY": 0}

        states = iter(["ok", state_after])

        async def state(page):
            return next(states)

        async def ok(*a, **k):
            return True

        async def none(*a, **k):
            return None

        async def evidence(page, url, st):
            calls["evidence"].append(st)

        async def count(page):
            return 3

        page = types.SimpleNamespace(title=lambda: asyncio.sleep(0, result="group"), wait_for_timeout=none, wait_for_load_state=none)
        with mock.patch.object(fb, "goto_with_retry", ok), mock.patch.object(fb, "inspect_page_state", state), \
                mock.patch.object(fb, "article_count", count), mock.patch.object(fb, "expand_visible_posts", expand), \
                mock.patch.object(fb, "extract_visible_posts", extract), mock.patch.object(fb, "feed_metrics", metrics), \
                mock.patch.object(fb, "advance_feed", none), mock.patch.object(fb, "save_evidence", evidence):
            return asyncio.run(fb.crawl_group(page, {"url": "https://www.facebook.com/groups/x", "location": "Bắc Ninh"}, set())), calls

    def test_navigation_stops_this_group_only(self):
        (jobs, stats), calls = self._run("ok")
        self.assertEqual(stats["stop_reason"], "page_navigated")
        self.assertEqual(stats["state"], "ok")
        self.assertEqual(jobs, [])

    def test_navigation_to_login_is_account_stop(self):
        with self.assertRaises(fb.AccountStop):
            self._run("session_expired")

    def test_other_errors_still_raise(self):
        with self.assertRaises(ValueError):
            self._run("ok", other_error=True)


class FacebookDedupeByPostKeyOnly(unittest.TestCase):
    """C-03: 같은 글 판정은 게시물 키(post_key) 한 곳 — 첫 줄·제목이 같은 다른 게시물을 거르거나 '본 글'로 기록하지 않는다."""

    SAME_HEAD = "TUYỂN NHÂN VIÊN PHỤC VỤ - lương 8 triệu, làm ca xoay, liên hệ ngay hôm nay để phỏng vấn trong tuần này nhé các bạn ơi"

    def _run(self, posts):
        import asyncio
        rounds = {"n": 0}

        async def extract(page):
            rounds["n"] += 1
            return {"posts": posts if rounds["n"] == 1 else [], "pending": 0, "above": 0, "total": len(posts)}

        async def metrics(page):
            return {"total": len(posts), "docHeight": 1000, "scrollY": 0}

        async def ok(*a, **k):
            return True

        async def none(*a, **k):
            return None

        async def state(page):
            return "ok"

        async def count(page):
            return len(posts)

        def evaluate(key, text, time_info, full, location, images, now, max_age):
            return "accepted", [], {"title": "Tuyển nhân viên phục vụ", "description": text}

        page = types.SimpleNamespace(title=lambda: asyncio.sleep(0, result="group"), wait_for_timeout=none, wait_for_load_state=none)
        with mock.patch.object(fb, "goto_with_retry", ok), mock.patch.object(fb, "inspect_page_state", state), \
                mock.patch.object(fb, "article_count", count), mock.patch.object(fb, "expand_visible_posts", none), \
                mock.patch.object(fb, "extract_visible_posts", extract), mock.patch.object(fb, "feed_metrics", metrics), \
                mock.patch.object(fb, "advance_feed", none), mock.patch.object(fb, "save_evidence", none), \
                mock.patch.object(fb, "evaluate_post_isolated", evaluate):
            return asyncio.run(fb.crawl_group(page, {"url": "https://www.facebook.com/groups/x", "location": "Bắc Ninh"}, set()))

    def test_posts_with_same_opening_text_are_both_kept(self):
        posts = [{"text": self.SAME_HEAD + "\nChi nhánh A, số 1 Lý Thái Tổ", "postUrl": "https://www.facebook.com/groups/x/posts/111/", "idx": 0},
                 {"text": self.SAME_HEAD + "\nChi nhánh B, số 9 Trần Phú", "postUrl": "https://www.facebook.com/groups/x/posts/222/", "idx": 1}]
        jobs, stats = self._run(posts)
        self.assertEqual([j["fb_post_key"] for j in jobs], ["id:111", "id:222"], "본문 앞부분이 같은 다른 게시물은 둘 다 넘긴다")
        self.assertNotIn("dup_in_run", stats["counts"])

    def test_same_post_key_is_read_once(self):
        post = {"text": self.SAME_HEAD, "postUrl": "https://www.facebook.com/groups/x/posts/111/", "idx": 0}
        jobs, _ = self._run([post, {**post, "idx": 1}])
        self.assertEqual(len(jobs), 1)

    def test_js_does_not_dedupe_by_text_head(self):
        import inspect
        src = inspect.getsource(fb.extract_visible_posts)
        self.assertNotIn("text.slice(", src, "화면에서 본문 앞부분으로 거르지 않는다(거른 글은 판정도 기록도 없이 사라졌다)")

    def test_cross_group_merge_uses_post_key_not_title(self):
        stats = {"counts": {}}
        all_jobs: list[dict] = []
        seen: set[str] = set()
        fb.merge_group_jobs(all_jobs, [{"title": "Tuyển phục vụ", "fb_post_key": "id:1"}], seen, stats)
        fb.merge_group_jobs(all_jobs, [{"title": "Tuyển phục vụ", "fb_post_key": "id:2"}, {"title": "Khác", "fb_post_key": "id:1"}], seen, stats)
        self.assertEqual([j["fb_post_key"] for j in all_jobs], ["id:1", "id:2"], "같은 제목의 다른 글은 남기고, 같은 게시물만 한 번")
        self.assertEqual(stats["counts"], {"dup_in_run": 1})


class FacebookSendsOneAtATime(unittest.TestCase):
    """#1503 "3분 이내 앱 공개" ①: 정기 수집은 저장 후보를 판정 직후 바로 받는 곳으로 넘긴다 — 첫 글을 넘긴 뒤에 다음 글을 읽는다(실행 끝 일괄 저장 아님).
    '본 글'은 넘기기가 성공한 글만, 같은 게시물 키는 실행 안에서 한 번만 넘긴다(merge_group_jobs)."""

    POSTS = [{"text": "TUYỂN NHÂN VIÊN PHỤC VỤ số 1, lương 8 triệu, liên hệ ngay", "postUrl": "https://www.facebook.com/groups/x/posts/111/", "idx": 0},
             {"text": "TUYỂN NHÂN VIÊN BẾP số 2, lương 9 triệu, liên hệ ngay nhé", "postUrl": "https://www.facebook.com/groups/x/posts/222/", "idx": 1}]

    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        self.addCleanup(source_fields.JOB_ERRORS.reset)
        self.events: list[str] = []
        self.unreachable: set[str] = set()

    def _send(self, job, **_k):
        key = job["title"]
        self.events.append(f"send:{key}")
        if key in self.unreachable:
            return {"kind": "retry", "status": "http_503"}
        return {"kind": "done", "status": "registered", "job_ids": [len(self.events)]}

    def _run(self, posts, run, **kw):
        rounds = {"n": 0}

        async def extract(page):
            rounds["n"] += 1
            return {"posts": posts if rounds["n"] == 1 else [], "pending": 0, "above": 0, "total": len(posts)}

        async def metrics(page):
            return {"total": len(posts), "docHeight": 1000, "scrollY": 0}

        async def ok(*a, **k):
            return True

        async def none(*a, **k):
            return None

        async def state(page):
            return "ok"

        async def count(page):
            return len(posts)

        def evaluate(key, text, time_info, full, location, images, now, max_age):
            self.events.append(f"read:{key}")  # 글 한 건을 읽고 판정함
            return "accepted", [], {"title": key, "description": text}

        page = types.SimpleNamespace(title=lambda: asyncio.sleep(0, result="group"), wait_for_timeout=none, wait_for_load_state=none)
        with mock.patch.object(fb, "goto_with_retry", ok), mock.patch.object(fb, "inspect_page_state", state), \
                mock.patch.object(fb, "article_count", count), mock.patch.object(fb, "expand_visible_posts", none), \
                mock.patch.object(fb, "extract_visible_posts", extract), mock.patch.object(fb, "feed_metrics", metrics), \
                mock.patch.object(fb, "advance_feed", none), mock.patch.object(fb, "save_evidence", none), \
                mock.patch.object(fb, "evaluate_post_isolated", evaluate), mock.patch.object(fb, "supabase", None), \
                mock.patch.object(fb, "facebook_source_url", lambda key: None), mock.patch.object(fb.intake_send, "send", self._send):
            return asyncio.run(fb.crawl_group(page, {"url": "https://www.facebook.com/groups/x", "location": "Bắc Ninh"}, set(),
                                              on_job=lambda job, st: fb.hand_off(job, st, run), **kw))

    @staticmethod
    def _new_run(**k):
        return {"all_jobs": [], "seen_keys": set(), "delivered": set(), "sent": [], "saved": [], "handed": {},
                "dry_run": False, "max_save": None, **k}

    def test_first_post_is_sent_before_second_is_read(self):
        run = self._new_run()
        _, stats = self._run(self.POSTS, run)
        self.assertEqual(self.events, ["read:id:111", "send:id:111", "read:id:222", "send:id:222"], "읽자마자 넘김 — 다음 글을 읽기 전에")
        self.assertEqual(stats["final_keys"], ["id:111", "id:222"])
        self.assertEqual([r["id"] for r in run["saved"]], [2, 4])

    def test_stops_when_enough_or_memory_is_low(self):
        # 저장 상한만큼 모으면 더 읽지 않는다(하루 수십 개 올라오는 그룹에서 계정·서버 부담)
        _, stats = self._run(self.POSTS, self._new_run(max_save=1), want=1)
        self.assertEqual((self.events, stats["stop_reason"]), (["read:id:111", "send:id:111"], "target_jobs"))
        # 서버 메모리가 모자라면 읽은 데까지 지키고 멈춘다(2026-12-26 실행이 통째로 꺼져 읽은 글도 잃음)
        self.events.clear()
        with mock.patch.object(fb, "memory_room_mb", lambda: 150):
            _, stats = self._run(self.POSTS, self._new_run())
        self.assertEqual((stats["stop_reason"], stats["steps"], stats["final_keys"]), ("low_memory(150MB)", 1, ["id:111", "id:222"]))

    def test_waiting_for_intake_does_not_use_reading_time(self):
        # 2026-12-27 실행 52042417477: 글마다 약 1분 걸리는 판정 대기가 읽는 시간 4분을 다 써 글 11개에서 끝났다
        clock = [0.0]
        send = self._send
        def slow(job, **k):
            clock[0] += fb.GROUP_TIME_BUDGET_SEC
            return send(job, **k)
        self._send = slow
        with mock.patch.object(fb.time, "monotonic", lambda: clock[0]):
            _, stats = self._run(self.POSTS, self._new_run())
        self.assertEqual(stats["final_keys"], ["id:111", "id:222"])
        self.assertNotEqual(stats["stop_reason"], "time_budget")

    def test_failed_send_is_not_marked_seen(self):
        self.unreachable = {"id:111"}
        run = self._new_run()
        _, stats = self._run(self.POSTS, run)
        self.assertEqual(stats["final_keys"], ["id:222"], "닿지 못한 글은 '본 글'로 기록하지 않는다(다음 실행에서 다시)")
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:111"})

    def test_max_save_limits_sends_and_rest_is_not_seen(self):
        run = self._new_run(max_save=1)
        _, stats = self._run(self.POSTS, run)
        self.assertEqual(self.events, ["read:id:111", "send:id:111", "read:id:222"])
        self.assertEqual(stats["final_keys"], ["id:111"], "상한을 넘은 글은 다음 실행에서 다시")
        self.unreachable = set()
        _, other = self._run([{**self.POSTS[0], "postUrl": "https://www.facebook.com/groups/y/posts/333/"}], run)
        self.assertEqual(other["final_keys"], ["id:333"], "상한은 그룹마다 — 앞 그룹(박닌)이 다 써도 다음 그룹이 저장된다")

    def test_dry_run_collects_without_sending(self):
        run = self._new_run(dry_run=True)
        self._run(self.POSTS, run)
        self.assertEqual([e for e in self.events if e.startswith("send:")], [])
        self.assertEqual([j["fb_post_key"] for j in run["all_jobs"]], ["id:111", "id:222"])

    def test_same_post_in_another_group_is_sent_once(self):
        run = self._new_run()
        self._run(self.POSTS[:1], run)
        _, stats = self._run(self.POSTS[:1], run)  # 다른 그룹에서 같은 게시물
        self.assertEqual([e for e in self.events if e.startswith("send:")], ["send:id:111"], "같은 게시물 키는 실행 안에서 한 번만 넘김")
        self.assertEqual((stats["counts"].get("dup_in_run"), stats["final_keys"]), (1, ["id:111"]), "이미 넘긴 글이라 이 그룹에서도 본 글")


class FacebookRegularRunHoldRetry(unittest.TestCase):
    """정기 수집은 새 글이 0건이어도 보류함 다시 확인(받는 곳 intake_send.retry_held + Python 판단 보류 ingest_gateway.retry_held)을 실행마다 한 번 부른다."""

    def test_zero_new_posts_still_retries_holds(self):
        import tempfile

        class _Ctx:
            async def __aenter__(self):
                async def launch(**_k):
                    return types.SimpleNamespace(close=lambda: asyncio.sleep(0))
                return types.SimpleNamespace(chromium=types.SimpleNamespace(launch=launch))

            async def __aexit__(self, *a):
                return False

        async def context(browser, locale):
            async def new_page():
                return types.SimpleNamespace(wait_for_timeout=lambda ms: asyncio.sleep(0))
            return types.SimpleNamespace(new_page=new_page, close=none)

        async def none(*a, **k):
            return None

        async def crawl(page, target, prev_seen, max_age_days=None, on_job=None, want=30):
            return [], {"group": target["url"], "state": "ok", "final_keys": [], "held_jobs": [], "counts": {}, "steps": 1, "stop_reason": "feed_end"}

        calls: list = []
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        cwd = os.getcwd()
        os.chdir(tmp.name)
        self.addCleanup(os.chdir, cwd)
        fb.ingest_gateway._HOLDS_RETRIED = False
        self.addCleanup(setattr, fb.ingest_gateway, "_HOLDS_RETRIED", False)
        with mock.patch.object(fb, "FB_C_USER", "u"), mock.patch.object(fb, "FB_XS", "x"), mock.patch.object(fb, "account_lock_reason", lambda: None), \
                mock.patch.object(fb, "TARGETS", [{"url": "https://www.facebook.com/groups/x", "location": "Bắc Ninh"}]), \
                mock.patch.object(fb, "async_playwright", lambda: _Ctx()), mock.patch.object(fb, "new_facebook_context", context), \
                mock.patch.object(fb, "stealth_async", none), mock.patch.object(fb, "crawl_group", crawl), \
                mock.patch.object(fb, "load_seen_state", lambda: {}), mock.patch.object(fb, "save_seen_state", lambda *a, **k: calls.append("seen")), \
                mock.patch.object(fb, "write_json_atomic", lambda *a, **k: None), mock.patch.object(fb, "supabase", object()), \
                mock.patch.object(fb.intake_send, "resend", lambda *a, **k: {"sent": 0, "refused": 0, "left": 0}), \
                mock.patch.object(fb.intake_send, "retry_held", lambda company=None: calls.append(("intake", company)) or ([], "")), \
                mock.patch.object(fb.ingest_gateway, "retry_held", lambda client, **k: calls.append("python") or {}), \
                mock.patch.object(fb.intake_send, "send", lambda *a, **k: self.fail("새 글이 없으면 보내지 않는다")):
            self.assertEqual(asyncio.run(fb.main([])), 0)
        self.assertEqual(calls, [("intake", None), "python", "seen"], "새 글 0건이어도 받는 곳·Python 보류함 다시 확인을 한 번씩")

    def test_hold_only_is_passed_to_intake_and_python_retry(self):
        calls: list = []
        with mock.patch.object(fb, "supabase", object()), mock.patch.dict(os.environ, {"HOLD_ONLY": "Công ty TNHH ABC"}), \
                mock.patch.object(fb.intake_send, "retry_held", lambda company=None: calls.append(("intake", company)) or ([], "")), \
                mock.patch.object(fb.ingest_gateway, "retry_held", lambda client, only="": calls.append(("python", only)) or {}):
            self.assertEqual(asyncio.run(fb.main(["--retry-held"])), 0)
        self.assertEqual(calls, [("intake", "Công ty TNHH ABC"), ("python", "Công ty TNHH ABC")], "지정한 회사 1줄만 — 받는 곳에도 같은 글자")


class FacebookPolicyJudgedOnce(unittest.TestCase):
    """B-01: judge_parsed_job은 공고 정책을 한 번만 판정하고 그 결과를 필수 조건 검사(missing_required)에 그대로 쓴다(잘림·연락처 검사는 그대로)."""

    def test_policy_evaluated_once_and_checks_kept(self):
        calls = []
        real = fb.evaluate_job_posting_policy

        def counted(job):
            calls.append(1)
            return real(job)

        job = {"title": "Tuyển nhân viên phục vụ quán", "company": "Quán A", "employer_phone": "", "zalo": "",
               "description": "[source:facebook] Tuyển nhân viên phục vụ quán, lương 6 triệu", "location": "Bắc Ninh"}
        with mock.patch.object(fb, "evaluate_job_posting_policy", counted), \
                mock.patch("job_posting_policy.evaluate_job_posting_policy", lambda j: (_ for _ in ()).throw(AssertionError("두 번째 정책 판정"))):
            code, reasons = fb.judge_parsed_job(dict(job))
        self.assertEqual(len(calls), 1)
        self.assertEqual(code, "review")
        self.assertIn("연락처 없음", reasons)
        truncated = {**job, "employer_phone": "0912345678", "description": job["description"] + " Xem thêm"}
        with mock.patch.object(fb, "evaluate_job_posting_policy", counted):
            self.assertEqual(fb.judge_parsed_job(truncated)[0], "truncated")


class FacebookSessionEvidenceAndBrowser(unittest.TestCase):
    """세션 만료 원인 확인(2026-11-25): 판정 근거 요약은 실행 기록에 남겨도 되는 값만, 브라우저 정보는 실제 실행 환경."""

    def test_signal_summary_has_no_secret_or_body(self):
        s = fb.page_signal_summary("https://www.facebook.com/checkpoint/1501092823525282/?next=https%3A%2F%2Fx&token=abc#frag",
                                   "Facebook 12345678", ["c_user", "xs", "datr"], False, True,
                                   "Xác minh danh tính của bạn. Nguyễn Văn A 0912345678 secret-xs-value")
        self.assertEqual(s["url"], "www.facebook.com/checkpoint/#/")
        self.assertEqual(s["title"], "Facebook #")
        self.assertEqual(s["cookie_names"], ["c_user", "datr", "xs"])
        self.assertTrue(s["has_c_user"] and s["login_form"] and not s["has_feed"])
        self.assertEqual(s["checkpoint_markers"], ["xác minh danh tính"])
        dumped = json.dumps(s, ensure_ascii=False)
        for leak in ("token", "abc", "next=", "Nguyễn", "0912345678", "secret-xs-value", "1501092823525282"):
            self.assertNotIn(leak, dumped)

    def test_user_agent_matches_real_environment(self):
        ua = fb.browser_user_agent("125.0.6422.26", "x86_64")
        self.assertEqual(ua, "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.6422.26 Safari/537.36")
        self.assertNotIn("Windows", ua)

    def test_both_facebook_tools_use_the_same_context_helper(self):
        import inspect
        from pathlib import Path
        src = Path(fb.__file__).with_name("korea_fb_survey.py").read_text(encoding="utf-8")
        self.assertIn("crawl_facebook.new_facebook_context(browser", src)
        self.assertNotIn("Chrome/124", src)
        self.assertIn('new_facebook_context(browser, "vi-VN")', inspect.getsource(fb.main))


class FacebookServerLogin(unittest.TestCase):
    """수집 서버 로그인 유지(대표 2026-12-22): 로그인이 확인된 뒤에만 서버 폴더를 쓰고, 그때는 예전 쿠키를 넣지 않는다."""

    def test_login_step(self):
        both = {"c_user", "xs", "datr"}
        self.assertEqual(fb.login_step("https://www.facebook.com/", both, False), "done")
        self.assertEqual(fb.login_step("https://www.facebook.com/", {"datr"}, True), "form")
        self.assertEqual(fb.login_step("https://www.facebook.com/", {"datr"}, False), "wait")
        self.assertEqual(fb.login_step("https://www.facebook.com/login/", both, False), "wait")
        for path in ("checkpoint/123/", "two_step_verification/authentication/?x=1", "auth_platform/codesubmit/"):
            self.assertEqual(fb.login_step("https://www.facebook.com/" + path, both, False), "approve", path)

    def test_context_uses_profile_only_after_confirmed_login(self):
        from pathlib import Path
        used = []

        class Ctx:
            async def add_cookies(self, cookies):
                used.append("cookies")

        class Kind:
            async def launch_persistent_context(self, folder, **kwargs):
                used.append(("profile", Path(folder).name))
                return Ctx()

        class Browser:
            version, browser_type = "125.0", Kind()

            async def new_context(self, **kwargs):
                used.append("blank")
                return Ctx()

        with tempfile.TemporaryDirectory() as tmp:
            session = Path(tmp) / "FACEBOOK_SESSION"
            with mock.patch.object(fb, "SESSION_PATH", session), mock.patch.object(fb, "PROFILE_DIR", Path(tmp) / "profile"), \
                    mock.patch.object(fb, "FB_C_USER", "u"), mock.patch.object(fb, "FB_XS", "x"):
                asyncio.run(fb.new_facebook_context(Browser(), "vi-VN"))
                self.assertEqual(used, ["blank", "cookies"])
                used.clear()
                session.write_text("ok", encoding="utf-8")
                asyncio.run(fb.new_facebook_context(Browser(), "vi-VN"))
                self.assertEqual(used, [("profile", "profile")])


class FacebookRetryNextRun(unittest.TestCase):
    """받는 곳에 닿지 못한 글이 다음 실행에서 누락되지 않는지 — '본 글' 상태 파일을 실제로 쓰고 읽어 두 번 실행한다."""

    def setUp(self):
        import tempfile
        source_fields.JOB_ERRORS.reset()
        self.tmp = Path(tempfile.mkdtemp())
        self.state_path = self.tmp / "seen.json"
        self.db: dict[str, int] = {}  # 받는 곳이 등록한 게시물 키 → id (가짜 DB)
        self.fail: set[str] = set()
        self.calls: list[str] = []
        self.interrupt = ""

        def send(job, **_k):
            key = job["title"]
            self.calls.append(key)
            if key == self.interrupt:
                raise KeyboardInterrupt  # 실행 중단(타임아웃·취소) — 잡지 않고 그대로 끝나야 한다
            if key in self.fail:
                return {"kind": "retry", "status": "http_503"}
            self.db[key] = len(self.db) + 1
            return {"kind": "done", "status": "registered", "job_ids": [self.db[key]]}
        orig = fb.save_seen_state  # 실제 상태 파일 쓰기 함수를 임시 경로로
        self.patches = [
            mock.patch.object(fb, "supabase", object()),
            mock.patch.object(fb, "missing_required", lambda job: []),
            mock.patch.object(fb, "fetch_existing_facebook_rows", lambda: list(self.db)),
            mock.patch.object(fb, "filter_new_jobs", lambda jobs, rows: [j for j in jobs if j["fb_post_key"] not in rows]),
            mock.patch.object(fb, "facebook_source_url", lambda key: None),
            mock.patch.object(fb.ingest_gateway, "retry_held_once", lambda sb: None),
            mock.patch.object(fb.intake_send, "send", send),
            mock.patch.object(fb.intake_send, "resend", lambda *a, **k: {"sent": 0, "refused": 0, "left": 0}),
            mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "k" * 40}),
            mock.patch.object(fb, "save_seen_state", lambda st, gs, path=None: orig(st, gs, self.state_path)),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(source_fields.JOB_ERRORS.reset)

    def _run(self, keys: list[str]):
        """수집기 한 번 = 이미 본 글은 건너뛰고(상태 파일), 나머지를 받는 곳으로 넘김 → 본 글 기록."""
        source_fields.JOB_ERRORS.reset()
        seen = fb.load_seen_state(self.state_path) if self.state_path.exists() else {}
        old = set(seen.get("g", {}).get("keys", []))
        fresh = [k for k in keys if k not in old]
        jobs = [{"title": k, "fb_post_key": k} for k in fresh]
        stats = [{"group": "g", "state": "ok", "final_keys": list(fresh)}]
        return fb.save_and_mark_seen(jobs, seen, stats), fresh

    def test_one_error_retried_next_run(self):
        self.fail = {"b"}
        self._run(["a", "b", "c"])
        self.assertEqual(sorted(self.db), ["a", "c"])
        self.fail = set()
        self.calls.clear()
        _, fresh = self._run(["a", "b", "c"])
        self.assertEqual(fresh, ["b"])          # 닿지 못한 글만 다시 본다
        self.assertEqual(self.calls, ["b"])
        self.assertEqual(sorted(self.db), ["a", "b", "c"])

    def test_three_consecutive_errors_nothing_marked_seen(self):
        self.fail = {"b", "c", "d"}
        with self.assertRaises(RuntimeError):
            self._run(["a", "b", "c", "d", "e"])
        self.assertFalse(self.state_path.exists())  # 본 글 기록 없음
        self.fail = set()
        self.calls.clear()
        self._run(["a", "b", "c", "d", "e"])
        self.assertEqual(self.calls, ["a", "b", "c", "d", "e"])  # 본 글 기록이 없으니 전부 다시 넘김 — 이미 등록된 a는 받는 곳이 같은 공고로 판정(수집기가 DB를 다시 읽지 않음)
        self.assertEqual(sorted(self.db), ["a", "b", "c", "d", "e"])

    def test_interrupted_midway_nothing_lost(self):
        self.interrupt = "b"
        with self.assertRaises(KeyboardInterrupt):
            self._run(["a", "b", "c"])
        self.assertFalse(self.state_path.exists())
        self.interrupt = ""
        self.calls.clear()
        self._run(["a", "b", "c"])
        self.assertEqual(self.calls, ["a", "b", "c"])  # 이미 등록된 a는 받는 곳이 같은 공고로 판정


class TopcvSaveIsolation(unittest.TestCase):
    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        import contextlib
        self.patches = [
            mock.patch.object(topcv, "supabase", object()),
            mock.patch.object(topcv, "load_existing_lookup_maps", lambda source="vieclam24h": ({}, {})),
            mock.patch.object(topcv, "retry_held_once", lambda sb: None),
            mock.patch.object(topcv, "enable_writes", contextlib.nullcontext),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        source_fields.JOB_ERRORS.reset()

    def _jobs(self, n):
        return [{"title": f"Job {i}", "source_url": f"u{i}"} for i in range(1, n + 1)]

    def test_one_error_does_not_stop_other_jobs(self):
        calls = []

        def fake(job, a, b, **k):
            calls.append(job["title"])
            if job["title"] == "Job 2":
                raise RuntimeError("500 Internal Server Error")
            return {"action": "inserted", "id": len(calls)}
        with mock.patch.object(topcv, "upsert_job_record", fake):
            topcv.save_to_supabase(self._jobs(3))
        self.assertEqual(calls, ["Job 1", "Job 2", "Job 3"])
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"u2"})

    def test_three_consecutive_errors_stop_run(self):
        calls = []

        def fake(job, a, b, **k):
            calls.append(job["title"])
            raise RuntimeError("connection reset")
        with mock.patch.object(topcv, "upsert_job_record", fake):
            with self.assertRaises(RuntimeError):
                topcv.save_to_supabase(self._jobs(5))
        self.assertEqual(len(calls), 3)

    def test_value_error_caused_by_system_failure_still_counts_as_system(self):
        """서버 오류 응답을 읽다 난 값 오류(원인 사슬에 OSError·httpx·postgrest)는 시스템 장애 — 연속 3건이면 멈춘다."""
        errors = source_fields.JobErrors()
        def chained(cause):
            try:
                try:
                    raise cause
                except BaseException as c:  # noqa: BLE001
                    raise ValueError("Expecting value: line 1 column 1") from c
            except ValueError as e:
                return e
        FakeHttpx = type("ConnectError", (Exception,), {"__module__": "httpx"})
        self.assertTrue(errors.is_per_job(ValueError("bad field")))
        self.assertFalse(errors.is_per_job(chained(ConnectionError("reset"))))
        self.assertFalse(errors.is_per_job(chained(FakeHttpx("down"))))
        self.assertFalse(errors.is_per_job(FakeHttpx("direct")))
        errors.add("a", chained(ConnectionError("x")), key="a")
        errors.add("b", chained(ConnectionError("x")), key="b")
        with self.assertRaises(RuntimeError):
            errors.add("c", chained(ConnectionError("x")), key="c")

    def test_main_exits_nonzero_when_a_job_failed(self):
        async def fake_crawl(**k):
            return self._jobs(2)

        def fake_save(jobs, source="vieclam24h"):
            source_fields.JOB_ERRORS.add("Job 1", RuntimeError("x"), key="u1")
        import asyncio
        with mock.patch.object(topcv, "crawl_vieclam24h", fake_crawl), \
                mock.patch.object(topcv, "save_to_json", lambda *a, **k: None), \
                mock.patch.object(topcv, "save_to_supabase", fake_save):
            with self.assertRaises(SystemExit) as cm:
                asyncio.run(topcv.main())
        self.assertNotEqual(cm.exception.code, 0)


class Vieclam24hSourceIdentity(unittest.TestCase):
    """원문 글 식별자: 목록 화면의 검색 꼬리표(?open_from·search_id)는 볼 때마다 바뀐다(#6255 저장 주소 사례).
    같은 글을 다시 만나면 주소 꼬리표가 달라도 같은 기존 공고로 대조돼야 한다."""
    STORED = ("https://vieclam24h.vn/khach-san-nha-hang-du-lich/nhan-vien-phuc-vu-c5p210000187id200992606.html"
              "?open_from=0301_1_1&search_id=a6d7221ce10a9fce6838dc2a2fb05187")
    AGAIN = ("https://vieclam24h.vn/khach-san-nha-hang-du-lich/nhan-vien-phuc-vu-c5p210000187id200992606.html"
             "?open_from=0301_1_2&search_id=0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f")
    BARE = "https://vieclam24h.vn/khach-san-nha-hang-du-lich/nhan-vien-phuc-vu-c5p210000187id200992606.html"

    def test_search_tail_is_not_part_of_identity(self):
        self.assertEqual(topcv.canonical_source_url(self.STORED), self.BARE)
        self.assertEqual(topcv.canonical_source_url(self.AGAIN), self.BARE)
        self.assertEqual(topcv.canonical_source_url(self.BARE + "#apply"), self.BARE)

    def test_address_without_html_post_number_is_kept(self):
        url = "https://example.com/jobs?id=123"
        self.assertEqual(topcv.canonical_source_url(url), url, "글 번호가 꼬리표에 있는 주소는 바꾸지 않음")
        self.assertIsNone(topcv.canonical_source_url(None))

    def test_recollected_listing_matches_stored_job(self):
        row = {"id": 6255, "title": "Nhân viên phục vụ", "company": "Hikari", "source_url": self.STORED}
        db = {"local_jobs": [row]}

        class _Q:
            def __init__(self, rows): self.rows = rows
            def select(self, *_a, **_k): return self
            def like(self, *_a, **_k): return self
            def order(self, *_a, **_k): return self
            def range(self, lo, hi): self.rows = self.rows[lo:hi + 1]; return self
            def execute(self): return types.SimpleNamespace(data=self.rows)

        with mock.patch.object(topcv, "supabase", types.SimpleNamespace(table=lambda _n: _Q(db["local_jobs"]))):
            by_source_url, by_key = topcv.load_existing_lookup_maps()
        renamed = {"source_url": self.AGAIN, "title": "Nhân viên phục vụ (sửa tiêu đề)", "company": "Hikari"}
        self.assertIs(topcv.match_existing_row(renamed, by_source_url, by_key), row,
                      "제목이 바뀌고 꼬리표가 달라도 같은 원문 글이면 같은 기존 공고")


class ExistingLookupAfterDetailFill(unittest.TestCase):
    """#6454(2026-11-25): 등록 뒤 상세 정리(detail-fill 원문에서 다시 만듦)가 설명의 [source:vieclam24h] 표시를 지우면
    수집기의 기존 공고 목록에서 빠져 '새 공고'로 처리됐다(검증 저장 45630753016). 기존 공고는 원본 식별자(source_url)로도 찾는다."""

    class _Table:
        def __init__(self, rows):
            self.rows, self.filters = rows, []

        def select(self, *_a, **_k):
            return self

        def like(self, column, pattern):
            import re
            rx = re.compile("^" + ".*".join(re.escape(x) for x in pattern.split("%")) + "$", re.S)
            self.filters.append(lambda r: bool(rx.match(str(r.get(column) or ""))))
            return self

        def order(self, column):
            self.rows = sorted(self.rows, key=lambda r: r[column])
            return self

        def range(self, lo, hi):
            self.window = (lo, hi + 1)
            return self

        def execute(self):
            got = [r for r in self.rows if all(f(r) for f in self.filters)]
            lo, hi = getattr(self, "window", (0, len(got)))
            return types.SimpleNamespace(data=got[lo:hi])

    URL = "https://vieclam24h.vn/lao-dong-pho-thong/nhan-vien-phuc-vu-c49p210000160id200988528.html?open_from=0301_1_10&search_id=x"

    def _maps(self, rows, source="vieclam24h"):
        with mock.patch.object(topcv, "supabase", types.SimpleNamespace(table=lambda _n: self._Table(rows))):
            return topcv.load_existing_lookup_maps(source=source)

    def test_rebuilt_description_still_found_by_source_url(self):
        rebuilt = {"id": 6454, "title": "Nhân viên phục vụ", "company": "Gusto Thai Restaurant",
                   "description": "Nội dung công việc\nPhục vụ khách", "source_url": self.URL}
        by_source_url, by_key = self._maps([rebuilt])
        job = {"source_url": self.URL, "title": "Nhân viên phục vụ", "company": "Gusto Thai Restaurant"}
        self.assertIs(topcv.match_existing_row(job, by_source_url, by_key), rebuilt, "상세 정리 뒤에도 같은 원문 글은 기존 공고")

    def test_rows_beyond_first_1000_are_read(self):
        # 한 번에 받는 상한(1000줄)에서 잘리지 않고 줄 번호 순서로 끝까지 나눠 읽는다(받는 곳 existingRows와 같은 방식)
        rows = [{"id": i, "title": f"Nhân viên {i}", "company": "Gusto", "description": "[source:vieclam24h] x",
                 "source_url": f"https://vieclam24h.vn/x-c1p1id{i}.html"} for i in range(2500, 0, -1)]
        by_source_url, by_key = self._maps(rows)
        self.assertEqual(len(by_key), 2500)
        late = {"source_url": "https://vieclam24h.vn/x-c1p1id2450.html", "title": "Nhân viên 2450", "company": "Gusto"}
        self.assertEqual(topcv.match_existing_row(late, by_source_url, by_key)["id"], 2450, "1000줄 뒤의 기존 공고도 찾는다")

    def test_same_title_company_other_branch_is_not_existing(self):
        a, b = "12 Nguyễn Trãi, Bắc Ninh", "99 Lý Thái Tổ, Bắc Ninh"
        rows = [{"id": 1, "title": "Nhân viên phục vụ", "company": "Hikari", "location": a, "description": "[source:vieclam24h] x"},
                {"id": 2, "title": "Nhân viên phục vụ", "company": "Hikari", "location": b, "description": "[source:vieclam24h] x"}]
        by_source_url, by_key = self._maps(rows)
        self.assertEqual(len(by_key), 2, "같은 제목·회사의 두 지점이 한 칸으로 합쳐지지 않음")
        job = {"title": "Nhân viên phục vụ", "company": "Hikari"}
        self.assertEqual(topcv.match_existing_row({**job, "location": b}, by_source_url, by_key)["id"], 2)
        self.assertEqual(topcv.match_existing_row({**job, "location": a}, by_source_url, by_key)["id"], 1)
        self.assertIsNone(topcv.match_existing_row({**job, "location": "5 Trần Hưng Đạo, Bắc Ninh"}, by_source_url, by_key),
                          "세 번째 지점은 기존 공고가 아님")

    def test_other_site_rows_stay_separate(self):
        fb = {"id": 1, "title": "Nhân viên phục vụ", "company": "Gusto Thai Restaurant",
              "description": "[source:facebook] x", "source_url": "https://www.facebook.com/groups/a/posts/1"}
        tagged = {"id": 2, "title": "t", "company": "c", "description": "[source:vieclam24h] x", "source_url": None}
        by_source_url, by_key = self._maps([fb, tagged])
        self.assertEqual(sorted(r["id"] for r in by_key.values()), [2], "다른 사이트 공고는 섞이지 않고, 주소 없는 예전 표시 공고는 그대로")
        _, vnw = self._maps([{**fb, "id": 3, "source_url": self.URL}], source="vietnamworks")
        self.assertEqual(vnw, {}, "vieclam24h 원문 주소는 vietnamworks 목록에 들어가지 않음")


class Vieclam24hScheduledSave(unittest.TestCase):
    """정기 수집 저장(--save-details): VPS 상세를 정기 저장 경로(save_to_supabase) 하나로 — 제외·오류 공고만 빠지고 나머지는 저장."""

    def test_saves_through_regular_path_and_isolates_errors(self):
        async def fake_from_detail(url, detail):
            if url == "boom":
                raise RuntimeError("파싱 실패")
            if url == "skip":
                return {"_skip": True, "_skip_reason": "deadline_expired", "title": "마감"}
            return {"source_url": url, "title": url, "active": False, "publish_gate_reason": "no_contact"}

        saved = []
        topcv.JOB_ERRORS.reset()
        with mock.patch.object(topcv, "job_from_detail", fake_from_detail), \
             mock.patch.object(topcv, "save_to_supabase", lambda jobs, **_k: saved.extend(jobs)):
            import asyncio
            asyncio.run(topcv.save_details([{"url": u, "detail": {}} for u in ("a", "boom", "skip", "b")]))
        self.assertEqual([j["source_url"] for j in saved], ["a", "b"], "연락처 없는 공고도 저장 경로로(공개는 DB 판정)")
        self.assertEqual(len(topcv.JOB_ERRORS.failed), 1)
        topcv.JOB_ERRORS.reset()


class TopcvRetryNextRun(unittest.TestCase):
    """TopCV는 '본 글' 상태 없이 DB에 있는 원문 주소(source_url)로 새 공고를 가린다 —
    받는 곳에 닿지 못한 공고는 DB에 없으므로 다음 수집에서 다시 새 공고로 넘기는지, 실제 upsert_job_record로 두 번 돌린다."""

    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        self.rows: dict[str, dict] = {}   # 가짜 local_jobs (source_url → 행) — 받는 곳이 등록한 결과
        self.unreachable: set[str] = set()
        self.sent: list[str] = []
        self.refreshed: list[int] = []

        def maps(source="vieclam24h"):
            rows = list(self.rows.values())
            return ({r["source_url"]: r for r in rows},
                    {topcv.canonical_job_key(r["title"], r["company"]): r for r in rows})

        def send(job, **_k):
            url = job["source_url"]
            self.sent.append(url)
            if url in self.unreachable:
                return {"kind": "retry", "status": "unreachable"}
            row = {k: job.get(k) for k in ("title", "company", "salary", "application_deadline", "description",
                                             "location", "source_url", "active", "admin_hidden")}
            row.update(id=len(self.rows) + 1, origin="crawler")
            self.rows[url] = row
            return {"kind": "done", "status": "registered", "job_ids": [row["id"]]}

        def refresh(sb, payload, job_id=None, update_fields=None):
            self.refreshed.append(job_id)
            return job_id

        self.patches = [
            mock.patch.object(topcv, "supabase", object()),
            mock.patch.object(topcv, "load_existing_lookup_maps", maps),
            mock.patch.object(topcv, "retry_held_once", lambda sb: None),
            mock.patch.object(topcv, "crawler_policy_errors", lambda job: []),
            mock.patch.object(topcv.intake_send, "send", send),
            mock.patch.object(topcv.intake_send, "resend", lambda *a, **k: {"sent": 0, "refused": 0, "left": 0}),
            mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "k" * 40}),
            mock.patch.object(topcv.ingest_gateway, "ingest_job", refresh),  # 다시 수집 갱신은 공통 refresh_job → 입구의 기존 공고 고치기
            # W4a 2차: 다시 수집 근무지 줄 판단이 읽는 DB(사람 확인 줄·지금 줄)는 이 가짜 DB에 없다
            mock.patch.object(topcv, "_has_existing_work_locations", lambda job_id: True),
            mock.patch.object(topcv, "_fetch_protected_work_locations", lambda job_id: []),
            mock.patch.object(topcv, "_work_locations_changed", lambda job_id, rows: False),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(source_fields.JOB_ERRORS.reset)

    def _jobs(self):
        return [{
            "title": f"Công nhân {i}", "company": f"CTY {i}", "location": "Bắc Ninh", "salary": "8 triệu",
            "description": "[source:vieclam24h] x", "application_deadline": "2026-12-31", "active": True,
            "admin_hidden": False, "origin": "crawler", "source_url": f"https://vieclam24h.vn/job-{i}.html",
            "publish_gate_reason": "ok", "crawler_version": "t", "_resolved_locations": [{"raw_address": "Bắc Ninh", "normalized_address": "bac ninh", "lat": None, "lng": None,
                                     "geocode_status": "failed", "geocode_source": None}],
            "_had_transient_geocode_failure": False,
        } for i in (1, 2, 3)]

    def test_existing_job_is_refreshed_through_the_entry_not_sent_again(self):
        topcv.save_to_supabase(self._jobs())
        self.assertEqual((len(self.sent), self.refreshed), (3, []), "새 공고는 받는 곳으로만 — 옛 입구로 저장하지 않는다")
        self.sent.clear()
        jobs = self._jobs()
        for j in jobs:
            j["salary"] = "9 triệu"
        topcv.save_to_supabase(jobs)
        self.assertEqual((self.sent, self.refreshed), ([], [1, 2, 3]), "기존 공고는 받는 곳에 다시 보내지 않고 바뀐 칸만 입구로 고친다")

    def test_expired_existing_job_is_not_refreshed(self):
        """#973: 마감 지난 기존 공고는 다시 수집 갱신하지 않는다(공개 상태를 되살리지 않게) — 새 공고는 받는 곳이 거른다."""
        topcv.save_to_supabase(self._jobs())
        self.sent.clear()
        kept = []
        with mock.patch.object(topcv, "TODAY", "2027-01-05"), \
                mock.patch.object(topcv, "keep_source", lambda job, **ev: kept.append((job["source_url"], ev["outcome"]))):
            jobs = self._jobs()
            for j in jobs:
                j["salary"] = "9 triệu"  # 바뀐 칸이 있어도 갱신하지 않는다
            topcv.save_to_supabase(jobs)
        self.assertEqual((self.sent, self.refreshed), ([], []), "마감 지난 기존 공고는 입구도 받는 곳도 부르지 않는다")
        # 갱신하지 않은 이번 원문은 원본 보관에 남는다(Lee 2026-12-05 — 바뀐 원문 유실 0)
        self.assertEqual(sorted(o for _, o in kept), ["expired_existing_untouched"] * 3)
        self.assertTrue(all(r["salary"] == "8 triệu" for r in self.rows.values()))

    def test_save_details_keeps_source_of_failed_and_skipped(self):
        """원본 보존(Lee 2026-12-05): 상세 처리 실패·제외로 입구에 가지 않는 공고도 받은 원본은 보관(임시 보관 파일 만료와 분리)."""
        kept = []

        async def fake_detail(url, detail):
            if url.endswith("1"):
                raise ValueError("bad detail")
            return {"source": "vieclam24h", "source_url": url, "source_text": "x", "title": "t", "_skip": True, "_skip_reason": "office"}
        with mock.patch.object(topcv, "job_from_detail", fake_detail), mock.patch.object(topcv, "save_to_supabase", lambda jobs: None), \
                mock.patch.object(topcv, "keep_source", lambda job, **ev: kept.append((job["source_url"], ev["outcome"], job["source_text"]))):
            asyncio.run(topcv.save_details([{"url": "https://a/1", "detail": {"t": "Tuyển"}}, {"url": "https://a/2", "detail": {}}]))
        self.assertEqual([(u, o) for u, o, _ in kept], [("https://a/1", "detail_failed"), ("https://a/2", "skipped")])
        self.assertIn("Tuyển", kept[0][2])  # 처리 전 실패는 받은 상세 그대로

    def test_undelivered_job_is_sent_again_as_new_next_run(self):
        u2 = "https://vieclam24h.vn/job-2.html"
        self.unreachable = {u2}
        topcv.save_to_supabase(self._jobs())
        self.assertNotIn(u2, self.rows)
        self.assertEqual(len(self.rows), 2)
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {u2})
        source_fields.JOB_ERRORS.reset()
        self.unreachable = set()
        self.sent.clear()
        topcv.save_to_supabase(self._jobs())
        self.assertEqual(self.sent, [u2])  # 2번만 다시 넘김, 1·3은 기존 공고로 처리
        self.assertEqual(len(self.rows), 3)
        self.assertEqual(source_fields.JOB_ERRORS.failed, [])


class StateDirOverride(unittest.TestCase):
    """GitHub 실행기에서 계정 잠금·본 글 기록이 실행 사이 유지되도록 상태 폴더를 바꿀 수 있는지(#872)."""

    def test_env_moves_lock_and_seen_files(self):
        import importlib, os, tempfile
        d = tempfile.mkdtemp()
        with mock.patch.dict(os.environ, {"CRAWLER_STATE_DIR": d}):
            m = importlib.reload(fb)
            self.assertEqual(str(m.ACCOUNT_LOCK_PATH.parent), d)
            self.assertEqual(str(m.SEEN_STATE_PATH.parent), d)
            m.write_account_lock("checkpoint", "https://www.facebook.com/groups/x")
            self.assertIsNotNone(m.account_lock_reason())   # 다음 실행(같은 폴더)에서 잠금이 보인다
        importlib.reload(fb)

    def test_legacy_lock_still_locks_after_move(self):
        import importlib, os, tempfile
        d, legacy = tempfile.mkdtemp(), Path(tempfile.mkdtemp())
        with mock.patch.dict(os.environ, {"CRAWLER_STATE_DIR": d}):
            m = importlib.reload(fb)
            with mock.patch.object(m, "LEGACY_STATE_DIR", legacy):
                self.assertIsNone(m.account_lock_reason())
                (legacy / "FACEBOOK_ACCOUNT_LOCK").write_text("checkpoint", encoding="utf-8")
                self.assertEqual(m.account_lock_reason(), "checkpoint")  # 예전 폴더 잠금도 잠금
                (legacy / "facebook_seen.json").write_text('{"g": {"keys": ["id:1"]}}', encoding="utf-8")
                self.assertEqual(m.load_seen_state()["g"]["keys"], ["id:1"])  # 예전 본 글 기록 이어받기
        importlib.reload(fb)

    def test_default_is_shared_home_folder(self):
        import importlib, os
        env = {k: v for k, v in os.environ.items() if k != "CRAWLER_STATE_DIR"}
        with mock.patch.dict(os.environ, env, clear=True):
            m = importlib.reload(fb)
            self.assertEqual(m.STATE_DIR, Path.home() / "jobi-crawler-state" / "facebook")  # 계정 공용 폴더(#881)
            self.assertEqual(m.LEGACY_STATE_DIR, Path(m.__file__).parent / "state")
        importlib.reload(fb)


class CompanyLeftToIntake(unittest.TestCase):
    """Facebook 수집기는 회사 이름을 읽지 않는다 — 받는 곳이 AI로 읽는다(#1503 8-2). 서버를 부르지 않고, 열쇠가 없어도 멈추지 않는다."""

    def test_parse_post_does_not_call_server(self):
        def boom(*_a, **_k):
            raise AssertionError("위치 확인 서버를 부르면 안 된다")
        with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", boom):
            job = fb.parse_post({"text": "CTY A tuyển công nhân\nLương 8 triệu\nLH 0912345678", "images": [], "location": ""})
        self.assertTrue(job["_company_from_text"])
        self.assertEqual(job["company"], "Nhà tuyển dụng Facebook")


class Vieclam24hListingFailure(unittest.TestCase):
    """#872 실제 시험(run 44026690666): 목록 페이지 24곳이 전부 0건인데 '수집 완료 0개'로 성공 처리됐다."""

    def test_block_titles(self):
        for t in ("Just a moment...", "Attention Required! | Cloudflare", "Verify you are human", "Access denied"):
            self.assertTrue(topcv.is_blocked_title(t), t)
        self.assertFalse(topcv.is_blocked_title("Việc làm Nhà máy - Vieclam24h"))
        self.assertFalse(topcv.is_blocked_title(""))

    def test_all_pages_empty_is_failure(self):
        self.assertIsNotNone(topcv.listing_failure(24, 24))
        self.assertIsNone(topcv.listing_failure(24, 23))   # 하나라도 공고가 있으면 정상
        self.assertIsNone(topcv.listing_failure(0, 0))     # 페이지를 안 열었으면(신규 목표 도달 등) 판단 안 함


class SharedCounter(unittest.TestCase):
    def setUp(self):
        source_fields.JOB_ERRORS.reset()

    def test_limit_matches_crawl_guard_three(self):
        self.assertEqual(source_fields.JobErrors.LIMIT, 3)

    def test_reset_clears(self):
        source_fields.JOB_ERRORS.add("a", RuntimeError("x"), key="k")
        source_fields.JOB_ERRORS.reset()
        self.assertEqual(source_fields.JOB_ERRORS.failed, [])


def _v24_job(**kw):
    job = {"title": "Nhân viên phục vụ", "company": "CTY A", "location": "Hà Nội", "source_url": "https://vieclam24h.vn/a.html",
           "employer_phone": "", "contact_zalo": "", "active": True, "publish_gate_reason": "ok", "_resolved_locations": []}
    job.update(kw)
    return job


class DetailsFile(unittest.TestCase):
    """#884 B안: VPS가 받은 상세(파일)를 GitHub 서버가 사이트 접속 없이 저장 단계(--save-details)로 처리한다."""

    def _args(self, argv):
        return topcv.resolve_cli_mode(topcv.build_arg_parser().parse_args(argv))

    def test_cli_modes(self):
        self.assertEqual(self._args(["--save-details", "d.json", "--confirm-write"]), "save_details")
        self.assertEqual(self._args(["--dry-run-urls", "https://vieclam24h.vn/a.html", "--save-details-to", "d.json"]), "dry_run_urls")
        # 2026-11-26(#701·#1071): 정기 수집이 받은 상세를 그대로 남긴다 — 다음 단계가 같은 공고를 사이트에 다시 접속하지 않게.
        self.assertEqual(self._args(["--save-details-to", "d.json", "--confirm-full-crawl"]), "full_crawl")
        for argv in (["--save-details", "d.json"], ["--save-details-to", "d.json"],
                     ["--save-details", "d.json", "--confirm-write", "--dry-run-urls", "https://vieclam24h.vn/a.html"],
                     # 검증 저장·단건 일반 등록은 없앴다(#1503 8단계 — 새 공고는 받는 곳 한 곳): 인자 자체가 없다
                     ["--verify-write-details", "d.json", "--verify-write", "--confirm-write"],
                     ["--verify-write-urls", "https://vieclam24h.vn/a.html", "--verify-write", "--confirm-write"],
                     ["--save-details", "d.json", "--confirm-write", "--publish-one"]):
            with self.subTest(argv=argv), self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                self._args(argv)

    def test_full_crawl_keeps_fetched_details_without_second_visit(self):
        """전체 수집의 process_job_url이 받은 상세를 DETAILS_SINK에 그대로 남긴다(꺼져 있으면 남기지 않음)."""
        import asyncio
        calls = []
        async def fake_fetch(page, url):
            calls.append(url)
            return {"title": "T " + url}
        async def fake_build(url, detail, listing_hint=None):
            return {"source_url": url}
        with mock.patch.object(topcv, "fetch_job_detail", fake_fetch), mock.patch.object(topcv, "job_from_detail", fake_build):
            topcv.DETAILS_SINK = None
            asyncio.run(topcv.process_job_url(None, "u0"))
            topcv.DETAILS_SINK = []
            try:
                asyncio.run(topcv.process_job_url(None, "u1"))
                asyncio.run(topcv.process_job_url(None, "u2"))
                self.assertEqual([{k: v for k, v in i.items() if k != "read_at"} for i in topcv.DETAILS_SINK], [{"url": "u1", "detail": {"title": "T u1"}}, {"url": "u2", "detail": {"title": "T u2"}}])
                self.assertTrue(all(i["read_at"] for i in topcv.DETAILS_SINK), "상세를 읽은 시각을 함께 남긴다(저장 단계가 받는 곳에 그대로)")
            finally:
                topcv.DETAILS_SINK = None
        self.assertEqual(calls, ["u0", "u1", "u2"], "공고마다 사이트 접속은 한 번")

    def test_details_file_limits(self):
        import json, tempfile
        for items, ok in (([{"url": "u", "detail": {}}], True), ([], False), ([{"url": "u", "detail": {}}] * 11, False), ([{"url": "u"}], False)):
            with self.subTest(n=len(items), ok=ok), tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
                json.dump(items, f)
            if ok:
                self.assertEqual(len(topcv.load_details_file(f.name)), 1)
            else:
                with self.assertRaises(SystemExit):
                    topcv.load_details_file(f.name)

def _fb_job(title: str, desc: str, **extra) -> dict:
    job = {"title": title, "company": "Cty ABC", "employer_phone": "0987654321", "category": "khac", "salary": "",
           "description": "[source:facebook] " + desc}
    job.update(extra)
    return job


class FacebookDecisionSplit(unittest.TestCase):
    """명백한 부적합과 '지금 근거로 판정 못 함'을 구별한다(Lee 2026-11-22 크롤링 정상화).
    예전에는 둘 다 ambiguous·missing_required로 '본 글' 기록이 돼 다시 판정할 기회 없이 영구 제외됐다."""

    def test_clear_unsuitable_posts_stay_final(self):
        # 전담 채권 추심(돈 문제) / 기업 간 계약 영업(정책 exclude) / 구직자 홍보 — 명백한 제외. 연락처 없음은 여기가 아니다(아래 review)
        self.assertEqual(fb.judge_parsed_job(_fb_job("Nhân viên thu hồi nợ", "Thu hồi nợ khách hàng, lương 10 triệu"))[0], "money")
        self.assertEqual(fb.judge_parsed_job(_fb_job(
            "Nhân viên kinh doanh B2B", "Tìm kiếm khách hàng doanh nghiệp, chăm sóc khách hàng doanh nghiệp, ký hợp đồng cung cấp với doanh nghiệp, bán hàng B2B."))[0],
            "policy_excluded")
        for code in ("money", "policy_excluded", "self_promo"):
            self.assertIn(code, fb.FINAL_DECISIONS)
            self.assertNotIn(code, fb.HOLD_DECISIONS)

    def test_recognition_failures_are_held_not_final(self):
        # 정책 review(근거 부족) / 제목 읽기 실패 / 직무 불분명 — 부적합이라는 근거가 아니다 → 보류(HOLD), '본 글'(FINAL)이 아니다
        cases = [
            _fb_job("Sale Executive", "Đại lý, ca 1/ca 2, thu nhập 30 triệu, hoa hồng là phần lớn thu nhập.", salary="30 triệu VND"),
            _fb_job("", "Cần tuyển phục vụ quán cafe, lương 7 triệu"),
            _fb_job("Tuyển gấp 5 bạn", "Tuyển gấp 5 bạn, lương cao."),
        ]
        for job in cases:
            code, reasons = fb.judge_parsed_job(dict(job))
            self.assertEqual(code, "review", (job["title"], reasons))
            self.assertIn(code, fb.HOLD_DECISIONS)
            self.assertNotIn(code, fb.FINAL_DECISIONS)
            self.assertNotIn(code, fb.RETRY_DECISIONS)
        self.assertEqual(fb.FINAL_DECISIONS & {"ambiguous"}, set(), "ambiguous는 더 이상 '본 글'로 기록하지 않는다")

    def test_body_not_acquired_is_retried_not_final(self):
        job = _fb_job("Phục vụ quán cafe", "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, làm ca sáng, ưu tiên nữ ... Xem thêm")
        self.assertEqual(fb.judge_parsed_job(job)[0], "truncated")
        self.assertIn("truncated", fb.RETRY_DECISIONS)

    def test_complete_post_still_accepted(self):
        job = _fb_job("Tuyển phục vụ quán cafe", "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, làm ca sáng, liên hệ 0987654321")
        self.assertEqual(fb.judge_parsed_job(job), ("accepted", []))

    def test_evaluate_post_returns_the_parsed_job_only_for_hold(self):
        now = fb.datetime(2026, 11, 22, 12, 0)
        fresh = {"estimate": "2026-11-22T10:00", "precision": "hour"}
        vague = "Tuyển gấp 5 bạn, lương cao. LH 0987654321"
        with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": ""}):
            code, reasons, job = fb.evaluate_post(vague, fresh, True, "Bắc Ninh", now=now)
            self.assertEqual(code, "review")
            self.assertTrue(job and job["title"], "보관할 수 있게 읽은 공고를 돌려준다")
            code, reasons, job = fb.evaluate_post("Cần tuyển nhân viên thu hồi nợ, lương 10 triệu. LH 0987654321", fresh, True, "Bắc Ninh", now=now)
            self.assertEqual((code, job), ("money", None))


class _FakeHoldTable:
    def __init__(self, store: dict, fail: bool):
        self.store, self.fail = store, fail

    def upsert(self, row, on_conflict=None, ignore_duplicates=False):
        self.row = row
        return self

    def execute(self):
        if self.fail:
            raise RuntimeError("db down")
        self.store.setdefault(self.row["name"], self.row)
        return type("R", (), {"data": [self.row]})()


class _FakeHoldClient:
    def __init__(self, fail_titles=()):
        self.store, self.fail_titles = {}, set(fail_titles)
        self._last = None

    def table(self, name):
        assert name == "research_artifacts", name
        outer = self

        class T(_FakeHoldTable):
            def upsert(self, row, on_conflict=None, ignore_duplicates=False):
                self.fail = row["payload"].get("title") in outer.fail_titles
                return super().upsert(row, on_conflict, ignore_duplicates)

        return T(self.store, False)


class FacebookReviewHold(unittest.TestCase):
    """판단 보류 글은 보류함(review)에 보관된 뒤에만 '본 글'로 기록된다 — 보관 실패는 기록하지 않아 다음 실행에서 다시 만난다."""

    def setUp(self):
        source_fields.JOB_ERRORS.reset()

    def _stats(self, jobs):
        return [{"group": "g", "state": "ok", "final_keys": ["done"], "hold_keys": [j["fb_post_key"] for j in jobs], "held_jobs": jobs}]

    def _job(self, key, title):
        return {**_fb_job(title, "Tuyển gấp, lương cao. 0987654321"), "fb_post_key": key, "_hold_reason": "incomplete_role_evidence",
                "source_text": "Tuyển gấp, lương cao. 0987654321", "location": "Bắc Ninh"}

    def test_held_post_is_stored_then_recorded_as_seen(self):
        client = _FakeHoldClient()
        stats = self._stats([self._job("id:1", "Tuyển gấp")])
        with mock.patch.object(fb, "supabase", client):
            self.assertEqual(fb.hold_review_posts(stats), 1)
        (row,) = client.store.values()
        self.assertEqual((row["kind"], row["meta"]["status"], row["meta"]["reason"]), ("location-hold", "review", "incomplete_role_evidence"))
        self.assertTrue(row["payload"]["source_url"].endswith("1") or row["payload"].get("source_url"), "원문 출처가 payload에 남는다(R3)")
        self.assertIn("id:1", stats[0]["final_keys"])
        self.assertTrue(row["meta"]["next_at"] > row["meta"]["held_at"], "첫 재판정은 하루 뒤")

    def test_store_failure_is_not_recorded_as_seen(self):
        client = _FakeHoldClient(fail_titles={"실패"})
        stats = self._stats([self._job("id:1", "실패"), self._job("id:2", "Tuyển gấp")])
        with mock.patch.object(fb, "supabase", client):
            self.assertEqual(fb.hold_review_posts(stats), 1, "한 건 실패가 다른 글의 보관을 막지 않는다")
        self.assertNotIn("id:1", stats[0]["final_keys"], "보관 못 한 글은 본 글로 기록하지 않는다 → 다음 실행에서 다시")
        self.assertIn("id:2", stats[0]["final_keys"])
        self.assertTrue(source_fields.JOB_ERRORS.failed, "실행 결과는 실패로 남는다")

    def test_save_and_mark_seen_records_only_stored_holds(self):
        client = _FakeHoldClient(fail_titles={"실패"})
        stats = self._stats([self._job("id:1", "실패"), self._job("id:2", "Tuyển gấp")])
        captured = {}
        with mock.patch.object(fb, "supabase", client), mock.patch.object(fb, "save_to_supabase", lambda jobs: []), \
                mock.patch.object(fb, "save_seen_state", lambda state, gs: captured.setdefault("keys", list(gs[0]["final_keys"]))):
            fb.save_and_mark_seen([], {}, stats)
        self.assertEqual(sorted(captured["keys"]), ["done", "id:2"])

    def test_recheck_clears_when_the_judgement_code_now_allows(self):
        """고친 판정 코드(예: 직무 낱말 보강)가 들어가면 보류 글이 허용으로 풀리고, 다시 읽은 칸이 payload에 반영된다."""
        text = "Tuyển gấp 5 bạn, lương cao. LH 0987654321"
        payload = {**fb.to_db_payload({**_fb_job("Tuyển gấp 5 bạn", text), "fb_post_key": "id:3", "source_text": text}), "source_text": text, "location": "Bắc Ninh"}
        with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": ""}):
            fixed, why, excluded = fb.review_recheck(payload)
            self.assertEqual((why, excluded), ("직무/연락처가 불분명한 일반 모집글", False), "코드가 그대로면 보류 유지")
            with mock.patch.object(fb, "is_ambiguous_job", lambda job: False):
                fixed, why, excluded = fb.review_recheck(payload)
        self.assertEqual((why, excluded), (None, False))
        self.assertEqual(fixed["source_url"], payload["source_url"], "원문 출처는 바꾸지 않는다")

    def test_recheck_ends_when_now_clearly_unsuitable(self):
        text = "Cần tuyển nhân viên thu hồi nợ, lương 10 triệu. LH 0987654321"
        payload = {"title": "x", "company": "y", "description": "[source:facebook] " + text, "source_text": text, "location": "Bắc Ninh"}
        with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": "CTY A"}):
            _p, why, excluded = fb.review_recheck(payload)
        self.assertEqual((why, excluded), ("dedicated_debt_collection", True))

    def test_registered_for_facebook_source_tag(self):
        self.assertIs(fb.ingest_gateway.REVIEW_RECHECK["facebook"], fb.review_recheck)


class FacebookRetryHeldCli(unittest.TestCase):
    """정기 수집이 멈춰 있어도 보류 공고가 끊기지 않게 — Facebook 접속·쿠키 없이 보류함만 다시 확인하는 수동 입구."""

    def test_flag_runs_hold_retry_without_facebook_cookies(self):
        import asyncio
        calls = []
        with mock.patch.object(fb, "supabase", object()), mock.patch.object(fb, "FB_C_USER", ""), mock.patch.object(fb, "FB_XS", ""), \
                mock.patch.object(fb.intake_send, "retry_held", lambda company=None: calls.append("intake") or (["registered"], "")), \
                mock.patch.object(fb.ingest_gateway, "retry_held", lambda client: calls.append(client) or {"registered": 1}):
            self.assertEqual(asyncio.run(fb.main(["--retry-held"])), 0)
        self.assertEqual(len(calls), 2, "쿠키 없이 보류함 다시 확인만 한다(정기 수집을 켜는 것이 아니다)")
        self.assertEqual(calls[0], "intake", "받는 곳 보류함 다시 확인도 부른다(C-09)")

    def test_intake_held_retry_prints_only_statuses_and_skips_without_key(self):
        import asyncio
        sent = []
        answers = iter([(200, {"retried": "registered"}), (200, {"retried": None})])
        fake_post = lambda body: (sent.append(body), next(answers))[1]  # noqa: E731
        buf = io.StringIO()
        with mock.patch.object(fb, "supabase", object()), mock.patch.dict(os.environ, {"INTAKE_RECEIVE_KEY": "k" * 40}), \
                mock.patch.object(fb.intake_send, "_post", fake_post), \
                mock.patch.object(fb.ingest_gateway, "retry_held", lambda client: {}), contextlib.redirect_stdout(buf):
            self.assertEqual(asyncio.run(fb.main(["--retry-held"])), 0)
        self.assertEqual(sent, [{"retry_held": True}] * 2)
        self.assertIn("받는 곳 보류함 다시 확인 1건: registered", buf.getvalue())
        buf = io.StringIO()
        env = {k: v for k, v in os.environ.items() if k != "INTAKE_RECEIVE_KEY"}
        with mock.patch.object(fb, "supabase", object()), mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(fb.ingest_gateway, "retry_held", lambda client: {}), contextlib.redirect_stdout(buf):
            self.assertEqual(asyncio.run(fb.main(["--retry-held"])), 0, "열쇠가 없어도 실패하지 않고 안내만")
        self.assertIn("INTAKE_RECEIVE_KEY", buf.getvalue())

    def test_without_server_credentials_it_fails_loudly(self):
        import asyncio
        with mock.patch.object(fb, "supabase", None), mock.patch.object(fb.intake_send, "retry_held", lambda company=None: None):
            self.assertEqual(asyncio.run(fb.main(["--retry-held"])), 1)



# ── 크롤링 정상화 1번 그룹(Lee 2026-11-22): 수집·인식·제외 규칙, 미리 보기 → 선택 저장 연결 ─────────────────────────────
# 판정은 네 갈래: 정상(accepted) / 인식 실패(review → 보류함) / 명백한 제외(근거 기록 후 종결) / 파서·수집기 오류(JOB_ERRORS, 보류함 아님).
import contextlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import tempfile  # noqa: E402

_NOW = fb.datetime(2026, 11, 22, 12, 0)
_FRESH = {"estimate": "2026-11-22T10:00", "precision": "hour"}

FACTORY_POST = ("CÔNG TY TNHH ABC KCN QUẾ VÕ TUYỂN CÔNG NHÂN SẢN XUẤT 20 NAM NỮ\n"
                "Làm việc dưới sự hướng dẫn của kỹ sư và trưởng phòng sản xuất, ca ngày 8h.\n"
                "Lương 9 triệu - 12 triệu/tháng. Liên hệ 0987654321")
PAY_PHRASE_POST = "Quán Phở Hà Nội cần tuyển 2 bạn phục vụ. Quán trả 8 triệu/tháng, bao ăn trưa. Liên hệ 0987654321"
NEED_N_POST = "Quán cần 2 bạn, lương 8tr. Zalo 0987654321"
OFFICE_POST = "TUYỂN KẾ TOÁN TỔNG HỢP\nLương 12 triệu. Liên hệ 0987654321"
SCAM_POST = "Tôi nhiều tiền quá, muốn công đức thì sợ người ta bảo rửa tiền. 1 tháng tôi trả 100 triệu"
MULE_POST = "Cần người nhận chuyển khoản hộ, trả 50 triệu mỗi tháng, không cần kinh nghiệm"
VAGUE_POST = "Tuyển gấp 5 bạn, lương cao. LH 0987654321"
NO_CONTACT_POST = "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, làm ca sáng, ưu tiên nữ nhanh nhẹn"
MONEY_POST = "Cần tuyển nhân viên thu hồi nợ, lương 10 triệu. LH 0987654321"
NORMAL_POST = "Cần tuyển 2 bạn phục vụ quán cafe khu Kinh Bắc, lương 7 triệu/tháng, làm ca sáng, liên hệ 0987654321"


class OverExclusionOfRealPosts(unittest.TestCase):
    """not_job·office(12-14 삭제) 사전 거름이 실제 유효 구인 글을 보류함·등록 도달 전에 영구 제외하던 것 — 명백한 근거가 있을 때만 종결."""

    def test_office_words_no_longer_decide_in_the_collector(self):
        # 사무/전문직 낱말 거름은 지웠다(대표 2026-12-14 A안) — 대분류로 가르지도 않는다(대표 2026-12-22, 전 직무 수집)
        self.assertFalse(hasattr(fb, "office_job_term") or hasattr(fb, "is_office_job") or hasattr(fb, "OFFICE_JOB_PATTERNS"))
        self.assertNotIn("office", fb.FINAL_DECISIONS)

    def test_hiring_post_with_pay_phrase_is_a_job(self):
        # '8 triệu를 준다'는 보수 문구가 구인 글에도 흔하다 — 예전에는 not_job으로 영구 제외
        self.assertIsNone(fb.non_job_evidence(PAY_PHRASE_POST))

    def test_explicit_need_n_people_is_a_job(self):
        self.assertIsNone(fb.non_job_evidence(NEED_N_POST))

    def test_clear_evidence_is_still_excluded_with_the_evidence_recorded(self):
        self.assertIsNotNone(fb.non_job_evidence(SCAM_POST), "자금 세탁·기부 낱말 — 명백한 비구인")
        self.assertIsNotNone(fb.non_job_evidence(MULE_POST), "직무 근거 없이 보수만 내거는 글")
        code, reasons, _ = fb.evaluate_post(SCAM_POST, _FRESH, True, "Bắc Ninh", now=_NOW)
        self.assertEqual(code, "not_job")
        self.assertIn("자금 세탁", reasons[0], "비구인 근거를 사유에 남긴다")

    def test_over_excluded_posts_now_reach_the_normal_path(self):
        with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": "CTY ABC"}):
            for text in (FACTORY_POST, PAY_PHRASE_POST, NEED_N_POST):
                code, reasons, job = fb.evaluate_post(text, _FRESH, True, "Bắc Ninh", now=_NOW)
                self.assertNotIn(code, ("not_job", "office"), (text[:40], code, reasons))


class FourWayClassification(unittest.TestCase):
    """정상 / 인식 실패(review) / 명백한 제외 / 파서·수집기 오류 — 서로 다른 곳으로 간다."""

    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        patcher = mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": "CTY ABC"})
        patcher.start()
        self.addCleanup(patcher.stop)

    def _eval(self, text):
        return fb.evaluate_post(text, _FRESH, True, "Bắc Ninh", now=_NOW)

    def test_missing_contact_is_review_not_permanent_exclusion(self):
        code, reasons, job = self._eval(NO_CONTACT_POST)
        self.assertEqual((code, reasons), ("review", ["연락처 없음"]))
        self.assertTrue(job, "보관할 수 있게 읽은 공고를 돌려준다")
        self.assertIn(code, fb.HOLD_DECISIONS)
        self.assertNotIn(code, fb.FINAL_DECISIONS)
        self.assertNotIn("missing_required", fb.FINAL_DECISIONS, "연락처 미기재는 영구 제외 사유가 아니다")
        # 공개 불가는 그대로: 저장 직전 방어선은 연락처 없는 공고를 막는다
        self.assertIn("연락처 없음", fb.missing_required(job))

    def test_four_outcomes(self):
        self.assertEqual(self._eval(NORMAL_POST)[0], "accepted")
        self.assertEqual(self._eval(VAGUE_POST)[0], "review")
        self.assertEqual(self._eval(MONEY_POST)[0], "money")
        self.assertNotIn(self._eval(OFFICE_POST)[0], ("office", "not_job"), "사무직 낱말로 영구 제외하지 않음 — AI 직업분류가 가름")
        self.assertEqual(self._eval(SCAM_POST)[0], "not_job")

    def test_parser_exception_goes_to_error_record_not_hold_or_seen(self):
        with mock.patch.object(fb, "evaluate_post", side_effect=ValueError("DOM 구조 변경으로 제목 줄 추출 실패")):
            code, reasons, job = fb.evaluate_post_isolated("id:9", NORMAL_POST, _FRESH, True, "Bắc Ninh", None, _NOW, 3)
        self.assertEqual((code, job), ("parser_error", None))
        self.assertIn("ValueError", reasons[0])
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:9"}, "공통 장애 기록(JOB_ERRORS)에 남는다")
        for group in (fb.FINAL_DECISIONS, fb.HOLD_DECISIONS):
            self.assertNotIn("parser_error", group, "보류함에 묻히지도 '본 글'로 기록되지도 않는다 → 다음 실행에서 다시")

    def test_value_errors_never_stop_but_three_system_errors_in_a_row_do(self):
        with mock.patch.object(fb, "evaluate_post", side_effect=ValueError("x")):
            fb.evaluate_post_isolated("id:1", "t", _FRESH, True, "B", None, _NOW, 3)
            fb.evaluate_post_isolated("id:2", "t", _FRESH, True, "B", None, _NOW, 3)
        self.assertEqual(fb.evaluate_post_isolated("id:3", NORMAL_POST, _FRESH, True, "Bắc Ninh", None, _NOW, 3)[0], "accepted")
        with mock.patch.object(fb, "evaluate_post", side_effect=ValueError("x")):
            fb.evaluate_post_isolated("id:4", "t", _FRESH, True, "B", None, _NOW, 3)
            fb.evaluate_post_isolated("id:5", "t", _FRESH, True, "B", None, _NOW, 3)
            fb.evaluate_post_isolated("id:6", "t", _FRESH, True, "B", None, _NOW, 3)  # 글 값 오류는 몇 건이 쌓여도 멈추지 않는다
        self.assertEqual(len(source_fields.JOB_ERRORS.failed), 5, "멈추지 않아도 실패 사유는 모두 기록")
        with mock.patch.object(fb, "evaluate_post", side_effect=OSError("연결 끊김")):
            fb.evaluate_post_isolated("id:7", "t", _FRESH, True, "B", None, _NOW, 3)
            fb.evaluate_post_isolated("id:8", "t", _FRESH, True, "B", None, _NOW, 3)
            with self.assertRaises(RuntimeError):  # 시스템 장애(네트워크)는 연속 3건이면 안전 중단 그대로
                fb.evaluate_post_isolated("id:9", "t", _FRESH, True, "B", None, _NOW, 3)


class DryRunArtifactKeepsReviewCandidates(unittest.TestCase):
    """dryrun 비공개 아티팩트(1일 보관)에 인식 실패 공고의 전체 원문·출처·사유·다음 처리 조건이 담긴다(DB 키 없이)."""

    def test_review_candidates_carry_source_text_source_url_reason_and_next_step(self):
        text = VAGUE_POST
        with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": ""}):
            code, reasons, job = fb.evaluate_post(text, _FRESH, True, "Bắc Ninh", now=_NOW)
        job.update({"fb_post_key": "id:77", "_hold_reason": "; ".join(reasons)})
        (entry,) = fb.review_candidates([{"held_jobs": [job]}])
        self.assertEqual(entry["fb_post_key"], "id:77")
        self.assertEqual(entry["decision"], "review")
        self.assertEqual(entry["hold_reasons"], reasons)
        self.assertIn(text, entry["source_text"], "원문 전체")
        self.assertTrue(entry["source_url"], "출처")
        self.assertIn("선택 저장", entry["next_step"])
        json.dumps(entry, ensure_ascii=False)  # 비공개 아티팩트로 그대로 직렬화된다


def _artifact(entries_jobs, entries_review, path):
    path.write_text(json.dumps({"jobs": entries_jobs, "review_jobs": entries_review}, ensure_ascii=False), encoding="utf-8")


def _read(text, key):
    with mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": "CTY ABC"}):
        job = fb.parse_post({"text": text, "location": "Bắc Ninh", "images": []})
    job.update({"fb_post_key": key, "fb_full_text_confirmed": True})
    return job


class _SaveHarness(unittest.TestCase):
    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "facebook_dryrun.json"
        self.saved, self.held, self.seen_writes = [], [], []
        self.existing = []
        self.hold_error = None
        self.save_opts = []

        def fake_hold(client, payload, reason, status="held"):
            if self.hold_error:
                raise self.hold_error
            self.held.append((payload, reason, status))

        patches = [
            mock.patch.object(fb, "supabase", object()),
            mock.patch.object(fb, "fetch_existing_facebook_rows", lambda *a, **k: self.existing),
            mock.patch.object(fb, "save_to_supabase", lambda jobs, **k: self.save_opts.append(k) or self.saved.extend(jobs) or [{"id": 900 + i, "title": j["title"]} for i, j in enumerate(jobs)]),
            mock.patch.object(fb.ingest_gateway, "hold_job", fake_hold),
            mock.patch.object(fb, "save_seen_state", lambda *a, **k: self.seen_writes.append(1)),
            mock.patch.object(fb.ingest_gateway, "READ_LOCATION", lambda t, r: {"company": "CTY ABC"}),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def run_save(self, keys, max_save=2):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = fb.save_selected_from_dryrun(str(self.path), keys, max_save)
        return code, out.getvalue()


class SelectedSaveUsesTheSameJudgement(_SaveHarness):
    """dryrun → 선택 저장(save)도 일반 수집과 같은 판정 함수를 쓴다: 정상=등록 / 인식 실패=review 보관 / 명백한 제외=종결 / 오류=실패."""

    def test_same_text_gets_the_same_verdict_in_collection_and_manual_save(self):
        texts = {"normal": NORMAL_POST, "vague": VAGUE_POST, "no_contact": NO_CONTACT_POST, "money": MONEY_POST,
                 "office": OFFICE_POST, "scam": SCAM_POST, "factory": FACTORY_POST, "pay_phrase": PAY_PHRASE_POST}
        for name, text in texts.items():
            collected = fb.evaluate_post(text, _FRESH, True, "Bắc Ninh", now=_NOW)[0]
            manual = fb.judge_text(text, True, "Bắc Ninh", [])[0]
            self.assertEqual(collected, manual, name)

    def test_normal_post_is_registered_through_the_existing_save_stage(self):
        _artifact([_read(NORMAL_POST, "id:1")], [], self.path)
        code, out = self.run_save(["id:1"])
        self.assertEqual(code, 0, out)
        self.assertEqual(len(self.saved), 1)
        self.assertEqual(self.held, [], "정상 공고는 보류함에 넣지 않는다")
        self.assertEqual(self.seen_writes, [], "수동 선택 저장은 '본 글' 기록을 만들지 않는다")
        self.assertEqual(self.save_opts, [{"new_only": True}], "수동 선택 저장은 새 공고만(기존 공고 보완·보류함 다시 확인 없음, 대표 2026-12-14)")

    def test_posted_day_read_in_preview_survives_selected_save(self):
        """미리 보기가 읽은 원문 게시일은 원문을 다시 읽어도 나오지 않으므로 그대로 넘긴다(2026-12-25: 여기서 빠져 게시일이 빈 채 저장됨). 없던 날짜는 만들지 않는다."""
        _artifact([{**_read(NORMAL_POST, "id:1"), "source_posted_on": "2026-12-25"}, _read(FACTORY_POST, "id:5")],
                  [{**_read(VAGUE_POST, "id:2"), "source_posted_on": "2026-12-24"}], self.path)
        code, out = self.run_save(["id:1", "id:5", "id:2"], max_save=3)
        self.assertEqual(code, 0, out)
        self.assertEqual([fb.intake_payload(j).get("source_posted_on") for j in self.saved], ["2026-12-25", None])
        self.assertEqual(self.held[0][0].get("source_posted_on"), "2026-12-24")

    def test_review_post_is_kept_in_hold_box_as_review_only_after_success(self):
        _artifact([], [_read(VAGUE_POST, "id:2")], self.path)
        code, out = self.run_save(["id:2"])
        self.assertEqual(code, 0, out)
        (payload, reason, status), = self.held
        self.assertEqual(status, "review")
        self.assertIn("불분명", reason)
        self.assertTrue(payload.get("source_url") and payload.get("source_text"), "출처·원문이 보류함 payload에 남는다")
        self.assertEqual(self.saved, [], "공개·등록 경로로 보내지 않는다")
        self.assertIn("보류함(review) 보관 완료 —", out)

    def test_contactless_post_is_kept_as_review_not_registered(self):
        _artifact([], [_read(NO_CONTACT_POST, "id:3")], self.path)
        code, out = self.run_save(["id:3"])
        self.assertEqual(code, 0, out)
        self.assertEqual([h[2] for h in self.held], ["review"])
        self.assertEqual(self.saved, [])

    def test_clear_exclusion_is_closed_with_reason_and_not_stored(self):
        _artifact([], [_read(MONEY_POST, "id:4")], self.path)
        code, out = self.run_save(["id:4"])
        self.assertEqual(code, 0, out)
        self.assertEqual((self.saved, self.held), ([], []))
        self.assertIn("명백한 제외", out)
        self.assertIn("dedicated_debt_collection", out)

    def test_hold_failure_is_not_marked_complete_and_run_fails(self):
        self.hold_error = fb.ingest_gateway.HoldStoreError("hold_store_failed")
        _artifact([], [_read(VAGUE_POST, "id:5")], self.path)
        code, out = self.run_save(["id:5"])
        self.assertEqual(code, 1, out)
        self.assertEqual(self.held, [])
        self.assertIn("id:5", source_fields.JOB_ERRORS.failed_keys(), "실패는 공통 장애 기록에 남아 재수집 가능")
        self.assertNotIn("보관 완료 —", out, "보관 성공 전에는 완료라고 말하지 않는다")
        self.assertIn("보관 완료 0", out)
        self.assertEqual(self.seen_writes, [])

    def test_expired_or_missing_artifact_is_not_completion(self):
        code, out = self.run_save(["id:6"])  # 파일 없음(아티팩트 만료)
        self.assertEqual(code, 1)
        self.assertIn("완료 처리 안 함", out)
        self.assertEqual((self.saved, self.held, self.seen_writes), ([], [], []))

    def test_selected_key_not_in_artifact_is_a_failure_not_silent_success(self):
        _artifact([_read(NORMAL_POST, "id:1")], [], self.path)
        code, out = self.run_save(["id:404"])
        self.assertEqual(code, 1, out)
        self.assertEqual((self.saved, self.held), ([], []))

    def test_unselected_posts_are_never_stored(self):
        _artifact([_read(NORMAL_POST, "id:1")], [_read(VAGUE_POST, "id:2"), _read(NO_CONTACT_POST, "id:3")], self.path)
        code, out = self.run_save(["id:2"])
        self.assertEqual(code, 0, out)
        self.assertEqual([h[0]["source_url"].endswith("2") for h in self.held], [True])
        self.assertEqual(self.saved, [])

    def test_selection_over_limit_stores_nothing(self):
        _artifact([_read(NORMAL_POST, "id:1")], [_read(VAGUE_POST, "id:2")], self.path)
        code, out = self.run_save(["id:1", "id:2"], max_save=1)
        self.assertEqual(code, 1, out)
        self.assertEqual((self.saved, self.held), ([], []))

    def test_review_post_already_registered_is_not_held_again(self):
        job = _read(VAGUE_POST, "id:8")
        self.existing = [{"id": 5, "title": job["title"], "company": job["company"], "description": job["description"],
                          "source_text": job["source_text"], "source_url": fb.facebook_source_url("id:8")}]
        _artifact([], [job], self.path)
        code, out = self.run_save(["id:8"])
        self.assertEqual(code, 0, out)
        self.assertEqual(self.held, [])
        self.assertIn("DB 중복", out)

    def test_collector_error_while_rereading_is_a_failure_not_a_hold(self):
        _artifact([], [_read(VAGUE_POST, "id:9")], self.path)
        def broken(*_a, **_k):
            raise RuntimeError("collector_down")
        with mock.patch.object(fb, "parse_post", broken):
            code, out = self.run_save(["id:9"])
        self.assertEqual(code, 1, out)
        self.assertEqual((self.saved, self.held), ([], []))
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:9"})



class _FakeTable:
    def __init__(self, db, name):
        self.db, self.name, self.filters = db, name, []

    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self.filters.append(lambda r: r.get(col) == val)
        return self

    def in_(self, col, vals):
        self.filters.append(lambda r: r.get(col) in vals)
        return self

    def execute(self):
        rows = [r for r in self.db[self.name] if all(f(r) for f in self.filters)]
        return types.SimpleNamespace(data=rows)


class _FakeSupabase:
    def __init__(self, db):
        self.db = db

    def table(self, name):
        return _FakeTable(self.db, name)


class TopcvBranchJobs(unittest.TestCase):
    """지점별 독립 공고(Lee 2026-11-23, 이슈 #988): 다시 수집에서 지점이 빠져도 기존 공고·줄을 건드리지 않고 새 지점만 가려낸다
    (새 지점 공고는 받는 곳이 만든다 — api/_intake-store.test.ts)."""

    A, B, C = "Lô A1, KCN Quế Võ, Bắc Ninh", "Lô D4, KCN Quế Võ, Bắc Ninh", "Lô E7, KCN Quế Võ, Bắc Ninh"
    URL = "https://example.vn/post-1"

    def _rows(self, *addrs):
        return [{"raw_address": a, "normalized_address": a.lower()} for a in addrs]

    def test_recollection_with_a_branch_missing_touches_nothing(self):
        db = {"local_jobs": [{"id": 1, "source_url": self.URL}, {"id": 2, "source_url": self.URL}, {"id": 3, "source_url": self.URL}],
              "job_work_locations": [{"job_id": 1, "raw_address": self.A}, {"job_id": 2, "raw_address": self.B}, {"job_id": 3, "raw_address": self.C}]}
        with mock.patch.object(topcv, "supabase", _FakeSupabase(db)):
            seen = self._rows(self.A, self.B)  # 이번 글에서 C가 안 보임
            self.assertEqual(topcv._own_branch_rows(1, seen), self._rows(self.A))
            self.assertEqual(topcv._own_branch_rows(2, seen), self._rows(self.B))
            self.assertEqual(topcv._own_branch_rows(3, seen), [], "이번 글에 없는 지점은 줄도 공고도 건드리지 않음")
            self.assertEqual(topcv._unregistered_branch_rows(self.URL, seen), [], "이미 있는 지점은 새 공고가 아님")
        self.assertEqual(len(db["local_jobs"]), 3)
        self.assertEqual(len(db["job_work_locations"]), 3)

    def test_recollection_new_branch_only_is_created(self):
        db = {"local_jobs": [{"id": 1, "source_url": self.URL}], "job_work_locations": [{"job_id": 1, "raw_address": self.A}]}
        with mock.patch.object(topcv, "supabase", _FakeSupabase(db)):
            fresh = topcv._unregistered_branch_rows(self.URL, self._rows(self.A, self.B))
        self.assertEqual([r["raw_address"] for r in fresh], [self.B])

    def test_legacy_multi_row_job_is_left_alone(self):
        db = {"local_jobs": [{"id": 1, "source_url": self.URL}],
              "job_work_locations": [{"job_id": 1, "raw_address": self.A}, {"job_id": 1, "raw_address": self.B}]}
        with mock.patch.object(topcv, "supabase", _FakeSupabase(db)):
            self.assertEqual(topcv._own_branch_rows(1, self._rows(self.A, self.B)), [], "전환 전 여러 줄 공고는 자동 작업이 안 건드림")


class FacebookCriteriaAlignment(unittest.TestCase):
    """1-B(F2·F3): Facebook 수집기가 마감·연락처를 DB·화면과 같은 기준으로 본다(마감 당일 열림, 연락처 숫자 8자리)."""

    def test_deadline_day_is_kept_and_a_past_date_is_kept_for_the_entrance(self):
        with mock.patch.object(fb, "TODAY", "2026-11-23"):
            self.assertEqual(fb.extract_deadline("Hạn nộp hồ sơ: 23/11/2026"), "2026-11-23", "마감 당일은 기한으로 남긴다")
            self.assertEqual(fb.extract_deadline("Hạn nộp hồ sơ: 24/11/2026"), "2026-11-24")
            # #973(Lee 2026-11-25 "명확하게 마감일이 지난 공고는 신규 공개 대상에서 제외"): 지난 날짜를 빼면 '마감 없음'으로 공개됐다 — 그대로 넘겨 입구가 거른다.
            self.assertEqual(fb.extract_deadline("Hạn nộp hồ sơ: 22/11/2026"), "2026-11-22")
            self.assertIsNone(fb.extract_deadline("Hạn nộp hồ sơ: 31/02/2026"), "없는 날짜는 마감 불명(제외하지 않음)")

    def test_only_a_labelled_deadline_is_a_deadline(self):
        """C-10: 원문의 첫 날짜가 아니라 마감 이름표가 붙은 날짜만 마감 — 면접일·시작일·급여일·상여 날짜는 원문에만 남는다."""
        for text in ("Phỏng vấn ngày 15/12/2026 tại công ty", "Ngày bắt đầu đi làm: 01/01/2027", "Trả lương ngày 10/01/2027",
                     "Thưởng Tết trước 20/01/2027", "Đăng ngày 01/12/2026, tuyển gấp"):
            self.assertIsNone(fb.extract_deadline(text), text)
        self.assertEqual(fb.extract_deadline("Phỏng vấn ngày 15/12/2026\nHạn nộp hồ sơ: 30/12/2026"), "2026-12-30", "면접일이 먼저 나와도 마감 이름표의 날짜")
        self.assertEqual(fb.extract_deadline("Nhận hồ sơ đến ngày 28/12/2026"), "2026-12-28")
        self.assertEqual(fb.extract_deadline("Hạn chót: 05-01-2027"), "2027-01-05")
        self.assertEqual(fb.extract_deadline("Hạn ứng tuyển 31/12/2026"), "2026-12-31")
        self.assertEqual(fb.extract_deadline("Deadline: 20/12/2026"), "2026-12-20")
        self.assertIsNone(fb.extract_deadline("Hạn nộp hồ sơ: sớm nhất\nPhỏng vấn 15/12/2026"), "이름표 줄에 날짜가 없으면 다음 줄 날짜를 쓰지 않는다")

    def _problems(self, phone, zalo):
        job = {"title": "Tuyển công nhân may", "company": "CTY A", "employer_phone": phone, "zalo": zalo,
               "description": "Tuyển công nhân may, lương 8 triệu", "location": "Bắc Ninh"}
        return fb.missing_required(job)

    def test_normal_contacts_are_never_flagged_missing(self):
        for value in ["0912345678", "0912 345 678", "091.234.5678", "+84 912 345 678", "84912345678", "(028) 3822 1234", "09123456"]:
            self.assertNotIn("연락처 없음", self._problems(value, ""), value)
            self.assertNotIn("연락처 없음", self._problems("", value), value)

    def test_not_a_contact_is_flagged_missing(self):
        for value in ["", "0912345", "abc", "---"]:
            self.assertIn("연락처 없음", self._problems(value, ""), repr(value))

class RecollectKeepsConfirmedLocationText(unittest.TestCase):
    """지도 정상화 W4a: vieclam24h 다시 수집이 같은 지점의 표기만 다른 주소로 위치 글자를 바꿔 확정 좌표를 지우지 않는다
    (DB는 위치 글자가 바뀌면 그 줄 좌표를 지움). 판정은 Facebook 다시 수집과 같은 pin_guard.keeps_confirmed_location 한 곳."""
    OLD = "152 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh"

    def _db(self, rows):
        class Q:
            def __getattr__(q, _):
                return lambda *a, **k: q
            def execute(q):
                return types.SimpleNamespace(data=rows)
        return types.SimpleNamespace(table=lambda name: Q())

    def _run(self, new_location, rows, extra=None):
        updates = {"location": new_location, "salary": "9tr", **(extra or {})}
        with mock.patch.object(topcv, "supabase", self._db(rows)):
            return topcv._keep_confirmed_location_text({"id": 7, "location": self.OLD}, updates)

    def test_notation_only_change_on_confirmed_row_keeps_text(self):
        rows = [{"raw_address": self.OLD, "lat": 21.18, "lng": 106.07, "point_authority": "admin_confirmed"}]
        out = self._run("152 Trần Hưng Đạo", rows)
        self.assertNotIn("location", out)
        self.assertEqual(out["salary"], "9tr", "다른 칸은 그대로 고친다")

    def test_other_branch_or_unconfirmed_updates_as_before(self):
        confirmed = [{"raw_address": self.OLD, "lat": 21.18, "lng": 106.07, "location_verified": True}]
        self.assertEqual(self._run("340 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh", confirmed)["location"], "340 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh")
        unconfirmed = [{"raw_address": self.OLD, "lat": 21.18, "lng": 106.07}]
        self.assertEqual(self._run("152 Trần Hưng Đạo", unconfirmed)["location"], "152 Trần Hưng Đạo")
        self.assertEqual(self._run("152 Trần Hưng Đạo", [])["location"], "152 Trần Hưng Đạo")

    def test_other_branch_job_keeps_its_branch_location(self):
        # 지점별 독립 공고(운영 #5992 2026-11-24 pin_lost): 이 공고가 글의 둘째 매장 지점이면 첫 매장 주소로 위치 글자를 바꾸지 않는다.
        rows = [{"raw_address": "148 Trần Phú, Từ Sơn, Bắc Ninh", "lat": 21.1187, "lng": 105.9608, "location_verified": True}]
        found = ["152 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh", "148 Trần Phú, Từ Sơn, Bắc Ninh"]
        with mock.patch.object(topcv, "supabase", self._db(rows)):
            out = topcv._keep_confirmed_location_text({"id": 7, "location": "148 Trần Phú, Từ Sơn, Bắc Ninh"},
                                                     {"location": found[0], "salary": "9tr"}, found)
        self.assertNotIn("location", out)
        self.assertEqual(out["salary"], "9tr", "다른 칸은 그대로 고친다")

    def test_branch_kept_from_listing_text_when_geocode_returned_nothing(self):
        # 지도 조회가 일시 실패해 근무지 줄이 비어도(원문 주소 칸 글자만 있음) 지점 판정은 같다 — 첫 매장 주소로 덮어쓰지 않는다(Lee 2026-11-25).
        rows = [{"raw_address": "148 Trần Phú, Từ Sơn, Bắc Ninh", "lat": 21.1187, "lng": 105.9608, "location_verified": True}]
        listing = ["152 Trần Hưng Đạo, Kinh Bắc", "148 Trần Phú, Từ Sơn"]
        with mock.patch.object(topcv, "supabase", self._db(rows)):
            out = topcv._keep_confirmed_location_text({"id": 7, "location": "148 Trần Phú, Từ Sơn, Bắc Ninh"},
                                                     {"location": "152 Trần Hưng Đạo, Kinh Bắc, Bắc Ninh"}, listing)
        self.assertNotIn("location", out)

    def test_rows_query_failure_is_not_treated_as_no_rows(self):
        # 근무지 줄 조회 실패는 예외로 올라가 공고별 오류 기록·다음 실행 재시도로 간다 — '줄 없음'으로 보고 위치 글자를 고치지 않는다.
        class Q:
            def __getattr__(q, _):
                return lambda *a, **k: q
            def execute(q):
                raise ConnectionError("db down")
        with mock.patch.object(topcv, "supabase", types.SimpleNamespace(table=lambda name: Q())):
            with self.assertRaises(ConnectionError):
                topcv._keep_confirmed_location_text({"id": 7, "location": self.OLD}, {"location": "340 Trần Hưng Đạo"}, [])

    def test_recollect_passes_listing_text_to_branch_check(self):
        # 호출하는 곳이 원문 주소 칸(지도 조회 전) 글자도 넘기는지 — 지도 조회가 실패해도 지점 판정이 바뀌지 않게.
        import inspect
        self.assertIn('job.get("_work_locations")', inspect.getsource(topcv.upsert_job_record))

    def test_no_location_change_does_not_query(self):
        with mock.patch.object(topcv, "supabase", None):  # 위치 칸이 안 바뀌면 DB를 묻지 않는다
            self.assertEqual(topcv._keep_confirmed_location_text({"id": 7, "location": self.OLD}, {"salary": "9tr"}), {"salary": "9tr"})


class RecollectRowsThroughEntry(unittest.TestCase):
    """지도 정상화 W4a 2차: 기존 공고 다시 수집의 근무지 줄은 입구(ingest_job)에 실어 한 트랜잭션으로 쓰고,
    달라진 것이 없으면 입구를 부르지 않는다(입구는 호출마다 원문을 기록하므로)."""
    ADDR = "12 Nguyễn Trãi, Thanh Xuân, Hà Nội"

    def _db(self, rows):
        class Q:
            def __getattr__(q, _):
                return lambda *a, **k: q
            def execute(q):
                return types.SimpleNamespace(data=rows)
        return types.SimpleNamespace(table=lambda name: Q())

    def _changed(self, current, new):
        with mock.patch.object(topcv, "supabase", self._db(current)):
            return topcv._work_locations_changed(7, new)

    def test_same_rows_are_not_a_change(self):
        cur = [{"raw_address": self.ADDR, "lat": 21.0, "lng": 105.8, "address_accuracy": "exact_text", "matched_recruitment_regions": ["Hà Nội"]}]
        new = [{"raw_address": "12 nguyễn trãi,  thanh xuân, hà nội", "lat": 21.0000001, "lng": 105.8, "address_accuracy": "exact_text", "matched_recruitment_regions": ["Hà Nội"]}]
        self.assertFalse(self._changed(cur, new), "표기(대소문자·공백)만 다른 같은 줄은 변화가 아니다")

    def test_new_address_or_coordinates_are_a_change(self):
        cur = [{"raw_address": self.ADDR, "lat": None, "lng": None}]
        self.assertTrue(self._changed(cur, [{"raw_address": self.ADDR, "lat": 21.0, "lng": 105.8}]), "좌표가 새로 생김")
        self.assertTrue(self._changed(cur, [{"raw_address": "99 Lê Lợi, Hà Nội", "lat": None, "lng": None}]), "다른 주소")
        self.assertTrue(self._changed([], [{"raw_address": self.ADDR, "lat": None, "lng": None}]), "줄이 없던 공고")

    def test_confirmed_row_coordinates_do_not_force_a_call(self):
        # 확정 줄 좌표는 DB 쓰기 함수가 지킨다 — 수집기 좌표가 달라도 매번 입구를 부르지 않는다
        for cur in ([{"raw_address": self.ADDR, "lat": 21.5, "lng": 105.1, "location_verified": True}],
                    [{"raw_address": self.ADDR, "lat": 21.5, "lng": 105.1, "point_authority": "admin_confirmed"}]):
            self.assertFalse(self._changed(cur, [{"raw_address": self.ADDR, "lat": None, "lng": None}]))

    def _rows(self, *, had_existing, had_transient, own, changed=True):
        with mock.patch.object(topcv, "_has_existing_work_locations", lambda job_id: had_existing), \
                mock.patch.object(topcv, "_own_branch_rows", lambda job_id, resolved: own), \
                mock.patch.object(topcv, "_fetch_protected_work_locations", lambda job_id: []), \
                mock.patch.object(topcv, "_work_location_rpc_rows", lambda rows: [dict(r) for r in rows]), \
                mock.patch.object(topcv, "_work_locations_changed", lambda job_id, rows: changed):
            return topcv._recollect_rows_for_entry(7, own, had_transient)

    def test_existing_rules_kept(self):
        own = [{"raw_address": self.ADDR}]
        self.assertIsNone(self._rows(had_existing=True, had_transient=True, own=own), "geocode 일시 오류 + 지킬 줄 있음 → 쓰지 않음")
        self.assertEqual(len(self._rows(had_existing=False, had_transient=True, own=own)), 1, "일시 오류라도 줄이 0건이면 저장")
        self.assertIsNone(self._rows(had_existing=True, had_transient=False, own=[]), "이 지점 줄이 안 보이면 쓰지 않음")
        self.assertIsNone(self._rows(had_existing=True, had_transient=False, own=own, changed=False), "달라진 것 없음 → 입구를 부르지 않음")
        self.assertEqual(self._rows(had_existing=True, had_transient=False, own=own)[0]["sort_order"], 0, "보호 줄 합치기(merge_protected_work_locations)를 그대로 거친다")


class ApproximateCoordinatesNotSent(unittest.TestCase):
    """지도 정상화 W4c: 수집기의 Geoapify 대략 좌표(동·구·성 수준)는 위치 원본에 보내지 않는다 — 확정 좌표는
    위치 확인 우선순위(Google → VietMap → Goong)와 관리자 확정으로만. 원문 좌표로 검증된 줄만 좌표를 보낸다."""

    def test_only_verified_rows_carry_coordinates(self):
        f = topcv._coordinate_accuracy_for_db
        for tier in ("ward", "region", "unresolved"):
            out = f({"coordinate_accuracy": tier, "lat": 21.0, "lng": 105.8, "geocode_status": "success", "source_verified": False})
            self.assertEqual(out[0], tier, "주소 단계는 그대로")
            self.assertEqual((out[1], out[2]), (None, None), f"{tier}: 대략 좌표는 보내지 않음")
        self.assertEqual(f({"coordinate_accuracy": "exact_candidate", "lat": 21.0, "lng": 105.8, "geocode_status": "success", "source_verified": True})[:3],
                         ("exact", 21.0, 105.8), "원문 좌표로 검증된 줄은 그대로 보냄")
        self.assertEqual(f({"coordinate_accuracy": "exact_candidate", "lat": 21.0, "lng": 105.8, "geocode_status": "success", "source_verified": False})[:3],
                         ("unresolved", None, None), "검증 안 된 후보 좌표는 예전처럼 비움")

    def test_rpc_rows_keep_address_text(self):
        rows = topcv._work_location_rpc_rows([{"raw_address": "Phường Võ Cường, Bắc Ninh", "normalized_address": "phuong vo cuong bac ninh",
                                               "lat": 21.17, "lng": 106.06, "geocode_status": "success", "geocode_source": "geoapify",
                                               "coordinate_accuracy": "ward", "source_verified": False}])
        self.assertEqual((rows[0]["lat"], rows[0]["lng"]), (None, None))
        self.assertEqual(rows[0]["raw_address"], "Phường Võ Cường, Bắc Ninh", "주소 글자는 그대로 보존")
        self.assertIs(rows[0]["location_verified"], False)



class CorePrecheckBeforeLocation(unittest.TestCase):
    """크롤링 공통 규정(Lee 2026-12-05): vieclam24h·VietnamWorks 상세 원문을 받은 직후 핵심 정보 사전 검사(job_criteria.core_hold_reason)를 먼저 하고,
    연락처 없음·마감 지남이면 근무지 좌표 조회(외부 지도 API)를 하지 않는다. 그 공고는 등록 입구가 보류함에 원문과 남긴다. 수집 요약은 연락처 있는 공고만 유효 실적."""

    @staticmethod
    def detail(phone="", probe="no_button", deadline=None, extra=""):
        return {"deadline": deadline, "hasApplyButton": True, "expiredBanner": False, "detailTitle": "Nhân viên gia công cơ khí",
                "detailCompany": "Công ty TNHH ABC", "detailLocationLabel": "Bắc Ninh", "detailSalary": "10 - 12 triệu", "detailEducation": "",
                "detailExperience": "", "detailWorkType": "", "detailHeadcount": "", "detailWorkHoursFreeText": "", "detailWorkDaysFreeText": "",
                "detailEmployerLat": None, "detailEmployerLng": None, "detailEmployerContactAddress": "", "httpStatus": 200, "fetchOk": True,
                "fetchError": None, "detailPhone": phone, "phoneProbe": probe,
                "sections": {"Địa điểm làm việc": "Lô A1 KCN Quế Võ, Bắc Ninh", "Mô tả công việc": "Gia công cơ khí" + extra, "Quyền lợi": "Lương tháng 13"}}

    def build(self, fn, detail):
        calls = []
        with mock.patch.object(topcv, "resolve_work_locations", lambda *a, **k: (calls.append(a), ([], False))[1]):
            job = fn("https://vieclam24h.vn/x/y-c1p1id1.html", detail)
        return job, calls

    def test_no_contact_skips_location_lookup(self):
        job, calls = self.build(topcv.build_job_record, self.detail())
        self.assertEqual(calls, [])
        self.assertEqual(job["_core_hold"], "no_contact")
        self.assertTrue(job["_had_transient_geocode_failure"])  # 기존 공고 다시 수집이면 근무지 줄·공개 칸을 이번 결과로 바꾸지 않음(기존 보호)
        hidden_number, calls = self.build(topcv.build_job_record, self.detail("0922333444", "page_data"))  # 화면에 안 보인 번호는 연락처 아님
        self.assertEqual(calls, [])
        self.assertEqual(hidden_number["_core_hold"], "no_contact")

    def test_contact_or_email_goes_on_to_location_lookup(self):
        for d in (self.detail("0912345678", "revealed"), self.detail(extra=" — gửi CV: hr@example.com")):
            job, calls = self.build(topcv.build_job_record, d)
            self.assertEqual(len(calls), 1, d["phoneProbe"])
            self.assertIsNone(job["_core_hold"])

    def test_expired_deadline_skips_location_lookup(self):
        job, calls = self.build(topcv.build_job_record, self.detail("0912345678", "revealed", deadline="2020-01-01"))
        self.assertEqual(calls, [])
        self.assertTrue(job["_core_hold"].startswith("deadline_expired"))

    def test_vietnamworks_same_order(self):
        d = {"fetchOk": True, "httpStatus": 200, "hasApplyButton": True, "expiredBanner": False, "deadline": None, "detailTitle": "Công nhân",
             "detailCompany": "Công ty TNHH ABC", "locationLines": ["Bắc Ninh: Lô A1 KCN Quế Võ"], "sections": {"Mô tả công việc": "Đứng máy"}}
        job, calls = self.build(topcv.build_vietnamworks_job_record, d)
        self.assertEqual((calls, job["_core_hold"]), ([], "no_contact"))
        d["sections"]["Mô tả công việc"] += " — email: hr@example.com"
        job, calls = self.build(topcv.build_vietnamworks_job_record, d)
        self.assertEqual((len(calls), job["_core_hold"]), (1, None))

    def test_tally_counts_only_jobs_with_contact(self):
        jobs = [{"_core_hold": None}, {"_core_hold": "no_contact"}, {"_core_hold": "no_contact"}, {"_core_hold": "deadline_expired: 2020-01-01"},
                {"_skip": True}, {"_pipeline_failed": True}]
        self.assertEqual(topcv.collect_tally(jobs), "유효 수집(연락처 있음) 1개 · 연락처 없음 2개(보류함 대상, 실적 제외) · 마감 지남 1개 · 품질 제외 1개 · 상세 실패 1개")


class HandOffToIntake(unittest.TestCase):
    """새 공고는 받는 곳 한 곳(#1503 7·8단계): Vieclam24h·Facebook 저장 단계가 새 공고를 받는 곳으로만 넘긴다. 옛 입구로 저장하는 길은 없다 —
    받기 전용 열쇠가 없거나 닿지 못한 글은 처리 완료로 세지 않는다. 실제 받는 곳 호출 없음(가짜 응답)."""

    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        self.sent: list[dict] = []
        self.answer = {"kind": "done", "status": "registered", "job_ids": [77]}
        self.entry: list[dict] = []

        def send(job, **_k):
            self.sent.append(job)
            return dict(self.answer)

        class Entry:  # 옛 입구(rpc ingest_job)·보류함을 흉내 — 새 공고로는 한 번도 불리면 안 된다
            def rpc(_s, name, params):
                self.entry.append(params)
                raise AssertionError("새 공고가 옛 입구로 감")

            def table(_s, name):
                raise AssertionError("새 공고가 DB에 직접 쓰임")
        self.patches = [
            mock.patch.object(topcv.intake_send, "send", send),
            mock.patch.object(topcv.intake_send, "resend", lambda *a, **k: {"sent": 0, "refused": 0, "left": 0}),
            mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "k" * 40}),
            mock.patch.object(topcv, "supabase", Entry()),
            mock.patch.object(topcv, "load_existing_lookup_maps", lambda source="vieclam24h": ({}, {})),
            mock.patch.object(topcv, "retry_held_once", lambda sb: None),
            mock.patch.object(topcv, "crawler_policy_errors", lambda job: []),
            mock.patch.object(fb, "supabase", Entry()),
            mock.patch.object(fb, "missing_required", lambda job: []),
            mock.patch.object(fb, "fetch_existing_facebook_rows", lambda: []),
            mock.patch.object(fb, "filter_new_jobs", lambda jobs, rows: list(jobs)),
            mock.patch.object(fb, "facebook_source_url", lambda key: f"https://www.facebook.com/groups/1/posts/{key}"),
            mock.patch.object(fb.ingest_gateway, "retry_held_once", lambda sb: None),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(source_fields.JOB_ERRORS.reset)

    def _v24(self):
        rows = [{"raw_address": "Lô A, KCN Quế Võ, Bắc Ninh", "normalized_address": "lo a, kcn que vo, bac ninh", "lat": None, "lng": None,
                 "geocode_status": "failed", "geocode_source": None}]
        return _v24_job(description="[source:vieclam24h] Mô tả", employer_phone="0912345678", _resolved_locations=rows, _secret="x")

    def test_vieclam24h_new_job_goes_to_intake(self):
        topcv.save_to_supabase([self._v24()])
        self.assertEqual((len(self.sent), self.entry), (1, []), "받는 곳으로만")
        job = self.sent[0]
        self.assertEqual(job["source"], "vieclam24h")
        self.assertEqual([r["raw_address"] for r in job["work_locations"]], ["Lô A, KCN Quế Võ, Bắc Ninh"], "수집기가 읽은 근무지 줄을 함께")
        self.assertFalse([k for k in job if k.startswith("_")], "밑줄 칸은 보내지 않는다")
        self.assertFalse(source_fields.JOB_ERRORS.failed)

    def test_vieclam24h_undelivered_is_not_counted_done(self):
        self.answer = {"kind": "retry", "status": "unreachable"}
        topcv.save_to_supabase([self._v24()])
        self.assertEqual((len(self.sent), self.entry, len(source_fields.JOB_ERRORS.failed)), (1, [], 1), "닿지 못한 글은 오류로 남아 다음 실행에서 다시")

    def test_vieclam24h_without_receive_key_saves_nothing(self):
        import tempfile, os
        spool = tempfile.mkdtemp()
        with mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "", "INTAKE_SPOOL_DIR": spool}), mock.patch.object(topcv.intake_send, "send", _REAL_SEND):
            topcv.save_to_supabase([self._v24()])
            with topcv.enable_writes(), self.assertRaises(topcv.intake_send.NotDelivered):
                topcv.upsert_job_record(self._v24(), {}, {})
        self.assertEqual((self.entry, len(source_fields.JOB_ERRORS.failed), len(os.listdir(spool))), ([], 1, 2),  # 정기 저장 1건 + 직접 부른 1건
                         "열쇠가 없으면 저장도 완료 처리도 없고, 쌓아 두어 다음 실행에 다시 보낸다(옛 입구 없음)")
        for gone in ("ingest_job", "_ingest_branch_jobs", "_replace_job_work_locations", "process_urls_verify_write"):
            self.assertFalse(hasattr(topcv, gone), f"대체된 옛 저장 함수가 남아 있음: {gone}")

    def test_facebook_new_job_goes_to_intake(self):
        job = {**_job("id:1"), "_company_from_text": True, "description": "[source:facebook] x", "source_text": "x"}
        saved = fb.save_to_supabase([dict(job)])
        self.assertEqual((len(self.sent), self.entry, saved), (1, [], [{"id": 77, "title": job["title"], "stage": "saved"}]), "받는 곳으로만 — 등록한 공고는 저장 결과에 센다(공개 결과가 없으면 저장까지)")
        sent = self.sent[0]
        self.assertEqual((sent["source"], sent["_company_from_text"], sent["source_url"]), ("facebook", True, "https://www.facebook.com/groups/1/posts/id:1"))
        self.assertFalse(source_fields.JOB_ERRORS.failed)
        self.answer = {"kind": "retry", "status": "http_503"}
        fb.save_to_supabase([dict(job)])
        self.assertEqual(source_fields.JOB_ERRORS.failed_keys(), {"id:1"}, "닿지 못한 글은 '본 글'로 기록되지 않는다")



class IntakeResultDiagnostics(unittest.TestCase):
    """대표 2026-12-14(#7780 사례): 저장은 됐는데 공개가 막힌 공고 — 수동 저장 실행 기록 한 줄·실행 요약 표에 단계·막은 검사 항목·참고 항목·걸린 시간이
    코드로 나오고, 원문·전화번호·글 주소는 나오지 않는다. 받는 곳 답은 가짜(api/_intake-finish.test.ts 6-2가 실제 받는 곳에서 같은 모양을 확인)."""

    PHONE = "0912345678"
    ANSWER = {"status": "registered", "job_ids": [7780], "held_branches": 0, "published": [], "unpublished": [{"job_id": 7780, "reason": "inspect_failed"}],
              "jobs": [{"job_id": 7780, "stage": "saved", "saved_at": "2026-12-14T01:00:40.000Z", "reason": "inspect_failed",
                        "blocking": [{"key": "junk", "sub": "empty_label", "n": 1}],
                        "reference": [{"key": "required_fields", "sub": "employment_type+deadline+num_hires", "n": 3}, {"key": "public", "sub": "inactive"},
                                      {"key": "x", "sub": "Liên hệ 0912345678"}]}],  # 코드 모양이 아닌 글자는 버린다(원문이 섞여 와도 찍지 않음)
              "read_at": "2026-12-14T01:00:00.000Z", "received_at": "2026-12-14T01:00:03.000Z", "done_at": "2026-12-14T01:00:45.000Z"}

    def setUp(self):
        source_fields.JOB_ERRORS.reset()
        self.addCleanup(source_fields.JOB_ERRORS.reset)
        self.summary = Path(tempfile.mkdtemp()) / "summary.md"
        fb.intake_send._SUMMARY_HEAD = False
        self.addCleanup(setattr, fb.intake_send, "_SUMMARY_HEAD", False)
        spool = tempfile.mkdtemp()  # 닿지 못한 글을 쌓는 곳 — 시험 폴더에만
        for p in (mock.patch.dict("os.environ", {"INTAKE_RECEIVE_KEY": "k" * 40, "GITHUB_STEP_SUMMARY": str(self.summary), "INTAKE_SPOOL_DIR": spool}),
                  mock.patch.object(fb, "supabase", None),
                  mock.patch.object(fb, "facebook_source_url", lambda key: f"https://www.facebook.com/groups/1/posts/{key}")):
            p.start()
            self.addCleanup(p.stop)

    def _send(self, answer, status=200):
        job = {**_job("id:7780"), "_company_from_text": True, "description": f"[source:facebook] Làm ca sáng (xoay ca): LH {self.PHONE}",
               "source_text": f"Làm ca sáng (xoay ca):\nLH {self.PHONE}", "_read_at": "2026-12-14T01:00:00.000Z"}
        out = io.StringIO()
        with mock.patch.object(fb.intake_send, "_post", lambda body: (status, answer)), contextlib.redirect_stdout(out):
            rows = fb.send_one(job, {}, new_only=True)
        return rows, out.getvalue()

    def test_saved_not_published_line_and_summary(self):
        rows, log = self._send(self.ANSWER)
        self.assertEqual(rows, [{"id": 7780, "title": _job("id:7780")["title"], "stage": "saved"}])
        (line,) = [l for l in log.splitlines() if "결과:" in l]
        for want in ("⛔ 결과: 공고 #7780", "출처 facebook", "단계 saved(저장됨·공개 안 됨)", "HTTP 200", "사유 inspect_failed",
                     "막은 항목 junk:empty_label×1", "참고 항목(공개 안 막음) required_fields:employment_type+deadline+num_hires×3, public:inactive, x",
                     "읽음→받음 3s", "받음→저장 37s", "저장→공개 -"):
            self.assertIn(want, line)
        table = self.summary.read_text("utf-8")
        self.assertIn("| #7780 | facebook | saved (저장됨·공개 안 됨) | 200 | inspect_failed | junk:empty_label×1 |", table)
        for text in (log, table):
            for secret in (self.PHONE, "xoay", "facebook.com", "Liên hệ"):
                self.assertNotIn(secret, text, f"실행 기록·요약에 원문·번호·글 주소 없음: {secret}")

    def test_published_and_undelivered_lines(self):
        ok = {"status": "registered", "job_ids": [7781], "published": [7781], "unpublished": [],
              "jobs": [{"job_id": 7781, "stage": "published", "saved_at": "2026-12-14T01:00:40.000Z", "published_at": "2026-12-14T01:00:44.000Z"}],
              "received_at": "2026-12-14T01:00:03.000Z", "done_at": "2026-12-14T01:00:45.000Z"}
        rows, log = self._send(ok)
        self.assertEqual(rows[0]["stage"], "published")
        self.assertIn("✅ 결과: 공고 #7781 · 출처 facebook · 단계 published(공개됨) · HTTP 200", log)
        self.assertIn("저장→공개 4s", log)
        rows, log = self._send({"status": "rejected", "reason": "location_unfound: Số 12 Đường A"})
        self.assertIn("⛔ 결과: 공고 - · 출처 facebook · 단계 rejected(제외(보류함 줄에 기록)) · HTTP 200 · 사유 location_unfound", log)
        self.assertNotIn("Số 12", log)
        rows, log = self._send({}, status=0)
        self.assertIsNone(rows)
        self.assertIn("단계 undelivered(받는 곳에 못 닿음) · HTTP 못 닿음 · 사유 unreachable", log)
        rows, log = self._send({"error": "source_not_switched"}, status=409)
        self.assertIn("단계 refused(받지 않음) · HTTP 409 · 사유 source_not_switched", log)
        self.assertEqual(self.summary.read_text("utf-8").count("### 받는 곳 처리 결과"), 1, "요약 표 머리는 한 번")

    def test_no_summary_env_no_file(self):
        with mock.patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""}):
            self._send(self.ANSWER)
        self.assertFalse(self.summary.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
