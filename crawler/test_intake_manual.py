"""대표 제공 글 1건 → 받는 곳(crawler/intake_manual.py) 시험. 네트워크·열쇠 없음 — 받는 곳 답은 가짜로 넣는다."""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import crawl_facebook as fb  # noqa: E402
import ingest_gateway as g  # noqa: E402
import intake_manual as m  # noqa: E402

SAMPLE = json.loads((Path(__file__).resolve().parent / "fixtures/intake_manual_sample.json").read_text("utf-8"))


def event(inputs: dict) -> str:
    fd, path = tempfile.mkstemp(suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"inputs": inputs}, f, ensure_ascii=False)
    return path


def run():
    inp = SAMPLE["inputs"]
    # 1) 기준 사례: 수집기 변환(parse_post → to_db_payload) 그대로 + 출처·글 주소·회사 읽기 표시. 받는 곳 시험(api/_intake.test.ts)·격리 E2E가 같은 파일을 쓴다.
    job = m.build_job(inp["text"], inp["link"], inp["images"], inp["source"])
    assert job["posted_at"] == fb.TODAY, job["posted_at"]
    assert {**job, "posted_at": "TODAY"} == SAMPLE["job"], json.dumps(job, ensure_ascii=False)
    collector = fb.to_db_payload(fb.parse_post({"text": inp["text"], "images": [], "location": ""}))
    assert set(job) == set(collector) | {"source", "source_url", "_company_from_text"}, "수집기가 넘기는 칸 + 출처·글 주소·회사 읽기 표시뿐"
    assert job["source"] == m.DEFAULT_SOURCE == "대표 제공(원문 Facebook 등)" and job["_company_from_text"] is True and job["origin"] == "crawler"
    assert job["description"] == fb.FACEBOOK_DESCRIPTION_PREFIX + inp["text"] and job["source_text"] == inp["text"], "원문 글자 그대로"
    assert m.build_job(inp["text"], "", "", "")["source"] == m.DEFAULT_SOURCE and "source_url" not in m.build_job(inp["text"]), "출처 비면 기본값 · 글 주소 없으면 칸 없음"
    # 원문 게시일(대표 2026-12-18): 원문에서 확인한 날짜만 보내고, 없으면 칸 없음(중복 판정은 들어온 차례), 상대시간은 입력 오류
    assert m.build_job(inp["text"], posted="2026-12-15")["source_posted_on"] == "2026-12-15" and "source_posted_on" not in job
    for bad in ("3 ngày trước", "15/12/2026"):
        try:
            m.build_job(inp["text"], posted=bad)
            raise AssertionError(bad)
        except m.BadInput as exc:
            assert str(exc) == "posted_on_not_date"

    # 2) 받는 곳 판정: 기본 출처는 Facebook 경로이고 받는 곳이 받는다(한국 수집원만 거절)
    assert g.channel_for(m.DEFAULT_SOURCE) == "crawler_facebook" and g.uses_intake(m.DEFAULT_SOURCE) and not g.uses_intake("korea_facebook")

    # 3) 글 주소: 글 번호가 읽히면 수집기와 같은 모양(같은 글 = 같은 공고), 아니면 추적 값만 뗀다. 주소 모양이 아니면 보내지 않는다
    same = "https://www.facebook.com/123456789012345"
    assert m.source_url("https://www.facebook.com/groups/abc/posts/123456789012345/?__cft__[0]=x&__tn__=y") == same == fb.facebook_source_url("id:123456789012345")
    assert m.source_url("https://m.facebook.com/groups/abc/permalink/123456789012345/?ref=share") == same
    assert m.source_url("https://www.facebook.com/permalink.php?story_fbid=123456789012345&id=1000&__cft__[0]=x") == same
    assert m.source_url("https://www.facebook.com/share/p/1AbCdEf/?mibextid=x#top") == "https://www.facebook.com/share/p/1AbCdEf/"
    assert m.source_url("https://www.facebook.com/tuyendung/posts/pfbid02AbC?__cft__[0]=x") == "https://www.facebook.com/tuyendung/posts/pfbid02AbC"
    assert m.source_url("https://notfacebook.com/posts/123456789012345?x=1#f") == "https://notfacebook.com/posts/123456789012345?x=1", "다른 사이트는 조각만 뗀다"
    assert m.source_url("  ") is None
    for bad in ("facebook.com/posts/1", "javascript:alert(1)", "글 주소"):
        try:
            m.source_url(bad)
            raise AssertionError(bad)
        except m.BadInput as exc:
            assert str(exc) == "link_not_url"

    # 4) 사진 주소: 여러 개(줄바꿈·공백·쉼표), 주소 모양만
    pics = m.image_urls("https://scontent.fhan1-1.fna.fbcdn.net/v/a.jpg?x=1\nhttps://scontent.fhan1-1.fna.fbcdn.net/v/b.jpg, https://x.fbcdn.net/c.png")
    assert len(pics) == 3 and m.image_urls("") == []
    with_pics = m.build_job(inp["text"], inp["link"], "\n".join(pics))
    assert with_pics["images"] == pics and with_pics["image_url"] == pics[0], "수집기와 같은 사진 칸"
    try:
        m.image_urls("capture.png")
        raise AssertionError("주소가 아닌 사진 입력")
    except m.BadInput as exc:
        assert str(exc) == "image_not_url"

    # 5) 보내는 묶음·답 그대로·기록에 입력이 새지 않음
    phone, secret_link = "0912345679", "https://www.facebook.com/groups/vieclambacninh/posts/123456789012345/?__cft__[0]=AZtracking"
    os.environ.pop("GITHUB_STEP_SUMMARY", None)
    sent, lines = [], []
    answer = {"status": "registered", "job_ids": [7001, 7002], "held_branches": 0, "published": [7001], "unpublished": [{"job_id": 7002, "reason": "no_pin"}],
              "received_at": "2026-12-12T01:02:03.000Z", "done_at": "2026-12-12T01:02:45.500Z", "debug": inp["text"]}
    code = m.main(event({**inp, "link": secret_link}), post=lambda body: (sent.append(body), (200, answer))[1], out=lines.append)
    assert code == 0 and len(sent) == 1 and "dry_run" not in sent[0] and sent[0]["read_at"], sent
    assert sent[0]["job"] == {**SAMPLE["job"], "posted_at": fb.TODAY}, "받는 곳에 간 묶음 = 기준 사례"
    text = "\n".join(lines)
    assert '"job_ids": [7001, 7002]' in text and '"reason": "no_pin"' in text and "2026-12-12T01:02:45.500Z" in text and "HTTP 200" in text, text
    for leak in (phone, "MANUALRUNID", "KCN", "Đóng gói", "facebook.com", "123456789012345", "AZtracking", "debug"):
        assert leak not in text, f"기록에 입력이 샘: {leak}"
    assert "본문 " in text and "글 주소 있음" in text and "전화 있음" in text and "(crawler_facebook)" in text, text

    # 답 글자에 번호·주소가 섞여 와도 가린다(받는 곳은 사유 종류만 답하지만 한 번 더)
    lines.clear()
    code = m.main(event(inp), post=lambda body: (409, {"error": "source_not_switched", "reason": f"x {phone} https://www.facebook.com/1 y", "received_at": "2026-12-12T01:02:03.000Z"}), out=lines.append)
    text = "\n".join(lines)
    assert code == 1 and "HTTP 409" in text and "source_not_switched" in text and phone not in text and "facebook.com" not in text and "(숫자 가림)" in text and "(주소 가림)" in text, text

    # 저장 없는 시험 실행: dry_run 표시가 받는 곳 요청에 실린다
    sent.clear(); lines.clear()
    code = m.main(event({**inp, "dry_run": "true"}), post=lambda body: (sent.append(body), (200, {"status": "dry_run", "kind": "register", "reason": "", "branches": 2, "unfound": 0, "ms": 4100}))[1], out=lines.append)
    assert code == 0 and sent[0]["dry_run"] is True and "저장 없는 시험 실행" in "\n".join(lines) and '"branches": 2' in "\n".join(lines)

    # 연결 실패(0)·받는 곳 오류는 성공이 아니다
    lines.clear()
    assert m.main(event(inp), post=lambda body: (0, {}), out=lines.append) == 1 and "연결 실패" in "\n".join(lines)

    # 6) 입력 오류·열쇠 없음은 보내지 않는다. 오류 글자에 입력이 섞이지 않는다
    for bad, why in (({**inp, "text": "  "}, "text_empty"), ({**inp, "link": "not a link"}, "link_not_url"), ({**inp, "images": "x.png"}, "image_not_url")):
        lines.clear()
        calls = []
        assert m.main(event(bad), post=lambda body: (calls.append(body), (200, {}))[1], out=lines.append) == 2 and not calls and why in lines[0], lines
        assert phone not in "\n".join(lines) and "not a link" not in "\n".join(lines)
    # 6-1) 글이 비어도 사진이 있으면 보낸다(받는 곳이 사진 글자를 원문으로 읽음, 대표 2026-12-23). 사진도 없으면 위처럼 거절.
    calls = []
    assert m.main(event({**inp, "text": "  ", "images": "https://x.fbcdn.net/a.jpg"}), post=lambda body: (calls.append(body), (200, {}))[1], out=lines.append) != 2 and len(calls) == 1
    only = calls[0]["job"]
    assert only["images"] == ["https://x.fbcdn.net/a.jpg"] and not only["source_text"] and only["description"].strip() == "[source:facebook]", only
    for bad in ("data:image/jpeg;base64,/9j/AAAA", ["javascript:alert(1)"], ["data:text/html;base64,AAAA"]):  # 실행 입력(글자)으로는 주소만, 목록도 사진 모양만
        try:
            m.build_job("", images=bad)
            raise AssertionError(bad)
        except m.BadInput as exc:
            assert str(exc) == "image_not_url"
    key = os.environ.pop("INTAKE_RECEIVE_KEY", None)
    try:
        lines.clear()
        assert m.main(event(inp), out=lines.append) == 2 and "열쇠 없음" in lines[0], lines
    finally:
        if key is not None:
            os.environ["INTAKE_RECEIVE_KEY"] = key

    # 7) 요약 파일에도 같은 줄만
    summary = tempfile.mkstemp(suffix=".md")[1]
    os.environ["GITHUB_STEP_SUMMARY"] = summary
    try:
        m.main(event(inp), post=lambda body: (200, answer), out=lambda _line: None)
        body = Path(summary).read_text("utf-8")
        assert "7001" in body and phone not in body and "MANUALRUNID" not in body and "facebook.com" not in body, body
    finally:
        os.environ.pop("GITHUB_STEP_SUMMARY", None)
    # 8) 보관 원문 다시 판정(저장 없음, 대표 2026-12-17): 수집원·공고 번호만 보내 대상 목록을 받고, 같은 원문(지문)은 한 번만 판정한다.
    #    등록 가능(판정)과 실제 공개(저장된 공고)를 따로, 실제 AI·지도 호출 수를 원문별·합계로. 숫자·주소는 가린다. 본문 칸은 쓰지 않는다.
    n1, n2, n3 = "a" * 64, "b" * 64, "c" * 64
    sent_bodies: list = []
    one = {"status": "dry_run", "kind": "register", "ms": 1200, "calls": {"anthropic": 4, "google": 1, "vietmap": 0, "goong": 0, "other": 3},
           "before": [{"id": 7806, "title": "Tuyển NV", "company": "AN café", "location": "Võ Cường, Ngô Sĩ Liên", "occupation_code": "51312", "public": True, "pin": "exact"}],
           "after": [{"title": "Nhân viên pha chế", "company": "AN café", "location": "Võ Cường, Bắc Ninh", "occupation_code": "51312", "pin": True},
                     {"title": "Nhân viên pha chế", "company": "AN café", "location": "Ngô Sĩ Liên 0912345678", "occupation_code": None, "pin": False}],
           "unfound": ["https://x.example/1"]}
    lone = {"status": "dry_run", "kind": "rejected", "reason": "not_found", "before": [], "calls": {"anthropic": 3, "google": 1, "vietmap": 1, "goong": 1},
            "check": {"stage": "judge", "exclusion": "address_not_found", "codes": ["google:no_core_name"], "company": "CÔNG TY JMT",
                      "addresses": ["KCN Quế Võ 2, Bắc Ninh"], "workplace": "", "candidates": ["Công ty TNHH JMT VN | Lô VI-4.1, KCN | 21.13039,106.22188"],
                      "google_place": {"name": "OK Mokchang", "address": "12 Đường X, Hà Nội", "lat": 21.0285, "lng": 105.8542},
                      "occupation": {"code": "33220", "evidence": "Nhân viên kinh doanh 0912345678", "roles": [{"code": "33220", "role": "NVKD thị trường"}]}}}

    def fake(body):
        sent_bodies.append(body)
        if "replay_list" in body:
            return 200, {"sources": [{"name": n1, "text_sha256": "t1", "job_ids": [7806, 7807]}, {"name": n2, "text_sha256": "t1", "job_ids": []},
                                     {"name": n3, "text_sha256": "t3", "job_ids": []}, {"name": "../x", "text_sha256": "t9"}]}
        return 200, (one if body["replay_name"] == n1 else lone)

    lines = []
    rc = m.main(event({"text": "", "replay_source": "facebook", "replay_job_ids": "7806, 7807 7806"}), post=fake, out=lines.append)
    assert rc == 0, lines
    assert sent_bodies == [{"dry_run": True, "replay_list": {"source": "facebook", "job_ids": [7806, 7807]}},
                           {"dry_run": True, "replay_name": n1}, {"dry_run": True, "replay_name": n3}], sent_bodies
    text = "\n".join(lines)
    assert "대상 원문: 2건" in text and "없음(미등록 원문)" in text, text
    assert "수정 전(실제, 저장된 공고): 1건 · 실제 공개 1건" in text and "수정 뒤(판정, 저장·공개 안 함): 등록 가능" in text and "지점 2곳 (핀 근거 있음 1, 직업코드 있음 1)" in text, text
    assert "제외 · 사유 not_found" in text, text
    assert "판정 근거: 단계 judge · 제외 address_not_found · 코드 [\"google:no_core_name\"] · 읽은 회사 \"CÔNG TY JMT\"" in text and "21.13039" not in text, text
    assert "실제 호출 합계: AI 7 · Google 2 · VietMap 1 · Goong 1" in text and "등록 가능 지점 2곳 (판정일 뿐 공개 아님)" in text and "실제 공개(지금 저장된 공고): 1건" in text, text
    assert "0912345678" not in text and "x.example" not in text, text
    # 원인 확인용(대표 2026-12-21 #1681 3단계): 따르지 않은 Google 장소(좌표는 숫자 그대로)·AI 직업분류 답(전화번호 모양은 가림)
    assert '원래 성 밖이라 따르지 않은 Google 장소: {"name": "OK Mokchang", "address": "12 Đường X, Hà Nội", "lat": 21.0285, "lng": 105.8542}' in text, text
    assert 'AI 직업분류 답: {"code": "33220", "evidence": "Nhân viên kinh doanh (숫자 가림)", "roles": [{"code": "33220", "role": "NVKD thị trường"}]}' in text, text
    # 좌표 없는 장소(채택됐거나 다른 이유의 판정 기록)는 '따르지 않은'이라고 적지 않는다
    kept = {**lone, "kind": "register", "check": {**lone["check"], "google_place": {"name": "Foxconn", "address": "Lô B KCN Quế Võ"}}}
    rows = "\n".join(m.replay_lines(1, {"name": n1, "job_ids": []}, 200, kept)[0])
    assert '판정 기록의 Google 장소: {"name": "Foxconn"' in rows and "따르지 않은 Google 장소" not in rows, rows
    # 판정 불일치(대표 2026-12-21): 저장된 공고와 이번 판정의 직업코드를 한 줄로
    flip = {"kind": "review", "reason": "occupation_inconsistent", "occupation_mismatch": {"before": ["52490"], "after": ["33220"]}, "before": [], "calls": {}}
    rows = "\n".join(m.replay_lines(1, {"name": n1, "job_ids": []}, 200, flip)[0])
    assert "검토 보류 · 사유 occupation_inconsistent" in rows and '직업분류 판정 불일치: 저장된 공고 ["52490"] → 이번 판정 ["33220"]' in rows, rows
    # 불일치로 멈춰도 지점별 위치 결과는 보이고, 등록 가능 지점으로 세지 않는다(대표 2026-12-23)
    lines, row = m.replay_lines(1, {"name": n1, "job_ids": []}, 200, {**flip, "after": [{"location": "KCN A", "pin": True}], "workplaces": {"confirmed": 1, "delivered": 1, "statuses": {"match": 1}}, "deferred": ["not_found · KCN B"]})
    rows = "\n".join(lines)
    assert 'location "KCN A"' in rows and "not_found · KCN B" in rows and "처음 확정 1" in rows and row["branches"] == 0, rows
    # 단계별 결과(대표 2026-12-22 #1681 2단계): 기존 공고 → 연락처 → 지점별 기존 공고 → 공개 판정(운영에서는 부르지 않음) — 사유 코드·공고 번호만
    staged = {"kind": "register", "before": [], "after": [{}, {}], "calls": {}, "gates": {"existing": {"status": "new"}, "contact": {"ok": True, "reason": "ok"},
              "branches": [{"workplace": "w1", "existing": {"status": "existing", "job_id": 7806}}, {"workplace": "w2", "existing": {"status": "new"}}],
              "publish": {"status": "not_run", "reason": "write_path_isolated_only"}}}
    rows = "\n".join(m.replay_lines(1, {"name": n1, "job_ids": []}, 200, staged)[0])
    assert '단계: 기존 공고 new → 연락처 ok → 지점별 기존 공고 [["w1", "existing", 7806], ["w2", "new", null]] → 공개 판정 not_run(write_path_isolated_only)' in rows, rows
    quiet = {"kind": "review", "reason": "no_contact", "before": [], "gates": {"existing": {"status": "existing", "job_id": 7806}, "contact": {"ok": False, "reason": "no_contact"}, "publish": {"status": "not_run", "reason": "write_path_isolated_only"}}}
    part, row = m.replay_lines(1, {"name": n1, "job_ids": []}, 200, quiet)
    assert "단계: 기존 공고 existing(#7806) → 연락처 no_contact → 공개 판정 not_run" in "\n".join(part) and row["contact"] == "no_contact" and row["existing"] == "existing", (part, row)
    for bad in ({"replay_job_ids": "abc"}, {"replay_job_ids": ",".join(str(i) for i in range(1, 30))}, {"replay_source": "Face Book"}, {"replay_source": "facebook:0"}, {"replay_source": "facebook:12"}):
        lines = []
        assert m.main(event({"text": "", **bad}), post=lambda body: (500, {}), out=lines.append) == 2 and "입력 오류" in lines[0], (bad, lines)
    # 고른 원문만(대표 2026-12-21 #1681): 'chotot@2-3' = 2·3번째 원문만, 한도가 안 풀렸으면 나머지는 부르지 않는다
    for bad in ("chotot@0", "chotot@21", "chotot@5-3", "chotot@a", "chotot@"):
        lines = []
        assert m.main(event({"text": "", "replay_source": bad}), post=lambda body: (500, {}), out=lines.append) == 2 and "입력 오류" in lines[0], (bad, lines)
    assert m.replay_picks("chotot:1@3,5,7-9") == ("chotot:1", {3, 5, 7, 8, 9})
    names = ["%064x" % i for i in range(1, 6)]
    asked = []

    def pick_fake(body):
        asked.append(body)
        if "replay_list" in body:
            return 200, {"sources": [{"name": n, "text_sha256": n, "job_ids": []} for n in names]}
        quota = body["replay_name"] == names[2]
        return 200, {"kind": "held" if quota else "rejected", "reason": "google_quota" if quota else "not_found", "before": [], "calls": {"google": 1}}

    lines = []
    m.main(event({"text": "", "replay_source": "chotot@2-5"}), post=pick_fake, out=lines.append)
    text = "\n".join(lines)
    assert asked[0] == {"dry_run": True, "replay_list": {"source": "chotot"}}, asked
    assert [b.get("replay_name") for b in asked[1:]] == [names[1], names[2]], asked
    assert "고른 원문 4건 [2, 3, 4, 5]" in text and "### 원문 2 " in text and "### 원문 1 " not in text, text
    assert "지도 한도 아직 안 풀림: 원문 3이 google_quota — 나머지 2건 [4, 5]은 부르지 않음" in text and "Google 2" in text, text
    # 보관 원문 등록(대표 2026-12-23): link 'archive:chotot@2' = 다시 판정 실행 기록의 '원문 2' 하나만 등록
    asked.clear()

    def reg_fake(body):
        if "register_name" in body:
            asked.append(body)
            return 200, {"status": "registered", "job_ids": [8001], "published": [8001]}
        return pick_fake(body)

    lines = []
    assert m.main(event({"text": "", "link": "archive:chotot@2"}), post=reg_fake, out=lines.append) == 0, lines
    assert [b.get("register_name") for b in asked] == [None, names[1]] and '"published": [8001]' in "\n".join(lines), (asked, lines)
    asked.clear()
    assert m.main(event({"text": "", "link": "archive:chotot@2", "dry_run": "true"}), post=reg_fake, out=lines.append) == 0
    assert not any("register_name" in b for b in asked), "시험 실행은 등록하지 않는다"
    for bad in ({"link": "archive:chotot"}, {"link": "archive:chotot@1-2"}, {"link": "archive:chotot@9"}, {"link": "archive:chotot@1", "text": "글"}):
        lines, before = [], sum("register_name" in b for b in asked)
        assert m.main(event({"text": "", **bad}), post=reg_fake, out=lines.append) == 2 and "입력 오류" in lines[0], (bad, lines)
        assert sum("register_name" in b for b in asked) == before, bad
    lines = []
    assert m.replay_source("facebook:2") == "facebook:2", "둘째 묶음(21~40번째) 입력"
    assert m.main(event({"text": "", "replay_source": "facebook"}), post=lambda body: (503, {"error": "intake_unavailable"}), out=lines.append) == 1, lines

    print("intake_manual: 수집기와 같은 묶음·전환 스위치·글 주소·사진 주소·답 그대로·기록에 입력 없음·입력 오류 — 통과")


if __name__ == "__main__":
    run()
