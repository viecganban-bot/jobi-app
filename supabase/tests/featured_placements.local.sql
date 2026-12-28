-- 시험 DB 확인: 관리자만 올리기, 1주·2주 금액·기간, 이어 붙이기, 4자리 한도, 내리기, 비공개 공고 거부, 공개 범위. 끝나면 되돌린다.
begin;
insert into public.local_jobs(id, company, active, admin_hidden)
  select 990000 + g, 'T' || g, g <> 6, false from generate_series(1, 6) g;
do $t$
declare e1 timestamptz; e2 timestamptz; n int;
begin
  begin perform public.admin_feature_job(990001, 1); raise exception 'FAIL 관리자 아님인데 통과';
  exception when insufficient_privilege then null; end;
  perform set_config('test.admin', 'on', true);
  e1 := public.admin_feature_job(990001, 1);
  if e1 <> now() + interval '7 days' then raise exception 'FAIL 1주 기간 %', e1; end if;
  e2 := public.admin_feature_job(990001, 2);
  if e2 <> e1 + interval '14 days' then raise exception 'FAIL 이어 붙이기 %', e2; end if;
  if (select array_agg(amount_vnd order by id) from public.featured_placements where job_id = 990001) <> array[500000, 900000] then raise exception 'FAIL 금액'; end if;
  begin perform public.admin_feature_job(990006, 1); raise exception 'FAIL 비공개 공고 통과';
  exception when raise_exception then if sqlerrm <> 'job is not public' then raise; end if; end;
  begin perform public.admin_feature_job(990001, 3); raise exception 'FAIL 3주 통과';
  exception when raise_exception then if sqlerrm not like 'weeks must%' then raise; end if; end;
  perform public.admin_feature_job(990000 + g, 1) from generate_series(2, 4) g;
  begin perform public.admin_feature_job(990005, 1); raise exception 'FAIL 5번째 자리 통과';
  exception when raise_exception then if sqlerrm not like 'all 4 featured%' then raise; end if; end;
  perform public.admin_feature_job(990001, 1);  -- 노출 중인 공고는 자리가 차도 연장 가능
  if public.admin_feature_job(990001, 0) is not null then raise exception 'FAIL 내리기 값'; end if;
  select count(*) into n from public.featured_placements where job_id = 990001 and ends_at > now();
  if n <> 0 then raise exception 'FAIL 내린 뒤에도 노출 %', n; end if;
  select count(*) into n from public.featured_placements where job_id = 990001;
  if n <> 3 then raise exception 'FAIL 판매 기록이 사라짐 %', n; end if;
  perform public.admin_feature_job(990005, 1);
  delete from public.local_jobs where id = 990005;
  if not exists (select 1 from public.featured_placements where job_id is null) then raise exception 'FAIL 공고 삭제 뒤 기록'; end if;
end $t$;
set local role anon;
do $t$
declare n int;
begin
  select count(job_id) into n from public.featured_placements;
  if n <> 3 then raise exception 'FAIL 비회원에게 보이는 노출 공고 % (3이어야 함)', n; end if;
  begin perform amount_vnd from public.featured_placements; raise exception 'FAIL 금액 공개';
  exception when insufficient_privilege then null; end;
  begin insert into public.featured_placements(job_id, weeks, amount_vnd, ends_at, created_by) values (1, 1, 1, now(), gen_random_uuid()); raise exception 'FAIL 비회원 쓰기';
  exception when insufficient_privilege then null; end;
end $t$;
rollback;
