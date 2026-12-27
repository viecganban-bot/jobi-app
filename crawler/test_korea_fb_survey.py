"""한국 페북 조사(korea_fb_survey) 오프라인 시험 — 네트워크·브라우저·열쇠 없이 판정만 본다.

- 중복 열쇠: 실제로 겹쳤던 글 2쌍(접힌 글 / 펼친 글)이 같은 열쇠, 다른 글은 다른 열쇠
- AI 답 거르기: 목록 밖 갈래·없는 번호는 버리고, 열쇠가 없으면 '분류 안 됨'
- 보고: 예전 낱말 갈래로 저장된 글은 'legacy'로 모여 표에서 사라지지 않음
- 검색 화면이 멈추거나 죽으면 그 단계만 실패로 세고 새 화면으로 잇는다(계정 잠금은 멈춤)
"""
from __future__ import annotations

import sys
import tempfile
import json
import re
from datetime import date
import types
from pathlib import Path


class _Any(types.ModuleType):  # 브라우저·수집기 모듈 자리 채우기(이 시험은 그 기능을 쓰지 않음)
    def __getattr__(self, name):
        return "" if name.isupper() else (lambda *a, **k: None)  # 대문자 이름은 화면 읽기 JS 문자열


for _m in ("playwright", "playwright.async_api", "playwright_stealth", "crawl_facebook", "supabase"):
    sys.modules[_m] = _Any(_m)
sys.path.insert(0, str(Path(__file__).resolve().parent))

import korea_fb_survey as k  # noqa: E402

fails = []


def check(name, ok):
    print(("ok  " if ok else "FAIL") + " " + name)
    if not ok:
        fails.append(name)


# 1. 중복 열쇠 — 2026-11-11 조사에서 실제로 두 번 잡힌 글
a = "𝐒𝐚̂𝐦 𝐓𝐮̛𝐨̛𝐢 𝐧𝐚̀𝐨 𝐜𝐚̉ 𝐧𝐡𝐚̀ 𝐨̛𝐢𝐢𝐢Bên em sẵn đầy đủ các size sâm tươi từ 2 củ đến 10 củ/kg.Đủ tất cả các dòng:… 더 보기"
b = "𝐒𝐚̂𝐦 𝐓𝐮̛𝐨̛𝐢 𝐧𝐚̀𝐨 𝐜𝐚̉ 𝐧𝐡𝐚̀ 𝐨̛𝐢𝐢𝐢 Bên em sẵn đầy đủ các size sâm tươi từ 2 củ đến 10 củ/kg. Đủ tất cả các dòng: * Sâm thân dài"
c = "Ăn vặt không thể thiếu chân gà bà Tuyết nha cả nhàNay em về nhiều"
d = "Ăn vặt không thể thiếu chân gà bà Tuyết nha cả nhà Nay em về nhiều"
check("겹친 글 1쌍 같은 열쇠", k.dedupe_key(a) == k.dedupe_key(b))
check("겹친 글 2쌍 같은 열쇠", k.dedupe_key(c) == k.dedupe_key(d))
check("다른 글 다른 열쇠", k.dedupe_key("Cho em hỏi công ty này ổn không") != k.dedupe_key(c))

# 1-2. 글 끝 화면 단추 글자(2026-11-12 시험에서 본문 끝에 남음) — 잘림 표시 '더 보기'는 남김
check("댓글 단추 글자 지움", k.TAIL_RE.sub("", "e xin vi 댓글 더 보기 답글 3개 보기 답글 2개 보기") == "e xin vi")
check("잘림 표시 더 보기는 남김", k.TAIL_RE.sub("", "Bánh tráng… 더 보기") == "Bánh tráng… 더 보기")

# 2. AI 답 거르기
posts = [{"text": "Gà dai 7k/1 con"}, {"text": "Đi diện E9 đơn xây dựng thì có đợi lâu không"}, {"text": "x"}]
k._ai_call = lambda p, **_: 'Đây: [{"i":0,"c":"sell","w":"kr"},{"i":1,"c":"di_han","w":"vn"},{"i":2,"c":"bogus","w":"kr"},{"i":9,"c":"sell"}]'
k.ai_classify(posts)
check("맞는 답은 반영", (posts[0]["class"], posts[0]["writer"]) == ("sell", "kr") and (posts[1]["class"], posts[1]["writer"]) == ("di_han", "vn"))
check("목록 밖 갈래는 분류 안 됨", posts[2]["class"] == "unclassified")
k._ai_call = lambda p, **_: 'Kết quả [0] là bán hàng:\n```json\n[{"i":0,"c":"sell","w":"kr"},{"i":1,"c":"di_han","w":"vn"},{"i":2,"c":"li'
k.ai_classify(posts)
check("말이 붙고 중간에 끊긴 답도 읽은 만큼 반영", (posts[0]["class"], posts[1]["class"], posts[2]["class"]) == ("sell", "di_han", "unclassified"))
k._ai_call = lambda p, **_: None
k.ai_classify(posts)
check("열쇠 없음 → 모두 분류 안 됨", all(p["class"] == "unclassified" and p["writer"] == "unk" for p in posts))

# 3. 보고 — 예전 낱말 갈래 글
rows = {
    k.KIND_POST: [{"payload": {"class": "company_q", "gid": "g1", "group": "G", "text": "cũ"}},
                  {"payload": {"class": "other", "gid": "g1", "group": "G", "text": "cũ regex"}},  # 이름은 같아도 writer 없음 = 예전 저장분
                  {"payload": {"class": "life", "writer": "kr", "gid": "g1", "group": "G", "text": "mới"}}],
    k.KIND_GROUP: [{"name": "g1", "meta": {"visits": 1}, "payload": {"members": 1000}}],
}
k._rows = lambda kind: rows.get(kind, [])
with tempfile.TemporaryDirectory() as tmp:
    res = k.report(str(Path(tmp) / "r.json"))
check("예전 갈래는 legacy로 모임", res["by_class"] == {"legacy": 2, "life": 1})

check("구인 글만 연락처·급여를 센다", k.job_stats([
    {"class": "job_offer", "text": "Tuyển nhà hàng 11.000w/1h, LH 010-0000-0000"},
    {"class": "job_offer", "text": "Cần người làm công ty Ansan, ib"},
    {"class": "sell", "text": "Bán gà 20.000w 010-0000-0000"}]) == {"posts": 2, "contact": 1, "pay": 1, "both": 1})

