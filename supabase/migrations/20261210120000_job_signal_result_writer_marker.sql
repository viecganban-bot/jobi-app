-- 2026-12-10 DB 신호 자기 호출 원인 확정·수정(대표 지시 「자가 재실행 신호 원인 확정 및 수정」).
-- 확정한 원인(운영 로그): 20261210110000 적용 뒤 첫 후처리 실행(03:57:42)에서 직업분류 맞춤(occupation-fill.mjs alignSiblingCodes → fillOne → ingest_job)이
--   03:59:12에 Jollibee 3건 직업코드를 고쳤고, 같은 시각 신호 대기표에 출처 'job:result_by_other'가 기록되어 04:00 실행이 다시 떴다.
--   이 출처는 job_signal_from_job에서 "직업코드·분류가 바뀌었고 연결 이름(application_name)이 job-ocr-check가 아닐 때"만 나온다 —
--   워크플로가 PGAPPNAME=job-ocr-check를 주었지만 운영 연결 경로에서 그 이름이 DB 세션까지 오지 않아 자기 쓰기를 알아보지 못했다.
-- 고침: 연결 이름 대신 쓰기와 같은 트랜잭션 안의 표지(jobi.result_writer, set_config 세 번째 인자 true)로 알아본다 — 기존 트리거 표지
--   (jobi.logo_lookup_writer·jobi.ingest_*)와 같은 방식. 후처리의 결과 칸 쓰기(scripts/ocr/ocr-check-write.mjs asResultWriter)가 표지를 건다.
--   연결 이름 조건은 그대로 둔다(기존 정답 시험·운영 점검이 그 조건을 고정 — 정리는 PR 본문의 대표 결정 사항).
-- 유지: 새 공고·제목·회사·원문·이미지·근무지·공개 여부·관리자 숨김 변경은 누가 써도 신호, 표지 없는 연결(관리자·수집기·고용주)이 직업코드·분류를 바꾸면 신호,
--   위치 표·수집 멈춤 신호(3·4번째 실행의 map_r1_unlocated 포함)·하루 안전망·출처 기록은 바꾸지 않는다. 새 표·권한 변경·데이터 변경 없음(함수 본문 교체만).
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
     and coalesce(current_setting('jobi.result_writer', true), '') <> 'job-ocr-check'
     and coalesce(current_setting('application_name', true), '') <> 'job-ocr-check' then src := 'job:result_by_other';
  end if;
  if src is not null then perform public.job_signal_request('job-ocr-check.yml', src); end if;
  return null;
end $$;
