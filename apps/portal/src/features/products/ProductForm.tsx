import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { MoneyInput } from "@/components/ui/money-input";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Plate } from "@/components/ui";
import { Card, CardContent } from "@/components/ui/card";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  BENEFIT_KIND_OPTIONS,
  MAX_BENEFITS,
  MAX_PRICES,
  benefitDraft,
  checkDraft,
  draftChanged,
  draftPriceSpec,
  hasErrors,
  priceDraft,
  priceLabel,
  productFields,
  startBenefits,
  startDraft,
  type BenefitDraft,
  type DraftErrors,
  type PriceDraft,
  type Product,
  type ProductDraft,
  type ProductKind,
  type Scope,
} from "./facts";
import { PRODUCT_ICON } from "./kinds";
import { onlySettingsChanged } from "../settings/sections";
import { VISIBILITY_OPTIONS } from "../programs/facts";

const sendNew = (input: Parameters<typeof createProduct>[0]["data"]) => createProduct({ data: input });
const sendEdit = (input: Parameters<typeof updateProduct>[0]["data"]) => updateProduct({ data: input });
const sendPrice = (input: Parameters<typeof createPrice>[0]["data"]) => createPrice({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;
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
  const errors: DraftErrors = {
    name: join(details.name),
    benefits: join([...(details.benefits ?? []), ...Object.entries(details).filter(([key]) => key.startsWith("benefits.")).flatMap(([, list]) => list)]),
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

  const [start] = useState<ProductDraft>(() => startDraft(product, currency));
  const [draft, setDraft] = useState<ProductDraft>(start);
  const [local, setLocal] = useState<DraftErrors>({});
  const [server, setServer] = useState<DraftErrors>({});
  const [problem, setProblem] = useState<Problem>(null);

  const set = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const setPrice = (key: number, change: Partial<PriceDraft>) =>
    setDraft((value) => ({ ...value, prices: value.prices.map((item) => (item.key === key ? { ...item, ...change } : item)) }));
  const setBenefit = (key: number, change: Partial<BenefitDraft>) =>
    setDraft((value) => ({ ...value, benefits: value.benefits.map((item) => (item.key === key ? { ...item, ...change } : item)) }));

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
    setDraft((value) => ({
      ...value,
      kind,
      benefits: plain(value.benefits) === plain(startBenefits(value.kind, 0)) ? startBenefits(kind, value.nextKey) : value.benefits,
      nextKey: value.nextKey + 1,
    }));
  }

  function finish(target: Product, toastInput: Parameters<typeof toast.show>[0]) {
    saved.current = true;
    toast.show(toastInput);
    void navigate({ to: "/$org/products/$productId", params: { org: organization.slug, productId: target.id }, replace: true });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = checkDraft(draft, currency, { price: !product });
    setLocal(found);
    setServer({});
    setProblem(null);
    if (hasErrors(found)) {
      const firstPrice = draft.prices.find((price) => found.price?.[price.key]);
      const firstBenefit = draft.benefits.find((benefit) => found.benefit?.[benefit.key]);
      const priceField = firstPrice && (found.price?.[firstPrice.key]?.amount ? "amount" : "days");
      const benefitField = firstBenefit && (["name", "usage", "programs"] as const).find((field) => found.benefit?.[firstBenefit.key]?.[field]);
      const id = found.name
        ? "product-name"
        : firstPrice
          ? `price-${priceField}-${firstPrice.key}`
          : firstBenefit
            ? `benefit-${benefitField === "programs" ? "scope" : benefitField}-${firstBenefit.key}`
            : "product-add-benefit";
      focusField(id);
      return;
    }
    if (product) await save(product);
    else await create();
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
    const specs = draft.prices.map((price) => draftPriceSpec(price, currency)!);
    let added = 0;
    let refused = false;
    for (const spec of specs) {
      const priced = await addingPrice.run({ slug: organization.slug, id: item.id, ...spec });
      if (priced.ok) added += 1;
      else refused ||= priced.error.code === "validation_failed";
    }
    if (added < specs.length) {
      finish(item, {
        tone: "error",
        title: added ? `${item.name} created. ${specs.length - added} of ${specs.length} prices were not added` : `${item.name} created. No price was added`,
        body: refused ? "A price was not accepted." : undefined,
      });
      return;
    }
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
    const fieldsChanged = JSON.stringify(fields) !== JSON.stringify(startFields);
    if (fieldsChanged) {
      const sameBenefits = JSON.stringify(fields.benefits) === JSON.stringify(startFields.benefits);
      const result = await editing.run({
        slug: organization.slug,
        id: item.id,
        name: fields.name,
        description: fields.description,
        published: fields.published,
        ...(sameBenefits ? {} : { benefits: fields.benefits }),
      });
      if (!result.ok) {
        if (result.error.code === "validation_failed") setServer(serverErrors(result.error.details));
        else setProblem({ title: "The changes were not saved", error: result.error, after: "Your details are kept." });
        return;
      }
    }

    finish(item, { tone: "success", title: "Product saved" });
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

        <div className="product-form__grid">
          <div className="product-form__column">
            <Card className="product-card">
              <CardContent className="product-card__fields">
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
                  <div className="program-field">
                    <span id="product-kind-label" className="program-field__label">
                      Type
                    </span>
                    <SegmentedControl
                      aria-labelledby="product-kind-label"
                      className="product-kind"
                      value={draft.kind}
                      onValueChange={(kind) => chooseKind(kind === "pass" ? "pass" : "membership")}
                    >
                      {(["membership", "pass"] as const).map((kind) => (
                        <SegmentedControlItem key={kind} value={kind} className="product-kind__item">
                          <Icon name={PRODUCT_ICON[kind]} size={14} {...icon} />
                          {kind === "membership" ? "Membership" : "Pass"}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>
                )}
              </CardContent>
            </Card>

            {product ? null : (
              <PricesFields
                draft={draft}
                errors={errors}
                onChange={setPrice}
                onAdd={() => setDraft((value) => ({ ...value, prices: [...value.prices, priceDraft(value.nextKey, value.prices.at(-1)?.days)], nextKey: value.nextKey + 1 }))}
                onSet={(prices) => set("prices", prices)}
              />
            )}

            <BenefitsFields
              draft={draft}
              programs={programs}
              errors={errors}
              onChange={setBenefit}
              onAdd={() => setDraft((value) => ({ ...value, benefits: [...value.benefits, benefitDraft(value.nextKey)], nextKey: value.nextKey + 1 }))}
              onSet={(benefits) => set("benefits", benefits)}
            />
          </div>

          <div className="product-form__column">
            <Plate title="Gym site" labelledBy="product-visibility-title">
              <span className="program-select">
                {draft.published ? <Icon name="gymSite" className="program-select__icon" {...icon} /> : <Icon name="visibility" className="program-select__icon" {...icon} />}
                <Select
                  id="product-visibility"
                  className="program-input program-select__control"
                  aria-labelledby="product-visibility-title"
                  value={draft.published ? "published" : "staff_only"}
                  options={VISIBILITY_OPTIONS}
                  onValueChange={(visibility) => set("published", visibility === "published")}
                />
              </span>
            </Plate>
            <Plate title="Note" labelledBy="product-note-title">
              <Textarea
                id="product-note"
                className="program-input"
                rows={4}
                maxLength={2000}
                aria-labelledby="product-note-title"
                value={draft.description}
                onChange={(event) => set("description", event.target.value)}
              />
            </Plate>
          </div>
        </div>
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

function PricesFields({
  draft,
  errors,
  onChange,
  onAdd,
  onSet,
}: {
  draft: ProductDraft;
  errors: DraftErrors;
  onChange: (key: number, change: Partial<PriceDraft>) => void;
  onAdd: () => void;
  onSet: (prices: PriceDraft[]) => void;
}) {
  const currency = useOrganization().currency;
  const lengthLabel = draft.kind === "pass" ? "Valid for" : "Length";
  const first = draft.prices[0]!;
  const table = draft.prices.length > 1 || first.name.trim() !== "";
  const add =
    draft.prices.length < MAX_PRICES ? (
      <Button id="product-add-price" type="button" variant="secondary" size="compact" onClick={onAdd}>
        <Icon name="plus" {...icon} />
        Add price
      </Button>
    ) : null;

  if (!table) {
    const found = errors.price?.[first.key] ?? {};
    return (
      <Plate title="Price" labelledBy="product-price-title" action={add}>
        <div className="product-form__row">
          <FieldBox id={`price-amount-${first.key}`} label="Price" error={found.amount}>
            <MoneyInput
              id={`price-amount-${first.key}`}
              currency={currency}
              value={first.amount}
              invalid={Boolean(found.amount)}
              onChange={(event) => onChange(first.key, { amount: event.target.value })}
              aria-describedby={found.amount ? `price-amount-${first.key}-error` : undefined}
            />
          </FieldBox>
          <FieldBox id={`price-days-${first.key}`} label={lengthLabel} error={found.days}>
            <DaysInput price={first} invalid={Boolean(found.days)} onChange={onChange} />
          </FieldBox>
        </div>
      </Plate>
    );
  }

  return (
    <Plate title="Prices" labelledBy="product-price-title" action={add} flush>
      <div className="product-rows">
        <div className="product-rows__head" aria-hidden="true">
          <span>Name</span>
          <span>{lengthLabel}</span>
          <span>Price</span>
          <span />
        </div>
        {draft.prices.map((price, index) => {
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
                onClick={() => onSet(draft.prices.length === 1 ? [{ ...price, name: "" }] : draft.prices.filter((item) => item.key !== price.key))}
              >
                <Icon name="close" {...icon} />
              </button>
            </div>
          );
        })}
      </div>
    </Plate>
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
  draft,
  programs,
  errors,
  onChange,
  onAdd,
  onSet,
}: {
  draft: ProductDraft;
  programs: Schemas["ProgramListItem"][];
  errors: DraftErrors;
  onChange: (key: number, change: Partial<BenefitDraft>) => void;
  onAdd: () => void;
  onSet: (benefits: BenefitDraft[]) => void;
}) {
  const organization = useOrganization();
  const locations = [{ value: "", label: "All locations" }, ...organization.locations.map((location) => ({ value: location.id, label: location.name }))];
  return (
    <Plate
      title="Benefits"
      labelledBy="product-benefits-title"
      flush
      action={
        draft.benefits.length < MAX_BENEFITS ? (
          <Button id="product-add-benefit" type="button" variant="secondary" size="compact" onClick={onAdd}>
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
          <span>Limit</span>
          <span>Location</span>
          <span />
        </div>
        {draft.benefits.map((benefit, index) => {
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
              <RowField id={id("usage")} label={program ? "Bookings" : "Visits per period"} error={found.usage}>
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
              <button
                type="button"
                className="program-form__add product-rows__remove"
                aria-label={`Remove benefit ${index + 1}`}
                disabled={draft.benefits.length === 1}
                onClick={() => onSet(draft.benefits.filter((item) => item.key !== benefit.key))}
              >
                <Icon name="close" {...icon} />
              </button>
              {program ? (
                <div className="product-rows__more">
                  <FieldBox id={id("scope")} label="Programs" error={found.programs}>
                    <Select
                      id={id("scope")}
                      className="program-input"
                      value={benefit.scope}
                      options={[
                        { value: "all", label: "Every program" },
                        ...PROGRAM_KINDS.map((value) => ({ value, label: `All ${PROGRAM_KIND_PLURAL[value]}` })),
                        { value: "selected", label: "Selected programs", disabled: !programs.length && benefit.scope !== "selected" },
                      ]}
                      onValueChange={(scope) => onChange(benefit.key, { scope: scope as Scope })}
                      aria-invalid={found.programs ? true : undefined}
                      aria-describedby={found.programs ? `${id("scope")}-error` : undefined}
                    />
                  </FieldBox>
                  {benefit.scope === "selected" ? (
                    programs.length ? (
                      <fieldset className="product-benefit-fields__programs">
                        <legend className="visually-hidden">Programs benefit {index + 1} books</legend>
                        {programs.map((item) => {
                          const checked = benefit.programIds.includes(item.id);
                          return (
                            <label key={item.id} className="product-benefit-fields__program">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(value) =>
                                  onChange(benefit.key, {
                                    programIds: value === true ? [...benefit.programIds, item.id] : benefit.programIds.filter((programId) => programId !== item.id),
                                  })
                                }
                              />
                              {item.name}
                            </label>
                          );
                        })}
                      </fieldset>
                    ) : (
                      <p className="product-form__muted">
                        {benefit.programIds.length} {benefit.programIds.length === 1 ? "program" : "programs"} chosen.
                      </p>
                    )
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </Plate>
  );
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