seen = {}
k.note_slots(seen, [{"pos": 1, "len": 80, "link": True}, {"pos": 2, "len": 0, "link": False}, {"pos": 3, "len": 5, "link": True}])
k.note_slots(seen, [{"pos": 1, "len": 0, "link": False}, {"pos": 5, "len": 90, "link": True}, {"pos": 6, "len": 0, "link": False}])
check("못 읽고 지나간 글을 센다", k.slot_summary(seen) == "글 칸 5개 중 읽음 2 · 짧거나 사진뿐 1 · 못 읽고 지나감 2")

# 4. 검색 화면 시간 한도 — 2026-11-12 첫 검색에서 215분 멈춘 사고
import asyncio  # noqa: E402


class _Page:
    url = "https://www.facebook.com/search/groups/?q=x"

    async def title(self):
        return "Facebook"

    async def close(self):
        pass


class _Ctx:
    async def new_page(self):
        return _Page()


async def _hang(page, query, scrolls):
    await asyncio.sleep(3600)


async def _noop(page):
    pass


k.search_groups, k.stealth_async, k.SEARCH_LIMIT_S = _hang, _noop, 0.2
sys.modules["browser_memory"].stealth_async = _noop  # 새 화면 열기(fresh_page)는 browser_memory에 있다
old_page = _Page()
new_page, got = asyncio.run(k.search_limited(old_page, _Ctx(), "x"))
check("멈춘 검색은 한도에서 끊고 새 화면", got is None and new_page is not old_page)


async def _crash(page, query, scrolls):
    raise Exception("Locator.count: Target crashed")


async def _locked(page, query, scrolls):
    raise RuntimeError("checkpoint")


k.search_groups = _crash
new_page, got = asyncio.run(k.search_limited(old_page, _Ctx(), "x"))
check("화면이 죽으면 그 단계만 실패, 새 화면", got is None and new_page is not old_page)
k.search_groups = _locked
try:
    asyncio.run(k.search_limited(old_page, _Ctx(), "x"))
    check("계정 잠금은 멈춤(위로 전달)", False)
except RuntimeError:
    check("계정 잠금은 멈춤(위로 전달)", True)

# 5. 한국 사이트로 보낼 일자리(2026-12-23 실제 글 모양, 번호·이름은 가짜)
from datetime import datetime, timedelta  # noqa: E402

A = "quán nhậu ở ngay 효창공원역 cần tuyển 1 bạn 홀 알바\nlương 12.000w -3.3% thuế\nliên hệ: 010 1234 5678\nhttps://www.facebook.com/groups/1/posts/2 번역 보기"
ans = {"skip": "", "kind": "홀서빙", "work": "tuyển 1 bạn 홀", "area": "효창공원역", "sido": "서울", "station": "효창공원역", "company": "",
       "pay": {"unit": "hour", "min": 12000, "tax": True}, "q": {"station": "효창공원역", "pay": "lương 12.000w -3.3% thuế"}}
j = k.job_fields(A, ans)
check("일자리 칸: 제목·지역·급여·번호", (j["title"], j["region"], j["address"], j["facts"], j["contact"], j["job"]) == ("Phục vụ quán ăn – 효창공원역", "서울", "효창공원역", {"kind": "홀서빙", "station": "효창공원역", "pay": {"unit": "hour", "min": 12000, "tax": True}}, "010 1234 5678", "홀서빙"))
check("원문에서 Facebook 주소·화면 단추만 뺌", "facebook" not in j["text"] and "번역 보기" not in j["text"] and "12.000w -3.3% thuế" in j["text"])
check("원문에 없는 급여·회사·역은 비움", (lambda x: (x["facts"], x["company"]))(k.job_fields(A, {**ans, "company": "ABC", "pay": {"unit": "hour", "min": 15000}, "q": {"station": "논현역", "pay": "lương 12.000w"}})) == ({"kind": "홀서빙"}, ""))


def facts(text, **r):
    return k.job_facts(text, {"kind": "홀서빙", **r}, "2026-12-22T10:00:00")


check("급여 숫자 읽기", [n in k._numbers(t) for t, n in (("lương 11k", 11000), ("3tr/tháng", 3000000), ("2tr9", 2900000), ("Lương 10,5k", 10500), ("lương 11,12,13", 13000),
      ("1.500.000 – 3.000.000 won", 3000000), ("월 300만원", 3000000), ("시급: 10700đ", 10700), ("11,500 won/giờ", 11500), ("lương 11k", 12000))] == [True] * 9 + [False])
f = facts("4b/ tuần: 월목금토\n-월목: 오후 7시-마감\n-금토: 오후 6시-마감\nCHỈ TUYỂN NỮ", days=[1, 4, 5, 6], perWeek=4, gender="female", korean="mid",
          hours=[{"days": [1, 4], "from": "19:00", "to": "close"}, {"days": [5, 6], "from": "18:00", "to": "close"}, {"days": [], "from": "09:00", "to": "close"}],
          q={"days": "4b/ tuần: 월목금토", "hours": "-월목: 오후 7시-마감 -금토: 오후 6시-마감", "gender": "CHỈ TUYỂN NỮ", "korean": "tiếng tốt"})
check("요일·시간·성별은 근거가 맞을 때만", f == {"kind": "홀서빙", "days": [1, 4, 5, 6], "perWeek": 4, "gender": "female",
      "hours": [{"days": [1, 4], "from": "19:00", "to": "close"}, {"days": [5, 6], "from": "18:00", "to": "close"}]})
check("기간: 해를 넘기는 날짜·오늘 하루·지어낸 날짜", [(lambda x: (x.get("start"), x.get("end")))(facts(t, start=a, end=b, q={"period": t})) for t, a, b in (
      ("làm thay Tết từ 17/1-10/2", "01-17", "02-10"), ("Từ ngày 24/12-31/1", "12-24", "01-31"), ("cần 1 b hôm nay", "today", "today"), ("làm từ 5/1", "01-05", "02-01"))]
      == [("2027-01-17", "2027-02-10"), ("2026-12-24", "2027-01-31"), ("2026-12-22", "2026-12-22"), ("2027-01-05", None)])
