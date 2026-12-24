import type { Schemas } from "@flowfokus/api";

export const MAX_LINES = 20;
export const ALL_LOCATIONS = "all" as const;

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAYMENT_METHODS: ReadonlyArray<Schemas["ManualPaymentMethod"]> = ["cash", "bank_transfer"];

class InputError extends Error {
  override name = "InputError";
}

export function isSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InputError("Expected an object");
  }
  return value as Record<string, unknown>;
}

function slugField(input: Record<string, unknown>): string {
  if (!isSlug(input.slug)) throw new InputError("Invalid organization");
  return input.slug;
}

function uuidField(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  if (!isUuid(value)) throw new InputError(`Invalid ${name}`);
  return value.toLowerCase();
}

function textField(input: Record<string, unknown>, name: string, max: number): string {
  const value = input[name];
  if (typeof value !== "string" || value.length > max) throw new InputError(`Invalid ${name}`);
  return value;
}

export interface SlugInput {
  slug: string;
}

export function slugInput(value: unknown): SlugInput {
  return { slug: slugField(record(value)) };
}

export interface DeskLocationInput extends SlugInput {
  location_id: string;
}

export function deskLocationInput(value: unknown): DeskLocationInput {
  const input = record(value);
  const location_id = input.location_id === ALL_LOCATIONS ? ALL_LOCATIONS : uuidField(input, "location_id");
  return { slug: slugField(input), location_id };
}

const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as ReadonlyArray<string>).includes(value);
}

export interface ThemeInput {
  theme: Theme;
}

export function themeInput(value: unknown): ThemeInput {
  const input = record(value);
  if (!isTheme(input.theme)) throw new InputError("Invalid theme");
  return { theme: input.theme };
}

export interface IdInput extends SlugInput {
  id: string;
}

export function idInput(value: unknown): IdInput {
  const input = record(value);
  return { slug: slugField(input), id: uuidField(input, "id") };
}

export interface MemberSearchInput extends SlugInput {
  q?: string;
}

export function memberSearchInput(value: unknown): MemberSearchInput {
  const input = record(value);
  const q = input.q === undefined ? "" : textField(input, "q", 200).trim();
  return q ? { slug: slugField(input), q } : { slug: slugField(input) };
}

export interface OptionalMemberInput extends SlugInput {
  memberId?: string;
}

export function optionalMemberInput(value: unknown): OptionalMemberInput {
  const input = record(value);
  const slug = slugField(input);
  return input.memberId === undefined ? { slug } : { slug, memberId: uuidField(input, "memberId") };
}

interface IdempotentInput extends SlugInput {
  idempotencyKey: string;
}

function idempotencyKeyField(input: Record<string, unknown>): string {
  return uuidField(input, "idempotencyKey");
}

export type CreateMemberInput = SlugInput & Schemas["MemberInput"];

export function createMemberInput(value: unknown): CreateMemberInput {
  const input = record(value);
  return {
    slug: slugField(input),
    name: textField(input, "name", 200),
    email: textField(input, "email", 320),
    ...(input.answers === undefined ? {} : { answers: formAnswers(input.answers) }),
  };
}

export type UpdateMemberInput = SlugInput & { id: string; name: string; email: string; birthday: string | null; marketing_opt_out: boolean };

export function updateMemberInput(value: unknown): UpdateMemberInput {
  const input = record(value);
  return {
    slug: slugField(input),
    id: uuidField(input, "id"),
    name: textField(input, "name", 200),
    email: textField(input, "email", 320),
    birthday: input.birthday === null ? null : textField(input, "birthday", 10),
    marketing_opt_out: input.marketing_opt_out === true,
  };
}

export type CreateSaleInput = IdempotentInput & Omit<Schemas["SaleInput"], "quantity"> & { quantity?: number };

function attendeesField(input: Record<string, unknown>): Schemas["AttendeeInput"][] | undefined {
  if (input.attendees === undefined) return undefined;
  const list = input.attendees;
  if (!Array.isArray(list) || list.length < 1 || list.length > 10) throw new InputError("Invalid attendees");
  return list.map((item) => {
    const entry = record(item);
    if (entry.member_id !== undefined) return { member_id: uuidField(entry, "member_id") };
    const name = textField(entry, "guest_name", 200).trim();
    if (!name) throw new InputError("Invalid guest_name");
    const email = entry.guest_email === undefined || entry.guest_email === null || entry.guest_email === "" ? null : textField(entry, "guest_email", 320);
    return { guest_name: name, guest_email: email };
  });
}

function saleLinesField(input: Record<string, unknown>): Schemas["SaleLineInput"][] {
  const list = input.lines;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_LINES) throw new InputError("Invalid lines");
  return list.map((item) => {
    const line = record(item);
    return { price_id: uuidField(line, "price_id"), quantity: line.quantity === undefined ? 1 : wholeNumber(line, "quantity", 1, 10) };
  });
}

