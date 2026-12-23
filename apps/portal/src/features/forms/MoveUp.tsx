import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export function moveUp<T>(items: readonly T[], index: number): T[] {
  if (index < 1 || index >= items.length) return [...items];
  return [...items.slice(0, index - 1), ...items.slice(index, index + 1), ...items.slice(index - 1, index), ...items.slice(index + 1)];
}

export function MoveUp({ name, onMove }: { name: string; onMove: (() => void) | undefined }) {
  return (
    <Button type="button" variant="ghost" size="compact" className="button--icon move-up" aria-label={`Move ${name} up`} disabled={!onMove} onClick={onMove}>
      <Icon name="arrowDown" aria-hidden="true" focusable="false" />
    </Button>
  );
}
