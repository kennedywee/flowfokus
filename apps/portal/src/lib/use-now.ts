import { useEffect, useState } from "react";

// WHY: Start from loader timestamp so SSR and initial client render match without hydration mismatches.
export function useNow(loadedAt: number, every = 0): number {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    if (!every) return;
    const timer = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(timer);
  }, [loadedAt, every]);
  return now ?? loadedAt;
}