function openTimeField(input: Record<string, unknown>): Schemas["OpenTimeInput"] {
  const time = record(input.open_time);
  const startsAt = textField(time, "starts_at", 40);
  if (Number.isNaN(Date.parse(startsAt))) throw new InputError("Invalid starts_at");
  return { program_id: uuidField(time, "program_id"), host_id: uuidField(time, "host_id"), starts_at: startsAt };
}

function sessionFields(input: Record<string, unknown>): Pick<Schemas["StaffBookingInput"], "occurrence_id" | "open_time"> {
  if (input.open_time !== undefined) return { open_time: openTimeField(input) };
  return { occurrence_id: uuidField(input, "occurrence_id") };
}

export function createSaleInput(value: unknown): CreateSaleInput {
  const input = record(value);
  const attendees = attendeesField(input);
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    member_id: uuidField(input, "member_id"),
    ...(input.lines === undefined ? { price_id: uuidField(input, "price_id") } : { lines: saleLinesField(input) }),
    location_id: uuidField(input, "location_id"),
    ...(input.occurrence_id === undefined && input.open_time === undefined ? {} : sessionFields(input)),
    ...(input.quantity === undefined ? {} : { quantity: wholeNumber(input, "quantity", 1, 10) }),
    ...(attendees ? { attendees } : {}),
  };
}

export type RecordPaymentInput = IdempotentInput & { saleId: string } & Schemas["PaymentInput"];

export function recordPaymentInput(value: unknown): RecordPaymentInput {
  const input = record(value);
  const amount = input.amount_minor;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount)) {
    throw new InputError("Invalid amount_minor");
  }
  const method = input.method;
  if (!PAYMENT_METHODS.includes(method as Schemas["ManualPaymentMethod"])) {
    throw new InputError("Invalid method");
  }
  const reference =
    input.reference === undefined || input.reference === null || input.reference === ""
      ? null
      : textField(input, "reference", 200);
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    saleId: uuidField(input, "saleId"),
    amount_minor: amount,
    method: method as Schemas["ManualPaymentMethod"],
    reference,
  };
}

export type FulfillInput = SlugInput & { saleId: string } & Schemas["FulfillInput"];

export function fulfillInput(value: unknown): FulfillInput {
  const input = record(value);
  const base: FulfillInput = { slug: slugField(input), saleId: uuidField(input, "saleId") };
  if (input.line_item_ids !== undefined) base.line_item_ids = lineItemIdsField(input);
  if (input.early_reason === undefined) return base;
  const reason = textField(input, "early_reason", 500).trim();
  return reason ? { ...base, early_reason: reason } : base;
}

function lineItemIdsField(input: Record<string, unknown>): string[] {
  const value = input.line_item_ids;
  if (!Array.isArray(value) || value.length < 1 || value.length > 20 || !value.every(isUuid)) throw new InputError("Invalid line_item_ids");
  return [...new Set(value.map((id) => id.toLowerCase()))];
}

function optionalBoolean(input: Record<string, unknown>, name: string): boolean | undefined {
  const value = input[name];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new InputError(`Invalid ${name}`);
  return value;
}

function wholeNumber(input: Record<string, unknown>, name: string, min: number, max: number): number {
  const value = input[name];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new InputError(`Invalid ${name}`);
  }
  return value;
}

const BENEFIT_KINDS: ReadonlyArray<Schemas["BenefitKind"]> = ["gym_access", "program_access"];
export const PROGRAM_KINDS: ReadonlyArray<Schemas["ProgramKind"]> = ["group_class", "event", "appointment"];

function isProgramKind(value: unknown): value is Schemas["ProgramKind"] {
  return typeof value === "string" && (PROGRAM_KINDS as ReadonlyArray<string>).includes(value);
}

function benefitsField(input: Record<string, unknown>): Schemas["BenefitInput"][] {
  const list = input.benefits;
  if (!Array.isArray(list) || list.length > 10) throw new InputError("Invalid benefits");
  return list.map((item) => {
    const benefit = record(item);
    const limit = benefit.usage_limit;
    if (limit !== null && limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit))) {
      throw new InputError("Invalid usage_limit");
    }
    const location = benefit.location_id;
    if (location !== null && location !== undefined && !isUuid(location)) throw new InputError("Invalid location_id");
    const kind = benefit.kind === undefined ? "gym_access" : benefit.kind;
    if (!BENEFIT_KINDS.includes(kind as Schemas["BenefitKind"])) throw new InputError("Invalid kind");
    const programs = benefit.program_ids === undefined ? [] : benefit.program_ids;
    if (!Array.isArray(programs) || programs.length > 50 || !programs.every(isUuid)) throw new InputError("Invalid program_ids");
    const programKind = benefit.program_kind ?? null;
    if (programKind !== null && !isProgramKind(programKind)) throw new InputError("Invalid program_kind");
    return {
      kind: kind as Schemas["BenefitKind"],
      name: textField(benefit, "name", 200),
      usage_limit: typeof limit === "number" ? limit : null,
      location_id: typeof location === "string" ? location.toLowerCase() : null,
      program_ids: (programs as string[]).map((id) => id.toLowerCase()),
      program_kind: programKind,
    };
  });
}

