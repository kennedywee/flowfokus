import { Fragment, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MoneyInput } from "@/components/ui/money-input";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Section } from "../members/Section";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { Kbd } from "../../components/ui";
import { PROGRAM_KIND_PLURAL, formatMoney } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import type { Failure } from "../../lib/result";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { createPrice, createProduct, updateProduct } from "../../lib/staff.functions";
import { PROGRAM_KINDS } from "../../lib/validate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  BENEFIT_KIND_OPTIONS,
  MAX_BENEFITS,
  MAX_PRICES,
  MAX_VARIANTS,
  addVariant,
  benefitDraft,
  changedVariants,
  checkDraft,
  draftChanged,
  draftPriceSpec,
  hasErrors,
  priceDraft,
  priceLabel,
  productFields,
  showsVariants,
  startBenefits,
  startDraft,
  type BenefitDraft,
  type DraftErrors,
  type PriceDraft,
  type PriceSpec,
  type Product,
  type ProductDraft,
  type ProductKind,
  type Scope,
  type VariantDraft,
} from "./facts";
import { PRODUCT_ICON } from "./kinds";
import { onlySettingsChanged } from "../settings/sections";
import { VISIBILITY_OPTIONS } from "../programs/facts";

const sendNew = (input: Parameters<typeof createProduct>[0]["data"]) => createProduct({ data: input });
const sendEdit = (input: Parameters<typeof updateProduct>[0]["data"]) => updateProduct({ data: input });
const sendPrice = (input: Parameters<typeof createPrice>[0]["data"]) => createPrice({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;
const KIND_OPTIONS = [
  { value: "membership", label: "Membership" },
  { value: "pass", label: "Pass" },
];
const KIND_PREFIX = "kind:";
const FORM_ID = "product-form";

type Problem = { title: string; error: Failure; after?: string } | null;

function focusField(id: string) {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: "center" });
  field?.focus();
}

function serverErrors(details: Record<string, string[]> | undefined): DraftErrors {
  if (!details) return {};
  const join = (messages?: string[]) => (messages?.length ? `${messages.join(", ")}.`.replace(/^./, (c) => c.toUpperCase()) : undefined);
  const nested = (prefix: string) => Object.entries(details).filter(([key]) => key.startsWith(prefix)).flatMap(([, list]) => list);
  const errors: DraftErrors = {
    name: join(details.name),
    variants: join([...(details.variants ?? []), ...nested("variants.name")]),
    benefits: join([...(details.benefits ?? []), ...nested("benefits."), ...nested("variants.benefits")]),
  };
  return Object.fromEntries(Object.entries(errors).filter(([, value]) => value)) as DraftErrors;
}

export function ProductForm({ product, programs }: { product?: Product; programs: Schemas["ProgramListItem"][] }) {
  const can = useCan();
  const allowed = product ? can("products:update") : can("products:create") && can("products:update");
  if (!allowed) {
    return (
      <DetailLayout record="product" className="product-form">
        <FormHead title={product ? `Edit ${product.name}` : "New product"} />
        <div className="list-state" role="status">
          <p className="list-state__title">Your role cannot change products.</p>
        </div>
      </DetailLayout>
    );
  }
  return <Form product={product} programs={programs} />;
}

function FormHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <DetailHero tile={<HeroTile icon="products" />} title={title} />
      {children ? <PageActions>{children}</PageActions> : null}
    </>
  );
}

