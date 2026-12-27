-- 읽기 전용 점검(데이터 변경 없음): 지도 지역 칸은 숫자(좌표)를 거부하고, 비로그인은 못 읽으며, 로그인 사용자는 정책(본인 줄) 안에서 읽고 고친다.
\set ON_ERROR_STOP 1
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.user_profiles'::regclass and conname = 'user_profiles_map_region_name' and convalidated) then raise exception 'user_map_region: 좌표 차단 제약이 없음'; end if;
  if has_column_privilege('anon', 'public.user_profiles', 'map_region', 'select') or has_column_privilege('anon', 'public.user_profiles', 'map_region', 'update') then raise exception 'user_map_region: 비로그인이 접근 가능'; end if;
  if not has_column_privilege('authenticated', 'public.user_profiles', 'map_region', 'select') or not has_column_privilege('authenticated', 'public.user_profiles', 'map_region', 'update') then raise exception 'user_map_region: 로그인 사용자가 못 씀'; end if;
  if has_column_privilege('authenticated', 'public.user_profiles', 'user_id', 'update') then raise exception 'user_map_region: 소유 칸을 고칠 수 있음'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.user_profiles'::regclass) then raise exception 'user_map_region: RLS 꺼짐'; end if;
end $$;
select 'PASS: user_map_region production check' as result;
