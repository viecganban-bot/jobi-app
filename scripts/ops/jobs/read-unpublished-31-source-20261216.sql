-- 미공개 31건(관리자 숨김 9건 제외) 원인 분류(대표 2026-12-16 "조회만") 읽기 전용 조회: DB 값이 아니라 원문에 위치·연락처·직무 근거가 있는지를 공고별로 본다.
-- 개인정보: 원문 전체·전화·메일은 출력하지 않는다. 전화는 원문 속 개수만, 숫자 7자리 이상은 가린다. 원문 줄은 주소·직무 낱말이 있는 줄만 120자까지.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with t as (select j.* from public.local_jobs j where not j.active and not j.admin_hidden)
select '원문 ' || t.id || ' · 원문 글자 ' || length(coalesce(t.source_text, '')) || ' · 설명 글자 ' || length(coalesce(t.description, '')) || ' · 포스터 글자 ' || length(coalesce(t.ocr_text, ''))
       || ' · 사진 ' || (case when jsonb_typeof(to_jsonb(t)->'images') = 'array' then jsonb_array_length(to_jsonb(t)->'images') else 0 end)
       || ' · 원문 전화 ' || (select count(*) from regexp_matches(coalesce(t.source_text, '') || ' ' || coalesce(t.description, '') || ' ' || coalesce(t.ocr_text, ''), '(?:[+]?84|0)[1-9][0-9 .-]{7,12}[0-9]', 'g'))
       || ' · 원문 zalo ' || ((coalesce(t.source_text, '') || coalesce(t.description, '') || coalesce(t.ocr_text, '')) ~* 'zalo')
       || ' · 원문 메일 ' || ((coalesce(t.source_text, '') || coalesce(t.description, '')) ~* '[a-z0-9._%+-]+@[a-z0-9-]+[.][a-z]{2,}')
       || ' · 저장 전화 ' || (length(regexp_replace(coalesce(t.employer_phone, ''), '[^0-9]', '', 'g')) >= 8) || ' · 저장 zalo ' || (length(regexp_replace(coalesce(t.contact_zalo, ''), '[^0-9]', '', 'g')) >= 8)
       || ' · 위치 칸 ' || left(regexp_replace(coalesce(t.location, '-'), '[0-9]{7,}', '(숫자)', 'g'), 120)
       || ' · 직업 근거 ' || left(regexp_replace(coalesce(t.occupation_evidence, '-'), '[0-9]{7,}', '(숫자)', 'g'), 80)
       || ' · 판정 기록 ' || coalesce((select string_agg(k, ',' order by k) from jsonb_object_keys(case when jsonb_typeof(t.ocr_check) = 'object' then t.ocr_check else '{}'::jsonb end) k), '-')
  from t order by t.id;
with t as (select j.* from public.local_jobs j where not j.active and not j.admin_hidden)
select '줄 ' || t.id || ' · ' || left(regexp_replace(btrim(l.line), '[0-9][0-9 .-]{6,}[0-9]', '(번호)', 'g'), 120)
  from t, regexp_split_to_table(coalesce(nullif(t.source_text, ''), t.description, ''), chr(10)) with ordinality l(line, n)
 where btrim(l.line) <> '' and l.n <= 80
   and l.line ~* '(địa chỉ|đ/c|đc:|làm việc tại|nơi làm|địa điểm|kcn|khu công nghiệp|cụm công nghiệp|đường|phường|xã |huyện|quận|thị xã|thành phố|tp[ .]|số nhà|cửa hàng|chi nhánh|cơ sở|tuyển|vị trí|công việc|mô tả|nhân viên|công nhân|lao động)'
 order by t.id, l.n;
with t as (select j.* from public.local_jobs j where not j.active and not j.admin_hidden)
select '판정 ' || t.id || ' · 직업AI ' || left(coalesce((t.ocr_check->'occupation_ai')::text, (t.ocr_check->'occupation')::text, '-'), 160)
       || ' · 위치 ' || left(regexp_replace(coalesce((t.ocr_check->'location')::text, (t.ocr_check->'location_check')::text, '-'), '[0-9]{7,}', '(숫자)', 'g'), 300)
  from t order by t.id;
with t as (select j.* from public.local_jobs j where not j.active and not j.admin_hidden)
select '보류함 ' || t.id || ' · ' || coalesce(a.meta->>'status', '-') || ' · ' || left(regexp_replace((a.meta - 'history')::text, '[0-9]{7,}', '(숫자)', 'g'), 500)
  from t join public.research_artifacts a on a.kind = 'location-hold' and a.payload->>'source_url' = t.source_url
 order by t.id;
