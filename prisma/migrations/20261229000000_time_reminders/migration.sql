-- Clock reminders by text and call: off by default, optional single test employee
ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "timeRemindersEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "timeRemindersTestEmployeeId" TEXT;
