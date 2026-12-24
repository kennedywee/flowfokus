import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Textarea } from "@/components/ui/textarea";
import { useIdempotencyKey } from "../../lib/hooks";
import type { Result } from "../../lib/result";
import { PointTools } from "./PointTools";

const MAX_TEXT = 4000;

export function Composer({
  start = "",
  placeholder,
  disabled = false,
  focus = true,
  onSend,
  onStop,
}: {
  start?: string;
  placeholder: string;
  disabled?: boolean;
  focus?: boolean;
  onSend: (text: string, idempotencyKey: string) => Promise<Result<unknown>>;
  onStop?: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(start);
  const [key, renewKey] = useIdempotencyKey();
  const ready = text.trim().length > 0 && !disabled && !onStop;
  async function send() {
    if (!ready) return;
    const result = await onSend(text.trim(), key);
    if (!result.ok) return;
    setText("");
    renewKey();
  }
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={id} className="visually-hidden">
        Message to the assistant
      </label>
      <Textarea
        id={id}
        className="composer__text"
        rows={2}
        autoFocus={focus}
        maxLength={MAX_TEXT}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          renewKey();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void send();
        }}
      />
      <PointTools />
      {onStop ? (
        <Button type="button" variant="secondary" size="compact" onClick={onStop}>
          Stop
        </Button>
      ) : (
        <Button type="submit" size="icon-compact" aria-label="Send" disabled={!ready}>
          <Icon name="send" aria-hidden="true" focusable="false" />
        </Button>
      )}
    </form>
  );
}
