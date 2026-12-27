"""가짜 그룹 화면에서 실제 브라우저 판독 → 기존 접수 요청까지. 외부 요청 없음."""
import argparse
import base64
import contextlib
import io
import json
import os
import tempfile
import sys
from pathlib import Path
import crawl_zalo
from crawl_zalo import invite_url, jobs, read_group, sync_playwright, intake_send


def sample_requests():
    url = "https://zalo.me/g/example"
    assert invite_url(url) == url
    for invalid in ["https://zalo.me.example/g/test", url + "?next=other", url + "/../other"]:
        try:
            invite_url(invalid)
            raise AssertionError("invalid invite")
        except argparse.ArgumentTypeError:
            pass
    messages = "".join(f"""<div class="chat-item" data-message-id="{i}">
      <div class="quote"><div class="text-message">IN QUOTE</div></div>
      <div class="text-message">Tuyển công nhân lắp ráp tại nhà máy ABC, Bắc Ninh, lương 10 triệu. Ca {i}</div>
      <div class="image-message"><img src="https://photo.zadn.vn/{i}.jpg"></div>
    </div>""" for i in range(20))
    messages = '<div class="chat-date"><span>Thứ 5, 17/12/2026</span></div>' + messages  # 날짜는 글 줄이 아니라 글 사이 구분 줄에 있다
    html = f"""<div id="header-title">Test</div><div id="messageView">{messages}
      <div class="chat-item" id="other"><div class="text-message">Xin chào</div></div>
      <div class="chat-item" id="short"><div class="text-message">Tuyển công nhân…</div></div>
      </div>"""
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        page = browser.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
                   if route.request.resource_type == "document" else route.abort())
        page.goto("https://chat.zalo.me/")
        try:
            read_group(page, "Other")
            raise AssertionError("wrong group")
        except ValueError:
            pass
        rows = read_group(page, "Test")
        page.set_content(f'<main id="chatViewContainer"><div-b18 class="header-title">'
                         f'⚡Test&nbsp;Group</div-b18><div id="messageView">{messages}</div></main>')
        assert len(read_group(page, "⚡Test Group")) == 20
        try:
            read_group(page, "⚡Test Group 2")
            raise AssertionError("similar group")
        except ValueError as exc:
            assert str(exc) == "group_or_layout_mismatch"
        browser.close()
    batch = list(jobs(rows + [rows[0]], "Test"))
    assert len(batch) == len({j["source_id"] for j in batch}) == len({j["source_url"] for j in batch}) == 20
    assert len(list(jobs(rows + [dict(rows[0], id="extra")], "Test"))) == 20
    # 글 번호를 못 찾은 글도 말없이 버리지 않는다 — 글자로 갈라 같은 글은 늘 같은 번호(2026-12-23 실행 51287914942에서 글자 있는 글 15개가 모두 빠짐)
    bare = [next(jobs([dict(rows[0], id="")], "Test"))["source_id"] for _ in range(2)]
    assert bare[0] == bare[1] and not list(jobs([dict(rows[0], id="")], "Test", set(bare)))
    sent = []
    for job in batch:
        assert job["source"] == "zalo" and job["source_url"].startswith("https://chat.zalo.me/?zg=")
        assert job["source_url"].endswith(job["source_id"][:16]) and "#" not in job["source_url"]
        assert job["description"].startswith("[source:zalo] ") and not job["company"]
        assert "IN QUOTE" not in job["source_text"] and job["source_posted_on"] == "2026-12-17"
        assert len(job["images"]) == 1
        intake_send.ask(job, dry_run=True, post=lambda body: sent.append(body))
    assert all(b["dry_run"] and b["job"]["_company_from_text"] for b in sent)
    return sent


def test_group():
    assert len(sample_requests()) == 20