function variantPriceField(price: Record<string, unknown>): Schemas["VariantPriceInput"] {
  return {
    ...(price.label === undefined ? {} : { label: textField(price, "label", 200) }),
    amount_minor: wholeNumber(price, "amount_minor", 0, Number.MAX_SAFE_INTEGER),
    duration_days: wholeNumber(price, "duration_days", 1, 3660),
  };
}

function variantsField(input: Record<string, unknown>): Schemas["VariantInput"][] {
  const list = input.variants;
  if (!Array.isArray(list) || !list.length || list.length > 10) throw new InputError("Invalid variants");
  return list.map((item) => {
    const variant = record(item);
    const name = variant.name;
    if (name !== null && name !== undefined && typeof name !== "string") throw new InputError("Invalid name");
    return {
      ...(variant.id === undefined ? {} : { id: uuidField(variant, "id") }),
      ...(name === undefined ? {} : { name: typeof name === "string" && name.trim() ? textField(variant, "name", 200) : null }),
      ...(variant.benefits === undefined ? {} : { benefits: benefitsField(variant) }),
      ...(variant.price === undefined ? {} : { price: variantPriceField(record(variant.price)) }),
    };
  });
}

function descriptionField(input: Record<string, unknown>): string | null {
  const value = input.description;
  if (value === null || value === "") return null;
  return textField(input, "description", 2000);
}

export type CreateProductInput = SlugInput & Schemas["ProductInput"];

export function createProductInput(value: unknown): CreateProductInput {
  const input = record(value);
  const published = optionalBoolean(input, "published");
  const kind = input.kind ?? "membership";
  if (kind !== "membership" && kind !== "pass") throw new InputError("Invalid kind");
  return {
    slug: slugField(input),
    kind,
    name: textField(input, "name", 200),
    description: input.description === undefined ? null : descriptionField(input),
    ...(published === undefined ? {} : { published }),
    ...(input.variants === undefined ? { benefits: benefitsField(input) } : { variants: variantsField(input) }),
  };
}

export type UpdateProductInput = IdInput & Schemas["ProductUpdate"];

export function updateProductInput(value: unknown): UpdateProductInput {
  const input = record(value);
  const published = optionalBoolean(input, "published");
  return {
    slug: slugField(input),
    id: uuidField(input, "id"),
    ...(input.name === undefined ? {} : { name: textField(input, "name", 200) }),
    ...(input.description === undefined ? {} : { description: descriptionField(input) }),
    ...(published === undefined ? {} : { published }),
    ...(input.benefits === undefined ? {} : { benefits: benefitsField(input) }),
    ...(input.variants === undefined ? {} : { variants: variantsField(input) }),
  };
}

export type UpdatePriceInput = IdInput & Schemas["PriceUpdate"];

export function updatePriceInput(value: unknown): UpdatePriceInput {
  const input = record(value);
  const available = optionalBoolean(input, "available");
  return {
    slug: slugField(input),
    id: uuidField(input, "id"),
    ...(input.label === undefined ? {} : { label: textField(input, "label", 200) }),
    ...(available === undefined ? {} : { available }),
  };
}

export type RenewInput = IdempotentInput & { memberId: string } & Schemas["RenewalInput"];

export function renewInput(value: unknown): RenewInput {
  const input = record(value);
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    memberId: uuidField(input, "memberId"),
    location_id: uuidField(input, "location_id"),
  };
}

export type RefundInput = IdempotentInput & { saleId: string } & Schemas["RefundInput"];

export function refundInput(value: unknown): RefundInput {
  const input = record(value);
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    saleId: uuidField(input, "saleId"),
    payment_id: uuidField(input, "payment_id"),
    amount_minor: wholeNumber(input, "amount_minor", 1, Number.MAX_SAFE_INTEGER),
    reason: textField(input, "reason", 500),
  };
}

export type ReasonInput = SlugInput & { saleId: string } & Schemas["ReasonInput"];

export function reasonInput(value: unknown): ReasonInput {
  const input = record(value);
  return { slug: slugField(input), saleId: uuidField(input, "saleId"), reason: textField(input, "reason", 500) };
}

export type UpdateOrganizationInput = SlugInput & Schemas["OrganizationUpdate"];

export function updateOrganizationInput(value: unknown): UpdateOrganizationInput {
  const input = record(value);
  const published = optionalBoolean(input, "published");
  return {
    slug: slugField(input),
    ...(input.timezone === undefined ? {} : { timezone: textField(input, "timezone", 64) }),
    ...(published === undefined ? {} : { published }),
    ...(input.sale_number_prefix === undefined ? {} : { sale_number_prefix: textField(input, "sale_number_prefix", 40) }),
    ...(input.sale_number_suffix === undefined ? {} : { sale_number_suffix: textField(input, "sale_number_suffix", 40) }),
    ...(input.next_sale_number === undefined ? {} : { next_sale_number: wholeNumber(input, "next_sale_number", 1, 999_999_999) }),
  };
}

