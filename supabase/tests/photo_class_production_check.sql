-- 운영 점검(읽기 전용): 사진 분류 칸(대표 2026-12-14). 칸·모양 검사·공개 조회 권한이 있고 수정 권한은 없으며, 판정 칸 입구가 photo_class를 받는다. 데이터는 읽지 않는다.
do $check$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'local_jobs'
                   and column_name = 'photo_class' and data_type = 'jsonb' and is_nullable = 'YES') then raise exception '사진 분류 칸(jsonb, null 허용) 없음'; end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.local_jobs'::regclass and conname = 'local_jobs_photo_class_shape') then raise exception '사진 분류 모양 검사 없음'; end if;
  if not has_column_privilege('anon', 'public.local_jobs', 'photo_class', 'select') then raise exception '사진 분류 공개 조회 안 됨'; end if;
  if has_column_privilege('anon', 'public.local_jobs', 'photo_class', 'update') or has_column_privilege('authenticated', 'public.local_jobs', 'photo_class', 'update') then raise exception '공개 역할이 사진 분류를 고칠 수 있음'; end if;
  if position('photo_class' in pg_get_functiondef('public.job_judgment_write(bigint, jsonb)'::regprocedure)) = 0 then raise exception '판정 칸 입구가 photo_class를 받지 않음'; end if;
  raise notice 'photo_class production check passed';
end $check$;
