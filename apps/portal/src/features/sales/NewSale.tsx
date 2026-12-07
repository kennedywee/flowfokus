import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { Combobox } from "../../components/Combobox";
import { PageActions } from "../../components/PageActions";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/Toast";
import { Empty, FailureNotice, Kbd, Notice, describedBy, initials } from "../../components/ui";
import { PAYMENT_METHOD_LABEL, PRODUCT_KIND_LABEL, formatMoney, minorToInput } from "../../lib/format";
import { useAction, useIdempotencyKey } from "../../lib/hooks";
import { createIdempotencyKey } from "../../lib/idempotency";
import { useCan, useDeskLocation, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { useWide } from "../../lib/use-wide";
import { createSale, recordPayment } from "../../lib/staff.functions";
import { Section } from "../members/Section";
import { DetailHero, DetailLayout, HeroTile, PanelGroup } from "@/components/parts/DetailLayout";
import { CellStack, ListTable, ListTableBody, ListTableCell, ListTableLoading, ListTableRow, type ListColumn } from "@/components/parts/ListTable";
import { Tile } from "@/components/parts/marks";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  MAX_QUANTITY,
  checkNewSale,
  clampQuantity,
  createdText,
  discardText,
  draftBalance,
  draftTotal,
  paymentsWithin,
  filterOptions,
  optionFacts,
  optionTitle,
  saleOptions,
  stackable,
  unaddableReason,
  type DraftLine,
  type DraftPayment,
  type NewSaleErrors,
  type SaleKind,
  type SaleOption,
} from "./saleDraft";
import { KIND_ICON, PaymentFields, SaleDialog, checkPaymentAmount } from "./SaleDialogs";
import { onlySettingsChanged } from "../settings/sections";
import { saleName } from "./facts";

const sendSale = (input: Parameters<typeof createSale>[0]["data"]) => createSale({ data: input });
const sendPayment = (input: Parameters<typeof recordPayment>[0]["data"]) => recordPayment({ data: input });

const markIcon = { "aria-hidden": true, focusable: false } as const;
const FORM_ID = "new-sale";

function focusField(id: string) {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: "center" });
  field?.focus();
}

export interface NewSaleData {
  members: Result<Schemas["Member"][]>;
  products: Result<Schemas["StaffProduct"][]>;
}

export function NewSale({ data, memberId, priceId }: { data: NewSaleData; memberId?: string; priceId?: string }) {
  const can = useCan();
  if (!can("purchases:create")) {
    return (
      <NewSaleLayout>
        <Notice tone="warning" title="You cannot sell">
          <p>Selling needs the purchases:create permission. Ask an owner to change your role.</p>
        </Notice>
      </NewSaleLayout>
    );
  }
  if (!data.members.ok || !data.products.ok) {
    return (
      <NewSaleLayout>
        {!data.members.ok ? <FailureNotice error={data.members.error} title="Members did not load" /> : null}
        {!data.products.ok ? <FailureNotice error={data.products.error} title="Products did not load" /> : null}
      </NewSaleLayout>
    );
  }
  return <NewSaleForm members={data.members.data} options={saleOptions(data.products.data)} initialMemberId={memberId} initialPriceId={priceId} />;
}

