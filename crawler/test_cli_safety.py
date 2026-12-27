"""2026-09-06 사용자 지시로 신설 — 과거 실수로 인자 없는 일반 실행이 곧바로
전체 운영 크롤을 시작해 200건 넘게 수집된 사고의 재발 방지 안전장치
(--confirm-full-crawl, --sample-limit)를 검증한다.

crawl_topcv.build_arg_parser()/resolve_cli_mode()는 순수 함수다 — argparse
인자만으로 실행 모드를 결정하거나 SystemExit을 던질 뿐, asyncio.run으로
들어가는 실제 네트워크 크롤/DB 쓰기는 전혀 수행하지 않는다. 이 테스트는
그 결정 로직만 검증하며, 실제 크롤러나 DB는 절대 건드리지 않는다."""

from __future__ import annotations

import crawl_topcv


def assert_equal(actual, expected, label: str) -> None:
    if actual != expected:
        raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")


def assert_true(value, label: str) -> None:
    if not value:
        raise AssertionError(label)


def _mode_for(argv: list[str]) -> str:
    args = crawl_topcv.build_arg_parser().parse_args(argv)
    return crawl_topcv.resolve_cli_mode(args)


def _raises_system_exit(argv: list[str]) -> str:
    """resolve_cli_mode()가 SystemExit을 던지면 그 메시지를 문자열로
    반환하고, 던지지 않으면(=차단돼야 하는데 안 됨) AssertionError."""
    args = crawl_topcv.build_arg_parser().parse_args(argv)
    try:
        mode = crawl_topcv.resolve_cli_mode(args)
    except SystemExit as exc:
        return str(exc)
    raise AssertionError(f"SystemExit이 발생해야 하는데 mode={mode!r}로 정상 진행됨(argv={argv!r})")


def test_no_args_blocks_full_crawl_before_it_starts() -> None:
    """인자 없이 실행 → 전체 크롤 시작 전 차단(2026-09-04류 사고 재발 방지)."""
    msg = _raises_system_exit([])
    assert_true("confirm-full-crawl" in msg, f"에러 메시지에 --confirm-full-crawl 안내가 있어야 함, got: {msg!r}")


def test_confirm_full_crawl_allows_entering_full_crawl_mode() -> None:
    """--confirm-full-crawl → 기존 전체 크롤 진입 가능(차단되지 않음)."""
    mode = _mode_for(["--confirm-full-crawl"])
    assert_equal(mode, "full_crawl", "--confirm-full-crawl만 지정하면 full_crawl 모드로 진입해야 함")


def test_sample_limit_10_is_allowed() -> None:
    """--sample-limit 10 → 허용(경계값)."""
    mode = _mode_for(["--confirm-full-crawl", "--sample-limit", "10"])
    assert_equal(mode, "full_crawl", "--sample-limit 10은 허용돼 full_crawl 모드로 진입해야 함")


def test_sample_limit_11_is_blocked() -> None:
    """--sample-limit 11 → 실행 전에 오류로 차단(--confirm-full-crawl 여부와
    무관하게, 상한 검증 자체가 먼저 걸려야 함)."""
    msg = _raises_system_exit(["--confirm-full-crawl", "--sample-limit", "11"])
    assert_true("sample-limit" in msg, f"에러 메시지에 --sample-limit 안내가 있어야 함, got: {msg!r}")

    # --confirm-full-crawl 없이 --sample-limit 11만 줘도, "sample-limit 초과"
    # 사유로 먼저 막혀야 한다(다른 사유로 뒤늦게 막히면 안 됨 — 검증 순서 확인).
    msg2 = _raises_system_exit(["--sample-limit", "11"])
    assert_true("sample-limit" in msg2, f"--confirm-full-crawl 없이도 sample-limit 사유로 먼저 차단돼야 함, got: {msg2!r}")


def test_sample_offset_defaults_to_zero() -> None:
    """--sample-offset을 안 주면 0이어야 한다(기존 동작과 100% 동일 —
    이번 옵션 추가가 기존 --sample-limit 단독 사용에 영향을 주면 안 됨)."""
    args = crawl_topcv.build_arg_parser().parse_args(["--confirm-full-crawl", "--sample-limit", "10"])
    assert_equal(args.sample_offset, 0, "--sample-offset 기본값은 0이어야 함")


