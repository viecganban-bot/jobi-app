"""성(省) 이름·별칭·중심 좌표의 작은 공유 도우미 — 값은 policy/province-names.json 한 곳(화면 src/lib/provinceNames.mjs와 같은 파일).

#1380 C(#1388): 예전엔 job_quality.py(LISTING_CITY_KEYWORDS·PROVINCE_COORDS·영어 표기 정규식)와
src/lib/administrativeArea.ts(원래 성 별칭)가 성 이름을 따로 들고 있었다. 값·순서는 그대로 옮겼고, 새 성을 만들지 않는다.
중심 좌표는 지오코딩 검색 치우침 전용이다(지도 핀 금지, CLAUDE.md 지도 위치 절대 원칙).
"""
from __future__ import annotations

import json
import re
from pathlib import Path

PROVINCE_NAMES = json.loads((Path(__file__).resolve().parents[1] / "policy/province-names.json").read_text("utf-8"))
_LISTING = PROVINCE_NAMES["listing"]

# 크롤러가 지역으로 인식하는 성 이름(베트남어 표기, 목록 순서 유지).
LISTING_CITY_KEYWORDS: list[str] = [e["name"] for e in _LISTING]
# 성 중심 좌표 — 검색 치우침 전용.
PROVINCE_COORDS: dict[str, tuple[float, float]] = {e["name"]: (float(e["lat"]), float(e["lng"])) for e in _LISTING}
# 영어 표기·약어 정규식 → 성 이름(대소문자 무시, 목록 순서 유지).
PROVINCE_ALIAS_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(p, re.IGNORECASE), e["name"]) for e in _LISTING for p in e.get("patterns", [])
]
