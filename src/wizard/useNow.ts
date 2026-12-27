import { useEffect, useState } from "react";
import { localDay } from "../format/vocab";

/** The time now in milliseconds, refreshed often enough for "2 min ago". */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** A moment today. Only re-renders when the user's calendar day changes, so due dates stay right on a page left open overnight. */
export function useToday(ms = 30_000): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setToday((was) => (localDay(new Date()) === localDay(was) ? was : new Date())), ms);
    return () => clearInterval(t);
  }, [ms]);
  return today;
}
