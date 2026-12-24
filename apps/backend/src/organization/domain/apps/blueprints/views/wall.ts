interface Wall {
  noun: string
  tones: Record<string, string>
  actions: Record<string, string>
  until?: string
}

export const wall = (settings: Wall) => `import { Badge, Button, Dialog, Empty, Input, Row, Stack, Style, Tabs, Text, useState } from "flowfokus"

const WALL = ${JSON.stringify(settings)}

const css = ".wall { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; }"
  + ".door { display: flex; flex-direction: column; justify-content: space-between; gap: 8px; min-width: 0; min-height: 124px; padding: 12px; border: 1px solid var(--color-line); border-radius: 14px; background: var(--color-surface); color: inherit; font: inherit; text-align: start; cursor: pointer; transition: transform 150ms, border-color 150ms; }"
  + ".door:hover { transform: translateY(-2px); border-color: var(--color-ink-3); }"
  + ".good { background: var(--color-good-wash); border-color: var(--color-good-line); }"
  + ".warning { background: var(--color-warning-wash); border-color: var(--color-warning-line); }"
  + ".critical { background: var(--color-critical-wash); border-color: var(--color-critical-line); }"
  + ".number { font-size: 26px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }"
  + "@media (prefers-reduced-motion: reduce) { .door { transition: none; } .door:hover { transform: none; } }"

export default function Wall({ entries, today, app }) {
  const [show, setShow] = useState("all")
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState(null)
  const states = Object.keys(WALL.tones)
  const isLate = ({ values }) => Boolean(WALL.until && values[WALL.until] && values[WALL.until] < today)
  const toneOf = (entry) => (isLate(entry) ? "warning" : WALL.tones[entry.values.status])
  const text = search.trim().toLowerCase()
  const shown = entries
    .filter((entry) => show === "all" || entry.values.status === show)
    .filter(({ name, names }) => (name + " " + (names.member ?? "")).toLowerCase().includes(text))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
  const chosen = entries.find(({ id }) => id === openId)
  const count = (state) => entries.filter(({ values }) => values.status === state).length
  const add = <Button icon="add" variant={entries.length === 0 ? "primary" : "secondary"} onClick={() => app.add("entries", { status: states[0] })}>{"Add " + WALL.noun}</Button>

  if (entries.length === 0) return <Empty title={"No " + WALL.noun + " yet"} action={add} />
  return (
    <Stack gap={4}>
      <Style css={css} />
      <Row justify="between">
        <Tabs label="Show" value={show} onChange={setShow} items={[{ value: "all", label: "All " + entries.length }, ...states.map((state) => ({ value: state, label: state + " " + count(state) }))]} />
        <Row>
          <Input label="Search" hideLabel type="search" placeholder="Number or member" value={search} onChange={setSearch} />
          {add}
        </Row>
      </Row>
      {shown.length === 0 ? <Empty title="Nothing found" /> : null}
      <div className="wall">
        {shown.map((entry) => (
          <button key={entry.id} className={"door " + toneOf(entry)} onClick={() => setOpenId(entry.id)}>
            <span className="number">{entry.name}</span>
            <Stack gap={1}>
              {entry.names.member ? <Text size="sm" strong>{entry.names.member}</Text> : null}
              <Text size="sm" muted>{isLate(entry) ? "Late since " + entry.values[WALL.until] : entry.values.status}</Text>
            </Stack>
          </button>
        ))}
      </div>
      <Dialog open={Boolean(chosen)} title={chosen?.name ?? ""} onClose={() => setOpenId(null)}
        footer={<>
          <Button icon="edit" onClick={() => app.open(chosen)}>Edit</Button>
          {(chosen?.actions ?? []).map((id) => (
            <Button key={id} variant="primary" onClick={async () => { if (await app.run(chosen, id)) setOpenId(null) }}>{WALL.actions[id] ?? id}</Button>
          ))}
        </>}>
        <Row><Badge tone={chosen ? toneOf(chosen) : "neutral"}>{chosen?.values.status}</Badge></Row>
        {chosen?.names.member ? <Text size="lg" strong>{chosen.names.member}</Text> : null}
        {WALL.until && chosen?.values[WALL.until] ? <Text muted>{"Until " + chosen.values[WALL.until]}</Text> : null}
        {chosen?.values.notes ? <Text>{chosen.values.notes}</Text> : null}
      </Dialog>
    </Stack>
  )
}
`
