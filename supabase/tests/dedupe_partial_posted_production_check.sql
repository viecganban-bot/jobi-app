-- 읽기 전용 운영 점검(데이터 변경 없음): 일부 직무 겹침·게시일 불확실은 자동 교체하지 않고 관리자 확인(대표 2026-12-20 가안·A안).
\set ON_ERROR_STOP 1
do $check$
declare d text := pg_get_functiondef('dedupe_private.verdict(bigint)'::regprocedure);
begin
  if position('partial_role_overlap:' in d) = 0 then raise exception '일부 직무 겹침 관리자 확인 없음'; end if;
  if position('posted_unclear' in d) = 0 or position('o.my_posted <> o.posted' in d) = 0 then raise exception '게시일 불확실 관리자 확인 없음'; end if;
  if position('same_job_branch_latest_post' in d) = 0 or position('same_job_branch_newer_existing' in d) = 0
     or position('me.employer = j.employer' in d) = 0 or position('j.source_url = me.source_url' in d) = 0 then
    raise exception '기존 최신 공고 우선·실제 근무지·같은 글 형제 판정 없음';
  end if;
end $check$;
select 'PASS: dedupe_partial_posted production check' as result;