function NewSaleLayout({ panel, actions, children }: { panel?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const wide = useWide();
  return (
    <DetailLayout record="sale" className="new-sale" panel={wide ? panel : undefined}>
      <DetailHero tile={<HeroTile icon="sales" />} title="New sale" />
      {!wide && panel ? (
        <aside className="detail__panel" aria-label="Details">
          {panel}
        </aside>
      ) : null}
      {children}
      {actions ? <PageActions>{actions}</PageActions> : null}
    </DetailLayout>
  );
}

function NewSaleForm({
  members,
  options,
  initialMemberId,
  initialPriceId,
}: {
  members: Schemas["Member"][];
  options: SaleOption[];
  initialMemberId?: string;
  initialPriceId?: string;
}) {
  const organization = useOrganization();
  const can = useCan();
  const navigate = useNavigate();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);
  const [saleKey, renewSaleKey] = useIdempotencyKey();
  const creating = useAction(sendSale);
  const paying = useAction(sendPayment);
  const pending = creating.pending || paying.pending;

  const preselected = members.some((member) => member.id === initialMemberId) ? initialMemberId! : "";
  const [memberId, setMemberId] = useState(preselected);
  const preselectedOption = options.find((item) => item.price.id === initialPriceId);
  const [lines, setLines] = useState<DraftLine[]>(() => (preselectedOption ? [{ option: preselectedOption, quantity: 1 }] : []));
  const [payments, setPayments] = useState<DraftPayment[]>([]);
  const deskLocationId = useDeskLocation()?.id ?? "";
  const [locationId, setLocationId] = useState(deskLocationId);
  const [prevDesk, setPrevDesk] = useState(deskLocationId);
  if (prevDesk !== deskLocationId) {
    setPrevDesk(deskLocationId);
    setLocationId(deskLocationId);
  }
  const [local, setLocal] = useState<NewSaleErrors>({});
  const [dialog, setDialog] = useState<"product" | "payment" | null>(null);
  const focusMemberField = () => {
    requestAnimationFrame(() => document.getElementById("sale-member")?.focus());
  };

  const member = members.find((item) => item.id === memberId);
  const canPay = can("payments:create");

  const untouchedLines = preselectedOption
    ? lines.length === 1 && lines[0]?.option === preselectedOption && lines[0]?.quantity === 1
    : lines.length === 0;
  const dirty = Boolean(!untouchedLines || payments.length || memberId !== preselected);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !saved.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !saved.current,
    withResolver: true,
  });

  useShortcut("Enter", () => form.current?.requestSubmit(), {
    mod: true,
    enabled: !pending && dialog === null && blocker.status !== "blocked",
  });

  const error = creating.error;
  const server = error?.code === "validation_failed" ? error.details : undefined;
  const memberError = local.member ?? server?.member_id?.join(" ");
  const productError =
    local.product ??
    server?.lines?.join(" ") ??
    server?.price_id?.join(" ") ??
    (error?.code === "price_unavailable" ? error.message : undefined);
  const locationError = local.location ?? server?.location_id?.join(" ");
  const fieldError = Boolean(memberError || productError || locationError);

  function edited() {
    if (creating.error) {
      renewSaleKey();
      creating.reset();
    }
  }

  function changeLines(next: DraftLine[]) {
    setLines(next);
    setPayments(paymentsWithin(payments, draftTotal(next)));
    setLocal((current) => ({ ...current, product: undefined }));
    edited();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const errors = checkNewSale({ memberId, lineCount: lines.length, locationId });
    setLocal(errors);
    if (errors.member || errors.product || errors.location) {
      focusField(errors.member ? "sale-member" : errors.product ? "sale-add-product" : "sale-location");
      return;
    }

    const created = await creating.run({
      slug: organization.slug,
      idempotencyKey: saleKey,
      member_id: memberId,
      lines: lines.map((line) => ({ price_id: line.option.price.id, quantity: line.quantity })),
      location_id: locationId,
    });
    if (!created.ok) {
      if (created.error.code === "validation_failed" || created.error.code === "price_unavailable") {
        focusField(created.error.details?.member_id ? "sale-member" : "sale-add-product");
      }
      return;
    }

    saved.current = true;
    let sale = created.data;
    for (const [index, payment] of payments.entries()) {
      const paid = await paying.run({
        slug: organization.slug,
        idempotencyKey: payment.key,
        saleId: sale.id,
        amount_minor: payment.amount_minor,
        method: payment.method,
        reference: payment.reference.trim() || null,
      });
      if (!paid.ok) {
        const missed = payments.length - index;
        toast.show({
          tone: "error",
          title: missed > 1 ? `Sale created, ${missed} payments not recorded` : "Sale created, payment not recorded",
          body: `${paid.error.message} Record ${missed > 1 ? "them" : "it"} on the sale.`,
        });
        break;
      }
      sale = paid.data;
    }
    toast.show({
      tone: "success",
      title: "Sale created",
      body: createdText({
        productName: saleName(sale),
        memberName: sale.member.name,
        balance_minor: sale.balance_minor,
        currency: sale.currency,
      }),
    });
    void navigate({ to: "/$org/sales/$saleId", params: { org: organization.slug, saleId: sale.id }, replace: true });
  }

  const total = draftTotal(lines);
  const currency = lines[0]?.option.price.currency ?? "";
  const balance = draftBalance(total, payments);

  const panel = (
    <>
      <MemberPanel
        members={members}
        member={member}
        error={memberError}
        pending={pending}
        onChoose={(value) => {
          focusMemberField();
          setMemberId(value);
          setLocal((current) => ({ ...current, member: undefined }));
          edited();
        }}
        onClear={() => {
          focusMemberField();
          setMemberId("");
          edited();
        }}
      />
      <div className="new-sale__group">
        <div className="panel-group__head">
          <label htmlFor="sale-location" className="panel-group__title">
            Location
          </label>
        </div>
        <div className="new-sale__select">
          <Icon name="location" {...markIcon} />
          <NativeSelect
            id="sale-location"
            className="new-sale__native"
            value={locationId}
            disabled={pending}
            onChange={(event) => {
              setLocationId(event.target.value);
              setLocal((current) => ({ ...current, location: undefined }));
              edited();
            }}
            aria-invalid={locationError ? true : undefined}
            aria-describedby={describedBy("sale-location", undefined, locationError)}
          >
            {organization.locations.map((location) => (
              <NativeSelectOption key={location.id} value={location.id}>
                {location.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <FieldError id="sale-location-error">{locationError}</FieldError>
      </div>
    </>
  );

  return (
    <NewSaleLayout
      panel={panel}
      actions={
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
              Creating…
            </>
          ) : (
            <>
              Create sale
              <Kbd>{modKey}↵</Kbd>
            </>
          )}
        </Button>
      }
    >
      <form id={FORM_ID} ref={form} className="new-sale__form" onSubmit={onSubmit} noValidate>
        {error && !fieldError ? <FailureNotice error={error} title="The sale was not created" /> : null}

        <Section
          id="products"
          title="Products"
          action={
            lines.length ? (
              <Button id="sale-add-product" type="button" variant="secondary" size="compact" disabled={pending} onClick={() => setDialog("product")}>
                <Icon name="plus" size={14} {...markIcon} />
                Add product
              </Button>
            ) : null
          }
        >
          {lines.length ? (
            <ListTable label="Products" density="two-line" className="list-table--bare new-sale__lines" columns={PRODUCT_COLUMNS}>
              <ListTableBody>
                {lines.map((line) => (
                  <ProductRow
                    key={line.option.price.id}
                    line={line}
                    options={options}
                    disabled={pending}
                    onQuantity={(quantity) =>
                      changeLines(lines.map((item) => (item.option === line.option ? { ...item, quantity } : item)))
                    }
                    onRemove={() => changeLines(lines.filter((item) => item.option !== line.option))}
                  />
                ))}
              </ListTableBody>
            </ListTable>
          ) : options.length === 0 ? (
            <Empty title="No membership or pass has a price to sell" icon="products">
              {can("products:update") ? (
                <Link to="/$org/products" params={{ org: organization.slug }} className="new-sale__link">
                  Open Products
                </Link>
              ) : null}
            </Empty>
          ) : (
            <Empty title="No product yet" icon="products">
              <Button
                id="sale-add-product"
                type="button"
                variant="secondary"
                size="compact"
                aria-describedby={productError ? "sale-add-product-error" : undefined}
                onClick={() => setDialog("product")}
              >
                <Icon name="plus" size={14} {...markIcon} />
                Add product
              </Button>
            </Empty>
          )}
          <FieldError id="sale-add-product-error" className="new-sale__error">
            {productError}
          </FieldError>
          {lines.length ? (
            <dl className="sale-sum">
              <div className="sale-sum__row">
                <dt>Total</dt>
                <dd>{formatMoney(total, currency)}</dd>
              </div>
            </dl>
          ) : null}
        </Section>

        <Section
          id="payment"
          title="Payment"
          action={
            payments.length && balance > 0 && canPay ? (
              <Button type="button" variant="secondary" size="compact" disabled={pending} onClick={() => setDialog("payment")}>
                <Icon name="plus" size={14} {...markIcon} />
                Record payment
              </Button>
            ) : null
          }
        >
          {!lines.length ? (
            <Empty title="No payment yet" icon="payments">
              <p>Add a product to record a payment.</p>
            </Empty>
          ) : payments.length ? (
            <ListTable label="Payment" density="two-line" className="list-table--bare new-sale__lines" columns={LINE_COLUMNS}>
              <ListTableBody>
                {payments.map((payment) => (
                  <PaymentRow
                    key={payment.key}
                    payment={payment}
                    currency={currency}
                    disabled={pending}
                    onRemove={() => setPayments(payments.filter((item) => item !== payment))}
                  />
                ))}
              </ListTableBody>
            </ListTable>
          ) : (
            <Empty title="No payment yet" icon="payments">
              {canPay ? (
                <Button type="button" variant="secondary" size="compact" disabled={pending} onClick={() => setDialog("payment")}>
                  <Icon name="plus" size={14} {...markIcon} />
                  Record payment
                </Button>
              ) : null}
            </Empty>
          )}
          {lines.length ? (
            <dl className="sale-sum" data-state={balance > 0 ? "due" : undefined}>
              <div className="sale-sum__row">
                <dt>Balance due</dt>
                <dd>{formatMoney(balance, currency)}</dd>
              </div>
            </dl>
          ) : null}
        </Section>
      </form>

      {dialog === "product" ? (
        <AddProductDialog
          options={options}
          lines={lines}
          onClose={() => setDialog(null)}
          onAdd={(next) => {
            changeLines([...lines, { option: next, quantity: 1 }]);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "payment" && lines.length ? (
        <DraftPaymentDialog
          total={balance}
          currency={currency}
          onClose={() => setDialog(null)}
          onAdd={(next) => {
            setPayments([...payments, next]);
            setDialog(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title="Discard this sale?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      >
        <p>{discardText(lines, payments, currency)}</p>
      </ConfirmDialog>
    </NewSaleLayout>
  );
}

const LINE_COLUMNS: ListColumn[] = [
  { id: "line", label: "Line" },
  { id: "amount", label: "Amount", width: "112px", align: "end" },
  { id: "remove", label: "Remove", width: "32px", align: "end", hideLabel: true },
];

function MemberPanel({
  members,
  member,
  error,
  pending,
  onChoose,
  onClear,
}: {
  members: Schemas["Member"][];
  member: Schemas["Member"] | undefined;
  error: string | undefined;
  pending: boolean;
  onChoose: (memberId: string) => void;
  onClear: () => void;
}) {
  const organization = useOrganization();
  if (member) {
    return (
      <div className="new-sale__group">
        <div className="panel-group__head">
          <h2 className="panel-group__title" id="sale-member-label">
            Member
          </h2>
          <button type="button" id="sale-member" className="new-sale__icon-button" disabled={pending} onClick={onClear}>
            <Icon name="close" {...markIcon} />
            <span className="visually-hidden">Change member: {member.name}</span>
          </button>
        </div>
        <div className="new-sale__member">
          <Tile size="small">{initials(member.name)}</Tile>
          <div className="new-sale__member-text">
            <span className="new-sale__member-name">{member.name}</span>
            <span className="new-sale__member-sub">{member.email}</span>
          </div>
        </div>
      </div>
    );
  }
  if (members.length === 0) {
    return (
      <PanelGroup title="Member">
        <p className="new-sale__hint">No members yet.</p>
        <Link to="/$org/members/new" params={{ org: organization.slug }} className="new-sale__link">
          New member
        </Link>
      </PanelGroup>
    );
  }
  return (
    <div className="new-sale__group">
      <Combobox
        id="sale-member"
        label="Member"
        placeholder="Search name or email"
        emptyText="No member matches. Check the spelling."
        options={members.map((item) => ({ value: item.id, label: item.name, detail: item.email }))}
        value={null}
        onChange={(value) => {
          if (value) onChoose(value);
        }}
        error={error}
        invalid={Boolean(error)}
        required
      />
    </div>
  );
}

const PRODUCT_COLUMNS: ListColumn[] = [
  { id: "line", label: "Product" },
  { id: "quantity", label: "Quantity", width: "72px", align: "end", hideLabel: true },
  { id: "amount", label: "Amount", width: "112px", align: "end" },
  { id: "remove", label: "Remove", width: "32px", align: "end", hideLabel: true },
];

function ProductRow({
  line,
  options,
  disabled,
  onQuantity,
  onRemove,
}: {
  line: DraftLine;
  options: SaleOption[];
  disabled: boolean;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
}) {
  const { option, quantity } = line;
  const name = optionTitle(option, options);
  const [typed, setTyped] = useState(String(quantity));
  return (
    <ListTableRow>
      <ListTableCell>
        <CellStack
          lead={
            <Tile square>
              <ProductIcon kind={option.kind} />
            </Tile>
          }
          title={name}
          sub={`${PRODUCT_KIND_LABEL[option.kind]} · ${optionFacts(option)}`}
        />
      </ListTableCell>
      <ListTableCell align="end">
        {stackable(option) ? (
          <Input
            type="number"
            inputMode="numeric"
            className="new-sale__quantity"
            aria-label={`Quantity of ${name}`}
            min={1}
            max={MAX_QUANTITY}
            step={1}
            value={typed}
            disabled={disabled}
            onChange={(event) => {
              setTyped(event.target.value);
              const next = clampQuantity(event.target.value);
              if (next !== null && String(next) === event.target.value) onQuantity(next);
            }}
            onBlur={() => {
              const next = clampQuantity(typed) ?? quantity;
              setTyped(String(next));
              onQuantity(next);
            }}
          />
        ) : null}
      </ListTableCell>
      <ListTableCell align="end" className="cell-figure">
        {formatMoney(option.price.amount_minor * quantity, option.price.currency)}
      </ListTableCell>
      <ListTableCell align="end">
        <RemoveButton label={`Remove ${option.product.name}`} disabled={disabled} onClick={onRemove} />
      </ListTableCell>
    </ListTableRow>
  );
}

function ProductIcon({ kind }: { kind: SaleKind }) {
  const iconName = KIND_ICON[kind];
  return <Icon name={iconName} {...markIcon} />;
}

function RemoveButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="new-sale__icon-button" disabled={disabled} onClick={onClick}>
      <Icon name="close" {...markIcon} />
      <span className="visually-hidden">{label}</span>
    </button>
  );
}

function PaymentRow({
  payment,
  currency,
  disabled,
  onRemove,
}: {
  payment: DraftPayment;
  currency: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const label = PAYMENT_METHOD_LABEL[payment.method];
  return (
    <ListTableRow>
      <ListTableCell>
        <CellStack title={label} sub={payment.reference.trim() ? `Ref. ${payment.reference.trim()}` : undefined} />
      </ListTableCell>
      <ListTableCell align="end" className="cell-figure">
        {formatMoney(payment.amount_minor, currency)}
      </ListTableCell>
      <ListTableCell align="end">
        <RemoveButton label={`Remove the ${label.toLowerCase()} payment`} disabled={disabled} onClick={onRemove} />
      </ListTableCell>
    </ListTableRow>
  );
}

const KIND_TABS: { value: SaleKind | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "membership", label: "Memberships" },
  { value: "pass", label: "Passes" },
];

function AddProductDialog({
  options,
  lines,
  onClose,
  onAdd,
}: {
  options: SaleOption[];
  lines: DraftLine[];
  onClose: () => void;
  onAdd: (option: SaleOption) => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SaleKind | "all">("all");
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState<string | undefined>();
  const shown = useMemo(() => filterOptions(options, query, kind), [options, query, kind]);
  const kinds = new Set(options.map((option) => option.kind));
  const groups = (["membership", "pass"] as const)
    .map((value) => ({ kind: value, items: shown.filter((option) => option.kind === value) }))
    .filter((group) => group.items.length > 0);

  return (
    <SaleDialog
      title="Add product"
      wide
      className="new-sale-dialog"
      pending={false}
      onClose={onClose}
      initialFocus={searchRef}
      onSubmit={() => {
        const option = options.find((item) => item.price.id === chosen);
        if (!option || unaddableReason(option, lines)) {
          setError("Choose a product.");
          return;
        }
        onAdd(option);
      }}
      submit={(kbd) => (
        <Button type="submit" size="compact" aria-keyshortcuts="Meta+Enter Control+Enter">
          Add product
          {kbd}
        </Button>
      )}
    >
      <div className="list-search new-sale__search">
        <Icon name="search" className="list-search__icon" aria-hidden="true" focusable="false" />
        <input
          ref={searchRef}
          className="list-search__input"
          type="search"
          placeholder="Search products"
          aria-label="Search products"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {kinds.size > 1 ? (
        <div className="new-sale__tabs" role="group" aria-label="Product type">
          {KIND_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              className="new-sale__tab"
              aria-pressed={kind === tab.value}
              onClick={() => setKind(tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}
      <fieldset className="new-sale__options" aria-describedby={error ? "sale-product-error" : undefined}>
        <legend className="visually-hidden">Product</legend>
        {groups.length === 0 ? <p className="sale-empty">No product matches. Clear the search.</p> : null}
        {groups.map((group) => (
          <div key={group.kind} className="new-sale__option-group">
            <p className="new-sale__option-kind" aria-hidden="true">
              {group.kind === "membership" ? "Memberships" : "Passes"}
            </p>
            {group.items.map((option) => {
              const blocked = unaddableReason(option, lines);
              return (
                <label key={option.price.id} className="new-sale__option" data-disabled={blocked ? true : undefined}>
                  <input
                    type="radio"
                    name="sale-product"
                    value={option.price.id}
                    checked={chosen === option.price.id}
                    disabled={Boolean(blocked)}
                    onChange={() => {
                      setChosen(option.price.id);
                      setError(undefined);
                    }}
                  />
                  <span className="new-sale__option-name">{optionTitle(option, options)}</span>
                  <span className="new-sale__option-facts">{blocked ?? optionFacts(option)}</span>
                  <span className="new-sale__option-amount">{formatMoney(option.price.amount_minor, option.price.currency)}</span>
                </label>
              );
            })}
          </div>
        ))}
      </fieldset>
      <FieldError id="sale-product-error">{error}</FieldError>
    </SaleDialog>
  );
}

function DraftPaymentDialog({
  total,
  currency,
  onClose,
  onAdd,
}: {
  total: number;
  currency: string;
  onClose: () => void;
  onAdd: (payment: DraftPayment) => void;
}) {
  const [method, setMethod] = useState<Schemas["ManualPaymentMethod"]>("cash");
  const [amount, setAmount] = useState(() => minorToInput(total, currency));
  const [reference, setReference] = useState("");
  const [amountError, setAmountError] = useState<string | undefined>();

  return (
    <SaleDialog
      title="Record payment"
      wide
      className="new-sale-dialog"
      pending={false}
      onClose={onClose}
      onSubmit={() => {
        const checked = checkPaymentAmount(amount, total, currency);
        if ("error" in checked) {
          setAmountError(checked.error);
          focusField("payment-amount");
          return;
        }
        onAdd({ key: createIdempotencyKey(), method, amount_minor: checked.minor, reference });
      }}
      submit={(kbd) => (
        <Button type="submit" size="compact" aria-keyshortcuts="Meta+Enter Control+Enter">
          Add payment
          {kbd}
        </Button>
      )}
    >
      <PaymentFields
        currency={currency}
        balance_minor={total}
        method={method}
        amount={amount}
        reference={reference}
        amountError={amountError}
        onMethod={setMethod}
        onAmount={(value) => {
          setAmount(value);
          setAmountError(undefined);
        }}
        onReference={setReference}
      />
      <p className="sale-dialog__note">It is saved when you create the sale.</p>
    </SaleDialog>
  );
}

export function NewSaleLoading() {
  return (
    <NewSaleLayout
      panel={
        <div role="status" aria-busy="true" aria-label="Loading member and location">
          <span className="skeleton-block new-sale__skeleton-field" />
        </div>
      }
    >
      <div role="status" aria-busy="true" aria-label="Loading new sale" className="sale-loading">
        <ListTable label="Products (loading)" density="two-line" className="list-table--bare" columns={LINE_COLUMNS}>
          <ListTableLoading rows={2} label="Loading products" />
        </ListTable>
      </div>
    </NewSaleLayout>
  );
}
