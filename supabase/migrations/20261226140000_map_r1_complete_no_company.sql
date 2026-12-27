-- 대표 2026-12-26 "바꿀 건 회사명 조건뿐입니다"(#1867): 회사 이름이 없어도 번지까지 적힌 근무지를 지도에서 찾은 글은 등록한다.
-- 저장 뒤 위치 기록(map_r1_complete)이 회사 칸이 빈 공고의 정확한 좌표를 거절해 핀이 붙지 않았다(첫 두 건 모두 pin:no_location).
-- 함수 본문에서 회사 이름 조건만 뗀다. 근거(evidence) 필수·좌표 범위·출처·근무지 주소 대조·권한은 그대로다.
-- 20261211130000과 같은 방식: 줄이 없거나 두 번 있으면 RAISE로 전체 취소.
begin;
do $patch$
declare definition text; old_line text; new_line text;
begin
 definition := pg_get_functiondef('public.map_r1_complete(bigint,uuid,jsonb)'::regprocedure);
 old_line := 'if k=''exact'' and (nullif(btrim(r.snapshot->>''company''),'''') is null or nullif(btrim(p_result->>''evidence''),'''') is null) then raise exception ''invalid exact evidence'';end if;';
 new_line := 'if k=''exact'' and nullif(btrim(p_result->>''evidence''),'''') is null then raise exception ''invalid exact evidence'';end if;';
 if position(old_line in definition) = 0 then raise exception 'company condition not found in map_r1_complete'; end if;
 if position(old_line in substr(definition, position(old_line in definition) + 1)) > 0 then raise exception 'company condition appears twice in map_r1_complete'; end if;
 execute replace(definition, old_line, new_line);
end$patch$;
commit;
