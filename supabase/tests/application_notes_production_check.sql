-- 읽기 전용 운영 점검(데이터 변경·메모 내용 조회 없음): 지원자 메모 표의 RLS·권한·정책(이슈 #1226).
\set ON_ERROR_STOP 1
do $$
begin
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'application_notes' and c.relrowsecurity) then raise exception 'application_notes 표 없음 또는 RLS 꺼짐'; end if;
  if has_table_privilege('anon', 'public.application_notes', 'select,insert,update,delete') then raise exception 'application_notes: 비로그인 접근 권한이 있음'; end if;
  if (select count(*) from pg_policy where polrelid = 'public.application_notes'::regclass) <> 1 then raise exception 'application_notes: 정책은 1개여야 함'; end if;
  if position('employer_id' in (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid = 'public.application_notes'::regclass)) = 0 then raise exception 'application_notes: 기업 본인 조건이 없음'; end if;
  if has_function_privilege('anon', 'public.application_notes_touch()', 'execute') then raise exception 'application_notes_touch가 비로그인에 열려 있음'; end if;
end $$;
select 'PASS: application_notes production check' as result;
