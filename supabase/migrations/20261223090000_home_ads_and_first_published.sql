-- 메인 개편(대표 2026-12-23): ① 유료 공고 등급 A/B/C ② 공고가 처음 공개된 시각("오늘 신규" 판정용).
-- 기존 유료 지정 줄·이력은 그대로 두고 모두 A(기존 메인 상단 칸)로 본다. 공고 자체·공개 판정은 바꾸지 않는다.

-- ① 등급
alter table public.job_premium add column tier text not null default 'A' constraint job_premium_tier_check check (tier in ('A', 'B', 'C'));

-- new_tier: 'A'·'B'·'C' = 그 등급으로 지정, null = 해제(줄은 남기고 끝난 시각만 기록 — 기존과 같음).
-- 유료 중에 등급만 바꾸면 시작 시각(기간)은 그대로, 끝난 뒤 다시 지정하면 새로 시작한다.
create function public.admin_set_job_premium_tier(target_job_id bigint, new_tier text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare caller uuid := public.require_admin(); changed int;
begin
  if new_tier is not null and new_tier not in ('A', 'B', 'C') then raise exception 'unknown tier'; end if;
  if new_tier is not null then
    if not exists (select 1 from public.local_jobs where id = target_job_id) then raise exception 'job not found'; end if;
    insert into public.job_premium as p (job_id, tier) values (target_job_id, new_tier)
      on conflict (job_id) do update set tier = excluded.tier, ended_at = null,
        started_at = case when p.ended_at is null then p.started_at else now() end
      where p.ended_at is not null or p.tier <> excluded.tier;
  else
    update public.job_premium set ended_at = now() where job_id = target_job_id and ended_at is null;
  end if;
  get diagnostics changed = row_count;
  if changed > 0 then
    insert into public.admin_audit_logs(admin_user_id, action, target_type, target_id, metadata)
    values (caller, case when new_tier is null then 'job.premium_off' else 'job.premium_on' end, 'job', target_job_id::text,
      case when new_tier is null then '{}'::jsonb else jsonb_build_object('tier', new_tier) end);
  end if;
end;
$$;
revoke all on function public.admin_set_job_premium_tier(bigint, text) from public, anon;
grant execute on function public.admin_set_job_premium_tier(bigint, text) to authenticated;

-- 예전 지정 함수(지정 = A)는 같은 함수를 부른다 — 지정 규칙이 두 곳으로 갈라지지 않게.
create or replace function public.admin_set_job_premium(target_job_id bigint, premium boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.require_admin();
  if premium is null then raise exception 'premium is required'; end if;
  perform public.admin_set_job_premium_tier(target_job_id, case when premium then 'A' end);
end;
$$;

-- ② 처음 공개된 시각: 공고 하나에 한 줄, 한 번 적히면 바뀌지 않는다(숨겼다 다시 공개해도 처음 시각 그대로).
create table public.job_first_published (
  job_id bigint primary key references public.local_jobs(id) on delete cascade,
  published_at timestamptz not null default now()
);
create index job_first_published_at_idx on public.job_first_published (published_at desc);
alter table public.job_first_published enable row level security;
revoke all on table public.job_first_published from public, anon, authenticated;
grant select on table public.job_first_published to anon, authenticated;
create policy job_first_published_public_select on public.job_first_published for select to anon, authenticated using (true);

create function public.job_first_published_record()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.job_first_published(job_id) values (new.id) on conflict (job_id) do nothing;
  return null;
end;
$$;
revoke all on function public.job_first_published_record() from public, anon, authenticated;

-- 이미 있는 공고: 예전 공개 시각 기록이 없으므로 등록 시각으로 채운다(지금 비공개인 공고도 — 다시 공개될 때 신규로 잘못 보이지 않게).
insert into public.job_first_published(job_id, published_at)
select id, coalesce(created_at, now()) from public.local_jobs on conflict (job_id) do nothing;

create trigger trg_job_first_published_insert after insert on public.local_jobs
  for each row when (new.active and new.admin_hidden is not true) execute function public.job_first_published_record();
create trigger trg_job_first_published_update after update on public.local_jobs
  for each row when (new.active and new.admin_hidden is not true and (old.active is distinct from new.active or old.admin_hidden is distinct from new.admin_hidden))
  execute function public.job_first_published_record();
