import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function Filters<T extends string>({
  values,
  value,
  onChange,
  label,
}: {
  values: readonly T[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <ToggleGroup
      className="filters"
      aria-label={label}
      value={[value]}
      onValueChange={(next) => {
        // WHY: Keep one choice pressed when clicking the active toggle.
        const picked = next[0] as T | undefined;
        if (picked) onChange(picked);
      }}
    >
      {values.map((item) => (
        <ToggleGroupItem key={item} value={item}>
          {item}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