def sidebar_flow():
    """로그인 판정 → 왼쪽 목록에서 채용 그룹 찾기 → 이름이 같은 조각만 열기 → 본 글은 다시 안 보냄(가짜 화면)."""
    msg = '<div class="chat-item" data-message-id="m1"><div class="text-message">Tuyển công nhân lắp ráp tại nhà máy ABC, Bắc Ninh, lương 10 triệu.</div></div>'
    html = f"""<input placeholder="Tìm kiếm">
      <div style="position:absolute;left:0;top:100px;width:400px">
        <div onclick="show('JOB VIỆC LÀM LƯƠNG CAO')"><div class="name"><img alt=""><span>JOB VIỆC LÀM LƯƠNG CAO</span></div><div>Long Nhật: TUYỂN DỤNG NHIỀU</div></div>
        <div onclick="show('⚡JOB CÁC CTY TRUNG')"><div class="name">⚡JOB CÁC CTY TRUNG</div><div>Long Nhật: KCN KIM BẢNG</div></div>
        <div onclick="show('⚡SHARE CV MIỀN BẮC')"><div class="name">⚡SHARE CV MIỀN BẮC</div></div>
        <div><span>Gia đình</span></div><div><span>Tuyển gấp việc làm</span></div>
        <div onclick="show('x')"><span>JOB mới: tuyển 5 bạn nữ</span></div>
      </div>
      <div style="position:absolute;left:600px;top:0"><div id="header-title"></div><div id="messageView"></div></div>
      <script>function show(t){{document.getElementById('header-title').innerText=t;
        document.getElementById('messageView').innerHTML=t==='x'?'':`{msg}`}}</script>"""
    state = tempfile.mkdtemp()
    os.environ["ZALO_STATE_DIR"] = state
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        page = browser.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
                   if route.request.resource_type == "document" else route.abort())
        page.goto("https://chat.zalo.me/")
        assert crawl_zalo.logged_in(page)
        names = crawl_zalo.group_names(page)
        assert names == ["JOB VIỆC LÀM LƯƠNG CAO", "⚡JOB CÁC CTY TRUNG", "⚡SHARE CV MIỀN BẮC", "JOB mới: tuyển 5 bạn nữ"], names  # 일반 대화 제외
        assert all(crawl_zalo.job_room(n) for n in ["⚡SHARE CV MIỀN BẮC", "⚡JOB KHỐI VP MIỀN BẮC", "⚡JOB TIẾNG HOA", "SHARE CV MIỀN NAM"])
        assert not any(crawl_zalo.job_room(n) for n in ["Gia đình", "Tuyển gấp việc làm", "Game Center", "사출/조립 잘로 방"])
        assert not crawl_zalo.open_group(page, "Không có")
        got, opened = crawl_zalo.collect(page, names, 5)
        assert opened == 3 and len(got) == 3  # JOB 방 2곳·SHARE CV 방에서 1건씩(방 이름이 글 식별에 들어감), 미리 보기 조각은 읽지 않음
        crawl_zalo.save_seen({j["source_id"] for j in got})
        again, _ = crawl_zalo.collect(page, names, 5)
        assert again == []  # 본 글은 다시 보내지 않음
        page.set_content('<div class="qr"><img alt="QR"></div>')
        assert not crawl_zalo.logged_in(page)
        browser.close()
    assert crawl_zalo.profile_dir() == crawl_zalo.Path(state) / "profile"
    assert open(os.path.join(state, "seen.json")).read().count(got[0]["source_id"]) == 1