export type LocationInput = SlugInput & { id?: string } & Schemas["LocationInput"];

export function locationInput(value: unknown): LocationInput {
  const input = record(value);
  return {
    slug: slugField(input),
    ...(input.id === undefined ? {} : { id: uuidField(input, "id") }),
    name: textField(input, "name", 100),
    address: input.address === null || input.address === undefined || input.address === "" ? null : textField(input, "address", 300),
  };
}

const FORM_ASKED: ReadonlyArray<Schemas["FormAsked"]> = ["never", "once", "every_booking"];

export type FormInput = SlugInput & { id?: string } & Required<Schemas["FormInput"]>;

function formField(value: unknown): Schemas["FormFieldInput"] {
  const input = record(value);
  const options = Array.isArray(input.options) ? input.options : [];
  if (options.length > 30) throw new InputError("Invalid options");
  return {
    ...(input.id === undefined ? {} : { id: textField(input, "id", 100) }),
    label: textField(input, "label", 200),
    kind: textField(input, "kind", 40) as Schemas["FormFieldKind"],
    required: input.required === true,
    highlight: input.highlight === true,
    options: options.map((option) => textField({ option }, "option", 100)),
    ...(input.reference_target === undefined
      ? {}
      : { reference_target: textField(input, "reference_target", 40) as Schemas["ReferenceTarget"] }),
  };
}

export function formInput(value: unknown): FormInput {
  const input = record(value);
  const asked = FORM_ASKED.find((choice) => choice === input.asked);
  if (!asked) throw new InputError("Invalid asked");
  if (!Array.isArray(input.program_ids) || input.program_ids.length > 100) throw new InputError("Invalid program_ids");
  if (!Array.isArray(input.fields) || input.fields.length > 20) throw new InputError("Invalid fields");
  return {
    slug: slugField(input),
    ...(input.id === undefined ? {} : { id: uuidField(input, "id") }),
    name: textField(input, "name", 100),
    body: input.body === null ? null : textField(input, "body", 20_000),
    asked,
    on_new_member: input.on_new_member === true,
    program_ids: input.program_ids.map((id) => uuidField({ id }, "id")),
    fields: input.fields.map(formField),
  };
}

export type FormRecordInput = IdInput & Schemas["FormAnswerInput"];

function formValue(value: unknown): Schemas["FormValues"][string] {
  if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (Array.isArray(value) && value.length <= 30) return value.map((item) => textField({ item }, "item", 100));
  return textField({ value }, "value", 5000);
}

function formValues(value: unknown): Schemas["FormValues"] {
  const values = Object.entries(record(value));
  if (values.length > 20) throw new InputError("Invalid values");
  return Object.fromEntries(values.map(([id, given]) => [id, formValue(given)]));
}

function formAnswer(value: unknown): Schemas["FormAnswerInput"] {
  const input = record(value);
  return {
    form_id: uuidField(input, "form_id"),
    version: textField(input, "version", 100),
    values: formValues(input.values),
  };
}

function formAnswers(value: unknown): Schemas["FormAnswerInput"][] {
  if (!Array.isArray(value) || value.length > 50) throw new InputError("Invalid answers");
  return value.map(formAnswer);
}

export function formRecordInput(value: unknown): FormRecordInput {
  const input = record(value);
  return { ...idInput(input), ...formAnswer(input) };
}

const INVITATION_ID = /^invitation_[A-Za-z0-9]{1,100}$/;

export interface InviteInput extends SlugInput {
  email: string;
  role: string;
}

function roleField(input: Record<string, unknown>): string {
  const role = input.role;
  if (typeof role !== "string" || !/^[a-z0-9][a-z0-9_:-]{0,99}$/.test(role)) throw new InputError("Invalid role");
  return role;
}

export function inviteInput(value: unknown): InviteInput {
  const input = record(value);
  return { slug: slugField(input), email: textField(input, "email", 320), role: roleField(input) };
}

export interface InvitationIdInput extends SlugInput {
  invitationId: string;
}

export function invitationIdInput(value: unknown): InvitationIdInput {
  const input = record(value);
  if (typeof input.invitationId !== "string" || !INVITATION_ID.test(input.invitationId)) throw new InputError("Invalid invitation");
  return { slug: slugField(input), invitationId: input.invitationId };
}

export interface MemberRoleInput extends IdInput {
  role: string;
}

export function memberRoleInput(value: unknown): MemberRoleInput {
  const input = record(value);
  return { slug: slugField(input), id: uuidField(input, "id"), role: roleField(input) };
}

function optionalText(input: Record<string, unknown>, name: string, max: number): string | null {
  const value = input[name];
  if (value === null || value === undefined || value === "") return null;
  return textField(input, name, max);
}

