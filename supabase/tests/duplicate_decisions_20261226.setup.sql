-- 시험 DB 준비(폐기용, 운영 접근 없음): 실제 중복 판정 함수·트리거 위에 졸리비 2쌍(둘 다 공개)과 파트타임 공고 2건, 다른 매장 1건.
\i supabase/tests/dedupe_partial_posted.setup.sql
\i supabase/migrations/20261220120000_dedupe_partial_posted.sql
alter table public.local_jobs add column if not exists source_text text;
insert into public.job_companies(id, core) overriding system value values (9091, 'jollibeetest');
insert into public.local_jobs(id, company, location, active, source_text)
  select x, 'JOLLIBEE', 'Bắc Ninh', true, case when x < 8000 then 'part-time' else 'Nhân viên Bếp 8 - 10 triệu' end
    from unnest(array[7803, 7804, 8473, 8474, 8475, 8557, 8558]) x;
update public.local_jobs set company_id = 9091, duplicate_status = 'cleared', duplicate_of = case when id in (8473, 8557) then 7803 else 7804 end,
       duplicate_reason = 'job_and_location_unclear:admin_not_duplicate', active = true where id in (8473, 8474, 8475, 8557, 8558);
