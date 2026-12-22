import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import {
  Combobox as ComboboxRoot,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
} from "@/components/ui/combobox";
import { Field, describedBy as fieldDescribedBy } from "./ui";

export type ComboboxOption = { value: string; label: string; detail?: string };

const MAX_VISIBLE = 50;

export function Combobox({
  id,
  label,
  options,
  value,
  onChange,
  onSearch,
  placeholder,
  emptyText = "Nothing matches.",
  name,
  hint,
  error,
  invalid = false,
  describedBy,
  disabled = false,
  required = false,
  optional = false,
}: {
  id: string;
  label: string;
  options: ComboboxOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  onSearch?: (query: string) => void;
  placeholder?: string;
  emptyText?: ReactNode;
  name?: string;
  hint?: string;
  error?: string;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  required?: boolean;
  optional?: boolean;
}) {
  const labels = useMemo(() => new Map(options.map((option) => [option.value, option.label])), [options]);
  const [query, setQuery] = useState(() => (value === null ? "" : (labels.get(value) ?? "")));
  const [open, setOpen] = useState(false);

  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => (needle ? options.filter((option) => matchesOption(option, needle)) : options), [options, needle]);
  const status = open ? (matches.length === 0 ? "No matches" : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`) : "";

  return (
    <Field
      id={id}
      label={optional ? <>{label}<span className="settings-field__optional"> Optional</span></> : label}
      hint={hint} error={error}>
      <ComboboxRoot
        value={value}
        onValueChange={(next) => onChange(typeof next === "string" ? next : null)}
        autoHighlight
        itemToLabel={(option) => labels.get(String(option)) ?? String(option)}
        filter={false}
        query={query}
        onQueryChange={(next, details) => {
          setQuery(next);
          if (details.reason === "input-change") onSearch?.(next);
          // WHY: Clearing the text clears the picked value so the form cannot submit a stale selection.
          if (next === "" && value !== null && (details.reason === "input-change" || details.reason === "clear-press")) {
            onChange(null);
          }
        }}
        onOpenChange={setOpen}
        name={name}
        disabled={disabled}
        required={required}
      >
        <div className="combobox">
          <div className="combobox__field">
            <Icon name="search" aria-hidden="true" focusable="false" />
            <ComboboxInput
              className="input combobox__input"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={placeholder}
              // WHY: ui-sdk keeps its own refs; props on the rendered <input> override them cleanly.
              render={
                <input
                  id={id}
                  aria-invalid={invalid || error ? true : undefined}
                  aria-describedby={[fieldDescribedBy(id, hint, error), describedBy].filter(Boolean).join(" ") || undefined}
                  aria-required={required || undefined}
                />
              }
            />
            {open ? (
              <span className="combobox__count" aria-hidden="true">
                {matches.length}
              </span>
            ) : null}
          </div>
          <span className="visually-hidden" role="status">
            {status}
          </span>
        </div>
        <ComboboxContent aria-label={label}>
          <ComboboxEmpty>{emptyText}</ComboboxEmpty>
          <ComboboxList>
            {matches.slice(0, MAX_VISIBLE).map((option) => (
              <ComboboxItem key={option.value} value={option.value} label={option.label}>
                <span className="combobox__option-text">
                  <span className="combobox__label">
                    <Highlight text={option.label} needle={needle} />
                  </span>
                  {option.detail ? <span className="combobox__detail">{option.detail}</span> : null}
                </span>
                <ComboboxItemIndicator />
              </ComboboxItem>
            ))}
          </ComboboxList>
          {matches.length > MAX_VISIBLE ? (
            <p className="combobox__empty">
              Showing {MAX_VISIBLE} of {matches.length}.
            </p>
          ) : null}
        </ComboboxContent>
      </ComboboxRoot>
    </Field>
  );
}

function matchesOption(option: ComboboxOption, needle: string): boolean {
  if (!needle) return true;
  return option.label.toLowerCase().includes(needle) || (option.detail?.toLowerCase().includes(needle) ?? false);
}

function Highlight({ text, needle }: { text: string; needle: string }) {
  const start = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (start === -1) return <>{text}</>;
  const end = start + needle.length;
  return (
    <>
      {text.slice(0, start)}
      <strong>{text.slice(start, end)}</strong>
      {text.slice(end)}
    </>
  );
}
