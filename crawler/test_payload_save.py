"""payload_save 시험(네트워크·열쇠 없음): 공통 단계(업종·직업분류·공고 정책·연락처) 결과와 저장 안 함 조건."""
import json
import sys
import tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import payload_save as ps
import sites_extract as x
import marketplace_parse as mp
from test_sites_extract import PAGE

# sites_extract 공고 1건 → 등록 입구 값(source_url 포함) → 받는 곳 앞 준비(업종 칸만)
rec = x.html_record(17, "CareerLink", "https://www.careerlink.vn/tim-viec-lam/cong-nhan-san-xuat/3700001", PAGE)
payload = mp.to_ingest_job({k: v for k, v in rec.items() if not k.startswith("_")})
job = ps.prepare(payload)
assert job["admin_hidden"] is False and job["active"] is True and job["origin"] == "crawler", job
assert job["category"] and "occupation_code" not in job, job  # 직업코드는 받는 곳이 AI로 — 준비 단계는 키워드로 정하지 않는다
assert job["source_url"].startswith("https://") and job["application_deadline"] == "2026-12-31" and job["employment_type"] == "full_time"

# 연락처 없음(Lee 2026-12-05 핵심 정보 먼저): 분류하지 않고 그대로 넘긴다 — 받는 곳이 등록 없이 보류함(review)에 원문 보관(영구 제외 아님)
nc_job = ps.prepare({**payload, "employer_phone": None, "description": "Đứng máy", "source_text": "Đứng máy"})
assert "category" not in nc_job and "occupation_code" not in nc_job, nc_job.get("category")
assert "category" in ps.prepare({**payload, "employer_phone": None, "description": "Đứng máy — hr@example.com", "source_text": "Đứng máy"})  # 원문 이메일도 연락처

# 이 모듈은 저장·확인을 하지 않는다(#1503 8단계 — 새 공고는 받는 곳 한 곳): 보관(--archive-only)만 받는다
with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False)
for gone in ([], ["--confirm-write"], ["--hidden"]):
    try:
        with __import__("contextlib").redirect_stderr(__import__("io").StringIO()):
            ps.main([f.name, *gone])
        raise AssertionError(f"없앤 저장·확인 모드를 받음: {gone}")
    except SystemExit:
        pass
assert not any(hasattr(ps, n) for n in ("save_batch", "existing", "check_batch", "summary")), "옛 저장·확인 함수가 남아 있음"

# sites_extract payload 모드는 PAYLOAD_OUT에 source_url 포함 값을 쓰고, 로그에는 원본 주소를 안 찍음
import io, os, contextlib
out = Path(tempfile.mkdtemp()) / "p.json"
os.environ["PAYLOAD_OUT"] = str(out)
x.v.get = lambda url: (200, PAGE)
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    assert x.payload("https://www.careerlink.vn/tim-viec-lam/cong-nhan-san-xuat/3700001") == 0
saved = json.loads(out.read_text(encoding="utf-8"))
assert saved["source_url"].endswith("/3700001") and "careerlink.vn/tim-viec-lam" not in buf.getvalue().split("== payload")[1], buf.getvalue()
print("payload_save: common steps, no-save conditions, artifact file passed")

import ingest_gateway as ig

# 원본 보관 자체(가짜 표): 처음은 원문 그대로 한 줄, 다시 오면 payload는 그대로 두고 이력만 더함, 글자가 바뀌면 바뀐 글자를 이력에 남김.
# 보류함과 다른 종류(crawl-source)라 재확인 대기열이 읽지 않음. 같은 원문의 다른 지점은 다른 줄.
class _Q:
    def __init__(self, db, op=None, row=None):
        self.db, self.op, self.row, self.f = db, op, row, {}
    def select(self, *_): self.op = "select"; return self
    def eq(self, k, v): self.f[k] = v; return self
    def limit(self, *_): return self
    def update(self, row): self.op, self.row = "update", row; return self
    def upsert(self, row, **_): self.op, self.row = "upsert", row; return self
    def execute(self):
        class R: data = None
        r = R()
        if self.op == "select":
            r.data = [v for (k, n), v in self.db.items() if k == self.f["kind"] and n == self.f["name"]]
        elif self.op == "update":
            self.db[(self.f["kind"], self.f["name"])]["meta"] = self.row["meta"]
        else:
            self.db.setdefault((self.row["kind"], self.row["name"]), {"payload": self.row["payload"], "meta": self.row["meta"]})
        return r
