import { cardSalary } from '../../lib/mainJobCards'
import { T } from '../../lib/i18n'
import type { Job } from '../../types/job'

/** 카드 급여 한 줄(원문 금액 그대로, cardSalary 한 곳) */
export default function PayLine({ job }: { job: Job }) {
  const salary = cardSalary(job)
  if (!salary) return <T>Xem chi tiết</T>
  return salary.lines ? <T>Xem lương theo vị trí</T> : <>{salary.text}</>
}
