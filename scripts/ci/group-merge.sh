#!/usr/bin/env bash
# 통합 가지(group/*)로 가는 PR 병합 — 병합 봇(bot-pr-automerge.yml)이 필수 기계 검사 통과 뒤 부른다(대표 2026-12-13 「통합 가지 구조」).
# 운영 반영이 아니다: 대표 승인 판정·작업 그룹 완료 기록·migration 적용·운영 배포를 부르지 않고, 병합 뒤 그 통합 가지의 격리 실제 스택 검증만 부른다.
# 사용: group-merge.sh <저장소> <PR 번호> <head 커밋> <통합 가지>   종료 0 = 병합함 또는 병합 안 함(사유 출력) / 3 = 병합했지만 격리 검증 호출 실패
set -uo pipefail
REPO="$1"; num="$2"; sha="$3"; base="$4"
case "$base" in group/*) ;; *) echo "::error::통합 가지가 아님: $base"; exit 0 ;; esac
state=$(gh api "repos/$REPO/pulls/$num" --jq '[.head.sha,.draft,.base.ref,.title] | @tsv') || { echo "::warning::PR #$num 상태 조회 실패: 병합 안 함"; exit 0; }
IFS=$'\t' read -r current draft base_now title <<< "$state"
[ "$current" = "$sha" ] && [ "$draft" = false ] && [ "$base_now" = "$base" ] || { echo "PR #$num HEAD·기준 가지 변경 또는 Draft: 병합 안 함"; exit 0; }
if ! merge_out=$(gh api -X PUT "repos/$REPO/pulls/$num/merge" -f merge_method=squash -f sha="$sha" -f commit_title="$title (#$num)" 2>&1); then
  echo "::warning::PR #$num 통합 가지 병합 거절: $(printf '%s' "$merge_out" | tr '\n' ' ' | cut -c1-300)"; exit 0
fi
echo "::notice::PR #$num 통합 가지 $base 에 병합(운영 반영 아님 — 대표 승인은 $base → master 최종 PR에서)"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "- PR #$num → 통합 가지 $base 병합(운영 반영 아님)" >> "$GITHUB_STEP_SUMMARY"
# GITHUB_TOKEN 병합은 push 실행을 시작하지 않는다 → 통합 가지의 격리 검증(열쇠 없는 워크플로)을 여기서 부른다. 최종 PR은 이 검증 성공 없이는 승인 요청이 나가지 않는다.
gh workflow run isolated-stack-e2e.yml --repo "$REPO" --ref "$base" || { echo "::error::PR #$num 병합 뒤 통합 가지 $base 격리 검증 시작 실패"; exit 3; }
