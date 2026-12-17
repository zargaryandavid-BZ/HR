-- CreateTable
CREATE TABLE "KioskEvent" (
    "id" TEXT NOT NULL,
    "timeEntryId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "method" "ClockMethod" NOT NULL,
    "photo" BYTEA,
    "hasPhoto" BOOLEAN NOT NULL DEFAULT false,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KioskEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KioskEvent_timeEntryId_idx" ON "KioskEvent"("timeEntryId");

-- CreateIndex
CREATE INDEX "KioskEvent_employeeId_createdAt_idx" ON "KioskEvent"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "KioskEvent_hasPhoto_createdAt_idx" ON "KioskEvent"("hasPhoto", "createdAt");

-- AddForeignKey
ALTER TABLE "KioskEvent" ADD CONSTRAINT "KioskEvent_timeEntryId_fkey" FOREIGN KEY ("timeEntryId") REFERENCES "TimeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KioskEvent" ADD CONSTRAINT "KioskEvent_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Photos are only reachable through the app's own API
ALTER TABLE "KioskEvent" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Deny anon direct access" ON "KioskEvent"
  FOR ALL TO anon USING (false) WITH CHECK (false);
CREATE POLICY "Deny authenticated direct access" ON "KioskEvent"
  FOR ALL TO authenticated USING (false) WITH CHECK (false);
