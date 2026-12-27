-- 위치 판정 대조(대표 2026-12-16 지시 3번) 읽기 전용 조회: Facebook LG(#7811, 위치 못 찾음)와 Muaban LG(#7854)의 회사·근무지 글자·위치 원본·위치 기억 재사용 결과.
-- 개인정보: 전화·메일은 출력하지 않는다. 7자리 이상 숫자는 가린다. 원문은 주소 낱말이 있는 줄만.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공고 ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · 출처 ' || coalesce(j.origin, '-') || ' · 회사 ' || coalesce(j.company, '-')
       || ' · 회사 열쇠 ' || coalesce(public.admin_location_key(j.company), '-') || ' · 위치 ' || left(regexp_replace(coalesce(j.location, '-'), '[0-9]{7,}', '(숫자)', 'g'), 200)
       || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 제목 ' || left(regexp_replace(coalesce(j.title, '-'), '[0-9]{7,}', '(숫자)', 'g'), 100)
  from public.local_jobs j where j.id in (7811, 7854) order by j.id;
select '근무지 ' || w.job_id || ' · 원문 주소 ' || left(regexp_replace(coalesce(w.raw_address, '-'), '[0-9]{7,}', '(숫자)', 'g'), 200)
       || ' · 종류 ' || coalesce(w.point_kind, '-') || ' · 권한 ' || coalesce(w.point_authority, '-') || ' · 확인 ' || coalesce(w.location_verified::text, '-')
       || ' · 출처 ' || coalesce(w.point_evidence->>'source', '-') || ' · 좌표 ' || coalesce(round(w.lat::numeric, 5)::text || ',' || round(w.lng::numeric, 5)::text, '-')
       || ' · 성 ' || coalesce(w.province, w.resolved_province, '-') || ' · 기록 ' || left(regexp_replace(coalesce(w.point_evidence::text, '-'), '[0-9]{7,}', '(숫자)', 'g'), 300)
  from public.job_work_locations w where w.job_id in (7811, 7854) order by w.job_id, w.sort_order;
select '원문 ' || j.id || ' · ' || left(regexp_replace(l.line, '[0-9]{7,}', '(숫자)', 'g'), 200)
  from public.local_jobs j, regexp_split_to_table(coalesce(j.source_text, ''), chr(10)) l(line)
 where j.id in (7811, 7854)
   and l.line ~* '(địa chỉ|dia chi|đc|làm việc tại|lam viec tai|cửa hàng|siêu thị|showroom|kcn|khu công nghiệp|đường|phường|xã|huyện|thị xã|tp|thành phố|bắc ninh|bac ninh|chi nhánh|điện máy|lg)';
select '기억 ' || j.id || ' · 결과 ' || count(m.*) || ' · 공고 ' || coalesce(string_agg(distinct m.job_id::text, ','), '-') || ' · 출처 ' || coalesce(string_agg(distinct m.source, ','), '-')
  from public.local_jobs j
  left join public.job_work_locations w on w.job_id = j.id
  left join lateral public.location_site_memory(j.company, coalesce(w.raw_address, j.location)) m on true
 where j.id in (7811, 7854) group by j.id order by j.id;
select '보류함 ' || a.created_at || ' · ' || coalesce(a.meta->>'status', '-') || ' · ' || left(regexp_replace((a.meta - 'history')::text, '[0-9]{7,}', '(숫자)', 'g'), 1200)
  from public.research_artifacts a
 where a.kind = 'location-hold' and (a.meta::text ilike '%7811%' or coalesce(a.payload->>'company', '') ilike '%LG%')
 order by a.created_at desc limit 6;
