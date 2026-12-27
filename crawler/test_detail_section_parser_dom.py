"""2026-09-05 사용자 지시로 신설 — GPT 2차 독립검증: job_quality.py의 Python
거울 테스트는 실제 크롤이 쓰는 JS DOM 파서를 전혀 실행하지 않으므로,
findDetailContainer()의 document.body fallback이나 헤딩 부분포함 매칭 같은
JS 전용 실패 경로를 검증하지 못했다. 이 파일은 crawl_topcv.py의
fetch_job_detail()이 실제로 page.evaluate()에 넘기는 JS 문자열을 (수동
재작성 없이) AST로 그대로 읽어와, Playwright Chromium 위에 합성 HTML을
올려 실행한다 — 이 파일의 실행 결과가 실제 크롤 동작과 어긋날 수 없다."""

from __future__ import annotations

import ast
import pathlib

from playwright.sync_api import sync_playwright

CRAWL_TOPCV_PATH = pathlib.Path(__file__).parent / "crawl_topcv.py"

# fetch_job_detail()의 page.evaluate() JS 중, 상세 본문 섹션(Mô tả công việc/
# Yêu cầu công việc/Quyền lợi) 추출 로직만 잘라내는 경계 마커. crawl_topcv.py
# 안에서 실제로 등장하는 고유 문자열이어야 하며, 구조가 바뀌면 아래
# _load_section_parser_snippet()가 AssertionError로 즉시 실패한다(조용히
# 낡은 코드를 테스트하는 것을 막기 위함).
_START_MARKER = "const LOCATION_TARGET"
_END_MARKER = "// 실제 지원 버튼"


def _load_full_detail_js() -> str:
    source = CRAWL_TOPCV_PATH.read_text(encoding="utf-8")
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "evaluate"):
            continue
        if not node.args or not isinstance(node.args[0], ast.Constant) or not isinstance(node.args[0].value, str):
            continue
        candidate = node.args[0].value
        if "findDetailContainer" in candidate:
            return candidate
    raise AssertionError(
        "crawl_topcv.py에서 fetch_job_detail()의 page.evaluate() JS(findDetailContainer 포함)를 "
        "찾지 못함 — 실제 코드 구조가 바뀌어 이 회귀 테스트가 낡은 사본을 검사하게 되는 것을 막기 위해 중단."
    )


def _load_section_parser_snippet() -> str:
    full_js = _load_full_detail_js()
    start = full_js.index(_START_MARKER)
    end = full_js.index(_END_MARKER, start)
    return full_js[start:end]


# 2026-09-06 사용자 지시로 신설(GPT 독립검증 — vieclam24h-blind-final10.zip
# 표본 9: 근무시간이 'Yêu cầu công việc' 섹션에 있었는데 descText가
# 'Mô tả công việc'만 봐서 hours=null로 누락됐다). descText/hoursMatches/
# daysMatches 로직은 섹션 파서 바로 뒤가 아니라, 그 사이에 "실제 지원 버튼"
# 만료 배너 감지 블록(별도 page.evaluate() 인자인 expiredPatterns를 참조 —
# 이 harness엔 넘기지 않으므로 그대로 포함하면 ReferenceError)이 끼어
# 있으므로, 섹션 파서 스니펫([_START_MARKER, _END_MARKER))에 그 무관한
# 블록은 건너뛰고 descText 블록만("const descText"부터 "// 사이트 자체가
# 제공하는 고용주 등록 좌표" 직전까지) 이어붙인다.
_START_MARKER_HOURS_BLOCK = "const descText"
_END_MARKER_HOURS = "// 사이트 자체가 제공하는 고용주 등록 좌표"


def _load_hours_extractor_snippet() -> str:
    full_js = _load_full_detail_js()
    section_snippet = _load_section_parser_snippet()
    hours_start = full_js.index(_START_MARKER_HOURS_BLOCK)
    hours_end = full_js.index(_END_MARKER_HOURS, hours_start)
    return section_snippet + "\n" + full_js[hours_start:hours_end]


_BROWSER_CTX = {}


def _get_browser():
    if "pw" not in _BROWSER_CTX:
        _BROWSER_CTX["pw"] = sync_playwright().start()
        _BROWSER_CTX["browser"] = _BROWSER_CTX["pw"].chromium.launch()
    return _BROWSER_CTX["browser"]


def _close_browser() -> None:
    if "browser" in _BROWSER_CTX:
        _BROWSER_CTX["browser"].close()
        _BROWSER_CTX["pw"].stop()
        _BROWSER_CTX.clear()


