-- 전체 채용공고 연락처 인정 기준에 이메일을 더한다 (Lee 2026-11-30, CLAUDE.md 공고 수집 소스 규칙 1: 연락처 = 전화·Zalo·이메일).
-- 이전 구현(20261101190000_db_publish_gate)은 전화·Zalo 숫자 8자리 이상만 인정해 문서와 어긋났다. 함수 본문만 바꾼다(표·칸·트리거 구조 변경 없음).
--   근무지 정보 없음                                            → 'no_address_text' (그대로)
--   전화·Zalo 8자리 미만이고 원문(description·source_text)에 이메일도 없음 → 'no_application_path'
--   그 외                                                        → 'ok'
-- 이메일 판정은 policy/job-criteria.json contact.email_regex와 같은 식(Python crawler/job_criteria.py·검사표 inspectReading.ts도 같은 값, 시험이 일치를 지킴).
-- 연락처 확보 시험(수집처 조사)의 성공 기준은 별개로 전화·Zalo다 — 이 migration은 공개 게이트만 바꾼다.
-- 이미 공개 중이던 공고는 'ok'를 잃지 않는다(이 변경은 인정 범위를 넓히기만 한다). 이전에 연락처 때문에 비공개였던 공고가 다시 공개되지는 않는다
-- (공개 요청은 기존 경로가 한다) — 계산값(publish_gate_reason)만 새 기준으로 맞춘다.

create or replace function public.job_publish_gate_reason(j public.local_jobs) returns text
language sql stable set search_path = pg_catalog, public as $$
  select case
    when nullif(btrim(coalesce(to_jsonb(j) ->> 'location', '')), '') is null
         and coalesce(jsonb_array_length(case when jsonb_typeof(to_jsonb(j) -> 'recruitment_regions') = 'array' then to_jsonb(j) -> 'recruitment_regions' end), 0) = 0
         and not exists (select 1 from public.job_work_locations w where w.job_id = j.id)
      then 'no_address_text'
    when length(regexp_replace(coalesce(to_jsonb(j) ->> 'employer_phone', ''), '\D', '', 'g')) < 8
         and length(regexp_replace(coalesce(to_jsonb(j) ->> 'contact_zalo', ''), '\D', '', 'g')) < 8
         and (coalesce(to_jsonb(j) ->> 'description', '') || ' ' || coalesce(to_jsonb(j) ->> 'source_text', '')) !~* '[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}'
      then 'no_application_path'
    else 'ok'
  end
$$;
revoke all on function public.job_publish_gate_reason(public.local_jobs) from public, anon, authenticated;

-- 기존 공고의 계산값을 새 기준으로 맞춘다(공개 상태는 건드리지 않는다: no_application_path였던 줄이 ok로 바뀔 뿐 active는 그대로).
update public.local_jobs set publish_gate_reason = public.job_publish_gate_reason(local_jobs)
where origin in ('crawler', 'admin') and publish_gate_reason is distinct from public.job_publish_gate_reason(local_jobs);

update public.job_posting_rules
set content = 'publish_gate_reason은 DB가 직접 계산한다(누가 적어 보내도 덮어씀): 근무지 정보 없음 → no_address_text, 전화·Zalo 숫자 8자리 이상도 원문 이메일도 없음 → no_application_path, 그 외 ok'
where rule_key = 'R2b_publish_gate_reason_code_only';