check("끝난 단기 자리는 보내지 않음", k.job_fields(A + "\n1/1-2/1", {**ans, "start": "01-01", "end": "01-02", "q": {"period": "1/1-2/1"}}, "2020-01-01T00:00:00") == {"skip": "ended"})
check("betan·betal은 가게 이름이 아님", "shop" not in facts("Quán betan gần 행당역", company="Quán betan") and facts("quán Misfits (미스피츠)", company="미스피츠")["shop"] == "미스피츠")
check("급수·인원·상세 줄(전화 줄은 뺌)", facts("tuyển 2 bạn\ntiếng cấp 4,5 trở lên\nbao ăn tối\n010-1234-5678", count=2, topik=4, notes=[2, 3, 9], q={"count": "tuyển 2 bạn", "korean": "cấp 4,5 trở lên"})
      == {"kind": "홀서빙", "count": 2, "topik": 4, "notes": [2]})
check("역은 적는 말이 달라도 같은 자리", k.job_fields(A.replace("효창공원역", "ga Nonhyeon"), {**ans, "area": "ga Nonhyeon", "station": "논현역", "q": {"station": "ga Nonhyeon"}})["source_id"]
      == k.job_fields(A.replace("효창공원역", "논현역"), {**ans, "area": "논현역", "station": "논현역", "q": {"station": "논현역"}})["source_id"])
check("다시 올린 같은 자리는 같은 번호", k.job_fields("Mọi người ơi\n" + A.replace("12.000w", "11.000w"), ans)["source_id"] == j["source_id"])
check("올라온 날을 함께 보냄(모르면 칸 없음)", k.job_fields(A, ans, "2026-12-20T10:00:00")["posted_on"] == "2026-12-20" and "posted_on" not in j)
def sid(area): return k.job_fields(A.replace("효창공원역", area), {**ans, "area": area, "station": ""})["source_id"]
check("번지 뒤 건물·층은 같은 자리, 다른 번지는 다른 자리", sid("서울 강남구 선릉로 530") == sid("서울 강남구 선릉로 530 고담식당 2F") == sid("서울 강남구 선릉로 530, 2층")
      and len({sid(x) for x in ("서울 강남구 선릉로 530", "서울 강남구 선릉로 53", "서울 강남구 선릉로 530-1", "서울 강남구 강남대로 96길 12", "서울 강남구 강남대로 96길 14", "서울 강남구 강남대로 96")}) == 6)
check("다른 역은 다른 번호", k.job_fields(A.replace("효창공원역", "노원역"), {**ans, "area": "노원역", "station": ""})["source_id"] != j["source_id"])
check("지역·하는 일·번호 없거나 지어낸 지역이면 보내지 않음", [k.job_fields(t, r)["skip"] for t, r in (
    (A, {**ans, "area": "강남역"}), (A, {**ans, "sido": "Seoul"}), (A.replace("010 1234 5678", "ib"), ans))]
    == ["no_area", "no_area", "no_phone"])
check("하는 일의 근거가 없거나 목록에 없으면 일 이름 없이 직원 모집으로 올림", [(x["job"], x["title"]) for x in (k.job_fields(A, {**ans, **r}) for r in ({"kind": "마사지"}, {"kind": ""}, {"work": "rửa bát"}))]
      == [("직원 모집", "Tuyển nhân viên – 효창공원역")] * 3 and k.job_fields(A, {**ans, "kind": "식당 직원", "work": "quán nhậu"})["title"] == "Nhân viên quán ăn – 효창공원역")
check("올리면 안 되는 글", k.job_fields(A, {**ans, "skip": "unreported"}) == {"skip": "unreported"})
check("전화번호 모양", [k.korean_phone(t) for t in ("+82 10-1234-5678", "Lh:01012345678", "02-123-4567", "lương 3.200.000 - 2.400.0000", "ngày 2/2- 15/2 . 5h30-10h30")] == ["010-1234-5678", "01012345678", "02-123-4567", "", ""])
fresh, old = (datetime.now() - timedelta(days=1)).isoformat(), (datetime.now() - timedelta(days=30)).isoformat()
asked = []
k._ai_call = lambda p, **_: (asked.append(p), __import__("json").dumps([{"i": 0, **ans}]))[1]
ps = [{"class": "job_offer", "text": A, "est": fresh}, {"class": "job_offer", "text": A, "est": old}, {"class": "job_offer", "text": A, "est": None},
      {"class": "sell", "text": A, "est": fresh}, {"class": "job_offer", "text": A, "est": fresh, "job": {"skip": "ad"}}]
k.extract_jobs(ps)
check("최근 구인 글만 묻고 이미 읽은 글은 다시 묻지 않음", len(asked) == 1 and asked[0].count("L0 quán nhậu ở ngay 효창공원역 cần") == 1 and ps[0]["job"]["region"] == "서울"
      and ps[1]["job"]["skip"] == ps[2]["job"]["skip"] == "old_or_no_date" and "job" not in ps[3] and ps[4]["job"] == {"skip": "ad"})
import io  # noqa: E402

real_open, NP = k.urllib.request.urlopen, A.replace("010 1234 5678", "ib")
k.urllib.request.urlopen = lambda u, timeout=0: io.BytesIO(b"\xff\xd8jpg")


def _pic(*reads):
    left = list(reads)
    k._ai_call = lambda p, **_: left.pop(0) if isinstance(p, list) else __import__("json").dumps([{"i": 0, **ans}])
    ps = [{"class": "job_offer", "text": NP, "est": fresh, "pics": ["https://scontent.x.fbcdn.net/a.jpg"]}]
    k.extract_jobs(ps)
    return ps[0].get("job")


got = _pic("010-1234-5678", "01012345678")
check("글에 번호가 없으면 사진에서 두 번 똑같이 읽힌 번호만", got["contact"] == "010-1234-5678" and got["address"] == "효창공원역" and _pic("010-1234-5678", "010-1234-5679") == {"skip": "no_phone", "pics_read": True}
      and _pic("없음", "없음")["skip"] == "no_phone")
check("사진 읽기 실패는 비워 두어 다음에 다시, Facebook 사진 주소만 받음", _pic("010-1234-5678", None) is None and k.picture_phone(["https://example.com/a.jpg"]) == "")
k.urllib.request.urlopen = real_open
k._ai_call = lambda p, **_: None
ps = [{"class": "job_offer", "text": A, "est": fresh}]
k.extract_jobs(ps)
check("AI 실패는 비워 두어 다음 실행에 다시", "job" not in ps[0])

asked = []
k._ai_call = lambda p, **_: (asked.append(p), __import__("json").dumps([{"i": i, **ans} for i in range(len(k.re.findall(r"(?m)^\[\d\]$", p)))][:3]))[1]
ps = [{"class": "job_offer", "text": A, "est": fresh} for _ in range(9)]
k.extract_jobs(ps)
check("한 번에 4개까지만 묻고, 답이 잘린 글만 비워 다음 실행에 다시", len(asked) == 3 and [bool(p.get("job")) for p in ps] == [True, True, True, False] * 2 + [True])