def _run_real_section_parser(html: str) -> dict:
    """synthetic HTML을 실제 crawl_topcv.py의 JS 섹션 파서로 실행 — 반환값은
    {"sections": {...}, "containerFound": bool}."""
    snippet = _load_section_parser_snippet()
    harness = "() => {\n" + snippet + "\n  return { sections: sections, containerFound: detailContainer !== null }\n}"
    browser = _get_browser()
    page = browser.new_page()
    try:
        page.set_content(html)
        return page.evaluate(harness)
    finally:
        page.close()


def _run_real_hours_extractor(html: str) -> dict:
    """synthetic HTML을 실제 crawl_topcv.py의 JS 섹션 파서 + 근무시간/근무일
    추출 로직으로 실행 — 반환값은
    {"sections": {...}, "hours": str, "workDays": str}."""
    snippet = _load_hours_extractor_snippet()
    harness = (
        "() => {\n" + snippet
        + "\n  return { sections: sections, hours: detailWorkHoursFreeText, workDays: detailWorkDaysFreeText }\n}"
    )
    browser = _get_browser()
    page = browser.new_page()
    try:
        page.set_content(html)
        return page.evaluate(harness)
    finally:
        page.close()


def assert_true(value, label: str) -> None:
    if not value:
        raise AssertionError(label)


def assert_false(value, label: str) -> None:
    if value:
        raise AssertionError(label)


def assert_equal(actual, expected, label: str) -> None:
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")


# 모든 fixture 공통: 상세 컨테이너는 h1의 부모이고, "Thông tin chung" h2를
# 포함해야 findDetailContainer()가 이 컨테이너를 찾는다(실제 사이트 구조를
# 흉내낸 최소 골격).
def _wrap_container(inner_html: str, *, include_thong_tin_chung: bool = True) -> str:
    trailer = "<h2>Thông tin chung</h2><table><tr><td>Ngày đăng</td></tr></table>" if include_thong_tin_chung else ""
    return f"""
    <html><body>
      <div id="outside-company-intro">
        <p>Công Ty ABC chuyên sản xuất đồ gia dụng, thành lập năm 2005.</p>
        <div>Việc làm tương tự cho bạn</div>
        <a>Từ khóa: việc làm, tuyển dụng, lương cao</a>
      </div>
      <div id="detail-container">
        <h1>Tiêu Đề Công Việc Test</h1>
        {inner_html}
        {trailer}
      </div>
    </body></html>
    """


def test_p_ul_p_mixed_preserves_all_sentences_in_dom_order() -> None:
    """요구 fixture 1: 정상 상세 컨테이너 안에 P + UL + P가 혼합된 경우
    모든 문장이 DOM 순서대로 보존됨(표본 1/4 실제 구조 재현)."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div id="wrapper">
          <p>Sản phẩm: Sơn phủ chuyên dụng.</p>
          <ul><li>Kiểm tra nguyên liệu đầu vào.</li><li>Kiểm tra thành phẩm.</li></ul>
          <p>Làm việc tại KCN Quế Võ 1.</p>
        </div>
        <h2>Yêu cầu công việc</h2>
        <div><p>Tốt nghiệp Trung cấp.</p></div>
        <h2>Quyền lợi</h2>
        <div><p>Lương thỏa thuận.</p></div>
        """
    )
    result = _run_real_section_parser(html)
    desc = result["sections"].get("Mô tả công việc", "")
    assert_true(desc, "P+UL+P: Mô tả công việc section must not be empty")
    lines = desc.split("\n")
    assert_equal(len(lines), 4, f"P+UL+P: must preserve exactly 4 lines (intro + 2 bullets + trailer), got {lines!r}")
    assert_true("Sản phẩm: Sơn phủ chuyên dụng." in lines[0], f"first line must be the intro paragraph, got {lines!r}")
    assert_true(lines[1].startswith("• ") and "Kiểm tra nguyên liệu" in lines[1], f"line 2 must be bullet 1, got {lines!r}")
    assert_true(lines[2].startswith("• ") and "Kiểm tra thành phẩm" in lines[2], f"line 3 must be bullet 2, got {lines!r}")
    assert_true("Làm việc tại KCN Quế Võ 1." in lines[3], f"last line must be the trailing paragraph, got {lines!r}")


