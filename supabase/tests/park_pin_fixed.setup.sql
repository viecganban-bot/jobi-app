-- 시험 DB 준비(폐기용, 운영 아님): 운영 위치 쓰기 함수 본문 위에 실제 좌표(대표 2026-12-27 VSIP·Yên Bình 사례)로 공단 핀을 둔다.
\i supabase/tests/location_same_site_keep.setup.sql
-- 운영 출처 판정(20261110170000_location_google_origin.sql 글자 그대로 — 준비 파일의 예전 본문은 Google을 모름)
create or replace function location_private.safe_source(p_source text) returns text language sql immutable
set search_path=pg_catalog as $$select case
 when p_source ilike '%vietmap%' then 'VietMap'
 when p_source ilike '%openstreetmap%' or p_source ilike '%osm%' then 'OpenStreetMap'
 when p_source='admin_approved' then 'admin_approved'
 when p_source='poster_pin' then 'poster_pin'
 when p_source ilike 'google%' then 'Google'
 else 'source_evidence' end$$;
insert into public.local_jobs(id, company, location) values
 (993001,'','VSIP – Bắc Ninh'),
 (993002,'','VSIP Bắc Ninh'),
 (993003,'','KCN Quế Võ, Bắc Ninh'),
 (993004,'Công ty Mẫu','VSIP Bắc Ninh'),
 (993005,'','KCN Yên Bình, phường Phổ Yên, tỉnh Thái Nguyên'),
 (993006,'','KCN Bá Thiện II, Vĩnh Phúc'),
 (993007,'','KCN VSIP, Hải Phòng');
select location_private.write_location(v.id,'upsert',jsonb_build_object('address',v.addr,'lat',v.lat,'lng',v.lng,'authority',v.auth,'evidence',jsonb_build_object('source',v.src,'checkedAt','2026-12-25T05:30:37Z','evidence','x')))
from (values
 (993001,'VSIP – Bắc Ninh',21.0922239270001::float8,105.962810404::float8,'auto_gate','Goong g (park)'),
 (993002,'VSIP Bắc Ninh',21.0770504::float8,105.976229::float8,'auto_gate','Google k (park)'),
 (993003,'KCN Quế Võ, Bắc Ninh',21.15::float8,106.11::float8,'auto_gate','Goong q (park)'),
 (993004,'VSIP Bắc Ninh',21.085::float8,105.99::float8,'source_verified','VietMap c (company)'),
 (993005,'KCN Yên Bình, phường Phổ Yên, tỉnh Thái Nguyên',21.4104851::float8,105.89168::float8,'auto_gate','Google y (park)'),
 (993006,'KCN Bá Thiện II, Vĩnh Phúc',21.3436652::float8,105.6749295::float8,'auto_gate','Google b (park)'),
 (993007,'KCN VSIP, Hải Phòng',20.93::float8,106.72::float8,'auto_gate','Google h (park)')) v(id,addr,lat,lng,auth,src);
