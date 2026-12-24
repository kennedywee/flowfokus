import type { CSSProperties } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { hourLabel } from "../calendar/facts";
import { minutesOf, placeSchedule, type ScheduleItem, timeOf } from "./facts";
import { useDrag, usePlaces } from "./useDrag";

const HOUR_PX = 64;

interface ScheduleProps {
  label: string;
  from?: string;
  to?: string;
  now?: string;
  columns: readonly { id: string; title: string }[];
  items: readonly ScheduleItem[];
  onOpen?: (id: string) => unknown;
  onSlot?: (columnId: string, time: string) => unknown;
  onMove?: (id: string, columnId: string, time: string) => unknown;
  className?: string;
  style?: CSSProperties;
}

export function Schedule({ label, from = "08:00", to = "20:00", now, columns, items, onOpen, onSlot, onMove, className, style }: ScheduleProps) {
  const [places, hold] = usePlaces();
  const { first, last, spans } = placeSchedule(items, from, to);
  const hours = Array.from({ length: last - first }, (_, index) => first + index);
  const topOf = (minutes: number) => ((minutes - first * 60) / 60) * HOUR_PX;
  const { drag, handlers } = useDrag(
    onMove &&
      (({ id, target, dy }) => {
        const span = spans.find(({ item }) => item.id === id);
        if (!span) return;
        const time = timeOf(Math.min(last * 60 - 15, Math.max(first * 60, span.start + (dy / HOUR_PX) * 60)));
        if (target !== span.item.column || time !== span.item.start) hold(id, `${target}/${time}`, onMove(id, target, time));
      }),
  );
  const nowTop = now && minutesOf(now) >= first * 60 && minutesOf(now) <= last * 60 ? topOf(minutesOf(now)) : null;
  return (
    <div className={cn("view-schedule", className)} role="group" aria-label={label} style={style}>
      <div className="view-schedule__grid" style={{ gridTemplateColumns: `44px repeat(${Math.max(1, columns.length)}, minmax(132px, 1fr))` }}>
        <ol className="view-schedule__axis" aria-hidden="true">
          {hours.map((hour) => (
            <li key={hour} style={{ blockSize: HOUR_PX }}>
              {hourLabel(hour)}
            </li>
          ))}
        </ol>
        {columns.map((column) => (
          <section key={column.id} className="view-schedule__column" aria-label={column.title}>
            <h3>
              {column.title}
              {onSlot ? (
                <button type="button" aria-label={`Add to ${column.title}`} onClick={() => void onSlot(column.id, now && nowTop !== null ? timeOf(minutesOf(now)) : from)}>
                  <Icon name="plus" size={14} />
                </button>
              ) : null}
            </h3>
            <ul
              data-drop={column.id}
              data-over={drag?.target === column.id || undefined}
              data-open={onSlot ? true : undefined}
              style={{ blockSize: hours.length * HOUR_PX, backgroundSize: `100% ${HOUR_PX}px` }}
              onClick={(event) => {
                if (event.target !== event.currentTarget) return;
                const minutes = first * 60 + ((event.clientY - event.currentTarget.getBoundingClientRect().top) / HOUR_PX) * 60;
                void onSlot?.(column.id, timeOf(Math.floor(minutes / 30) * 30));
              }}
            >
              {spans
                .filter(({ item }) => (places[item.id]?.split("/")[0] ?? item.column) === column.id)
                .map(({ item, start, end, lane, lanes }) => {
                  const held = places[item.id]?.split("/")[1];
                  const dragged = drag?.id === item.id;
                  return (
                    <li
                      key={item.id}
                      data-dragging={dragged || undefined}
                      data-movable={onMove ? true : undefined}
                      style={{
                        insetBlockStart: topOf(held ? minutesOf(held) : start),
                        blockSize: ((end - start) / 60) * HOUR_PX,
                        insetInlineStart: `${(lane / lanes) * 100}%`,
                        inlineSize: `${100 / lanes}%`,
                        ...(dragged ? { translate: `${drag.dx}px ${drag.dy}px` } : {}),
                      }}
                      {...handlers(item.id)}
                    >
                      <button type="button" className="view-schedule__item" data-tone={item.tone} onClick={() => void onOpen?.(item.id)}>
                        <strong>{item.title}</strong>
                        <span>{[held ?? item.start, item.text].filter(Boolean).join(" · ")}</span>
                      </button>
                    </li>
                  );
                })}
            </ul>
            {nowTop !== null ? <i className="view-schedule__now" style={{ insetBlockEnd: hours.length * HOUR_PX - nowTop }} /> : null}
          </section>
        ))}
      </div>
    </div>
  );
}