def test_div_p_ul_div_mixed_preserves_all_benefit_sentences() -> None:
    """요구 fixture 2: DIV + P + UL + DIV 혼합 구조에서 복리후생 문장이
    전부 보존됨(표본 7 "Chế độ khác:" 실제 구조 재현)."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div><p>desc</p></div>
        <h2>Yêu cầu công việc</h2>
        <div><p>req</p></div>
        <h2>Quyền lợi</h2>
        <div id="wrapper">
          <div>Mức Lương thỏa thuận theo năng lực.</div>
          <p>Công ty hỗ trợ cơm trưa.</p>
          <ul><li>Thưởng Lễ, Tết.</li></ul>
          <div>Chế độ khác:</div>
        </div>
        """
    )
    result = _run_real_section_parser(html)
    benefits = result["sections"].get("Quyền lợi", "")
    assert_true("Mức Lương thỏa thuận theo năng lực." in benefits, f"benefit div 1 must be preserved, got {benefits!r}")
    assert_true("Công ty hỗ trợ cơm trưa." in benefits, f"benefit p must be preserved, got {benefits!r}")
    assert_true("• Thưởng Lễ, Tết." in benefits, f"benefit li must be preserved, got {benefits!r}")
    assert_true("Chế độ khác:" in benefits, f"benefit div 2 (trailing header) must be preserved, got {benefits!r}")
    lines = benefits.split("\n")
    assert_equal(len(lines), 4, f"all 4 benefit pieces must be present exactly once, got {lines!r}")


def test_company_intro_and_similar_jobs_outside_container_never_included() -> None:
    """요구 fixture 3: 상세 컨테이너 밖에 회사 소개와 Việc làm tương tự가
    있어도 출력에 포함되지 않음."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div><p>Nội dung công việc thật.</p></div>
        <h2>Yêu cầu công việc</h2>
        <div><p>Yêu cầu thật.</p></div>
        <h2>Quyền lợi</h2>
        <div><p>Quyền lợi thật.</p></div>
        """
    )
    result = _run_real_section_parser(html)
    combined = "\n".join(result["sections"].values())
    assert_false("Công Ty ABC chuyên sản xuất" in combined, "company-intro text (outside container) must never leak into any section")
    assert_false("Việc làm tương tự" in combined, "similar-jobs text (outside container) must never leak into any section")
    assert_false("Từ khóa" in combined, "keyword/ad text (outside container) must never leak into any section")


def test_no_reliable_container_never_falls_back_to_document_body() -> None:
    """요구 fixture 4: 상세 컨테이너를 찾지 못한 경우 document.body 전체를
    본문으로 사용하지 않음 — "Thông tin chung"이 페이지 어디에도 없으면
    findDetailContainer()는 null을 반환해야 하고, 실제로 존재하는 헤딩/
    본문이 있어도 그 3개 섹션은 채워지면 안 된다."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div><p>Nội dung công việc thật.</p></div>
        <h2>Yêu cầu công việc</h2>
        <div><p>Yêu cầu thật.</p></div>
        <h2>Quyền lợi</h2>
        <div><p>Quyền lợi thật.</p></div>
        """,
        include_thong_tin_chung=False,
    )
    result = _run_real_section_parser(html)
    assert_false(result["containerFound"], "findDetailContainer() must return null (containerFound=False) when no ancestor mentions 'Thông tin chung'")
    assert_equal(result["sections"], {}, f"no section may be filled when the container cannot be found — must not fall back to document.body, got {result['sections']!r}")


def test_unexpected_intermediate_heading_does_not_mix_sections() -> None:
    """요구 fixture 5: 예상하지 않은 중간 헤더를 만난 경우 다른 섹션과
    혼합하지 않음 — 그 섹션 자체를 비우고(파싱 실패 취급), 이후 섹션에도
    새어 들어가지 않아야 한다."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <p>Line 1 desc</p>
        <h3>Unexpected Header</h3>
        <p>Should not appear anywhere</p>
        <h2>Yêu cầu công việc</h2>
        <p>Req A</p>
        <h2>Quyền lợi</h2>
        <p>Benefit A</p>
        """
    )
    result = _run_real_section_parser(html)
    sections = result["sections"]
    assert_true("Mô tả công việc" not in sections or not sections["Mô tả công việc"], f"section stopped at an unrecognized heading must not be stored, got {sections.get('Mô tả công việc')!r}")
    combined = "\n".join(sections.values())
    assert_false("Should not appear anywhere" in combined, "content sandwiched before the unexpected heading and the next known heading must never leak into any section")
    assert_true("Req A" in sections.get("Yêu cầu công việc", ""), f"the next section must still be captured correctly on its own, got {sections!r}")


