-- 중복 의심 버튼("중복 → 제외")을 눌렀는데 목록에 남는 문제(대표 2026-12-16) 읽기 전용 조회: 중복 의심 4건의 현재 중복 상태·사유·공개·수정 시각.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '중복 ' || j.id || ' · 상태 ' || coalesce(j.duplicate_status, '-') || ' · 사유 ' || coalesce(j.duplicate_reason, '-') || ' · 대상 ' || coalesce(j.duplicate_of::text, '-')
       || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · 수정 ' || coalesce(to_jsonb(j)->>'updated_at', '-')
  from public.local_jobs j where j.id in (7803, 7805, 7851, 7852, 7802) order by j.id;
select '의심 목록 ' || count(*) from public.local_jobs where duplicate_status = 'suspect';
