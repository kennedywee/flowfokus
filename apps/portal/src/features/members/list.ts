import type { SortState } from "@/lib/list-parts";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MEMBER_SORT_FIELDS = [
  { value: "name", label: "Name" },
  { value: "since", label: "Member since" },
] as const;

export const DEFAULT_MEMBER_SORT: SortState = { column: "since", direction: "desc" };

export type MemberColumnId = "email" | "since";
export const DEFAULT_MEMBER_COLUMNS: Record<MemberColumnId, boolean> = { email: true, since: true };

interface SortableMember {
  name: string;
  created_at: string;
}

export function sortMembers<M extends SortableMember>(members: readonly M[], sort: SortState): M[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const compare = (a: M, b: M) =>
    sort.column === "name"
      ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      : Date.parse(a.created_at) - Date.parse(b.created_at);
  return members
    .map((member, index) => ({ member, index }))
    .sort((a, b) => sign * compare(a.member, b.member) || a.index - b.index)
    .map(({ member }) => member);
}

export function isDefaultDisplay(sort: SortState, columns: Record<MemberColumnId, boolean>): boolean {
  return (
    sort.column === DEFAULT_MEMBER_SORT.column &&
    sort.direction === DEFAULT_MEMBER_SORT.direction &&
    columns.email === DEFAULT_MEMBER_COLUMNS.email &&
    columns.since === DEFAULT_MEMBER_COLUMNS.since
  );
}

export interface NewMemberErrors {
  name?: string;
  email?: string;
}

export function checkNewMember(name: string, email: string): NewMemberErrors {
  const errors: NewMemberErrors = {};
  if (!name.trim()) errors.name = "Enter the member's full name.";
  if (!EMAIL.test(email.trim())) errors.email = "Enter an email address, for example name@example.com.";
  return errors;
}

export function fieldMessage(label: string, messages: string[] | undefined): string | undefined {
  if (!messages?.length) return undefined;
  return messages
    .map((message) => {
      const text = /^[a-z]/.test(message) ? `${label} ${message}` : message;
      return /[.!?]$/.test(text) ? text : `${text}.`;
    })
    .join(" ");
}
