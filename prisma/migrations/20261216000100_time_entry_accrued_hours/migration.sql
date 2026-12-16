-- Hours already credited to accrual per shift, so resumed shifts are not double-counted
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "accruedHours" DOUBLE PRECISION;
