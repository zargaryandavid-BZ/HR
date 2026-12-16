import { processAccrual } from "@/lib/accrual";

/** Run PTO and sick accrual for newly approved/logged work hours */
export async function triggerAccrualForHoursWorked(
  employeeId: string,
  hoursWorked: number
) {
  if (hoursWorked <= 0) return;

  await Promise.all([
    processAccrual(employeeId, "pto", hoursWorked),
    processAccrual(employeeId, "sick", hoursWorked),
  ]);
}

/**
 * Credit accrual for a shift that was just clocked out, counting only hours not
 * credited before. A shift resumed the same day was already credited at its
 * first clock-out, so crediting its full total again would double-count.
 * Call after saving `accruedHours: hoursWorked` on the entry.
 */
export async function triggerAccrualForClockOut(
  employeeId: string,
  hoursWorked: number,
  previouslyAccruedHours: number | null
) {
  await triggerAccrualForHoursWorked(employeeId, hoursWorked - (previouslyAccruedHours ?? 0));
}

/** Hours already credited for a completed shift that is being resumed */
export function accruedHoursOnResume(entry: {
  accruedHours: number | null;
  hoursWorked: number | null;
}): number {
  // Entries completed before accruedHours existed were credited their full hoursWorked
  return entry.accruedHours ?? entry.hoursWorked ?? 0;
}
