"""seen_state_check 시험(네트워크·운영 파일 없음): 출처 조건, 보관 자료 → 열쇠 → 상태 파일 대조, 상태 파일을 쓰지 않음."""
import io, json, os, sys, tempfile, zipfile
from datetime import date
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import seen_state_check as s
from crawl_topcv import remember_seen_hrefs, candidate_key

R = "KHOAILANG0926/jobi-app"
ok = {"path": ".github/workflows/crawl.yml", "head_branch": "master", "conclusion": "success", "repository": {"full_name": R},
      "head_repository": {"full_name": R}, "display_title": "채용공고 자동 크롤링 · 목록 위치 10 · 10건", "id": 1, "created_at": "2026-12-01T12:22:29Z"}
assert s.crawl_run_ok(ok, R)
assert not s.crawl_run_ok({**ok, "head_branch": "x"}, R), "branch run rejected"
assert not s.crawl_run_ok({**ok, "head_repository": {"full_name": "f/jobi-app"}}, R), "fork rejected"
assert not s.crawl_run_ok({**ok, "display_title": "채용공고 자동 크롤링 · 단건 시험"}, R), "test run rejected"

# 실행 #11(46580864479) 회귀: 보관 파일 주소는 302로 blob 서명 주소를 돌려주고, blob 쪽은 GitHub 열쇠(Authorization)가 붙으면 거절한다.
import http.server as _hs, threading as _th
download_artifact = s.download_artifact
os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1,localhost"
class _H(_hs.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path == "/zip":
            self.send_response(302); self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/blob?sig=x"); self.end_headers()
        elif self.path.startswith("/blob"):
            if self.headers.get("Authorization"):
                self.send_response(400); self.end_headers(); self.wfile.write(b"auth not allowed")
            else:
                self.send_response(200); self.end_headers(); self.wfile.write(b"ZIPDATA")
_srv = _hs.HTTPServer(("127.0.0.1", 0), _H); _th.Thread(target=_srv.serve_forever, daemon=True).start()
assert download_artifact(f"http://127.0.0.1:{_srv.server_port}/zip", "tok") == b"ZIPDATA", "artifact redirect followed without GitHub token"
_srv.shutdown()

d = tempfile.mkdtemp(); state = os.path.join(d, "seen.tsv"); s.STATE = state
details = [{"url": f"https://vieclam24h.vn/a-id{i}.html", "detail": {}, "listing_location": "Bắc Ninh"} for i in range(3)]
remember_seen_hrefs(state, [candidate_key({"href": x["url"], "location": x["listing_location"]}, state) for x in details], today=date.today())
buf = io.BytesIO(); zipfile.ZipFile(buf, "w").writestr("details.json", json.dumps(details)); blob = buf.getvalue()
def fake_gh(url, token, raw=False):
    if url.endswith("/jobs"): return {"jobs": [{"name": "crawl", "conclusion": "success"}]}
    if "/artifacts" in url: return {"artifacts": [{"name": "vieclam24h-details", "expired": False, "archive_download_url": "x"}]}
    return {"workflow_runs": [ok]}
s._gh = fake_gh; s.download_artifact = lambda u, t: blob
os.environ.update(GITHUB_TOKEN="t", GITHUB_REPOSITORY=R)
before = open(state, encoding="utf-8").read()
assert s.main() == 0, "3 keys rebuilt from artifact all present in state file"
assert open(state, encoding="utf-8").read() == before, "state file is never written"
details.append({"url": "https://vieclam24h.vn/a-id9.html", "detail": {}, "listing_location": "Bắc Ninh"})
buf = io.BytesIO(); zipfile.ZipFile(buf, "w").writestr("details.json", json.dumps(details)); blob = buf.getvalue()
assert s.main() == 5, "missing key -> mismatch"
cs = s.contact_summary([{"detail": {"sections": {"a": "Gửi CV hr@congty.vn"}, "detailCompany": "Cty A"}},
                        {"detail": {"sections": {"a": "Liên hệ 0912 345 678"}}},
                        {"detail": {"sections": {"a": "Hotline 1900 x hr@site.vn"}, "sectionsFallback": True}}])
assert (cs["total"], cs["body_phone"], cs["email"], cs["email_companies"]) == (3, 1, 1, ["Cty A"]), cs
print("seen_state_check: provenance, rebuild-vs-state match/mismatch, read-only passed")
