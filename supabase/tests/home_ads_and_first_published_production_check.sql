-- 읽기 전용 점검(데이터 변경 없음): 등급·첫 공개 시각은 누구나 읽기만, 쓰기는 관리자 함수·트리거로만.
\set ON_ERROR_STOP 1
do $$
declare t text; r text; p text;
begin
  foreach t in array array['job_premium', 'job_first_published'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception '%: RLS 꺼짐', t; end if;
    foreach r in array array['anon', 'authenticated'] loop
      if not has_table_privilege(r, 'public.' || t, 'select') then raise exception '%: % 읽기 불가', t, r; end if;
      foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
        if has_table_privilege(r, 'public.' || t, p) then raise exception '%: % 이 % 가능', t, r, p; end if;
      end loop;
    end loop;
  end loop;
  if has_function_privilege('anon', 'public.admin_set_job_premium_tier(bigint,text)', 'execute') then raise exception '비로그인이 등급 지정 함수 실행 가능'; end if;
  if position('require_admin' in pg_get_functiondef('public.admin_set_job_premium_tier(bigint,text)'::regprocedure)) = 0 then raise exception '등급 지정에 관리자 확인이 없음'; end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.local_jobs'::regclass and tgname in ('trg_job_first_published_insert', 'trg_job_first_published_update') and tgenabled <> 'D') <> 2 then raise exception '첫 공개 시각 기록 트리거가 없음'; end if;
  if exists (select 1 from public.local_jobs j where j.active and j.admin_hidden is not true and not exists (select 1 from public.job_first_published f where f.job_id = j.id)) then raise exception '공개 중인데 첫 공개 시각이 없는 공고가 있음'; end if;
end $$;
select 'PASS: home_ads_and_first_published production check' as result;
