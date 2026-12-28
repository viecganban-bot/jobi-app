-- Lee 2026-12-28: 메인 맨 위 「Việc làm nổi bật」 자리만 유료(1주 500.000đ·2주 900.000đ), 나머지는 무료.
-- 입금을 확인한 관리자만 올리고 내린다. 공고 표(local_jobs)에 칸을 더하면 고용주가 등록·수정 입구로 스스로 켤 수 있어 표를 나눈다.
-- 새 표 1개 + 관리자 함수 1개만 추가. 기존 표·정책·공고는 바꾸지 않는다. 전제 누락은 RAISE로 전체 취소.
do $pre$
begin
  if to_regclass('public.local_jobs') is null then raise exception 'featured_placements: local_jobs 없음'; end if;
  if to_regclass('public.admin_audit_logs') is null then raise exception 'featured_placements: admin_audit_logs 없음'; end if;
  if to_regprocedure('public.require_admin()') is null then raise exception 'featured_placements: require_admin() 없음'; end if;
  if to_regclass('public.featured_placements') is not null then raise exception 'featured_placements: 이미 있음'; end if;
end $pre$;

create table public.featured_placements (
  id bigint generated always as identity primary key,
  job_id bigint references public.local_jobs(id) on delete set null,  -- 공고를 지워도 판매 기록은 남긴다
  weeks int not null check (weeks in (1, 2)),
  amount_vnd int not null check (amount_vnd > 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (ends_at >= starts_at)
);
create index featured_placements_job_idx on public.featured_placements(job_id, ends_at);
comment on table public.featured_placements is '메인 맨 위 유료 자리(Lee 2026-12-28). 쓰기는 admin_feature_job()만, 공개는 노출 중인 공고 번호·기간만.';

alter table public.featured_placements enable row level security;
revoke all on table public.featured_placements from public, anon, authenticated;
create policy featured_placements_live_select on public.featured_placements for select to anon, authenticated
  using (starts_at <= now() and ends_at > now());
grant select (job_id, starts_at, ends_at) on public.featured_placements to anon, authenticated;  -- 금액·담당자는 비공개

-- p_weeks 1·2 = 입금 확인 뒤 올리기(이미 노출 중이면 끝나는 날부터 이어 붙임), 0 = 지금 내리기. 돌려주는 값 = 노출 종료일(내리면 null).
create function public.admin_feature_job(p_job_id bigint, p_weeks int) returns timestamptz
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  caller uuid := public.require_admin();
  max_slots constant int := 4;  -- PC 첫 줄이 4칸이라 4건까지만 판다(더 팔면 PC에서 안 보임)
  start_at timestamptz;
  end_at timestamptz;
  price int;
begin
  if p_weeks is null or p_weeks not in (0, 1, 2) then raise exception 'weeks must be 0, 1 or 2'; end if;
  perform pg_advisory_xact_lock(hashtext('public.featured_placements'));  -- 동시에 눌러도 자리 수를 넘지 않게
  if p_weeks = 0 then  -- 기록은 지우지 않고 끝난 것으로만
    update public.featured_placements set starts_at = least(starts_at, now()), ends_at = now() where job_id = p_job_id and ends_at > now();
  else
    if not exists (select 1 from public.local_jobs where id = p_job_id and active and not admin_hidden) then
      raise exception 'job is not public';
    end if;
    if not exists (select 1 from public.featured_placements where job_id = p_job_id and ends_at > now())
       and (select count(distinct job_id) from public.featured_placements where ends_at > now()) >= max_slots then
      raise exception 'all % featured slots are taken', max_slots;
    end if;
    price := case p_weeks when 1 then 500000 else 900000 end;
    select greatest(now(), max(ends_at)) into start_at from public.featured_placements where job_id = p_job_id;
    start_at := coalesce(start_at, now());
    end_at := start_at + make_interval(days => 7 * p_weeks);
    insert into public.featured_placements(job_id, weeks, amount_vnd, starts_at, ends_at, created_by)
      values (p_job_id, p_weeks, price, start_at, end_at, caller);
  end if;
  insert into public.admin_audit_logs(admin_user_id, action, target_type, target_id, metadata)
    values (caller, case when p_weeks = 0 then 'job.unfeature' else 'job.feature' end, 'job', p_job_id::text,
      jsonb_build_object('weeks', p_weeks, 'amount_vnd', price, 'ends_at', end_at));
  return end_at;
end $$;
revoke all on function public.admin_feature_job(bigint, int) from public, anon;
grant execute on function public.admin_feature_job(bigint, int) to authenticated;  -- 함수 안 require_admin()이 관리자만 통과
