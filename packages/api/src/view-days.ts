export function listDays(first: string, count: number): string[] {
  const day = new Date(`${first}T00:00:00Z`);
  return Array.from({ length: count }, (_, index) => {
    const next = new Date(day);
    next.setUTCDate(day.getUTCDate() + index);
    return next.toISOString().slice(0, 10);
  });
}

export const nowIn = (timeZone: string, date = new Date()) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
