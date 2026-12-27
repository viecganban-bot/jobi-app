-- 시험 DB 준비(폐기용): 평가 잠금까지 실제 migration으로 올리고, 외부 API 한도 표는 필요한 칸만 둔다.
\i supabase/tests/community_review_lock.setup.sql
\i supabase/migrations/20261227090000_community_review_lock.sql
create table if not exists public.external_api_limits (api text primary key check (api ~ '^[a-z_]+$'), monthly_limit integer not null, note text not null);
