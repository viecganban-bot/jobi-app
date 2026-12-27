do $t$ declare got bigint[]; begin
 if (select count(*) from public.map_r1_claim_job_v2(992001, gen_random_uuid(), false)) <> 1 then raise exception 'save-time placeholder must be claimable right away'; end if;
 if (select count(*) from public.map_r1_claim_job_v2(992002, gen_random_uuid(), true)) <> 0 then raise exception 'really deferred (quota) within an hour must stay skipped, even when forced'; end if;
 if (select count(*) from public.map_r1_claim_job_v2(992003, gen_random_uuid(), false)) <> 1 then raise exception 'really deferred older than an hour must stay claimable'; end if;
 if (select count(*) from public.map_r1_claim_job_v2(992004, gen_random_uuid(), false)) <> 0 then raise exception 'done must not be re-claimed'; end if;
 select array_agg(job_id order by job_id) into got from public.map_r1_claim_batch(10, gen_random_uuid());
 if got is distinct from array[992001,992003,992004]::bigint[] then raise exception 'batch must take the placeholder and skip only the recent real deferral, got %', got; end if;
end $t$;
