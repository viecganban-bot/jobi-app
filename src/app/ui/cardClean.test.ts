import { tidyCompany, tidySalary, tidyTitle } from './cardClean.ts'
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
eq(tidyTitle('] tuyển dụng gấp nhiều vị trí'), 'tuyển dụng gấp nhiều vị trí', '앞의 떠돌이 닫는 괄호')
eq(tidyTitle('  Nhân Viên Phục Vụ - Full Time (Floor) - Hikari  '), 'Nhân Viên Phục Vụ - Full Time (Floor) - Hikari', '정상 제목은 그대로(안의 괄호·대시 유지)')
eq(tidyTitle('Tuyển nhân viên ('), 'Tuyển nhân viên', '끝의 열린 괄호')
eq(tidyTitle('] , '), '] ,', '지우면 빈 글이면 원래 글(앞뒤 공백만 정리)')
eq(tidyCompany('[Nhà Hàng El Gaucho]'), 'Nhà Hàng El Gaucho', '통째로 싼 대괄호')
eq(tidyCompany('Công ty [A] Việt Nam'), 'Công ty [A] Việt Nam', '중간 대괄호는 그대로')
eq(tidySalary('6.000.000 – 9.000.000 VNĐ/tháng.'), '6.000.000 – 9.000.000đ/tháng', 'VNĐ → đ, 끝 마침표')
eq(tidySalary('8.300.000 - 12.000.000 VNĐ'), '8.300.000 - 12.000.000đ', '단위 없는 범위')
eq(tidySalary('Từ 10.000.000đ/tháng'), 'Từ 10.000.000đ/tháng', '이미 정리된 값은 그대로')
eq(tidySalary('25-35k/h'), '25-35k/h', '시급 표기는 그대로')
console.log('app cardClean: 제목·회사·급여 표시 정리 통과')
