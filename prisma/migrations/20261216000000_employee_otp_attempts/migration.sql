-- Track failed verification attempts per OTP so codes can't be brute-forced
ALTER TABLE "EmployeeOTP" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
