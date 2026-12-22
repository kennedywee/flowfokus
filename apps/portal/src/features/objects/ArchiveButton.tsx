import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/Toast";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import type { Result } from "../../lib/result";

export function ArchiveButton({
  noun,
  name,
  disabled,
  send,
  onArchived,
}: {
  noun: "object" | "entry";
  name: string;
  disabled: boolean;
  send: () => Promise<Result<unknown>>;
  onArchived: () => void;
}) {
  const toast = useToast();
  const archive = useAction(send);
  const [asking, setAsking] = useState(false);
  return (
    <div>
      <Button type="button" variant="ghost" size="compact" disabled={disabled} onClick={() => setAsking(true)}>
        <Icon name="visibility" aria-hidden="true" focusable="false" />
        Archive {noun}…
      </Button>
      <ConfirmDialog
        open={asking}
        tone="critical"
        title={`Archive ${name}?`}
        confirmLabel="Archive"
        pendingLabel="Archiving…"
        pending={archive.pending}
        onConfirm={async () => {
          const result = await archive.run(undefined);
          if (!result.ok) return;
          toast.show({ tone: "success", title: `${noun === "object" ? "Object" : "Entry"} archived · ${name}` });
          onArchived();
        }}
        onCancel={() => setAsking(false)}
      >
        {archive.error ? <p role="alert">{failureMessage(archive.error)}</p> : null}
      </ConfirmDialog>
    </div>
  );
}
