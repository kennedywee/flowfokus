import type { Schemas } from "@flowfokus/api";
import type { FilterField } from "@/components/parts/FilterBar";
import type { ActiveFilter, SortState } from "@/lib/list-parts";
import { PRODUCT_KIND_LABEL, currencyDigits, formatBenefitUsage, formatDuration, minorToInput, parseAmountToMinor } from "../../lib/format";
import { priceState, type PriceState } from "../programs/facts";

export type Product = Schemas["StaffProduct"];
type Price = Schemas["Price"];

export type ProductKind = Exclude<Schemas["ProductKind"], "ticket">;

const PRODUCT_KINDS: ProductKind[] = ["membership", "pass"];

export function offers(products: Product[]): Product[] {
  return products.filter((product) => product.kind !== "ticket");
}

export function mainPrice(product: Pick<Product, "variants">): Price | null {
  return firstPrice(liveVariants(product).flatMap((variant) => variant.prices));
}

function firstPrice(prices: Price[]): Price | null {
  return (
    prices.find((price) => priceState(price) === "on_sale") ??
    prices.find((price) => priceState(price) === "off_sale") ??
    prices[0] ??
    null
  );
}

export const PRICE_STATUS_LABEL: Record<PriceState, string> = { on_sale: "On sale", off_sale: "Not on sale", archived: "Archived" };

export type SaleState = "on_sale" | "staff_only" | "not_sold";

export const SALE_STATE_LABEL: Record<SaleState, string> = { on_sale: "On sale", staff_only: "Staff only", not_sold: "Not sold" };

export function saleState(product: Pick<Product, "published" | "variants">): SaleState {
  if (!liveVariants(product).some((variant) => variant.prices.some((price) => priceState(price) === "on_sale"))) return "not_sold";
  return product.published ? "on_sale" : "staff_only";
}

function passUses(product: Pick<Product, "kind" | "variants">): Schemas["Benefit"] | null {
  if (product.kind !== "pass") return null;
  return liveVariants(product)[0]?.benefits.find((benefit) => benefit.usage_limit !== null) ?? null;
}

export function termsText(product: Pick<Product, "kind" | "variants">): string {
  const price = mainPrice(product);
  const uses = passUses(product);
  const variants = liveVariants(product).length;
  return (
    [variants > 1 ? `${variants} variants` : null, uses ? formatBenefitUsage(uses) : null, price ? formatDuration(price.duration_days) : null]
      .filter(Boolean)
      .join(" · ") || "No price"
  );
}

export interface ProductsSearch {
  type?: string;
  type_not?: true;
  status?: string;
  status_not?: true;
  q?: string;
}

const TYPE_FILTERS: { value: ProductKind; label: string }[] = PRODUCT_KINDS.map((value) => ({ value, label: PRODUCT_KIND_LABEL[value] }));
const STATUS_FILTERS: { value: SaleState; label: string }[] = (["on_sale", "staff_only", "not_sold"] as const).map((value) => ({
  value,
  label: SALE_STATE_LABEL[value],
}));

