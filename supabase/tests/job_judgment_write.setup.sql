-- 시험 DB 준비(폐기용): 빈 시험 DB의 local_jobs에 판정 칸·내용 칸을 더하고, 이 함수가 쓰는 기존 내용 해시 함수(20261101110000)를 먼저 적용한다.
alter table public.local_jobs add column if not exists origin text;
alter table public.local_jobs add column if not exists title text;
alter table public.local_jobs add column if not exists description text;
alter table public.local_jobs add column if not exists active boolean not null default true;
alter table public.local_jobs add column if not exists admin_hidden boolean not null default false;
alter table public.local_jobs add column if not exists ocr_check jsonb;
alter table public.local_jobs add column if not exists ocr_text text;
alter table public.local_jobs add column if not exists representative_image_id text;
alter table public.local_jobs add column if not exists company_id bigint;
alter table public.local_jobs add column if not exists company_branch_id bigint;
alter table public.local_jobs add column if not exists shuttle_bus boolean;
alter table public.local_jobs add column if not exists dormitory boolean;
alter table public.local_jobs add column if not exists meal_provided boolean;
\i supabase/migrations/20261101110000_job_inspect_content_hash.sql
