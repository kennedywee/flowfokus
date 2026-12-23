import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useRef,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type ReactElement,
  type ReactNode,
} from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import {
  ariaSort,
  bandPositions,
  nextSort,
  selectedLabel,
  selectionState,
  type BandPosition,
  type SortState,
} from "@/lib/list-parts";
import { cn } from "@/lib/utils";

const icon = { "aria-hidden": true, focusable: false } as const;

export interface ListColumn {
  id: string;
  label: string;
  width?: string;
  align?: "start" | "end";
  sortable?: boolean;
  hideLabel?: boolean;
}

interface TableContext {
  template: string;
  selectable: boolean;
  columns: number;
}

const Context = createContext<TableContext>({ template: "1fr", selectable: false, columns: 1 });

const GroupContext = createContext(false);

export interface ListTableSelection {
  chosen: number;
  total: number;
  onToggleAll: (on: boolean) => void;
}

export function ListTable({
  label,
  columns,
  sort = null,
  onSort,
  selection,
  density = "two-line",
  className,
  children,
}: {
  label: string;
  columns: readonly ListColumn[];
  sort?: SortState | null;
  onSort?: (next: SortState) => void;
  selection?: ListTableSelection;
  density?: "two-line" | "one-line";
  className?: string;
  children?: ReactNode;
}) {
  const selectable = Boolean(selection);
  const tracks = columns.map((column) => column.width ?? "minmax(0, 1fr)");
  const template = (selectable ? ["16px", ...tracks] : tracks).join(" ");
  const state = selection ? selectionState(selection.chosen, selection.total) : null;
  return (
    <Context.Provider value={{ template, selectable, columns: columns.length + (selectable ? 1 : 0) }}>
      <div role="table" aria-label={label} className={cn("list-table", className)} data-density={density} data-selectable={selectable || undefined}>
        <div role="row" className="list-table__head" style={{ gridTemplateColumns: template }}>
          {selection && state ? (
            <div role="columnheader" className="list-table__check">
              <Checkbox
                aria-label="Choose all rows"
                checked={state.checked}
                indeterminate={state.indeterminate}
                onCheckedChange={(on) => selection.onToggleAll(Boolean(on))}
              />
            </div>
          ) : null}
          {columns.map((column) => (
            <HeadCell key={column.id} column={column} sort={sort} onSort={onSort} />
          ))}
        </div>
        {children}
      </div>
    </Context.Provider>
  );
}

function HeadCell({ column, sort, onSort }: { column: ListColumn; sort: SortState | null; onSort?: (next: SortState) => void }) {
  const sortable = column.sortable && onSort;
  const label = <span className={column.hideLabel ? "visually-hidden" : undefined}>{column.label}</span>;
  return (
    <div
      role="columnheader"
      aria-label={column.label}
      className="list-table__heading"
      data-align={column.align}
      data-sorted={sort?.column === column.id || undefined}
      aria-sort={ariaSort(sort, column.id)}
    >
      {sortable ? (
        <button type="button" className="list-table__sort" onClick={() => onSort(nextSort(sort, column.id))}>
          {label}
          <Icon name="arrowDown" size={12} {...icon} data-direction={sort?.column === column.id ? sort.direction : undefined} />
        </button>
      ) : (
        label
      )}
    </div>
  );
}

export function ListTableBody({ children, className }: { children: ReactNode; className?: string }) {
  const grouped = useContext(GroupContext);
  const rows = Children.toArray(children).filter((child): child is ReactElement<ListTableRowProps> => isValidElement(child));
  const bands = bandPositions(rows.map((row) => Boolean(row.props.selected)));
  return (
    <div role={grouped ? undefined : "rowgroup"} className={cn("list-table__body", className)}>
      {rows.map((row, index) => cloneElement(row, { band: bands[index] }))}
    </div>
  );
}

export interface ListTableRowProps {
  selected?: boolean;
  band?: BandPosition | null;
  onSelectedChange?: (on: boolean, details: { range: boolean }) => void;
  selectLabel?: string;
  unselectable?: boolean;
  demo?: "hover" | "focus";
  className?: string;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  children: ReactNode;
}

