import type { CSSProperties } from "react";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { useDrag, usePlaces } from "./useDrag";

interface BoardProps {
  label: string;
  columns: readonly { id: string; title: string; tone?: string }[];
  cards: readonly { id: string; column: string; title: string; text?: string; tone?: string; badge?: string }[];
  onMove?: (cardId: string, columnId: string) => unknown;
  onOpen?: (cardId: string) => unknown;
  className?: string;
  style?: CSSProperties;
}

export function Board({ label, columns, cards, onMove, onOpen, className, style }: BoardProps) {
  const [places, hold] = usePlaces();
  const placeOf = ({ id, column }: BoardProps["cards"][number]) => places[id] ?? column;
  const move = (id: string, column: string) => {
    const card = cards.find((candidate) => candidate.id === id);
    if (card && placeOf(card) !== column) hold(id, column, onMove?.(id, column));
  };
  const { drag, handlers } = useDrag(onMove && (({ id, target }) => move(id, target)));
  return (
    <div className={cn("view-board", className)} role="group" aria-label={label} style={style}>
      {columns.map((column) => {
        const held = cards.filter((card) => placeOf(card) === column.id);
        return (
          <section key={column.id} className="view-board__column" aria-label={column.title} data-drop={column.id} data-over={drag?.target === column.id || undefined} data-tone={column.tone}>
            <h3>
              {column.title}
              <span>{held.length}</span>
            </h3>
            <ul>
              {held.map((card) => {
                const dragged = drag?.id === card.id;
                return (
                  <li
                    key={card.id}
                    className="view-board__card"
                    data-tone={card.tone}
                    data-movable={onMove ? true : undefined}
                    data-dragging={dragged || undefined}
                    style={dragged ? { translate: `${drag.dx}px ${drag.dy}px` } : undefined}
                    {...handlers(card.id)}
                  >
                    <button type="button" className="view-board__open" onClick={() => void onOpen?.(card.id)}>
                      <strong>{card.title}</strong>
                      {card.text ? <span>{card.text}</span> : null}
                      {card.badge ? <Badge>{card.badge}</Badge> : null}
                    </button>
                    {onMove ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger className="view-board__menu" aria-label={`Move ${card.title}`}>
                          <Icon name="more" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {columns
                            .filter(({ id }) => id !== column.id)
                            .map(({ id, title }) => (
                              <DropdownMenuItem key={id} onClick={() => move(card.id, id)}>
                                Move to {title}
                              </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
