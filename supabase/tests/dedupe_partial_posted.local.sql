-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음): 일부 직무 겹침·게시일 불확실이 실제 PostgreSQL에서 관리자 확인으로 가고
-- 기존 공고가 그대로 남는지, 게시일이 둘 다 있고 새 글이 늦을 때만 공개 순간 교체되는지(대표 2026-12-20 가안·A안).
-- 사례 전부는 supabase/tests/job_duplicate_check.pglite.test.mjs.
\set ON_ERROR_STOP 1
do $t$
declare r text; a boolean; s text; o bigint;
begin
  insert into public.local_jobs(id, title, company, occupation_code, occupation_roles, source_posted_on, created_at, active) values
  -- (1) JoyThai: 기존(서빙·바리스타·주방) → 새 글(주방만), 새 글 게시일이 늦음 → 일부 겹침 관리자 확인, 기존 유지
    (9200001, 't', 'JOY THÁI', '51310', '[{"code":"51310","role":"Phục vụ"},{"code":"51320","role":"Pha chế"},{"code":"51200","role":"Bếp phụ"}]', '2026-12-01', timestamptz '2026-12-19 10:00+07', true),
    (9200002, 't', 'JOYTHAI', '51200', '[{"code":"51200","role":"Phụ bếp"}]', '2026-12-18', timestamptz '2026-12-19 10:00+07', false),
  -- (2) 기존 직무가 모두 새 공고에 있음 + 새 글 게시일이 늦음 → 교체(공개 순간)
    (9200003, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', '2026-12-01', timestamptz '2026-12-19 10:00+07', true),
    (9200004, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Phụ bếp"},{"code":"51310","role":"Phục vụ"}]', '2026-12-18', timestamptz '2026-12-19 10:00+07', false),
  -- (3) 새 글 게시일 없음(수집일만) → 관리자 확인
    (9200005, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', '2026-12-01', timestamptz '2026-12-19 10:00+07', true),
    (9200006, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', null, timestamptz '2026-12-19 10:00+07', false),
  -- (4) 같은 날 게시 → 관리자 확인
    (9200007, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', '2026-12-15', timestamptz '2026-12-19 10:00+07', true),
    (9200008, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', '2026-12-15', timestamptz '2026-12-19 10:00+07', false),
  -- (5) 기존 글이 더 최신 → 새 공고 제외(그대로)
    (9200009, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', '2026-12-15', timestamptz '2026-12-19 10:00+07', true),
    (9200010, 't', 'JOY THÁI', '51200', '[{"code":"51200","role":"Bếp"}]', '2026-12-10', timestamptz '2026-12-19 10:00+07', false);
  for i in 0..4 loop
    insert into public.job_work_locations(id, job_id, lat, lng, point_kind) values
      (9200001 + 2 * i, 9200001 + 2 * i, 21.0 + i * 0.1, 106.0, 'exact'), (9200002 + 2 * i, 9200002 + 2 * i, 21.0 + i * 0.1, 106.0, 'exact');
    perform public.job_identity_attach(9200001 + 2 * i, 'dpp' || i, 'nha_hang', 'am_thuc_do_uong', '100 huyen quang', 'n', '{}'::text[]);
    perform public.job_identity_attach(9200002 + 2 * i, 'dpp' || i, 'nha_hang', 'am_thuc_do_uong', '100 huyen quang', 'n', '{}'::text[]);
  end loop;
  r := public.job_duplicate_check(9200002);
  if r <> 'suspect:9200001:partial_role_overlap:51200' then raise exception 'partial posted local: 일부 겹침 판정 %', r; end if;
  r := public.job_duplicate_check(9200004);
  if r <> 'replaces:9200003:same_job_branch_latest_post' then raise exception 'partial posted local: 전부 포함 판정 %', r; end if;
  r := public.job_duplicate_check(9200006);
  if r <> 'suspect:9200005:posted_unclear' then raise exception 'partial posted local: 게시일 없음 판정 %', r; end if;
  r := public.job_duplicate_check(9200008);
  if r <> 'suspect:9200007:posted_unclear' then raise exception 'partial posted local: 같은 날 판정 %', r; end if;
  r := public.job_duplicate_check(9200010);
  if r <> 'duplicate:9200009:same_job_branch_newer_existing' then raise exception 'partial posted local: 기존 최신 판정 %', r; end if;
  -- 공개 순서: 관리자 확인 공고는 공개되지 않고 기존이 남는다. 교체는 새 공고가 공개될 때만.
  update public.local_jobs set active = true where id in (9200002, 9200004, 9200006, 9200008);
  select active into a from public.local_jobs where id = 9200002;
  if a then raise exception 'partial posted local: 일부 겹침 공고가 공개됨'; end if;
  if exists (select 1 from public.local_jobs where id in (9200001, 9200005, 9200007, 9200009) and not active) then
    raise exception 'partial posted local: 관리자 결정 전에 기존 공고가 내려감';
  end if;
  select active, duplicate_status, duplicate_of into a, s, o from public.local_jobs where id = 9200003;
  if a or s <> 'duplicate' or o <> 9200004 then raise exception 'partial posted local: 교체 안 됨 % % %', a, s, o; end if;
  -- 관리자 '신규 유지'(일부 겹침) → 기존 비공개
  r := public.job_duplicate_decide(9200002, 'keep_new');
  select active, duplicate_status, duplicate_of into a, s, o from public.local_jobs where id = 9200001;
  if r = 'replaces' and (a or s <> 'duplicate' or o <> 9200002) then raise exception 'partial posted local: 신규 유지 뒤 기존 % % %', a, s, o; end if;
  if r not in ('replaces', 'replaces_pending') then raise exception 'partial posted local: 신규 유지 결과 %', r; end if;
  -- 관리자 '중복 아님'(같은 날) → 모두 유지
  r := public.job_duplicate_decide(9200008, 'not_duplicate');
  if exists (select 1 from public.local_jobs where id in (9200007, 9200008) and not active) then raise exception 'partial posted local: 중복 아님 뒤 공고가 비공개'; end if;
  delete from public.job_work_locations where job_id between 9200001 and 9200010;
  update public.local_jobs set company_id = null, company_branch_id = null, duplicate_of = null where id between 9200001 and 9200010;
  delete from public.local_jobs where id between 9200001 and 9200010;
end $t$;
select 'PASS: dedupe_partial_posted local' as result;
