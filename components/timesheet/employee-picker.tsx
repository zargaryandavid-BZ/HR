"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";

export type PickerPerson = { id: string; name: string; department: string | null };

/** Dropdown with a checkbox per employee; nothing ticked means everyone */
export function EmployeePicker({
  people,
  selected,
  onChange,
}: {
  people: PickerPerson[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  // Close when clicking outside or pressing Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const shown = people.filter(
    (p) => !q || p.name.toLowerCase().includes(q) || (p.department ?? "").toLowerCase().includes(q)
  );

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  }

  const label =
    selected.size === 0
      ? "All employees"
      : selected.size === 1
        ? (people.find((p) => selected.has(p.id))?.name ?? "1 employee")
        : `${selected.size} employees`;

  return (
    <div ref={ref} className="relative">
      <Button
        type="button"
        size="sm"
        variant={selected.size > 0 ? "default" : "outline"}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="max-w-56 gap-1.5"
      >
        <Users className="size-4 shrink-0" />
        <span className="truncate">{label}</span>
        <ChevronDown className="size-4 shrink-0" />
      </Button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-lg border bg-popover p-2 shadow-lg">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find employee"
              className="h-8 w-full rounded-md border bg-background pl-8 pr-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div className="mb-1 flex items-center justify-between px-1 text-xs">
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => onChange(new Set([...selected, ...shown.map((p) => p.id)]))}
            >
              Select all{q ? " shown" : ""}
            </button>
            <button
              type="button"
              className="text-muted-foreground hover:underline disabled:opacity-40"
              disabled={selected.size === 0}
              onClick={() => onChange(new Set())}
            >
              Clear
            </button>
          </div>
          <ul className="max-h-72 overflow-y-auto">
            {shown.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={selected.has(p.id)}
                    onChange={() => toggle(p.id)}
                  />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {p.department && <span className="shrink-0 text-xs text-muted-foreground">{p.department}</span>}
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="px-2 py-3 text-center text-sm text-muted-foreground">No match</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