class _C:
    def __init__(self): self.db = {}
    def table(self, name): assert name == "research_artifacts"; return _Q(self.db)
cl = _C()
src = {"source": "site4", "source_id": "9", "source_url": "https://example.invalid/j/9", "source_text": "Tuyển công nhân", "title": "T", "_tmp": 1}
n = ig.archive_source(cl, src, {"stage": "collected", "route": "hold_review", "reason": "no_contact", "run_id": "1"})
row = cl.db[(ig.SOURCE_KIND, n)]
assert ig.SOURCE_KIND == "crawl-source" != ig.HOLD_KIND and row["payload"]["source_text"] == "Tuyển công nhân" and "_tmp" not in row["payload"]
ig.archive_source(cl, src, {"stage": "save", "outcome": "skipped", "reason": "연락처 없음", "run_id": "2"})
ig.archive_source(cl, {**src, "source_text": "Tuyển công nhân (sửa)"}, {"stage": "collected", "run_id": "3"})
row = cl.db[(ig.SOURCE_KIND, n)]
h = row["meta"]["history"]
assert len(cl.db) == 1 and row["payload"]["source_text"] == "Tuyển công nhân" and [e.get("outcome") or e["stage"] for e in h] == ["collected", "skipped", "collected"], h
v = row["meta"]["versions"]
assert all("source_text" not in e for e in h) and h[0]["reason"] == "no_contact", h  # 글자는 이력이 아니라 원문 판에만
assert [x.get("source_text") for x in v] == [None, "Tuyển công nhân (sửa)"], v  # 최초 판 글자는 payload, 바뀐 판은 글자 한 번
# 같은 바뀐 원문을 다시 수집해도 글자를 또 저장하지 않음(중복 보관 방지), 같은 사건 반복은 이력 한 줄로 접힘(횟수)
for k in range(60):
    ig.archive_source(cl, {**src, "source_text": "Tuyển công nhân (sửa)"}, {"stage": "collected", "run_id": "3"})
row = cl.db[(ig.SOURCE_KIND, n)]
assert len(row["meta"]["versions"]) == 2 and len(row["meta"]["history"]) == 3 and row["meta"]["history"][-1]["count"] == 61, row["meta"]
# 이력이 한도(50)를 넘을 만큼 서로 다른 사건이 쌓여도 최초·바뀐 원문은 그대로(이력 한도와 무관), 첫 사건 줄도 남음
for k in range(70):
    ig.archive_source(cl, src if k % 2 else {**src, "source_text": "Tuyển công nhân (sửa)"}, {"stage": "save", "outcome": "skipped", "reason": f"r{k}"})
ig.archive_source(cl, {**src, "source_text": "Tuyển công nhân (sửa 2)"}, {"stage": "collected"})
row = cl.db[(ig.SOURCE_KIND, n)]
h, v = row["meta"]["history"], row["meta"]["versions"]
assert len(h) == ig.SOURCE_HISTORY_LIMIT and h[0]["reason"] == "no_contact" and row["payload"]["source_text"] == "Tuyển công nhân", h[0]
assert [x.get("source_text") for x in v] == [None, "Tuyển công nhân (sửa)", "Tuyển công nhân (sửa 2)"], v
assert ig.source_stored(cl, src) and ig.source_stored(cl, {**src, "source_text": "Tuyển công nhân (sửa)"}) and ig.source_stored(cl, {**src, "source_text": "Tuyển công nhân (sửa 2)"})
# #1416 첫 판으로 보관된 줄(versions 없음, 바뀐 글자가 이력 속)도 판으로 읽고, 다음 보관 때 versions로 옮김(글자 유실 없음)
old_meta = {"first_at": "t0", "text_sha256": ig._text_hash(src), "history": [{"at": "t1", "text_sha256": ig._text_hash({"source_text": "cũ 2"}), "source_text": "cũ 2"}]}
assert [x.get("source_text") for x in ig._versions(old_meta)] == [None, "cũ 2"]
ig.archive_source(cl, {**src, "branch_location": "KCN Quế Võ"}, {"stage": "collected"})
assert len(cl.db) == 2  # 다른 지점은 다른 줄
class _Bad:
    def table(self, _): raise RuntimeError("db down")
