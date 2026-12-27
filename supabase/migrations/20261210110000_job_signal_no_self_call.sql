-- 2026-12-10 DB 신호 자기 호출 제거(대표 지시 「공고 처리 구조 및 기존 4건 정상화 후속」 ⑥).
-- 문제: 후처리(job-ocr-check.yml의 직업분류 AI 채우기·업종 확인)가 쓰는 결과 칸 occupation_code·category가 신호 트리거(job_signal_from_job)의 '입력' 목록에도 들어 있어,
-- 후처리가 자기 결과를 쓸 때마다 같은 작업을 다시 부르게 된다(20261025160000 머리말: '결과 칸이 바뀐 것은 신호를 안 보낸다'는 설계와 어긋남).
-- 고침: 이 두 칸의 변경은 job-ocr-check 작업이 직접 쓴 것이면(DB 연결 이름 application_name = 'job-ocr-check', 워크플로가 PGAPPNAME으로 지정) 신호를 보내지 않는다.
--   유지: 새 공고(INSERT)·제목·회사·원문·이미지·근무지·공개 여부·관리자 숨김 변경은 누가 써도 신호, 관리자·수집기·고용주가 직업코드·분류를 바꾸면(연결 이름이 다름) 신호,
--   위치·수집 멈춤 신호와 하루 한 번 안전망(job-signal-daily)·같은 요청 한 번만 보내기는 그대로다. 후처리 한 번 안에서는 직업분류 → 검사표가 같은 실행에서 이어진다.
-- 함께: 무엇이 신호를 켰는지 기록(job_signal_queue.last_source, 마지막 요청의 출처 글자 하나) — 실행 첫 단계가 로그에 남긴다. 새 표·권한 완화·기존 데이터 변경 없음(작은 대기표에 칸 하나 추가).
alter table public.job_signal_queue add column if not exists last_source text;

drop function if exists public.job_signal_request(text);
create or replace function public.job_signal_request(p_workflow text, p_source text default null) returns void
language sql security definer set search_path = pg_catalog, public as $$
  insert into public.job_signal_queue(workflow, requested_at, last_source) values (p_workflow, now(), p_source)
  on conflict (workflow) do update set requested_at = now(), last_source = excluded.last_source
$$;
revoke all on function public.job_signal_request(text, text) from public, anon, authenticated;

create or replace function public.job_signal_from_job() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare src text;
begin
  if tg_op = 'INSERT' then src := 'job:insert';
  elsif new.title is distinct from old.title or new.company is distinct from old.company
     or new.source_text is distinct from old.source_text or new.images is distinct from old.images
     or new.location is distinct from old.location or new.active is distinct from old.active
     or new.admin_hidden is distinct from old.admin_hidden then src := 'job:input';
  elsif (new.occupation_code is distinct from old.occupation_code or new.category is distinct from old.category)
     and coalesce(current_setting('application_name', true), '') <> 'job-ocr-check' then src := 'job:result_by_other';
  end if;
  if src is not null then perform public.job_signal_request('job-ocr-check.yml', src); end if;
  return null;
end $$;

create or replace function public.job_signal_from_location() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin perform public.job_signal_request('job-ocr-check.yml', 'location:' || tg_table_name); return null; end $$;

create or replace function public.job_signal_from_crawl_state() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' or new.paused is distinct from old.paused then
    perform public.job_signal_request('crawl-guard.yml', 'crawl_state');
  end if;
  return null;
end $$;
