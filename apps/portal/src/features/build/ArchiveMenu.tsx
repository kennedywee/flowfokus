import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/Toast";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import type { Result } from "../../lib/result";

const icon = { "aria-hidden": true, focusable: false } as const;

export function ArchiveMenu({
  noun,
  name,
  send,
  onArchived,
}: {
  noun: "form" | "metaobject" | "automation";
  name: string;
  send: () => Promise<Result<unknown>>;
  onArchived: () => void;
}) {
  const toast = useToast();
  const archive = useAction(send);
  const [asking, setAsking] = useState(false);
  async function confirm() {
    const result = await archive.run(undefined);
    if (!result.ok) return;
    setAsking(false);
    toast.show({ tone: "success", title: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} archived · ${name}` });
    onArchived();
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-compact" })} aria-label="More actions">
          <Icon name="more" {...icon} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="sale-menu">
          <DropdownMenuItem className="menu__item--critical" onClick={() => setAsking(true)}>
            <Icon name="visibility" {...icon} />
            Archive {noun}…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={asking}
        tone="critical"
        title={`Archive ${name}?`}
        confirmLabel="Archive"
        pendingLabel="Archiving…"
        pending={archive.pending}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      >
        {archive.error ? <p role="alert">{failureMessage(archive.error)}</p> : null}
      </ConfirmDialog>
    </>
  );
}
