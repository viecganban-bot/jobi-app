-- 시험 DB 확인(폐기용): 20261206120000_purge_crawl_candidates — 후보 줄 전부 삭제, 중복 확인 기록만 남음, 다른 종류는 그대로, 다시 실행해도 그대로.
do $t$
begin
  if exists (select 1 from public.research_artifacts where kind in ('location-hold', 'crawl-source')) then raise exception 'FAIL: 후보 줄이 남음'; end if;
  if exists (select name from public.purge_test_names except select name from public.research_artifacts where kind = 'crawl-dedup')
     or (select count(*) from public.research_artifacts where kind = 'crawl-dedup') <> (select count(*) from public.purge_test_names) then
    raise exception 'FAIL: 중복 확인 기록 = 지운 열쇠마다 한 줄이 아님'; end if;
  -- 남는 내용은 출처·원문 주소·지점·원문 해시·원래 상태뿐 — 원문 글자·회사·연락처는 없음
  if exists (select 1 from public.research_artifacts where kind = 'crawl-dedup'
              and (payload ? 'source_text' or payload ? 'company' or payload ? 'phone' or payload::text like '%nguyên văn%' or meta::text like '%bản sửa%')) then
    raise exception 'FAIL: 중복 확인 기록에 후보 내용이 남음'; end if;
  if (select payload->>'source_url' from public.research_artifacts where kind = 'crawl-dedup' and name = 'k2') <> 'fixture://b/2'
     or (select payload->>'branch_location' from public.research_artifacts where kind = 'crawl-dedup' and name = 'k2') <> 'Lô 1, KCN Fixture' then
    raise exception 'FAIL: 원문 주소·지점이 남지 않음'; end if;
  -- 원문 해시 = 수집기 _text_hash와 같은 계산(sha256(UTF-8 원문)) + 원본 보관의 해시·판 해시
  if not (select payload->'text_sha256' ? encode(sha256(convert_to('nguyên văn một', 'UTF8')), 'hex') and payload->'text_sha256' ? 'aaaa'
            from public.research_artifacts where kind = 'crawl-dedup' and name = 'k1') then raise exception 'FAIL: k1 원문 해시'; end if;
  if not (select payload->'text_sha256' @> '["bbbb","cccc"]'::jsonb from public.research_artifacts where kind = 'crawl-dedup' and name = 'k5') then
    raise exception 'FAIL: k5 판 해시'; end if;
  if (select meta->>'hold_status' from public.research_artifacts where kind = 'crawl-dedup' and name = 'k2') <> 'rejected'
     or (select meta->'from_kinds' from public.research_artifacts where kind = 'crawl-dedup' and name = 'k1') <> '["crawl-source","location-hold"]'::jsonb then
    raise exception 'FAIL: 원래 상태·종류 기록'; end if;
  if exists (select kind, name, payload, meta from public.purge_test_before except select kind, name, payload, meta from public.research_artifacts) then
    raise exception 'FAIL: 다른 종류(Google 검색 저장·한국 조사)가 바뀜'; end if;
end $t$;
-- 다시 실행: 지울 것 없음, 기록 그대로
\i supabase/migrations/20261206120000_purge_crawl_candidates.sql
do $t$
begin
  if (select count(*) from public.research_artifacts where kind = 'crawl-dedup') <> (select count(*) from public.purge_test_names) then raise exception 'FAIL 재실행: 기록 수가 바뀜'; end if;
  if (select count(*) from public.research_artifacts) <> (select count(*) from public.purge_test_names) + (select count(*) from public.purge_test_before) then raise exception 'FAIL 재실행: 전체 줄 수가 바뀜'; end if;
end $t$;
do $t$ begin if not exists (select 1 from public.local_jobs where id = 990001 and active and not admin_hidden) then raise exception 'FAIL: 공개 공고가 바뀜'; end if; end $t$;
delete from public.local_jobs where id in (990001, 990002);
drop table public.purge_test_before, public.purge_test_names;
