-- 격리 실제 스택 연락처 노출 시험(scripts/ops/public-contact-e2e.mjs)용 공고 1건. 격리 DB에서만 쓴다(psql -v title·phone·zalo·name·owner·active·origin).
-- 등록 관문은 별도 시험이 검증하므로 사용자 트리거를 잠시 끄고 조회·연락 흐름에 필요한 한 줄만 둔다(isolated_stack_fixture.sql과 같은 방식).
alter table public.local_jobs disable trigger user;
insert into public.local_jobs (title, company, category, location, salary, salary_min, salary_max, salary_period, employer_phone, contact_zalo, contact_name, active, origin, publish_gate_reason, source_text, description, lat, lng, occupation_code, occupation_evidence, employer_id)
values (:'title', 'Contact E2E Co', 'dich_vu', 'KCN Yên Phong, Bắc Ninh', '8 triệu/tháng', 8000000, 8000000, 'month', nullif(:'phone', ''), nullif(:'zalo', ''), :'name', :'active'::boolean, :'origin', 'ok', 'Contact E2E Co tuyen nhan vien',
  E'## Mô tả công việc\nBốc xếp hàng hóa trong kho\nLiên hệ ' || :'name' || ': ' || coalesce(nullif(:'phone', ''), :'zalo'), 21.2, 106.0, '5', 'NHÂN VIÊN CHẠY BÀN', nullif(:'owner', '')::uuid) returning id;
alter table public.local_jobs enable trigger user;
