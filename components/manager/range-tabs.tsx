import Link from "next/link";
import { cn } from "@/lib/utils";

type Option = { value: string; label: string };

/** Link-based pill tabs that set one search param (works without client JS) */
export function RangeTabs({
  options,
  value,
  param,
  basePath,
}: {
  options: readonly Option[];
  value: string;
  param: string;
  basePath: string;
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <Link
          key={o.value}
          href={`${basePath}?${param}=${o.value}`}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            o.value === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}