def test_nested_list_does_not_duplicate_the_same_sentence() -> None:
    """요구 fixture 6: 중첩 목록이 있을 경우 같은 문장이 중복 저장되지
    않음 — 바깥 li의 텍스트가 안쪽 li 텍스트를 통째로 포함해버리는 것을
    막아야 한다(안쪽 li는 querySelectorAll로 별도 방문됨)."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div><p>desc</p></div>
        <h2>Yêu cầu công việc</h2>
        <div><p>req</p></div>
        <h2>Quyền lợi</h2>
        <div>
          <ul>
            <li>Đóng đầy đủ BHXH, BHYT, BHTN
              <ul><li>Phép năm theo quy định của Luật Lao động Việt Nam.</li></ul>
            </li>
          </ul>
        </div>
        """
    )
    result = _run_real_section_parser(html)
    benefits = result["sections"].get("Quyền lợi", "")
    lines = [l for l in benefits.split("\n") if l.strip()]
    outer_count = sum(1 for l in lines if "BHXH" in l)
    inner_count = sum(1 for l in lines if "Phép năm" in l)
    assert_equal(outer_count, 1, f"outer <li> sentence must appear exactly once, got {lines!r}")
    assert_equal(inner_count, 1, f"nested <li> sentence must appear exactly once, got {lines!r}")
    outer_line = next(l for l in lines if "BHXH" in l)
    assert_false("Phép năm" in outer_line, f"outer <li> line must not also swallow the nested <li>'s own sentence, got {outer_line!r}")


def test_word_paste_comment_markers_never_leak_into_text() -> None:
    """실측 재검증 중 자체 발견: 실제 원문 DOM에 Word 붙여넣기 흔적인
    <!--StartFragment-->/<!--EndFragment--> 주석 노드가 li 안에 섞여
    있었다(표본 7/8/9) — 중첩 li 자체 텍스트 추출 로직이 주석 노드까지
    텍스트로 읽어버리면 "StartFragment" 문자열이 그대로 출력에 새어
    들어간다. 이 회귀 테스트는 그 문제를 재현하고 고정한다."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div><p>desc</p></div>
        <h2>Yêu cầu công việc</h2>
        <div><p>req</p></div>
        <h2>Quyền lợi</h2>
        <div>
          <ul>
            <li><!--StartFragment-->Mức lương thỏa thuận theo năng lực<!--EndFragment--></li>
          </ul>
        </div>
        """
    )
    result = _run_real_section_parser(html)
    benefits = result["sections"].get("Quyền lợi", "")
    assert_false("StartFragment" in benefits, f"Word-paste comment marker must never leak into extracted text, got {benefits!r}")
    assert_false("EndFragment" in benefits, f"Word-paste comment marker must never leak into extracted text, got {benefits!r}")
    assert_true("Mức lương thỏa thuận theo năng lực" in benefits, f"the real sentence around the comment markers must still be preserved, got {benefits!r}")


def test_hours_in_yeu_cau_cong_viec_section_is_found() -> None:
    """실사례 회귀(2026-09-06, GPT 독립검증 — vieclam24h-blind-final10.zip
    표본 9): 근무시간 문구 "Thời gian làm việc: Theo giờ hành chính."가
    'Mô tả công việc'가 아니라 'Yêu cầu công việc' 섹션에 있어도 실제 JS가
    이를 찾아내야 한다(descText가 세 섹션을 모두 봐야 함)."""
    html = _wrap_container(
        """
        <h2>Mô tả công việc</h2>
        <div><p>Thẩm định giá trị tài sản theo yêu cầu khách hàng.</p></div>
        <h2>Yêu cầu công việc</h2>
        <div><p>Tốt nghiệp Đại học chuyên ngành liên quan.</p><p>Thời gian làm việc: Theo giờ hành chính.</p></div>
        <h2>Quyền lợi</h2>
        <div><p>Lương thỏa thuận.</p></div>
        """
    )
    result = _run_real_hours_extractor(html)
    assert_true(
        "Theo giờ hành chính" in result["hours"],
        f"'Yêu cầu công việc' 섹션의 근무시간 문구를 찾아야 함, got hours={result['hours']!r}",
    )


# ── 공개 연락처 버튼(reveal_employer_phone, Lee 2026-11-18 #896) — 실제 crawl_topcv 함수를 가짜 화면에서 실행 ──
_FOOTER = '<footer>Hotline 0901234567</footer>'
_REVEAL_CASES = {
    # 버튼을 누르면 연락처 칸에 번호가 나타남 → 그 번호만(바닥 대표번호 제외)
    "revealed": ('<div class=contact><b>Điện thoại</b> <span id=p>09** *** ***</span> '
                 '<button onclick="document.getElementById(\'p\').innerText=\'0987 654 321\'">Xem số điện thoại</button></div>' + _FOOTER,
                 "revealed", "0987654321"),
    # 누르면 로그인 창 → 멈춤, 번호 없음
    "login": ('<a>Đăng nhập</a><div class=contact><button onclick="document.body.insertAdjacentHTML(\'beforeend\','
              '\'<div role=dialog>Vui lòng đăng nhập để xem</div>\')">Hiện số</button></div>' + _FOOTER, "login_required", ""),
    # 버튼 없음 → 화면의 대표번호를 고용주 번호로 쓰지 않음
    "no_button": ('<p>Ứng tuyển ngay</p>' + _FOOTER, "no_button_phone_in_page", ""),
    # 눌러도 번호가 안 나옴
    "nothing": ('<div class=contact><button>Xem số</button></div>' + _FOOTER, "click_no_number", ""),
    # 버튼 글자가 로그인 유도 → 누르지 않고 로그인 필요
    "login_button": ('<div class=contact><a>Đăng nhập để xem số</a></div>' + _FOOTER, "login_required", ""),
    # 누르면 연락처 칸이 아니라 다른 칸(광고·추천 공고)에 번호가 뜸 → 쓰지 않음
    "ad_box": ('<div class=contact><button onclick="document.getElementById(\'ad\').innerText=\'Gọi ngay 0912 345 678\'">Xem số</button></div>'
               '<aside id=ad>' + 'Việc làm gợi ý cho bạn. ' * 20 + '</aside>' + _FOOTER, "click_no_number", ""),
}


