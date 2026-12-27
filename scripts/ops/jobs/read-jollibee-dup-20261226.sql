-- 읽기 전용: 졸리비 같은 매장 공고 2쌍(8473↔8557, 8474↔8558)이 둘 다 공개된 이유(회사 코드·지점·직무·게시일·판정). 전화번호·글 주소는 찍지 않는다(대표 2026-12-26).
set transaction read only;
\pset tuples_only on
\pset format unaligned
select 'JOB ' || jsonb_build_object('id', j.id, 'active', j.active, 'hidden', j.admin_hidden, 'dup', j.duplicate_status, 'of', j.duplicate_of, 'why', j.duplicate_reason,
  'company', j.company, 'cid', j.company_id, 'core', c.core, 'bid', j.company_branch_id, 'branch', b.branch, 'type', j.recruitment_type, 'occ', j.occupation_code, 'roles', j.occupation_roles,
  'posted_on', j.source_posted_on, 'created', left(j.created_at::text, 16), 'src', left(md5(coalesce(j.source_url, '')), 8), 'len', length(j.source_text), 'text', left(md5(coalesce(j.source_text, '')), 8),
  'points', (select count(*) from dedupe_private.precise_points(j.id)), 'now', (select jsonb_build_array(v.verdict, v.other, v.reason) from dedupe_private.verdict(j.id) v))::text
from public.local_jobs j left join public.job_companies c on c.id = j.company_id left join public.job_company_branches b on b.id = j.company_branch_id
where j.id in (7803, 7804, 8473, 8474, 8475, 8476, 8557, 8558, 8559, 8560) order by j.id;
