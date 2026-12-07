import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui";

const zones = [
  "Asia/Bangkok",
  "Asia/Hong_Kong",
  "Asia/Jakarta",
  "Asia/Kuala_Lumpur",
  "Asia/Manila",
  "Asia/Seoul",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Perth",
  "Australia/Sydney",
  "Europe/London",
  "Pacific/Auckland",
].map((zone) => ({ value: zone, label: zone.replace("_", " ") }));

export default function Example() {
  return (
    <div className="gallery-form">
      <Field id="example-method" label="Method">
        <Select
          id="example-method"
          defaultValue="cash"
          options={[
            { value: "cash", label: "Cash" },
            { value: "bank_transfer", label: "Bank transfer" },
            { value: "card", label: "Card" },
          ]}
        />
      </Field>
      <Field id="example-zone" label="Time zone">
        <Select id="example-zone" defaultValue="Asia/Kuala_Lumpur" options={zones} searchLabel="Search time zones" />
      </Field>
    </div>
  );
}