def test_sample_offset_negative_is_blocked() -> None:
    """--sample-offset 음수 → 실행 전에 오류로 차단."""
    msg = _raises_system_exit(["--confirm-full-crawl", "--sample-limit", "10", "--sample-offset", "-1"])
    assert_true("sample-offset" in msg, f"에러 메시지에 --sample-offset 안내가 있어야 함, got: {msg!r}")


def test_sample_offset_10_with_sample_limit_10_is_allowed() -> None:
    """--sample-offset 10 + --sample-limit 10 → 정상 진입해야 한다 —
    --sample-limit의 기존 1~10 상한 안전장치는 --sample-offset과 무관하게
    그대로 유지된다(2026-09-08 사용자 지시 1번)."""
    mode = _mode_for(["--confirm-full-crawl", "--sample-limit", "10", "--sample-offset", "10"])
    assert_equal(mode, "full_crawl", "--sample-offset 10 + --sample-limit 10은 허용돼야 함")


def test_sample_limit_11_still_blocked_even_with_sample_offset() -> None:
    """--sample-offset이 있어도 --sample-limit의 기존 상한(최대 10) 검증은
    그대로 유지돼야 한다 — --sample-offset 추가가 기존 안전장치를 우회하는
    구멍이 되면 안 된다."""
    msg = _raises_system_exit(["--confirm-full-crawl", "--sample-limit", "11", "--sample-offset", "10"])
    assert_true("sample-limit" in msg, f"--sample-offset이 있어도 --sample-limit 상한 검증이 먼저 걸려야 함, got: {msg!r}")


def test_new_only_requires_sample_limit() -> None:
    """--new-only는 목표 신규 건수가 필요하므로 --sample-limit 없이는 차단."""
    msg = _raises_system_exit(["--confirm-full-crawl", "--new-only"])
    assert_true("new-only" in msg and "sample-limit" in msg, f"--new-only는 --sample-limit이 필요하다는 안내가 있어야 함, got: {msg!r}")


def test_new_only_blocks_sample_offset() -> None:
    """--new-only는 이미 있는 후보를 항상 즉시 건너뛰므로 --sample-offset과 함께 쓸 수 없다."""
    msg = _raises_system_exit(["--confirm-full-crawl", "--new-only", "--sample-limit", "5", "--sample-offset", "10"])
    assert_true("new-only" in msg and "sample-offset" in msg, f"--new-only + --sample-offset 조합 차단 안내가 있어야 함, got: {msg!r}")


def test_new_only_blocked_with_process_url() -> None:
    """--new-only는 --confirm-full-crawl 표본 수집 전용 — --dry-run-urls 등 다른 모드와는 함께 쓸 수 없다."""
    msg = _raises_system_exit([
        "--dry-run-urls", "https://vieclam24h.vn/test-a.html",
        "--new-only", "--sample-limit", "5",
    ])
    assert_true("new-only" in msg, f"--new-only + --dry-run-urls 조합 차단 안내가 있어야 함, got: {msg!r}")


def test_new_only_with_sample_limit_and_confirm_full_crawl_is_allowed() -> None:
    """--new-only + --sample-limit + --confirm-full-crawl(offset 기본값 0)은 정상 진입해야 한다."""
    mode = _mode_for(["--confirm-full-crawl", "--new-only", "--sample-limit", "5"])
    assert_equal(mode, "full_crawl", "--new-only + --sample-limit 조합은 허용돼야 함")


def test_site_defaults_to_vieclam24h() -> None:
    """--site를 안 주면 기존 동작과 100% 동일하게 vieclam24h여야 한다."""
    args = crawl_topcv.build_arg_parser().parse_args(["--confirm-full-crawl"])
    assert_equal(args.site, "vieclam24h", "--site 기본값은 vieclam24h여야 함")


def test_site_vietnamworks_with_new_only_and_sample_limit_is_allowed() -> None:
    """2026-09-08 사용자 지시로 추가 — --site vietnamworks + --new-only +
    --sample-limit(오프셋 없이) 조합은 정상 진입해야 한다."""
    mode = _mode_for(["--confirm-full-crawl", "--site", "vietnamworks", "--new-only", "--sample-limit", "10"])
    assert_equal(mode, "full_crawl", "--site vietnamworks 조합은 허용돼야 함")


