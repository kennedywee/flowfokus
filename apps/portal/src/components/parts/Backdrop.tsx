import { useId } from "react";

export type RecordKind = "member" | "sale" | "program" | "session" | "product" | "app";

export function RecordBackdrop({ record }: { record: RecordKind }) {
  const id = useId();
  return (
    <div className="backdrop" data-record={record} aria-hidden="true">
      <svg viewBox="0 0 864 560" width="864" height="560" focusable="false">
        {record === "member" ? <DotGrid id={id} /> : null}
        {record === "sale" ? <CoinGrid id={id} /> : null}
        {record === "program" ? <OrbitDots /> : null}
        {record === "session" ? <ClockTicks /> : null}
        {record === "product" ? <PlusGrid id={id} /> : null}
        {record === "app" ? <BlockGrid id={id} /> : null}
      </svg>
    </div>
  );
}

function OrbitDots() {
  const rings = Array.from({ length: 32 }, (_, index) => 28 + index * 20);
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      {rings.map((radius, index) => {
        const circumference = 2 * Math.PI * radius;
        const count = Math.round(circumference / 9);
        return (
          <circle
            key={radius}
            cx="690"
            cy="10"
            r={radius}
            strokeOpacity={Math.max(0.03, 0.28 - index * 0.0085).toFixed(3)}
            strokeDasharray={`0.01 ${(circumference / count - 0.01).toFixed(3)}`}
          />
        );
      })}
    </g>
  );
}

function ClockTicks() {
  const rings = [
    { r: 150, width: 5, opacity: 0.14, dash: "1 14.708" },
    { r: 150, width: 9, opacity: 0.25, dash: "1.25 77.29" },
    { r: 230, width: 5, opacity: 0.11, dash: "1 23.086" },
    { r: 230, width: 9, opacity: 0.2, dash: "1.25 119.178" },
    { r: 310, width: 5, opacity: 0.08, dash: "1 15.232" },
    { r: 310, width: 9, opacity: 0.15, dash: "1.25 79.908" },
    { r: 390, width: 5, opacity: 0.05, dash: "1 19.42" },
    { r: 390, width: 9, opacity: 0.09, dash: "1.25 100.852" },
  ];
  return (
    <g fill="none" stroke="currentColor">
      {rings.map((ring) => (
        <circle key={`${ring.r}-${ring.width}`} cx="700" cy="30" r={ring.r} strokeWidth={ring.width} strokeOpacity={ring.opacity} strokeDasharray={ring.dash} />
      ))}
    </g>
  );
}

function cornerGrid() {
  const marks: { x: number; y: number; o: number }[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 43; col++) {
      const x = 10 + col * 20;
      const y = 10 + row * 20;
      const across = Math.min(1, Math.max(0, (x - 160) / 440));
      const down = Math.max(0, 1 - y / 150);
      const weight = (across * down) ** 2;
      if (weight < 0.02) continue;
      marks.push({ x, y, o: 0.08 + weight * 0.5 });
    }
  }
  return marks;
}

function DotGrid({ id }: { id: string }) {
  return (
    <g fill="currentColor" data-id={id}>
      {cornerGrid().map((mark) => (
        <circle key={`${mark.x}-${mark.y}`} cx={mark.x} cy={mark.y} r="1.5" fillOpacity={mark.o.toFixed(2)} />
      ))}
    </g>
  );
}

function CoinGrid({ id }: { id: string }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1" data-id={id}>
      {cornerGrid().map((mark) => (
        <circle key={`${mark.x}-${mark.y}`} cx={mark.x} cy={mark.y} r="2.5" strokeOpacity={mark.o.toFixed(2)} />
      ))}
    </g>
  );
}

function PlusGrid({ id }: { id: string }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" data-id={id}>
      {cornerGrid().map((mark) => (
        <path key={`${mark.x}-${mark.y}`} d={`M${mark.x - 3} ${mark.y}H${mark.x + 3}M${mark.x} ${mark.y - 3}V${mark.y + 3}`} strokeOpacity={mark.o.toFixed(2)} />
      ))}
    </g>
  );
}

function BlockGrid({ id }: { id: string }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1" data-id={id}>
      {cornerGrid().map((mark) => (
        <rect key={`${mark.x}-${mark.y}`} x={mark.x - 2.5} y={mark.y - 2.5} width="5" height="5" rx="1" strokeOpacity={mark.o.toFixed(2)} />
      ))}
    </g>
  );
}
