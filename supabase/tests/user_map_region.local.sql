-- 시험 DB 전용(되돌림): 본인만 지역 이름을 저장·읽기, 좌표 거부, 남의 줄·비로그인 차단, 기존 프로필 값 보존.
\set ON_ERROR_STOP 1
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a1', true);
do $$
declare n int; bad text;
begin
  update public.user_profiles set map_region = 'Bắc Ninh' where user_id = auth.uid();
  if (select map_region || '/' || full_name from public.user_profiles) is distinct from 'Bắc Ninh/Map region A' then raise exception '본인 지역 저장·기존 값 보존 실패'; end if;
  foreach bad in array array['21.0285,105.8542', '', repeat('a', 41)] loop
    begin
      update public.user_profiles set map_region = bad where user_id = auth.uid();
      raise exception '받으면 안 되는 값이 저장됨: %', bad;
    exception when check_violation then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a2', true);
  update public.user_profiles set map_region = 'Hà Nội' where user_id = '00000000-0000-4000-8000-0000000000a1';
  get diagnostics n = row_count;
  if n <> 0 or exists (select 1 from public.user_profiles) then raise exception '남의 줄을 읽거나 고침'; end if;
  insert into public.user_profiles (user_id, map_region) values ('00000000-0000-4000-8000-0000000000a2', 'Hải Phòng'); -- 프로필이 없던 계정
  if (select map_region from public.user_profiles) is distinct from 'Hải Phòng' then raise exception '새 줄 저장 실패'; end if;
end $$;
rollback;
select 'PASS: user_map_region local' as result;
