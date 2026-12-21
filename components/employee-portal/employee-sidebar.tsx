"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatDisplayDate } from "@/lib/dates";
import { Eye, EyeOff } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { TShirtSize } from "@prisma/client";
import { ClockQrCard } from "./clock-qr-card";
import { ImportantDatesPanel } from "./important-dates-panel";
import { EmployeePreferencesSection } from "./employee-preferences-section";
import { COMPANY_NAME } from "@/lib/branding";

type MeData = {
  id: string;
  firstName: string;
  lastName: string;
  preferredName?: string | null;
  // Contact
  phone?: string | null;
  personalEmail?: string | null;
  workEmail?: string | null;
  // Address
  addressStreet?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  // Personal
  birthdate?: string | null;
  // Employment
  jobTitle?: string | null;
  employmentType?: string;
  startDate?: string | null;
  /** May be string (old me API) or object (admin preview / new me API) */
  department?: string | { name: string } | null;
  position?: string | { name: string } | null;
  /** May be string (old me API) or object (admin preview / new me API) */
  manager?: string | { firstName: string; lastName: string } | null;
  // Compensation
  payType?: string | null;
  payRate?: number | null;
  payFrequency?: string | null;
  isNonExempt?: boolean | null;
  overtimeEligible?: boolean | null;
  compensationEffectiveDate?: string | null;
  // Emergency contact
  emergencyContactName?: string | null;
  emergencyContactRelation?: string | null;
  emergencyContactPhone?: string | null;
  // Preferences
  tshirtSize?: string | null;
  allergyInfo?: string | null;
};

const EMPLOYMENT_TYPE_LABEL: Record<string, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  CONTRACT: "Contract",
};

const PAY_FREQ_LABEL: Record<string, string> = {
  WEEKLY: "Weekly",
  BIWEEKLY: "Bi-weekly",
  SEMI_MONTHLY: "Twice monthly",
  MONTHLY: "Monthly",
};

function formatPayRate(rate: number, type: string): string {
  if (type === "HOURLY") return `$${rate.toFixed(2)} / hr`;
  return `$${rate.toLocaleString("en-US", { minimumFractionDigits: 0 })} / yr`;
}

function resolveString(val: string | { name: string } | null | undefined): string | null {
  if (!val) return null;
  if (typeof val === "object" && "name" in val) return val.name;
  return val;
}

function resolveManager(val: string | { firstName: string; lastName: string } | null | undefined): string | null {
  if (!val) return null;
  if (typeof val === "object") return `${val.firstName} ${val.lastName}`;
  return val;
}

/** A single labeled info row */
function InfoRow({ label, value, muted }: { label: string; value?: string | null; muted?: boolean }) {
  const isEmpty = !value;
  return (
    <div className="flex gap-1.5 items-start text-sm md:text-[11px]">
      <span className="text-muted-foreground shrink-0 w-24 md:w-[68px]">{label}</span>
      <span className={cn("font-medium leading-snug break-words min-w-0 flex-1", (isEmpty || muted) && "text-muted-foreground font-normal")}>
        {value || "—"}
      </span>
    </div>
  );
}

/** Sub-section label with separator */
function SectionLabel({ label, first = false }: { label: string; first?: boolean }) {
  return (
    <div className={cn("border-b pb-1", first ? "mb-2" : "mt-3.5 mb-2")}>
      <p className="text-xs md:text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
    </div>
  );
}

