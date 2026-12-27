-- 시험 DB 전용 확인: 옛 함수 7개가 없어지고, 남겨야 할 표(다시 판정 표·관리자 확정 기억표)는 그대로인지.
do $$
declare f text;
begin
 foreach f in array array[
  'public.admin_remember_confirmed_location()', 'public.admin_apply_remembered_to_new_job()',
  'public.admin_apply_remembered_to_work_location()', 'public.admin_forget_confirmed_location()',
  'public.map_r1_block_unlocated_publish()', 'public.map_r1_claim_job(bigint,uuid)', 'public.map_r1_rejudge_once()'] loop
  if to_regprocedure(f) is not null then raise exception 'orphan function still exists: %', f; end if;
 end loop;
 if to_regclass('public.map_r1_rejudge_marker') is null then raise exception 'map_r1_rejudge_marker table must stay'; end if;
 if to_regclass('public.admin_confirmed_location_memory') is null then raise exception 'admin_confirmed_location_memory table must stay'; end if;
end$$;