export interface ProductsFilter {
  type: ProductKind[];
  typeNot: boolean;
  status: SaleState[];
  statusNot: boolean;
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

function pick<T extends string>(value: string | undefined, allowed: readonly { value: T }[]): T[] {
  const wanted = new Set((value ?? "").split(","));
  return allowed.map((item) => item.value).filter((item) => wanted.has(item));
}

function negation(flag: unknown, values: readonly string[]): boolean {
  return values.length > 0 && (flag === true || flag === "true" || flag === "1" || flag === 1);
}

export function readProductsSearch(search: Record<string, unknown>): ProductsSearch {
  const clean: ProductsSearch = {};
  const type = pick(text(search.type, 100), TYPE_FILTERS);
  const status = pick(text(search.status, 100), STATUS_FILTERS);
  const q = text(search.q, 200);
  if (type.length) clean.type = type.join(",");
  if (negation(search.type_not, type)) clean.type_not = true;
  if (status.length) clean.status = status.join(",");
  if (negation(search.status_not, status)) clean.status_not = true;
  if (q) clean.q = q;
  return clean;
}

export function filterFromSearch(search: ProductsSearch): ProductsFilter {
  const type = pick(search.type, TYPE_FILTERS);
  const status = pick(search.status, STATUS_FILTERS);
  return { type, typeNot: negation(search.type_not, type), status, statusNot: negation(search.status_not, status) };
}

export function activeFilters(filter: ProductsFilter): ActiveFilter[] {
  return [
    ...(filter.type.length ? [{ field: "type", values: filter.type, negated: filter.typeNot }] : []),
    ...(filter.status.length ? [{ field: "status", values: filter.status, negated: filter.statusNot }] : []),
  ];
}

export function searchFromFilters(filters: readonly ActiveFilter[]): Pick<ProductsSearch, "type" | "type_not" | "status" | "status_not"> {
  const type = filters.find((filter) => filter.field === "type");
  const status = filters.find((filter) => filter.field === "status");
  return {
    ...(type?.values.length ? { type: type.values.join(",") } : {}),
    ...(type?.values.length && type.negated ? { type_not: true as const } : {}),
    ...(status?.values.length ? { status: status.values.join(",") } : {}),
    ...(status?.values.length && status.negated ? { status_not: true as const } : {}),
  };
}

export function productFilterFields(counts: Record<ProductKind | SaleState, number>): FilterField[] {
  return [
    { key: "type", label: "Type", options: TYPE_FILTERS.map((item) => ({ ...item, count: counts[item.value] })) },
    { key: "status", label: "Status", options: STATUS_FILTERS.map((item) => ({ ...item, count: counts[item.value] })) },
  ];
}

export function filterProducts(products: Product[], filter: ProductsFilter, q: string): Product[] {
  const needle = q.trim().toLocaleLowerCase();
  return offers(products)
    .filter((product) => !filter.type.length || filter.type.includes(product.kind as ProductKind) !== filter.typeNot)
    .filter((product) => !filter.status.length || filter.status.includes(saleState(product)) !== filter.statusNot)
    .filter((product) => !needle || product.name.toLocaleLowerCase().includes(needle));
}

export function productCounts(products: Product[]): Record<ProductKind | SaleState, number> {
  const counts: Record<ProductKind | SaleState, number> = { membership: 0, pass: 0, on_sale: 0, staff_only: 0, not_sold: 0 };
  for (const product of offers(products)) {
    counts[product.kind as ProductKind] += 1;
    counts[saleState(product)] += 1;
  }
  return counts;
}

export const PRODUCT_SORT_FIELDS = [
  { value: "status", label: "Status" },
  { value: "name", label: "Name" },
  { value: "price", label: "Price" },
] as const;

export const DEFAULT_PRODUCT_SORT: SortState = { column: "status", direction: "asc" };

export type ProductColumnId = "type";
export const DEFAULT_PRODUCT_COLUMNS: Record<ProductColumnId, boolean> = { type: true };

export function isDefaultDisplay(sort: SortState, columns: Record<ProductColumnId, boolean>): boolean {
  return sort.column === DEFAULT_PRODUCT_SORT.column && sort.direction === DEFAULT_PRODUCT_SORT.direction && columns.type === DEFAULT_PRODUCT_COLUMNS.type;
}

export function sortProducts(products: readonly Product[], sort: SortState): Product[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const rank: Record<SaleState, number> = { on_sale: 0, staff_only: 0, not_sold: 1 };
  const byName = (a: Product, b: Product) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const compare = (a: Product, b: Product) => {
    if (sort.column === "name") return byName(a, b);
    if (sort.column === "price") return (mainPrice(a)?.amount_minor ?? -1) - (mainPrice(b)?.amount_minor ?? -1);
    return rank[saleState(a)] - rank[saleState(b)];
  };
  return [...products].sort((a, b) => sign * compare(a, b) || byName(a, b));
}

export type Scope = "all" | Schemas["ProgramKind"] | "selected";

export interface BenefitDraft {
  key: number;
  kind: Schemas["BenefitKind"];
  name: string;
  usage: string;
  locationId: string;
  scope: Scope;
  programIds: string[];
}

export interface VariantDraft {
  key: number;
  id?: string;
  name: string;
  amount: string;
  days: string;
  current?: { label: string; days: string };
  benefits: BenefitDraft[];
}

export interface ProductDraft {
  name: string;
  kind: ProductKind;
  published: boolean;
  description: string;
  variants: VariantDraft[];
  nextKey: number;
}

export const BENEFIT_KIND_OPTIONS = [
  { value: "gym_access", label: "General access" },
  { value: "program_access", label: "Program bookings" },
];

export function benefitDraft(key: number, benefit?: Schemas["Benefit"]): BenefitDraft {
  return {
    key,
    kind: benefit?.kind ?? "gym_access",
    name: benefit?.name ?? "General access",
    usage: benefit?.usage_limit ? String(benefit.usage_limit) : "",
    locationId: benefit?.location_id ?? "",
    scope: benefit?.program_ids.length ? "selected" : (benefit?.program_kind ?? "all"),
    programIds: benefit?.program_ids ?? [],
  };
}

export function startBenefits(kind: ProductKind, key: number): BenefitDraft[] {
  if (kind === "membership") return [benefitDraft(key)];
  return [{ ...benefitDraft(key), kind: "program_access", name: "Group classes", usage: "10", scope: "group_class" }];
}

export function liveVariants(product: Pick<Product, "variants">): Schemas["Variant"][] {
  return product.variants.filter((variant) => !variant.archived_at);
}

export function currentPrice(variant: Pick<Schemas["Variant"], "prices">): Price | null {
  return firstPrice(variant.prices.filter((price) => priceState(price) !== "archived"));
}

export function startDraft(product: Product | undefined): ProductDraft {
  let key = 1;
  const next = () => key++;
  const variants: VariantDraft[] = product
    ? liveVariants(product).map((variant) => {
        const price = currentPrice(variant);
        const days = price?.duration_days ? String(price.duration_days) : "30";
        return {
          key: next(),
          id: variant.id,
          name: variant.name ?? "",
          amount: price ? minorToInput(price.amount_minor, price.currency) : "",
          days,
          ...(price ? { current: { label: price.label, days } } : {}),
          benefits: variant.benefits.map((benefit) => benefitDraft(next(), benefit)),
        };
      })
    : [{ key: next(), name: "", amount: "", days: "30", benefits: startBenefits("membership", next()) }];
  return {
    name: product?.name ?? "",
    kind: product?.kind === "pass" ? "pass" : "membership",
    published: product?.published ?? false,
    description: product?.description ?? "",
    variants,
    nextKey: key,
  };
}

export function draftProduct({ name, kind, description, variants }: Schemas["AssistantProductDraft"]): ProductDraft {
  let key = 1;
  return {
    name,
    kind,
    published: false,
    description: description ?? "",
    variants: variants.map((variant) => ({
      key: key++,
      name: variant.name ?? "",
      amount: variant.amount ?? "",
      days: String(variant.duration_days),
      benefits: variant.benefits.map((benefit) => ({
        key: key++,
        kind: benefit.kind,
        name: benefit.name,
        usage: benefit.usage_limit ? String(benefit.usage_limit) : "",
        locationId: "",
        scope: benefit.program_kind ?? "all",
        programIds: [],
      })),
    })),
    nextKey: key,
  };
}

export function showsVariants(draft: ProductDraft): boolean {
  return draft.variants.length > 1 || draft.variants.some((variant) => variant.name.trim());
}

export function addVariant(draft: ProductDraft): ProductDraft {
  let key = draft.nextKey;
  const last = draft.variants.at(-1);
  const benefits = (last?.benefits ?? startBenefits(draft.kind, 0)).map((benefit) => ({ ...benefit, key: key++ }));
  const variant: VariantDraft = { key: key++, name: "", amount: "", days: last?.days ?? "30", benefits };
  return { ...draft, variants: [...draft.variants, variant], nextKey: key };
}

export type DraftErrors = Partial<Record<"name" | "benefits" | "variants", string>> & {
  variant?: Record<number, Partial<Record<"name", string>>>;
  price?: Record<number, Partial<Record<"amount" | "days", string>>>;
  benefit?: Record<number, Partial<Record<"name" | "usage" | "programs", string>>>;
};

const MAX_DAYS = 3660;
export const MAX_BENEFITS = 10;
export const MAX_VARIANTS = 10;

export function checkDraft(draft: ProductDraft, currency: string): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.name.trim()) errors.name = "Enter a name.";
  const variant: NonNullable<DraftErrors["variant"]> = {};
  const price: NonNullable<DraftErrors["price"]> = {};
  const benefit: NonNullable<DraftErrors["benefit"]> = {};
  const names = draft.variants.map((item) => item.name.trim().toLocaleLowerCase());
  draft.variants.forEach((item, index) => {
    if (draft.variants.length > 1 && !names[index]) variant[item.key] = { name: "Enter a name." };
    else if (names[index] && names.indexOf(names[index]) !== index) variant[item.key] = { name: "Use a different name." };
    const unpriced = item.id && !item.current && !item.amount.trim();
    const found = unpriced ? {} : checkPrice(item.amount, item.days, currency);
    if (Object.keys(found).length) price[item.key] = found;
    for (const row of item.benefits) {
      const found: Partial<Record<"name" | "usage" | "programs", string>> = {};
      if (!row.name.trim()) found.name = "Enter a name.";
      if (row.usage.trim() && !/^[1-9]\d{0,5}$/.test(row.usage.trim())) found.usage = "Enter a whole number, or leave empty for unlimited.";
      if (row.kind === "program_access" && row.scope === "selected" && !row.programIds.length) found.programs = "Pick at least one program.";
      if (Object.keys(found).length) benefit[row.key] = found;
    }
  });
  if (draft.variants.some((item) => !item.benefits.length)) errors.benefits = "Add at least one benefit.";
  if (Object.keys(variant).length) errors.variant = variant;
  if (Object.keys(price).length) errors.price = price;
  if (Object.keys(benefit).length) errors.benefit = benefit;
  return errors;
}

