-- 읽기 전용. 실제 판정·공개 순서는 폐기용 DB에서 검증한다.
do $check$
declare d text := pg_get_functiondef('dedupe_private.verdict(bigint)'::regprocedure);
begin
  if position('me.employer = j.employer' in d) = 0 or position('me.branch = j.branch' in d) = 0
     or position('nullif(btrim(me.source_url)' in d) = 0 or position('j.source_url = me.source_url' in d) = 0
     or position('same_job_branch_latest_post' in d) = 0 then
    raise exception '근무 회사·지점 판정 또는 원문 URL 누락 보호 없음';
  end if;
end $check$;
