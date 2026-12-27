-- 대표 2026-12-26: 둘 다 공개 중인 졸리비 같은 공고 2쌍(같은 원문·같은 매장)을 관리자 화면의 '기존 유지'와 같은 함수(job_duplicate_decide)로 정리한다. 삭제·위치·원문 변경 없음.
-- 8557·8558은 예전 파트타임 공고(7803·7804)와만 비교되어 '중복 아님'으로 정해졌고, 같은 매장의 8473·8474와는 비교되지 않았다. 비교 대상을 바로잡은 뒤 기존 유지로 정한다
-- (같은 두 글의 다른 매장 8559·8560에서 관리자가 정한 것과 같음). 승인한 내용과 다르면 전부 취소하고, 이미 비공개인 공고는 건너뛴다.
do $$
declare d record; n record; o record;
begin
  for d in select * from (values (8557, 8473), (8558, 8474)) v(job, keep) loop
    select active, duplicate_status, source_text, company_id into n from public.local_jobs where id = d.job for update;
    select active, source_text, company_id into o from public.local_jobs where id = d.keep for update;
    if n.active is distinct from true then raise notice '#%: 건너뜀(이미 비공개 또는 없음)', d.job; continue; end if;
    if o.active is distinct from true or n.duplicate_status is distinct from 'cleared' or n.company_id is distinct from o.company_id or n.company_id is null
       or nullif(btrim(n.source_text), '') is null or n.source_text is distinct from o.source_text then
      raise exception '%: #%와 #%가 승인한 내용(같은 회사·같은 원문·둘 다 공개)과 다름', 'duplicate_decisions_20261226', d.job, d.keep; end if;
    update public.local_jobs set duplicate_status = 'suspect', duplicate_of = d.keep, duplicate_reason = 'job_and_location_unclear' where id = d.job;
    raise notice '#% → %', d.job, public.job_duplicate_decide(d.job, 'duplicate');
  end loop;
end $$;
