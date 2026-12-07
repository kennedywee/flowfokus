import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { formatTime } from "../../lib/format";
import { placeLabels, position, type Horizon as HorizonData, type HorizonEvent } from "./timeline";

const CHAR = 6.4;
const MAX_LABEL = 168;

export function Horizon({ horizon, timezone }: { horizon: HorizonData;  timezone: string }) {
  const { start, end, ticks, events } = horizon;
  // WHY: Now-relative markers render only after hydration so SSR and client clocks do not drift.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const element = track.current;
    if (!element || !mounted) return;
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width) || 760);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [mounted]);

  const day = useMemo(
    () => new Intl.DateTimeFormat("en-MY", { timeZone: timezone, weekday: "short", day: "numeric", month: "short" }),
    [timezone],
  );
  const range = useMemo(() => new Intl.DateTimeFormat("en-MY", { timeZone: timezone, day: "numeric", month: "short" }), [timezone]);
  const sub = (event: HorizonEvent) => {
    const date = day.format(event.at);
    return event.kind === "booking" ? `${date} · ${formatTime(new Date(event.at).toISOString(), timezone)}` : date;
  };

  const boxes = events.map((event) => ({
    id: event.id,
    x: position(event.at, start, end) * width,
    width: Math.min(MAX_LABEL, Math.max(event.title.length, sub(event).length) * CHAR) + 2,
  }));
  const places = placeLabels(boxes, width, "today");
  const omitted = events.some((event) => !places.get(event.id));
  const listed = events.map((event) => (
    <li key={event.id}>
      {event.title}, {sub(event)}
      {event.past && event.kind !== "today" ? ", earlier" : ""}
    </li>
  ));

  return (
    <section className="horizon" aria-labelledby="horizon-title">
      <div className="horizon__head">
        <h2 id="horizon-title">Last week and the next 30 days</h2>
        <span className="horizon__range">
          {range.format(start)} – {range.format(end)}
        </span>
      </div>
      {mounted && !omitted ? <ol className="visually-hidden">{listed}</ol> : null}
      <div className="horizon__plot" ref={track} aria-hidden="true">
        {mounted ? (
          <>
            <span className="horizon__line" />
            {ticks.map((at, index) => (
              <i
                key={at}
                className="horizon__tick"
                data-week={index % 7 === 0 || undefined}
                style={{ left: `${position(at, start, end) * 100}%` }}
              />
            ))}
            {events.map((event) => {
              const left = `${position(event.at, start, end) * 100}%`;
              const place = places.get(event.id);
              return (
                <span key={event.id}>
                  <i
                    className="horizon__mark"
                    data-kind={event.kind}
                    data-past={event.past || undefined}
                    data-tone={event.tone}
                    style={{ left }}
                  />
                  {place ? (
                    <span
                      className="horizon__label"
                      data-lane={place.lane}
                      data-align={place.align}
                      data-past={event.past || undefined}
                      data-tone={event.tone}
                      data-kind={event.kind}
                      style={place.align === "start" ? { left: `calc(${left} - 5px)` } : { right: `calc(100% - ${left} - 5px)` }}
                    >
                      <span className="horizon__title">{event.title}</span>
                      <span className="horizon__when">{sub(event)}</span>
                    </span>
                  ) : null}
                </span>
              );
            })}
          </>
        ) : null}
      </div>
      {mounted && omitted ? (
        <Collapsible className="horizon__all">
          <CollapsibleTrigger className="member-section__more">
            Show all {events.length} events
            <Icon name="chevronDown" size={12} aria-hidden focusable={false} />
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <ol className="horizon__list">{listed}</ol>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </section>
  );
}
