import { ListHead } from "@/components/parts/ListHead";
import { TagChip } from "@/components/parts/marks";

export default function Example() {
  return (
    <div className="gallery-stack" style={{ gap: 24 }}>
      <ListHead title="Members" count="186" noun="members" />
      <ListHead title="Lockers">
        <TagChip tone="warning">Draft</TagChip>
      </ListHead>
    </div>
  );
}
