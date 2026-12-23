import { Fragment, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { MoneyInput } from "@/components/ui/money-input";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { useDraftSaved } from "../assistant/useDraftSaved";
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
import { createProduct, updateProduct } from "../../lib/staff.functions";
import { PROGRAM_KINDS } from "../../lib/validate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  BENEFIT_KIND_OPTIONS,
  MAX_BENEFITS,
  MAX_VARIANTS,
  addVariant,
  benefitDraft,
  changedVariants,
  checkDraft,
  draftChanged,
  draftProduct,
  hasErrors,
  priceLabel,
  priceSpec,
  productFields,
  startBenefits,
  startDraft,
  type BenefitDraft,
  type DraftErrors,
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
    variants: join([...(details.variants ?? []), ...nested("variants.name"), ...nested("variants.prices")]),
    benefits: join([...(details.benefits ?? []), ...nested("benefits."), ...nested("variants.benefits")]),
  };
  return Object.fromEntries(Object.entries(errors).filter(([, value]) => value)) as DraftErrors;
}

function variantTitle(variant: VariantDraft, index: number): string {
  return variant.name.trim() || `Variant ${index + 1}`;
}

interface ProductFormProps {
  product?: Product;
  draft?: Schemas["AssistantProductDraft"];
  programs: Schemas["ProgramListItem"][];
}

export function ProductForm({ product, draft: drafted, programs }: ProductFormProps) {
  const can = useCan();
  const allowed = product ? can("products:update") : can("products:create");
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
  return <Form product={product} draft={drafted} programs={programs} />;
}

function FormHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <DetailHero tile={<HeroTile icon="products" />} title={title} />
      {children ? <PageActions>{children}</PageActions> : null}
    </>
  );
}

