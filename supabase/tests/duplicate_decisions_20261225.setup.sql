-- 시험 DB 준비(폐기용, 운영 접근 없음): 실제 중복 판정 함수·트리거 위에 의심 11건과 기존 공고 8건. 8408은 관리자가 이미 '중복 아님'으로 정한 경우.
\i supabase/tests/dedupe_partial_posted.setup.sql
\i supabase/migrations/20261220120000_dedupe_partial_posted.sql
insert into public.local_jobs(id, company, location, active)
  select x, 'CTY ' || x, 'Bắc Ninh', x in (7544, 7545, 8278, 8251, 8409, 8452, 7803, 7804)
    from unnest(array[7544, 7545, 8278, 8251, 8409, 8452, 7803, 7804, 8475, 8476, 8407, 8387, 8450, 8496, 8473, 8474, 7802, 8279, 8408]) x;
update public.local_jobs j set duplicate_status = 'suspect', duplicate_of = v.prev, duplicate_reason = 'job_unclear'
  from (values (8475, 7544), (8476, 7545), (8407, 8278), (8387, 8251), (8450, 8409), (8496, 8452), (8473, 7803), (8474, 7804), (7802, 7545), (8279, 8278), (8408, 8278)) v(job, prev)
 where j.id = v.job;
select public.job_duplicate_decide(8408, 'not_duplicate');