# 6. 수집 한 바퀴(가짜 저장소·가짜 받는 곳): 구인은 보내고 나머지는 원문 그대로 비공개로 모음, 다시 읽으면 또 보내지 않음, 보내기 실패는 다음에 다시
import os  # noqa: E402

saved, calls = {}, []


class _Q:
    def __init__(self): self.names = []
    def table(self, *_): return self
    def select(self, *_): return self
    def eq(self, *_): return self
    def in_(self, _c, names): self.names = names; return self
    def execute(self): return types.SimpleNamespace(data=[{"name": n, **saved[n]} for n in self.names if n in saved])


class _P:
    async def wait_for_timeout(self, _ms): pass



class _Tab:
    async def new_page(self): return _P()


async def _about(page, gid): return {"id": gid, "today": "1"}
async def _read(page, ctx, gid, want, known=()):
    return page, [{"text": A, "url": "u1", "est": fresh, "time": "1시간", "visa": [], "no_visa": False, "images": 0},
                  {"text": "Bán gà 010-9999-8888", "url": "u2", "est": fresh, "time": "1시간", "visa": [], "no_visa": False, "images": 0}], "pc"


def _classify(ps):
    for p in ps:
        p.update({"class": "sell" if "Bán" in p["text"] else "job_offer", "writer": "kr", "ai_ok": True})


def _fake_post(url, body, bearer):
    if body is None:
        return {"value": "jwt"}
    calls.append((bearer, body["items"]))
    if fail_send:
        raise OSError("x")
    return {"received": len(body["items"]), "inserted": 1, "published": 1, "hidden": 0, "skipped": {}, "hidden_reasons": {}}


k._rows, k._db, k.read_about, k.read_posts_with_fallback, k.ai_classify, k._post_json = (lambda kind: []), _Q, _about, _read, _classify, _fake_post
k._upsert = lambda kind, name, payload, meta: saved.__setitem__(name, {"payload": payload, "meta": meta}) if kind == k.KIND_POST else None
k.post_name = lambda gid, text, url: f"{gid}:{url}"
k._ai_call = lambda p, **_: __import__("json").dumps([{"i": 0, **ans}])
os.environ.update(ACTIONS_ID_TOKEN_REQUEST_URL="https://token.example.com/?x=1", ACTIONS_ID_TOKEN_REQUEST_TOKEN="t")
fail_send = True
r = asyncio.run(k.collect(_P(), _Tab(), ["g"], 80, 0))
check("보내기 실패는 표시하고 보낸 것으로 적지 않음", r.get("send_failed") and "sent_at" not in saved["g:u1"]["meta"])
fail_send = False
r = asyncio.run(k.collect(_P(), _Tab(), ["g"], 80, 0))
check("다음 실행에 다시 보냄(일자리만)", r["sent"]["g"]["published"] == 1 and [i["source"] for i in calls[-1][1]] == ["facebook"] and calls[-1][0] == "jwt" and saved["g:u1"]["meta"].get("sent_at"))
check("일자리 아닌 글은 연락처까지 비공개로 모음", saved["g:u2"]["payload"]["text"] == "Bán gà 010-9999-8888" and "job" not in saved["g:u2"]["payload"])
n = len(calls)
asyncio.run(k.collect(_P(), _Tab(), ["g"], 80, 0))
check("이미 보낸 글은 다시 보내지 않음", len(calls) == n and saved["g:u1"]["meta"].get("sent_at"))

# 7. 이미 보낸 일자리 손보기: 칸 없는 예전 글은 같은 번호로 다시 보내고, 같은 자리·거를 글은 내리고, 위치 확인이 밀린 글은 다시 보냄
def stored(name, text, sid, **job): return {"name": name, "payload": {"text": text, "est": fresh, "job": {"source_id": sid, "title": "예전", **job}}, "meta": {"sent_at": "x"}}


saved.clear(); calls.clear()
B = A.replace("효창공원역", "노원역")
db = [stored("p1", A, "old-1"), stored("p2", "다시 올림\n" + A, "old-2"), stored("p3", B, "old-3"), stored("p4", A, "old-4", facts={"kind": "배달"}), {"name": "p5", "payload": {"text": A}, "meta": {}}]
k._rows = lambda kind: db if kind == k.KIND_POST else []


def _answer(p, **_):
    out = []
    for n, part in enumerate(k.re.split(r"(?m)^\[\d\]$", p)[1:]):
        out.append({"i": n, **ans, **({"skip": "unreported"} if "노원역" in part else {})})
    return __import__("json").dumps(out, ensure_ascii=False)


pend = ["old-1"]


def _post2(url, body, bearer):
    if body is None:
        return {"value": "jwt"}
    calls.append(body["items"])
    return {"received": len(body["items"]), "refreshed": 1, "closed": 2, "pending": pend, "located": {"upstream": {"kakao:401": len(pend)} if pend else {}}}


k._ai_call, k._post_json = _answer, _post2
got, live = k.renew_jobs()
sent = {i["source_id"]: i for i in calls[0]}
check("예전 글은 같은 번호로 칸을 붙여 보내고 겹친 글·거를 글은 내림", set(sent) == {"old-1", "old-2", "old-3"} and sent["old-1"]["facts"]["station"] == "효창공원역" and "same" not in sent["old-1"]
      and sent["old-2"] == {"source": "facebook", "source_id": "old-2", "status": "closed"} and sent["old-3"]["status"] == "closed" and live[j["source_id"]] == "old-1")
check("보낸 결과에 글 번호를 남기지 않음(건수만)", got["again"] == 1 and "pending" not in got and "old-1" not in str(got))
check("위치를 확인하지 못한 이유를 건수로 남김", got["place_failed"] == {"kakao:401": 1})
check("위치 확인이 밀린 글만 다음에 다시", saved["p1"]["meta"].get("again") and saved["p2"]["meta"].get("closed_at") and "p4" not in saved)
calls.clear(); pend = []; asked = []
k._ai_call = lambda p, **_: asked.append(p)
k.renew_jobs()
check("다시 보낼 때는 AI에 묻지 않고, 확인되면 끝", not asked and [i["source_id"] for i in calls[0]] == ["old-1"] and "again" not in saved["p1"]["meta"])
calls.clear(); k.renew_jobs()
check("손볼 것이 없으면 보내지 않음", not calls)
C, old_est = A.replace("효창공원역", "마곡역"), (datetime.now() - timedelta(days=30)).isoformat()
db = [stored("q1", A, "old-1", facts={"kind": "홀서빙"}, same=j["source_id"])] + [{"name": n, "payload": {"text": t, "est": e, "job": {"skip": s}}, "meta": {}} for n, t, e, s in (
    ("q2", C, fresh, "no_job"), ("q3", A, fresh, "no_job"), ("q4", C, old_est, "no_job"), ("q5", C, fresh, "massage"))]
