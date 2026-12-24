import { type DragEvent, type ReactNode, useCallback, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuHeader,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { useLoaded } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { getShape } from "../../lib/shape.functions";
import { ListDialog } from "./ListDialog";
import { listFieldChanges, newListChanges } from "./lists";
import { ACCENTS } from "./look";
import { useShape } from "./shape";
import { type Group, hiddenRows, hideItem, MAX_GROUPS, MAX_NAME, placeItem, renameGroup, renameItem, type ShapeRow, stepItem, toRow } from "./sidebar";

const icon = { "aria-hidden": true, focusable: false } as const;
const groupName = ({ label }: Group, index: number) => label ?? (index === 0 ? "Main" : `Group ${index + 1}`);

interface Drop {
  group: number;
  before: string | null;
}

export function CustomizePanel({ onLeave }: { onLeave?: () => void }) {
  const organization = useOrganization();
  const { slug, shape } = organization;
  const { groups, look, saving, change, edit, undo, customize } = useShape();
  const load = useCallback(() => getShape({ data: { slug } }), [slug]);
  const { data, loaderRef } = useLoaded(load);
  const [dialog, setDialog] = useState<Schemas["AppObject"] | "new" | null>(null);
  const [dragged, setDragged] = useState<ShapeRow | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const manifest = data?.ok ? data.data.manifest : null;
  const hidden = hiddenRows(groups, organization);

  const arrange = (next: Group[] | null) => {
    if (next) void change({ sidebar: { groups: next } });
  };

  function arrangeRow(key: string, next: Group[] | null) {
    if (!next) return;
    flushSync(() => arrange(next));
    // WHY: The row can move to another group, which drops the focus of the menu that moved it.
    requestAnimationFrame(() => document.getElementById(`shape-${key}`)?.focus());
  }

  function rename({ key, label, item }: ShapeRow, name: string) {
    if (name.trim() === label) return;
    if (item.app_page === undefined) return arrange(renameItem(groups, key, name));
    const title = name.trim();
    void edit(({ pages }) => ({
      pages: pages
        .filter((page) => page.slug === item.app_page)
        .map((page) => ({ ...page, title, blocks: page.blocks.map((block) => (block.title === page.title ? { ...block, title } : block)) })),
    }));
  }

  const listOf = ({ item }: ShapeRow) => {
    const block = manifest?.pages.find((page) => page.slug === item.app_page)?.blocks.find(({ kind }) => kind === "table");
    return manifest?.objects.find(({ type }) => type === block?.object_type);
  };

  async function saveList(list: Schemas["AppObject"]) {
    const result = await edit((now) => (dialog === "new" ? newListChanges(now, list) : listFieldChanges(now, list.type, list.fields)), { quiet: true });
    return result.ok ? null : result.error;
  }

  function endDrag(event: DragEvent) {
    if (dragged && drop && event.dataTransfer.dropEffect !== "none") arrange(placeItem(groups, dragged.item, drop));
    setDragged(null);
    setDrop(null);
  }

  return (
    <div className="shape-panel" ref={loaderRef} aria-busy={saving || undefined} onDrop={(event) => event.preventDefault()}>
      <header className="shape-panel__head">
        <h2>Customize</h2>
        <Button type="button" variant="ghost" size="compact" disabled={!shape?.can_undo || saving} onClick={() => void undo()}>
          Undo
        </Button>
        <Button type="button" size="compact" onClick={() => customize(false)}>
          Done
        </Button>
      </header>
      <div className="shape-panel__body">
        {groups.map((group, index) => {
          const rows = group.items.flatMap((item) => toRow(item, organization) ?? []);
          return (
            <section
              key={index}
              className="shape-group"
              aria-label={groupName(group, index)}
              data-drop={(drop?.group === index && drop.before === null) || undefined}
              onDragOver={(event) => {
                if (!dragged) return;
                event.preventDefault();
                setDrop((now) => (now?.group === index ? now : { group: index, before: null }));
              }}
            >
              <Name
                key={group.label ?? ""}
                className="shape-name shape-name--group"
                label={`Name of group ${index + 1}`}
                placeholder="Group name"
                value={group.label ?? ""}
                onName={(name) => arrange(renameGroup(groups, index, name))}
              />
              <ul>
                {rows.map((row, at) => (
                  <Row
                    key={row.key}
                    row={row}
                    dropping={drop?.group === index && drop.before === row.key}
                    dragging={dragged?.key === row.key}
                    onDragStart={() => setDragged(row)}
                    onDragEnd={endDrag}
                    onDragOver={(event) => {
                      if (!dragged) return;
                      event.preventDefault();
                      event.stopPropagation();
                      const { top, height } = event.currentTarget.getBoundingClientRect();
                      const before = event.clientY < top + height / 2 ? row.key : (rows[at + 1]?.key ?? null);
                      setDrop((now) => (now?.group === index && now.before === before ? now : { group: index, before }));
                    }}
                    onRename={(name) => rename(row, name)}
                  >
                    <DropdownMenu>
                      <DropdownMenuTrigger id={`shape-${row.key}`} className="shape-row__menu" aria-label={`Change ${row.label}`}>
                        <Icon name="more" {...icon} />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {row.usual !== null && row.usual !== row.label ? <DropdownMenuHeader>{row.usual}</DropdownMenuHeader> : null}
                        {listOf(row) ? (
                          <>
                            <DropdownMenuItem onClick={() => setDialog(listOf(row) ?? null)}>Fields</DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        ) : null}
                        <DropdownMenuItem disabled={!stepItem(groups, row.key, -1)} onClick={() => arrangeRow(row.key, stepItem(groups, row.key, -1))}>
                          Move up
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={!stepItem(groups, row.key, 1)} onClick={() => arrangeRow(row.key, stepItem(groups, row.key, 1))}>
                          Move down
                        </DropdownMenuItem>
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            Move to
                            <Icon name="chevronRight" className="shape-row__sub" {...icon} />
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            {groups.map((target, other) =>
                              other === index ? null : (
                                <DropdownMenuItem
                                  key={other}
                                  onClick={() => arrangeRow(row.key, placeItem(groups, row.item, { group: other, before: null }))}
                                >
                                  {groupName(target, other)}
                                </DropdownMenuItem>
                              ),
                            )}
                            <DropdownMenuItem
                              disabled={groups.length >= MAX_GROUPS || rows.length < 2}
                              onClick={() => arrangeRow(row.key, placeItem(groups, row.item, { group: groups.length, before: null }))}
                            >
                              New group
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={!hideItem(groups, row.key)} onClick={() => arrange(hideItem(groups, row.key))}>
                          Hide
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </Row>
                ))}
              </ul>
            </section>
          );
        })}
        <Button type="button" variant="secondary" size="compact" className="shape-panel__add" onClick={() => setDialog("new")}>
          <Icon name="plus" {...icon} />
          Add a page
        </Button>
        {hidden.length > 0 ? (
          <section className="shape-group" aria-label="Hidden">
            <h3>Hidden</h3>
            <ul>
              {hidden.map((row) => (
                <li key={row.key} className="shape-row" data-hidden>
                  <span className="shape-row__icon">
                    <Icon name={row.icon} {...icon} />
                  </span>
                  <span className="shape-name">{row.label}</span>
                  <button
                    type="button"
                    className="shape-row__menu"
                    aria-label={`Show ${row.label}`}
                    onClick={() => arrange(placeItem(groups, row.item, { group: row.usual === null ? 0 : groups.length - 1, before: null }))}
                  >
                    <Icon name="plus" {...icon} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <fieldset className="shape-look">
          <legend>Color</legend>
          <div className="shape-look__swatches">
            {ACCENTS.map(({ value, label }) => (
              <label key={value} className="shape-swatch" data-color={value}>
                <input
                  type="radio"
                  name="accent"
                  value={value}
                  aria-label={label}
                  checked={(look.accent ?? "ink") === value}
                  onChange={() => void change({ look: { accent: value } })}
                />
              </label>
            ))}
          </div>
        </fieldset>
        <div className="shape-look">
          <span aria-hidden="true">Navigation</span>
          <SegmentedControl
            aria-label="Navigation"
            value={look.navigation === "top" ? "top" : "side"}
            onValueChange={(next) => void change({ look: { navigation: next === "top" ? "top" : "side" } })}
          >
            <SegmentedControlItem value="side">Side</SegmentedControlItem>
            <SegmentedControlItem value="top">Top</SegmentedControlItem>
          </SegmentedControl>
        </div>
        <nav className="shape-panel__links" aria-label="More to customize">
          <Link to="/$org/start" params={{ org: slug }} search={{ again: true }} onClick={onLeave}>
            Choose a business
          </Link>
          {data?.ok && data.data.app_id ? (
            <Link to="/$org/apps/$appId" params={{ org: slug, appId: data.data.app_id }} onClick={onLeave}>
              Checks and history
            </Link>
          ) : null}
        </nav>
      </div>
      {dialog ? <ListDialog list={dialog === "new" ? undefined : dialog} onClose={() => setDialog(null)} onSave={saveList} /> : null}
    </div>
  );
}

function Row({
  row: { label, usual, icon: name },
  dropping,
  dragging,
  onDragStart,
  onDragEnd,
  onDragOver,
  onRename,
  children,
}: {
  row: ShapeRow;
  dropping: boolean;
  dragging: boolean;
  onDragStart: () => void;
  onDragEnd: (event: DragEvent) => void;
  onDragOver: (event: DragEvent<HTMLLIElement>) => void;
  onRename: (name: string) => void;
  children: ReactNode;
}) {
  return (
    <li className="shape-row" data-drop={dropping || undefined} data-dragging={dragging || undefined} onDragOver={onDragOver}>
      <span
        className="shape-row__icon"
        draggable
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", label);
          const row = event.currentTarget.closest("li");
          if (row) event.dataTransfer.setDragImage(row, 16, 15);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
      >
        <Icon name={name} {...icon} />
      </span>
      <Name key={label} className="shape-name" label={`Name of ${usual ?? label}`} value={label} placeholder={usual ?? label} onName={onRename} />
      {children}
    </li>
  );
}

function Name({
  className,
  label,
  placeholder,
  value,
  onName,
}: {
  className: string;
  label: string;
  placeholder: string;
  value: string;
  onName: (name: string) => void;
}) {
  return (
    <input
      className={className}
      aria-label={label}
      placeholder={placeholder}
      defaultValue={value}
      maxLength={MAX_NAME}
      autoComplete="off"
      onBlur={(event) => {
        const name = event.target.value.trim();
        if (name === "" && value === placeholder) event.target.value = value;
        else if (name !== value) onName(name);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") event.currentTarget.value = value;
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
        }
      }}
    />
  );
}
