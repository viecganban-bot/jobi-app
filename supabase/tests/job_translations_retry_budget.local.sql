-- 시험 DB 확인: 기존 줄은 판 tr-v1·빈 failed·빈 card로 남고, 새 칸은 공개 역할이 못 읽으며, 번역 한도 줄이 한도에서 멈추고 다음 달에 다시 센다.
do $t$
declare ok boolean; i int;
begin
  if (select version from public.job_translations where job_id = 9101 and lang = 'ko') <> 'tr-v1' then raise exception '기존 줄 판이 tr-v1이 아님'; end if;
  if (select failed from public.job_translations where job_id = 9101 and lang = 'ko') <> '{}'::jsonb then raise exception '기존 줄 failed가 비어 있지 않음'; end if;
  if (select pairs->>'Thu nhập' from public.job_translations where job_id = 9101 and lang = 'ko') <> '급여' then raise exception '기존 번역이 바뀜'; end if;
  begin update public.job_translations set version = 'v2' where job_id = 9101; raise exception 'X'; exception when check_violation then null; end;
  begin update public.job_translations set failed = '[]' where job_id = 9101; raise exception 'X'; exception when check_violation then null; end;
  begin update public.job_translations set card = '[]' where job_id = 9101; raise exception 'X'; exception when check_violation then null; end;
  if (select card from public.job_translations where job_id = 9101 and lang = 'ko') <> '{}'::jsonb then raise exception '기존 줄 card가 비어 있지 않음'; end if;
  if not has_column_privilege('anon', 'public.job_translations', 'card', 'select') then raise exception '목록 번역 칸을 공개 역할이 못 읽음'; end if;
  if has_column_privilege('anon', 'public.job_translations', 'failed', 'select') or has_column_privilege('anon', 'public.job_translations', 'version', 'select') then raise exception '새 칸이 공개됨'; end if;
  -- 한도: 시험에서는 1500 대신 3으로 낮춰 4번째에서 멈추는지 본다(운영 값은 migration 그대로).
  update public.external_api_limits set monthly_limit = 3 where api = 'anthropic_translate';
  for i in 1..3 loop if not public.external_api_reserve('anthropic_translate') then raise exception '한도 안인데 막힘 %', i; end if; end loop;
  if public.external_api_reserve('anthropic_translate') then raise exception '한도를 넘었는데 통과'; end if;
  if (select calls from public.external_api_calls where api = 'anthropic_translate') <> 3 then raise exception '횟수가 한도를 넘음'; end if;
  -- 다른 외부 API 횟수와 섞이지 않음
  if exists (select 1 from public.external_api_calls where api <> 'anthropic_translate') then raise exception '다른 API 횟수가 늘어남'; end if;
  -- 다음 달: 지난달 줄로 옮기면 이번 달은 다시 처음부터
  update public.external_api_calls set month = (month - interval '1 month')::date where api = 'anthropic_translate';
  if not public.external_api_reserve('anthropic_translate') then raise exception '다음 달인데 다시 시작 안 됨'; end if;
  update public.external_api_limits set monthly_limit = 1500 where api = 'anthropic_translate';
  delete from public.external_api_calls where api = 'anthropic_translate';
  delete from public.job_translations where job_id = 9101; delete from public.local_jobs where id = 9101;
  raise notice 'job_translations_retry_budget local check passed';
end $t$;
