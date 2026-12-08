import { useState } from "react";
import { MoneyInput } from "@/components/ui/money-input";
import { useRouter } from "@tanstack/react-router";
import { useToast } from "../../components/Toast";
import { Field, SubmitButton, describedBy } from "../../components/ui";
import { formatDuration, formatMoney } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { createPrice } from "../../lib/staff.functions";
import { useRestoreFocus } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DialogFailure, SaleDialog } from "../sales/SaleDialogs";
import type { Schemas } from "@flowfokus/api";
import { checkPrice, priceSpec, type Product } from "./facts";

const sendPrice = (input: Parameters<typeof createPrice>[0]["data"]) => createPrice({ data: input });

export function AddPriceDialog({ product, variant, onClose }: { product: Product; variant?: Schemas["Variant"]; onClose: () => void }) {
  const restoreFocus = useRestoreFocus();
  const organization = useOrganization();
  const currency = organization.currency;
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendPrice);
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("30");
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<Partial<Record<"amount" | "days", string>>>({});

  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const amountError = errors.amount ?? server?.amount_minor?.join(", ");
  const daysError = errors.days ?? server?.duration_days?.join(", ");
  const otherError = action.error && !(server?.amount_minor || server?.duration_days) ? action.error : null;

  async function submit() {
    const found = checkPrice(amount, days, currency);
    setErrors(found);
    const spec = priceSpec(amount, days, currency);
    if (!spec || found.amount || found.days) return;
    const result = await action.run({
      slug: organization.slug,
      id: product.id,
      ...(variant ? { variant_id: variant.id } : {}),
      ...spec,
      label: name.trim() || spec.label,
    });
    if (result.ok) {
      toast.show({
        tone: "success",
        title: "Price added",
        body: `${formatMoney(spec.amount_minor, currency)} for ${formatDuration(spec.duration_days)}`,
      });
      void router.invalidate();
      onClose();
    }
  }

  return (
    <SaleDialog
      title={variant?.name ? `Add price to ${variant.name}` : "Add price"}
      wide
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={(kbd) => (
        <SubmitButton compact pending={action.pending} pendingLabel="Adding…" aria-keyshortcuts="Meta+Enter Control+Enter">
          Add price
          {kbd}
        </SubmitButton>
      )}
    >
      <Field id="price-amount" label="Price" error={amountError}>
        <MoneyInput
          id="price-amount"
          currency={currency}
          autoFocus
          value={amount}
          invalid={Boolean(amountError)}
          onChange={(event) => {
            setAmount(event.target.value);
            setErrors((current) => ({ ...current, amount: undefined }));
          }}
          aria-describedby={describedBy("price-amount", undefined, amountError)}
        />
      </Field>
      <Field id="price-days" label={product.kind === "pass" ? "Valid for" : "Length"} error={daysError}>
        <span className="program-input program-input--suffix" data-invalid={daysError ? true : undefined}>
          <input
            id="price-days"
            className="program-input__bare"
            inputMode="numeric"
            autoComplete="off"
            value={days}
            onChange={(event) => {
              setDays(event.target.value);
              setErrors((current) => ({ ...current, days: undefined }));
            }}
            aria-invalid={daysError ? true : undefined}
            aria-describedby={describedBy("price-days", undefined, daysError)}
          />
          <span className="program-input__unit">days from fulfillment</span>
        </span>
      </Field>
      <Field id="price-name" label="Name (optional)">
        <Input id="price-name" className="program-input" autoComplete="off" maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <DialogFailure title="The price was not added" error={otherError} next="Nothing was saved. Check the details and try again." />
      <span ref={restoreFocus} hidden />
    </SaleDialog>
  );
}