export function checkPrice(amount: string, days: string, currency: string): Partial<Record<"amount" | "days", string>> {
  const errors: Partial<Record<"amount" | "days", string>> = {};
  if (parseAmountToMinor(amount, currency) === null) {
    errors.amount = currencyDigits(currency) > 0 ? "Enter a price, like 120.50." : "Enter a whole price, like 120.";
  }
  const length = days.trim();
  if (!/^\d{1,4}$/.test(length) || Number(length) < 1 || Number(length) > MAX_DAYS) errors.days = `Enter 1 to ${MAX_DAYS} days.`;
  return errors;
}

export function hasErrors(errors: DraftErrors): boolean {
  return Boolean(errors.name || errors.variants || errors.variant || errors.price || errors.benefits || errors.benefit);
}

function benefitInput(benefit: BenefitDraft): Schemas["BenefitInput"] {
  const program = benefit.kind === "program_access";
  return {
    kind: benefit.kind,
    name: benefit.name.trim(),
    usage_limit: benefit.usage.trim() ? Number(benefit.usage.trim()) : null,
    location_id: benefit.locationId || null,
    program_ids: program && benefit.scope === "selected" ? benefit.programIds : [],
    program_kind: program && benefit.scope !== "all" && benefit.scope !== "selected" ? benefit.scope : null,
  };
}

