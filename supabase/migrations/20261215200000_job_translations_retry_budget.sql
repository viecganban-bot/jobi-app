-- 공고 번역 2단계 보완(대표 2026-12-15 "기능·품질·비용 검증과 결함 수정까지"): 운영 검증에서 확인한 구조 결함 두 가지.
-- ① 다시 시도 없음·규칙 판 구분 없음: 번역 검사에서 버린 줄은 원문 지문(source_hash)이 같아 다시 묻지 않아 영구히 원문으로 남았고,
--    번역 규칙(프롬프트·검사)을 고쳐도 예전 번역이 그대로 재사용됐다. → version(번역 규칙 판)·failed(버린 줄: 횟수·사유) 칸.
--    실행기(scripts/translate/job-translate.mjs)는 같은 판의 번역만 재사용하고, 버린 줄은 판마다 3번까지만 다시 묻는다.
-- ② AI 호출 월 한도 없음: 기존 외부 API 월 한도 장치(external_api_limits·external_api_reserve, 2026-11-07)에 번역 한 줄을 더한다.
--    한도에 닿으면 실행기가 더 부르지 않고 멈추며(원문 그대로 보임), 다음 달(베트남 시간 기준) 자동으로 다시 센다.
-- ③ 목록 화면 번역 없음: 카드·지도 목록은 공고마다 상세 짝(pairs)을 읽을 수 없어 급여 자유 글자·목록 제목이 베트남어로 남았다.
--    → card(목록에 보이는 글자만의 짝: 제목·급여 글자). 목록 화면이 한 번에 읽어 화면 번역기에 올린다. 공개 조회 칸에 card를 더한다.
-- 공개 조회는 5칸(job_id·lang·title·pairs·card) — version·failed는 공개 역할이 읽지 못한다. 기존 줄은 version 'tr-v1'로 남는다(다음 실행이 새 판으로 다시 번역).
do $pre$
begin
  if to_regclass('public.job_translations') is null then raise exception 'job translations retry: 번역 표 없음'; end if;
  if to_regclass('public.external_api_limits') is null or to_regprocedure('public.external_api_reserve(text)') is null then raise exception 'job translations retry: 외부 API 한도 장치 없음'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_translations' and column_name in ('version', 'failed'))
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_translations' and column_name = 'card')
     or exists (select 1 from public.external_api_limits where api = 'anthropic_translate') then
    raise exception 'job translations retry: 이미 적용됨';
  end if;
end $pre$;

alter table public.job_translations
  add column version text not null default 'tr-v1' check (version ~ '^tr-v[0-9]+$'),
  add column failed jsonb not null default '{}'::jsonb check (jsonb_typeof(failed) = 'object'),
  add column card jsonb not null default '{}'::jsonb check (jsonb_typeof(card) = 'object');
comment on column public.job_translations.version is '번역 규칙 판(src/lib/jobTranslation.ts TRANSLATE_VERSION). 같은 판의 번역만 재사용한다.';
comment on column public.job_translations.failed is '검사에서 버린 줄 {베트남어 글자: {n: 버린 횟수, r: 사유 코드}} — 같은 판에서 3번까지만 다시 묻는다. 비공개.';
comment on column public.job_translations.card is '목록 화면(카드·지도 목록)에 보이는 글자만의 번역 짝(제목·급여 글자) — 목록이 한 번에 읽는다. 공개.';
grant select (card) on public.job_translations to anon, authenticated;

insert into public.external_api_limits (api, monthly_limit, note) values
  ('anthropic_translate', 1500, '공고 번역 AI(Haiku) 호출 월 한도 — 1회 최대 40줄(대표 2026-12-15 "한 달 천 건 기준" 1~3천 원 추정의 여유분)');
