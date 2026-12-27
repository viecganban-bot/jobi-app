-- Zalo 채용 방 글 수집 분석 최종(수집 끝난 뒤, 2026-12-24 수집분만) — 읽기 전용(대표 2026-12-24 "올릴 수 있는 거·없는 거 구분해서 왜 못 올리는지, 뭐가 없는지, 뭘 추가해야 살릴 수 있는지").
-- 같은 글(원문 또는 사진 글자가 같은 것)은 한 줄로 모으고 몇 번 올라왔는지 센다. 실행: ops-run-sql.yml(병합 즉시 자동 + master 수동). 데이터 변경 없음.
-- 개인정보: 연락처·담당자 줄과 긴 숫자가 든 줄은 빼고, 남은 줄도 숫자는 #, 메일은 (메일)로 가린다. 사진 주소·원본 주소는 찍지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with z as (
  select a.name, a.meta->>'first_at' as first_at, coalesce(btrim(a.payload->>'source_text'), '') as body, coalesce(p.txt, '') as poster,
         coalesce(nullif(btrim(a.payload->>'source_text'), ''), p.txt, a.name) as txt,
         coalesce(a.meta#>>'{history,-1,outcome}', '-') as outcome, coalesce(a.meta#>>'{history,-1,reason}', '-') as reason,
         coalesce(a.meta#>>'{history,-1,codes}', '-') as codes, a.meta#>>'{history,-1,job_id}' as job_id, coalesce(nullif(a.payload->>'company', ''), '-') as company
    from public.research_artifacts a
    left join lateral (select string_agg(e.value, chr(10) order by e.key) as txt
                         from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) e) p on true
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and a.meta->>'first_at' >= '2026-12-24T08'
), g as (
  select min(name) as name, count(*) as same, min(first_at) as first_at, max(first_at) as last_at, max(body) as body, max(poster) as poster, min(txt) as txt,
         string_agg(distinct outcome || '/' || left(regexp_replace(reason, '[0-9]{8,}', '#', 'g'), 80), ' | ') as results,
         string_agg(distinct left(codes, 80), ' | ') as codes, string_agg(distinct job_id, ',') as jobs, max(company) as company
    from z group by md5(lower(regexp_replace(txt, '[[:space:]]+', ' ', 'g')))
)
select '글 ' || left(g.name, 8) || ' · 올라온 횟수 ' || g.same || ' · 처음 ' || left(coalesce(g.first_at, '-'), 16) || ' · 결과 ' || g.results || ' · 위치 코드 ' || g.codes
       || ' · 공고 ' || coalesce((select string_agg('#' || j.id || (case when j.active then ' 공개' else ' 비공개' end) || (case when j.admin_hidden then ' 숨김' else '' end) || ' ' || coalesce(j.publish_gate_reason::text, '')
                 || ' 중복 ' || coalesce(j.duplicate_status::text, '-') || ' 코드 ' || coalesce(j.occupation_code::text, '없음'), ', ')
             from public.local_jobs j where j.id::text = any(string_to_array(g.jobs, ','))), '없음')
       || ' · 회사 ' || left(g.company, 60) || ' · 본문 ' || length(g.body) || '자 · 사진 글자 ' || length(g.poster) || '자'
       || ' · 전화 ' || (case when g.body || g.poster ~ '0([0-9][ .-]?){8,}[0-9]' then '있음' else '없음' end)
       || ' · 메일 ' || (case when g.body || g.poster ~ '[^[:space:]]+@[^[:space:]]+' then '있음' else '없음' end)
       || ' · 줄: ' || coalesce((select string_agg(left(regexp_replace(regexp_replace(btrim(l.v), '[^[:space:]]+@[^[:space:]]+', '(메일)', 'g'), '[0-9]', '#', 'g'), 100), ' / ' order by l.n)
             from regexp_split_to_table(g.body || chr(10) || g.poster, chr(10)) with ordinality l(v, n)
            where btrim(l.v) <> '' and l.n <= 60 and l.v !~* '(liên hệ|lh:|zalo|sđt|sdt|đt:|hotline|phone|tel|wechat|contact|mr[. ]|ms[. ]|mrs|miss|联系|电话|微信)' and l.v !~ '([0-9][ .-]?){8,}'), '-')
  from g
 order by g.results, g.same desc, g.name;
