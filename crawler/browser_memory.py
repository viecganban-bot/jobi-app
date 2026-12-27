"""수집 서버(메모리 1GB)에서 긴 화면을 읽을 때 메모리가 모자라 실행이 통째로 꺼지지 않게 — 한국·베트남 Facebook 읽기가 같이 쓴다."""
import asyncio

try:
    from playwright_stealth import stealth_async
except ImportError:
    async def stealth_async(page): pass

# 크롬의 메모리 적은 기기용 모드 — 그림이 많은 화면을 내리는 시험에서 최고 405MB → 297MB(2026-12-27). 받는 자료·보내는 요청은 그대로다.
LOW_MEMORY_ARGS = ("--enable-low-end-device-mode",)
MEMORY_FLOOR_MB = 200  # 서버(1GB)에 이만큼도 안 남으면 그 그룹은 읽은 데까지 — 다 차면 실행 전체가 꺼져 읽은 글도 잃는다(2026-12-26 장터 그룹 3곳)


def memory_room_mb(path: str = "/proc/meminfo") -> int | None:
    """서버에 남은 메모리(+스왑) MB. 못 읽으면 None(멈추지 않음)."""
    try:
        with open(path, encoding="ascii") as f:
            kb = {k: int(v.split()[0]) for k, v in (line.split(":", 1) for line in f if ":" in line)}
        return (kb["MemAvailable"] + kb.get("SwapFree", 0)) // 1024
    except (OSError, KeyError, ValueError, IndexError):
        return None


async def free_memory(page) -> None:
    """브라우저가 쥐고 있는 임시 자료(그림 푼 것·지난 화면)를 놓게 한다 — 브라우저 안에서만 하는 일이라 Facebook에는 보이지 않는다."""
    try:
        cdp = await page.context.new_cdp_session(page)
        await cdp.send("Memory.simulatePressureNotification", {"level": "critical"})
        await cdp.detach()
    except Exception as e:  # noqa: BLE001 — 안 되면 그대로 읽는다(메모리 한도가 따로 지킨다)
        print(f"  · 메모리 비우기 안 됨: {type(e).__name__}")


async def fresh_page(ctx, page):
    """멈춘 화면은 닫고 새 화면으로 다음 단계를 잇는다."""
    try:
        await asyncio.wait_for(page.close(), timeout=15)
    except Exception:  # noqa: BLE001
        pass
    np = await ctx.new_page()
    await stealth_async(np)
    return np
