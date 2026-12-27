"""marketplace_parse 시험 — 저장해 둔 픽스처(번호는 가짜)로, 네트워크·DB 없음. 이슈 #1227."""
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import ingest_gateway  # noqa: E402
import marketplace_parse as m  # noqa: E402

FIX = HERE / "fixtures"


def fx(name: str) -> str:
    return (FIX / name).read_text(encoding="utf-8")


def muaban_rec(name: str, ad_id: str) -> dict:
    return m.normalize_muaban(m.parse_muaban_detail(fx(name), ad_id))


def chotot_rec(name: str) -> dict:
    return m.normalize_chotot(m.parse_chotot_detail(fx(name)))


class ListParseTest(unittest.TestCase):
    def test_chotot_list_skips_ads_without_id_and_bad_json(self):
        ads = m.parse_chotot_list(fx("chotot_list.json"))
        self.assertEqual([a["list_id"] for a in ads], [5001, 5002])
        self.assertEqual(m.parse_chotot_list("<html>"), [])

    def test_detail_uses_ad_of_url_id_only(self):
        self.assertEqual(m.parse_muaban_detail(fx("muaban_detail_ok.html"), "1001")["title"], "Tuyển công nhân may")
        self.assertIsNone(m.parse_muaban_detail(fx("muaban_detail_ok.html"), "5"))


class NormalCaseTest(unittest.TestCase):
    def test_muaban_normal(self):
        rec = muaban_rec("muaban_detail_ok.html", "1001")
        self.assertEqual((rec["company"], rec["address"]), ("Công ty TNHH Mẫu Một", "KCN Quế Võ, Bắc Ninh"))
        self.assertEqual(m.route_job(rec), (m.ROUTE_INGEST, ""))
        job = m.to_ingest_job(rec)
        self.assertEqual(job["employer_phone"], "0912000111")
        self.assertEqual(job["work_locations"], [{"raw_address": "KCN Quế Võ, Bắc Ninh"}])
        self.assertNotIn("_company_from_text", job)
        self.assertIn("8 - 10 triệu", job["source_text"])  # 급여는 읽지 않고 원문 근거에만
        self.assertEqual(ingest_gateway.build_payload(job)["channel"], "crawler_muaban")

    def test_chotot_normal(self):
        rec = chotot_rec("chotot_detail_ok.json")
        self.assertEqual(rec["address"], "Số 1 đường Mẫu, Phường Đông Ngàn, Thị xã Từ Sơn, Bắc Ninh")
        self.assertEqual(m.route_job(rec), (m.ROUTE_INGEST, ""))
        payload = ingest_gateway.build_payload(m.to_ingest_job(rec))
        self.assertEqual((payload["channel"], payload["employer_phone"]), ("crawler_chotot", "0912000111"))


class NoContactTest(unittest.TestCase):
    def test_masked_login_phone_is_not_used(self):
        for rec in (muaban_rec("muaban_detail_no_contact.html", "1003"), chotot_rec("chotot_detail_no_contact.json")):
            self.assertEqual(m.body_contact(rec), "")
            self.assertEqual(m.route_job(rec), (m.ROUTE_HOLD_REVIEW, m.HOLD_NO_CONTACT))
            job = m.to_ingest_job(rec)
            self.assertIsNone(job["employer_phone"])
            self.assertNotIn("***", json.dumps(job, ensure_ascii=False))  # 가려진 번호를 채우지 않음

    def test_hold_review_reuses_existing_hold_path(self):
        rec = chotot_rec("chotot_detail_no_contact.json")
        saved = []

        class Client:
            def table(self, *_a):
                raise AssertionError("시험은 DB를 쓰지 않는다")

        orig = ingest_gateway.hold_job
        ingest_gateway.hold_job = lambda c, job, reason, status="held": saved.append((job["source_id"], reason, status))
        try:
            route, reason = m.route_job(rec)
            ingest_gateway.hold_job(Client(), m.to_ingest_job(rec), reason, ingest_gateway.REVIEW_STATUS)
        finally:
            ingest_gateway.hold_job = orig
        self.assertEqual(saved, [("5002", "no_contact", "review")])


class NoAddressTest(unittest.TestCase):
    def test_no_address_leaves_location_to_server_reader(self):
        for rec in (muaban_rec("muaban_detail_no_address.html", "1002"), chotot_rec("chotot_detail_no_address.json")):
            self.assertEqual(rec["address"], "")
            self.assertEqual(m.route_job(rec), (m.ROUTE_INGEST, ""))
            job = m.to_ingest_job(rec)
            self.assertNotIn("work_locations", job)
            self.assertNotIn("location", job)

    def test_no_company_goes_to_company_reader(self):
        job = m.to_ingest_job(muaban_rec("muaban_detail_no_address.html", "1002"))
        self.assertEqual(job["company"], "")
        self.assertIs(job["_company_from_text"], True)
        self.assertEqual(ingest_gateway.precheck_input(job)["company"], "")


class SiteFieldTest(unittest.TestCase):
    def test_site_fields_pass_only_when_given_in_date_shape(self):
        rec = muaban_rec("muaban_detail_ok.html", "1001")
        job = m.to_ingest_job(rec)
        self.assertNotIn("application_deadline", job)  # 사이트 칸이 없으면 만들지 않음
        job = m.to_ingest_job({**rec, "application_deadline": "2026-12-10", "employment_type": "full_time"})
        self.assertEqual((job["application_deadline"], job["employment_type"]), ("2026-12-10", "full_time"))
        self.assertEqual(ingest_gateway.build_payload(job)["application_deadline"], "2026-12-10")
        self.assertNotIn("application_deadline", m.to_ingest_job({**rec, "application_deadline": "Hạn: 10/12"}))


