-- Clock reminders are switched on per employee (off by default)
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS "timeRemindersEnabled" BOOLEAN NOT NULL DEFAULT false;
-- Keep the current test person getting reminders
UPDATE "Employee" SET "timeRemindersEnabled" = true
WHERE "id" = (SELECT "timeRemindersTestEmployeeId" FROM "CompanySettings" WHERE "id" = 'default');