def test_reveal_employer_phone_reads_only_new_number_in_contact_box():
    import asyncio
    from playwright.async_api import async_playwright
    import crawl_topcv as c

    async def run():
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                for name, (html, probe, phone) in _REVEAL_CASES.items():
                    page = await browser.new_page()
                    await page.set_content(html)
                    got = await c.reveal_employer_phone(page)
                    await page.close()
                    assert got["phoneProbe"] == probe and got["detailPhone"] == phone, (name, got)
            finally:
                await browser.close()
    asyncio.run(run())



def test_fetch_job_detail_uses_only_phone_written_in_job_body():
    """Lee 2026-11-18 최종: 고용주가 공고 본문에 적은 번호만 쓴다. 페이지 자료(jobDetailHiddenContact)의 숨긴 번호·고객센터 번호는 쓰지 않는다."""
    import asyncio, json, urllib.parse
    from playwright.async_api import async_playwright
    import crawl_topcv as c

    nd = {"props": {"initialState": {"api": {"jobDetailHiddenContact": {"data": {
        "contact_phone": ["0911111111"], "contact_email": "hr@abc.vn", "contact_name": "Ms Lan"}}}}}}
    tail = '<footer>Hotline 0901234567</footer><script id="__NEXT_DATA__" type="application/json">' + json.dumps(nd) + '</script>'
    def detail(desc_items):
        # 실제 상세 칸 구조: h1과 같은 묶음 안에 Mô tả → Yêu cầu → Quyền lợi → Thông tin chung
        lis = "".join(f"<li>{x}</li>" for x in desc_items)
        return ('<div><h1>Nhân viên</h1><h2>Mô tả công việc</h2><ul>' + lis + '</ul>'
                '<h2>Yêu cầu công việc</h2><ul><li>Chăm chỉ</li></ul>'
                '<h2>Quyền lợi</h2><ul><li>Lương tốt</li></ul><h2>Thông tin chung</h2></div>' + tail)
    cases = {
        # 본문 칸(Mô tả công việc)에 고용주가 적은 번호 → 그 번호
        "body": (detail(["Phục vụ khách", "Liên hệ: 0987 654 321 (Chị Hoa)"]),
                 "description_text", "0987654321"),
        # 번호가 " - "로 이어져 있고 유선이 앞서도(같은 모양의 가짜 값) 본문 번호를 읽는다 — 첫 번호가 화면 번호 칸에 쓰인다
        "body_list": (detail(["Liên hệ: 023.912.34567 - 091.234.5678 - 0922.333.444"]),
                      "description_text", "02391234567"),
        # 본문에 번호 없음 → 숨긴 번호·고객센터 번호 모두 안 씀
        "none": (detail(["Phục vụ khách"]), "no_button_phone_in_page", ""),
        # 제목 칸을 못 찾아 화면 전체 글로 대신한 경우 → 그 안의 번호(고객센터 등)는 안 씀
        "fallback": ('<div>Phục vụ khách</div>' + tail, "no_button_phone_in_page", ""),
    }

    async def run():
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                for name, (html, probe, phone) in cases.items():
                    page = await browser.new_page()
                    d = await c.fetch_job_detail(page, "data:text/html;charset=utf-8," + urllib.parse.quote(html))
                    await page.close()
                    assert d["phoneProbe"] == probe and d["detailPhone"] == phone, (name, d.get("phoneProbe"), d.get("detailPhone"))
            finally:
                await browser.close()
    asyncio.run(run())