k._ai_call = lambda p, **_: __import__("json").dumps([{"i": n, **ans, **({"area": "마곡역", "station": "마곡역", "q": {"station": "마곡역"}} if "마곡역" in part else {})}
                                                      for n, part in enumerate(k.re.split(r"(?m)^\[\d\]$", p)[1:])], ensure_ascii=False)
saved.clear(); k.renew_jobs()
check("하는 일을 못 맞춰 버렸던 최근 글만 다시 읽어 올리고, 이미 올라간 자리는 또 올리지 않음", [i["address"] for i in calls[0]] == ["마곡역"] and set(saved) == {"q2", "q3"}
      and saved["q2"]["meta"].get("sent_at") and saved["q3"]["payload"]["job"]["source_id"] == "old-1")
calls.clear(); k.renew_jobs()
check("살린 글은 다음 실행에 또 읽지 않음", not calls)

# 8. 수율: 최근 구인 글의 올린 수·버린 이유를 건수로만(글 내용·번호 없음)
L = {"class": "job_offer", "est": fresh, "text": "비밀글 010-1234-5678"}
k._ai_call = lambda p, **_: '[{"i":0,"contact":"zalo","area":"exact","work":"세차"},{"i":1,"contact":"inbox","area":"city","work":"세차 010-1234-5678"},{"i":9,"contact":"zalo","area":"exact","work":"x"}]'
y = k.job_yield([{**L, "job": {"source_id": "a"}}, {**L, "job": {"skip": "no_phone", "pics_read": True}, "images": 2}, {**L, "job": {"skip": "no_phone"}}, {**L, "job": {"skip": "massage"}},
                 {**L, "job": {"source_id": "b"}, "est": "2020-01-01"}, {**L, "class": "sell"}, {**L}])
check("수율은 최근 구인 글만 센다", y["offers"] == 4 and y["pending"] == 1 and y["reasons"] == {"sent": 1, "no_phone": 2, "massage": 1})
check("버린 글의 연락 방법·하는 일을 건수로만", y["lost"]["no_phone"] == {"n": 2, "contact": {"zalo": 1, "inbox": 1}, "area": {"exact": 1, "city": 1}, "work": {"세차": 1, "모름": 1}, "with_images": 1, "pics_read": 1})
check("글 내용·번호를 남기지 않음", "1234" not in str(y) and "비밀글" not in str(y))
k._ai_call = lambda p, **_: "[0]"
G = {**L, "gid": k.JOB_GROUPS[0]}
week2 = (datetime.now() - timedelta(days=10)).isoformat()
z = k.yield_gaps([{**G, "est": None}, {**G, "est": week2, "text": "번호 없음"}, {**G, "est": "2020-01-01"}, {**G, "text": "비밀글", "job": {"skip": "no_phone"}},
                  {**G, "text": "비밀글 010-1234-567", "job": {"skip": "no_phone"}}, {**G, "class": "sell"}, {**G, "class": "job_seek"}, {**L, "class": "sell", "gid": "x"}])
check("빠진 글 건수(날짜 없음·7일 넘음·같은 글·다른 갈래)", z == {"undated": {"n": 1, "phone": 1}, "older": {"n": 1, "phone": 0}, "repeat": 1, "other_class": {"n": 1, "hiring": 1}})

# 글 화면에서 번호 찾기 — 글쓴이 본인 글·댓글만(대표 2026-12-25)
def seen_page(text="Quán phở cần người", links=(), mine="", other=""):
    return {"text": text, "links": list(links), "author": True, "comments": [{"mine": True, "text": mine, "links": []}, {"mine": False, "text": other, "links": ["https://zalo.me/01099999999"]}]}


keycaps = "".join(f"{d}\ufe0f\u20e3" for d in "01012345678")
got = k.page_contact(seen_page("sdt " + keycaps, ["https://www.facebook.com/chu.quan", "https://www.facebook.com/groups/1/user/77/"]))
check("그림 글자로 적은 번호", got == ("01012345678", {"found": "post", "links": ["facebook"], "author": True, "fb": False, "comments": 2, "mine": 1}))
check("잘로 링크 번호", k.page_contact(seen_page(links=["https://l.facebook.com/l.php?u=https%3A%2F%2Fzalo.me%2F01022223333&h=x"]))[0] == "01022223333")
check("글쓴이 댓글 번호", k.page_contact(seen_page(mine="sdt 010 3333 4444"))[0] == "010 3333 4444")
got = k.page_contact(seen_page(links=["https://m.me/x"], other="gọi em 010-9999-9999"))
check("다른 사람 댓글 번호는 쓰지 않고 건수만", got == ("", {"found": "other_comment", "links": ["messenger"], "author": True, "fb": False, "comments": 2, "mine": 1}))
check("못 연 글", k.page_contact(None) == ("", {"found": "unread_failed"}) and k.page_contact({"missing": "gone"})[1] == {"found": "unread_gone"})


async def _seen(page, url, text):
    return {"a": seen_page(mine="010-3333-4444"), "b": seen_page()}.get(url)


class _P2(_Page):
    async def wait_for_timeout(self, ms):
        pass
k.read_post_page = _seen
ps = [{"text": "t", "url": u, "job": {"skip": "no_phone", **x}} for u, x in (("a", {}), ("b", {}), ("c", {}), ("", {}), ("a", {"page": {"found": "none", "fb": False}}))] + [{"text": "t", "url": "a", "job": {"skip": "ad"}}]
_, asked = asyncio.run(k.contact_from_pages(_P2(), _Ctx(), ps, 20))
check("번호를 찾은 글만 다시 읽고, 못 연 글은 다음에 다시", asked == ps[:1] and ps[0]["pic_phone"] == "010-3333-4444" and ps[1]["job"]["page"]["found"] == "none" and "page" not in ps[2]["job"])


# 번호 없는 글은 글쓴이 Facebook으로(대표 2026-12-26)
async def _who(page, url, text):
    return {**seen_page(), "who": "100012345678901"}
