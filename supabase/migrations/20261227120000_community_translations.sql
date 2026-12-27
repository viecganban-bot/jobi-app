-- 커뮤니티 글·댓글·회사 평가의 한국어·영어 번역(대표 2026-12-27 "왜 한국어 반영이 안 되냐?"). 공고 번역(job_translations)과 같은 방식:
-- 번역 실행기(scripts/translate, job-translate.yml)가 미리 저장하고 화면은 읽기만 한다. 원문 표는 바꾸지 않는다. 빈 표로 시작.
-- 공개 조회는 그 글을 볼 수 있을 때만 — 아래 exists가 읽는 사람의 권한으로 원문 표를 보므로, 가려진 글·잠긴 평가의 번역은 나오지 않는다.
create table public.community_translations (
  kind text not null check (kind in ('post', 'comment', 'review')),
  ref_id uuid not null,
  lang text not null check (lang in ('ko', 'en')),
  pairs jsonb not null default '{}'::jsonb check (jsonb_typeof(pairs) = 'object'),
  source_hash text not null,
  version text not null check (version ~ '^tr-v[0-9]+$'),
  failed jsonb not null default '{}'::jsonb check (jsonb_typeof(failed) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (kind, ref_id, lang)
);
alter table public.community_translations enable row level security;
revoke all on public.community_translations from public, anon, authenticated;
grant select (kind, ref_id, lang, pairs) on public.community_translations to anon, authenticated;
create policy community_translations_select on public.community_translations for select to anon, authenticated using (
  case kind
    when 'post' then exists (select 1 from public.community_posts s where s.id = ref_id)
    when 'comment' then exists (select 1 from public.community_comments s where s.id = ref_id)
    else exists (select 1 from public.community_company_reviews s where s.id = ref_id)
  end);

insert into public.external_api_limits (api, monthly_limit, note) values
  ('anthropic_translate_community', 1000, '커뮤니티 번역 AI(Haiku) 호출 월 한도 — 글·댓글·평가 하나에 1회(대표 2026-12-27). 공고 번역 한도와 따로');
