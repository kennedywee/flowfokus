import { type PointerEvent, useRef, useState } from "react";

const STARTS_AFTER_PX = 5;

interface Drag {
  id: string;
  dx: number;
  dy: number;
  target: string | null;
}

interface Drop {
  id: string;
  target: string;
  x: number;
  y: number;
  dy: number;
}

const targetAt = (x: number, y: number) =>
  document.elementsFromPoint(x, y).map((element) => element.closest<HTMLElement>("[data-drop]")).find(Boolean) ?? null;

// WHY: A finger scrolls the page, so only a mouse or a pen drags. Everyone else moves things with the menu.
export function useDrag(onDrop: ((drop: Drop) => void) | undefined) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const start = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const handlers = (id: string) =>
    onDrop
      ? {
          onPointerDown: (event: PointerEvent<HTMLElement>) => {
            suppressClick.current = false;
            if (event.pointerType === "touch" || event.button !== 0) return;
            start.current = { id, x: event.clientX, y: event.clientY, moved: false };
          },
          onPointerMove: (event: PointerEvent<HTMLElement>) => {
            const from = start.current;
            if (!from) return;
            const dx = event.clientX - from.x;
            const dy = event.clientY - from.y;
            if (!from.moved && Math.hypot(dx, dy) < STARTS_AFTER_PX) return;
            if (!from.moved) event.currentTarget.setPointerCapture(event.pointerId);
            from.moved = true;
            setDrag({ id, dx, dy, target: targetAt(event.clientX, event.clientY)?.dataset.drop ?? null });
          },
          onPointerUp: (event: PointerEvent<HTMLElement>) => {
            const from = start.current;
            start.current = null;
            setDrag(null);
            if (!from?.moved) return;
            suppressClick.current = true;
            const target = targetAt(event.clientX, event.clientY);
            if (target?.dataset.drop === undefined) return;
            const box = target.getBoundingClientRect();
            onDrop({ id, target: target.dataset.drop, x: event.clientX - box.left, y: event.clientY - box.top, dy: event.clientY - from.y });
          },
          onPointerCancel: () => {
            start.current = null;
            setDrag(null);
          },
          onClickCapture: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
            if (!suppressClick.current) return;
            suppressClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          },
        }
      : {};
  return { drag, handlers };
}

export function usePlaces(): [Readonly<Record<string, string>>, (id: string, place: string, done: unknown) => void] {
  const [places, setPlaces] = useState<Record<string, string>>({});
  const hold = (id: string, place: string, done: unknown) => {
    setPlaces((current) => ({ ...current, [id]: place }));
    const release = () => setPlaces(({ [id]: _settled, ...others }) => others);
    Promise.resolve(done).then(release, release);
  };
  return [places, hold];
}
