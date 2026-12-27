-- 시험 DB 준비(폐기용, 운영 접근 없음): 앞선 최신 공고 우선·실제 근무지 판정까지 그대로 불러 온 뒤 이번 migration을 적용한다.
\i supabase/tests/workplace_dedupe.setup.sql
\i supabase/migrations/20261218160000_workplace_dedupe.sql