k.read_post_page = _who
pf = [{"text": "t", "url": "a", "job": {"skip": "no_phone", "page": {"found": "none", "author": True}}}]
_, asked = asyncio.run(k.contact_from_pages(_P2(), _Ctx(), pf, 20))
check("전에 본 글도 한 번 더 열어 글쓴이를 연락처로", asked == pf and pf[0]["fb"] == "100012345678901" and pf[0]["job"] is None)
fbj = k.job_fields("tuyển 홀 ở 논현역, ib em", {"skip": "", "kind": "홀서빙", "work": "tuyển 홀", "area": "논현역", "sido": "서울"}, None, "", "100012345678901")
check("번호가 없으면 글쓴이만 보냄", fbj.get("facebook") == "100012345678901" and fbj["contact"] == "" and "100012345678901" not in fbj["source_id"])
check("번호가 있으면 글쓴이는 보내지 않음", "facebook" not in k.job_fields("tuyển 홀 ở 논현역 010-1234-5678", {"skip": "", "kind": "홀서빙", "work": "tuyển 홀", "area": "논현역", "sido": "서울"}, None, "", "100012345678901"))

opened_n = []


async def _blank(page, url, text):
    opened_n.append(url)
    return {"missing": "other_text", "shape": [900, 0, 0, 0]}
k.read_post_page = _blank
asyncio.run(k.contact_from_pages(_P2(), _Ctx(), [{"text": "t", "url": "a", "job": {"skip": "no_phone"}} for _ in range(30)], 30))
check("연달아 5개를 못 읽으면 나머지는 열지 않음", len(opened_n) == 5)

check("화면 확인 결과는 건수로만", k.page_reads([{"job": {"page": {"found": "none", "links": ["messenger"], "author": True, "comments": 3, "mine": 0}}}, {"job": {"page": {"found": "none", "links": [], "author": False, "comments": 0, "mine": 0}}}, {"job": None}])
      == {"none": {"n": 2, "author": 1, "comments": 1, "mine": 0, "links": {"messenger": 1}}})

# 저장분: 최근 번호 없는 글만 글 번호로 다시 열고, 판정이 끝난 글은 다음 그룹 읽기에서 '이미 읽은 글'
now_iso = datetime.now().isoformat()


def stored(name, job, est=now_iso, cls="job_offer"):
    return {"name": name, "meta": {}, "payload": {"class": cls, "text": "t", "est": est, "job": job}}


opened = []


async def _open(page, url, text):
    opened.append(url)
    return seen_page(mine="010-3333-4444") if url.endswith("111111111111/") else seen_page()
k.read_post_page = _open
saved2 = []
k._upsert = lambda kind, name, payload, meta: saved2.append((name, payload["job"]))
rows2 = [stored("9:111111111111", {"skip": "no_phone"}), stored("9:pfbid0abc", {"skip": "no_phone"}), stored("9:0123456789abcdef", {"skip": "no_phone"}),
         stored("9:222222222222", {"skip": "no_phone"}, "2020-01-01"), stored("9:333333333333", None), stored("9:444444444444", None, cls="sell")]
_, found2 = asyncio.run(k.stored_contacts(_P2(), _Ctx(), rows2))
check("저장분은 최근 번호 없는 글만 글 번호로 연다", opened == ["https://www.facebook.com/groups/9/posts/111111111111/", "https://www.facebook.com/groups/9/posts/pfbid0abc/"])
check("찾은 글은 넘기고 못 찾은 글은 기록", [p["row"]["name"] for p in found2] == ["9:111111111111"] and [n for n, _ in saved2] == ["9:pfbid0abc"] and saved2[0][1]["page"]["found"] == "none")
check("판정이 끝난 글만 이미 읽은 글", k.finished_posts(rows2)["9"] == {"111111111111", "pfbid0abc", "0123456789abcdef", "222222222222", "444444444444"})

_keep_ai = k._ai_call
k._ai_call = lambda *a, **kw: '[{"i":0,"t":"used","price":true,"area":false},{"i":1,"t":"service"},{"i":1,"t":"service"},{"i":2,"t":"없는값"},{"i":9,"t":"used"}]'
mm = k.market_mix([{"class": "sell", "gid": "1", "est": f"2026-12-2{3 - i}", "text": t, "images": 1} for i, t in enumerate(["bán tủ lạnh 010-1234-5678", "đổi tiền", "x"])] + [{"class": "life", "gid": "1", "text": "y"}],
                  [{"name": "1", "payload": {"name": "Nhóm A", "members": 5}}, {"name": "2", "payload": {"name": "Thanh lý đồ cũ Hàn Quốc", "members": 9}}, {"name": "3", "payload": {"name": "Chợ đồ cũ Hà Nội", "members": 99}}])
k._ai_call = _keep_ai
check("판매 글을 갈래 건수로만", mm["mix"] == {"Nhóm A": {"n": 3, "newest": "2026-12-23", "used": 1, "own_phone": 1, "own_price": 1, "own_area": 0, "own_images": 1, "service": 1}})
check("한국 중고 그룹만", [x["id"] for x in mm["markets"]] == ["2"])

# 서버 메모리가 모자라면 읽은 글을 살려 멈춘다(2026-12-26 장터 그룹 3곳: 실행이 통째로 꺼져 0개)
with tempfile.NamedTemporaryFile("w", suffix="mem") as f:
    f.write("MemTotal: 980000 kB\nMemAvailable: 102400 kB\nSwapFree: 51200 kB\n"); f.flush()
    check("남은 메모리 = 메모리+스왑", k.memory_room_mb(f.name) == 150)
check("메모리 표를 못 읽으면 None", k.memory_room_mb("/no/such/file") is None)


def read_with(rooms):
    """메모리가 rooms 차례로 줄 때 읽은 글 수(한 번 내릴 때마다 새 글 1개, 80개까지)."""
    n, left = [0], list(rooms)

    class P:
        async def wait_for_timeout(self, _): pass
        async def evaluate(self, _): return []

    async def ok(*_a, **_k): return "ok"
    async def yes(*_a, **_k): return True
    async def no(*_a, **_k): return False
    async def visible(_p):
        n[0] += 1
        return {"posts": [{"idx": n[0], "text": f"글 {n[0]}", "postUrl": f"https://www.facebook.com/groups/1/posts/{1000 + n[0]}"}]}
    async def own(_p, i): return {"text": f"Bán tủ lạnh cũ còn dùng tốt số {i}"}
    new = {"open_page": yes, "inspect_page_state": ok, "expand_visible_posts": ok, "extract_visible_posts": visible, "own_text": own,
           "scroll_slowly": no, "free_memory": ok, "memory_room_mb": lambda: left.pop(0) if len(left) > 1 else left[0]}
    old = {name: getattr(k, name) for name in new}
    for name, v in new.items(): setattr(k, name, v)
    try:
        return len(asyncio.run(k.read_recent_posts(P(), "1", 80)))
    finally:
        for name, v in old.items(): setattr(k, name, v)