export function ListTableRow({
  selected = false,
  band = null,
  onSelectedChange,
  selectLabel,
  unselectable = false,
  demo,
  className,
  onKeyDown,
  onContextMenu,
  children,
}: ListTableRowProps) {
  const { template, selectable } = useContext(Context);
  const shift = useRef(false);
  return (
    <div
      role="row"
      aria-selected={selectable && !unselectable ? selected : undefined}
      className={cn("list-table__row", className)}
      style={{ gridTemplateColumns: template }}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      data-selected={selected || undefined}
      data-band={selected ? (band ?? "alone") : undefined}
      data-demo={demo}
    >
      {selectable ? (
        <div role="cell" className="list-table__check">
          {unselectable ? null : (
            <Checkbox
              aria-label={selectLabel ?? "Choose row"}
              checked={selected}
              onClick={(event) => {
                shift.current = event.shiftKey;
              }}
              onCheckedChange={(on) => onSelectedChange?.(Boolean(on), { range: shift.current })}
            />
          )}
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function ListTableCell({
  align,
  className,
  children,
  ...rest
}: {
  align?: "start" | "end";
  className?: string;
  children?: ReactNode;
  [attribute: `data-${string}`]: string | boolean | undefined;
}) {
  return (
    <div role="cell" className={cn("list-table__cell", className)} data-align={align} {...rest}>
      {children}
    </div>
  );
}

export function ListGroup({
  mark,
  label,
  count,
  total,
  defaultOpen = true,
  children,
}: {
  mark?: ReactNode;
  label: string;
  count: number;
  total?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const { columns } = useContext(Context);
  return (
    <Collapsible defaultOpen={defaultOpen} className="list-group" role="rowgroup">
      <div role="row" className="list-group__head">
        <div role="cell" aria-colspan={columns} className="list-group__cell">
          <CollapsibleTrigger className="list-group__trigger">
            <Icon name="chevronDown" size={12} className="list-group__chevron" {...icon} />
            {mark ? <span className="list-group__mark" aria-hidden="true">{mark}</span> : null}
            <span className="list-group__label">{label}</span>
            <span className="list-group__count">{count}</span>
            {total ? <span className="list-group__total">{total}</span> : null}
          </CollapsibleTrigger>
        </div>
      </div>
      <CollapsiblePanel className="list-group__panel">
        <GroupContext.Provider value={true}>{children}</GroupContext.Provider>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function ListTableLoading({ rows = 5, label = "Loading" }: { rows?: number; label?: string }) {
  const { template, selectable, columns: all } = useContext(Context);
  const columns = all - (selectable ? 1 : 0);
  return (
    <div className="list-table__body" role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="list-table__row list-table__row--loading" style={{ gridTemplateColumns: template }} aria-hidden="true">
          {selectable ? <span className="list-table__check" /> : null}
          {Array.from({ length: columns }, (_, cell) => (
            <span key={cell} className="list-table__cell">
              <i className="skeleton" data-wide={cell === 0 || undefined} />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ListTableEmpty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div role="status" className="list-table__empty">
      <p className="list-table__empty-title">{title}</p>
      {text ? <p className="list-table__empty-text">{text}</p> : null}
      {action ? <div className="list-table__empty-action">{action}</div> : null}
    </div>
  );
}

export function LoadMore({
  loaded,
  onLoadMore,
  loading,
  done = false,
  label = "Show more",
}: {
  loaded: number;
  onLoadMore: () => void | Promise<unknown>;
  loading: boolean;
  done?: boolean;
  label?: string;
}) {
  const latest = useRef(onLoadMore);
  // WHY: Track `askedFor` and `pending` separately so scroll triggers and Load more never double-fetch while failed requests still re-enable retry.
  const askedFor = useRef<number | null>(null);
  const pending = useRef(false);
  const focusTable = useRef<HTMLElement | null>(null);
  const buttonRef = (el: HTMLButtonElement | null) => {
    if (el) latest.current = onLoadMore;
  };
  const ask = (load: () => void | Promise<unknown>) => {
    pending.current = true;
    try {
      Promise.resolve(load())
        .finally(() => {
          pending.current = false;
        })
        .catch(() => undefined);
    } catch (error) {
      pending.current = false;
      throw error;
    }
  };
  const sentinelRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || done || loading) return;
      const observer =
        typeof IntersectionObserver === "undefined"
          ? null
          : new IntersectionObserver((entries) => {
              if (askedFor.current === loaded || pending.current || !entries.some((entry) => entry.isIntersecting)) return;
              askedFor.current = loaded;
              ask(latest.current);
            });
      observer?.observe(node);
      return () => {
        observer?.disconnect();
        queueMicrotask(() => {
          if (node.isConnected || !focusTable.current) return;
          const table = focusTable.current;
          focusTable.current = null;
          if (document.activeElement && document.activeElement !== document.body) return;
          if (!table.hasAttribute("tabindex")) table.setAttribute("tabindex", "-1");
          table.focus();
        });
      };
    },
    [done, loading, loaded],
  );
  if (done) return null;
  return (
    <div ref={sentinelRef} className="list-table__more">
      <button
        ref={buttonRef}
        type="button"
        className="list-table__more-button"
        disabled={loading}
        aria-busy={loading || undefined}
        onFocus={(event) => {
          focusTable.current = event.currentTarget.closest<HTMLElement>('[role="table"]');
        }}
        onBlur={(event) => {
          if (event.relatedTarget) focusTable.current = null;
        }}
        onClick={() => {
          if (pending.current) return;
          askedFor.current = loaded;
          ask(onLoadMore);
        }}
      >
        {loading ? "Loading…" : label}
      </button>
    </div>
  );
}

const BarContext = createContext<((run: () => void) => () => void) | null>(null);

export function SelectionBar({ count, onClear, children }: { count: number; onClear: () => void; children?: ReactNode }) {
  const open = count > 0;
  const bar = useRef<HTMLDivElement>(null);
  // WHY: Remember the nearest table header checkbox so closing the selection bar restores focus even after async bulk actions.
  const restore = useRef<HTMLElement | null>(null);
  const barRef = useCallback((el: HTMLDivElement | null) => {
    bar.current = el;
    if (!el) return;
    return () => {
      bar.current = null;
      queueMicrotask(() => {
        if (bar.current || !restore.current) return;
        const target = restore.current;
        restore.current = null;
        const active = document.activeElement;
        if (target.isConnected && (!active || active === document.body)) target.focus();
      });
    };
  }, []);
  const inside = (run: () => void) => () => run();
  return (
    <>
      <p role="status" className="visually-hidden">
        {open ? selectedLabel(count) : ""}
      </p>
      {open ? (
        <BarContext.Provider value={inside}>
          <div
            ref={barRef}
            role="group"
            aria-label="Bulk actions"
            className="selection-bar"
            onFocus={() => {
              restore.current = headerCheckbox(bar.current);
            }}
            onBlur={(event) => {
              if (event.relatedTarget && !bar.current?.contains(event.relatedTarget as Node)) restore.current = null;
            }}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Escape") inside(onClear)();
            }}
          >
            <span className="selection-bar__count">{selectedLabel(count)}</span>
            <span className="selection-bar__rule" aria-hidden="true" />
            {children}
            <span className="selection-bar__rule" aria-hidden="true" />
            <button type="button" className="selection-bar__clear" aria-label="Clear selection" onClick={inside(onClear)}>
              <Icon name="close" {...icon} />
            </button>
          </div>
        </BarContext.Provider>
      ) : null}
    </>
  );
}

function headerCheckbox(bar: HTMLElement | null): HTMLElement | null {
  for (let node = bar?.parentElement; node; node = node.parentElement) {
    const found = node.querySelector<HTMLElement>('[role="table"] .list-table__head [role="checkbox"]');
    if (found) return found;
  }
  return null;
}

export function SelectionAction({
  icon: iconName,
  tone,
  onClick,
  children,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  tone?: "good" | "critical";
  onClick: () => void;
  children: ReactNode;
}) {
  const inside = useContext(BarContext);
  return (
    <button type="button" className="selection-bar__action" data-tone={tone} onClick={inside ? inside(onClick) : onClick}>
      <Icon name={iconName} size={14} {...icon} />
      {children}
    </button>
  );
}

export function CellStack({ lead, title, tags, sub }: { lead?: ReactNode; title: ReactNode; tags?: ReactNode; sub?: ReactNode }) {
  return (
    <span className="cell-stack">
      {lead}
      <span className="cell-stack__text">
        <span className="cell-stack__title">
          <span>{title}</span>
          {tags}
        </span>
        {sub ? <span className="cell-stack__sub">{sub}</span> : null}
      </span>
    </span>
  );
}
