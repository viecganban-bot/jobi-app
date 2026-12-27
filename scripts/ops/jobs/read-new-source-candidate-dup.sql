-- 기존 39건(#872 크롤링 시험 수집분, 보관 원본 crawl-source run 47496351075) DB 중복 대조 — 읽기 전용(Lee 2026-12-05 "39건을 실제 JOBI DB의 공개·비공개·보류 공고와 대조, 공고 번호별 중복 여부").
-- 예전 단건 후보 조회(Lee 2026-12-03, LF·Seojin 2건, 실행 47069811168 일치 0건)를 같은 파일에서 39건으로 넓힘 — LF = n22, Seojin = n15.
-- 실행: ops-run-sql.yml(master, Lee 계정 수동, name=read-new-source-candidate-dup). run-sql-plan이 읽기 전용 트랜잭션을 건다. 데이터 변경 없음.
-- 같은 공고 판정 기준은 기존 그대로(원본 식별자 + 정규화 위치 식별자 쌍 — 20261123 지점별 독립 공고): 같은 원본 글(source_url) + 같은 근무지(admin_location_key).
-- 참고 일치(같은 공고 판정 아님): 같은 회사 이름(소문자 완전 일치)·같은 업체 전화 숫자. 저장소가 공개라 전화·원본 주소는 md5로만 적고, 출력에도 찍지 않는다.
-- 출력: ① 후보별 공고 일치(공고 번호·공개/숨김·중복 상태·일치 항목) ② 후보별 보류함·원본 보관 줄(종류·상태·사유) ③ 요약.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with c(tag, src, company_lc, phone_md5, url_md5, addr) as (values
  ('n01', 'site6', 'mandala hospitality group', null, 'e377a0eab73c1498f5fbd14d7a8dc77d', 'Toàn QuốcBắc GiangBình Thuận'),
  ('n02', 'site18', 'chuỗi cửa hàng tiện lợi 7-eleven', null, 'f0878d883d848b8d0ed46c77d701689c', 'Hà Nội, Hà Nội'),
  ('n03', 'muaban', null, null, 'd80c06bea33336785a44e9fdf8e8a86f', 'Huyện Quế Võ, Bắc Ninh'),
  ('n04', 'muaban', null, null, 'fb187b3e7f701381acfc7089292bf2bd', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n05', 'chotot', 'dragonjet - làm ngồi, phòng thường, không có cửa từ, được mang điện thoại vào xưởng. - thời gian phỏng vấn: sáng từ 8h30, chiều từ 14h30 - thời gian làm việc ca ngày 8h-20h, ca đêm 20h-', null, '8c4ccfe4bf3e6c6f28b7c76f03169b9b', 'Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n06', 'chotot', 'công ty cổ phần in và bao bì goldsun', null, 'fc047d89844e74a36eaf0a99a2e76341', 'Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n07', 'site12', 'công ty tnhh hichiko', null, '128727257df2647c76e1bcfd535f62be', '91 Lĩnh Nam, Mai Động, Hoàng Mai, Hà Nội, Hà Nội, Quận Hoàng Mai'),
  ('n08', 'site12', 'công ty cp bệnh viện đa khoa quốc tế vinmec', null, '1c049fc3f3183ab3d9a5e16031f5a7f3', 'Vinmec Head Office, 458 Minh Khai, Hai Bà Trưng, Hà Nội, Hà Nội, Quận Hai Bà Trưng'),
  ('n09', 'site16', 'kreen indonesia', null, '201a2fbbd0a804dff2e3f670888fc324', 'Rukan CBD, Jl. Green Lake City Boulevard No.5, Gondrong, Cipondoh, Tangerang City, Banten 15146, Quận Cầu Giấy, Hà Nội'),
  ('n10', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '419fd2df78fb29b8738e02126983d07a', 'Từ Sơn, Bắc Ninh'),
  ('n11', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'd0bceac5d52fdccafb578a893400f7ba', 'Từ Sơn, Bắc Ninh'),
  ('n12', 'site17', 'công ty tnhh better resin', null, '272bc95e1ab4176608ef7022b2e20abc', 'Tiên Du, Bắc Ninh'),
  ('n13', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '8317f9ae11e17a0680e13f9fc470449e', 'Từ Sơn, Bắc Ninh'),
  ('n14', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '040f92a053e367971e62f71806c73cd1', 'Từ Sơn, Bắc Ninh'),
  ('n15', 'site17', 'công ty tnhh seojin việt nam', null, 'a43bd9b8444eba101bc7fed44e25eaa7', 'Lô B1, B2, B3, B6, B7 KCN Song Khê – Nội Hoàng (Phía Bắc), Tiền Phong, Bắc Ninh'),
  ('n16', 'site4', 'công ty tnhh nước giải khát tân đô', null, 'a70bb151343836e9bec1c3c273fd3c97', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n17', 'site8', 'công ty cổ phần cpt group', null, 'e21157d666213ff72eebf25c0ce0e232', 'Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, TP Bắc Ninh, Việt Nam 
Địa chỉ cũ : Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, Thành phố Bắc Ninh, Việt Nam, Xã Hiệp Hòa, Bắc Ninh'),
  ('n18', 'site2', 'chị nam', null, 'ce9f1f8cae7c2f5fd1b1956bc82c0b51', 'Phường 17, Quận Gò Vấp, TP.HCM, Phường 17, Quận Gò Vấp, TP.HCM, TP.HCM'),
  ('n19', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'fced47f870504b401d97af20645dffc6', 'Từ Sơn, Bắc Ninh'),
  ('n20', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '5ee42845e80b0eb5045ab4e0683dc847', 'Từ Sơn, Bắc Ninh'),
  ('n21', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'c8bb6dc162d893ef2d5b671421ae63b8', 'Bắc Ninh, Bắc Ninh'),
  ('n22', 'site17', 'công ty tnhh lf logistics (việt nam)', '920e91916c04ebc127977290f66b281f', 'fbbf34985ad01d66cfe9ca180426bc45', 'Kho Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh'),
  ('n23', 'site4', 'công ty tnhh nước giải khát tân đô', null, 'cdc8458e64da657d72d035cc2399aeb6', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n24', 'site4', 'công ty tnhh nước giải khát tân đô', null, '9e7bb2e8b1d0863e11bb5b4b98a452c4', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n25', 'site8', 'công ty dịch vụ mobifone khu vực 1 - chi nhánh tổng công ty viễn thông mobifone', null, '0f82f4743939539b65a9cc38e3053d55', 'Số 6, Phường Kim Liên, Quận Đống Đa, Hà Nội, Hà Nội, Hà Nội'),
  ('n26', 'site8', 'công ty cổ phần xây dựng và vật tư thiết bị 1', null, '617c281e08e108e9cc6ab1309b56b7a4', 'Dự án đường 2.5 Hà Nội. Hoặc dự án ở Vĩnh Yên, Vĩnh Phúc, Phường Thanh Xuân, Hà Nội'),
  ('n27', 'site2', 'công ty tnhh một thành viên nhựa gia hân', null, '8876a83b77d80ac052291b2e8bf99089', 'Xã Tân Thạnh Đông, Huyện Củ Chi, TP.HCM, Xã Tân Thạnh Đông, Huyện Củ Chi, TP.HCM, TP.HCM'),
  ('n28', 'site6', 'mandala hospitality group', null, 'eb70fc2fbd80b4c0df27e462a2f21b7d', 'Bắc GiangHải DươngLạng Sơn'),
  ('n29', 'site18', 'công ty phú thái group', null, '40b5c21b1f9d98b2724c8209b65a6d3f', 'Hà Nội, Hà Nội'),
  ('n30', 'muaban', null, null, '32f26f0e335847dd37468bf14406c4e1', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n31', 'muaban', null, null, '414436deb5d3a86daef826bd975cb456', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n32', 'chotot', 'công ty cp nhân lực ama', null, '4ce8433a6c7cde539483410d7a94cd2d', 'KCN Quế Võ 1, Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n33', 'chotot', 'công ty tnhh nội thất và quảng cáo á đông', null, '4852934e15ed40abbd7975c5aa50b257', '268 Trần Phú, Phường Đình Bảng, Thị xã Từ Sơn, Bắc Ninh'),
  ('n34', 'site12', 'careerviet', null, '900dac8cfd7896124d73108295cac684', 'VIT Tower, 519 Kim Mã, Phường Giảng Võ, Thành phố Hà Nội, Việt Nam, Hà Nội, Quận Ba Đình'),
  ('n35', 'site12', 'careerviet', null, 'e799a08ee0500c80389d2443f6d3c416', 'VIT Tower, 519 Kim Mã, Phường Giảng Võ, Thành phố Hà Nội, Việt Nam, Hà Nội, Quận Ba Đình'),
  ('n36', 'site16', 'kreen indonesia', null, 'cfc697a7d31128071a30a7f3a054ca82', 'Rukan CBD, Jl. Green Lake City Boulevard No.5, Gondrong, Cipondoh, Tangerang City, Banten 15146, Quận Cầu Giấy, Hà Nội'),
  ('n37', 'site4', 'công ty tnhh nước giải khát tân đô', null, '17102367ce429d5e01176c4ca4d8cac0', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n38', 'site4', 'công ty tnhh emc vina', null, '75a451c49c457922f64ef071c06d3299', 'Ngọc Khám, Gia Đông, Thuận Thành, Bắc Ninh, Bắc Ninh, Bắc Ninh'),
  ('n39', 'site8', 'công ty cổ phần tư vấn xây dựng thành phát hưng yên', null, '6faa095b90167dee7a804a4fc8fe6bc1', 'Thôn Lại Ốc, Xã Nghĩa Trụ, Tỉnh Hưng Yên, Hà Nội, Hà Nội')),
m as (
  select c.tag, j.id, j.active, j.admin_hidden, j.duplicate_status, j.source, j.created_at, left(coalesce(j.title, ''), 50) as title,
         c.url_md5 is not null and md5(coalesce(j.source_url, '')) = c.url_md5 as same_source,
         c.addr is not null and exists (select 1 from public.job_work_locations w where w.job_id = j.id and w.normalized_address = public.admin_location_key(c.addr)) as same_place,
         c.company_lc is not null and lower(coalesce(j.company, '')) = c.company_lc as same_company,
         c.phone_md5 is not null and md5(coalesce(public.job_phone_digits(j.employer_phone), '')) = c.phone_md5 as same_phone
    from c cross join public.local_jobs j
   where (c.url_md5 is not null and md5(coalesce(j.source_url, '')) = c.url_md5)
      or (c.company_lc is not null and lower(coalesce(j.company, '')) = c.company_lc)
      or (c.phone_md5 is not null and md5(coalesce(public.job_phone_digits(j.employer_phone), '')) = c.phone_md5))
select '::notice::[공고 ' || tag || '] #' || id || ' active=' || active || ' hidden=' || admin_hidden || ' dup=' || coalesce(duplicate_status, '-')
       || ' 출처 ' || coalesce(source, '?') || ' 등록 ' || left(created_at::text, 10) || ' | ' || title
       || ' | 같은 공고(원본 글+근무지) ' || (same_source and same_place) || ' · 같은 원본 글 ' || same_source || ' · 같은 근무지 ' || same_place
       || ' · 같은 회사 ' || same_company || ' · 같은 전화 ' || same_phone
  from m order by tag, id;
with c(tag, src, company_lc, phone_md5, url_md5, addr) as (values
  ('n01', 'site6', 'mandala hospitality group', null, 'e377a0eab73c1498f5fbd14d7a8dc77d', 'Toàn QuốcBắc GiangBình Thuận'),
  ('n02', 'site18', 'chuỗi cửa hàng tiện lợi 7-eleven', null, 'f0878d883d848b8d0ed46c77d701689c', 'Hà Nội, Hà Nội'),
  ('n03', 'muaban', null, null, 'd80c06bea33336785a44e9fdf8e8a86f', 'Huyện Quế Võ, Bắc Ninh'),
  ('n04', 'muaban', null, null, 'fb187b3e7f701381acfc7089292bf2bd', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n05', 'chotot', 'dragonjet - làm ngồi, phòng thường, không có cửa từ, được mang điện thoại vào xưởng. - thời gian phỏng vấn: sáng từ 8h30, chiều từ 14h30 - thời gian làm việc ca ngày 8h-20h, ca đêm 20h-', null, '8c4ccfe4bf3e6c6f28b7c76f03169b9b', 'Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n06', 'chotot', 'công ty cổ phần in và bao bì goldsun', null, 'fc047d89844e74a36eaf0a99a2e76341', 'Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n07', 'site12', 'công ty tnhh hichiko', null, '128727257df2647c76e1bcfd535f62be', '91 Lĩnh Nam, Mai Động, Hoàng Mai, Hà Nội, Hà Nội, Quận Hoàng Mai'),
  ('n08', 'site12', 'công ty cp bệnh viện đa khoa quốc tế vinmec', null, '1c049fc3f3183ab3d9a5e16031f5a7f3', 'Vinmec Head Office, 458 Minh Khai, Hai Bà Trưng, Hà Nội, Hà Nội, Quận Hai Bà Trưng'),
  ('n09', 'site16', 'kreen indonesia', null, '201a2fbbd0a804dff2e3f670888fc324', 'Rukan CBD, Jl. Green Lake City Boulevard No.5, Gondrong, Cipondoh, Tangerang City, Banten 15146, Quận Cầu Giấy, Hà Nội'),
  ('n10', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '419fd2df78fb29b8738e02126983d07a', 'Từ Sơn, Bắc Ninh'),
  ('n11', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'd0bceac5d52fdccafb578a893400f7ba', 'Từ Sơn, Bắc Ninh'),
  ('n12', 'site17', 'công ty tnhh better resin', null, '272bc95e1ab4176608ef7022b2e20abc', 'Tiên Du, Bắc Ninh'),
  ('n13', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '8317f9ae11e17a0680e13f9fc470449e', 'Từ Sơn, Bắc Ninh'),
  ('n14', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '040f92a053e367971e62f71806c73cd1', 'Từ Sơn, Bắc Ninh'),
  ('n15', 'site17', 'công ty tnhh seojin việt nam', null, 'a43bd9b8444eba101bc7fed44e25eaa7', 'Lô B1, B2, B3, B6, B7 KCN Song Khê – Nội Hoàng (Phía Bắc), Tiền Phong, Bắc Ninh'),
  ('n16', 'site4', 'công ty tnhh nước giải khát tân đô', null, 'a70bb151343836e9bec1c3c273fd3c97', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n17', 'site8', 'công ty cổ phần cpt group', null, 'e21157d666213ff72eebf25c0ce0e232', 'Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, TP Bắc Ninh, Việt Nam 
Địa chỉ cũ : Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, Thành phố Bắc Ninh, Việt Nam, Xã Hiệp Hòa, Bắc Ninh'),
  ('n18', 'site2', 'chị nam', null, 'ce9f1f8cae7c2f5fd1b1956bc82c0b51', 'Phường 17, Quận Gò Vấp, TP.HCM, Phường 17, Quận Gò Vấp, TP.HCM, TP.HCM'),
  ('n19', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'fced47f870504b401d97af20645dffc6', 'Từ Sơn, Bắc Ninh'),
  ('n20', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '5ee42845e80b0eb5045ab4e0683dc847', 'Từ Sơn, Bắc Ninh'),
  ('n21', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'c8bb6dc162d893ef2d5b671421ae63b8', 'Bắc Ninh, Bắc Ninh'),
  ('n22', 'site17', 'công ty tnhh lf logistics (việt nam)', '920e91916c04ebc127977290f66b281f', 'fbbf34985ad01d66cfe9ca180426bc45', 'Kho Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh'),
  ('n23', 'site4', 'công ty tnhh nước giải khát tân đô', null, 'cdc8458e64da657d72d035cc2399aeb6', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n24', 'site4', 'công ty tnhh nước giải khát tân đô', null, '9e7bb2e8b1d0863e11bb5b4b98a452c4', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n25', 'site8', 'công ty dịch vụ mobifone khu vực 1 - chi nhánh tổng công ty viễn thông mobifone', null, '0f82f4743939539b65a9cc38e3053d55', 'Số 6, Phường Kim Liên, Quận Đống Đa, Hà Nội, Hà Nội, Hà Nội'),
  ('n26', 'site8', 'công ty cổ phần xây dựng và vật tư thiết bị 1', null, '617c281e08e108e9cc6ab1309b56b7a4', 'Dự án đường 2.5 Hà Nội. Hoặc dự án ở Vĩnh Yên, Vĩnh Phúc, Phường Thanh Xuân, Hà Nội'),
  ('n27', 'site2', 'công ty tnhh một thành viên nhựa gia hân', null, '8876a83b77d80ac052291b2e8bf99089', 'Xã Tân Thạnh Đông, Huyện Củ Chi, TP.HCM, Xã Tân Thạnh Đông, Huyện Củ Chi, TP.HCM, TP.HCM'),
  ('n28', 'site6', 'mandala hospitality group', null, 'eb70fc2fbd80b4c0df27e462a2f21b7d', 'Bắc GiangHải DươngLạng Sơn'),
  ('n29', 'site18', 'công ty phú thái group', null, '40b5c21b1f9d98b2724c8209b65a6d3f', 'Hà Nội, Hà Nội'),
  ('n30', 'muaban', null, null, '32f26f0e335847dd37468bf14406c4e1', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n31', 'muaban', null, null, '414436deb5d3a86daef826bd975cb456', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n32', 'chotot', 'công ty cp nhân lực ama', null, '4ce8433a6c7cde539483410d7a94cd2d', 'KCN Quế Võ 1, Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n33', 'chotot', 'công ty tnhh nội thất và quảng cáo á đông', null, '4852934e15ed40abbd7975c5aa50b257', '268 Trần Phú, Phường Đình Bảng, Thị xã Từ Sơn, Bắc Ninh'),
  ('n34', 'site12', 'careerviet', null, '900dac8cfd7896124d73108295cac684', 'VIT Tower, 519 Kim Mã, Phường Giảng Võ, Thành phố Hà Nội, Việt Nam, Hà Nội, Quận Ba Đình'),
  ('n35', 'site12', 'careerviet', null, 'e799a08ee0500c80389d2443f6d3c416', 'VIT Tower, 519 Kim Mã, Phường Giảng Võ, Thành phố Hà Nội, Việt Nam, Hà Nội, Quận Ba Đình'),
  ('n36', 'site16', 'kreen indonesia', null, 'cfc697a7d31128071a30a7f3a054ca82', 'Rukan CBD, Jl. Green Lake City Boulevard No.5, Gondrong, Cipondoh, Tangerang City, Banten 15146, Quận Cầu Giấy, Hà Nội'),
  ('n37', 'site4', 'công ty tnhh nước giải khát tân đô', null, '17102367ce429d5e01176c4ca4d8cac0', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n38', 'site4', 'công ty tnhh emc vina', null, '75a451c49c457922f64ef071c06d3299', 'Ngọc Khám, Gia Đông, Thuận Thành, Bắc Ninh, Bắc Ninh, Bắc Ninh'),
  ('n39', 'site8', 'công ty cổ phần tư vấn xây dựng thành phát hưng yên', null, '6faa095b90167dee7a804a4fc8fe6bc1', 'Thôn Lại Ốc, Xã Nghĩa Trụ, Tỉnh Hưng Yên, Hà Nội, Hà Nội'))
select '::notice::[보류함 ' || c.tag || '] ' || r.kind || ' 상태 ' || coalesce(r.meta->>'status', '-') || ' 사유 ' || left(coalesce(nullif(r.meta->>'reason', ''), '-'), 60)
       || ' 보관 ' || coalesce(left(coalesce(r.meta->>'held_at', r.meta->>'first_at'), 10), '?')
  from c join public.research_artifacts r
    on r.kind in ('location-hold', 'crawl-source')
   and ((c.url_md5 is not null and md5(coalesce(r.payload->>'source_url', '')) = c.url_md5)
     or (c.phone_md5 is not null and md5(coalesce(public.job_phone_digits(r.payload->>'employer_phone'), '')) = c.phone_md5))
 order by c.tag, r.kind, r.name;
with c(tag, src, company_lc, phone_md5, url_md5, addr) as (values
  ('n01', 'site6', 'mandala hospitality group', null, 'e377a0eab73c1498f5fbd14d7a8dc77d', 'Toàn QuốcBắc GiangBình Thuận'),
  ('n02', 'site18', 'chuỗi cửa hàng tiện lợi 7-eleven', null, 'f0878d883d848b8d0ed46c77d701689c', 'Hà Nội, Hà Nội'),
  ('n03', 'muaban', null, null, 'd80c06bea33336785a44e9fdf8e8a86f', 'Huyện Quế Võ, Bắc Ninh'),
  ('n04', 'muaban', null, null, 'fb187b3e7f701381acfc7089292bf2bd', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n05', 'chotot', 'dragonjet - làm ngồi, phòng thường, không có cửa từ, được mang điện thoại vào xưởng. - thời gian phỏng vấn: sáng từ 8h30, chiều từ 14h30 - thời gian làm việc ca ngày 8h-20h, ca đêm 20h-', null, '8c4ccfe4bf3e6c6f28b7c76f03169b9b', 'Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n06', 'chotot', 'công ty cổ phần in và bao bì goldsun', null, 'fc047d89844e74a36eaf0a99a2e76341', 'Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n07', 'site12', 'công ty tnhh hichiko', null, '128727257df2647c76e1bcfd535f62be', '91 Lĩnh Nam, Mai Động, Hoàng Mai, Hà Nội, Hà Nội, Quận Hoàng Mai'),
  ('n08', 'site12', 'công ty cp bệnh viện đa khoa quốc tế vinmec', null, '1c049fc3f3183ab3d9a5e16031f5a7f3', 'Vinmec Head Office, 458 Minh Khai, Hai Bà Trưng, Hà Nội, Hà Nội, Quận Hai Bà Trưng'),
  ('n09', 'site16', 'kreen indonesia', null, '201a2fbbd0a804dff2e3f670888fc324', 'Rukan CBD, Jl. Green Lake City Boulevard No.5, Gondrong, Cipondoh, Tangerang City, Banten 15146, Quận Cầu Giấy, Hà Nội'),
  ('n10', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '419fd2df78fb29b8738e02126983d07a', 'Từ Sơn, Bắc Ninh'),
  ('n11', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'd0bceac5d52fdccafb578a893400f7ba', 'Từ Sơn, Bắc Ninh'),
  ('n12', 'site17', 'công ty tnhh better resin', null, '272bc95e1ab4176608ef7022b2e20abc', 'Tiên Du, Bắc Ninh'),
  ('n13', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '8317f9ae11e17a0680e13f9fc470449e', 'Từ Sơn, Bắc Ninh'),
  ('n14', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '040f92a053e367971e62f71806c73cd1', 'Từ Sơn, Bắc Ninh'),
  ('n15', 'site17', 'công ty tnhh seojin việt nam', null, 'a43bd9b8444eba101bc7fed44e25eaa7', 'Lô B1, B2, B3, B6, B7 KCN Song Khê – Nội Hoàng (Phía Bắc), Tiền Phong, Bắc Ninh'),
  ('n16', 'site4', 'công ty tnhh nước giải khát tân đô', null, 'a70bb151343836e9bec1c3c273fd3c97', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n17', 'site8', 'công ty cổ phần cpt group', null, 'e21157d666213ff72eebf25c0ce0e232', 'Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, TP Bắc Ninh, Việt Nam 
Địa chỉ cũ : Cụm công nghiệp Hiệp Hoà, Phường Hiệp Hòa, Thành phố Bắc Ninh, Việt Nam, Xã Hiệp Hòa, Bắc Ninh'),
  ('n18', 'site2', 'chị nam', null, 'ce9f1f8cae7c2f5fd1b1956bc82c0b51', 'Phường 17, Quận Gò Vấp, TP.HCM, Phường 17, Quận Gò Vấp, TP.HCM, TP.HCM'),
  ('n19', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'fced47f870504b401d97af20645dffc6', 'Từ Sơn, Bắc Ninh'),
  ('n20', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', '5ee42845e80b0eb5045ab4e0683dc847', 'Từ Sơn, Bắc Ninh'),
  ('n21', 'site17', null, 'c43c18cabd352d2bcb5909d32de60a5d', 'c8bb6dc162d893ef2d5b671421ae63b8', 'Bắc Ninh, Bắc Ninh'),
  ('n22', 'site17', 'công ty tnhh lf logistics (việt nam)', '920e91916c04ebc127977290f66b281f', 'fbbf34985ad01d66cfe9ca180426bc45', 'Kho Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh'),
  ('n23', 'site4', 'công ty tnhh nước giải khát tân đô', null, 'cdc8458e64da657d72d035cc2399aeb6', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n24', 'site4', 'công ty tnhh nước giải khát tân đô', null, '9e7bb2e8b1d0863e11bb5b4b98a452c4', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n25', 'site8', 'công ty dịch vụ mobifone khu vực 1 - chi nhánh tổng công ty viễn thông mobifone', null, '0f82f4743939539b65a9cc38e3053d55', 'Số 6, Phường Kim Liên, Quận Đống Đa, Hà Nội, Hà Nội, Hà Nội'),
  ('n26', 'site8', 'công ty cổ phần xây dựng và vật tư thiết bị 1', null, '617c281e08e108e9cc6ab1309b56b7a4', 'Dự án đường 2.5 Hà Nội. Hoặc dự án ở Vĩnh Yên, Vĩnh Phúc, Phường Thanh Xuân, Hà Nội'),
  ('n27', 'site2', 'công ty tnhh một thành viên nhựa gia hân', null, '8876a83b77d80ac052291b2e8bf99089', 'Xã Tân Thạnh Đông, Huyện Củ Chi, TP.HCM, Xã Tân Thạnh Đông, Huyện Củ Chi, TP.HCM, TP.HCM'),
  ('n28', 'site6', 'mandala hospitality group', null, 'eb70fc2fbd80b4c0df27e462a2f21b7d', 'Bắc GiangHải DươngLạng Sơn'),
  ('n29', 'site18', 'công ty phú thái group', null, '40b5c21b1f9d98b2724c8209b65a6d3f', 'Hà Nội, Hà Nội'),
  ('n30', 'muaban', null, null, '32f26f0e335847dd37468bf14406c4e1', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n31', 'muaban', null, null, '414436deb5d3a86daef826bd975cb456', 'TP. Bắc Ninh, Bắc Ninh'),
  ('n32', 'chotot', 'công ty cp nhân lực ama', null, '4ce8433a6c7cde539483410d7a94cd2d', 'KCN Quế Võ 1, Xã Phương Liễu, Huyện Quế Võ, Bắc Ninh'),
  ('n33', 'chotot', 'công ty tnhh nội thất và quảng cáo á đông', null, '4852934e15ed40abbd7975c5aa50b257', '268 Trần Phú, Phường Đình Bảng, Thị xã Từ Sơn, Bắc Ninh'),
  ('n34', 'site12', 'careerviet', null, '900dac8cfd7896124d73108295cac684', 'VIT Tower, 519 Kim Mã, Phường Giảng Võ, Thành phố Hà Nội, Việt Nam, Hà Nội, Quận Ba Đình'),
  ('n35', 'site12', 'careerviet', null, 'e799a08ee0500c80389d2443f6d3c416', 'VIT Tower, 519 Kim Mã, Phường Giảng Võ, Thành phố Hà Nội, Việt Nam, Hà Nội, Quận Ba Đình'),
  ('n36', 'site16', 'kreen indonesia', null, 'cfc697a7d31128071a30a7f3a054ca82', 'Rukan CBD, Jl. Green Lake City Boulevard No.5, Gondrong, Cipondoh, Tangerang City, Banten 15146, Quận Cầu Giấy, Hà Nội'),
  ('n37', 'site4', 'công ty tnhh nước giải khát tân đô', null, '17102367ce429d5e01176c4ca4d8cac0', 'Km 9,2 đường Thăng Long Nội Bài, khu công nghiệp Quang Minh, Thị Trấn Quang Minh, Huyện Mê Linh, Thành phố Hà Nội, Việt Nam, Bắc Ninh, Bắc Ninh'),
  ('n38', 'site4', 'công ty tnhh emc vina', null, '75a451c49c457922f64ef071c06d3299', 'Ngọc Khám, Gia Đông, Thuận Thành, Bắc Ninh, Bắc Ninh, Bắc Ninh'),
  ('n39', 'site8', 'công ty cổ phần tư vấn xây dựng thành phát hưng yên', null, '6faa095b90167dee7a804a4fc8fe6bc1', 'Thôn Lại Ốc, Xã Nghĩa Trụ, Tỉnh Hưng Yên, Hà Nội, Hà Nội'))
select '::notice::[요약] 후보 ' || count(*) || '건 · 같은 공고(원본 글+근무지) 있는 후보 '
       || count(*) filter (where exists (select 1 from public.local_jobs j where c.url_md5 is not null and md5(coalesce(j.source_url, '')) = c.url_md5
            and c.addr is not null and exists (select 1 from public.job_work_locations w where w.job_id = j.id and w.normalized_address = public.admin_location_key(c.addr)))) || '건'
       || ' · 같은 원본 글 공고 있는 후보 ' || count(*) filter (where exists (select 1 from public.local_jobs j where c.url_md5 is not null and md5(coalesce(j.source_url, '')) = c.url_md5)) || '건'
       || ' · 보류함(location-hold) 줄 있는 후보 ' || count(*) filter (where exists (select 1 from public.research_artifacts r where r.kind = 'location-hold' and c.url_md5 is not null and md5(coalesce(r.payload->>'source_url', '')) = c.url_md5)) || '건'
       || ' · 원본 보관(crawl-source) 줄 있는 후보 ' || count(*) filter (where exists (select 1 from public.research_artifacts r where r.kind = 'crawl-source' and c.url_md5 is not null and md5(coalesce(r.payload->>'source_url', '')) = c.url_md5)) || '건'
  from c;