try:
    ig.archive_source(_Bad(), src, {"stage": "collected"}); raise AssertionError("보관 실패를 숨기면 안 됨")
except ig.SourceStoreError:
    pass
# --archive-only: 판정·등록 없이 전부 보관, 원문 없는 줄은 실패로 셈, 로그에 원문·원본 주소 없음
cl2 = _C()
buf2 = io.StringIO()
with contextlib.redirect_stdout(buf2):
    assert ps.archive_only([{"route": "ingest", "job": src}, {"route": "hold_review", "reason": "x", "job": {**src, "source_id": "10", "source_url": "https://example.invalid/j/10"}}], client=cl2) == 0
    assert ps.archive_only([{"route": "ingest", "job": {**src, "source_text": ""}}], client=cl2) == 3
assert len(cl2.db) == 2 and "example.invalid" not in buf2.getvalue() and "Tuyển" not in buf2.getvalue(), buf2.getvalue()
assert buf2.getvalue().count("보관 확인: site4:") == 2 and "15자" in buf2.getvalue(), buf2.getvalue()
assert ig.source_stored(cl2, src) and not ig.source_stored(cl2, {**src, "source_text": "khác"}) and not ig.source_stored(_C(), src)
assert ps._items_of(src) == [{"route": "ingest", "reason": "", "job": src}] and ps._items_of([1]) is None
with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as h2:
    json.dump({"items": []}, h2)
assert ps.main([h2.name, "--archive-only"]) == 1  # 열쇠 없음
# 수집 결과 세 형식을 같은 보관 목록으로(crawl.yml 상세·Facebook 미리 보기) — 수집기 쪽 변환은 저장 경로와 같은 함수(가짜 모듈로 대신)
import types as _types
_fake_topcv = _types.ModuleType("crawl_topcv")
def _bjr(url, detail, hint):
    if detail.get("bad"):
        raise ValueError("bad")
    return {"source": "vieclam24h", "source_url": url, "source_text": detail["text"], "_skip": True}
_fake_topcv.build_job_record = _bjr
_real_topcv = sys.modules.get("crawl_topcv")
sys.modules["crawl_topcv"] = _fake_topcv
v24 = ps._archive_items_of([{"url": "https://v/1", "detail": {"text": "A"}}, {"url": "https://v/2", "detail": {"bad": 1, "t": "Tuyển"}}])
assert [i["job"]["source_text"] for i in v24] == ["A", json.dumps({"bad": 1, "t": "Tuyển"}, ensure_ascii=False)] and "_skip" not in v24[0]["job"], v24
# Facebook 미리 보기는 실제 변환(crawl_facebook.intake_payload — 받는 곳에 넘길 때와 같은 한 곳)으로 — 예전 시험의 가짜 변환이 수집원 이름을 넣어 주어
# 실제 보관 원본에 source가 빠진 결함(B-04)을 가렸다.
import crawl_facebook as _fb
fbi = ps._archive_items_of({"jobs": [{"fb_post_key": "id:123", "source_text": "B", "title": "Tuyển", "_company_from_text": True, "fb_time": None}], "groups": []})
assert fbi == [{"route": "facebook_dryrun", "reason": "", "post_key": "id:123", "job": {"source": "facebook", "source_url": "https://www.facebook.com/123", "source_text": "B",
                                                                    "title": "Tuyển", "_company_from_text": True}}], fbi
assert fbi[0]["job"] == _fb.intake_payload({"fb_post_key": "id:123", "source_text": "B", "title": "Tuyển", "_company_from_text": True}), "보내기와 보관이 같은 모양"
assert ps._archive_items_of({"items": [1]}) == [1] and ps._archive_items_of([1]) is None
if _real_topcv is None:
    del sys.modules["crawl_topcv"]
else:
    sys.modules["crawl_topcv"] = _real_topcv
print("source archive (crawl-source) passed")

