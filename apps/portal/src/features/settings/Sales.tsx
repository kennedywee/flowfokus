import { useState, type FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { useAction } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { updateOrganization } from "../../lib/staff.functions";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { LockLine, SettingsPage, SettingsRow, SettingsSection } from "./SettingsPage";
import { fieldMessage, saleNumberChanges, saleNumberPreview } from "./facts";

const sendOrganization = (input: Parameters<typeof updateOrganization>[0]["data"]) => updateOrganization({ data: input });

export function Sales() {
  const organization = useOrganization();
  const can = useCan();
  const editable = can("settings:manage");
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendOrganization);
  const saved = {
    prefix: organization.sale_number_prefix,
    suffix: organization.sale_number_suffix,
    next: String(organization.next_sale_number),
  };
  const [draft, setDraft] = useState(saved);
  const changes = saleNumberChanges(saved, draft);
  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const errors = {
    prefix: fieldMessage("Prefix", server?.sale_number_prefix),
    suffix: fieldMessage("Suffix", server?.sale_number_suffix),
    next: changes.invalidNext ? "Enter a whole number from 1." : fieldMessage("Next number", server?.next_sale_number),
  };

  function edit(field: keyof typeof draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    if (action.error) action.reset();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.pending || changes.invalidNext || !changes.dirty) return;
    const result = await action.run({ slug: organization.slug, ...changes.body });
    if (result.ok) {
      const next = result.data;
      setDraft({ prefix: next.sale_number_prefix, suffix: next.sale_number_suffix, next: String(next.next_sale_number) });
      toast.show({
        tone: "success",
        title: "Sale numbers saved",
        body: `The next sale is ${saleNumberPreview(next.sale_number_prefix, String(next.next_sale_number), next.sale_number_suffix)}.`,
      });
      void router.invalidate();
    }
  }

  if (!editable) {
    return (
      <SettingsPage title="Sales">
        <SettingsSection title="Sale numbers">
          <SettingsRow title="Next sale" description="New sales count up from here.">
            <span className="settings-row__value">{saleNumberPreview(saved.prefix, saved.next, saved.suffix)}</span>
          </SettingsRow>
        </SettingsSection>
        <LockLine>View only. Changing these needs a role that can change settings.</LockLine>
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="Sales">
      <form className="settings-form" onSubmit={(event) => void submit(event)} noValidate>
        <SettingsSection title="Sale numbers">
          <NumberingField
            id="sale-number-prefix"
            title="Prefix"
            description="Goes before the number, for example INV-."
            value={draft.prefix}
            error={errors.prefix}
            disabled={action.pending}
            onChange={(value) => edit("prefix", value)}
          />
          <NumberingField
            id="sale-number-suffix"
            title="Suffix"
            description="Goes after the number, for example -KL."
            value={draft.suffix}
            error={errors.suffix}
            disabled={action.pending}
            onChange={(value) => edit("suffix", value)}
          />
          <NumberingField
            id="sale-number-next"
            title="Next number"
            description="It can only go up."
            numeric
            value={draft.next}
            error={errors.next}
            disabled={action.pending}
            onChange={(value) => edit("next", value)}
          />
          <SettingsRow title="Next sale" description="Existing sales keep their numbers.">
            <span className="settings-row__value settings-row__value--strong">
              {saleNumberPreview(draft.prefix, draft.next, draft.suffix)}
            </span>
          </SettingsRow>
        </SettingsSection>
        {action.error && action.error.code !== "validation_failed" ? (
          <FormNotice title="Sale numbers were not saved" error={action.error} />
        ) : null}
        <div className="settings-form__actions">
          <SubmitButton compact pending={action.pending} pendingLabel="Saving…" disabled={!changes.dirty || changes.invalidNext}>
            Save
          </SubmitButton>
        </div>
      </form>
    </SettingsPage>
  );
}

function NumberingField({
  id,
  title,
  description,
  value,
  error,
  disabled,
  numeric = false,
  onChange,
}: {
  id: string;
  title: string;
  description: string;
  value: string;
  error: string | undefined;
  disabled: boolean;
  numeric?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <SettingsRow title={title} description={description} htmlFor={id}>
      <div className="settings-control-stack">
        <Input
          id={id}
          className="settings-input settings-input--short"
          value={value}
          maxLength={numeric ? 9 : 12}
          inputMode={numeric ? "numeric" : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-description${error ? ` ${id}-error` : ""}`}
          onChange={(event) => onChange(event.target.value)}
        />
        {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      </div>
    </SettingsRow>
  );
}
