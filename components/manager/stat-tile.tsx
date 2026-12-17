import Link from "next/link";
import { cn } from "@/lib/utils";

type StatTileProps = {
  label: string;
  value: number | string;
  hint?: string;
  tone?: "default" | "green" | "amber" | "red" | "blue" | "muted";
  href?: string;
};

const TONES: Record<NonNullable<StatTileProps["tone"]>, string> = {
  default: "text-foreground",
  green: "text-green-700",
  amber: "text-amber-700",
  red: "text-red-700",
  blue: "text-blue-700",
  muted: "text-muted-foreground",
};

/** One number with a label, used across the manager pages */
export function StatTile({ label, value, hint, tone = "default", href }: StatTileProps) {
  const body = (
    <div
      className={cn(
        "rounded-lg border bg-card px-4 py-3 shadow-sm",
        href && "transition-colors hover:bg-muted/50"
      )}
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-bold tabular-nums", TONES[tone])}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