# 미리 보기 후보 상태(대표 2026-12-14): 보관 전에 후보마다 새 글·등록된 공고(번호)·보류함(상태)·앞선 실행 수집·이번 실행 처음·조회 실패를 가른다.
# 가짜 DB: local_jobs(기존 공고 — 받는 곳과 같은 같은 공고 판정) + research_artifacts(보류함·원본 보관, payload.source_url·이름으로 찾음).
class _PQ:
    def __init__(self, db, table):
        self.db, self.table, self.op, self.row, self.f, self.like_ = db, table, None, None, {}, None
    def select(self, *_): self.op = self.op or "select"; return self
    def eq(self, k, v): self.f[k] = v; return self
    def like(self, col, pat): self.like_ = (col, pat.strip("%")); return self
    def order(self, *_): return self
    def range(self, a, b): self.rng = (a, b); return self
    def limit(self, *_): return self
    def update(self, row): self.op, self.row = "update", row; return self
    def upsert(self, row, **_): self.op, self.row = "upsert", row; return self
    def execute(self):
        if self.db.fail and self.table in self.db.fail:
            raise RuntimeError("db down")
        class R: data = None
        r = R()
        if self.table == "local_jobs":
            col, pat = self.like_
            rows = [j for j in self.db.jobs if pat in str(j.get(col) or "")]
            r.data = rows[self.rng[0]:self.rng[1] + 1]
            return r
        arts = self.db.arts
        if self.op == "select":
            def hit(a):
                return all((a["payload"].get("source_url") if k == "payload->>source_url" else a[k]) == v for k, v in self.f.items())
            r.data = [{"payload": a["payload"], "meta": a["meta"]} for a in arts if hit(a)]
        elif self.op == "update":
            next(a for a in arts if a["kind"] == self.f["kind"] and a["name"] == self.f["name"])["meta"] = self.row["meta"]
        elif not any(a["kind"] == self.row["kind"] and a["name"] == self.row["name"] for a in arts):
            arts.append(dict(self.row))
        return r
class _PC:
    def __init__(self, jobs=(), arts=(), fail=()):
        self.jobs, self.arts, self.fail = list(jobs), [dict(a) for a in arts], set(fail)
    def table(self, name): return _PQ(self, name)
U = "https://www.facebook.com/"
def _cand(n, **kw):
    return {"route": "facebook_dryrun", "reason": "", "post_key": f"id:{n}",
            "job": {"source": "facebook", "source_url": U + str(n), "source_text": "Tuyển phục vụ, gọi 0912345678 hr@x.vn", "title": f"Phục vụ {n}", "company": "Quán A", **kw}}
def _art(kind, n, meta): return {"kind": kind, "name": f"{kind}-{n}", "payload": {"source_url": U + str(n)}, "meta": meta}
db_jobs = [{"id": 7001, "title": "Phục vụ 1", "company": "Quán A", "location": "", "source_url": U + "1", "description": "[source:facebook] x"},
           # 같은 원문의 다른 지점(번지가 다른 곳) — 후보 7의 지점과 다르면 등록된 공고가 아니다
           {"id": 7002, "title": "Phục vụ 7", "company": "Quán A", "location": "12 Lý Thái Tổ, Bắc Ninh", "source_url": U + "7", "description": "x"}]
arts = [_art(ig.HOLD_KIND, 2, {"status": "unfound"}),
        _art(ig.SOURCE_KIND, 3, {"history": [{"run_id": "100", "stage": "collected"}]}),        # 앞선 실행
        _art(ig.SOURCE_KIND, 4, {"history": [{"run_id": "200", "stage": "collected"}]}),        # 이번 실행(같은 실행 다시 돌리기)
        _art(ig.HOLD_KIND, 1, {"status": "held"})]                                               # 등록된 공고에 보류 줄도 있으면 함께 표시
cands = [_cand(1), _cand(2), _cand(3), _cand(4), _cand(5), _cand(7, location="88 Trần Hưng Đạo, Bắc Ninh")]
st = ps.preview_status(cands, client=_PC(db_jobs, arts), run_id="200")
assert [(r["post_key"], r["status"], r["job_id"], r["hold"]) for r in st] == [
    ("id:1", "known_job", 7001, "held"), ("id:2", "hold", None, "unfound"), ("id:3", "collected_earlier", None, None),
    ("id:4", "this_run", None, None), ("id:5", "new", None, None), ("id:7", "new", None, None)], st