def photo_only():
    """본문 없이 사진만 있는 글(대표 2026-12-23): 주소 없는(blob) 포스터를 화면에서 떠서 받는 곳 요청까지 — 묶음 모양은 받는 곳 시험(api/_intake.test.ts)과 같은 기준 파일."""
    html = """<input placeholder="Tìm kiếm">
      <div style="position:absolute;left:0;top:100px;width:400px"><div onclick="show()"><div class="name">⚡JOB Test</div></div></div>
      <div style="position:absolute;left:600px;top:0"><div id="header-title"></div><div id="messageView" style="height:600px;overflow:auto"></div></div>
      <script>
      let icon
      const shot = (w, h) => new Promise(r => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')
        g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#c00'; g.fillRect(0, 0, w / 2, h / 2); c.toBlob(b => r(URL.createObjectURL(b))) })
      async function show() {
        const row = (id, src) => `<div class="chat-item" style="min-height:900px"><div id="uid_9999999999999"></div><div id="bb_msg_id_${id}">
          <div class="image-box__preview-thumb"><img src="${icon}" width="300"></div><div class="img-center-box bg-color" data-src="${src}" style="height:300px"></div></div></div>`
        const poster = await shot(936, 1800); icon = await shot(40, 40)
        document.getElementById('messageView').innerHTML = '<div><span>22/12/2026</span></div>' + row('1766400000001', poster) + row('1766400000002', icon) + '<div class="chat-item" style="min-height:900px">x</div>'
        // 실제 화면처럼 포스터 칸이 보일 때에야 그림이 생긴다
        const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && !e.target.firstChild) e.target.innerHTML = `<img class="fit_contain zimg-el" src="${e.target.dataset.src}">` }))
        document.getElementById('messageView').scrollTop = 1e6
        document.querySelectorAll('.img-center-box').forEach(b => io.observe(b))
        document.getElementById('header-title').innerText = '⚡JOB Test'
      }</script>"""
    os.environ["ZALO_STATE_DIR"] = tempfile.mkdtemp()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        page = browser.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
                   if route.request.resource_type == "document" else route.continue_() if route.request.url.startswith("blob:") else route.abort())
        page.goto("https://chat.zalo.me/")
        got, opened = crawl_zalo.collect(page, ["⚡JOB Test"], 5)
        assert opened == 1 and len(got) == 1, (opened, len(got))  # 아이콘만 있는 글·빈 줄은 보내지 않음
        job = got[0]
        data = base64.b64decode(job["images"][0].split(",", 1)[1])
        size = page.evaluate("async s => { const i = new Image(); i.src = s; await i.decode(); return [i.naturalWidth, i.naturalHeight] }", job["images"][0])
        assert data[:3] == b"\xff\xd8\xff" and size == [832, 1600] and len(job["images"][0]) <= crawl_zalo.PHOTO_CHARS, size
        crawl_zalo.save_seen({job["source_id"]})
        assert crawl_zalo.collect(page, ["⚡JOB Test"], 5)[0] == []  # 본 글은 사진도 다시 뜨지 않음
        browser.close()
    want = json.loads((Path(__file__).resolve().parent / "fixtures/zalo_photo_only.json").read_text("utf-8"))["job"]
    same = lambda j: {k: v for k, v in j.items() if k not in ("images", "image_url", "posted_at", "_seen")}
    assert same(job) == same(want), (same(job), same(want))
    sent = []
    intake_send.ask(job, dry_run=True, post=lambda body: sent.append(body))
    assert sent[0]["job"]["images"] == job["images"] and not sent[0]["job"]["source_text"]
    # 글도 사진도 없는 줄은 그대로 거절, 못 뜬 사진만 있는 글은 보내지 않고 본 글로도 세지 않는다
    assert not list(jobs([{"id": "x", "text": "", "day": "", "images": []}], "T"))
    assert not list(jobs([{"id": "x", "text": "", "day": "", "images": ["blob:https://chat.zalo.me/1"]}], "T", (), lambda src: ""))


def test_photo_only():
    photo_only()