def test_phone_button_drawn_after_scroll_is_clicked():
    """Lee 2026-11-18 15:33: 버튼이 아래로 내려야 그려지는 화면 — 내린 뒤 다시 찾아 누르고, 눌러서 보인 번호만 읽는다."""
    import asyncio
    from playwright.async_api import async_playwright
    import crawl_topcv as c

    html = ('<div style="height:3000px">Mô tả</div><div id="box"></div><footer>Hotline 0901234567</footer><script>'
            'window.addEventListener("scroll",()=>{const b=document.getElementById("box");if(b.dataset.on)return;b.dataset.on=1;'
            'const sp=document.createElement("span");sp.textContent="Liên hệ: ";const bt=document.createElement("button");bt.id="x";bt.textContent="Xem số điện thoại";b.append(sp,bt);'
            'document.getElementById("x").onclick=()=>{b.querySelector("span").textContent="Liên hệ: 0987 654 321"}})</script>')

    async def run():
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                page = await browser.new_page()
                await page.set_content(html)
                first = await c.reveal_employer_phone(page)
                assert first["phoneProbe"].startswith("no_button"), first
                c._MOBILE_PROBE_LIMIT = 0  # 모바일 대조는 실제 주소가 필요 — 여기선 PC 내린 뒤만
                got = await c.probe_phone_button_views(page, "about:blank")
                assert got["phoneProbe"] == "revealed" and got["detailPhone"] == "0987654321", got
            finally:
                await browser.close()
    asyncio.run(run())


def test_record_phone_only_from_screen_visible_sources():
    """Lee 2026-11-18 #6255: 화면에서 숨긴 자료의 번호(page_data, #904)로 만든 상세 결과가 저장 단계에서 그대로 전화번호가 됐다.
    공고 번호 칸은 화면에 보인 번호(버튼을 눌러 보인 revealed, 공고 본문 description_text)만 받는다."""
    import crawl_topcv as c
    assert c.screen_phone({"detailPhone": "0111111111", "phoneProbe": "page_data"}) == ""
    assert c.screen_phone({"detailPhone": "0987654321", "phoneProbe": "page_data"}) == ""
    assert c.screen_phone({"detailPhone": "0987654321"}) == ""
    assert c.screen_phone({"detailPhone": "0987654321", "phoneProbe": "revealed"}) == "0987654321"
    assert c.screen_phone({"detailPhone": "0987654321", "phoneProbe": "description_text"}) == "0987654321"


def test_details_file_phone_reaches_the_save_payload():
    """Lee 2026-11-29 B(실제 저장 경로): details.json 한 건 → build_job_record(job_from_detail과 같은 처리) → 등록 입구 payload.
    시험 수집이 읽은 번호가 저장 경로에서 사라지지 않는지(번호는 같은 모양의 가짜 값). 숨긴 자료 번호는 payload에도 빈칸."""
    import crawl_topcv as c
    import ingest_gateway as g
    def detail(phone, probe):
        return {"deadline": None, "hasApplyButton": True, "expiredBanner": False, "detailTitle": "Nhân viên gia công cơ khí", "detailCompany": "Công ty TNHH ABC",
                "detailLocationLabel": "Bắc Ninh", "detailSalary": "10 - 12 triệu", "detailEducation": "", "detailExperience": "", "detailWorkType": "",
                "detailHeadcount": "", "detailWorkHoursFreeText": "", "detailWorkDaysFreeText": "", "detailEmployerLat": None, "detailEmployerLng": None,
                "detailEmployerContactAddress": "", "httpStatus": 200, "fetchOk": True, "fetchError": None, "detailPhone": phone, "phoneProbe": probe,
                "sections": {"Địa điểm làm việc": "KCN Quế Võ, Bắc Ninh", "Mô tả công việc": "Gia công cơ khí", "Yêu cầu công việc": "Liên hệ: " + phone, "Quyền lợi": "Lương tháng 13"}}
    for phone, probe, want in (("0912345678", "description_text", "0912345678"), ("02391234567", "revealed", "02391234567"),
                               ("0922333444", "page_data", ""), ("", "no_button", "")):
        job = c.build_job_record("https://vieclam24h.vn/x/y-c1p1id1.html", detail(phone, probe))
        payload = g.build_payload(job)
        insert_payload = {k: v for k, v in job.items() if not k.startswith("_")}  # upsert_job_record가 신규 공고에 쓰는 것과 같은 규칙
        assert job.get("employer_phone") == want and payload.get("employer_phone") == want and insert_payload.get("employer_phone") == want, (probe, job.get("employer_phone"), payload.get("employer_phone"))


