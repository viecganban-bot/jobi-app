-- 받는 곳(api/intake)으로 넘긴 글의 원문과 시스템 처리 결과 대조 — 읽기 전용(대표 2026-12-12 "수집한 5건 전체의 원문과 시스템 처리 결과를 대조해라", 작업 그룹 #1503 Muaban 1차 5건).
-- 건별 결과·사유는 read-intake-outcomes가 보여 준다. 이 파일은 그 판정이 원문 정보 부족 때문인지 시스템의 추출·검색·판정 오류인지 가리는 데 필요한 것만 읽는다:
--   ① 수집 원본의 원문 줄 ② 수집기가 넘긴 칸 ③ 보류함 줄의 시스템 판정 기록 ④ 같은 기간 지도 검색 저장분 ⑤ 외부 지도 이번 달 사용량 ⑥ 등록된 공고의 칸·검사 기록 ⑦ 그 공고의 위치 원본과 같은 좌표를 쓰는 다른 줄 ⑧ 위치 찾기 기록.
-- 읽기 전용(데이터 변경 없음). 실행: ops-run-sql.yml(병합 즉시 자동 + master, Lee 계정 수동, name=read-intake-source-compare). run-sql-plan이 읽기 전용 트랜잭션을 건다.
-- 대상: 최근 96시간에 받는 곳 경로(route=intake) 이력이 있는 원본과 그 이력에 연결된 공고 — 공고 번호·날짜를 고정하지 않는다.
-- 개인정보: 전화·Zalo 번호(8자리 이상 숫자 포함)·메일·인터넷 주소는 모두 가린다. 원본 주소(source_url)·연락처 칸은 읽지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '원문 ' || left(a.name, 8) || ' L' || lpad(t.n::text, 2, '0') || ' '
       || left(regexp_replace(regexp_replace(regexp_replace(regexp_replace(t.line, '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), '[0-9]{8,}', '(숫자)', 'g'), '[^ ]+@[^ ]+', '(메일)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 240)
  from public.research_artifacts a,
       unnest(string_to_array(coalesce(a.payload->>'source_text', ''), chr(10))) with ordinality as t(line, n)
 where a.kind = 'crawl-source' and btrim(t.line) <> '' and t.n <= 90
   and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) x
                where x->>'route' = 'intake' and left(coalesce(x->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '96 hours', 'YYYY-MM-DD'))
 order by a.meta->>'first_at', a.name, t.n;
select '수집 칸 ' || left(a.name, 8) || ' '
       || left(regexp_replace(regexp_replace(regexp_replace(regexp_replace((jsonb_strip_nulls(a.payload) - 'source_text' - 'description' - 'source_url' - 'employer_phone' - 'contact_zalo' - 'zalo' - 'images' - 'image_url')::text,
              '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), '[0-9]{8,}', '(숫자)', 'g'), '[^ ]+@[^ ]+', '(메일)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 1500)
       || ' · 사진 ' || (case when jsonb_typeof(a.payload->'images') = 'array' then jsonb_array_length(a.payload->'images') else 0 end) || '장'
       || ' · 설명 칸 ' || length(coalesce(a.payload->>'description', '')) || '자'
  from public.research_artifacts a
 where a.kind = 'crawl-source'
   and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) x
                where x->>'route' = 'intake' and left(coalesce(x->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '96 hours', 'YYYY-MM-DD'))
 order by a.meta->>'first_at', a.name;
select '보류 판정 ' || left(h.name, 8) || ' meta '
       || left(regexp_replace(regexp_replace(h.meta::text, '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), '[0-9]{8,}', '(숫자)', 'g'), 1500)
       || ' · 보류 칸 '
       || left(regexp_replace(regexp_replace(regexp_replace(regexp_replace((jsonb_strip_nulls(h.payload) - 'source_text' - 'description' - 'source_url' - 'employer_phone' - 'contact_zalo' - 'zalo' - 'images' - 'image_url')::text,
              '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), '[0-9]{8,}', '(숫자)', 'g'), '[^ ]+@[^ ]+', '(메일)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 1200)
  from public.research_artifacts h
 where h.kind = 'location-hold'
   and h.name in (select a.name from public.research_artifacts a
                   where a.kind = 'crawl-source'
                     and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) x
                                  where x->>'route' = 'intake' and left(coalesce(x->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '96 hours', 'YYYY-MM-DD')))
 order by h.meta->>'held_at', h.name;
select '지도 검색 저장 ' || q.created_at || ' · ' || left(q.name, 8) || ' · '
       || left(regexp_replace(regexp_replace(q.payload::text, '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 700)
  from public.research_artifacts q
 where q.kind = 'map-r1-query' and q.created_at >= now() - interval '96 hours'
 order by q.created_at
 limit 60;
select '외부 지도 사용량 ' || l.api || ': ' || coalesce(c.calls, 0) || ' / ' || l.monthly_limit
  from public.external_api_limits l
  left join public.external_api_calls c on c.api = l.api and c.month = date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date
 order by l.api;
select '공고 칸 #' || j.id || ' '
       || left(regexp_replace(regexp_replace(regexp_replace(regexp_replace((jsonb_strip_nulls(to_jsonb(j)) - 'source_text' - 'description' - 'source_url' - 'employer_phone' - 'contact_zalo' - 'zalo' - 'images' - 'image_url' - 'ocr_text' - 'ocr_check' - 'detail_fill')::text,
              '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), '[0-9]{8,}', '(숫자)', 'g'), '[^ ]+@[^ ]+', '(메일)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 2600)
       || ' · 원문 ' || length(coalesce(to_jsonb(j)->>'source_text', '')) || '자 · 설명 ' || length(coalesce(to_jsonb(j)->>'description', '')) || '자'
       || ' · 검사 기록 ' || left(regexp_replace(coalesce(to_jsonb(j)->>'ocr_check', '없음'), '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), 1800)
       || ' · 상세 채움 기록 ' || left(regexp_replace(coalesce(to_jsonb(j)->>'detail_fill', '없음'), '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), 1200)
  from public.local_jobs j
 where j.id in (select case when coalesce(e->>'job_id', '') <> '' and not (e->>'job_id' ~ '[^0-9]') then (e->>'job_id')::bigint end
                  from public.research_artifacts a,
                       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e
                 where a.kind = 'crawl-source' and e->>'route' = 'intake'
                   and left(coalesce(e->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '96 hours', 'YYYY-MM-DD'))
 order by j.id;
select '위치 원본 #' || w.job_id || ' '
       || left(regexp_replace(regexp_replace(jsonb_strip_nulls(to_jsonb(w))::text, '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 1600)
  from public.job_work_locations w
 where (w.lat, w.lng) in (select w2.lat, w2.lng from public.job_work_locations w2
                           where w2.lat is not null
                             and w2.job_id in (select case when coalesce(e->>'job_id', '') <> '' and not (e->>'job_id' ~ '[^0-9]') then (e->>'job_id')::bigint end
                                                 from public.research_artifacts a,
                                                      jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e
                                                where a.kind = 'crawl-source' and e->>'route' = 'intake'
                                                  and left(coalesce(e->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '96 hours', 'YYYY-MM-DD')))
 order by w.job_id;
select '위치 찾기 #' || m.job_id || ': state ' || coalesce(m.state, '없음') || ' · calls ' || coalesce(m.calls::text, '없음') || ' · failures ' || coalesce(m.failures::text, '없음')
       || ' · updated ' || coalesce(m.updated_at::text, '없음') || ' · result ' || coalesce(left(m.result::text, 900), '없음')
  from public.map_r1_location_jobs m
 where m.job_id in (select case when coalesce(e->>'job_id', '') <> '' and not (e->>'job_id' ~ '[^0-9]') then (e->>'job_id')::bigint end
                      from public.research_artifacts a,
                           jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e
                     where a.kind = 'crawl-source' and e->>'route' = 'intake'
                       and left(coalesce(e->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '96 hours', 'YYYY-MM-DD'))
 order by m.job_id;
