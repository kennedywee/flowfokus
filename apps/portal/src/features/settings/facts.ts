const TIME_ZONES = [
  "Asia/Kuala_Lumpur",
  "Asia/Singapore",
  "Asia/Jakarta",
  "Asia/Bangkok",
  "Asia/Ho_Chi_Minh",
  "Asia/Manila",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Europe/London",
  "UTC",
];

export function zoneChoices(current: string): string[] {
  return TIME_ZONES.includes(current) ? TIME_ZONES : [current, ...TIME_ZONES];
}

export function zoneLabel(zone: string, now: Date = new Date()): string {
  const city = zone === "UTC" ? "UTC" : (zone.split("/").pop() ?? zone).replace(/_/g, " ");
  let offset = "";
  try {
    offset =
      new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
        .formatToParts(now)
        .find((part) => part.type === "timeZoneName")?.value ?? "";
  } catch {
    return city;
  }
  if (offset === "GMT+0") offset = "GMT";
  return offset && offset !== city ? `${city} (${offset})` : city;
}

export function gymSiteAddress(slug: string): string {
  return `${slug}.flowfokus.com`;
}

export function locationFieldError(messages: string[] | undefined, label: string, typed: string): string | undefined {
  if (!messages?.length) return undefined;
  if (messages.some((message) => /already been taken/.test(message))) {
    return `Another location is already called ${typed.trim().replace(/\s+/g, " ")}`;
  }
  if (messages.some((message) => /blank/.test(message))) return `Enter a ${label.toLowerCase()}`;
  if (messages.some((message) => /too long/.test(message))) return `The ${label.toLowerCase()} is too long`;
  return `${label} ${messages.join(", ")}`;
}

export function locationCount(count: number): string {
  return `${count} ${count === 1 ? "location" : "locations"}`;
}

export interface SaleNumberDraft {
  prefix: string;
  suffix: string;
  next: string;
}

export function saleNumberPreview(prefix: string, next: string, suffix: string): string {
  return `${prefix.trim()}${next.trim()}${suffix.trim()}`;
}

export function saleNumberChanges(saved: SaleNumberDraft, draft: SaleNumberDraft) {
  const next = /^\d{1,9}$/.test(draft.next.trim()) ? Number(draft.next.trim()) : null;
  const body = {
    ...(draft.prefix.trim() !== saved.prefix ? { sale_number_prefix: draft.prefix.trim() } : {}),
    ...(draft.suffix.trim() !== saved.suffix ? { sale_number_suffix: draft.suffix.trim() } : {}),
    ...(next !== null && String(next) !== saved.next ? { next_sale_number: next } : {}),
  };
  return { body, dirty: Object.keys(body).length > 0, invalidNext: next === null || next < 1 };
}

export function fieldMessage(label: string, messages: string[] | undefined): string | undefined {
  return messages?.length ? `${label} ${messages.join(" ")}` : undefined;
}
