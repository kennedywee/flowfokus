import { useState } from "react";
import { MultiSelect } from "@/components/ui/select";
import { Field } from "@/components/ui";

const programs = [
  { group: "Types", options: [{ value: "kind:group_class", label: "All group classes" }] },
  {
    group: "Programs",
    options: ["HIIT Express", "Kettlebell Basics", "Mobility & Stretch", "Strength Foundations", "Yoga Flow"].map((name) => ({ value: name, label: name })),
  },
];

export default function Example() {
  const [values, setValues] = useState<string[]>(["Yoga Flow", "HIIT Express", "Kettlebell Basics"]);
  return (
    <div className="gallery-form">
      <Field id="example-programs" label="Programs">
        <MultiSelect id="example-programs" values={values} onValuesChange={setValues} options={programs} placeholder="Every program" searchLabel="Search programs" />
      </Field>
    </div>
  );
}
