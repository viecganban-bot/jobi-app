-- 읽기 전용 운영 DB 쓰기·권한 경계 확인(대표 2026-11-28 지시, ops-run-sql 1회). 데이터 행·함수 본문·정책식은 읽지 않는다.
-- 보안(이 저장소는 공개라 실행 기록도 공개): 결과는 숫자(개수)만 낸다 — 열·함수 이름은 출력하지 않는다. 기대값은 저장소 migration 기준이며,
-- 숫자가 기대와 다르면(0이 아니어야 할 곳이 0 등) 이름은 별도로 비공개 경로에서 확인한다.
\pset tuples_only on
\pset format unaligned
select jsonb_build_object('check','local_jobs_update_columns',
  'authenticated_actual',(select count(*) from information_schema.column_privileges where table_schema='public' and table_name='local_jobs' and privilege_type='UPDATE' and grantee='authenticated'),
  'authenticated_unexpected',(select count(*) from information_schema.column_privileges where table_schema='public' and table_name='local_jobs' and privilege_type='UPDATE' and grantee='authenticated' and column_name not in ('title','company','category','salary','location','hours','employer_phone','application_deadline','urgent','description','lat','lng','active','image_url','work_period','work_days','education','preference','num_hires','company_verified','company_founded_year','hire_count','images','shift_type','shuttle_bus','dormitory','meal_provided','immediate_start','recruitment_type','work_schedule','weekend_work')),
  'anon_actual',(select count(*) from information_schema.column_privileges where table_schema='public' and table_name='local_jobs' and privilege_type='UPDATE' and grantee='anon'));
select jsonb_build_object('check','local_jobs_gate_triggers',
  'expected',10,
  'present_enabled',(select count(*) from pg_trigger t where t.tgrelid='public.local_jobs'::regclass and not t.tgisinternal and t.tgenabled='O' and t.tgname in ('trg_000_ingest_gateway_only','trg_00_occupation_category','trg_enforce_job_posting_policy','trg_zz0_publish_gate','trg_zz_enforce_job_posting_rules','trg_zzz_inspect_current','trg_zzz_local_jobs_occupation_r8','trg_zzzz_occupation_publication','trg_zzzy_occupation_category','trg_zzzzz_duplicate_hold')),
  'trust_guard_present',(select count(*) from pg_trigger t where t.tgrelid='public.local_jobs'::regclass and not t.tgisinternal and t.tgname='trg_00_trust_fields_guard'),
  'disabled_any',(select count(*) from pg_trigger t where t.tgrelid='public.local_jobs'::regclass and not t.tgisinternal and t.tgenabled<>'O'));
select jsonb_build_object('check','anon_execute_functions',
  'total',(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','ingest_private','location_private','dedupe_private') and has_function_privilege('anon',p.oid,'execute') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')),
  'unexpected',(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','ingest_private','location_private','dedupe_private') and has_function_privilege('anon',p.oid,'execute') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') and p.proname not in ('ingest_job','get_guest_job','update_guest_job','get_job_conditions','update_job_conditions','set_job_pinned_location','map_r1_public_points','community_increment_views','category_for_occupation','category_for_job','find_existing','branch_key','open_raw','log','link','job_state','audit_admin_create','local_job_is_visible')));
select jsonb_build_object('check','public_tables_without_rls',
  'count',(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity));
select jsonb_build_object('check','work_locations_write_guard',
  'anon_authenticated_service_role_can_write',(select count(*) from information_schema.table_privileges where table_schema='public' and table_name='job_work_locations' and grantee in ('anon','authenticated','service_role') and privilege_type in ('INSERT','UPDATE','DELETE')),
  'single_writer_trigger',(select count(*) from pg_trigger t where t.tgrelid='public.job_work_locations'::regclass and not t.tgisinternal and t.tgname='trg_00_location_single_writer' and t.tgenabled='O'));