def test_only_category_url_walks_only_that_list():
    """Lee 2026-11-29 A: --only-category-url은 CATEGORY_URLS 중 한 곳만 훑는다(기본은 앞쪽 목록부터 필요한 만큼). 박닌·박장 목록은 뒤쪽이라 하루 20건 안에서는 안 읽혔다."""
    import asyncio, contextlib
    import crawl_topcv as c
    seen = []
    @contextlib.asynccontextmanager
    async def fake_page():
        yield object()
    async def fake_category(page, url):
        seen.append(url)
        return [{"href": url + "#job", "title": "T " + url, "company": "C", "location": "Bắc Ninh"}]
    async def fake_process(page, href, listing_hint=None):
        return {"title": "T", "active": True, "source_url": href}
    saved = (c.browser_page, c.crawl_category, c.process_job_url)
    c.browser_page, c.crawl_category, c.process_job_url = fake_page, fake_category, fake_process
    try:
        bac_ninh = "https://vieclam24h.vn/viec-lam-bac-ninh.html"
        assert bac_ninh in c.CATEGORY_URLS
        asyncio.run(c.crawl_vieclam24h(target_count=1, category_urls=[bac_ninh]))
        assert seen == [bac_ninh], seen
        seen.clear()
        asyncio.run(c.crawl_vieclam24h(target_count=1))
        assert seen == [c.CATEGORY_URLS[0]], seen
    finally:
        c.browser_page, c.crawl_category, c.process_job_url = saved


def test_region_cards_keep_only_that_region():
    """Lee 2026-11-29: 박닌·박장 목록 주소가 전국 공고를 섞어 돌려줘(실행 46242143810) 카드 지역이 박닌·박장인 것만 남긴다. 다른 목록은 그대로."""
    import crawl_topcv as c
    cards = [{"href": "a", "location": "Bắc Ninh"}, {"href": "b", "location": "Hà Nội, Bắc Giang"}, {"href": "c", "location": "TP.HCM"}, {"href": "d", "location": ""}]
    kept = c.region_cards("https://vieclam24h.vn/viec-lam-bac-ninh.html", cards)
    assert [j["href"] for j in kept] == ["a", "b"], kept
    assert c.region_cards("https://vieclam24h.vn/viec-lam-nha-may-o7.html", cards) == cards  # 지역 목록이 아닌 곳은 거르지 않는다
    # 시험 수집의 새 검색어(목록에 없는 같은 사이트 검색 주소)도 같은 지역 거르기, 브랜드 검색(목록에 있음)은 그대로
    test_search = "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=C%C3%B4ng+nh%C3%A2n+B%E1%BA%AFc+Ninh"
    assert [j["href"] for j in c.region_cards(test_search, cards)] == ["a", "b"]
    brand = "https://vieclam24h.vn/tim-kiem-viec-lam-nhanh?q=WinMart"
    assert brand in c.CATEGORY_URLS and c.region_cards(brand, cards) == cards
    assert all(u in c.REGION_WORDS_BY_LIST for u in c.CATEGORY_URLS[:4]), "박닌·박장 검색·목록 4곳이 앞(모두 지역 거르기를 거침)"
    assert len(c.REGION_WORDS_BY_LIST) == 4 and all(u in c.CATEGORY_URLS for u in c.REGION_WORDS_BY_LIST)
    # 지역 목록에서 지역 일치가 0건이어도 목록 접근 실패(listing_failure)로 세지 않고 다음 목록으로 이어진다
    import asyncio, contextlib
    @contextlib.asynccontextmanager
    async def fake_page():
        yield object()
    async def fake_category(page, url):
        return [{"href": url + "#job", "title": "T " + url, "company": "C", "location": "TP.HCM"}]
    async def fake_process(page, href, listing_hint=None):
        return {"title": "T", "active": True, "source_url": href}
    saved = (c.browser_page, c.crawl_category, c.process_job_url)
    c.browser_page, c.crawl_category, c.process_job_url = fake_page, fake_category, fake_process
    try:
        jobs = asyncio.run(c.crawl_vieclam24h(target_count=1))
        assert len(jobs) == 1 and "viec-lam-bac" not in jobs[0]["source_url"], jobs
    finally:
        c.browser_page, c.crawl_category, c.process_job_url = saved
    assert "Bắc Ninh 2" in c.location_histogram([{"location": "Bắc Ninh"}, {"location": "Bắc Ninh"}, {"location": ""}])


