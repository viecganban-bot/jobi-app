-- 시험 DB 준비(폐기용): 번역 표(앞 migration)와 외부 API 월 한도 장치(2026-11-07 migration과 같은 표·함수)를 만든다. 운영에는 이미 있다.
\i supabase/tests/job_translations.setup.sql
\i supabase/migrations/20261215160000_job_translations.sql
create table if not exists public.external_api_limits (api text primary key check (api ~ '^[a-z_]+$'), monthly_limit integer not null check (monthly_limit >= 0), note text not null);
create table if not exists public.external_api_calls (api text not null references public.external_api_limits(api), month date not null, calls integer not null default 0 check (calls >= 0), primary key (api, month));
create or replace function public.external_api_reserve(p_api text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare lim integer; m date := date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date; n integer;
begin
  select monthly_limit into lim from public.external_api_limits where api = p_api;
  if lim is null then raise exception 'external_api_reserve: 모르는 API %', p_api; end if;
  insert into public.external_api_calls (api, month, calls) values (p_api, m, 1)
    on conflict (api, month) do update set calls = external_api_calls.calls + 1
    where external_api_calls.calls < lim
  returning calls into n;
  return n is not null and n <= lim;
end $$;
insert into public.local_jobs (id, active, admin_hidden) values (9101, true, false) on conflict do nothing;
insert into public.job_translations (job_id, lang, title, pairs, source_hash, model) values (9101, 'ko', '제목', '{"Thu nhập":"급여"}', 'abcdef0123456789', 'm')
  on conflict do nothing;
