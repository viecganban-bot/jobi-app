-- 시험 DB 준비(폐기용, 운영 아님): 앞선 판(20261111150000)의 준비와 함수를 그대로 불러 그 위에서 고친다.
do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end$$;
\i supabase/tests/map_r1_other_stores.setup.sql
\i supabase/migrations/20261111150000_map_r1_other_stores.sql