def test_facebook_post_images_only_from_attached_media():
    """Facebook 게시물 사진은 그 게시물에 붙인 사진만 — 댓글 사진·링크 미리 보기(바깥 사이트·l.facebook.com 링크 안 그림)·작성자 사진은 넣지 않는다.
    실제 수집이 page.evaluate에 넘기는 JS(extract_visible_posts) 그대로, 가짜 화면 위에서."""
    import asyncio
    from playwright.async_api import async_playwright
    import crawl_facebook as fb

    cdn = "https://scontent.xx.fbcdn.net/v/t39/"
    html = (
        '<div role="feed"><div role="article" aria-posinset="1">'
        f'<a href="https://www.facebook.com/groups/1/user/9/"><img src="{cdn}author.jpg" width="200"></a>'
        '<a href="https://www.facebook.com/groups/1/posts/111/">2 giờ</a>'
        '<div data-ad-preview="message">TUYỂN NHÂN VIÊN PHỤC VỤ lương 8 triệu, liên hệ 09xx để phỏng vấn ngay trong tuần</div>'
        f'<a href="https://www.facebook.com/photo/?fbid=1&set=pcb.111"><img src="{cdn}poster1.jpg" width="500"></a>'
        f'<a href="https://www.facebook.com/photo.php?fbid=2"><img src="{cdn}poster2.jpg" width="500"></a>'
        f'<div><img src="{cdn}inline.jpg" width="400"></div>'
        f'<a href="https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.vn%2Fphotos%2Fx"><img src="{cdn}preview.jpg" width="500"></a>'
        f'<a href="https://example.vn/viec-lam"><img src="{cdn}external.jpg" width="500"></a>'
        f'<img src="{cdn}emoji/smile.png" width="500"><img src="{cdn}tiny.jpg" width="40">'
        '<div role="article" aria-label="Bình luận"><div dir="auto">Mình quan tâm</div>'
        f'<a href="https://www.facebook.com/photo/?fbid=3"><img src="{cdn}comment.jpg" width="500"></a></div>'
        '</div></div>'
    )

    async def run():
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                page = await browser.new_page()
                await page.route("**/*", lambda route: route.abort())  # 그림 주소로 실제 접속하지 않는다(가짜 화면만)
                await page.set_content(html)
                got = await fb.extract_visible_posts(page)
            finally:
                await browser.close()
        return got

    got = asyncio.run(run())
    assert len(got["posts"]) == 1, got
    assert got["posts"][0]["images"] == [f"{cdn}poster1.jpg", f"{cdn}poster2.jpg", f"{cdn}inline.jpg"], got["posts"][0]["images"]


def main() -> int:
    tests = [
        test_p_ul_p_mixed_preserves_all_sentences_in_dom_order,
        test_div_p_ul_div_mixed_preserves_all_benefit_sentences,
        test_company_intro_and_similar_jobs_outside_container_never_included,
        test_no_reliable_container_never_falls_back_to_document_body,
        test_unexpected_intermediate_heading_does_not_mix_sections,
        test_nested_list_does_not_duplicate_the_same_sentence,
        test_word_paste_comment_markers_never_leak_into_text,
        test_hours_in_yeu_cau_cong_viec_section_is_found,
    ]
    try:
        for test in tests:
            test()
            print(f"✅ {test.__name__}")
    finally:
        _close_browser()
    # 비동기 브라우저 시험은 위 동기 브라우저를 닫은 뒤에(같은 실행 안에서 두 방식을 겹쳐 쓰지 않게)
    test_reveal_employer_phone_reads_only_new_number_in_contact_box()
    print("✅ test_reveal_employer_phone_reads_only_new_number_in_contact_box")
    tests.append(test_reveal_employer_phone_reads_only_new_number_in_contact_box)
    test_fetch_job_detail_uses_only_phone_written_in_job_body()
    print("✅ test_fetch_job_detail_uses_only_phone_written_in_job_body")
    tests.append(test_fetch_job_detail_uses_only_phone_written_in_job_body)
    test_phone_button_drawn_after_scroll_is_clicked()
    print("✅ test_phone_button_drawn_after_scroll_is_clicked")
    tests.append(test_phone_button_drawn_after_scroll_is_clicked)
    test_record_phone_only_from_screen_visible_sources()
    print("✅ test_record_phone_only_from_screen_visible_sources")
    tests.append(test_record_phone_only_from_screen_visible_sources)
    test_details_file_phone_reaches_the_save_payload()
    print("✅ test_details_file_phone_reaches_the_save_payload")
    tests.append(test_details_file_phone_reaches_the_save_payload)
    test_only_category_url_walks_only_that_list()
    print("✅ test_only_category_url_walks_only_that_list")
    tests.append(test_only_category_url_walks_only_that_list)
    test_region_cards_keep_only_that_region()
    print("✅ test_region_cards_keep_only_that_region")
    tests.append(test_region_cards_keep_only_that_region)
    test_facebook_post_images_only_from_attached_media()
    print("✅ test_facebook_post_images_only_from_attached_media")
    tests.append(test_facebook_post_images_only_from_attached_media)
    print(f"\n결과: {len(tests)}/{len(tests)} real DOM section parser tests passed")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f"❌ {exc}")
        raise SystemExit(1)
    except Exception as exc:
        print(f"❌ unexpected error: {exc}")
        raise SystemExit(1)