assert ps.preview_status([_cand(7, location="12 Lý Thái Tổ, Bắc Ninh")], client=_PC(db_jobs), run_id="200")[0]["job_id"] == 7002  # 같은 지점이면 등록된 공고
# 1000줄 넘는 기존 공고도 끝까지 읽는다(load_existing_lookup_maps 나눠 읽기) — 1001번째 줄의 공고를 새 글로 보지 않음
many = [{"id": i, "title": f"T{i}", "company": "C", "location": "", "source_url": U + f"9{i}", "description": "x"} for i in range(1, 1002)]
assert ps.preview_status([_cand("91001", title="T1001", company="C")], client=_PC(many), run_id="1")[0]["job_id"] == 1001
# 실행 번호가 없는 예전 보관 이력·실행 번호를 모를 때는 앞선 수집으로 본다
assert ps.preview_status([_cand(3)], client=_PC(arts=[_art(ig.SOURCE_KIND, 3, {"history": [{"stage": "collected"}]})]), run_id="200")[0]["status"] == "collected_earlier"
assert ps.preview_status([_cand(4)], client=_PC(arts=arts), run_id="")[0]["status"] == "collected_earlier"
# 조회 실패는 새 글이 아니다: 기존 공고 조회 실패 → 전부 unknown, 보류함·보관 조회 실패 → 그 후보 unknown(등록된 공고는 그대로 known_job)
out_ = io.StringIO()
with contextlib.redirect_stdout(out_):
    assert {r["status"] for r in ps.preview_status(cands, client=_PC(db_jobs, arts, fail={"local_jobs"}), run_id="200")} == {"unknown"}
    st2 = ps.preview_status(cands[:2], client=_PC(db_jobs, arts, fail={"research_artifacts"}), run_id="200")
assert [(r["status"], r["job_id"], r["hold"]) for r in st2] == [("known_job", 7001, "?"), ("unknown", None, "?")], st2
# archive_only: 상태는 보관 전에 판정(이번 실행이 방금 보관한 줄을 '앞선 수집'·'이번 실행'으로 착각하지 않음), 요약 표·로그에 원문·번호·이메일·주소·회사 이름 없음
summary = Path(tempfile.mkdtemp()) / "summary.md"
os.environ["GITHUB_STEP_SUMMARY"], os.environ["SOURCE_RUN_ID"] = str(summary), "300"
pc = _PC(db_jobs, arts)
buf3 = io.StringIO()
with contextlib.redirect_stdout(buf3):
    assert ps.archive_only([_cand(5), _cand(6)], client=pc) == 0
del os.environ["GITHUB_STEP_SUMMARY"], os.environ["SOURCE_RUN_ID"]
table = summary.read_text(encoding="utf-8")
assert "| id:5 | new " in table and "| id:6 | new " in table and "new 2" in table, table
assert sum(a["kind"] == ig.SOURCE_KIND for a in pc.arts) == 4  # 보관은 그대로 됨
for secret in ("0912345678", "hr@x.vn", "facebook.com", "Quán A", "Phục vụ", "Tuyển"):
    assert secret not in table and secret not in buf3.getvalue(), secret
assert buf3.getvalue().count("후보 상태: id:") == 2 and buf3.getvalue().index("후보 상태") < buf3.getvalue().index("보관 확인"), buf3.getvalue()
assert ps.preview_status([{**_cand(5), "post_key": "https://www.facebook.com/5"}], client=_PC(), run_id="1")[0]["post_key"] == "(키 없음)"  # 키 칸에도 주소를 찍지 않음
# 다시 돌린 같은 실행(SOURCE_RUN_ID 300)에서는 방금 보관한 후보가 이번 실행 처음, 다른 실행에서는 앞선 수집
assert [r["status"] for r in ps.preview_status([_cand(5)], client=pc, run_id="300")] == ["this_run"]
assert [r["status"] for r in ps.preview_status([_cand(5)], client=pc, run_id="301")] == ["collected_earlier"]
# 다른 수집원 보관(crawl.yml 등)은 상태 표를 만들지 않는다(조회 없음)
buf4 = io.StringIO()
with contextlib.redirect_stdout(buf4):
    assert ps.archive_only([{"route": "ingest", "job": src}], client=_PC(fail={"local_jobs"})) == 0
