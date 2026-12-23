import { useCallback, type ComponentProps } from "react";
import type { Schemas } from "@flowfokus/api";
import { Combobox, type ComboboxOption } from "../../components/Combobox";
import { useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { listOfferedPrices, listPrograms, listSales } from "../../lib/staff.functions";
import { useMemberSearch } from "../schedule/useMemberSearch";
import { priceOptions, REFERENCE_LABEL } from "./facts";

type PickerProps = Pick<ComponentProps<typeof Combobox>, "id" | "label" | "value" | "placeholder" | "error" | "disabled" | "optional" | "onChange"> & {
  chosen: ComboboxOption[];
};

const PERMISSION = { member: "members:read", program: "programs:read", price: "products:read", sale: "purchases:read" } as const;

export function ReferenceField({
  field,
  target,
  known,
  value,
  ...props
}: Omit<PickerProps, "label" | "placeholder" | "optional" | "chosen"> & {
  field: Schemas["FormField"];
  target: Schemas["ReferenceTarget"];
  known: Schemas["RecordReference"] | undefined;
}) {
  const canFind = useCan()(PERMISSION[target]);
  const { chosen, ...picker }: PickerProps = {
    ...props,
    value,
    label: field.label,
    optional: !field.required,
    placeholder: canFind ? `Find a ${REFERENCE_LABEL[target].toLowerCase()}` : "Not available",
    chosen: value === null ? [] : [{ value, label: known?.id === value ? known.name : "Not available" }],
  };
  if (!canFind) return <Combobox {...picker} options={chosen} disabled />;
  const Picker = PICKER[target];
  return <Picker {...picker} chosen={chosen} />;
}

function withChosen(chosen: ComboboxOption[], found: ComboboxOption[]): ComboboxOption[] {
  const known = new Set(found.map(({ value }) => value));
  return [...found, ...chosen.filter(({ value }) => !known.has(value))];
}

function MemberPicker({ chosen, ...props }: PickerProps) {
  const { search, onQueryChange, showAll, cleanupRef } = useMemberSearch();
  const members = search.state === "done" || search.state === "loading" ? (search.members ?? []) : [];
  const options = members.map(({ id, name, email }) => ({ value: id, label: name, detail: email }));
  return (
    <div ref={cleanupRef} onFocus={showAll}>
      <Combobox {...props} options={withChosen(chosen, options)} onSearch={onQueryChange} emptyText={search.state === "failed" ? "The members did not load." : undefined} />
    </div>
  );
}

function ProgramPicker({ chosen, ...props }: PickerProps) {
  const { slug } = useOrganization();
  const load = useCallback(() => listPrograms({ data: { slug } }), [slug]);
  const { data, loaderRef } = useLoaded(load);
  const options = data?.ok ? data.data.map(({ id, name }) => ({ value: id, label: name })) : [];
  return (
    <div ref={loaderRef}>
      <Combobox {...props} options={withChosen(chosen, options)} emptyText={data && !data.ok ? "The programs did not load." : undefined} />
    </div>
  );
}

function PricePicker({ chosen, ...props }: PickerProps) {
  const { slug } = useOrganization();
  const load = useCallback(() => listOfferedPrices({ data: { slug } }), [slug]);
  const { data, loaderRef } = useLoaded(load);
  return (
    <div ref={loaderRef}>
      <Combobox {...props} options={withChosen(chosen, data?.ok ? priceOptions(data.data) : [])} emptyText={data && !data.ok ? "The prices did not load." : undefined} />
    </div>
  );
}

function SalePicker({ chosen, ...props }: PickerProps) {
  const { slug } = useOrganization();
  const load = useCallback(() => listSales({ data: { slug } }), [slug]);
  const { data, loaderRef } = useLoaded(load);
  const options = data?.ok ? data.data.map(({ id, number, member }) => ({ value: id, label: number, detail: member.name })) : [];
  return (
    <div ref={loaderRef}>
      <Combobox {...props} options={withChosen(chosen, options)} emptyText={data && !data.ok ? "The sales did not load." : undefined} />
    </div>
  );
}

const PICKER = { member: MemberPicker, program: ProgramPicker, price: PricePicker, sale: SalePicker };
