#!/usr/bin/env bash
# 미병합 작업 경고의 '최근 브랜치' 목록(unmerged-work-alert.yml이 부른다). 표준 입력 = 브랜치 이름, 환경: REPO·SINCE·OPEN_HEADS·MERGED_HEADS.
# 예전에는 compare 조회 오류를 `|| true`로 삼켜 조회 못 한 미병합 브랜치가 목록에서 조용히 빠졌다(#946 S1-ALERT-1).
# 이제 조회 실패 브랜치는 '확인 불가'로 목록에 남기고 ::warning::을 낸다(목록 전체는 계속 만든다).
set -uo pipefail
while read -r b; do
  [ -n "$b" ] || continue
  if [ "$b" = master ] || [ "$b" = status ] || [ "$b" = screens ]; then continue; fi
  if echo "${OPEN_HEADS:-}" | grep -qx -- "$b"; then continue; fi
  if echo "${MERGED_HEADS:-}" | grep -qx -- "$b"; then continue; fi
  if ! cmp=$(gh api "repos/$REPO/compare/master...$b" --jq '[.ahead_by, (.commits[-1].commit.committer.date // "")] | @tsv' 2>/dev/null); then
    echo "::warning::브랜치 $b compare 조회 실패 — 목록에 '확인 불가'로 남김" >&2
    echo "- \`$b\` — ⚠ 확인 불가(master와 비교 조회 실패, 직접 확인 필요)"
    continue
  fi
  ahead=$(echo "$cmp" | cut -f1); when=$(echo "$cmp" | cut -f2)
  if [ -n "$ahead" ] && [ "$ahead" -gt 0 ] && [[ "$when" > "$SINCE" ]]; then
    echo "- \`$b\` — master보다 커밋 $ahead개 앞섬 (마지막 ${when:0:10})"
  fi
done