class MarketSiteFieldTest(unittest.TestCase):
    """#872 기존 39건 대조: Muaban 화면 '기본 정보' 칸·HTML 본문, Chợ Tốt 회사 칸 여러 줄(값은 가짜)."""

    def test_muaban_company_param_salary_display_html_body_and_contract(self):
        ad = {"id": 9, "title": "Tuyển công nhân", "contact_name": "Chị Lan", "price": 18000000,
              "price_display": "14 - 18 triệu/tháng", "job_contract_type_name": "FULL_TIME",
              "parameters": [{"label": "Tên công ty", "value": "Công ty ABC"}],
              "body": "Ca ngày<br />Ca đêm &amp; CN<br/><b>Liên hệ</b>"}
        rec = m.normalize_muaban(ad)
        self.assertEqual((rec["company"], rec["salary_text"], rec["employment_type"]),
                         ("Công ty ABC", "14 - 18 triệu/tháng", "full_time"))
        self.assertEqual(rec["body"], "Ca ngày\nCa đêm & CN\nLiên hệ")

    def test_muaban_poster_name_in_company_field_is_not_company(self):
        ad = {"id": 9, "title": "x", "contact_name": "Chị Lan", "parameters": [{"label": "Tên công ty", "value": "chị lan"}]}
        rec = m.normalize_muaban(ad)
        self.assertEqual(rec["company"], "")
        self.assertNotIn("employment_type", rec)

    def test_chotot_company_uses_first_line(self):
        rec = m.normalize_chotot({"list_id": 1, "subject": "x", "company_name": "\nDragonjet\nKCN Quế Võ"})
        self.assertEqual(rec["company"], "Dragonjet")


class DedupeTest(unittest.TestCase):
    def test_same_id_and_address_is_duplicate_even_if_format_differs(self):
        a = muaban_rec("muaban_detail_ok.html", "1001")
        b = {**a, "address": "kcn que vo,  bac ninh"}
        self.assertEqual(m.dedup_key(a), m.dedup_key(b))
        self.assertEqual(len(m.dedupe([a, b, dict(a)])), 1)

    def test_same_post_other_branch_is_not_duplicate(self):
        a = muaban_rec("muaban_detail_ok.html", "1001")
        b = {**a, "address": "KCN Tiên Sơn, Bắc Ninh"}
        self.assertEqual(len(m.dedupe([a, b])), 2)

    def test_same_address_other_source_id_is_not_duplicate(self):
        a = muaban_rec("muaban_detail_ok.html", "1001")
        self.assertNotEqual(m.dedup_key(a), m.dedup_key({**a, "source_id": "1002"}))
        self.assertNotEqual(m.dedup_key(a), m.dedup_key({**a, "source": m.CHOTOT}))

    def test_email_in_body_is_contact_like_other_collectors(self):
        rec = {"source": m.MUABAN, "source_id": "9", "title": "Kế toán", "body": "Gửi CV: hr@example.com"}
        self.assertEqual(m.route_job(rec), (m.ROUTE_INGEST, ""))
        self.assertEqual(m.route_job({**rec, "body": "Ứng tuyển trên website"}), (m.ROUTE_HOLD_REVIEW, m.HOLD_NO_CONTACT))

    def test_route_uses_common_contact_check_same_as_gateway(self):
        # Lee 2026-12-05 「크롤링 공통 규정」: 1차 판정과 등록 입구가 같은 공통 연락처 기준(job_criteria.has_contact)을 쓴다 —
        # 1차 판정이 등록으로 보낸 공고를 입구가 연락처 없음으로 되돌리거나, 그 반대가 생기지 않게.
        import job_criteria
        for body in ("Liên hệ 0912 345 678", "Gửi CV: hr@example.com", "Ứng tuyển trên website", "Gọi 1234567"):
            rec = {"source": m.MUABAN, "source_id": "9", "title": "Công nhân", "body": body}
            route = m.route_job(rec)[0]
            self.assertEqual(route == m.ROUTE_INGEST, job_criteria.core_hold_reason(m.to_ingest_job(rec)) is None, body)

    def test_site_own_numbers_are_not_employer_contact(self):
        # #872 PR #1418 후속: 수집 사이트 자체 번호(첫 화면 대표·상담 번호, _site_contacts)는 업체 연락처가 아니다 — 표시만 빼고 판정에는 쓰던 것(번호는 가짜)
        rec = {"source": m.MUABAN, "source_id": "9", "title": "Công nhân", "body": "Hỗ trợ 0911 222 333", "_site_contacts": ["0911222333"]}
        self.assertEqual((m.body_contact(rec), m.route_job(rec)), ("", (m.ROUTE_HOLD_REVIEW, m.HOLD_NO_CONTACT)))
        self.assertIsNone(m.to_ingest_job(rec)["employer_phone"])
        rec["body"] += "\nTuyển dụng: 0912 345 678"
        self.assertEqual((m.body_contact(rec), m.route_job(rec)[0]), ("0912345678", m.ROUTE_INGEST))
        self.assertNotIn("_site_contacts", ingest_gateway.build_payload(m.to_ingest_job(rec)))  # 판정용 값은 DB로 가지 않음

    def test_missing_id_or_title_is_held(self):
        rec = chotot_rec("chotot_detail_ok.json")
        self.assertEqual(m.route_job({**rec, "source_id": ""}), (m.ROUTE_HOLD_REVIEW, m.HOLD_NO_SOURCE_ID))


if __name__ == "__main__":
    unittest.main()
