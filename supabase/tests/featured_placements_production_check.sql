-- 운영 점검(읽기 전용): 유료 자리 표 권한(Lee 2026-12-28).
do $check$
declare r text; p text;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.featured_placements'::regclass) then raise exception '유료 자리 표 RLS 꺼짐'; end if;
  foreach r in array array['anon', 'authenticated'] loop
    foreach p in array array['insert', 'update', 'delete'] loop
      if has_table_privilege(r, 'public.featured_placements', p) or (p <> 'delete' and has_any_column_privilege(r, 'public.featured_placements', p)) then raise exception '% 가 유료 자리를 직접 % 할 수 있음', r, p; end if;
    end loop;
    if has_column_privilege(r, 'public.featured_placements', 'amount_vnd', 'select') then raise exception '% 가 금액을 읽을 수 있음', r; end if;
    if not has_column_privilege(r, 'public.featured_placements', 'job_id', 'select') then raise exception '% 가 노출 공고를 읽을 수 없음', r; end if;
  end loop;
  if has_function_privilege('anon', 'public.admin_feature_job(bigint,int)', 'execute') then raise exception '비회원이 유료 자리 함수를 부를 수 있음'; end if;
  raise notice 'featured_placements production check passed';
end $check$;
