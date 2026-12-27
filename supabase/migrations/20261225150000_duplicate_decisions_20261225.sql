-- 대표 2026-12-25: 중복 의심 11건의 결정을 관리자 화면 버튼과 같은 함수(job_duplicate_decide)로 한 번에 처리한다. 삭제·위치·원문 변경 없음.
-- 신규 유지 6건(신규가 공개되면 기존은 비공개) / 중복 아님 3건(둘 다 유지) / 기존 유지 2건(신규 제외). 공개 여부는 다른 공개 규정이 그대로 판정한다.
-- 이미 관리자 화면에서 결정한 공고는 건너뛰고, 비교한 기존 공고가 승인한 내용과 다르면 전부 취소한다.
do $$
declare d record; st text; other bigint;
begin
  for d in select * from (values
      (8475, 7544, 'keep_new'), (8476, 7545, 'keep_new'), (8407, 8278, 'keep_new'), (8387, 8251, 'keep_new'), (8450, 8409, 'keep_new'), (8496, 8452, 'keep_new'),
      (8473, 7803, 'not_duplicate'), (8474, 7804, 'not_duplicate'), (7802, 7545, 'not_duplicate'),
      (8279, 8278, 'duplicate'), (8408, 8278, 'duplicate')) v(job, prev, decision) loop
    select duplicate_status, duplicate_of into st, other from public.local_jobs where id = d.job;
    if not found or st is distinct from 'suspect' then raise notice '#%: 건너뜀(%)', d.job, coalesce(st, '없음'); continue; end if;
    if other is distinct from d.prev then raise exception 'duplicate_decisions: #%의 비교 공고가 승인한 내용과 다름(% / %)', d.job, other, d.prev; end if;
    raise notice '#% → %', d.job, public.job_duplicate_decide(d.job, d.decision);
  end loop;
end $$;