check("메모리가 모자라면 읽은 글을 돌려주고 멈춤", read_with([900, 700, 400, 150]) == 3)
check("메모리가 넉넉하면 끝까지", read_with([700]) == 80)
check("메모리를 모르면 멈추지 않음", read_with([None]) == 80)

# 그룹 안 검색으로 개인 중고 글 찾기(최신 글은 가게 광고가 덮음, 대표 2026-12-26)
k._ai_call = lambda *a, **kw: '[{"i":0,"t":"shop"}]'
mm = k.market_mix([{"class": "sell", "gid": "1", "text": "Mình về nước thanh lý tủ lạnh", "find": "thanh lý"}, {"class": "sell", "gid": "1", "text": "Bún chả giao tận nơi"}], [{"name": "1", "payload": {"name": "Nhóm A"}}])
k._ai_call = _keep_ai
check("검색해 읽은 글은 따로 세고, 중고 말인데 가게로 나뉜 수를 보인다", mm["mix"]["검색 · Nhóm A"].get("said_used_shop") == 1 and "said_used_shop" not in mm["mix"]["Nhóm A"])

urls = []


async def _found(page, gid, want, find=""):
    urls.append(find)
    return None if find == "đồ cũ" else [{"url": "https://www.facebook.com/groups/1/posts/777", "text": "Thanh lý"}, {"url": "", "text": f"Bài {find}"}]


async def _same(ctx, page): return page
_keep = k.read_recent_posts, k.fresh_page
k.read_recent_posts, k.fresh_page = _found, _same
_, used_posts, how = asyncio.run(k.read_used_posts(_P2(), _Ctx(), "1", 30))
k.read_recent_posts, k.fresh_page = _keep
check("중고 말마다 검색하고 같은 글은 한 번", urls == list(k.USED_WORDS) and [p["find"] for p in used_posts] == [""] + [w for w in k.USED_WORDS if w != "đồ cũ"] and how == "search")

# 개인 중고 물건 보내기(대표 2026-12-26 "중고거래")
today = date.today().isoformat() + "T08:00:00"
GT = "Mình về nước pass tủ lạnh mini 50k, còn mới 90%, ở Suwon ib mình"
ans = {"i": 0, "skip": "", "title": "tủ lạnh mini", "price": "50k", "condition": "còn mới 90%", "area": "Suwon", "sido": "경기"}
g1 = k.goods_fields(GT, ans, today, "", "100000000000001")
check("중고 칸은 원문 글자 그대로", (g1["kind"], g1["title"], g1["price"], g1["condition"], g1["region"], g1["facebook"], g1["posted_on"]) == ("used", "Tủ lạnh mini", "50k", "còn mới 90%", "경기", "100000000000001", today[:10]))
check("원문에 없는 값·지역은 비움", (lambda g: (g["price"], g["region"], g["condition"]))(k.goods_fields(GT, {**ans, "price": "60k", "area": "Seoul", "condition": "như mới"}, today, "", "1000001")) == ("", "", ""))
check("이름이 원문에 없거나 가게·팔림이면 안 보냄", [k.goods_fields(GT, {**ans, **x}, today, "", "1000001").get("skip") for x in ({"title": "máy giặt"}, {"skip": "shop"}, {"skip": "sold"})] == ["no_title", "shop", "sold"])
FOOD = "nay e xả banh nóc dừa bánh tẻ làm mứt. E chuẩn bị về quê ạ\n14kk /1thung"  # 개인이 귀국하며 판 코코넛이 중고로 올라간 글(2026-12-27)
check("먹는 것은 개인이 팔아도 안 보냄", k.goods_fields(FOOD, {"skip": "food", "title": "banh nóc dừa bánh tẻ", "price": "14kk /1thung"}, today, "", "1000001") == {"skip": "food", "v": 2}
      and "food = " in k.GOODS_PROMPT and '"food"' in k.GOODS_PROMPT)
check("연락처가 없으면 글 화면을 연다", k.goods_fields(GT, ans, today).get("skip") == "no_phone")
check("같은 사람의 같은 물건은 한 건", k.goods_fields("Thanh lý TỦ LẠNH MINI", {"title": "TỦ LẠNH MINI"}, today, "", "100000000000001")["source_id"] == g1["source_id"])


def goods_run(posts, stored, ai, pages=None):
    out, opened = [], []

    async def _read(page, url, text):
        opened.append(url)
        return (pages or {}).get(url)
    keep = k._ai_call, k.send_jobs, k.read_post_page
    k._ai_call, k.send_jobs, k.read_post_page = (lambda *a, **kw: ai), (lambda items: (out.extend(items) or {"inserted": len(items)}, [])), _read
    try:
        _, sent = asyncio.run(k.send_goods(_P2(), _Ctx(), posts, stored))
    finally:
        k._ai_call, k.send_jobs, k.read_post_page = keep
    return out, opened, sent


P1 = {"text": GT, "url": "https://www.facebook.com/groups/1/posts/1", "class": "sell", "est": today, "pics": ["https://a.fbcdn.net/1.jpg"]}
SEEN = {"text": GT, "links": [], "author": True, "who": "100000000000001", "comments": []}
out, opened, sent = goods_run([dict(P1), {**P1, "url": "x", "est": "2020-01-01T00:00:00"}, {**P1, "url": "y", "class": "job_offer"}], [{}, {}, {}], json.dumps([ans]), {P1["url"]: SEEN})
check("번호 없는 중고 글은 글쓴이 연락처와 사진 주소로 보냄, 오래된 글·구인 글은 안 보냄", len(out) == 1 and out[0]["facebook"] == "100000000000001" and out[0]["photos"] == P1["pics"] and opened == [P1["url"]])
kept = {"payload": {"text": GT, "goods": g1}, "meta": {"sent_at": "x"}}
check("이미 보낸 글은 다시 보내지 않음", goods_run([dict(P1)], [kept], "[]") == ([], [], {}))
old_shop = {"payload": {"text": GT, "goods": {"skip": "shop"}}, "meta": {}}
check("예전 '가게' 판정은 한 번 다시 읽고 새 판정은 그대로", len(goods_run([{**P1, "text": GT + " 010-1234-5678"}], [old_shop], json.dumps([ans]))[0]) == 1
      and goods_run([dict(P1)], [{"payload": {"text": GT, "goods": {"skip": "shop", "v": 2}}, "meta": {}}], json.dumps([ans]))[0] == [])
