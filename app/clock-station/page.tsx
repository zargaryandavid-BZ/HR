import { ClockStationClient } from "@/components/timesheet/clock-station-client";
import { LiveClock } from "@/components/timesheet/live-clock";
import { COMPANY_NAME } from "@/lib/branding";

/**
 * Standalone clock station for a shared tablet — no sidebar.
 * Landscape: clock panel beside the keypad. Portrait: clock panel on top.
 */
export default function ClockStationPage() {
  return (
    <div className="flex h-dvh touch-manipulation select-none flex-col bg-slate-50 md:landscape:flex-row">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-4 bg-[#0F6E56] px-6 py-5 text-white md:px-10 md:py-8 md:landscape:w-[36%] md:landscape:flex-col md:landscape:flex-nowrap md:landscape:items-start md:landscape:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-xl font-bold text-[#0F6E56]">
            B
          </div>
          <div>
            <p className="text-lg font-semibold leading-tight">{COMPANY_NAME}</p>
            <p className="text-sm text-white/80">Clock Station</p>
          </div>
        </div>
        <div className="text-right md:landscape:text-left">
          <LiveClock />
        </div>
        {/* Clock Station puts the identified employee here, in place of the hint */}
        <div id="clock-station-person" className="peer w-full empty:hidden" />
        <p className="hidden text-lg text-white/80 md:landscape:block md:landscape:peer-[:not(:empty)]:hidden">
          Scan your phone to clock in, take a break or clock out. A photo is taken each time.
        </p>
      </header>

      <main className="flex min-h-0 flex-1 overflow-y-auto p-4 md:p-8">
        <div className="m-auto w-full max-w-3xl">
          <ClockStationClient />
        </div>
      </main>
    </div>
  );
}
