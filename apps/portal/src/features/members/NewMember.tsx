import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { FailureNotice, Field, Kbd, Notice, describedBy } from "../../components/ui";
import { formProblems, toFormValues, type FormDraft } from "@flowfokus/api";
import { useAction, useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { createMember, listForms } from "../../lib/staff.functions";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { checkNewMember, fieldMessage, type NewMemberErrors } from "./list";
import { Section } from "./Section";
import { FormFields } from "../forms/FormFields";
import { onlySettingsChanged } from "../settings/sections";

const sendMember = (input: Parameters<typeof createMember>[0]["data"]) => createMember({ data: input });
const FORM_ID = "new-member";

function focusField(id: string) {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: "center" });
  field?.focus();
}

export function NewMember() {
  const can = useCan();
  if (!can("members:create")) {
    return (
      <NewMemberLayout>
        <NewMemberHead />
        <Notice tone="warning" title="You cannot add members" />
      </NewMemberLayout>
    );
  }
  return <NewMemberForm />;
}

function NewMemberLayout({ children }: { children: ReactNode }) {
  return (
    <DetailLayout record="member" className="new-member">
      {children}
    </DetailLayout>
  );
}

function NewMemberHead({ children }: { children?: ReactNode }) {
  return (
    <>
      <DetailHero tile={<HeroTile icon="profile" />} title="New member" />
      {children ? <PageActions>{children}</PageActions> : null}
    </>
  );
}

function NewMemberForm() {
  const organization = useOrganization();
  const navigate = useNavigate();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const action = useAction(sendMember);
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [drafts, setDrafts] = useState<Record<string, FormDraft>>({});
  const [answerProblems, setAnswerProblems] = useState<Record<string, string>>({});
  const hasForms = organization.features.includes("forms");
  const loadForms = useCallback(() => listForms({ data: { slug: organization.slug } }), [organization.slug]);
  const { data: loadedForms, reload: reloadForms, loaderRef } = useLoaded(loadForms);
  const forms = loadedForms?.ok ? loadedForms.data.filter((item) => item.on_new_member) : [];
  const [local, setLocal] = useState<NewMemberErrors>({});

  const dirty = name.trim() !== "" || email.trim() !== "" || Object.keys(drafts).length > 0;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !saved.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !saved.current,
    withResolver: true,
  });

  useShortcut("Enter", () => form.current?.requestSubmit(), {
    mod: true,
    enabled: !action.pending && blocker.status !== "blocked",
  });

  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const nameError = local.name ?? fieldMessage("Name", server?.name);
  const emailError = local.email ?? fieldMessage("Email", server?.email);
  const fieldErrors = [
    nameError ? { id: "member-name", label: "Full name" } : null,
    emailError ? { id: "member-email", label: "Email" } : null,
  ].filter((item) => item !== null);

  function showAnswerProblems(problems: Record<string, string>): boolean {
    setAnswerProblems(problems);
    const first = forms.flatMap((item) => item.fields).find((field) => problems[field.id]);
    if (first) focusField(`answer-${first.id}`);
    return Object.keys(problems).length > 0;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.pending) return;
    const errors = checkNewMember(name, email);
    setLocal(errors);
    if (errors.name || errors.email) {
      focusField(errors.name ? "member-name" : "member-email");
      return;
    }

    const read = forms.map((item) => ({ item, ...toFormValues(item.fields, drafts[item.version] ?? {}) }));
    const problems = Object.fromEntries(read.flatMap((entry) => Object.entries(entry.problems)));
    if (showAnswerProblems(problems)) return;

    const result = await action.run({
      slug: organization.slug,
      name: name.trim(),
      email: email.trim(),
      ...(forms.length ? { answers: read.map(({ item, values }) => ({ form_id: item.id, version: item.version, values })) } : {}),
    });
    if (result.ok) {
      saved.current = true;
      toast.show({ tone: "success", title: "Member created", body: result.data.name });
      void navigate({
        to: "/$org/members/$memberId",
        params: { org: organization.slug, memberId: result.data.id },
        replace: true,
      });
    } else if (result.error.code === "validation_failed") {
      focusField(result.error.details?.name ? "member-name" : "member-email");
    } else if (result.error.code === "answers_invalid") {
      await reloadForms();
      showAnswerProblems(formProblems(result.error.details));
    }
  }

  return (
    <NewMemberLayout>
      <NewMemberHead>
        <Button
          type="submit"
          form={FORM_ID}
          size="compact"
          disabled={action.pending}
          aria-busy={action.pending || undefined}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {action.pending ? (
            <>
              <span className="spinner" aria-hidden="true" />
              Creating…
            </>
          ) : (
            <>
              Create member
              <Kbd>{modKey}↵</Kbd>
            </>
          )}
        </Button>
      </NewMemberHead>

      <form id={FORM_ID} ref={form} className="new-member__form" onSubmit={onSubmit} noValidate>
        {fieldErrors.length ? (
          <Notice tone="error" title="The member was not created" live>
            <p>Fix {fieldErrors.length === 1 ? "this field" : "these fields"}, then select Create member.</p>
            <ul className="new-member__errors">
              {fieldErrors.map((item) => (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      focusField(item.id);
                    }}
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {action.error && !fieldErrors.length ? (
          <FailureNotice error={action.error} title="The member was not created" />
        ) : null}

        <Section id="profile" title="Profile">
          <div className="new-member__fields">
            <Field id="member-name" label="Full name" error={nameError}>
              <Input
                id="member-name"
                className="input--compact"
                autoFocus
                name="name"
                autoComplete="off"
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={describedBy("member-name", undefined, nameError)}
              />
            </Field>
            <Field id="member-email" label="Email" error={emailError}>
              <Input
                id="member-email"
                className="input--compact"
                name="email"
                type="email"
                autoComplete="off"
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={describedBy("member-email", undefined, emailError)}
              />
            </Field>
          </div>
        </Section>
        {hasForms ? <div ref={loaderRef} hidden /> : null}
        {forms.map((item) => (
          <Section key={item.version} id={`form-${item.id}`} title={item.name}>
            {item.body ? <p className="new-member__text">{item.body}</p> : null}
            <div className="new-member__fields">
              <FormFields
                fields={item.fields}
                draft={drafts[item.version] ?? {}}
                problems={answerProblems}
                disabled={action.pending}
                onChange={(fieldId, answer) => {
                  setAnswerProblems(({ [fieldId]: _answered, ...others }) => others);
                  setDrafts((all) => ({ ...all, [item.version]: { ...all[item.version], [fieldId]: answer } }));
                }}
              />
            </div>
          </Section>
        ))}
      </form>

      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title="Discard this member?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </NewMemberLayout>
  );
}
