import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { MoneyInput, MoneyInputAction, MoneyInputHint } from "@/components/ui/money-input";
import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Tile } from "@/components/parts/marks";
import { Icon, type IconName } from "@/components/ui/icon";
import { useToast } from "../../components/Toast";
import { Kbd, SubmitButton, describedBy } from "../../components/ui";
import {
  PAYMENT_METHOD_LABEL,
  PRODUCT_KIND_LABEL,
  failureMessage,
  formatBenefitUsage,
  formatDate,
  formatDateTime,
  formatDuration,
  formatMoney,
  formatWhen,
  minorToInput,
  parseAmountToMinor,
} from "../../lib/format";
import { useAction, useIdempotencyKey } from "../../lib/hooks";
import type { Failure } from "../../lib/result";
import { useLocationName, useOrganization } from "../../lib/organization";
import { useModKeyLabel } from "../../lib/shortcuts";
import { fulfillSale, recordPayment, recordRefund, revokeSale, voidSale } from "../../lib/staff.functions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { refundablePayments, saleName } from "./facts";

const sendPayment = (input: Parameters<typeof recordPayment>[0]["data"]) => recordPayment({ data: input });
const sendFulfill = (input: Parameters<typeof fulfillSale>[0]["data"]) => fulfillSale({ data: input });
const sendRefund = (input: Parameters<typeof recordRefund>[0]["data"]) => recordRefund({ data: input });
const sendVoid = (input: Parameters<typeof voidSale>[0]["data"]) => voidSale({ data: input });
const sendRevoke = (input: Parameters<typeof revokeSale>[0]["data"]) => revokeSale({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;

export const KIND_ICON: Record<Schemas["ProductKind"], IconName> = {
  membership: "membership",
  pass: "pass",
  ticket: "schedule",
};

export function SaleDialog({
  title,
  wide = false,
  className,
  pending,
  onClose,
  onSubmit,
  submit,
  initialFocus,
  children,
}: {
  title: string;
  wide?: boolean;
  className?: string;
  pending: boolean;
  onClose: () => void;
  onSubmit: () => void;
  submit: (shortcut: ReactNode) => ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const mod = useModKeyLabel();
  const form = useRef<HTMLFormElement>(null);
  const close = () => {
    if (!pending) onClose();
  };
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      form.current?.requestSubmit();
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className={`sale-dialog${wide ? " sale-dialog--wide" : ""}${className ? ` ${className}` : ""}`} initialFocus={initialFocus}>
        <form
          ref={form}
          noValidate
          onKeyDown={onKeyDown}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (!pending) onSubmit();
          }}
        >
          <div className="sale-dialog__head">
            <DialogTitle className="sale-dialog__title">{title}</DialogTitle>
            <button type="button" className="sale-dialog__close" onClick={close} disabled={pending}>
              <Icon name="close" {...icon} />
              <span className="visually-hidden">Close</span>
            </button>
          </div>
          <div className="sale-dialog__body">{children}</div>
          <div className="sale-dialog__foot">
            <Button type="button" variant="secondary" size="compact" onClick={close} disabled={pending}>
              Cancel
            </Button>
            {submit(<Kbd>{mod}↵</Kbd>)}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Row({ id, label, error, children, top = false }: { id?: string; label: string; error?: string; children: ReactNode; top?: boolean }) {
  return (
    <div className="sale-field" data-top={top || undefined}>
      {id ? (
        <label className="sale-field__label" htmlFor={id}>
          {label}
        </label>
      ) : (
        <span className="sale-field__label">{label}</span>
      )}
      <div className="sale-field__control">
        {children}
        {id ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      </div>
    </div>
  );
}

export function DialogFailure({ title, error, next }: { title: string; error: Failure | null; next?: string }) {
  if (!error) return null;
  return (
    <div className="sale-dialog__failure" role="alert">
      <p className="sale-dialog__failure-title">{title}</p>
      <p>
        {failureMessage(error)}
        {next ? ` ${next}` : ""}
      </p>
    </div>
  );
}

const METHODS: { value: Schemas["ManualPaymentMethod"]; icon: IconName }[] = [
  { value: "cash", icon: "cash" },
  { value: "bank_transfer", icon: "bank" },
];

export function RecordPaymentDialog({ sale, onClose }: { sale: Schemas["Sale"]; onClose: () => void }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [key, renewKey] = useIdempotencyKey();
  const action = useAction(sendPayment);
  const [amount, setAmount] = useState(() => minorToInput(sale.balance_minor, sale.currency));
  const [method, setMethod] = useState<Schemas["ManualPaymentMethod"]>("cash");
  const [reference, setReference] = useState("");
  const [localError, setLocalError] = useState<string | undefined>();

  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const amountError =
    localError ?? server?.amount_minor?.join(" ") ?? (action.error?.code === "overpayment" ? action.error.message : undefined);
  const otherError = action.error && action.error.code !== "overpayment" && !server?.amount_minor ? action.error : null;

  function edited() {
    if (action.error) {
      renewKey();
      action.reset();
    }
  }

  async function submit() {
    const checked = checkPaymentAmount(amount, sale.balance_minor, sale.currency);
    if ("error" in checked) {
      setLocalError(checked.error);
      return;
    }
    const typed = checked.minor;
    setLocalError(undefined);
    const result = await action.run({
      slug: organization.slug,
      idempotencyKey: key,
      saleId: sale.id,
      amount_minor: typed,
      method,
      reference: reference.trim() || null,
    });
    if (result.ok) {
      const done = result.data;
      renewKey();
      toast.show({
        tone: "success",
        title: "Payment recorded",
        body: `${formatMoney(typed, done.currency)} by ${PAYMENT_METHOD_LABEL[method].toLowerCase()}. ${
          done.balance_minor > 0 ? `${formatMoney(done.balance_minor, done.currency)} is still due.` : "Paid in full."
        }`,
      });
      void router.invalidate();
      onClose();
    }
  }

  return (
    <SaleDialog
      title="Record payment"
      wide
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={(kbd) => (
        <SubmitButton compact pending={action.pending} pendingLabel="Recording…" aria-keyshortcuts="Meta+Enter Control+Enter">
          Record payment
          {kbd}
        </SubmitButton>
      )}
    >
      <PaymentFields
        currency={sale.currency}
        balance_minor={sale.balance_minor}
        method={method}
        amount={amount}
        reference={reference}
        amountError={amountError}
        onMethod={(value) => {
          setMethod(value);
          edited();
        }}
        onAmount={(value) => {
          setAmount(value);
          setLocalError(undefined);
          edited();
        }}
        onReference={(value) => {
          setReference(value);
          edited();
        }}
      />
      <DialogFailure title="The payment was not recorded" error={otherError} next="Nothing was saved. Check the details and try again." />
    </SaleDialog>
  );
}

export function PaymentFields({
  currency,
  balance_minor,
  method,
  amount,
  reference,
  amountError,
  onMethod,
  onAmount,
  onReference,
}: {
  currency: string;
  balance_minor: number;
  method: Schemas["ManualPaymentMethod"];
  amount: string;
  reference: string;
  amountError?: string;
  onMethod: (method: Schemas["ManualPaymentMethod"]) => void;
  onAmount: (amount: string) => void;
  onReference: (reference: string) => void;
}) {
  const typed = parseAmountToMinor(amount, currency);
  return (
    <>
      <fieldset className="sale-methods">
        <legend className="sale-stack__label">Method</legend>
        <div className="sale-methods__options">
          {METHODS.map(({ value, icon: iconName }) => (
            <label key={value} className="sale-method">
              <input
                type="radio"
                name="method"
                value={value}
                className="visually-hidden"
                checked={method === value}
                onChange={() => onMethod(value)}
              />
              <span className="sale-method__radio" aria-hidden="true" />
              <Icon name={iconName} {...icon} />
              {PAYMENT_METHOD_LABEL[value]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="sale-stack__pair">
        <div className="sale-stack">
          <label className="sale-stack__label" htmlFor="payment-amount">
            Amount
          </label>
          <MoneyInput
            id="payment-amount"
            currency={currency}
            value={amount}
            invalid={Boolean(amountError)}
            aria-describedby={describedBy("payment-amount", undefined, amountError)}
            onChange={(event) => onAmount(event.target.value)}
            end={
              <MoneyInputAction aria-pressed={typed === balance_minor} onClick={() => onAmount(minorToInput(balance_minor, currency))}>
                Full
              </MoneyInputAction>
            }
          />
          <FieldError id="payment-amount-error">{amountError}</FieldError>
        </div>
        <div className="sale-stack">
          <label className="sale-stack__label" htmlFor="payment-reference">
            Reference <span className="sale-stack__optional">(optional)</span>
          </label>
          <Input
            id="payment-reference"
            className="sale-input"
            maxLength={200}
            autoComplete="off"
            value={reference}
            onChange={(event) => onReference(event.target.value)}
          />
        </div>
      </div>
    </>
  );
}

export function checkPaymentAmount(amount: string, balance_minor: number, currency: string): { minor: number } | { error: string } {
  const typed = parseAmountToMinor(amount, currency);
  if (typed === null || typed <= 0) return { error: "Enter an amount above zero, for example 50 or 50.00." };
  if (typed > balance_minor) return { error: `The amount is more than the balance of ${formatMoney(balance_minor, currency)}.` };
  return { minor: typed };
}

function fulfillmentConsequence(sale: Schemas["Sale"], timeZone: string): string {
  const kind = PRODUCT_KIND_LABEL[sale.line_item.terms.kind].toLowerCase();
  if (sale.occurrence) {
    const spots = sale.attendees.length > 1 ? `${sale.attendees.length} people get spots` : `${sale.attendees[0]?.name ?? sale.member.name} gets a spot`;
    return `${spots} in ${sale.occurrence.program_name} on ${formatDateTime(sale.occurrence.starts_at, timeZone)}. This books ${
      sale.attendees.length > 1 ? "every spot if they all fit" : "the spot if one is free"
    }.`;
  }
  return `${sale.member.name} gets ${sale.line_item.product_name} for ${formatDuration(sale.line_item.terms.duration_days)}. This creates the ${kind}'s access rights.`;
}

export function FulfillDialog({ sale, early, onClose }: { sale: Schemas["Sale"]; early: boolean; onClose: () => void }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendFulfill);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | undefined>();
  const pending = sale.line_items.filter((line) => !line.fulfillment);
  const choosing = pending.length > 1;
  const [chosen, setChosen] = useState(() => new Set(pending.map((line) => line.id)));
  const selected = pending.filter((line) => chosen.has(line.id));
  const kindLabel = selected.length === 1 && selected[0] ? PRODUCT_KIND_LABEL[selected[0].terms.kind] : "Items";

  function toggle(id: string, on: boolean) {
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function submit() {
    if (!selected.length) return;
    if (early && !reason.trim()) {
      setReasonError("Enter why the member gets access before paying in full.");
      reasonRef.current?.focus();
      return;
    }
    setReasonError(undefined);
    const result = await action.run({
      slug: organization.slug,
      saleId: sale.id,
      ...(sale.line_items.length > 1 ? { line_item_ids: selected.map((line) => line.id) } : {}),
      ...(early ? { early_reason: reason.trim() } : {}),
    });
    if (result.ok) {
      const period = result.data.line_items.find((line) => chosen.has(line.id) && line.fulfillment?.membership_period)?.fulfillment
        ?.membership_period;
      toast.show({
        tone: "success",
        title: `${kindLabel} fulfilled`,
        body: period
          ? `${sale.member.name} has access from ${formatDate(period.starts_at, organization.timezone)} until ${formatDate(period.ends_at, organization.timezone)}.`
          : sale.member.name,
      });
      void router.invalidate();
      onClose();
    }
  }

  return (
    <SaleDialog
      title={early ? "Fulfill before full payment" : "Fulfill"}
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      initialFocus={early ? reasonRef : undefined}
      submit={(kbd) => (
        <SubmitButton
          compact
          pending={action.pending}
          pendingLabel="Fulfilling…"
          disabled={!selected.length}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {early ? "Fulfill early" : "Fulfill"}
          {choosing && selected.length && selected.length < pending.length ? ` ${selected.length}` : ""}
          {kbd}
        </SubmitButton>
      )}
    >
      <div className="fulfill-items" data-choosing={choosing || undefined}>
        {pending.map((line) => (
          <FulfillItem key={line.id} line={line} checked={choosing ? chosen.has(line.id) : undefined} onCheckedChange={(on) => toggle(line.id, on)} />
        ))}
        {choosing ? (
          <div className="fulfill-items__total">
            <span>
              Fulfilling {selected.length} of {pending.length}
            </span>
            <span className="money">{formatMoney(selected.reduce((sum, line) => sum + line.total_minor, 0), sale.currency)}</span>
          </div>
        ) : null}
      </div>
      {early ? (
        <Row id="early-reason" label="Reason" error={reasonError} top>
          <Textarea
            ref={reasonRef}
            id="early-reason"
            className="sale-input"
            rows={2}
            maxLength={500}
            value={reason}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={describedBy("early-reason", undefined, reasonError)}
            onChange={(event) => setReason(event.target.value)}
          />
        </Row>
      ) : sale.line_items.length === 1 ? (
        <p className="sale-dialog__text">{fulfillmentConsequence(sale, organization.timezone)}</p>
      ) : null}
      <DialogFailure title="The sale was not fulfilled" error={action.error} next="Payments are kept. Try again." />
    </SaleDialog>
  );
}

function FulfillItem({
  line,
  checked,
  onCheckedChange,
}: {
  line: Schemas["SaleLineItem"];
  checked?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const locationName = useLocationName();
  const Item = checked === undefined ? "div" : "label";
  return (
    <Item className="fulfill-item" data-skipped={checked === false || undefined}>
      {checked === undefined ? null : <Checkbox checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} />}
      <Tile square>
        <Icon name={KIND_ICON[line.terms.kind]} {...icon} />
      </Tile>
      <span className="fulfill-item__name">
        {line.product_name}
        {line.quantity > 1 ? <span className="fulfill-item__qty">× {line.quantity}</span> : null}
      </span>
      <span className="fulfill-item__amount money">{formatMoney(line.total_minor, line.currency)}</span>
      <span className="fulfill-item__sub">
        {line.terms.benefits.map((benefit) => `${benefit.name}: ${formatBenefitUsage(benefit).toLowerCase()} at ${locationName(benefit.location_id)}`).join(" · ") ||
          `${PRODUCT_KIND_LABEL[line.terms.kind]} · ${formatDuration(line.terms.duration_days)}`}
      </span>
    </Item>
  );
}

export function RefundDialog({ sale, onClose }: { sale: Schemas["Sale"]; onClose: () => void }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendRefund);
  const [key, renewKey] = useIdempotencyKey();
  const payments = refundablePayments(sale);
  const [paymentId, setPaymentId] = useState(payments[0]?.id ?? "");
  const payment = payments.find((item) => item.id === paymentId) ?? payments[0];
  const left = payment ? payment.amount_minor - payment.refunded_minor : 0;
  const [amount, setAmount] = useState(() => minorToInput(left, sale.currency));
  const [reason, setReason] = useState("");
  const [local, setLocal] = useState<{ amount?: string; reason?: string }>({});
  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const amountError = local.amount ?? server?.amount_minor?.join(" ");
  const reasonError = local.reason ?? server?.reason?.join(" ");
  const label = (item: Schemas["Payment"]) =>
    `${PAYMENT_METHOD_LABEL[item.method]} · ${formatMoney(item.amount_minor - item.refunded_minor, item.currency)} · ${formatWhen(item.received_at, organization.timezone)}`;

  function edited() {
    if (action.error) {
      renewKey();
      action.reset();
    }
  }

  async function submit() {
    if (!payment) return;
    const minor = parseAmountToMinor(amount, sale.currency);
    const errors: typeof local = {};
    if (minor === null || minor < 1 || minor > left) errors.amount = `Enter an amount up to ${formatMoney(left, sale.currency)}.`;
    if (!reason.trim()) errors.reason = "Enter why the money goes back.";
    setLocal(errors);
    if (errors.amount || errors.reason || minor === null) return;
    const result = await action.run({
      slug: organization.slug,
      idempotencyKey: key,
      saleId: sale.id,
      payment_id: payment.id,
      amount_minor: minor,
      reason: reason.trim(),
    });
    if (result.ok) {
      renewKey();
      toast.show({
        tone: "success",
        title: "Refund recorded",
        body: `${formatMoney(minor, sale.currency)} back to ${sale.member.name}.${sale.fulfillment && !sale.fulfillment.revoked_at ? " Access is unchanged." : ""}`,
      });
      void router.invalidate();
      onClose();
    }
  }

  if (!payment) return null;
  return (
    <SaleDialog
      title="Refund"
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact variant="destructive" pending={action.pending} pendingLabel="Recording…">
          Refund
        </SubmitButton>
      )}
    >
      <Row id={payments.length > 1 ? "refund-payment" : undefined} label="Payment">
        {payments.length > 1 ? (
          <Select
            id="refund-payment"
            searchable
            searchLabel="Search payments"
            className="sale-input"
            value={paymentId}
            options={payments.map((item) => ({ value: item.id, label: label(item) }))}
            onValueChange={(id) => {
              const next = payments.find((item) => item.id === id);
              if (!next) return;
              setPaymentId(next.id);
              setAmount(minorToInput(next.amount_minor - next.refunded_minor, sale.currency));
              setLocal((errors) => ({ ...errors, amount: undefined }));
              edited();
            }}
          />
        ) : (
          <span className="sale-field__value">{label(payment)}</span>
        )}
      </Row>
      <Row id="refund-amount" label="Amount" error={amountError}>
        <MoneyInput
          id="refund-amount"
          currency={sale.currency}
          value={amount}
          invalid={Boolean(amountError)}
          aria-describedby={["refund-amount-limit", amountError ? "refund-amount-error" : null].filter(Boolean).join(" ")}
          onChange={(event) => {
            setAmount(event.target.value);
            setLocal((errors) => ({ ...errors, amount: undefined }));
            edited();
          }}
          end={<MoneyInputHint id="refund-amount-limit">Up to {formatMoney(left, sale.currency)}</MoneyInputHint>}
        />
      </Row>
      <Row id="refund-reason" label="Reason" error={reasonError} top>
        <Textarea
          id="refund-reason"
          className="sale-input"
          rows={2}
          maxLength={500}
          value={reason}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={describedBy("refund-reason", undefined, reasonError)}
          onChange={(event) => {
            setReason(event.target.value);
            setLocal((errors) => ({ ...errors, reason: undefined }));
            edited();
          }}
        />
      </Row>
      <p className="sale-dialog__note">
        Records money you give back. Flowfokus does not send it.
        {sale.fulfillment && !sale.fulfillment.revoked_at ? " Access stays; revoke it separately if needed." : ""}
      </p>
      <DialogFailure title="The refund was not recorded" error={action.error && !server ? action.error : null} />
    </SaleDialog>
  );
}

const REASON_COPY = {
  void: {
    title: "Void this sale?",
    body: "No money is kept on this sale. It stays in history as void, takes no payments, and cannot be fulfilled.",
    submit: "Void sale",
    pending: "Voiding…",
    done: "Sale voided",
  },
  revoke: {
    title: "Revoke access?",
    body: "The period and access rights from this sale end now. Payments, other periods, and past bookings stay.",
    submit: "Revoke access",
    pending: "Revoking…",
    done: "Access revoked",
  },
} as const;

export function ReasonDialog({ sale, kind, onClose }: { sale: Schemas["Sale"]; kind: "void" | "revoke"; onClose: () => void }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const voiding = useAction(sendVoid);
  const revoking = useAction(sendRevoke);
  const action = kind === "void" ? voiding : revoking;
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const copy = REASON_COPY[kind];

  async function submit() {
    if (!reason.trim()) {
      setError("Enter a reason. It stays on the record.");
      reasonRef.current?.focus();
      return;
    }
    setError(undefined);
    const input = { slug: organization.slug, saleId: sale.id, reason: reason.trim() };
    const result = kind === "void" ? await voiding.run(input) : await revoking.run(input);
    if (result.ok) {
      toast.show({ tone: "success", title: copy.done, body: `${saleName(sale)} · ${sale.member.name}` });
      void router.invalidate();
      onClose();
    }
  }

  return (
    <SaleDialog
      title={copy.title}
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      initialFocus={reasonRef}
      submit={() => (
        <SubmitButton compact variant="destructive" pending={action.pending} pendingLabel={copy.pending}>
          {copy.submit}
        </SubmitButton>
      )}
    >
      <p className="sale-dialog__text">{copy.body}</p>
      <Row id="correction-reason" label="Reason" error={error} top>
        <Textarea
          ref={reasonRef}
          id="correction-reason"
          className="sale-input"
          rows={2}
          maxLength={500}
          value={reason}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy("correction-reason", undefined, error)}
          onChange={(event) => setReason(event.target.value)}
        />
      </Row>
      <DialogFailure title={`${copy.submit} did not work`} error={action.error} />
    </SaleDialog>
  );
}