sold_post = {**P1, "text": "ĐÃ BÁN. " + GT}
out, _, _ = goods_run([sold_post], [kept], '[{"i":0,"skip":"sold"}]')
check("팔렸다고 고친 글은 내림", out == [{"source": "facebook", "source_id": g1["source_id"], "status": "closed"}] and sold_post["goods_sold"])

# 방·숙소 보내기(대표 2026-12-27 "방하고 숙소도 진행하자")
RT = "Nhượng nhà oneroom tầng 4 cách 화곡역 5p đi bộ\n1 tháng 420k phí quản lí 80k. Cọc 5tr ạ"
RA = {"i": 0, "skip": "", "kind": "one", "area": "화곡역", "sido": "서울", "station": "화곡역", "deal": "monthly", "deposit": 5000000, "rent": 420000, "fee": 80000, "floor": 4,
      "q": {"station": "화곡역", "deposit": "Cọc 5tr", "rent": "1 tháng 420k", "fee": "phí quản lí 80k", "floor": "tầng 4"}}
r1 = k.room_fields(RT, RA, today, "", "100000000000001")
check("방 칸: 만원 단위 금액·역·층·제목", (r1["kind"], r1["title"], r1["region"], r1["address"], r1["room"], r1["facebook"]) == (
    "room", "Phòng one-room – 화곡역", "서울", "화곡역", {"roomType": "one", "deal": "monthly", "station": "화곡역", "floor": "4", "deposit": 500, "rent": 42, "fee": 8}, "100000000000001"))
check("단위 없이 적은 방값", [k.room_money(*x) for x in ((1000000, "Cọc 1 triệu", True), (300000, "tháng 300", False), (2000000, "200/38", True), (380000, "200/38", False), (1500000, "cọc 1tr5", True), (425000, "425k", False), (0, "không cọc", True))] == [100, 30, 200, 38, 150, 42.5, 0])
check("'3trăm'은 30만 원(3백만 아님)", [k.room_money(*x) for x in ((300000, "nhà 3trăm", False), (300000, "3 tram", False), (3000000, "nhà 3trăm", False), (5000000, "cọc 5triệu", True))] == [30, 30, None, 500])
check("Facebook 영상 오류 안내는 원문이 아님", k.clean_post_text("Oneroom 신림동\n번역 보기\n죄송합니다. 이 동영상을 재생하는 중 문제가 발생했습니다.\n더 알아보기") == "Oneroom 신림동")
asks = []
_ai_was, k._ai_call = k._ai_call, lambda p, max_tokens=4000: asks.append(max_tokens) or "[]"
k.ask_goods([{"text": RT} for _ in range(9)], "room")
k._ai_call = _ai_was
check("방·물건은 4개씩, 답 길이는 넉넉히(8개씩은 끊겼다)", asks == [8000] * 3)
check("근거에 없는 금액은 비움", [k.room_money(*x) for x in ((400000, "tháng 300", False), (0, "Cọc 100", True), (5000000, "", True), (None, "5tr", True), (True, "1", True))] == [None] * 5)
check("구하는 글·나간 방·지역 없는 글은 안 보냄, 연락처가 없으면 글 화면을 연다", [k.room_fields(RT, {**RA, **x}, today, "", f).get("skip") for x, f in (({"skip": "wanted"}, "1000001"), ({"skip": "gone"}, "1000001"), ({"sido": ""}, "1000001"), ({"area": "신림동"}, "1000001"), ({}, ""))] == ["wanted", "gone", "no_area", "no_area", "no_phone"])
check("전세라는 말이 글에 없으면 월세로", k.room_fields(RT, {**RA, "deal": "jeonse"}, today, "", "1000001")["room"]["deal"] == "monthly")
check("같은 사람이 같은 방을 여러 모임에 올린 글은 한 건, 다른 방은 따로", k.room_fields("Mình " + RT, RA, today, "", "100000000000001")["source_id"] == r1["source_id"] != k.room_fields(RT, {**RA, "kind": "two"}, today, "", "100000000000001")["source_id"])


def room_run(posts, stored, ai):
    out = []

    async def _read(page, url, text): return SEEN
    keep = k._ai_call, k.send_jobs, k.read_post_page
    k._ai_call, k.send_jobs, k.read_post_page = (lambda *a, **kw: ai), (lambda items: (out.extend(items) or {"inserted": len(items)}, [])), _read
    try:
        asyncio.run(k.send_goods(_P2(), _Ctx(), posts, stored, "room"))
    finally:
        k._ai_call, k.send_jobs, k.read_post_page = keep
    return out


RP = {"text": RT, "url": "https://www.facebook.com/groups/1/posts/9", "class": "life", "est": today, "pics": ["https://a.fbcdn.net/9.jpg"]}
out = room_run([dict(RP), {**RP, "class": "job_offer"}, {**RP, "est": "2020-01-01T00:00:00"}], [{}, {}, {}], "말 " + json.dumps([RA], ensure_ascii=False))
check("방 글은 사진·글쓴이 연락처와 함께 보냄", len(out) == 1 and out[0]["kind"] == "room" and out[0]["photos"] == RP["pics"] and out[0]["facebook"] == "100000000000001")
left = {**RP, "text": "ĐÃ NHƯỢNG " + RT}
check("나갔다고 고친 방은 내림", room_run([left], [{"payload": {"text": RT, "room": r1}, "meta": {"sent_at": "x"}}], '[{"i":0,"skip":"gone"}]') == [{"source": "facebook", "source_id": r1["source_id"], "status": "closed"}] and left["room_sold"])
dg = k.daily_groups(1)
check("매일 읽는 순서: 일자리 → 방 → 중고(시작하는 중고 모임은 날마다 바뀜)", dg[:3] == k.JOB_GROUPS and dg[3:9] == [k.ROOM + g for g in k.ROOM_GROUPS] and dg[9] == k.USED + k.GOODS_GROUPS[1] and len(set(dg)) == 3 + 6 + 6)

if fails:
    sys.exit(f"{len(fails)}개 실패: {fails}")
print("모두 통과")