def linked_contact():
    """전화번호·이메일이 글 칸 밖 링크 조각인 글(2026-12-23 실행 51384566739 — "Zalo:"에서 끊겨 4건 연락처 없음). 가짜 번호."""
    body = "Tuyển công nhân lắp ráp tại nhà máy ABC, Bắc Ninh, lương 10 triệu"
    row = lambda i, inner: f'<div class="chat-item" data-message-id="{i}"><div class="chat-message">{inner}</div></div>'
    html = '<div id="header-title">T</div><div id="messageView">' + "".join([
        row(1, f'<div><span class="text">{body}<br>Zalo: </span><a class="phone">0912 345 678</a><span class="text"> (Ms A)</span></div>'),
        row(2, f'<div><span class="text">{body}<br>Gửi CV qua email </span><a href="mailto:x">hr@example.com</a></div>'),
        row(3, f'<div><span class="text">{body}, Zalo: <a>0912345679</a></span></div><div class="name"><a href="#">Người gửi</a></div>'),
        row(4, f'<div class="quote"><a>0999999999</a></div><div><span class="text">{body}<br>Zalo:</span></div><p class="odd"><b>0912345670</b></p>'),
    ]) + "</div>"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        page = browser.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
                   if route.request.resource_type == "document" else route.abort())
        page.goto("https://chat.zalo.me/")
        rows = read_group(page, "T")
        browser.close()
    assert rows[0]["text"] == f"{body}\nZalo: 0912 345 678 (Ms A)", rows[0]["text"]
    assert rows[1]["text"].endswith("email hr@example.com")
    assert rows[2]["text"] == f"{body}, Zalo: 0912345679" and not rows[2]["linked"]  # 글 칸 안 링크는 한 번만, 보낸 사람 이름은 글이 아니다
    assert "0999999999" not in rows[3]["text"] and rows[3]["cut"] and "0912" not in json.dumps(rows[3]["cut"])  # 인용 글 제외, 진단에는 번호 없음
    got = {j["source_id"]: j for j in jobs(rows, "T")}
    assert [j["employer_phone"] for j in got.values()] == ["", "0912345679", "", "0912345678"]
    # 연락처가 빠진 채 보냈던 글(예전 본 글 표시)은 한 번만 다시 보내고, 원본 식별자는 그대로다
    again = list(jobs(rows, "T", set(got)))
    assert len(again) == 2 and all(j["source_id"] in got for j in again)
    assert not list(jobs(rows, "T", {j["_seen"] for j in got.values()}))
    sent = []
    intake_send.ask(again[0], dry_run=True, post=lambda b: sent.append(b))
    assert "_seen" not in sent[0]["job"]


def test_linked_contact():
    linked_contact()


def posted_days():
    """게시일 = 바로 앞 날짜 구분 줄. 글 안의 날짜·모르는 표시·구분 줄이 화면에 없는 글은 날짜를 지어내지 않는다."""
    from datetime import date
    row = lambda i, text: f'<div class="chat-item" data-message-id="{i}"><div class="chat-message"><div class="text-message">{text}</div><span>08:53</span></div></div>'
    html = ('<div id="header-title">T</div><div id="messageView">' + row(1, "a") + "<div><span>24/12/2026</span></div>" + row(2, "20/12/2026") + row(3, "c")
            + "<div><span>08:01 Hôm qua</span></div>" + row(4, "d") + "<div><span>Hôm nay</span></div>" + row(5, "e") + "</div>")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        page = browser.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html))
        page.goto("https://chat.zalo.me/")
        labels = [r["day"] for r in read_group(page, "T")]
        browser.close()
    assert labels == ["", "24/12/2026", "24/12/2026", "Hôm qua", "Hôm nay"], labels
    at = date(2027, 1, 2)
    want = {"Hôm nay": "2027-01-02", "Yesterday": "2027-01-01", "24/12/2026": "2026-12-24", "31/12": "2026-12-31", "Thứ 5, 17/12/2026": "2026-12-17",
            "03/01/2027": "", "31/02/2026": "", "": "", "tuần trước": ""}
    assert {k: crawl_zalo.posted_day(k, at) for k in want} == want


def test_posted_days():
    posted_days()


def sender_kinds():
    got = crawl_zalo.sender_kinds(["Nguyễn Thị Hoa", "nguyễn thị  hoa", "Trường Giang", "HR Luxshare", "Cty Goertek Vina", "Luxshare Linh", "王小明", "Quỳnh Như"])
    assert got == {"보낸 사람": 7, "회사 낱말": 1, "채용·인력 낱말만": 1, "베트남 이름이 아닌 낱말": 1, "한자만": 1, "사람 이름뿐": 3}, got


def test_sender_kinds():
    sender_kinds()


