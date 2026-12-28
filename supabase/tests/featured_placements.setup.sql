-- 시험 DB 준비(폐기용): 앞선 migration에 있는 공고 칸·관리자 확인 함수의 대역.
alter table public.local_jobs add column if not exists active boolean default true;
alter table public.local_jobs add column if not exists admin_hidden boolean default false;
create or replace function public.require_admin() returns uuid language plpgsql stable as $$
begin
  if coalesce(current_setting('test.admin', true), '') <> 'on' then raise exception 'admin access required' using errcode = '42501'; end if;
  return '00000000-0000-0000-0000-000000000001'::uuid;
end $$;
grant usage on schema public to anon, authenticated;
