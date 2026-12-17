"use client";

import { useEffect, useState } from "react";

/** Large wall clock with today's date, for the Clock Station */
export function LiveClock() {
  // Set after mount: server and tablet clocks differ, which would break hydration
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className={now ? undefined : "invisible"}>
      <p className="whitespace-nowrap text-4xl font-semibold md:text-6xl xl:landscape:text-7xl">
        {(now ?? new Date(0)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
      </p>
      <p className="mt-1 text-base text-white/80 md:mt-2 md:text-xl">
        {(now ?? new Date(0)).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
      </p>
    </div>
  );
}
