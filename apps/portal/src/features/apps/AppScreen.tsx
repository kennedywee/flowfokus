import { type CSSProperties, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { HeroStats } from "@/components/parts/DetailLayout";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Notice } from "../../components/ui";
import { useCan } from "../../lib/organization";
import { ActionDialog } from "./ActionDialog";
import { hourLabel } from "../calendar/facts";
import { barShares, placeTimeline, tileActions } from "./screen";

type Entry = Schemas["ObjectEntry"];
type Action = Schemas["AppAction"];
type Tile = Schemas["AppScreenTile"];

interface TileUses {
  table: Schemas["AppTable"];
  onOpen: ((entry: Entry) => void) | undefined;
  onRun: (action: Action, entry: Entry) => void;
}

export function AppScreen({
  screen: { table, nodes, problem },
  onOpen,
  onChanged,
}: {
  screen: Schemas["AppScreen"];
  onOpen: ((entry: Entry) => void) | undefined;
  onChanged: () => Promise<void>;
}) {
  const [running, setRunning] = useState<{ action: Action; entry: Entry } | null>(null);
  const uses: TileUses = { table, onOpen, onRun: (action, entry) => setRunning({ action, entry }) };
  return (
    <>
      {problem ? (
        <Notice tone="warning" title="This screen did not load">
          {problem}
        </Notice>
      ) : null}
      <div className="app-screen">
        {nodes.map((node, index) =>
          node.kind === "group" ? (
            <section key={index} className="app-screen__group" aria-label={node.title}>
              <h3>{node.title}</h3>
              {node.items.map((part, position) => (
                <Part key={position} part={part} uses={uses} />
              ))}
            </section>
          ) : (
            <Part key={index} part={node} uses={uses} />
          ),
        )}
      </div>
      {running && table.object_id ? (
        <ActionDialog
          objectId={table.object_id}
          action={running.action}
          entry={running.entry}
          fields={table.fields}
          onClose={() => setRunning(null)}
          onRan={onChanged}
        />
      ) : null}
    </>
  );
}

function Part({ part, uses }: { part: Schemas["AppScreenPart"]; uses: TileUses }) {
  if (part.kind === "text") {
    return (
      <p className="app-screen__text" data-tone={part.tone}>
        {part.text}
      </p>
    );
  }
  if (part.kind === "stats") return part.items.length ? <HeroStats stats={part.items} /> : null;
  if (part.kind === "bars") return <Bars items={part.items} />;
  if (part.kind === "timeline") return <Timeline timeline={part} uses={uses} />;
  const columns = part.kind === "grid" ? part.columns : null;
  return (
    <div className="app-screen__scroll">
      <ul className="app-tiles" data-list={columns === null || undefined} style={{ "--tile-columns": columns ?? 1 } as CSSProperties}>
        {part.items.map((tile, index) => (tile ? <li key={index}><TileBox tile={tile} uses={uses} /></li> : <li key={index} aria-hidden="true" />))}
      </ul>
    </div>
  );
}

function Timeline({ timeline, uses }: { timeline: Schemas["AppScreenTimeline"]; uses: TileUses }) {
  const { start, end, columns } = placeTimeline(timeline);
  const hours = Array.from({ length: end - start }, (_, index) => start + index);
  return (
    <div className="app-screen__scroll">
      <div className="app-timeline" style={{ "--timeline-columns": columns.length, "--timeline-hours": hours.length } as CSSProperties}>
        <ol className="app-timeline__axis" aria-hidden="true">
          {hours.map((hour) => (
            <li key={hour}>{hourLabel(hour)}</li>
          ))}
        </ol>
        {columns.map(({ title, items }, index) => (
          <section key={index} className="app-timeline__column" aria-label={title}>
            <p className="app-timeline__head">{title}</p>
            <ul className="app-timeline__items">
              {items.map(({ item: { start: from, end: to, ...tile }, ...place }, position) => (
                <li
                  key={position}
                  data-size={place.end - place.start < 30 ? "line" : place.end - place.start < 45 ? "short" : undefined}
                  style={
                    {
                      "--from": (place.start - start * 60) / 60,
                      "--length": (place.end - place.start) / 60,
                      "--lane": place.lane,
                      "--lanes": place.lanes,
                    } as CSSProperties
                  }
                >
                  <TileBox tile={{ ...tile, text: [tile.text, `${from} to ${to}`].filter(Boolean).join(" · ") }} uses={uses} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function TileBox({ tile, uses: { table, onOpen, onRun } }: { tile: Tile; uses: TileUses }) {
  const canRun = useCan()("members:create");
  const entry = table.entries.find(({ id }) => id === tile.entry);
  const inside = (
    <>
      <span className="app-tile__title">{tile.title}</span>
      {tile.text ? <span className="app-tile__text">{tile.text}</span> : null}
    </>
  );
  if (!entry || !onOpen) return <div className="app-tile" data-tone={tile.tone}>{inside}</div>;
  const actions = canRun ? tileActions(table, entry) : [];
  if (actions.length === 0) {
    return (
      <button type="button" className="app-tile" data-tone={tile.tone} onClick={() => onOpen(entry)}>
        {inside}
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="app-tile" data-tone={tile.tone}>
        {inside}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} onClick={() => onRun(action, entry)}>
            {action.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={() => onOpen(entry)}>Open</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Bars({ items }: { items: Schemas["AppScreenBars"]["items"] }) {
  const shares = barShares(items);
  return (
    <dl className="app-bars">
      {items.map(({ label, value, text }, index) => (
        <div key={index} className="app-bars__row">
          <dt>{label}</dt>
          <dd>
            <span className="app-bars__track" aria-hidden="true">
              <span className="app-bars__fill" style={{ inlineSize: `${shares[index]}%` }} />
            </span>
            {text ?? value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