def probe_shape():
    """확인(probe)의 구조 기록: 같은 사람의 글·사진은 같은 기호, 다른 사람은 다른 기호. 이름·번호·글은 찍지 않는다."""
    row = lambda uid, msg, inner: f'<div class="chat-item"><div id="uid_{uid}"></div><div id="bb_msg_id_{msg}">{inner}</div></div>'
    html = '<div id="messageView">' + "".join([
        row("5550001112223", "1766400000001", '<div class="message-sender-name">Người A</div><div class="img-center-box">p</div>'),
        row("5550001112223", "1766400000002", '<span class="text">Tuyển công nhân 0912345678</span><span>08:53</span>'),
        row("7770001112223", "1766400000003", '<div class="message-sender-name">Người B</div><span class="text">x</span>')]) + "</div>"
    out = io.StringIO()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        page = browser.new_page()
        page.set_content(html)
        with contextlib.redirect_stdout(out):
            crawl_zalo.shape(page, "T")
        page.set_content(html.replace('class="message-sender-name"', 'class="message-sender-name-content"'))
        assert page.evaluate(crawl_zalo.SENDERS_JS) == ["Người A", "Người B"]  # 메모리에서만 셈
        browser.close()
    lines = out.getvalue().splitlines()
    assert "사진1" in lines[1] and '"#uid_": "A"' in lines[1] and '".message-sender-name": "A"' in lines[1], lines
    assert "글 · 08:53" in lines[2] and '"#uid_": "A"' in lines[2] and '"#uid_": "B"' in lines[3], lines
    assert not any(x in out.getvalue() for x in ("Người", "0912", "555000", "17664", "Tuyển"))


def test_probe_shape():
    probe_shape()


def cookie_forms():
    exported = json.dumps([
        {"domain": ".zalo.me", "name": "zpsid", "value": "A", "path": "/", "secure": True, "httpOnly": True, "sameSite": "no_restriction", "expirationDate": 1893456000},
        {"domain": "chat.zalo.me", "name": "zpw_sek", "value": "B", "path": "/", "secure": True, "httpOnly": True, "sameSite": "lax", "session": True},
        {"domain": ".example.com", "name": "x", "value": "C"}])
    got = crawl_zalo.cookies_from(exported)
    assert [c["name"] for c in got] == ["zpsid", "zpw_sek"]  # zalo.me 쿠키만
    assert got[0]["sameSite"] == "None" and got[0]["expires"] == 1893456000 and "expires" not in got[1] and got[1]["sameSite"] == "Lax"
    plain = crawl_zalo.cookies_from("zpsid=A; zpw_sek=B; bad")
    assert [(c["name"], c["domain"]) for c in plain] == [("zpsid", ".zalo.me"), ("zpw_sek", ".zalo.me")]
    assert crawl_zalo.cookies_from("") == []


def session_reuse():
    """이미 로그인된 세션이면 login이 로그인 화면(id.zalo.me)을 열지 않고 끝난다 — QR·새 로그인 없음."""
    os.environ["ZALO_QR_DIR"] = tempfile.mkdtemp()
    visited = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("ZALO_CHROMIUM") or None)
        ctx = browser.new_context()
        def answer(route):
            if route.request.resource_type != "document":
                return route.abort()
            visited.append(route.request.url)
            route.fulfill(content_type="text/html; charset=utf-8", body='<input placeholder="Tìm kiếm">')
        ctx.route("**/*", answer)
        assert crawl_zalo.login(ctx, 5)
        browser.close()
    assert visited and not any("id.zalo.me" in u for u in visited), visited
    assert os.path.exists(os.path.join(os.environ["ZALO_QR_DIR"], "LOGGED_IN"))


def test_session_reuse():
    session_reuse()


def test_cookie_forms():
    cookie_forms()


def test_sidebar():
    sidebar_flow()


if __name__ == "__main__":
    bodies = sample_requests()
    sidebar_flow()
    photo_only()
    linked_contact()
    cookie_forms()
    session_reuse()
    posted_days()
    sender_kinds()
    probe_shape()
    print(f"Zalo fixture: {len(bodies)} dry-run requests")
    if "--json" in sys.argv:
        print(json.dumps(bodies))
