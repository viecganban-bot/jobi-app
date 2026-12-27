-- 크롤링 재구축 5-3에서 확인(작업 그룹 #1503, 대표 2026-12-11 "핀 누락은 반드시 해결 — 기존 위치 처리 경로에서 원인을 고친다"):
-- 공고가 등록되는 순간 위치 원본 변경 트리거(location_private.refresh_cache)가 위치 대기 줄을 state='deferred'로 만들어 둔다(아직 한 번도 찾지 않은 자리표).
-- 그런데 처리권(map_r1_claim_job_v2·map_r1_claim_batch)의 '미뤄진 줄은 1시간 안에 다시 잡지 않는다'는 조건이 이 자리표에도 걸려,
-- 저장 직후의 위치 찾기(받는 곳·위치 확인 서버)가 아무것도 하지 않고 끝난다 → 핀이 없어 공개가 1시간 넘게 밀린다.
-- 그 조건은 위치 찾기가 실제로 미룬 줄(한도·예산 — map_r1_complete가 결과를 provider_result에 적는다)에만 걸리게 한다.
-- 자리표는 provider_result가 없다. 실제로 미뤄진 줄의 1시간 대기, 실패 상한·하루 재확인, VietMap·Google 한도는 그대로다.
-- 함수 본문에서 그 조건만 바꾼다(20261124140000과 같은 방식). 줄이 없거나 두 번 있으면 RAISE로 전체 취소.
begin;
do $patch$
declare definition text; fn regprocedure; old_line text; new_line text;
begin
 old_line := 'r.snapshot=snap and r.state=''deferred'' and r.updated_at > now()-interval ''1 hour''';
 new_line := 'r.snapshot=snap and r.state=''deferred'' and r.provider_result is not null and r.updated_at > now()-interval ''1 hour''';
 foreach fn in array array['public.map_r1_claim_job_v2(bigint,uuid,boolean)'::regprocedure, 'public.map_r1_claim_batch(integer,uuid)'::regprocedure] loop
  definition := pg_get_functiondef(fn);
  if position(old_line in definition) = 0 then raise exception 'deferred-wait line not found in %', fn; end if;
  if position(old_line in substr(definition, position(old_line in definition) + 1)) > 0 then raise exception 'deferred-wait line appears twice in %', fn; end if;
  execute replace(definition, old_line, new_line);
 end loop;
end$patch$;
commit;
