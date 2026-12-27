-- 읽기 전용: 관리자 「못 올린 글」 칸(대표 2026-12-25)이 실제 자료에서 무엇을 보여 주는지 확인. 관리자 화면이 받는 것과 같은 최근 500줄의 줄 이름·출처·날짜·마지막 결과만 본다(원문·제목·전화번호·주소 없음).
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공고 ' || j.id || ' · 공개 ' || j.active || ' · 숨김 ' || coalesce(j.admin_hidden, false) || ' · 마감 ' || coalesce(j.application_deadline::text, '-') || ' · 중복 ' || coalesce(to_jsonb(j)->>'duplicate_status', '-') from public.local_jobs j where j.id between 8473 and 8499 order by j.id;
select 'ROW ' || jsonb_build_array(s.name, s.source, s.first_at, s.last_outcome, s.last_reason, s.job_id, s.branch)::text
from (
  select r.name, r.payload->>'source' as source, left(coalesce(r.meta->>'first_at', r.created_at::text), 16) as first_at,
    coalesce(h.last->>'outcome', h.last->>'stage') as last_outcome, left(h.last->>'reason', 60) as last_reason,
    (select e.v->>'job_id' from jsonb_array_elements(case when jsonb_typeof(r.meta->'history') = 'array' then r.meta->'history' else '[]'::jsonb end) with ordinality e(v, n) where e.v->>'job_id' is not null order by e.n desc limit 1) as job_id,
    coalesce(r.payload->>'branch_location', '') <> '' as branch
  from (select name, payload, meta, created_at from public.research_artifacts where kind = 'crawl-source' order by created_at desc limit 500) r
  cross join lateral (select case when jsonb_typeof(r.meta->'history') = 'array' then r.meta->'history'->-1 end as last) h
) s
order by s.first_at desc;