function hostIdsField(input: Record<string, unknown>): string[] {
  const value = input.host_ids;
  if (!Array.isArray(value) || value.length > 20 || !value.every(isUuid) || new Set(value).size !== value.length) {
    throw new InputError("Invalid host_ids");
  }
  return value;
}

export type CreateProgramInput = IdempotentInput & Schemas["ProgramInput"];

export function createProgramInput(value: unknown): CreateProgramInput {
  const input = record(value);
  if (!isProgramKind(input.kind)) throw new InputError("Invalid kind");
  const published = optionalBoolean(input, "published");
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    name: textField(input, "name", 200),
    description: optionalText(input, "description", 2000),
    kind: input.kind,
    location_id: uuidField(input, "location_id"),
    capacity: wholeNumber(input, "capacity", 1, 10000),
    duration_minutes: wholeNumber(input, "duration_minutes", 1, 1440),
    host_ids: input.host_ids === undefined ? [] : hostIdsField(input),
    ...(published === undefined ? {} : { published }),
  };
}

export type UpdateProgramInput = IdInput & Schemas["ProgramUpdate"];

export function updateProgramInput(value: unknown): UpdateProgramInput {
  const input = record(value);
  const published = optionalBoolean(input, "published");
  return {
    slug: slugField(input),
    id: uuidField(input, "id"),
    ...(input.name === undefined ? {} : { name: textField(input, "name", 200) }),
    ...(input.description === undefined ? {} : { description: optionalText(input, "description", 2000) }),
    ...(input.location_id === undefined ? {} : { location_id: uuidField(input, "location_id") }),
    ...(input.capacity === undefined ? {} : { capacity: wholeNumber(input, "capacity", 1, 10000) }),
    ...(input.duration_minutes === undefined ? {} : { duration_minutes: wholeNumber(input, "duration_minutes", 1, 1440) }),
    ...(input.host_ids === undefined ? {} : { host_ids: hostIdsField(input) }),
    ...(published === undefined ? {} : { published }),
  };
}

export type ScheduleProgramInput = IdInput & Schemas["ScheduleInput"];

export function scheduleProgramInput(value: unknown): ScheduleProgramInput {
  const input = record(value);
  const date = textField(input, "date", 10);
  const time = textField(input, "time", 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new InputError("Invalid date");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new InputError("Invalid time");
  const weekdays = input.weekdays;
  if (weekdays !== undefined) {
    const valid = Array.isArray(weekdays) && weekdays.length >= 1 && weekdays.length <= 7 && new Set(weekdays).size === weekdays.length;
    if (!valid || !weekdays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) throw new InputError("Invalid weekdays");
  }
  return {
    slug: slugField(input),
    id: uuidField(input, "id"),
    date,
    time,
    weeks: wholeNumber(input, "weeks", 1, 26),
    ...(weekdays === undefined ? {} : { weekdays: weekdays as number[] }),
  };
}

export type AddTicketInput = IdInput & { idempotencyKey: string } & Schemas["TicketInput"];

export function addTicketInput(value: unknown): AddTicketInput {
  const input = record(value);
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    id: uuidField(input, "id"),
    label: textField(input, "label", 200),
    amount_minor: wholeNumber(input, "amount_minor", 0, Number.MAX_SAFE_INTEGER),
  };
}

export interface ScheduleRangeInput extends SlugInput {
  from?: string;
  days?: number;
}

