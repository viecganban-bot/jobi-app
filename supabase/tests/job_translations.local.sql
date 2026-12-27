-- 20261215160000_job_translations.sql 시험(폐기용 DB): 공개 공고의 번역만 공개 역할이 읽고, 비공개·관리자 숨김 공고의 번역은 안 보이며,
-- 공개 역할은 쓰지 못하고, 모양이 틀린 줄(언어·지문·pairs)은 거부되며, 공고 표는 바뀌지 않는다.
insert into public.local_jobs (id, active, admin_hidden) values (9501, true, false), (9502, false, false), (9503, true, true) on conflict (id) do nothing;
insert into public.job_translations (job_id, lang, title, pairs, source_hash, model) values
  (9501, 'ko', '서빙 직원 모집', '{"Tuyển phục vụ":"서빙 모집"}', 'abcdef0123456789', 'm'),
  (9501, 'en', 'Hiring servers', '{}', 'abcdef0123456789', 'm'),
  (9502, 'ko', '비공개', '{}', 'abcdef0123456789', 'm'),
  (9503, 'ko', '숨김', '{}', 'abcdef0123456789', 'm');
do $t$
declare n integer; ok boolean;
begin
  -- 1) 모양 검사
  ok := false; begin insert into public.job_translations (job_id, lang, source_hash, model) values (9501, 'ja', 'abcdef0123456789', 'm'); exception when check_violation then ok := true; end;
  if not ok then raise exception '1a: 다른 언어 거부'; end if;
  ok := false; begin insert into public.job_translations (job_id, lang, source_hash, model) values (9502, 'en', 'not-a-hash', 'm'); exception when check_violation then ok := true; end;
  if not ok then raise exception '1b: 지문 모양 거부'; end if;
  ok := false; begin insert into public.job_translations (job_id, lang, pairs, source_hash, model) values (9502, 'en', '[]', 'abcdef0123456789', 'm'); exception when check_violation then ok := true; end;
  if not ok then raise exception '1c: pairs는 객체'; end if;
  ok := false; begin insert into public.job_translations (job_id, lang, source_hash, model) values (999999, 'en', 'abcdef0123456789', 'm'); exception when foreign_key_violation then ok := true; end;
  if not ok then raise exception '1d: 없는 공고 거부'; end if;
  -- 2) 권한: 공개 역할은 읽기(칸 4개)만, 쓰기·지문·모델 칸 읽기 없음
  if not has_column_privilege('anon', 'public.job_translations', 'pairs', 'select') then raise exception '2a: 공개 조회 없음'; end if;
  if has_column_privilege('anon', 'public.job_translations', 'source_hash', 'select') then raise exception '2b: 지문 칸은 공개 안 함'; end if;
  if has_table_privilege('anon', 'public.job_translations', 'insert') or has_table_privilege('authenticated', 'public.job_translations', 'update')
     or has_table_privilege('anon', 'public.job_translations', 'delete') then raise exception '2c: 공개 쓰기 금지'; end if;
end $t$;
-- 3) 공개 역할로 읽기: 공개 공고(9501)의 두 줄만
set role anon;
do $a$ declare n integer; begin
  select count(*) into n from public.job_translations;
  if n <> 2 then raise exception '3a: 공개 공고 번역만 보여야 함(보인 줄 %)', n; end if;
  if exists (select 1 from public.job_translations where job_id in (9502, 9503)) then raise exception '3b: 비공개·숨김 공고 번역이 보임'; end if;
  begin insert into public.job_translations (job_id, lang, source_hash, model) values (9501, 'ko', 'abcdef0123456789', 'x'); raise exception '3c: 공개 역할이 씀';
  exception when insufficient_privilege then null; end;
end $a$;
reset role;
-- 4) 공고 표는 그대로(새 칸 없음)
do $c$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'local_jobs' and column_name like '%transl%') then raise exception '4: 공고 표에 칸이 생김'; end if;
  delete from public.job_translations where job_id in (9501, 9502, 9503);
  delete from public.local_jobs where id in (9501, 9502, 9503);
end $c$;
