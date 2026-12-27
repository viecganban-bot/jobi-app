-- 20261211100000_job_intake_publish.sql 시험 DB 확인(폐기용, 작은 표): 함수 모양·권한만 본다.
-- 실제 동작(공개·거부·사진 대조·다른 규정에 막힘)은 전체 migration을 적용한 DB에서 job_intake_publish.concurrent.mjs가 시험한다.
do $test$
declare out jsonb;
begin
  -- 없는 공고는 아무것도 쓰지 않고 이유만 돌려준다
  out := public.job_intake_publish(-1, '{"expect_updated_at":null,"inspect":{"publishable":true,"items":[]}}');
  if out <> '{"published":false,"reason":"missing"}'::jsonb then raise exception '① 없는 공고 응답 다름: %', out; end if;
  -- 입력 모양 거부
  begin perform public.job_intake_publish(-1, '{"inspect":{"items":[]},"expect_updated_at":null,"active":true}'); raise exception '② 받지 않는 키를 받음';
  exception when check_violation then null; end;
  begin perform public.job_intake_publish(-1, '{"expect_updated_at":null}'); raise exception '② 검사 기록 없이 받음';
  exception when check_violation then null; end;
  begin perform public.job_intake_publish(-1, '{"inspect":{"items":[]}}'); raise exception '② expect_updated_at 없이 받음';
  exception when check_violation then null; end;
  raise notice 'job_intake_publish local test: 2개 경우 통과';
end $test$;
