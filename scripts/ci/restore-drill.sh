#!/usr/bin/env bash
# 06 데이터 저장공간 무비용 격리 복구 드릴(#1171): 격리 스택(isolated-stack-e2e가 띄운 로컬 Supabase, 저장소 migration + 가짜 E2E 데이터)에서만 돈다.
# 운영 DB·운영 백업·개인정보는 쓰지 않는다. 절차: 덤프(pg_dump -Fc) → 같은 격리 서버의 새 DB로 복원(pg_restore) →
# 구조 지문(scripts/ops/jobs/schema-catalog-read.sql, 운영 대조와 같은 조회)과 표별 행 수가 원본과 같은지 확인. 다르면 실패.
# 서버와 같은 버전의 도구를 쓰려고 격리 DB 컨테이너 안에서 pg_dump·pg_restore를 부른다(실행기의 psql 버전과 무관).
set -euo pipefail
: "${LOCAL_DB_URL:?LOCAL_DB_URL(로컬 격리 스택 주소) 필요}"
[[ "$LOCAL_DB_URL" =~ @(127\.0\.0\.1|localhost)[:/] ]] || { echo "로컬 격리 DB가 아니면 중단(운영 주소 금지)"; exit 2; }
db=$(docker ps --format '{{.Names}}' | grep -E '^supabase_db_' | head -1)
[ -n "$db" ] || { echo "격리 DB 컨테이너(supabase_db_*)를 찾지 못함"; exit 2; }
q() { docker exec -i "$db" psql -U supabase_admin -X -v ON_ERROR_STOP=1 "$@"; }
SCHEMAS="'public','auth','storage','location_private','ingest_private','dedupe_private'"
COUNTS="select n.nspname||'.'||c.relname||'='||(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in ($SCHEMAS) order by 1"

docker exec "$db" pg_dump -U supabase_admin -d postgres -Fc -f /tmp/restore-drill.dump
q -d postgres -qc "drop database if exists restore_drill" -c "create database restore_drill"
set +e
docker exec "$db" pg_restore -U supabase_admin -d restore_drill /tmp/restore-drill.dump > restore-drill.log 2>&1
rc=$?
set -e
echo "pg_restore 종료 코드 ${rc} · 경고/오류 줄 $(grep -ci 'error' restore-drill.log || true)개 (restore-drill.log)"
grep -iE 'error' restore-drill.log | head -25 || true

q -d postgres -At -c "$COUNTS" > drill-counts-src.txt
q -d restore_drill -At -c "$COUNTS" > drill-counts-restored.txt
q -d postgres < scripts/ops/jobs/schema-catalog-read.sql > drill-catalog-src.txt
q -d restore_drill < scripts/ops/jobs/schema-catalog-read.sql > drill-catalog-restored.txt

fail=0
if diff -u drill-counts-src.txt drill-counts-restored.txt > drill-counts.diff; then
  echo "행 수: 표 $(wc -l < drill-counts-src.txt)개 모두 같음 (행 합계 $(awk -F= '{s+=$2} END {print s+0}' drill-counts-src.txt))"
else
  echo "::error::복구 드릴 — 표별 행 수가 다름"; cat drill-counts.diff; fail=1
fi
node scripts/ops/schema-catalog-compare.mjs drill-catalog-src.txt drill-catalog-restored.txt > drill-catalog.txt || true
node scripts/ops/schema-catalog-compare.mjs drill-catalog-src.txt drill-catalog-restored.txt --json > drill-catalog.json || true
# 같은 서버의 두 번째 DB로 복원하는 드릴 방식 때문에 생기는 차이만 설명된 차이로 본다(그 밖은 모두 실패):
#  ① pg_cron 확장·cron 스키마 — pg_cron은 postgres DB에만 만들 수 있다(실제 복구 대상은 postgres DB)
#  ② PostGIS 확장이 만드는 시스템 표(geography_columns·geometry_columns·spatial_ref_sys)의 기본 권한 — 확장 소속 객체라 덤프에 권한이 실리지 않음
#  ③ CHECK 식의 괄호 모양만 다른 제약 — 괄호를 빼고 비교해 같을 때만(뜻이 같음)
for d in postgres restore_drill; do
  q -d "$d" -At -c "select extname from pg_extension order by 1" > "drill-ext-$d.txt"
  q -d "$d" -At -c "select nspname from pg_namespace where nspname not like 'pg_%' and nspname<>'information_schema' order by 1" > "drill-nsp-$d.txt"