function variantInput(variant: VariantDraft, currency: string): Schemas["VariantInput"] {
  const spec = priceSpec(variant.amount, variant.days, currency);
  const label = variant.current && variant.current.days === variant.days.trim() ? variant.current.label : spec?.label;
  return {
    ...(variant.id ? { id: variant.id } : {}),
    name: variant.name.trim() || null,
    benefits: variant.benefits.map(benefitInput),
    ...(spec ? { price: { ...spec, label: label ?? spec.label } } : {}),
  };
}

export function productFields(draft: ProductDraft, currency: string) {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    published: draft.published,
    variants: draft.variants.map((variant) => variantInput(variant, currency)),
  };
}

export function changedVariants(draft: ProductDraft, start: ProductDraft, currency: string): Schemas["VariantInput"][] {
  const before = new Map(start.variants.map((variant) => [variant.id, variantInput(variant, currency)]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return draft.variants.flatMap((variant) => {
    const input = variantInput(variant, currency);
    const old = variant.id ? before.get(variant.id) : undefined;
    if (!old) return [input];
    if (same(input, old)) return [];
    const { price, ...rest } = input;
    return [same(price, old.price) ? rest : input];
  });
}

export function draftChanged(draft: ProductDraft, start: ProductDraft): boolean {
  const plain = ({ nextKey: _nextKey, ...value }: ProductDraft) =>
    JSON.stringify({
      ...value,
      variants: value.variants.map(({ key: _key, ...variant }) => ({
        ...variant,
        benefits: variant.benefits.map(({ key: _benefit, ...rest }) => rest),
      })),
    });
  return plain(draft) !== plain(start);
}

export interface PriceSpec {
  label: string;
  amount_minor: number;
  duration_days: number;
}

export function priceLabel(days: number): string {
  return formatDuration(days);
}

export function priceSpec(amount: string, days: string, currency: string): PriceSpec | null {
  const minor = parseAmountToMinor(amount, currency);
  const length = Number(days.trim());
  if (minor === null || !Number.isInteger(length)) return null;
  return { label: priceLabel(length), amount_minor: minor, duration_days: length };
}
