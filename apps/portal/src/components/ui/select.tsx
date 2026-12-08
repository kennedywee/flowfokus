"use client"

import * as React from "react"
import {
  Select as SelectRoot,
  SelectContent,
  SelectEmpty,
  SelectGroup,
  SelectGroupLabel,
  SelectInput,
  SelectItem,
  SelectItemIndicator,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { Icon } from "@/components/ui/icon"
import { cn } from "@/lib/utils"

type SelectOption = { value: string; label: string; disabled?: boolean }
type SelectOptionGroup = { group: string; options: readonly SelectOption[] }

const SEARCH_FROM = 5

function isGroup(entry: SelectOption | SelectOptionGroup): entry is SelectOptionGroup {
  return "group" in entry
}

function flatOptions(options: readonly (SelectOption | SelectOptionGroup)[]) {
  return options.flatMap((entry) => (isGroup(entry) ? entry.options : [entry]))
}

function Select({
  id,
  value,
  defaultValue,
  onValueChange,
  options,
  placeholder,
  className,
  disabled,
  required,
  name,
  searchLabel = "Search",
  searchable,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-busy": ariaBusy,
}: {
  id?: string
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  options: readonly (SelectOption | SelectOptionGroup)[]
  placeholder?: string
  className?: string
  disabled?: boolean
  required?: boolean
  name?: string
  searchLabel?: string
  searchable?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  "aria-busy"?: boolean
}) {
  const flat = flatOptions(options)
  const labels = new Map(flat.map((option) => [option.value, option.label]))
  const withSearch = searchable ?? flat.length >= SEARCH_FROM
  const chosen = value === undefined ? undefined : flat.some((option) => option.value === value) ? value : null

  return (
    <SelectRoot
      itemToLabel={(item: unknown) => labels.get(String(item)) ?? String(item)}
      value={chosen}
      defaultValue={defaultValue}
      onValueChange={(next: unknown) => {
        if (typeof next === "string") onValueChange?.(next)
      }}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      name={name}
    >
      <SelectTrigger
        id={id}
        data-slot="select"
        className={cn("select", className)}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-busy={ariaBusy}
      >
        <SelectValue className="select__value" />
      </SelectTrigger>
      <SelectContent className="combobox__popup select__popup" side="bottom" sideOffset={6} align="start" collisionPadding={12}>
        {withSearch ? (
          <>
            <SelectInput className="input input--small select__search" aria-label={searchLabel} placeholder={searchLabel} />
            <SelectEmpty className="combobox__empty">Nothing matches.</SelectEmpty>
          </>
        ) : null}
        <SelectList className="combobox__list">
          {options.map((entry) =>
            isGroup(entry) ? (
              <SelectGroup key={entry.group}>
                <SelectGroupLabel className="select__group">{entry.group}</SelectGroupLabel>
                {entry.options.map((option) => (
                  <Option key={option.value} option={option} />
                ))}
              </SelectGroup>
            ) : (
              <Option key={entry.value} option={entry} />
            ),
          )}
        </SelectList>
      </SelectContent>
    </SelectRoot>
  )
}

function MultiSelect({
  id,
  values,
  onValuesChange,
  options,
  placeholder,
  className,
  disabled,
  searchLabel = "Search",
  searchable,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
}: {
  id?: string
  values: readonly string[]
  onValuesChange: (values: string[]) => void
  options: readonly (SelectOption | SelectOptionGroup)[]
  placeholder: string
  className?: string
  disabled?: boolean
  searchLabel?: string
  searchable?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  "aria-label"?: string
}) {
  const flat = flatOptions(options)
  const labels = new Map(flat.map((option) => [option.value, option.label]))
  const withSearch = searchable ?? flat.length >= SEARCH_FROM

  return (
    <SelectRoot
      multiple
      itemToLabel={(item: unknown) => labels.get(String(item)) ?? String(item)}
      value={values.filter((value) => labels.has(value))}
      onValueChange={(next: unknown) => {
        if (Array.isArray(next)) onValuesChange(next.map(String))
      }}
      placeholder={placeholder}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        data-slot="select"
        className={cn("select", className)}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel}
      >
        <SelectValue className="select__value">
          {(state: { placeholder: boolean; labels: string[] }) =>
            state.placeholder || !state.labels.length
              ? placeholder
              : state.labels.length > 2
                ? `${state.labels[0]} and ${state.labels.length - 1} more`
                : state.labels.join(", ")
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="combobox__popup select__popup" side="bottom" sideOffset={6} align="start" collisionPadding={12}>
        {withSearch ? (
          <>
            <SelectInput className="input input--small select__search" aria-label={searchLabel} placeholder={searchLabel} />
            <SelectEmpty className="combobox__empty">Nothing matches.</SelectEmpty>
          </>
        ) : null}
        <SelectList className="combobox__list">
          {options.map((entry) =>
            isGroup(entry) ? (
              <SelectGroup key={entry.group}>
                <SelectGroupLabel className="select__group">{entry.group}</SelectGroupLabel>
                {entry.options.map((option) => (
                  <Option key={option.value} option={option} />
                ))}
              </SelectGroup>
            ) : (
              <Option key={entry.value} option={entry} />
            ),
          )}
        </SelectList>
      </SelectContent>
    </SelectRoot>
  )
}

function Option({ option }: { option: SelectOption }) {
  return (
    <SelectItem className="combobox__option" value={option.value} label={option.label} disabled={option.disabled}>
      <span className="combobox__option-text">
        <span className="combobox__label">{option.label}</span>
      </span>
      <SelectItemIndicator className="combobox__check">
        <Icon name="check" aria-hidden="true" focusable="false" />
      </SelectItemIndicator>
    </SelectItem>
  )
}

export { MultiSelect, Select, type SelectOption, type SelectOptionGroup }
