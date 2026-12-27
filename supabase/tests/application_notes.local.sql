-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음). 20261129020000_application_notes 적용 뒤 실행 — 표·RLS·권한·정책·길이 제한이 들어갔는지만 본다.
-- 실제 접근 제어 동작(기업 본인 OK·다른 기업·구직자·비로그인 차단·지원서 삭제 시 정리)은 application_notes.pglite.test.mjs가 시험한다.
\set ON_ERROR_STOP 1
do $$
begin
  if not exists (select 1 from pg_class c where c.oid = 'public.application_notes'::regclass and c.relrowsecurity) then raise exception 'application_notes: RLS 꺼짐'; end if;
  if (select count(*) from pg_policy where polrelid = 'public.application_notes'::regclass) <> 1 then raise exception 'application_notes: 정책은 1개여야 함'; end if;
  if has_table_privilege('anon', 'public.application_notes', 'select,insert,update,delete') then raise exception 'application_notes: 비로그인 접근 권한이 있음'; end if;
  if not has_table_privilege('authenticated', 'public.application_notes', 'select,insert,update,delete') then raise exception 'application_notes: 로그인 사용자 권한(정책이 제한)이 없음'; end if;
  begin
    insert into public.applications(id, employer_id) values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f002');
    insert into public.application_notes(application_id, note) values ('00000000-0000-0000-0000-00000000f001', repeat('가', 1001));
    raise exception 'application_notes: 1001자 메모가 저장됨';
  exception when check_violation then null; end;
  begin
    insert into public.application_notes(application_id, note) values ('00000000-0000-0000-0000-00000000f001', '   ');
    raise exception 'application_notes: 빈 메모가 저장됨';
  exception when check_violation then null; end;
end $$;
select 'PASS: application_notes local' as result;