function Form({ product, programs }: { product?: Product; programs: Schemas["ProgramListItem"][] }) {
  const organization = useOrganization();
  const currency = organization.currency;
  const navigate = useNavigate();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const creating = useAction(sendNew);
  const editing = useAction(sendEdit);
  const addingPrice = useAction(sendPrice);
  const pending = creating.pending || editing.pending || addingPrice.pending;
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);
  const created = useRef<Product | null>(null);

  const [start] = useState<ProductDraft>(() => startDraft(product));
  const [draft, setDraft] = useState<ProductDraft>(start);
  const [local, setLocal] = useState<DraftErrors>({});
  const [server, setServer] = useState<DraftErrors>({});
  const [problem, setProblem] = useState<Problem>(null);

  const set = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const setVariant = (key: number, change: (variant: VariantDraft) => Partial<VariantDraft>) =>
    setDraft((value) => ({ ...value, variants: value.variants.map((item) => (item.key === key ? { ...item, ...change(item) } : item)) }));
  const setRow = <K extends "prices" | "benefits">(field: K, key: number, change: Partial<VariantDraft[K][number]>) =>
    setDraft((value) => ({
      ...value,
      variants: value.variants.map((variant) => ({ ...variant, [field]: variant[field].map((item) => (item.key === key ? { ...item, ...change } : item)) })),
    }));

  const dirty = draftChanged(draft, start);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !saved.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !saved.current,
    withResolver: true,
  });
  useShortcut("Enter", () => form.current?.requestSubmit(), { mod: true, enabled: !pending && blocker.status !== "blocked" });

  const errors: DraftErrors = { ...server, ...local, benefit: local.benefit };
  const named = showsVariants(draft);

  function chooseKind(kind: ProductKind) {
    const plain = (list: BenefitDraft[]) => JSON.stringify(list.map(({ key: _key, ...rest }) => rest));
    const untouched = plain(startBenefits(draft.kind, 0));
    setDraft((value) => {
      let key = value.nextKey;
      const variants = value.variants.map((variant) => (plain(variant.benefits) === untouched ? { ...variant, benefits: startBenefits(kind, key++) } : variant));
      return { ...value, kind, variants, nextKey: key };
    });
  }

  function finish(target: Product, toastInput: Parameters<typeof toast.show>[0]) {
    saved.current = true;
    toast.show(toastInput);
    void navigate({ to: "/$org/products/$productId", params: { org: organization.slug, productId: target.id }, replace: true });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = checkDraft(draft, currency);
    setLocal(found);
    setServer({});
    setProblem(null);
    if (hasErrors(found)) {
      focusField(firstErrorId(draft, found));
      return;
    }
    if (product) await save(product);
    else await create();
  }

  async function addPrices(item: Product, variants: VariantDraft[]) {
    const fresh = item.variants.filter((variant) => !variant.archived_at && !start.variants.some((before) => before.id === variant.id));
    const specs = variants
      .filter((variant) => !variant.id)
      .flatMap((variant, index) => variant.prices.map((price) => ({ variant_id: fresh[index]?.id, ...draftPriceSpec(price, currency)! })));
    let added = 0;
    let refused = false;
    for (const spec of specs) {
      const priced = await addingPrice.run({ slug: organization.slug, id: item.id, ...spec });
      if (priced.ok) added += 1;
      else refused ||= priced.error.code === "validation_failed";
    }
    return { specs, added, refused };
  }

  function priceToast(item: Product, verb: string, { specs, added, refused }: { specs: PriceSpec[]; added: number; refused: boolean }) {
    if (added < specs.length) {
      finish(item, {
        tone: "error",
        title: added ? `${item.name} ${verb}. ${specs.length - added} of ${specs.length} prices were not added` : `${item.name} ${verb}. No price was added`,
        body: refused ? "A price was not accepted." : undefined,
      });
      return true;
    }
    return false;
  }

  async function create() {
    let item = created.current;
    if (!item) {
      const result = await creating.run({ slug: organization.slug, kind: draft.kind, ...productFields(draft) });
      if (!result.ok) {
        if (result.error.code === "validation_failed") setServer(serverErrors(result.error.details));
        else setProblem({ title: "The product was not created", error: result.error, after: "Your details are kept." });
        return;
      }
      item = result.data;
      created.current = item;
    }
    const outcome = await addPrices(item, draft.variants);
    if (priceToast(item, "created", outcome)) return;
    const { specs } = outcome;
    const where = item.published ? "On sale" : "On sale at the desk";
    finish(item, {
      tone: "success",
      title: `${item.name} created`,
      body: specs.length === 1 ? `${where} at ${formatMoney(specs[0]!.amount_minor, currency)}` : `${where} with ${specs.length} prices`,
    });
  }

  async function save(item: Product) {
    const fields = productFields(draft);
    const startFields = productFields(start);
    const variants = changedVariants(draft, start);
    const productChanged = fields.name !== startFields.name || fields.description !== startFields.description || fields.published !== startFields.published;
    let result: Product = item;
    if (productChanged || variants.length) {
      const sent = await editing.run({
        slug: organization.slug,
        id: item.id,
        name: fields.name,
        description: fields.description,
        published: fields.published,
        ...(variants.length ? { variants } : {}),
      });
      if (!sent.ok) {
        if (sent.error.code === "validation_failed") setServer(serverErrors(sent.error.details));
        else setProblem({ title: "The changes were not saved", error: sent.error, after: "Your details are kept." });
        return;
      }
      result = sent.data;
    }
    if (priceToast(result, "saved", await addPrices(result, draft.variants))) return;
    finish(result, { tone: "success", title: "Product saved" });
  }

  const submitLabel = product ? "Save changes" : "Create product";
  const anyFieldError = hasErrors(errors);

  return (
    <DetailLayout record="product" className="product-form">
      <FormHead title={product ? `Edit ${product.name}` : "New product"}>
        <Button
          type="submit"
          form={FORM_ID}
          size="compact"
          disabled={pending}
          aria-busy={pending || undefined}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {pending ? (
            <>
              <span className="spinner" aria-hidden="true" />
              {product ? "Saving…" : "Creating…"}
            </>
          ) : (
            <>
              {submitLabel}
              <Kbd>{modKey}↵</Kbd>
            </>
          )}
        </Button>
      </FormHead>

      <form id={FORM_ID} ref={form} className="product-form__form" onSubmit={onSubmit} noValidate>
        {problem ? (
          <FormNotice title={problem.title} error={problem.error} after={problem.after} />
        ) : anyFieldError ? (
          <p className="visually-hidden" role="alert">
            {product ? "The changes were not saved." : "The product was not created."} Fix the marked fields.
          </p>
        ) : null}

        <div className="product-form__fields">
          <div className="product-form__top" data-edit={product ? true : undefined}>
            <FieldBox id="product-name" label="Name" error={errors.name}>
              <Input
                id="product-name"
                className="program-input"
                autoFocus={!product}
                autoComplete="off"
                maxLength={200}
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "product-name-error" : undefined}
              />
            </FieldBox>
            {product ? null : (
              <FieldBox id="product-kind" label="Type">
                <span className="program-select">
                  <Icon name={PRODUCT_ICON[draft.kind]} className="program-select__icon" {...icon} />
                  <Select
                    id="product-kind"
                    className="program-input program-select__control"
                    value={draft.kind}
                    options={KIND_OPTIONS}
                    onValueChange={(kind) => chooseKind(kind === "pass" ? "pass" : "membership")}
                  />
                </span>
              </FieldBox>
            )}
            <FieldBox id="product-visibility" label="Gym site">
              <span className="program-select">
                <Icon name={draft.published ? "gymSite" : "visibility"} className="program-select__icon" {...icon} />
                <Select
                  id="product-visibility"
                  className="program-input program-select__control"
                  value={draft.published ? "published" : "staff_only"}
                  options={VISIBILITY_OPTIONS}
                  onValueChange={(visibility) => set("published", visibility === "published")}
                />
              </span>
            </FieldBox>
          </div>
          <FieldBox id="product-description" label="Description">
            <Textarea
              id="product-description"
              className="program-input"
              rows={2}
              maxLength={2000}
              value={draft.description}
              onChange={(event) => set("description", event.target.value)}
            />
          </FieldBox>
        </div>

        {draft.variants.map((variant, index) => {
          const rows = (
            <>
              {variant.id ? null : (
                <PricesFields
                  kind={draft.kind}
                  variant={variant}
                  errors={errors}
                  onChange={(key, change) => setRow("prices", key, change)}
                  onAdd={() =>
                    setDraft((value) => ({
                      ...value,
                      variants: value.variants.map((item) =>
                        item.key === variant.key ? { ...item, prices: [...item.prices, priceDraft(value.nextKey, item.prices.at(-1)?.days)] } : item,
                      ),
                      nextKey: value.nextKey + 1,
                    }))
                  }
                  onSet={(prices) => setVariant(variant.key, () => ({ prices }))}
                />
              )}
              <BenefitsFields
                kind={draft.kind}
                variant={variant}
                programs={programs}
                errors={errors}
                onChange={(key, change) => setRow("benefits", key, change)}
                onAdd={() =>
                  setDraft((value) => ({
                    ...value,
                    variants: value.variants.map((item) => (item.key === variant.key ? { ...item, benefits: [...item.benefits, benefitDraft(value.nextKey)] } : item)),
                    nextKey: value.nextKey + 1,
                  }))
                }
                onSet={(benefits) => setVariant(variant.key, () => ({ benefits }))}
              />
            </>
          );
          if (!named) return <Fragment key={variant.key}>{rows}</Fragment>;
          const nameId = `variant-name-${variant.key}`;
          const nameError = errors.variant?.[variant.key]?.name;
          return (
            <div key={variant.key} className="product-variant" role="group" aria-label={variant.name.trim() || `Variant ${index + 1}`}>
              <div className="product-variant__head">
                <FieldBox id={nameId} label="Variant" error={nameError}>
                  <Input
                    id={nameId}
                    className="program-input"
                    autoComplete="off"
                    maxLength={200}
                    value={variant.name}
                    onChange={(event) => setVariant(variant.key, () => ({ name: event.target.value }))}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? `${nameId}-error` : undefined}
                  />
                </FieldBox>
                {variant.id || draft.variants.length === 1 ? null : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => set("variants", draft.variants.filter((item) => item.key !== variant.key))}
                  >
                    Remove variant
                  </Button>
                )}
              </div>
              {rows}
            </div>
          );
        })}

        {draft.variants.length < MAX_VARIANTS ? (
          <div className="product-form__more">
            {errors.variants ? (
              <p className="program-field__error" role="alert">
                {errors.variants}
              </p>
            ) : null}
            <Button id="product-add-variant" type="button" variant="secondary" size="compact" onClick={() => setDraft(addVariant)}>
              <Icon name="plus" {...icon} />
              Add variant
            </Button>
          </div>
        ) : null}
      </form>

      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title={product ? "Discard these changes?" : "Discard this product?"}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </DetailLayout>
  );
}

