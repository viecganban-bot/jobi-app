-- 2026-12-25 Zalo 공단 공고 등록 확인: 공개되지 않은 #8446·#8450의 검사 항목·중복 상태와, 공단 위치 검색에서 지도가 답한 공단 이름 — 읽기 전용, 데이터 변경 없음.
-- 개인정보: 원문·전화·담당자는 찍지 않는다. 항목 설명의 6자리 이상 숫자는 가린다. 지도 답은 장소 이름만.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공고 ' || j.id || ' · 공개 ' || j.active || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(j), '-') || ' · 중복 ' || coalesce(to_jsonb(j)->>'duplicate_status', '-') || ' / ' || coalesce(to_jsonb(j)->>'duplicate_of', '-') || ' / ' || coalesce(to_jsonb(j)->>'duplicate_reason', '-')
  from public.local_jobs j where j.id in (8443, 8444, 8445, 8446, 8450) order by j.id;
select '검사 ' || j.id || ' · ' || left(regexp_replace(i::text, '[0-9][0-9 .-]{5,}', '(숫자)', 'g'), 420)
  from public.local_jobs j, jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i
 where j.id in (8446, 8450) and coalesce(i->>'ok', i->>'status', '') not in ('true', 'pass', 'ok') order by j.id;
select '지도 ' || k.label || ' · ' || coalesce((select string_agg(coalesce(x->>'name', x#>>'{structured_formatting,main_text}', '?') || ' [' || coalesce(x->>'address', x#>>'{structured_formatting,secondary_text}', '') || ']', ' | ')
    from jsonb_array_elements(case when jsonb_typeof(a.payload->'data') = 'array' then a.payload->'data' when jsonb_typeof(a.payload#>'{data,predictions}') = 'array' then a.payload#>'{data,predictions}' else '[]'::jsonb end) x), '저장된 답 없음')
  from (values
    ('KCN Nam Đình Vũ vietmap','3ebd32ec7f5f90c3b82294e8566280f221c17b45c54763350a80e684256ed8c4'),
    ('KCN Nam Đình Vũ goong','eb22f3c8e2fa05a53416aa8ce139a282976f2fa12713eede6adc294b0c0cfa6b'),
    ('KCN Nam Đình Vũ, Hải Phòng vietmap','480dc0d9ba4d647be06cc2c050d10ab627362ba39f0c95db0b6ee72c3c3046dc'),
    ('KCN Nam Đình Vũ, Hải Phòng goong','16882a803cd7e907619711ddc9939209346c708a1f0c2f9c0569c3e4bb59c657'),
    ('KCN Quang Châu, Bắc Ninh vietmap','90881dbb98d6e7348caef973bc313189f49b4e63828be753736b0d6ce1503e52'),
    ('KCN Quang Châu, Bắc Ninh goong','6545ba637c055402eee26f3d70f59df9386b72dfb5ca069d41bad46fecfb9274')) k(label, name) left join public.research_artifacts a on a.kind = 'map-r1-query' and a.name = k.name;
