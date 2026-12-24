import { useId, useRef, type ReactNode, type RefObject } from "react";
import { useBlocker } from "@tanstack/react-router";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Button } from "@/components/ui/button";
import type { IconName } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { PageActions } from "../../components/PageActions";
import { Kbd } from "../../components/ui";
import { overlayOpen, useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { onlySettingsChanged } from "../settings/sections";

export function EditorPage({
  title,
  icon,
  submit,
  dirty,
  leaving,
  pending,
  onSubmit,
  actions,
  wide = false,
  children,
}: {
  title: string;
  icon: IconName;
  submit: string;
  dirty: boolean;
  leaving: RefObject<boolean>;
  pending: boolean;
  onSubmit: () => Promise<void>;
  actions?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const modKey = useModKeyLabel();
  const form = useRef<HTMLFormElement>(null);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !leaving.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !leaving.current,
    withResolver: true,
  });
  function save() {
    if (!overlayOpen()) form.current?.requestSubmit();
  }
  useShortcut("Enter", save, { mod: true, enabled: !pending });

  return (
    <DetailLayout record="app" className={wide ? "program-form program-form--wide" : "program-form"}>
      <DetailHero tile={<HeroTile icon={icon} />} title={title} />
      <PageActions>
        <Button
          type="submit"
          form={id}
          size="compact"
          className="program-form__submit"
          disabled={pending}
          aria-busy={pending || undefined}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {pending ? (
            <>
              <span className="spinner" aria-hidden="true" />
              Saving…
            </>
          ) : (
            <>
              {submit}
              <Kbd>{modKey}↵</Kbd>
            </>
          )}
        </Button>
        {actions}
      </PageActions>
      <form
        id={id}
        ref={form}
        className="program-form__form settings-form-dialog form-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) void onSubmit();
        }}
        noValidate
      >
        {children}
      </form>
      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title="Discard these changes?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </DetailLayout>
  );
}
