-- 시험 DB 준비(폐기용, 운영 아님): 20261206120000_purge_crawl_candidates 시험.
-- 운영 표(research_artifacts)와 같은 칸·같은 (kind, name) 유일 조건. 후보 줄은 가짜 값(연락처·주소는 시험용 글자).
create table if not exists public.research_artifacts (kind text not null, name text not null, payload jsonb, meta jsonb, unique (kind, name));
alter table public.research_artifacts add column if not exists payload jsonb, add column if not exists meta jsonb;
-- 공개 공고 수 전후 비교용(운영과 같은 기준 칸). 공개 1건·숨김 1건 — migration이 수를 바꾸지 않아야 한다.
create table if not exists public.local_jobs (id bigint);
alter table public.local_jobs add column if not exists active boolean default true, add column if not exists admin_hidden boolean default false;
insert into public.local_jobs(id, active, admin_hidden) values (990001, true, false), (990002, true, true);
create table if not exists public.purge_test_before (kind text, name text, payload jsonb, meta jsonb);
insert into public.research_artifacts(kind, name, payload, meta) values
  -- 보류함: 상태 여러 개(held·unfound·review·rejected·registered) — 상태와 관계없이 모두 지운다
  ('location-hold', 'k1', '{"source":"vieclam24h","source_url":"fixture://a/1","source_text":"nguyên văn một","company":"Fixture A","phone":"0900000001"}', '{"status":"held","reason":"quota_exceeded"}'),
  ('location-hold', 'k2', '{"source":"facebook","source_url":"fixture://b/2","branch_location":"Lô 1, KCN Fixture","source_text":"nguyên văn hai"}', '{"status":"rejected","reason":"not_found"}'),
  ('location-hold', 'k3', '{"source":"muaban","source_url":"fixture://c/3","source_text":"nguyên văn ba"}', '{"status":"review","reason":"no_contact"}'),
  ('location-hold', 'k4', '{"source":"topcv","source_url":"fixture://d/4"}', '{"status":"registered"}'),
  -- 원본 보관: 보류함과 같은 열쇠(k1) 한 줄 + 보관만 된 열쇠(k5, 원문 판 2개)
  ('crawl-source', 'k1', '{"source":"vieclam24h","source_url":"fixture://a/1","source_text":"nguyên văn một"}', '{"text_sha256":"aaaa","history":[{"stage":"hold"}]}'),
  ('crawl-source', 'k5', '{"source":"site17","source_url":"fixture://e/5","source_text":"nguyên văn năm"}', '{"text_sha256":"bbbb","versions":[{"sha256":"bbbb"},{"sha256":"cccc","source_text":"bản sửa"}]}'),
  -- 건드리면 안 되는 종류
  ('map-r1-query', 'q1', '{"places":[]}', '{}'),
  ('korea-fb-group', 'g1', '{"name":"fixture"}', '{}');
insert into public.purge_test_before select kind, name, payload, meta from public.research_artifacts where kind not in ('location-hold', 'crawl-source');
-- 시험 DB 공통 준비(앞선 fixture)가 넣은 후보 줄이 있어도 같은 기준으로 대조하도록 지울 열쇠 목록을 따로 둔다
create table if not exists public.purge_test_names as select distinct name from public.research_artifacts where kind in ('location-hold', 'crawl-source');