done
: > drill-constraint-defs.txt
for c in $(node -e 'const r=JSON.parse(require("fs").readFileSync("drill-catalog.json","utf8"));process.stdout.write((r.constraints?.differ??[]).join(" "))'); do
  n=${c#*.}
  echo "$c|$(q -d postgres -At -c "select pg_get_constraintdef(oid) from pg_constraint where conname='$n'")|$(q -d restore_drill -At -c "select pg_get_constraintdef(oid) from pg_constraint where conname='$n'")" >> drill-constraint-defs.txt
done
if node - <<'NODE'
const fs = require('fs')
const r = JSON.parse(fs.readFileSync('drill-catalog.json', 'utf8'))
const lines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
const minus = (a, b) => a.filter((x) => !b.includes(x))
const bad = [], explained = []
const extGone = minus(lines('drill-ext-postgres.txt'), lines('drill-ext-restore_drill.txt')), extNew = minus(lines('drill-ext-restore_drill.txt'), lines('drill-ext-postgres.txt'))
const nspGone = minus(lines('drill-nsp-postgres.txt'), lines('drill-nsp-restore_drill.txt')), nspNew = minus(lines('drill-nsp-restore_drill.txt'), lines('drill-nsp-postgres.txt'))
if (extNew.length || nspNew.length || extGone.some((e) => e !== 'pg_cron') || nspGone.some((n) => n !== 'cron')) bad.push(`확장·스키마: 빠짐 ${[...extGone, ...nspGone].join(',') || '-'} / 생김 ${[...extNew, ...nspNew].join(',') || '-'}`)
else if (extGone.length || nspGone.length) explained.push(`① pg_cron 확장·cron 스키마 빠짐(postgres DB 전용 확장)`)
const POSTGIS = /^(?:table|col):(?:geography_columns|geometry_columns|spatial_ref_sys)[:.]/
for (const [k, v] of Object.entries(r)) {
  if (k === 'env') continue
  const g = k === 'grants'
  const pg = g ? v.onlyProd.filter((x) => POSTGIS.test(x)) : []
  const rest = { differ: v.differ.filter((x) => k !== 'constraints' || true), onlyProd: g ? v.onlyProd.filter((x) => !POSTGIS.test(x)) : v.onlyProd, onlyIso: v.onlyIso }
  if (pg.length) explained.push(`② PostGIS 시스템 표 기본 권한 ${pg.length}개`)
  if (k === 'constraints') {
    const defs = Object.fromEntries(lines('drill-constraint-defs.txt').map((l) => { const [c, a, b] = l.split('|'); return [c, [a, b]] }))
    const strip = (s) => (s ?? '').replace(/[()\s]/g, '')
    rest.differ = v.differ.filter((c) => { const d = defs[c]; const same = d && d[0] && strip(d[0]) === strip(d[1]); if (same) explained.push(`③ ${c} 괄호 모양만 다름`); return !same })
  }
  for (const [part, list] of Object.entries(rest)) if (list.length) bad.push(`${k} ${part} ${list.length}: ${list.slice(0, 8).join(', ')}`)
}
console.log('설명된 차이: ' + (explained.join(' · ') || '없음'))
if (bad.length) { console.log('::error::복구 드릴 — 설명되지 않는 구조 차이\n' + bad.join('\n')); process.exit(1) }
console.log('구조 지문: 설명된 차이 외 원본과 복원본 일치')
NODE
then :; else fail=1; cat drill-catalog.txt; fi
q -d postgres -qc "drop database if exists restore_drill" || true
{ echo "## 무비용 격리 복구 드릴(#1171 06)"; echo "- pg_restore 종료 코드 ${rc}"; echo "- 표 $(wc -l < drill-counts-src.txt)개 행 수 $( [ $fail = 0 ] && echo 일치 || echo 불일치 )"; } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
exit $fail
