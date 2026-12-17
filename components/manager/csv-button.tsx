"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Downloads rows (first row = headers) as a CSV file, built in the browser */
export function CsvButton({ filename, rows }: { filename: string; rows: (string | number)[][] }) {
  function download() {
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <Button variant="outline" size="sm" onClick={download}>
      <Download className="mr-2 h-4 w-4" /> Export CSV
    </Button>
  );
}