def test_site_vietnamworks_blocks_sample_offset() -> None:
    """VietnamWorks는 이번이 첫 크롤이라 --sample-offset을 아직 지원하지 않음 — 조합 차단 확인."""
    msg = _raises_system_exit([
        "--confirm-full-crawl", "--site", "vietnamworks", "--sample-limit", "10", "--sample-offset", "5",
    ])
    assert_true("vietnamworks" in msg and "sample-offset" in msg, f"--site vietnamworks + --sample-offset 차단 안내가 있어야 함, got: {msg!r}")


def test_site_invalid_value_rejected_by_argparse() -> None:
    """--site는 choices로 제한돼 있어 알 수 없는 값은 argparse 자체가 즉시 차단해야 한다."""
    try:
        crawl_topcv.build_arg_parser().parse_args(["--confirm-full-crawl", "--site", "careerviet"])
    except SystemExit:
        return
    raise AssertionError("--site careerviet(알 수 없는 값)는 argparse가 SystemExit으로 차단해야 함")


def test_existing_dry_run_urls_mode_unaffected() -> None:
    """기존 --dry-run-urls는 --confirm-full-crawl 없이도 그대로 정상 동작
    (이번 안전장치의 영향을 받지 않아야 함)."""
    mode = _mode_for(["--dry-run-urls", "https://vieclam24h.vn/test-a.html"])
    assert_equal(mode, "dry_run_urls", "--dry-run-urls는 --confirm-full-crawl 없이도 정상 진행돼야 함")


def test_verify_write_modes_are_gone() -> None:
    """검증 저장·단건 일반 등록은 없앴다(#1503 8단계 — 새 공고는 받는 곳 한 곳): 인자 자체를 받지 않는다."""
    import contextlib, io
    for argv in (["--verify-write-urls", "https://vieclam24h.vn/test-a.html", "--confirm-write", "--verify-write"],
                 ["--verify-write-details", "d.json", "--verify-write", "--confirm-write"],
                 ["--process-url", "https://vieclam24h.vn/test-a.html", "--confirm-write"],  # 수동 단건·재처리 쓰기도 없앰(대표 2026-12-13 구조 정리)
                 ["--reprocess-ids", "123,456", "--confirm-write"],
                 ["--save-details", "d.json", "--confirm-write", "--publish-one"]):
        with contextlib.redirect_stderr(io.StringIO()):
            try:
                crawl_topcv.build_arg_parser().parse_args(argv)
            except SystemExit:
                continue
        raise AssertionError(f"없앤 인자를 받음: {argv}")


def test_save_details_requires_confirm_write() -> None:
    assert_equal(_mode_for(["--save-details", "d.json", "--confirm-write"]), "save_details", "정기 저장 모드")
    assert_true("--confirm-write" in _raises_system_exit(["--save-details", "d.json"]), "--confirm-write 없으면 저장 안 함")
    assert_true("하나만" in _raises_system_exit(["--save-details", "d.json", "--dry-run-urls", "u", "--confirm-write"]),
                "다른 실행 모드와 섞지 않음")


def main() -> int:
    tests = [
        test_no_args_blocks_full_crawl_before_it_starts,
        test_confirm_full_crawl_allows_entering_full_crawl_mode,
        test_sample_limit_10_is_allowed,
        test_sample_limit_11_is_blocked,
        test_sample_offset_defaults_to_zero,
        test_sample_offset_negative_is_blocked,
        test_sample_offset_10_with_sample_limit_10_is_allowed,
        test_sample_limit_11_still_blocked_even_with_sample_offset,
        test_new_only_requires_sample_limit,
        test_new_only_blocks_sample_offset,
        test_new_only_blocked_with_process_url,
        test_new_only_with_sample_limit_and_confirm_full_crawl_is_allowed,
        test_site_defaults_to_vieclam24h,
        test_site_vietnamworks_with_new_only_and_sample_limit_is_allowed,
        test_site_vietnamworks_blocks_sample_offset,
        test_site_invalid_value_rejected_by_argparse,
        test_existing_dry_run_urls_mode_unaffected,
        test_verify_write_modes_are_gone,
        test_save_details_requires_confirm_write,
    ]
    for test in tests:
        test()
        print(f"✅ {test.__name__}")
    print(f"\n결과: {len(tests)}/{len(tests)} CLI safety tests passed")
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
