-- 시험 DB 준비(폐기용): 같은 글의 세 지점 공고
alter table public.local_jobs add column if not exists active boolean default true, add column if not exists admin_hidden boolean default false;
insert into public.local_jobs(id, company, location) values
  (8251, 'CÔNG TY TNHH ADTEK MANUFACTURING (VIỆT NAM)', 'KCN Quế Võ 3'),
  (8252, 'CÔNG TY TNHH ADTEK MANUFACTURING (VIỆT NAM)', 'KCN Tiên Sơn – Bắc Ninh'),
  (8253, 'CÔNG TY TNHH ADTEK MANUFACTURING (VIỆT NAM)', 'KCN KCN - Bắc Ninh');
