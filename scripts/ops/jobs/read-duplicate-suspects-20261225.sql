-- 읽기 전용: 관리자 중복 게시판에 올라온 11건과 그 비교 상대를 나란히 본다(대표 2026-12-25 검토 요청). 전화번호·연락 줄·글 주소·사진 주소는 찍지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select 'JOB ' || jsonb_build_object('id', j.id, 'active', j.active, 'hidden', j.admin_hidden, 'dup', j.duplicate_status, 'of', j.duplicate_of, 'why', j.duplicate_reason,
  'title', regexp_replace(j.title, '[0-9][0-9 .-]{7,}[0-9]', '#', 'g'), 'company', j.company, 'cid', j.company_id, 'bid', j.company_branch_id, 'loc', j.location, 'salary', j.salary, 'hours', j.hours, 'occ', j.occupation_code,
  'posted_on', j.source_posted_on, 'created', left(j.created_at::text, 16), 'src', left(md5(coalesce(j.source_url, '')), 8), 'has_url', j.source_url is not null, 'img', md5(coalesce(j.image_url, '')),
  'len', length(j.source_text), 'text', left(md5(coalesce(j.source_text, '')), 8))::text
from public.local_jobs j where j.duplicate_status = 'suspect' or j.id in (8452, 8409, 8278, 7545, 7544, 7804, 7803, 7802, 8251, 8388) order by j.id;
select 'ROLES ' || j.id || ' ' || coalesce((select string_agg((r->>'code') || ' ' || (r->>'role'), ' | ') from jsonb_array_elements(coalesce(j.occupation_roles, '[]'::jsonb)) r), '(없음)') from public.local_jobs j where j.duplicate_status = 'suspect' or j.id in (8452, 8409, 8278, 7545, 7544, 7804, 7803, 7802, 8251, 8388) order by j.id;
select 'PAIR ' || j.id || ' ↔ ' || j.duplicate_of || ' 거리(m) ' || coalesce((select round(min(dedupe_private.meters(a.lat, a.lng, b.lat, b.lng))::numeric)::text from dedupe_private.precise_points(j.id) a, dedupe_private.precise_points(j.duplicate_of) b), '정확한 점 없음')
from public.local_jobs j where j.duplicate_status = 'suspect' order by j.id;
select 'WHY ' || j.id || ' ' || jsonb_build_object('core', c.core, 'branch', b.branch, 'type', j.recruitment_type, 'workplace', j.agency_workplace_key, 'points', (select count(*) from dedupe_private.precise_points(j.id)), 'now', (select jsonb_build_array(v.verdict, v.other, v.reason) from dedupe_private.verdict(j.id) v))::text
from public.local_jobs j left join public.job_companies c on c.id = j.company_id left join public.job_company_branches b on b.id = j.company_branch_id where j.duplicate_status = 'suspect' or j.id in (8452, 8409, 8278, 7545, 7544, 7804, 7803, 7802, 8251, 8388) order by j.id;
select 'LINE ' || j.id || ' ' || l.n || ' ' || left(regexp_replace(l.t, '[0-9]([^[:alnum:]]{0,3}[0-9]){7,}', '#', 'g'), 160)
from public.local_jobs j cross join lateral regexp_split_to_table(j.source_text, chr(10)) with ordinality l(t, n)
where (j.duplicate_status = 'suspect' or j.id in (8452, 8409, 8278, 7545, 7544, 7804, 7803, 7802, 8251, 8388)) and btrim(l.t) <> '' and l.n <= 60 and l.t !~* '(li[eê]n h[eệ]|zalo|hotline|s[đd]t|https?:|@|(^| )(mr|ms|mrs|g[aặ]p|ch[iị]|anh)[. ]|inbox)' order by j.id, l.n;
