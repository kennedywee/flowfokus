import { useOrganization } from "../../lib/organization";

export function useMonthYear() {
  const { timezone } = useOrganization();
  return (iso: string) => new Intl.DateTimeFormat("en-MY", { timeZone: timezone, month: "short", year: "numeric" }).format(new Date(iso));
}

export function useShortDate(now: number = Date.now()) {
  const { timezone } = useOrganization();
  const year = new Intl.DateTimeFormat("en-MY", { timeZone: timezone, year: "numeric" }).format(now);
  return (iso: string) => {
    const date = new Date(iso);
    const sameYear = new Intl.DateTimeFormat("en-MY", { timeZone: timezone, year: "numeric" }).format(date) === year;
    return new Intl.DateTimeFormat("en-MY", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(date);
  };
}
