-- 유료 공고 지정(대표 2026-12-22 "이대로 적용"): PC 메인 상단 칸에 최근 지정 순으로 놓을 공고.
-- 새 표 하나와 관리자 함수 하나만 더한다. 기존 표·공고·공개 판정은 바꾸지 않는다. 해제해도 줄은 지우지 않고 끝난 시각만 남긴다.
-- 읽기는 누구나(공고 번호·지정·해제 시각뿐), 쓰기는 관리자 함수로만.
create table public.job_premium (
  job_id bigint primary key references public.local_jobs(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
alter table public.job_premium enable row level security;
revoke all on table public.job_premium from public, anon, authenticated;
grant select on table public.job_premium to anon, authenticated;
create policy job_premium_public_select on public.job_premium for select to anon, authenticated using (true);

create function public.admin_set_job_premium(target_job_id bigint, premium boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare caller uuid := public.require_admin(); changed int;
begin
  if premium is null then raise exception 'premium is required'; end if;
  if premium then
    if not exists (select 1 from public.local_jobs where id = target_job_id) then raise exception 'job not found'; end if;
    insert into public.job_premium as p (job_id) values (target_job_id)
      on conflict (job_id) do update set started_at = now(), ended_at = null where p.ended_at is not null;
  else
    update public.job_premium set ended_at = now() where job_id = target_job_id and ended_at is null;
  end if;
  get diagnostics changed = row_count;
  if changed > 0 then
    insert into public.admin_audit_logs(admin_user_id, action, target_type, target_id, metadata)
    values (caller, case when premium then 'job.premium_on' else 'job.premium_off' end, 'job', target_job_id::text, '{}'::jsonb);
  end if;
end;
$$;
revoke all on function public.admin_set_job_premium(bigint, boolean) from public, anon;
grant execute on function public.admin_set_job_premium(bigint, boolean) to authenticated;