function Form({ product, draft: drafted, programs }: ProductFormProps) {
  const organization = useOrganization();
  const currency = organization.currency;
  const navigate = useNavigate();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const draftSaved = useDraftSaved();
  const creating = useAction(sendNew);
  const editing = useAction(sendEdit);
  const pending = creating.pending || editing.pending;
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);

  const [start] = useState<ProductDraft>(() => (drafted ? draftProduct(drafted) : startDraft(product)));
  const [draft, setDraft] = useState<ProductDraft>(start);
  const [shown, setShown] = useState<number | null>(start.variants[0]!.key);
  const [local, setLocal] = useState<DraftErrors>({});
  const [server, setServer] = useState<DraftErrors>({});
  const [problem, setProblem] = useState<Problem>(null);

  const set = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const setVariant = (key: number, change: Partial<VariantDraft>) =>
    setDraft((value) => ({ ...value, variants: value.variants.map((item) => (item.key === key ? { ...item, ...change } : item)) }));
  const setBenefit = (key: number, change: Partial<BenefitDraft>) =>
    setDraft((value) => ({
      ...value,
      variants: value.variants.map((variant) => ({
        ...variant,
        benefits: variant.benefits.map((item) => (item.key === key ? { ...item, ...change } : item)),
      })),
    }));

  const dirty = draftChanged(draft, start);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !saved.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !saved.current,
    withResolver: true,
  });
  useShortcut("Enter", () => form.current?.requestSubmit(), { mod: true, enabled: !pending && blocker.status !== "blocked" });

  const errors: DraftErrors = { ...server, ...local, benefit: local.benefit };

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

  function showError(found: DraftErrors) {
    if (found.name) return focusField("product-name");
    for (const variant of draft.variants) {
      const price = found.price?.[variant.key];
      if (found.variant?.[variant.key]) return focusField(`variant-name-${variant.key}`);
      if (price) return focusField(`variant-${price.amount ? "amount" : "days"}-${variant.key}`);
    }
    for (const variant of draft.variants) {
      const benefit = variant.benefits.find((item) => found.benefit?.[item.key]);
      const field = benefit && (["name", "usage", "programs"] as const).find((name) => found.benefit?.[benefit.key]?.[name]);
      if (benefit && field) {
        flushSync(() => setShown(variant.key));
        return focusField(`benefit-${field === "programs" ? "scope" : field}-${benefit.key}`);
      }
    }
    focusField("product-add-variant");
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = checkDraft(draft, currency);
    setLocal(found);
    setServer({});
    setProblem(null);
    if (hasErrors(found)) {
      showError(found);
      return;
    }
    if (product) await save(product);
    else await create();
  }

  function reject(error: Failure, title: string) {
    const found = error.code === "validation_failed" ? serverErrors(error.details) : {};
    if (hasErrors(found)) setServer(found);
    else setProblem({ title, error, after: "Your details are kept." });
  }

  async function create() {
    const result = await creating.run({ slug: organization.slug, kind: draft.kind, ...productFields(draft, currency) });
    if (!result.ok) {
      reject(result.error, "The product was not created");
      return;
    }
    draftSaved();
    const item = result.data;
    const where = item.published ? "On sale" : "On sale at the desk";
    const only = draft.variants.length === 1 ? priceSpec(draft.variants[0]!.amount, draft.variants[0]!.days, currency) : null;
    finish(item, {
      tone: "success",
      title: `${item.name} created`,
      body: only ? `${where} at ${formatMoney(only.amount_minor, currency)}` : `${where} with ${draft.variants.length} variants`,
    });
  }

  async function save(item: Product) {
    const fields = productFields(draft, currency);
    const startFields = productFields(start, currency);
    const variants = changedVariants(draft, start, currency);
    const productChanged = fields.name !== startFields.name || fields.description !== startFields.description || fields.published !== startFields.published;
    if (productChanged || variants.length) {
      const result = await editing.run({
        slug: organization.slug,
        id: item.id,
        name: fields.name,
        description: fields.description,
        published: fields.published,
        ...(variants.length ? { variants } : {}),
      });
      if (!result.ok) {
        reject(result.error, "The changes were not saved");
        return;
      }
    }
    finish(item, { tone: "success", title: "Product saved" });
  }

  function add() {
    const next = addVariant(draft);
    setDraft(next);
    setShown(next.variants.at(-1)!.key);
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
            <FieldBox id="product-visibility" label="Public site">
              <span className="program-select">
                <Icon name={draft.published ? "site" : "visibility"} className="program-select__icon" {...icon} />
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

        <VariantsFields
          draft={draft}
          programs={programs}
          errors={errors}
          shown={shown}
          onShow={setShown}
          onChange={setVariant}
          onBenefit={setBenefit}
          onAdd={add}
          onRemove={(key) => set("variants", draft.variants.filter((item) => item.key !== key))}
          onAddBenefit={(key) =>
            setDraft((value) => ({
              ...value,
              variants: value.variants.map((item) => (item.key === key ? { ...item, benefits: [...item.benefits, benefitDraft(value.nextKey)] } : item)),
              nextKey: value.nextKey + 1,
            }))
          }
        />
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

function VariantsFields({
  draft,
  programs,
  errors,
  shown,
  onShow,
  onChange,
  onBenefit,
  onAdd,
  onRemove,
  onAddBenefit,
}: {
  draft: ProductDraft;
  programs: Schemas["ProgramListItem"][];
  errors: DraftErrors;
  shown: number | null;
  onShow: (key: number | null) => void;
  onChange: (key: number, change: Partial<VariantDraft>) => void;
  onBenefit: (key: number, change: Partial<BenefitDraft>) => void;
  onAdd: () => void;
  onRemove: (key: number) => void;
  onAddBenefit: (key: number) => void;
}) {
  const currency = useOrganization().currency;
  const lengthLabel = draft.kind === "pass" ? "Valid for" : "Length";
  const single = draft.variants.length === 1;
  const problems = [errors.variants, errors.benefits].filter(Boolean).join(" ");
  return (
    <Section
      id="product-variants"
      title="Variants"
      action={
        draft.variants.length < MAX_VARIANTS ? (
          <Button id="product-add-variant" type="button" variant="secondary" size="compact" onClick={onAdd}>
            <Icon name="plus" {...icon} />
            Add variant
          </Button>
        ) : null
      }
    >
      {problems ? (
        <p className="program-field__error product-rows__error" role="alert">
          {problems}
        </p>
      ) : null}
      <div className="product-rows product-rows--variants">
        <div className="product-rows__head" aria-hidden="true">
          <span />
          <span>Name</span>
          <span>{lengthLabel}</span>
          <span>Price</span>
          <span />
        </div>
        {draft.variants.map((variant, index) => {
          const found = { ...errors.variant?.[variant.key], ...errors.price?.[variant.key] };
          const id = (field: string) => `variant-${field}-${variant.key}`;
          const title = variantTitle(variant, index);
          const open = single || shown === variant.key;
          return (
            <Fragment key={variant.key}>
              <div className="product-rows__row" role="group" aria-label={title} data-open={open || undefined}>
                {single ? (
                  <span />
                ) : (
                  <button
                    type="button"
                    className="program-form__add product-rows__toggle"
                    aria-expanded={open}
                    aria-controls={open ? id("benefits") : undefined}
                    aria-label={`Benefits of ${title}`}
                    onClick={() => onShow(open ? null : variant.key)}
                  >
                    <Icon name={open ? "chevronDown" : "chevronRight"} {...icon} />
                  </button>
                )}
                <RowField id={id("name")} label="Name" error={found.name}>
                  <Input
                    id={id("name")}
                    className="program-input"
                    autoComplete="off"
                    maxLength={200}
                    placeholder={single ? daysLabel(variant.days) : undefined}
                    value={variant.name}
                    onChange={(event) => onChange(variant.key, { name: event.target.value })}
                    aria-invalid={found.name ? true : undefined}
                    aria-describedby={found.name ? `${id("name")}-error` : undefined}
                  />
                </RowField>
                <RowField id={id("days")} label={lengthLabel} error={found.days}>
                  <DaysInput id={id("days")} value={variant.days} invalid={Boolean(found.days)} onChange={(days) => onChange(variant.key, { days })} />
                </RowField>
                <RowField id={id("amount")} label="Price" error={found.amount}>
                  <MoneyInput
                    id={id("amount")}
                    currency={currency}
                    value={variant.amount}
                    invalid={Boolean(found.amount)}
                    onChange={(event) => onChange(variant.key, { amount: event.target.value })}
                    aria-describedby={found.amount ? `${id("amount")}-error` : undefined}
                  />
                </RowField>
                {variant.id ? (
                  <span />
                ) : (
                  <button
                    type="button"
                    className="program-form__add product-rows__remove"
                    aria-label={`Remove ${title}`}
                    disabled={single}
                    onClick={() => onRemove(variant.key)}
                  >
                    <Icon name="close" {...icon} />
                  </button>
                )}
              </div>
              {open ? (
                <VariantBenefits
                  id={id("benefits")}
                  title={title}
                  kind={draft.kind}
                  variant={variant}
                  programs={programs}
                  errors={errors}
                  onChange={onBenefit}
                  onAdd={() => onAddBenefit(variant.key)}
                  onSet={(benefits) => onChange(variant.key, { benefits })}
                />
              ) : null}
            </Fragment>
          );
        })}
      </div>
    </Section>
  );
}

function daysLabel(days: string): string {
  const value = Number(days.trim());
  return Number.isInteger(value) && value > 0 ? priceLabel(value) : "";
}

function DaysInput({ id, value, invalid, onChange }: { id: string; value: string; invalid: boolean; onChange: (days: string) => void }) {
  return (
    <span className="program-input program-input--suffix" data-invalid={invalid || undefined}>
      <input
        id={id}
        className="program-input__bare"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error ${id}-unit` : `${id}-unit`}
      />
      <span id={`${id}-unit`} className="program-input__unit">
        days
      </span>
    </span>
  );
}

function VariantBenefits({
  id,
  title,
  kind,
  variant,
  programs,
  errors,
  onChange,
  onAdd,
  onSet,
}: {
  id: string;
  title: string;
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
    <div id={id} className="product-variant" role="group" aria-label={`Benefits of ${title}`}>
      <div className="product-variant__head">
        <h3 className="product-variant__title">Benefits</h3>
        {variant.benefits.length < MAX_BENEFITS ? (
          <Button id="product-add-benefit" type="button" variant="secondary" size="compact" onClick={onAdd}>
            <Icon name="plus" {...icon} />
            Add benefit
          </Button>
        ) : null}
      </div>
      <div className="product-rows product-rows--benefits">
        <div className="product-rows__head" aria-hidden="true">
          <span>Gives</span>
          <span>Name</span>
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
              <RowField id={id("kind")} label="Gives">
                <Select
                  id={id("kind")}
                  className="program-input"
                  value={benefit.kind}
                  options={BENEFIT_KIND_OPTIONS}
                  onValueChange={(next) => onChange(benefit.key, { kind: next as Schemas["BenefitKind"] })}
                />
              </RowField>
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
    </div>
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
