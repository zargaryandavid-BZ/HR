import type { Metadata } from "next";
import { Toaster } from "sonner";
import { COMPANY_NAME } from "@/lib/branding";

export const metadata: Metadata = {
  title: `Job Offer — ${COMPANY_NAME}`,
};

export default function CandidateLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="h-dvh overflow-y-auto overscroll-y-contain bg-gradient-to-br from-slate-50 to-blue-50">
        {children}
      </div>
      <Toaster position="bottom-right" richColors />
    </>
  );
}
