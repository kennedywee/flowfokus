import { useLocation } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useAssistantPanel } from "./panel";
import { pickPart } from "./point";

const FIRST_WORDS = /^[a-z]+ "([^"]*)"/;

export function PointTools() {
  const { onPage, state, show } = useAssistantPanel();
  const path = useLocation({ select: ({ pathname }) => pathname });
  if (onPage) return null;
  // WHY: The words of a part mean something only on the page where the person picked it.
  const part = state.part?.path === path ? state.part.text : null;
  if (part) {
    return (
      <span className="composer__part">
        <span>{FIRST_WORDS.exec(part)?.[1] || "Part of the page"}</span>
        <Button type="button" variant="ghost" size="icon-compact" aria-label="Do not point at this" onClick={() => show({ part: null })}>
          <Icon name="close" aria-hidden="true" focusable="false" />
        </Button>
      </span>
    );
  }
  const point = async () => {
    const picked = await pickPart();
    if (picked) show({ part: { text: picked, path } });
  };
  return (
    <Button type="button" variant="ghost" size="compact" className="composer__point" onClick={() => void point()}>
      Point at a part
    </Button>
  );
}