/** Sidebar: QR code card + expanded personal info with 4 sub-sections */
export function EmployeeSidebar() {
  const [personalVisible, setPersonalVisible] = useState(true);

  const { data: me, isLoading: meLoading } = useQuery<MeData>({
    queryKey: ["employee-me"],
    queryFn: async () => {
      const res = await fetch("/api/employee/me");
      const json = await res.json();
      return json.data;
    },
  });

  const fullName = me ? `${me.preferredName ?? me.firstName} ${me.lastName}` : "";

  if (meLoading) {
    return (
      <aside className="w-full space-y-4 md:w-[260px] md:shrink-0">
        <Skeleton className="h-60 w-full rounded-xl" />
        <Skeleton className="hidden h-96 w-full rounded-xl md:block" />
      </aside>
    );
  }

  // --- Derived values ---
  const deptName = resolveString(me?.department);
  const positionName = resolveString(me?.position);
  const managerName = resolveManager(me?.manager);
  const jobTitle = me?.jobTitle ?? positionName;

  const dob = me?.birthdate
    ? (() => { try { return formatDisplayDate(me.birthdate!); } catch { return null; } })()
    : null;

  const startDateFmt = me?.startDate
    ? (() => { try { return formatDisplayDate(me.startDate!); } catch { return null; } })()
    : null;

  const addressLine1 = me?.addressStreet ?? null;
  const addressLine2 = [me?.addressCity, me?.addressState && me?.addressZip ? `${me.addressState} ${me.addressZip}` : (me?.addressState ?? me?.addressZip)].filter(Boolean).join(", ") || null;
  const addressDisplay = addressLine1
    ? (addressLine2 ? `${addressLine1}\n${addressLine2}` : addressLine1)
    : null;

  const payRateDisplay = me?.payRate != null && me?.payType
    ? formatPayRate(me.payRate, me.payType)
    : null;

  const compensationEffectiveDateFmt = me?.compensationEffectiveDate
    ? (() => { try { return formatDisplayDate(me.compensationEffectiveDate!); } catch { return null; } })()
    : null;

  const hasEmergency =
    me?.emergencyContactName || me?.emergencyContactPhone || me?.emergencyContactRelation;

  return (
    <aside className="contents md:block md:w-[260px] md:shrink-0 md:space-y-3">
      {/* QR Card — first thing on a phone */}
      <div className="order-1 bg-white rounded-xl border p-4 md:p-3 space-y-2 md:order-none">
        <ClockQrCard />

        <div>
          <p className="text-base md:text-[12px] font-semibold leading-tight truncate">{fullName}</p>
          <p className="text-xs md:text-[10px] text-muted-foreground truncate">
            {jobTitle ?? ""}{jobTitle ? " · " : ""}{COMPANY_NAME}
          </p>
        </div>

        {/* Important dates trigger */}
        <div className="border-t pt-2 -mx-1 px-1">
          <ImportantDatesPanel />
        </div>
      </div>

      {/* Personal Info — 4 sub-sections with global privacy toggle */}
      <div className="order-3 bg-white rounded-xl border p-4 md:p-3 md:order-none">
        {/* Card header with eye toggle */}
        <div className="flex items-center justify-between border-b pb-1.5 mb-2">
          <p className="text-sm md:text-[11px] font-semibold text-slate-700">My Information</p>
          <button
            onClick={() => setPersonalVisible((v) => !v)}
            className="text-muted-foreground hover:text-foreground transition-colors"
            title={personalVisible ? "Hide all details" : "Show all details"}
            aria-label={personalVisible ? "Hide all details" : "Show all details"}
          >
            {personalVisible
              ? <Eye className="h-3.5 w-3.5" />
              : <EyeOff className="h-3.5 w-3.5" />
            }
          </button>
        </div>

        {personalVisible ? (
          <>
            {/* 1. Personal Details */}
            <SectionLabel label="Personal Details" first />
            <div className="space-y-1.5">
              <InfoRow label="Name" value={fullName} />
              <InfoRow label="DOB" value={dob} />
              <InfoRow label="Phone" value={me?.phone} />
              <InfoRow label="Personal" value={me?.personalEmail} />
              <InfoRow label="Work" value={me?.workEmail} />
              {addressDisplay ? (
                <div className="flex gap-1.5 items-start text-sm md:text-[11px]">
                  <span className="text-muted-foreground shrink-0 w-24 md:w-[68px]">Address</span>
                  <span className="font-medium leading-snug break-words min-w-0 flex-1 whitespace-pre-line">
                    {addressDisplay}
                  </span>
                </div>
              ) : (
                <InfoRow label="Address" value={null} />
              )}
            </div>

            {/* 2. Preferences */}
            <EmployeePreferencesSection
              data={{
                tshirtSize: me?.tshirtSize as TShirtSize | null | undefined,
                allergyInfo: me?.allergyInfo,
              }}
            />

            {/* 3. Employment */}
            <SectionLabel label="Employment" />
            <div className="space-y-1.5">
              <InfoRow label="Dept" value={deptName} />
              <InfoRow label="Title" value={jobTitle} />
              <InfoRow label="Type" value={EMPLOYMENT_TYPE_LABEL[me?.employmentType ?? ""] ?? me?.employmentType} />
              <InfoRow label="Start" value={startDateFmt} />
              <InfoRow label="Manager" value={managerName} />
            </div>

            {/* 4. Compensation */}
            <SectionLabel label="Compensation" />
            <div className="space-y-1.5">
              <div className="flex gap-1.5 items-start text-sm md:text-[11px]">
                <span className="text-muted-foreground shrink-0 w-24 md:w-[68px]">Pay type</span>
                <span className="font-medium leading-snug">
                  {me?.payType ? (me.payType === "HOURLY" ? "Hourly" : "Salary") : "—"}
                </span>
              </div>
              <div className="flex gap-1.5 items-start text-sm md:text-[11px]">
                <span className="text-muted-foreground shrink-0 w-24 md:w-[68px]">Pay rate</span>
                {payRateDisplay ? (
                  <span className="font-medium leading-snug">{payRateDisplay}</span>
                ) : (
                  <span className="leading-snug" style={{ color: "#d97706" }}>Not set</span>
                )}
              </div>
              <InfoRow
                label="Frequency"
                value={me?.payFrequency ? (PAY_FREQ_LABEL[me.payFrequency] ?? me.payFrequency) : null}
              />
              <InfoRow
                label="Overtime"
                value={
                  me?.isNonExempt != null
                    ? me.isNonExempt
                      ? "Eligible (Non-Exempt)"
                      : "Not eligible (Exempt)"
                    : me?.overtimeEligible != null
                      ? me.overtimeEligible
                        ? "Yes"
                        : "No"
                      : null
                }
              />
              <InfoRow label="Effective" value={compensationEffectiveDateFmt} />
            </div>

            {/* 5. Emergency Contact */}
            <SectionLabel label="Emergency Contact" />
            {hasEmergency ? (
              <div className="space-y-1.5">
                <InfoRow label="Name" value={me?.emergencyContactName} />
                <InfoRow label="Relation" value={me?.emergencyContactRelation} />
                <InfoRow label="Phone" value={me?.emergencyContactPhone} />
              </div>
            ) : (
              <p className="text-sm md:text-[11px] text-muted-foreground italic text-center py-1">
                No emergency contact on file.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm md:text-[11px] text-muted-foreground italic text-center py-3">
            Information hidden — click <EyeOff className="inline h-3 w-3 mx-0.5" /> to show
          </p>
        )}
      </div>
    </aside>
  );
}
