import { useState, type FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useToast } from "../../components/Toast";
import { FailureNotice, Field, describedBy } from "../../components/ui";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { updateMember } from "../../lib/staff.functions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle, useRestoreFocus } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { checkNewMember, fieldMessage, type NewMemberErrors } from "./list";

const sendUpdate = (input: Parameters<typeof updateMember>[0]["data"]) => updateMember({ data: input });

export function EditMember({ member, onClose }: { member: Schemas["MemberDetail"]; onClose: () => void }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const restoreFocus = useRestoreFocus();
  const action = useAction(sendUpdate);
  const [name, setName] = useState(member.name);
  const [email, setEmail] = useState(member.email);
  const [local, setLocal] = useState<NewMemberErrors>({});
  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const nameError = local.name ?? fieldMessage("Name", server?.name);
  const emailError = local.email ?? fieldMessage("Email", server?.email);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.pending) return;
    const errors = checkNewMember(name, email);
    setLocal(errors);
    if (errors.name || errors.email) {
      document.getElementById(errors.name ? "edit-member-name" : "edit-member-email")?.focus();
      return;
    }
    const result = await action.run({ slug: organization.slug, id: member.id, name: name.trim(), email: email.trim() });
    if (!result.ok) {
      const details = result.error.code === "validation_failed" ? result.error.details : undefined;
      if (details) document.getElementById(details.name ? "edit-member-name" : "edit-member-email")?.focus();
      return;
    }
    toast.show({ tone: "success", title: "Member saved" });
    onClose();
    void router.invalidate();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent ref={restoreFocus}>
        <form onSubmit={onSubmit} noValidate>
          <DialogBody>
            <DialogTitle>Edit member</DialogTitle>
            {action.error && !nameError && !emailError ? <FailureNotice error={action.error} title="The member was not saved" /> : null}
            <Field id="edit-member-name" label="Full name" error={nameError}>
              <Input
                id="edit-member-name"
                autoComplete="off"
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={describedBy("edit-member-name", undefined, nameError)}
              />
            </Field>
            <Field id="edit-member-email" label="Email" error={emailError}>
              <Input
                id="edit-member-email"
                type="email"
                autoComplete="off"
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={describedBy("edit-member-email", undefined, emailError)}
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={action.pending} aria-busy={action.pending || undefined}>
              {action.pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
