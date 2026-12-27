#!/usr/bin/env bash
# 운영 검사 성공 뒤 다음 작업 1건 착수(Lee 2026-11-24 1순위 3번). deploy-verify.yml 마지막 단계(앞 단계가 모두 성공했을 때만)가 부른다.
# 병합 성공만으로는 부르지 않는다 — 운영 배포 READY + 실제 화면 검사가 이 커밋에서 성공한 뒤에만 여기까지 온다.
# 새 작업 큐를 만들지 않는다: 기존 claude-auto.yml task-pickup(ai-task 이슈 중 가장 오래된 1건·ai-task-running 중복 방지)을 pickup=true로 부르기만 한다.
# 성공 1건당 최대 1번만 부른다(중복 이벤트·재실행 방지):
#   ① 같은 실행의 재실행(run_attempt>1)이면 안 부른다
#   ② 같은 커밋의 deploy-verify가 이미 성공한 적 있으면(다른 실행) 안 부른다 — 그 성공이 이미 불렀다
#   ③ 이 커밋이 지금 master 맨 위가 아니면 안 부른다 — 뒤 커밋의 운영 검사가 판단한다(옛 성공으로 다음 작업을 열지 않음)
#   ④ 작업 큐(claude-auto.yml)를 대표가 꺼 두었으면 부르지 않는다 — 꺼 둔 것은 실패가 아니다(2026-12-21 #1681: 12-19 정지 뒤 이 단계만 실패해
#      배포·화면 검사가 통과한 커밋 14개가 '운영 배포 검증 실패' 경보와 자동 병합 잠금을 만들었다)
# 조회 실패는 부르지 않는 쪽(닫힌 방향)이며, 이유를 실행 요약에 남긴다. 운영 검사 자체의 결과(성공)는 바꾸지 않는다.
# 필요한 환경: GH_TOKEN, REPO, SHA, RUN_ID, RUN_ATTEMPT, GITHUB_STEP_SUMMARY
set -uo pipefail
say() { echo "$1"; echo "- 다음 작업 연결: $1" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"; }
# 전체 완료 판정(Lee 2026-12-04 「프로세스 통합 및 강제화」 E)은 다음 작업 호출 보호(①②)보다 먼저 한다: 닫는 일은 여러 번 돌려도 같은 결과(이미 닫힌 그룹은 목록에 없음)라서, 같은 커밋의 재실행·두 번째 성공에서도 필요하다
# — 운영 검사가 끝난 뒤 체크리스트가 다 채워진 그룹은 그 성공이 이미 지나간 뒤라 다음 master 커밋을 기다리면 닫히지 않기 때문이다(2026-12-04 #1384 실제 사례). 이 커밋이 지금 master 맨 위일 때만(③과 같은 기준: 옛 성공으로 지금 상태를 보증하지 않음).
head=$(gh api "repos/$REPO/commits/master" --jq .sha) || { head=""; say "master 맨 위 조회 실패 — 전체 완료 판정·다음 작업 모두 건너뜀"; }
if [ -n "$head" ] && [ "$head" = "$SHA" ]; then
  node scripts/ci/work-group.mjs complete --repo "$REPO" --ops-ok --sha "$SHA" --run "$RUN_ID" | sed 's/^/- 작업 그룹: /' >> "${GITHUB_STEP_SUMMARY:-/dev/null}" || true
fi
[ "${RUN_ATTEMPT:-1}" = 1 ] || { say "재실행(${RUN_ATTEMPT}회차)이라 부르지 않음(첫 실행이 이미 판단함)"; exit 0; }
prior=$(gh api "repos/$REPO/actions/workflows/deploy-verify.yml/runs?head_sha=$SHA&status=success&per_page=100" --jq "[.workflow_runs[] | select(.id != $RUN_ID)] | length") \
  || { say "같은 커밋의 이전 성공 조회 실패 — 부르지 않음"; exit 0; }
[ "$prior" = 0 ] || { say "커밋 ${SHA:0:7}의 운영 검사가 이미 ${prior}번 성공함 — 그때 이미 판단했으므로 부르지 않음"; exit 0; }
[ -n "$head" ] || exit 0
[ "$head" = "$SHA" ] || { say "master 맨 위(${head:0:7})가 이 커밋(${SHA:0:7})이 아님 — 뒤 커밋의 운영 검사가 판단"; exit 0; }
qstate=$(gh api "repos/$REPO/actions/workflows/claude-auto.yml" --jq .state) || { say "작업 큐 상태 조회 실패 — 부르지 않음"; exit 0; }
[ "$qstate" = active ] || { say "작업 큐(claude-auto.yml)가 꺼져 있음(${qstate}) — 부르지 않음(꺼 둔 것은 실패가 아님)"; exit 0; }
if gh workflow run claude-auto.yml --repo "$REPO" --ref master -f pickup=true -f pickup_reason="운영 검사 성공 커밋 ${SHA:0:7} (deploy-verify 실행 $RUN_ID)"; then
  say "운영 검사 성공(${SHA:0:7}) → 작업 큐(task-pickup) 1회 호출"
else
  echo "::error::작업 큐(task-pickup) 호출 실패"; say "작업 큐 호출 실패 — 다음 운영 검사 성공 또는 3시간 예약 실행이 다시 집음"; exit 1
fi
