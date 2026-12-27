-- 운영 점검(읽기 전용): 번역 표의 판·버린 줄 칸과 번역 AI 월 한도 줄(대표 2026-12-15). 새 칸은 공개 역할이 읽지 못한다. 공고 데이터는 읽지 않는다.
do $check$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_translations' and column_name = 'version' and is_nullable = 'NO') then raise exception '번역 판 칸 없음'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_translations' and column_name = 'failed' and is_nullable = 'NO') then raise exception '버린 줄 칸 없음'; end if;
  if has_column_privilege('anon', 'public.job_translations', 'failed', 'select') or has_column_privilege('anon', 'public.job_translations', 'version', 'select')
     or has_column_privilege('authenticated', 'public.job_translations', 'failed', 'select') then raise exception '번역 비공개 칸이 공개됨'; end if;
  if not has_column_privilege('anon', 'public.job_translations', 'card', 'select') then raise exception '번역 공개 조회 안 됨'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_translations' and column_name = 'card' and is_nullable = 'NO') then raise exception '목록 번역 칸 없음'; end if;
  if coalesce((select monthly_limit from public.external_api_limits where api = 'anthropic_translate'), 0) <= 0 then raise exception '번역 AI 월 한도 없음'; end if;
  raise notice 'job_translations_retry_budget production check passed';
end $check$;