function firstErrorId(draft: ProductDraft, found: DraftErrors): string {
  if (found.name) return "product-name";
  for (const variant of draft.variants) {
    if (found.variant?.[variant.key]) return `variant-name-${variant.key}`;
    const price = variant.prices.find((item) => found.price?.[item.key]);
    if (price) return `price-${found.price?.[price.key]?.amount ? "amount" : "days"}-${price.key}`;
    const benefit = variant.benefits.find((item) => found.benefit?.[item.key]);
    const field = benefit && (["name", "usage", "programs"] as const).find((name) => found.benefit?.[benefit.key]?.[name]);
    if (benefit && field) return `benefit-${field === "programs" ? "scope" : field}-${benefit.key}`;
  }
  return "product-add-variant";
}

function PricesFields({
  kind,
  variant,
  errors,
  onChange,
  onAdd,
  onSet,
}: {
  kind: ProductKind;
  variant: VariantDraft;
  errors: DraftErrors;
  onChange: (key: number, change: Partial<PriceDraft>) => void;
  onAdd: () => void;
  onSet: (prices: PriceDraft[]) => void;
}) {
  const currency = useOrganization().currency;
  const lengthLabel = kind === "pass" ? "Valid for" : "Length";
  return (
    <Section
      id={`product-price-${variant.key}`}
      title="Prices"
      action={
        variant.prices.length < MAX_PRICES ? (
          <Button type="button" variant="secondary" size="compact" onClick={onAdd}>
            <Icon name="plus" {...icon} />
            Add price
          </Button>
        ) : null
      }
    >
      <div className="product-rows">
        <div className="product-rows__head" aria-hidden="true">
          <span>Name</span>
          <span>{lengthLabel}</span>
          <span>Price</span>
          <span />
        </div>
        {variant.prices.map((price, index) => {
          const found = errors.price?.[price.key] ?? {};
          const id = (field: string) => `price-${field}-${price.key}`;
          return (
            <div key={price.key} className="product-rows__row" role="group" aria-label={`Price ${index + 1}`}>
              <RowField id={id("name")} label="Name">
                <Input
                  id={id("name")}
                  className="program-input"
                  autoComplete="off"
                  maxLength={200}
                  placeholder={priceDraftLabel(price)}
                  value={price.name}
                  onChange={(event) => onChange(price.key, { name: event.target.value })}
                />
              </RowField>
              <RowField id={id("days")} label={lengthLabel} error={found.days}>
                <DaysInput price={price} invalid={Boolean(found.days)} onChange={onChange} />
              </RowField>
              <RowField id={id("amount")} label="Price" error={found.amount}>
                <MoneyInput
                  id={id("amount")}
                  currency={currency}
                  value={price.amount}
                  invalid={Boolean(found.amount)}
                  onChange={(event) => onChange(price.key, { amount: event.target.value })}
                  aria-describedby={found.amount ? `${id("amount")}-error` : undefined}
                />
              </RowField>
              <button
                type="button"
                className="program-form__add product-rows__remove"
                aria-label={`Remove price ${index + 1}`}
                disabled={variant.prices.length === 1}
                onClick={() => onSet(variant.prices.filter((item) => item.key !== price.key))}
              >
                <Icon name="close" {...icon} />
              </button>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function priceDraftLabel(price: PriceDraft): string {
  const days = Number(price.days.trim());
  return Number.isInteger(days) && days > 0 ? priceLabel(days) : "";
}

function DaysInput({ price, invalid, onChange }: { price: PriceDraft; invalid: boolean; onChange: (key: number, change: Partial<PriceDraft>) => void }) {
  const id = `price-days-${price.key}`;
  return (
    <span className="program-input program-input--suffix" data-invalid={invalid || undefined}>
      <input
        id={id}
        className="program-input__bare"
        inputMode="numeric"
        autoComplete="off"
        value={price.days}
        onChange={(event) => onChange(price.key, { days: event.target.value })}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error ${id}-unit` : `${id}-unit`}
      />
      <span id={`${id}-unit`} className="program-input__unit">
        days
      </span>
    </span>
  );
}

function BenefitsFields({
  kind,
  variant,
  programs,
  errors,
  onChange,
  onAdd,
  onSet,
}: {
  kind: ProductKind;
  variant: VariantDraft;
  programs: Schemas["ProgramListItem"][];
  errors: DraftErrors;
  onChange: (key: number, change: Partial<BenefitDraft>) => void;
  onAdd: () => void;
  onSet: (benefits: BenefitDraft[]) => void;
}) {
  const organization = useOrganization();
  const perPeriod = kind === "membership";
  const programOptions = [
    { group: "Types", options: PROGRAM_KINDS.map((value) => ({ value: `${KIND_PREFIX}${value}`, label: `All ${PROGRAM_KIND_PLURAL[value]}` })) },
    ...(programs.length ? [{ group: "Programs", options: programs.map((item) => ({ value: item.id, label: item.name })) }] : []),
  ];
  const locations = [{ value: "", label: "All locations" }, ...organization.locations.map((location) => ({ value: location.id, label: location.name }))];
  return (
    <Section
      id={`product-benefits-${variant.key}`}
      title="Benefits"
      action={
        variant.benefits.length < MAX_BENEFITS ? (
          <Button type="button" variant="secondary" size="compact" onClick={onAdd}>
            <Icon name="plus" {...icon} />
            Add benefit
          </Button>
        ) : null
      }
    >
      {errors.benefits ? (
        <p className="program-field__error product-rows__error" role="alert">
          {errors.benefits}
        </p>
      ) : null}
      <div className="product-rows product-rows--benefits">
        <div className="product-rows__head" aria-hidden="true">
          <span>Name</span>
          <span>Gives</span>
          <span>{perPeriod ? "Limit per period" : "Limit"}</span>
          <span>Location</span>
          <span>Programs</span>
          <span />
        </div>
        {variant.benefits.map((benefit, index) => {
          const found = errors.benefit?.[benefit.key] ?? {};
          const id = (field: string) => `benefit-${field}-${benefit.key}`;
          const program = benefit.kind === "program_access";
          return (
            <div key={benefit.key} className="product-rows__row" role="group" aria-label={`Benefit ${index + 1}`}>
              <RowField id={id("name")} label="Name" error={found.name}>
                <Input
                  id={id("name")}
                  className="program-input"
                  maxLength={200}
                  value={benefit.name}
                  onChange={(event) => onChange(benefit.key, { name: event.target.value })}
                  aria-invalid={found.name ? true : undefined}
                  aria-describedby={found.name ? `${id("name")}-error` : undefined}
                />
              </RowField>
              <RowField id={id("kind")} label="Gives">
                <Select
                  id={id("kind")}
                  className="program-input"
                  value={benefit.kind}
                  options={BENEFIT_KIND_OPTIONS}
                  onValueChange={(kind) => onChange(benefit.key, { kind: kind as Schemas["BenefitKind"] })}
                />
              </RowField>
              <RowField id={id("usage")} label={`${program ? "Bookings" : "Visits"}${perPeriod ? " per period" : ""}`} error={found.usage}>
                <Input
                  id={id("usage")}
                  className="program-input"
                  inputMode="numeric"
                  placeholder="Unlimited"
                  value={benefit.usage}
                  onChange={(event) => onChange(benefit.key, { usage: event.target.value })}
                  aria-invalid={found.usage ? true : undefined}
                  aria-describedby={found.usage ? `${id("usage")}-error` : undefined}
                />
              </RowField>
              <RowField id={id("location")} label="Location">
                <Select
                  id={id("location")}
                  searchable
                  searchLabel="Search locations"
                  className="program-input"
                  value={benefit.locationId}
                  options={locations}
                  onValueChange={(locationId) => onChange(benefit.key, { locationId })}
                />
              </RowField>
              {program ? (
                <RowField id={id("scope")} label="Programs" error={found.programs}>
                  <MultiSelect
                    id={id("scope")}
                    className="program-input"
                    placeholder="Every program"
                    searchLabel="Search programs"
                    values={scopeValues(benefit)}
                    options={programOptions}
                    onValuesChange={(values) => onChange(benefit.key, scopeChange(benefit, values))}
                    aria-invalid={found.programs ? true : undefined}
                    aria-describedby={found.programs ? `${id("scope")}-error` : undefined}
                  />
                </RowField>
              ) : (
                <span className="product-rows__none">—</span>
              )}
              <button
                type="button"
                className="program-form__add product-rows__remove"
                aria-label={`Remove benefit ${index + 1}`}
                disabled={variant.benefits.length === 1}
                onClick={() => onSet(variant.benefits.filter((item) => item.key !== benefit.key))}
              >
                <Icon name="close" {...icon} />
              </button>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function scopeValues(benefit: BenefitDraft): string[] {
  if (benefit.scope === "all") return [];
  if (benefit.scope === "selected") return benefit.programIds;
  return [`${KIND_PREFIX}${benefit.scope}`];
}

function scopeChange(benefit: BenefitDraft, values: string[]): Partial<BenefitDraft> {
  const before = new Set(scopeValues(benefit));
  const kind = values.find((value) => value.startsWith(KIND_PREFIX) && !before.has(value));
  if (kind) return { scope: kind.slice(KIND_PREFIX.length) as Scope, programIds: [] };
  const programIds = values.filter((value) => !value.startsWith(KIND_PREFIX));
  return programIds.length ? { scope: "selected", programIds } : { scope: "all", programIds: [] };
}

function RowField({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="product-rows__field">
      <label className="product-rows__label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="program-field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function FieldBox({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="program-field">
      <label className="program-field__label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="program-field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
