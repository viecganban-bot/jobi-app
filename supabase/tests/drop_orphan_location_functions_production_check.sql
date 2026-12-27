-- 읽기 전용(공고 번호·건수 고정 없음): 쓰지 않는 옛 위치 함수 7개가 없어졌고, 표와 지금 쓰는 처리권(_v2)은 남았는지.
do $$
declare f text; left_job boolean;
begin
 foreach f in array array[
  'public.admin_remember_confirmed_location()', 'public.admin_apply_remembered_to_new_job()',
  'public.admin_apply_remembered_to_work_location()', 'public.admin_forget_confirmed_location()',
  'public.map_r1_block_unlocated_publish()', 'public.map_r1_claim_job(bigint,uuid)', 'public.map_r1_rejudge_once()'] loop
  if to_regprocedure(f) is not null then raise exception 'orphan function still exists: %', f; end if;
 end loop;
 if to_regclass('public.map_r1_rejudge_marker') is null then raise exception 'map_r1_rejudge_marker table must stay'; end if;
 if to_regclass('cron.job') is not null then
  execute 'select exists(select 1 from cron.job where jobname = ''map-r1-rejudge-once'' or command like ''%map_r1_rejudge_once%'')' into strict left_job;
  if left_job then raise exception 'cron job still calls map_r1_rejudge_once'; end if;
 end if;
end$$;