assert "후보 상태" not in buf4.getvalue()
print("preview candidate status passed")

# 이미 본 공고 상태 파일(seen_state, vieclam24h 정기 수집과 같은 형식): 본 주소는 상세를 다시 열지 않음
import seen_state
st = Path(tempfile.mkdtemp()) / "seen.tsv"
os.environ["CRAWL_SEEN_FILE"] = str(st)
x.remember(["https://a/1", "https://a/2"])
assert x.fresh(["https://a/1", "https://a/3"]) == ["https://a/3"] and "https://a/2" in seen_state.load_seen_hrefs(str(st))
del os.environ["CRAWL_SEEN_FILE"]
assert x.fresh(["https://a/1"]) == ["https://a/1"]  # 읽기 시험(상태 파일 없음)은 그대로
print("payload_save batch + seen_state passed")

# 수집원 전체 합산 하루 상한(상태 파일 오늘 줄 수) + 새 수집원 몫
from datetime import date
assert seen_state.CAP_ENABLED is False and seen_state.daily_allowance("sites", 10, "/nonexistent") == seen_state.NO_CAP  # 시험 기간 해제(Lee 2026-12-03)
seen_state.CAP_ENABLED = True  # 아래는 기능 자체 시험(정식 운영 때 다시 켬)
d = Path(tempfile.mkdtemp())
(d / "vieclam24h").mkdir(); (d / "sites").mkdir()
t = date.today().isoformat()
(d / "vieclam24h" / "seen_hrefs.tsv").write_text("".join(f"{t}\thttps://v/{i}\n" for i in range(8)) + "2020-01-01\thttps://old\n", encoding="utf-8")
(d / "sites" / "seen_hrefs.tsv").write_text("".join(f"{t}\thttps://s/{i}\n" for i in range(3)), encoding="utf-8")
assert seen_state.opened_today(str(d)) == 11 and seen_state.opened_today(str(d), only="sites") == 3
assert seen_state.daily_allowance("sites", 10, str(d)) == 7  # 몫 10-3
assert seen_state.daily_allowance("sites", 14, str(d)) == 9  # 전체 20-11
(d / "vieclam24h" / "seen_hrefs.tsv").write_text("".join(f"{t}\thttps://v/{i}\n" for i in range(20)), encoding="utf-8")
assert seen_state.daily_allowance("sites", 10, str(d)) == 0  # 전체 상한 다 씀
print("daily cap (all sources) passed")

# 기존 수집기(vieclam24h crawl_topcv)도 같은 합산 상한: 오늘 전체 20건을 이미 열었으면 브라우저를 열지 않고 0건
import asyncio
import crawl_topcv as ct
d2 = Path(tempfile.mkdtemp()); (d2 / "vieclam24h").mkdir(); (d2 / "sites").mkdir()
(d2 / "sites" / "seen_hrefs.tsv").write_text("".join(f"{t}\thttps://s/{i}\n" for i in range(12)), encoding="utf-8")
(d2 / "vieclam24h" / "seen_hrefs.tsv").write_text("".join(f"{t}\thttps://v/{i}\n" for i in range(8)), encoding="utf-8")
os.environ["CRAWL_SEEN_FILE"] = str(d2 / "vieclam24h" / "seen_hrefs.tsv")
_sd = seen_state.STATE_DIR
seen_state.STATE_DIR = str(d2)
ct.supabase = None
def _no_browser():
    raise AssertionError("상한을 다 쓴 날 브라우저를 열면 안 됨")
ct.browser_page = _no_browser
import functools
ct.daily_allowance = functools.partial(seen_state.daily_allowance, state_dir=str(d2))
ct.opened_today = functools.partial(seen_state.opened_today, str(d2))
assert asyncio.run(ct.crawl_vieclam24h(target_count=10)) == []
seen_state.STATE_DIR = _sd
seen_state.CAP_ENABLED = False
del os.environ["CRAWL_SEEN_FILE"]
print("existing collector shares daily cap passed")
