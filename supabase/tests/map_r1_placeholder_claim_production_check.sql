-- 20261211130000: 등록 순간의 위치 대기 자리표(찾은 적 없음)가 처리권의 '미뤄진 줄 1시간 대기'에 걸리지 않는지 확인.
do $t$ declare fn regprocedure; c text; begin
 foreach fn in array array['public.map_r1_claim_job_v2(bigint,uuid,boolean)'::regprocedure, 'public.map_r1_claim_batch(integer,uuid)'::regprocedure] loop
  c := pg_get_functiondef(fn);
  if position('r.state=''deferred'' and r.updated_at > now()-interval ''1 hour''' in c) > 0 then raise exception '% still skips the save-time placeholder', fn; end if;
  if position('r.state=''deferred'' and r.provider_result is not null and r.updated_at > now()-interval ''1 hour''' in c) = 0 then raise exception '% deferred wait condition missing', fn; end if;
  if has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute') then raise exception '% exposed', fn; end if;
 end loop;
end $t$;
