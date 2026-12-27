import { compassHeading, smoothAngle } from './heading.ts'
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
eq(compassHeading({ alpha: 0, absolute: true }), 0, '안드로이드 alpha 0 = 북쪽')
eq(compassHeading({ alpha: 90, absolute: true }), 270, '안드로이드 alpha 90(반시계) = 서쪽(270)')
eq(compassHeading({ alpha: 350, absolute: true }), 10, 'alpha 350 = 북동쪽 10도')
eq(compassHeading({ webkitCompassHeading: 123 }), 123, '아이폰은 webkitCompassHeading 그대로')
eq(compassHeading({ alpha: 90, absolute: false }), null, '절대 방향이 아닌 alpha는 쓰지 않음(방향이 있는 척 안 함)')
eq(compassHeading({ alpha: null, absolute: true }), null, '값 없으면 null')
eq(compassHeading({ webkitCompassHeading: 350 }, 90), 80, '화면 회전 각도 반영')
eq(smoothAngle(null, 40), 40, '처음 값은 그대로')
eq(Math.round(smoothAngle(350, 10, 1)), 370, '350→10은 +20도로(한 바퀴 돌지 않음)')
eq(Math.round(smoothAngle(10, 350, 1)), -10, '10→350은 -20도로')
eq(smoothAngle(0, 90, 0.5), 45, '절반만 이동')
console.log('heading: compass heading and smoothing passed')
