-- 운영 점검(읽기 전용): 최신 공고 우선 중복 판정(대표 2026-12-18)이 기존 판정 함수에 들어갔고, 새 칸은 비공개, 소급 처리 없음.
do $check$
declare d text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'local_jobs' and column_name = 'occupation_roles')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'local_jobs' and column_name = 'source_posted_on') then
    raise exception '직무 목록·원문 게시일 칸 없음';
  end if;
  if has_column_privilege('anon', 'public.local_jobs', 'occupation_roles', 'select') or has_column_privilege('anon', 'public.local_jobs', 'source_posted_on', 'select')
     or has_column_privilege('authenticated', 'public.local_jobs', 'occupation_roles', 'select') or has_column_privilege('authenticated', 'public.local_jobs', 'source_posted_on', 'select') then
    raise exception '새 칸이 공개 조회에 보임';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.local_jobs'::regclass and tgname = 'trg_zzzzz_duplicate_replace' and not tgisinternal)
     or not exists (select 1 from pg_trigger where tgrelid = 'public.local_jobs'::regclass and tgname = 'trg_zzzzz_duplicate_hold' and not tgisinternal) then
    raise exception '중복 비공개·교체 장치 없음';
  end if;
  d := pg_get_functiondef('dedupe_private.verdict(bigint)'::regprocedure);
  if position('same_job_branch_latest_post' in d) = 0 or position('occupation_roles' in d) = 0 or position('company_branch_id' in d) = 0 then
    raise exception '중복 판정 함수가 최신 공고 우선 판정이 아님';
  end if;
  if position('keep_new' in pg_get_functiondef('public.job_duplicate_decide(bigint,text)'::regprocedure)) = 0 then
    raise exception '관리자 신규 유지 결정 없음';
  end if;
  if has_function_privilege('anon', 'public.job_duplicate_decide(bigint,text)', 'execute') then raise exception '관리자 결정이 외부에 열림'; end if;
  -- 교체된 공고는 공개되지 않는다
  if exists (select 1 from public.local_jobs where duplicate_status = 'duplicate' and active) then raise exception '중복·교체된 공고가 공개 중'; end if;
  -- 기존 공고 일괄 재처리 없음: 이번 판정 상태는 직무 목록이 있는 새 공고(또는 관리자 결정)에서만 생긴다
  if exists (select 1 from public.local_jobs where duplicate_status = 'cleared' and duplicate_reason = 'same_job_branch_latest_post' and occupation_roles is null) then
    raise exception '직무 목록 없는 공고가 자동 교체로 판정됨';
  end if;
  raise notice 'latest_posting_dedupe production check passed';
end $check$;
