-- 공고 내용 번역 저장 표(대표 2026-12-15 "번역은 그냥 같이해", "베트남 사이트는 하이쿠"). 설계: src/lib/jobTranslation.ts, 실행기 scripts/translate/job-translate.mjs.
-- 1단계(고정 사전, src/lib/i18n.tsx)가 못 바꾸는 공고 글(제목·상세요강 줄·자유 서술 칸)의 한국어·영어 번역을 미리 저장한다. 화면은 저장된 번역만 읽는다.
-- 공고 표(local_jobs)·위치 원본은 바꾸지 않는다(새 칸·트리거·함수 없음). 새 표 하나:
--   job_id + lang(ko|en) 한 줄, title = 카드 제목 번역(목록용), pairs = {베트남어 화면 글자: 번역} 짝(상세용), source_hash = 원문 지문(같으면 다시 번역 안 함), model.
-- 공개 조회는 그 공고를 볼 수 있을 때만(job_work_locations_public_select와 같은 local_job_is_visible 판정). 공개 역할은 쓰기 권한 없음 — 쓰기는 번역 실행기(DB 열쇠)만.
-- 기존 데이터 변화 없음(빈 표로 시작).
do $pre$
begin
  if to_regclass('public.local_jobs') is null then raise exception 'job_translations: local_jobs 없음'; end if;
  if to_regprocedure('public.local_job_is_visible(boolean, boolean, uuid)') is null then raise exception 'job_translations: local_job_is_visible 없음'; end if;
  if to_regclass('public.job_translations') is not null then raise exception 'job_translations: 이미 적용됨'; end if;
end $pre$;

create table public.job_translations (
  job_id bigint not null references public.local_jobs(id) on delete cascade,
  lang text not null check (lang in ('ko', 'en')),
  title text check (title is null or length(title) <= 1000),
  pairs jsonb not null default '{}'::jsonb check (jsonb_typeof(pairs) = 'object'),
  source_hash text not null check (source_hash ~ '^[0-9a-f]{16,64}$'),
  model text not null check (length(model) between 1 and 100),
  updated_at timestamptz not null default now(),
  primary key (job_id, lang)
);
comment on table public.job_translations is '공고 내용 번역(대표 2026-12-15): 한국어·영어. title = 카드 제목, pairs = {베트남어 화면 글자: 번역}. 번역 실행기(job-translate.yml)만 쓴다. 번호·숫자가 바뀐 번역은 저장 전에 버린다(src/lib/jobTranslation.ts).';

alter table public.job_translations enable row level security;
revoke all on public.job_translations from public, anon, authenticated;
grant select (job_id, lang, title, pairs) on public.job_translations to anon, authenticated;

create policy job_translations_public_select on public.job_translations
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.local_jobs l
      where l.id = job_translations.job_id
        and public.local_job_is_visible(l.active, l.admin_hidden, l.employer_id)
    )
  );
