#!/usr/bin/env bash
# 운영 공개 원본 위치 검사(읽기 전용)를 PR에서 돌린다. 쓰는 곳: app-screen-check.yml. 사용: live-pin-check.sh <BASE_SHA> <검사 스크립트>
# 실패 = 이 PR의 코드가 새로 만든 위치 문제·조회 실패·판정 불가. 기준(BASE) 코드에서도 똑같이 나오는 운영 공고의 문제는 경고만(대표 2026-12-26).
set -uo pipefail
BASE_SHA="${1:-}"
CHECK="${2:?검사 스크립트 경로}"
run() { node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs "$CHECK"; }
# 결과 줄에서 문제 목록(공고 번호·사유)만. 결과가 없거나 조회 실패(issues 없음)면 실패.
issues() { tail -n 1 <<< "$1" | jq -ec '.issues | arrays | map("\(.jobId) \(.reason)") | unique' 2>/dev/null; }
head_out="$(run)"; code=$?
echo "$head_out"
[ "$code" = 0 ] && exit 0
head_issues="$(issues "$head_out")" || { echo "::error::운영 위치 검사를 끝내지 못함(조회 실패)"; exit 1; }
[ -n "$BASE_SHA" ] || { echo "::error::기준 커밋이 없어 이 PR 탓인지 가릴 수 없음"; exit 1; }
base="$(mktemp -d)"
trap 'git worktree remove --force "$base/w" >/dev/null 2>&1; rm -rf "$base"' EXIT
git worktree add --detach "$base/w" "$BASE_SHA" >/dev/null 2>&1 || { echo "::error::기준 코드를 꺼내지 못함"; exit 1; }
ln -s "$PWD/node_modules" "$base/w/node_modules"
base_out="$(cd "$base/w" && run)"
base_issues="$(issues "$base_out")" || { echo "::error::기준 코드로 다시 검사하지 못함"; exit 1; }
new="$(jq -nc --argjson h "$head_issues" --argjson b "$base_issues" '$h - $b')"
if [ "$new" != '[]' ]; then echo "::error::이 PR의 코드가 새로 만든 위치 문제: $new"; exit 1; fi
echo "::warning::운영 공고의 위치 문제(이 PR과 무관 — 기준 코드에서도 같음, PR은 막지 않음): $head_issues"
[ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "- 운영 공고 위치 문제(이 PR과 무관, 확인 필요): $head_issues" >> "$GITHUB_STEP_SUMMARY"
exit 0