export function scheduleRangeInput(value: unknown): ScheduleRangeInput {
  const input = record(value);
  const slug = slugField(input);
  const from = input.from === undefined ? undefined : textField(input, "from", 10);
  if (from !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new InputError("Invalid from");
  const days = input.days === undefined ? undefined : wholeNumber(input, "days", 1, 62);
  return { slug, ...(from ? { from } : {}), ...(days ? { days } : {}) };
}

export type OpenTimesInput = ScheduleRangeInput & { programId: string };

export function openTimesInput(value: unknown): OpenTimesInput {
  return { ...scheduleRangeInput(value), programId: uuidField(record(value), "programId") };
}

export type OpenTimeOptionsInput = SlugInput & { memberId: string; open_time: Schemas["OpenTimeInput"] };

export function openTimeOptionsInput(value: unknown): OpenTimeOptionsInput {
  const input = record(value);
  return { slug: slugField(input), memberId: uuidField(input, "memberId"), open_time: openTimeField(input) };
}

export type HostHoursInput = IdInput & Schemas["HostHoursInput"];

export function hostHoursInput(value: unknown): HostHoursInput {
  const input = record(value);
  if (!Array.isArray(input.hours) || input.hours.length > 50) throw new InputError("Invalid hours");
  return {
    ...idInput(input),
    hours: input.hours.map((item) => {
      const hours = record(item);
      return {
        location_id: uuidField(hours, "location_id"),
        weekday: wholeNumber(hours, "weekday", 0, 6),
        starts_at: textField(hours, "starts_at", 5),
        ends_at: textField(hours, "ends_at", 5),
      };
    }),
  };
}

export type TimeOffInput = IdInput & Schemas["TimeOffInput"];

export function timeOffInput(value: unknown): TimeOffInput {
  const input = record(value);
  return {
    ...idInput(input),
    from: textField(input, "from", 10),
    ...(input.to === undefined ? {} : { to: textField(input, "to", 10) }),
    ...(input.starts_at === undefined ? {} : { starts_at: textField(input, "starts_at", 5) }),
    ...(input.ends_at === undefined ? {} : { ends_at: textField(input, "ends_at", 5) }),
  };
}

export type TimeOffIdInput = IdInput & { timeOffId: string };

export function timeOffIdInput(value: unknown): TimeOffIdInput {
  const input = record(value);
  return { ...idInput(input), timeOffId: uuidField(input, "timeOffId") };
}

export interface BookingOptionsInput extends IdInput {
  memberId: string;
}

export function bookingOptionsInput(value: unknown): BookingOptionsInput {
  const input = record(value);
  return { slug: slugField(input), id: uuidField(input, "id"), memberId: uuidField(input, "memberId") };
}

export type CreateBookingInput = SlugInput & Schemas["StaffBookingInput"];

export function createBookingInput(value: unknown): CreateBookingInput {
  const input = record(value);
  return {
    slug: slugField(input),
    ...sessionFields(input),
    member_id: uuidField(input, "member_id"),
    entitlement_id: uuidField(input, "entitlement_id"),
  };
}

export interface CancelBookingInput extends IdInput {
  reason: string;
  return_use?: boolean;
}

export function cancelBookingInput(value: unknown): CancelBookingInput {
  const input = record(value);
  const returnUse = optionalBoolean(input, "return_use");
  return {
    slug: slugField(input),
    id: uuidField(input, "id"),
    reason: textField(input, "reason", 500),
    ...(returnUse === undefined ? {} : { return_use: returnUse }),
  };
}

export interface CancelOccurrenceInput extends IdInput {
  reason: string;
}

export function cancelOccurrenceInput(value: unknown): CancelOccurrenceInput {
  const input = record(value);
  return { slug: slugField(input), id: uuidField(input, "id"), reason: textField(input, "reason", 500) };
}

export type ObjectInput = SlugInput & { id?: string; name: string; fields: Schemas["FormFieldInput"][] };

export function objectInput(value: unknown): ObjectInput {
  const input = record(value);
  if (!Array.isArray(input.fields) || input.fields.length > 20) throw new InputError("Invalid fields");
  return {
    slug: slugField(input),
    ...(input.id === undefined ? {} : { id: uuidField(input, "id") }),
    name: textField(input, "name", 100),
    fields: input.fields.map(formField),
  };
}

export type ScreenFieldsInput = SlugInput & { screen: Schemas["ScreenName"]; updatedAt: string | null; fields: Schemas["FormFieldInput"][]; sectionOrder?: string[] };

const SCREEN_NAMES = ["member", "program", "sale"] as const;

function screenField(input: Record<string, unknown>): Schemas["ScreenName"] {
  const screen = SCREEN_NAMES.find((name) => name === input.screen);
  if (!screen) throw new InputError("Invalid screen");
  return screen;
}

const versionField = (input: Record<string, unknown>) => (input.updatedAt === null ? null : textField(input, "updatedAt", 40));

export function screenFieldsInput(value: unknown): ScreenFieldsInput {
  const input = record(value);
  const order = input.sectionOrder;
  if (order !== undefined && (!Array.isArray(order) || order.length > 200)) throw new InputError("Invalid sectionOrder");
  if (!Array.isArray(input.fields) || input.fields.length > 20) throw new InputError("Invalid fields");
  return {
    slug: slugField(input),
    screen: screenField(input),
    updatedAt: versionField(input),
    fields: input.fields.map(formField),
    ...(order ? { sectionOrder: order.map((key) => textField({ key }, "key", 300)) } : {}),
  };
}

export type RecordFieldsIdInput = IdInput & { screen: Schemas["ScreenName"] };

export function recordFieldsIdInput(value: unknown): RecordFieldsIdInput {
  const input = record(value);
  return { ...idInput(input), screen: screenField(input) };
}

export type RecordFieldsInput = RecordFieldsIdInput & { updatedAt: string | null; values: Schemas["FormValues"] };

export function recordFieldsInput(value: unknown): RecordFieldsInput {
  const input = record(value);
  return {
    ...recordFieldsIdInput(input),
    updatedAt: versionField(input),
    values: formValues(input.values),
  };
}

export type EntryIdInput = IdInput & { entryId: string };

export function entryIdInput(value: unknown): EntryIdInput {
  const input = record(value);
  return { ...idInput(input), entryId: uuidField(input, "entryId") };
}

export type EntryInput = IdInput & { entryId?: string; updatedAt?: string; values: Schemas["FormValues"] };

export function entryInput(value: unknown): EntryInput {
  const input = record(value);
  return {
    ...idInput(input),
    ...(input.entryId === undefined ? {} : { entryId: uuidField(input, "entryId"), updatedAt: textField(input, "updatedAt", 40) }),
    values: formValues(input.values),
  };
}

export type EntryActionInput = EntryIdInput & { action: string; values: Schemas["FormValues"]; location_id?: string };

export function entryActionInput(value: unknown): EntryActionInput {
  const input = record(value);
  return {
    ...entryIdInput(input),
    action: textField(input, "action", 60),
    values: formValues(input.values),
    ...(input.location_id === undefined ? {} : { location_id: uuidField(input, "location_id") }),
  };
}

export type EntryChangesInput = SlugInput & Schemas["EntryChangesInput"];

const MAX_CHANGES = 50;

export function entryChangesInput(value: unknown): EntryChangesInput {
  const input = record(value);
  if (!Array.isArray(input.changes) || input.changes.length === 0 || input.changes.length > MAX_CHANGES) throw new InputError("Invalid changes");
  const changes = input.changes.map((item): Schemas["EntryChange"] => {
    const { kind, values, clear, updated_at: updatedAt, ...ids } = record(item);
    if (kind !== "add" && kind !== "change" && kind !== "run") throw new InputError("Invalid change");
    return {
      kind,
      object_id: uuidField(ids, "object_id"),
      ...(kind === "add" ? {} : { entry_id: uuidField(ids, "entry_id") }),
      ...(kind === "run" ? { action_id: textField(ids, "action_id", 60) } : {}),
      values: formValues(values),
      ...(kind === "change" && Array.isArray(clear) ? { clear: clear.map(String) } : {}),
      ...(kind === "change" && typeof updatedAt === "string" ? { updated_at: updatedAt } : {}),
    };
  });
  return { slug: slugField(input), changes };
}

export type AppStartInput = SlugInput & Schemas["AppCreate"];

function manifestField(input: Record<string, unknown>): Schemas["AppManifest"] {
  const manifest = record(input.manifest);
  if (JSON.stringify(manifest).length > 100_000) throw new InputError("Invalid manifest");
  return manifest as Schemas["AppManifest"];
}

export function appStartInput(value: unknown): AppStartInput {
  const input = record(value);
  return {
    slug: slugField(input),
    ...(input.blueprint === undefined
      ? { manifest: manifestField(input) }
      : { blueprint: textField(input, "blueprint", 100) }),
  };
}

export type AppDraftInput = IdInput & Schemas["AppDraftInput"];

export function appDraftInput(value: unknown): AppDraftInput {
  const input = record(value);
  return { ...appRevisionInput(input), manifest: manifestField(input) };
}

export type AppRevisionInput = IdInput & Schemas["AppRevisionInput"];

export function appRevisionInput(value: unknown): AppRevisionInput {
  const input = record(value);
  return { ...idInput(input), revision: wholeNumber(input, "revision", 1, Number.MAX_SAFE_INTEGER) };
}

const revisionField = (input: Record<string, unknown>): number | null =>
  input.revision === null ? null : wholeNumber(input, "revision", 1, Number.MAX_SAFE_INTEGER);

export type ShapeChangeInput = SlugInput & Schemas["ShapeInput"];

export function shapeChangeInput(value: unknown): ShapeChangeInput {
  const input = record(value);
  const changes = record(input.changes);
  if (JSON.stringify(changes).length > 100_000) throw new InputError("Invalid changes");
  return { slug: slugField(input), revision: revisionField(input), changes: changes as Schemas["ShapeChanges"] };
}

export type ShapeStartInput = SlugInput & Schemas["ShapeStartInput"];

export function shapeStartInput(value: unknown): ShapeStartInput {
  const input = record(value);
  return {
    slug: slugField(input),
    revision: revisionField(input),
    blueprint: input.blueprint === null ? null : textField(input, "blueprint", 100),
  };
}

export type ShapeUndoInput = SlugInput & { revision: number };

export function shapeUndoInput(value: unknown): ShapeUndoInput {
  const input = record(value);
  return { slug: slugField(input), revision: wholeNumber(input, "revision", 1, Number.MAX_SAFE_INTEGER) };
}

export type AppRestoreInput = IdInput & Schemas["AppRestoreInput"];

export function appRestoreInput(value: unknown): AppRestoreInput {
  const input = record(value);
  return { ...appRevisionInput(input), version: wholeNumber(input, "version", 1, Number.MAX_SAFE_INTEGER) };
}

export type AutomationDraftInput = IdInput & Schemas["AutomationDraftInput"];

export function automationDraftInput(value: unknown): AutomationDraftInput {
  const input = record(value);
  const graph = record(input.graph);
  if (JSON.stringify(graph).length > 200_000) throw new InputError("Invalid graph");
  return { ...appRevisionInput(input), name: textField(input, "name", 100), graph: graph as Schemas["AutomationGraph"] };
}

export type AutomationSwitchInput = IdInput & Schemas["AutomationSwitchInput"];

export function automationSwitchInput(value: unknown): AutomationSwitchInput {
  const input = record(value);
  return { ...appRevisionInput(input), enabled: input.enabled === true };
}

export type AutomationRunsInput = SlugInput & { id?: string };

export function automationRunsInput(value: unknown): AutomationRunsInput {
  const input = record(value);
  return input.id === undefined ? { slug: slugField(input) } : idInput(input);
}

export type AppPageInput = SlugInput & { app: string; page: string; draft: boolean };

export function appPageInput(value: unknown): AppPageInput {
  const input = record(value);
  return {
    slug: slugField(input),
    app: textField(input, "app", 60),
    page: textField(input, "page", 60),
    draft: input.draft === true,
  };
}

export type ViewCodeInput = SlugInput & { app: string; view: string; draft: boolean };

export function viewCodeInput(value: unknown): ViewCodeInput {
  const input = record(value);
  return {
    slug: slugField(input),
    app: textField(input, "app", 60),
    view: textField(input, "view", 60),
    draft: input.draft === true,
  };
}

export type AssistantChatInput = SlugInput & { chatId: string };

export const isChatId = (value: unknown): value is string => typeof value === "string" && /^[1-9][0-9]{0,14}$/.test(value);

export function assistantChatInput(value: unknown): AssistantChatInput {
  const input = record(value);
  if (!isChatId(input.chatId)) throw new InputError("Invalid chatId");
  return { slug: slugField(input), chatId: input.chatId };
}

export type AssistantChangeInput = AssistantChatInput & { changeId: string };

export function assistantChangeInput(value: unknown): AssistantChangeInput {
  const input = record(value);
  const changeId = textField(input, "changeId", 100);
  if (!changeId) throw new InputError("Invalid changeId");
  return { ...assistantChatInput(input), changeId };
}

export type AssistantPreviewInput = AssistantChangeInput & { page: string };

export function assistantPreviewInput(value: unknown): AssistantPreviewInput {
  const page = textField(record(value), "page", 60);
  if (!page) throw new InputError("Invalid page");
  return { ...assistantChangeInput(value), page };
}

export type AssistantDraftInput = AssistantChatInput & { draftId: string };

export function assistantDraftInput(value: unknown): AssistantDraftInput {
  const input = record(value);
  if (!isChatId(input.draftId)) throw new InputError("Invalid draftId");
  return { ...assistantChatInput(input), draftId: input.draftId };
}

function assistantText(input: Record<string, unknown>): string {
  const text = textField(input, "text", 4000).trim();
  if (!text) throw new InputError("Invalid text");
  return text;
}

export const isScreenPath = (value: unknown): value is string => typeof value === "string" && /^\/[\w./-]{0,300}$/.test(value);

function openScreenField(input: Record<string, unknown>): { screen?: Schemas["AssistantScreen"] } {
  if (input.screen === undefined) return {};
  const screen = record(input.screen);
  if (!isScreenPath(screen.path)) throw new InputError("Invalid screen");
  const part = screen.part === undefined ? "" : textField(screen, "part", 500).trim();
  return { screen: { path: screen.path, ...(part ? { part } : {}) } };
}

export type AssistantStartInput = SlugInput & { idempotencyKey: string } & Schemas["AssistantChatCreate"];

export function assistantStartInput(value: unknown): AssistantStartInput {
  const input = record(value);
  return {
    slug: slugField(input),
    idempotencyKey: idempotencyKeyField(input),
    text: assistantText(input),
    ...(input.app_id === undefined ? {} : { app_id: uuidField(input, "app_id") }),
    ...openScreenField(input),
  };
}

export type AssistantSendInput = AssistantChatInput & { idempotencyKey: string } & Schemas["AssistantMessageCreate"];

export function assistantSendInput(value: unknown): AssistantSendInput {
  const input = record(value);
  return { ...assistantChatInput(input), idempotencyKey: idempotencyKeyField(input), text: assistantText(input), ...openScreenField(input) };
}

export interface AssistantPanel {
  open: boolean;
  chatId: string | null;
  opened: number | null;
}

function readPanel({ open, chatId, opened }: Record<string, unknown>): AssistantPanel {
  return {
    open: open === true,
    chatId: isChatId(chatId) ? chatId : null,
    opened: typeof opened === "number" && Number.isSafeInteger(opened) ? opened : null,
  };
}

export function assistantPanelInput(value: unknown): SlugInput & AssistantPanel {
  const input = record(value);
  return { slug: slugField(input), ...readPanel(input) };
}

export function parseAssistantPanel(cookie: string | undefined): AssistantPanel {
  try {
    return readPanel(record(JSON.parse(cookie ?? "{}")));
  } catch {
    return readPanel({});
  }
}
