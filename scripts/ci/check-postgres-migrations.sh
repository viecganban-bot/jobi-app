#!/usr/bin/env bash
set -euo pipefail
: "${PG_TEST_URL:?PG_TEST_URL is required}"
: "${PR_BASE_SHA:?PR_BASE_SHA is required}"
# 이벤트 뒤 기준 브랜치가 앞으로 가도 남이 한 migration이 이 PR의 것으로 섞이지 않게 기준 커밋을 한 곳(effective-base.mjs)에서 보정(2026-11-26)
PR_BASE_SHA=$(node scripts/ci/effective-base.mjs "$PR_BASE_SHA" "${GITHUB_BASE_REF:-master}" "${PR_HEAD_SHA:-}" 2>/dev/null || echo "$PR_BASE_SHA")
psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f scripts/ci/postgres-location-fixture.sql
mapfile -t changed < <(git diff --name-only "$PR_BASE_SHA" HEAD -- 'supabase/migrations/*.sql')
echo "Regression: always apply the current location-memory migration on fresh PostgreSQL" 
psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -1 -f scripts/ci/reference-location-fixed.sql
# 바뀐 migration마다 같은 방식(2026-11-09 공통화 — 예전에는 파일 이름별 예외를 하나씩 덧붙였음, 27곳):
#   ① supabase/tests/<이름>.setup.sql 이 있으면 먼저 실행(빈 시험 DB에 없는 칸·함수 등 준비, psql \i 로 앞선 migration을 불러도 됨)
#   ② migration 적용(한 트랜잭션)
#   ③ supabase/tests/<이름>.local.sql 이 있으면 실행(시험 DB 전용 확인)
#   ④ supabase/tests/<이름>_production_check.sql 이 있고 ①이나 ③이 있으면 실행(준비가 있는 경우만 — 빈 DB에선 운영 점검이 칸 부족으로 실패)
# <이름> = 파일 이름에서 앞의 시각_ 과 .sql 을 뺀 것. 그 이름의 시험 파일이 없으면 뒤에서부터 _조각을 하나씩 떼어
# 가장 긴 이름을 찾는다(예: brand_logo_kfc → brand_logo — 자동 생성 migration이 공통 준비를 함께 씀).
# 새 준비·시험은 이 이름 규칙의 파일로 넣고 이 스크립트는 고치지 않는다.
# 이미 운영에 적용된 migration은 다시 바뀌지 않으므로(파일 삭제는 위에서 막음) 예전 파일별 시험은 다시 실행될 일이 없어 뺐다(git 기록에 남음).
for file in "${changed[@]}"; do
  test -f "$file" || { echo "::error::Migration file deleted: $file"; exit 1; }
  stem=$(basename "$file" .sql); stem=${stem#*_}
  try=$stem
  while [[ -n "$try" ]]; do
    if compgen -G "supabase/tests/$try.setup.sql" >/dev/null || compgen -G "supabase/tests/$try.local.sql" >/dev/null || compgen -G "supabase/tests/${try}_production_check.sql" >/dev/null; then stem=$try; break; fi
    [[ "$try" == *_* ]] && try=${try%_*} || try=""
  done
  setup="supabase/tests/$stem.setup.sql"; local_check="supabase/tests/$stem.local.sql"; prod_check="supabase/tests/${stem}_production_check.sql"
  echo "PostgreSQL migration: $file (시험 이름 $stem)"
  [[ -f "$setup" ]] && psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f "$setup"
  # 3순위 2차: 적용 전후 공고 공개 상태·위치 원본(핀 되는 줄/안 되는 줄)·위치 보류함을 찍어 차이를 요약에 남긴다(읽기만, 같은 폐기용 DB).
  psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f scripts/ci/public-location-snapshot.sql > /tmp/loc-before.txt
  psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -1 -f "$file"
  [[ -f "$local_check" ]] && psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f "$local_check"
  if [[ -f "$prod_check" ]] && { [[ -f "$setup" ]] || [[ -f "$local_check" ]]; }; then
    psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f "$prod_check"
  fi
  # 실제 PostgreSQL 연결 2개 이상 동시 요청·권한 시험(2026-11-26, 이름 규칙 supabase/tests/<이름>.concurrent.mjs — 이 스크립트는 고치지 않고 파일만 추가).
  # 같은 서버 안에 시험용 DB를 새로 만들어 migration 적용 전(경쟁 재현)·후(차단)를 겹친 연결로 시험하고 지운다. 운영 DB 접속 없음.
  conc="supabase/tests/$stem.concurrent.mjs"
  [[ -f "$conc" ]] && node "$conc"
  # 적용 뒤 = migration과 그 시험 파일(local·production_check)까지 끝난 상태 — 함수 본문만 바꾸는 migration은 시험 파일이 실제 쓰기를 해야 차이가 보인다.
  psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f scripts/ci/public-location-snapshot.sql > /tmp/loc-after.txt
  bash scripts/ci/public-location-diff.sh "$file" /tmp/loc-before.txt /tmp/loc-after.txt
  # 같은 적용 결과를 기존 격리 화면 검사(location-canonical-browser-fixtures)에 넘긴다 — 공개 API 응답 → 지도 핀 → PC·모바일 화면.
  if [[ -n "${ISOLATED_FIXTURE_DIR:-}" ]]; then
    mkdir -p "$ISOLATED_FIXTURE_DIR"
    psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -f scripts/ci/isolated-db-fixture.sql > "$ISOLATED_FIXTURE_DIR/$stem.json"
    [[ -s "$ISOLATED_FIXTURE_DIR/$stem.json" ]] || rm -f "$ISOLATED_FIXTURE_DIR/$stem.json"
  fi
done
# Recreate the exact dollar-delimiter failure seen in production in a clean DB.
# The original migration must be rejected by PostgreSQL, not just static lint.
if true; then
  bad=$(mktemp --suffix=.sql)
  node --input-type=module -e '
    import { readFileSync,writeFileSync } from "node:fs";
    const source=readFileSync(process.argv[1],"utf8");
    const bad=source.replace("public as $$","public as $").replace("\n$$;\nrevoke all on function public.admin_location_key","\n$;\nrevoke all on function public.admin_location_key");
    if(bad===source)process.exit(2);
    writeFileSync(process.argv[2],bad);
  ' scripts/ci/reference-location-fixed.sql "$bad"
  if psql "$PG_TEST_URL" -X -v ON_ERROR_STOP=1 -1 -f "$bad" > /tmp/bad-migration.log 2>&1; then
    cat /tmp/bad-migration.log
    echo "::error::Original malformed dollar-quote migration unexpectedly passed"
    exit 1
  fi
  grep -E 'syntax error at or near "\$"|syntax error at or near "\\$"' /tmp/bad-migration.log || {
    cat /tmp/bad-migration.log;echo "::error::Original bad quote failed for an unrelated reason";exit 1;
  }
  echo "PASS: original single-dollar migration rejected by real PostgreSQL"
fi
