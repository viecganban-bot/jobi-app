-- 기업 앱 지원자 메모(이슈 #1226, 대표 2026-11-29 승인). 지원서(applications) 하나에 기업이 남기는 비공개 메모 1개.
-- 구직자·비로그인·다른 기업에는 보이지 않는다: RLS(해당 지원서의 employer_id 본인만 읽기·쓰기)로 지키고 anon 권한은 없다.
-- 기존 지원·대화·면접 구조는 바꾸지 않는다(새 표만 추가, 기존 FK 유지). 지원서가 지워지면 메모도 함께 지워진다.
create table if not exists public.application_notes (
  application_id uuid primary key references public.applications(id) on delete cascade,
  note text not null check (char_length(btrim(note)) between 1 and 1000),
  updated_at timestamptz not null default now()
);
alter table public.application_notes enable row level security;
revoke all on public.application_notes from public, anon, authenticated;
grant select, insert, update, delete on public.application_notes to authenticated;

create policy application_notes_employer on public.application_notes for all to authenticated
  using (exists (select 1 from public.applications a where a.id = application_notes.application_id and a.employer_id = auth.uid()))
  with check (exists (select 1 from public.applications a where a.id = application_notes.application_id and a.employer_id = auth.uid()));

-- 수정 시각은 서버가 정한다(클라이언트 값 무시).
create or replace function public.application_notes_touch() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin new.updated_at := now(); return new; end $$;
revoke all on function public.application_notes_touch() from public, anon, authenticated;
create trigger trg_application_notes_touch before insert or update on public.application_notes
  for each row execute function public.application_notes_touch();
